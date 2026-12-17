// 三道关编排服务（WP-05 / M2-01-02、M2-01-03、M2-01-04、M2-02、M6-01/02）。
// 流程：读 inquiry_raw → 启发式 Agent 信号 → 实体查重 → 域纯函数 runTripgate 判定 → 落库：
//   rejected：inquiry status=rejected（废单，可申诉）；
//   review：inquiry status=review + review_queue（低置信/疑似/要素缺失，due 按工作日历）；
//   accepted：upsert customer（部分唯一 dedup_key，命中他人私海禁静默并入）+ contact + inquiry(active) + funnel_event(S1)。
// 同 external_ref 命中软删行 → 复活（清 deleted_at + 新 raw + funnel_event=revive），禁止新建重复（uq_inquiry_ext）。
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { appPool, tx } from '@icap/db';
import {
  customerDedupKey,
  runTripgate,
  scopeFromClass,
  diffWorkHours,
  resolveFunnelStatus,
  DEFAULT_STAGE_TIMEOUT_RULES,
  DEFAULT_DEDUP_RULE,
  strongKeys,
  scoreIdentitySimilarity,
  subjectSimilarity,
  type Scope,
  type TriageResult,
  type IdentitySignals,
  type DedupRule,
  type Calendar,
} from '@icap/domain';
import { analyzeRaw } from './agent.js';
import { CalendarService } from '../sla/calendar.service.js';
import { AssignService } from '../assign/assign.service.js';
import { PermissionService } from '../auth/permissions.js';
import { WorkbenchService } from '../workbench/workbench.service.js';
import { StageTimeoutService } from '../rules/stage-timeout.service.js';
import { DedupRuleService } from '../rules/dedup.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
/** 销售线角色：改判只允许落在本人有权查看的已分派线索上（未分派线索属市场部职责）。 */
const SALES_LINE_ROLES = new Set(['sales_rep', 'sales_supervisor', 'sales_manager']);
const REVIEW_WORK_HOURS = 4; // 人工复核 ≤4 工作小时（M6-06/D3.15）
const FR_A_WORK_HOURS = 4; // A 级首响 ≤4 工作小时
const FR_OTHER_WORK_HOURS = 24; // 其余 ≤24 工作小时

/** 人工改判可覆盖的三道关结论：只更正「当前结论」并留痕，不改原始件与历史判定记录。 */
export interface AdjudicateGates {
  /** ① 过滤关：pass=放行 / block=拦截（废单） */
  filter?: 'pass' | 'block';
  /** ② 识别关：complete=要素齐备 / incomplete=关键要素缺失 */
  identify?: 'complete' | 'incomplete';
  /** ③ 查重关：new=新客户 / merge=同一客户合并 / review=疑似重复待仲裁 */
  dedup?: 'new' | 'merge' | 'review';
}
/** 改判目标：放行 / 转人工复核 / 废单 / 自己无法判定提交上级判定。 */
const ADJUDICATE_TARGETS = ['active', 'review', 'rejected', 'escalate'];
const GATE_FILTER_VALUES = ['pass', 'block'];
const GATE_IDENTIFY_VALUES = ['complete', 'incomplete'];
const GATE_DEDUP_VALUES = ['new', 'merge', 'review'];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function hashKey(k: string): string {
  return createHash('sha256').update(k).digest('hex');
}

/** 从 customer.dedup_key 文本中提取域名维（email:/dc:/do: 前缀），供窗口内候选加权打分用。 */
function domainFromDedupKey(k: string | null | undefined): string | null {
  if (!k) return null;
  if (k.startsWith('email:')) return k.slice('email:'.length).split('@')[1] ?? null;
  if (k.startsWith('dc:')) return k.slice(3).split('|')[0] ?? null;
  if (k.startsWith('do:')) return k.slice(3) || null;
  return null;
}

export interface TriageOutcome {
  rawId: number;
  traceId: string;
  disposition: TriageResult['disposition'];
  inquiryId: number | null;
  customerId: number | null;
  revived: boolean;
  score: number;
  level: string;
  reasons: string[];
}

@Injectable()
export class TripgateService {
  private readonly logger = new Logger('triplegate');
  constructor(
    private readonly cal: CalendarService,
    @Optional() private readonly assign?: AssignService,
    @Optional() private readonly perms?: PermissionService,
    @Optional() private readonly workbench?: WorkbenchService,
    @Optional() private readonly stageTimeout?: StageTimeoutService,
    @Optional() private readonly dedupRules?: DedupRuleService,
  ) {}

  /** 处理一条待入库原始询盘（自动或手动新增共用；手动同样过三道关，不绕过查重）。
   * requesterPersonId=操作人 person.id（HR 主数据体系，仅供查重撞单判定）；
   * actorUserId=操作人 icap_user 编号（funnel_event.actor_user_id 口径，两者不可混用）。 */
  async processRaw(rawId: number, opts: { requesterPersonId?: number | null; actorUserId?: number | null; identityHints?: Partial<IdentitySignals> } = {}): Promise<TriageOutcome> {
    const { rows } = await appPool.query(
      `SELECT id, channel, external_ref, raw_subject, raw_body, lang FROM inquiry_raw WHERE org_id=$1 AND id=$2`,
      [ORG_ID, rawId],
    );
    const raw = rows[0];
    if (!raw) throw new NotFoundException(`inquiry_raw ${rawId} 不存在`);

    const traceId = randomUUID();
    // M6-02 查重归一规则（icap_setting，未配置回落领域默认）：时间窗/阈值/权重/自动合并开关均从此取
    const rule = (await this.dedupRules?.rules()) ?? DEFAULT_DEDUP_RULE;
    const analysis = analyzeRaw({ body: raw.raw_body, subject: raw.raw_subject, hints: opts.identityHints });
    const dedup = await this.lookupDedup(analysis.identity, opts.requesterPersonId ?? null, rule);
    const tri = runTripgate(
      {
        filter: analysis.filter,
        identify: { elements: analysis.elements, extractConfidence: analysis.extractConfidence, scoreDims: analysis.scoreDims },
        dedup,
        dedupThresholds: { merge: rule.mergeThreshold, review: rule.reviewThreshold, autoMerge: rule.autoMerge },
      },
      traceId,
    );

    // 关联既有/新建客户与联系人（rejected 不建档）
    let customerId: number | null = null;
    let revived = false;
    if (tri.disposition !== 'rejected') {
      customerId = await this.ensureCustomer(tri.gates.dedup.decision, dedup, analysis.identity, raw);
      if (customerId) await this.ensureContact(customerId, analysis.identity, raw.channel);
    }

    // 同单判定（M6-02）：查重归一命中客户 + 主题近似达线 → 复用既有询盘（inquiry_raw 仅追加，不回写归并指针）
    let reuseInquiryId: number | null = null;
    if (tri.disposition === 'accepted' && tri.gates.dedup.decision === 'merge' && customerId != null) {
      reuseInquiryId = await this.findSameDeal(customerId, raw.raw_subject, rule);
    }

    const { inquiryId, revived: r } = await this.persistInquiry(
      raw,
      tri,
      customerId,
      traceId,
      opts.requesterPersonId ?? null,
      opts.actorUserId ?? null,
      reuseInquiryId,
    );
    revived = r;

    if (tri.disposition === 'review') {
      await this.enqueueReview(inquiryId ?? rawId, tri);
    }

    // accepted → 主链路自动分派（M6-04）；失败降级不阻断入库（后续可手动/重试分派）。
    if (this.assign && tri.disposition === 'accepted' && inquiryId != null) {
      try {
        await this.assign.assignInquiryFor(inquiryId);
      } catch (e) {
        this.logger.warn(JSON.stringify({ event: 'assign_after_tripgate_failed', inquiryId, err: (e as Error).message, traceId }));
      }
    }

    this.logger.log(JSON.stringify({ event: 'triplegate_done', rawId, inquiryId, disposition: tri.disposition, level: tri.level, score: tri.score, revived, traceId }));
    return { rawId, traceId, disposition: tri.disposition, inquiryId, customerId, revived, score: tri.score, level: tri.level, reasons: tri.reviewReasons };
  }

  /**
   * 查重（M6-02 规则驱动）：
   *  1) 强键精确命中（dedup_key_hash）→ similarity=1，merge/review 由阈值与自动合并开关决定（不再硬编码 0.95）；
   *  2) 未精确命中 → 近 customerWindowDays 天有往来询盘的客户作候选，按强键权重 scoreIdentitySimilarity 打分
   *     （免费邮箱域不参与 domain 维，纪律在 @icap/domain）；
   *  3) 命中他人私海 → decideDedup 转 review（禁静默并入）。
   */
  private async lookupDedup(identity: IdentitySignals, requesterPersonId: number | null, rule: DedupRule) {
    const key = customerDedupKey(identity);
    if (key) {
      const { rows } = await appPool.query(
        `SELECT c.id, o.owner_person_id
           FROM customer c
           LEFT JOIN ownership o ON o.org_id=c.org_id AND o.entity_type='customer' AND o.entity_id=c.id AND o.deleted_at IS NULL
          WHERE c.org_id=$1 AND c.dedup_key_hash=$2 AND c.deleted_at IS NULL
          LIMIT 1`,
        [ORG_ID, hashKey(key)],
      );
      if (rows.length > 0) {
        return {
          similarity: 1,
          matchedCustomerId: Number(rows[0].id),
          targetOwnerPersonId: rows[0].owner_person_id != null ? Number(rows[0].owner_person_id) : null,
          requesterPersonId,
        };
      }
    }
    // 窗口内候选 + 加权打分：只比「近 N 天有询盘往来」的客户，避免全库比对与陈旧档案误并
    const incoming = strongKeys(identity);
    if (!incoming.email && !incoming.phone && !incoming.company && !incoming.domain) {
      return { similarity: 0, requesterPersonId }; // 无任何强键：内容相似不参与实体归一，直接判新
    }
    const { rows: cands } = await appPool.query(
      `SELECT c.id, c.dedup_key, c.company_name, o.owner_person_id, ct.email AS ct_email, ct.phone AS ct_phone
         FROM customer c
         LEFT JOIN ownership o ON o.org_id=c.org_id AND o.entity_type='customer' AND o.entity_id=c.id AND o.deleted_at IS NULL
         LEFT JOIN LATERAL (
           SELECT cti.email, cti.phone FROM contact cti
            WHERE cti.org_id=c.org_id AND cti.customer_id=c.id AND cti.deleted_at IS NULL
              AND (cti.email IS NOT NULL OR cti.phone IS NOT NULL)
            ORDER BY cti.created_at DESC LIMIT 1
         ) ct ON true
        WHERE c.org_id=$1 AND c.deleted_at IS NULL
          AND EXISTS (
            SELECT 1 FROM inquiry i
             WHERE i.org_id=c.org_id AND i.customer_id=c.id AND i.deleted_at IS NULL
               AND i.created_at >= now() - make_interval(days => $2::int)
          )
        LIMIT 500`,
      [ORG_ID, rule.customerWindowDays],
    );
    let best: { id: number; sim: number; owner: number | null } | null = null;
    for (const r of cands) {
      const cand = strongKeys({
        email: r.ct_email ?? null,
        phone: r.ct_phone ?? null,
        companyName: r.company_name ?? null,
        domain: domainFromDedupKey(r.dedup_key),
      });
      const sim = scoreIdentitySimilarity(incoming, cand, rule.weights);
      if (sim > 0 && (best === null || sim > best.sim)) {
        best = { id: Number(r.id), sim, owner: r.owner_person_id != null ? Number(r.owner_person_id) : null };
      }
    }
    if (best) {
      return { similarity: best.sim, matchedCustomerId: best.id, targetOwnerPersonId: best.owner, requesterPersonId };
    }
    return { similarity: 0, requesterPersonId };
  }

  /** 同单判定（M6-02）：merge 命中客户后，查其 dealWindowDays 内 active 询盘，主题相似度 ≥ subjectMinSimilarity → 复用该询盘。 */
  private async findSameDeal(customerId: number, rawSubject: string | null, rule: DedupRule): Promise<number | null> {
    if (!rawSubject) return null;
    const { rows } = await appPool.query(
      `SELECT i.id, r.raw_subject
         FROM inquiry i
         LEFT JOIN inquiry_raw r ON r.id=i.raw_id AND r.org_id=i.org_id
        WHERE i.org_id=$1 AND i.customer_id=$2 AND i.status='active' AND i.deleted_at IS NULL
          AND i.created_at >= now() - make_interval(days => $3::int)
        ORDER BY i.created_at DESC LIMIT 50`,
      [ORG_ID, customerId, rule.dealWindowDays],
    );
    for (const r of rows) {
      if (subjectSimilarity(rawSubject, r.raw_subject) >= rule.subjectMinSimilarity) return Number(r.id);
    }
    return null;
  }

  /** 建档或合并客户（dedup_key 部分唯一；复活同键）。merge 命中既有 → 复用 id，不新建。 */
  private async ensureCustomer(mode: string, dedup: { matchedCustomerId?: number | null }, identity: IdentitySignals, raw: { raw_subject: string | null; channel: string }): Promise<number | null> {
    const key = customerDedupKey(identity);
    if (mode === 'merge' && dedup.matchedCustomerId) return Number(dedup.matchedCustomerId);
    if (dedup.matchedCustomerId && key) {
      // 命中既有（含软删）→ 复活/复用
      const ex = await appPool.query(`SELECT id, deleted_at FROM customer WHERE org_id=$1 AND dedup_key_hash=$2`, [ORG_ID, hashKey(key)]);
      if (ex.rows.length > 0) {
        if (ex.rows[0].deleted_at) {
          await appPool.query(`UPDATE customer SET deleted_at=NULL, updated_at=now() WHERE id=$1`, [ex.rows[0].id]);
        }
        return Number(ex.rows[0].id);
      }
    }
    if (!key) return null; // 无强键不建客户（避免脏档）；inquiry 仍可不挂客户
    const ins = await appPool.query(
      `INSERT INTO customer (org_id, company_name, source_channel, dedup_key, dedup_key_hash, level)
       VALUES ($1,$2,$3,$4,$5,NULL)
       ON CONFLICT (org_id, dedup_key_hash) WHERE deleted_at IS NULL AND dedup_key_hash IS NOT NULL DO NOTHING
       RETURNING id`,
      [ORG_ID, identity.companyName ?? identity.email ?? key, raw.channel, key, hashKey(key)],
    );
    if (ins.rows[0]) return Number(ins.rows[0].id);
    const back = await appPool.query(`SELECT id FROM customer WHERE org_id=$1 AND dedup_key_hash=$2 AND deleted_at IS NULL`, [ORG_ID, hashKey(key)]);
    return back.rows[0] ? Number(back.rows[0].id) : null;
  }

  private async ensureContact(customerId: number, identity: IdentitySignals, channel: string): Promise<void> {
    if (!identity.email) return;
    await appPool.query(
      `INSERT INTO contact (org_id, customer_id, email, phone, source_channel, verify_state)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb)
       ON CONFLICT (org_id, customer_id, lower(email)) WHERE deleted_at IS NULL AND email IS NOT NULL
       DO NOTHING`,
      [ORG_ID, customerId, identity.email, identity.phone ?? null, channel, JSON.stringify({ email: { status: 'unverified', source: channel, time: new Date().toISOString() } })],
    );
  }

  /** 落 inquiry：同 external_ref 命中软删 → 复活；命中 active → 复用（不新建重复）；
   * reuseInquiryId（M6-02 同单判定）→ 复用既有询盘（同客户窗口内主题近似），仅重挂新 raw 与判定并留漏斗事件；否则新建。 */
  private async persistInquiry(
    raw: { id: number; channel: string; external_ref: string | null; raw_subject: string | null; lang: string | null },
    tri: TriageResult,
    customerId: number | null,
    traceId: string,
    requesterPersonId: number | null,
    actorUserId: number | null,
    reuseInquiryId: number | null = null,
  ): Promise<{ inquiryId: number; revived: boolean }> {
    const status = tri.disposition === 'accepted' ? 'active' : tri.disposition === 'review' ? 'review' : 'rejected';

    if (raw.external_ref) {
      const ex = await appPool.query(
        `SELECT id, deleted_at FROM inquiry WHERE org_id=$1 AND channel=$2 AND external_ref=$3`,
        [ORG_ID, raw.channel, raw.external_ref],
      );
      if (ex.rows.length > 0) {
        const id = Number(ex.rows[0].id);
        if (ex.rows[0].deleted_at) {
          // 复活：清软删 + 重挂新 raw + 更新判定，追加 revive 事件
          await appPool.query(
            `UPDATE inquiry SET deleted_at=NULL, raw_id=$2, customer_id=$3, triage=$4::jsonb, confidence=$5, score=$6, level=$7, status=$8, updated_at=now() WHERE id=$1`,
            [id, raw.id, customerId, JSON.stringify(tri.gates), tri.gates.identify.confidence, tri.score, tri.level, status],
          );
          await this.logFunnelEvent(id, null, 'S1', 'revive', traceId, actorUserId);
          return { inquiryId: id, revived: true };
        }
        // active 命中 → 复用（同键不重复入库），仅留新 raw 引用与判定
        await appPool.query(
          `UPDATE inquiry SET raw_id=$2, triage=$3::jsonb, confidence=$4, score=$5, level=$6, status=$7, updated_at=now() WHERE id=$1`,
          [id, raw.id, JSON.stringify(tri.gates), tri.gates.identify.confidence, tri.score, tri.level, status],
        );
        return { inquiryId: id, revived: false };
      }
    }

    // M6-02 同单合并：不新建询盘，既有询盘重挂新 raw + 刷新判定（阶段/归属/SLA 不动，已进入的转化流程不受影响）。
    // 不追加 funnel_event：投影取末条事件 to_stage 并以 created_at 刷新 stage_entered_at，归并非阶段变更，写入会误重置超时计时。
    if (reuseInquiryId != null) {
      await appPool.query(
        `UPDATE inquiry SET raw_id=$2, triage=COALESCE(triage,'{}'::jsonb) || $3::jsonb, updated_at=now()
          WHERE org_id=$1 AND id=$4 AND status='active' AND deleted_at IS NULL`,
        [
          ORG_ID,
          raw.id,
          JSON.stringify({ dedupMerge: { fromRawId: raw.id, channel: raw.channel, at: new Date().toISOString(), traceId } }),
          reuseInquiryId,
        ],
      );
      this.logger.log(JSON.stringify({ event: 'triplegate_same_deal_merge', rawId: raw.id, inquiryId: reuseInquiryId, customerId, traceId }));
      return { inquiryId: reuseInquiryId, revived: false };
    }

    const created = new Date();
    const ins = await appPool.query(
      `INSERT INTO inquiry (org_id, customer_id, raw_id, channel, external_ref, elements, purchase_stage, score, level, triage, confidence, funnel_stage, stage_entered_at, source, status, sla_due_at, created_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10::jsonb,$11,'S1',$12,$13,$14,$15,now())
       RETURNING id`,
      [
        ORG_ID,
        customerId,
        raw.id,
        raw.channel,
        raw.external_ref,
        JSON.stringify(tri.gates.identify.elements),
        tri.gates.identify.purchaseStage,
        tri.score,
        tri.level,
        JSON.stringify(tri.gates),
        tri.gates.identify.confidence,
        created,
        raw.channel === 'manual' ? 'manual' : 'auto',
        status,
        null,
      ],
    );
    const inquiryId = Number(ins.rows[0].id);
    await this.logFunnelEvent(inquiryId, null, 'S1', 'ingest', traceId, actorUserId);
    // SLA 首响截止（工作日历；A 级 4h，其余 24h 工作小时）
    await this.setSlaDue(inquiryId, created, tri.level);
    return { inquiryId, revived: false };
  }

  private async setSlaDue(inquiryId: number, anchor: Date, level: string): Promise<void> {
    const workHours = level === 'A' ? FR_A_WORK_HOURS : FR_OTHER_WORK_HOURS;
    const { deadline } = await this.cal.computeDeadline(anchor, workHours);
    await appPool.query(`UPDATE inquiry SET sla_due_at=$2 WHERE org_id=$1 AND id=$3`, [ORG_ID, deadline, inquiryId]);
  }

  private async logFunnelEvent(
    inquiryId: number,
    fromStage: string | null,
    toStage: string,
    eventType: string,
    traceId: string,
    actorUserId: number | null,
    reason?: string | null,
  ): Promise<void> {
    await appPool.query(
      `INSERT INTO funnel_event (org_id, inquiry_id, from_stage, to_stage, event_type, actor_user_id, reason, trace_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [ORG_ID, inquiryId, fromStage, toStage, eventType, actorUserId, reason ?? `triplegate:${eventType}`, traceId],
    );
  }

  /** 人工队列入队（due 按工作日历）。 */
  private async enqueueReview(refId: number, tri: TriageResult): Promise<void> {
    const queueType =
      tri.gates.dedup.decision === 'review' ? 'dedup_review' : tri.gates.identify.missingCritical ? 'missing_elements' : 'low_confidence_triage';
    const due = new Date();
    const { deadline } = await this.cal.computeDeadline(due, REVIEW_WORK_HOURS);
    await appPool.query(
      `INSERT INTO review_queue (org_id, queue_type, ref_type, ref_id, priority, reason, due_at)
       VALUES ($1,$2,'inquiry',$3,$4,$5,$6)`,
      [ORG_ID, queueType, refId, queueType === 'dedup_review' ? 3 : 5, tri.reviewReasons.join('; '), deadline],
    );
  }

  /**
   * 人工裁定（M2-03 台账可操作不可删除）：修正三道关的当前结论。
   * - 原始件 inquiry_raw 仅追加（GRANT + 触发器双层），因此不改原文与历史 gate，
   *   只在 inquiry.triage 追加 adjudication 覆盖「当前状态」，并关闭/重建人工队列项 + 审计留痕。
   * - to：active=放行入有效询盘（人工判断 → 改判）/ review=转人工·待审核判断（不算改判，只挂起等人工判断）/
   *   rejected=判为废单（可申诉，人工判断 → 改判）/ escalate=自己无法判定，提交上级判定（不改当前状态与等级，落「提交上级」待处理队列）。
   * - 留痕：人工判断结论写 triage.adjudication（处理人 actorUserId + 时间 + 原因）；转人工 / 提交上级只写 triage.manualTransfer，
   *   队列项另记 submitted_by_user_id，两者都不算「改判」，列表审核方式仍为「转人工·待审核判断」。
   * - gates：可同时更正三道关各自的当前结论（过滤/识别/查重），原结论记入 adjudication.gates.from。
   * - 已分派线索一律不能改判（含提交上级判定）：改判只针对未分派线索，避免改动已进入销售转化的结论；
   *   例外：仍挂着未闭环人工判断队列项（转人工·待审核）时结论本就未定，必须允许人工判别。
   * - 已进入转化流程（S3+）不允许改废单，应走「丢单」（funnel event）。
   * - 未过三道关（无关联询盘）的原始件：只支持人工直接放行入有效询盘（不重跑三道关），见 releaseUnprocessedRaw。
   */
  async adjudicate(input: {
    rawId: number;
    to: 'active' | 'review' | 'rejected' | 'escalate';
    level?: string | null;
    reason: string;
    actorUserId: number | null;
    actorRoles?: string[];
    gates?: AdjudicateGates;
  }): Promise<{
    inquiryId: number;
    status: string;
    level: string | null;
    reviewQueued: boolean;
    assigned: boolean;
    gates?: Record<string, { from: string; to: string }>;
    escalation?: { queueId: number; assignedRole: string; dueAt: string | null };
  }> {
    if (!input.reason || input.reason.trim().length === 0) throw new BadRequestException('人工裁定必须附理由（留痕）');
    if (!ADJUDICATE_TARGETS.includes(input.to)) throw new BadRequestException(`非法裁定结果: ${input.to}`);
    if (input.level && !['A', 'B', 'C', 'D'].includes(input.level)) throw new BadRequestException('非法等级');
    const gates = input.gates ?? {};
    if (gates.filter && !GATE_FILTER_VALUES.includes(gates.filter)) throw new BadRequestException('① 过滤关结论只能为「放行」或「拦截」');
    if (gates.identify && !GATE_IDENTIFY_VALUES.includes(gates.identify)) throw new BadRequestException('② 识别关结论只能为「要素齐备」或「关键要素缺失」');
    if (gates.dedup && !GATE_DEDUP_VALUES.includes(gates.dedup)) throw new BadRequestException('③ 查重关结论只能为「新客户」「同一客户合并」或「疑似重复待仲裁」');

    const { rows } = await appPool.query(
      `SELECT id, status, level, funnel_stage, owner_person_id, triage FROM inquiry
        WHERE org_id=$1 AND raw_id=$2 AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1`,
      [ORG_ID, input.rawId],
    );
    if (rows.length === 0) {
      // 台账里「未过三关」的件还没有关联询盘：人工直接放行入有效询盘（不重跑三道关），其余结论无询盘可落
      return this.releaseUnprocessedRaw({ ...input, gates });
    }
    const inq = rows[0] as {
      id: number;
      status: string;
      level: string | null;
      funnel_stage: string;
      owner_person_id: number | null;
      triage: unknown;
    };
    // 已分派线索不能改判（含提交上级判定）：改判只针对未分派线索，避免改动已进入销售转化的结论。
    // 例外：仍挂着未闭环人工判断队列项（转人工·待审核）时结论本就未定，必须允许人工判别，
    //   否则「转人工」挂起后没人能下结论。与列表 review_mode=pending 同一口径。
    const { rows: openRows } = await appPool.query(
      `SELECT 1 FROM review_queue
        WHERE org_id=$1 AND ref_type='inquiry' AND ref_id=$2 AND closed_at IS NULL
          AND queue_type IN ('low_confidence_triage','dedup_review','missing_elements','reject_appeal','level_fix','escalate_leader','escalate_admin')
        LIMIT 1`,
      [ORG_ID, inq.id],
    );
    const openReview = openRows.length > 0;
    if (inq.owner_person_id != null && !openReview) {
      throw new ConflictException({
        code: 'ALREADY_ASSIGNED',
        message: '该线索已分派且已判定，不能改判；改判仅限未分派线索或转人工（待审核）线索',
      });
    }
    // 销售线范围校验：销售只能改判本人有权查看的已分派线索（与 M3 线索列表同一范围口径）；
    //   未分派（公海）线索不在销售可见范围内，改判属市场部职责。市场线与高层保持既有全量口径。
    const perms = this.perms;
    if (perms && input.actorRoles?.some((r) => SALES_LINE_ROLES.has(r)) && input.actorUserId != null) {
      const vis = await this.visibleScope(input.actorUserId);
      const ownerPersonId = inq.owner_person_id == null ? null : Number(inq.owner_person_id);
      let inScope = false;
      if (vis && vis.scope === 'company') {
        inScope = true;
      } else if (vis && ownerPersonId != null) {
        if (vis.scope === 'department' && vis.deptId) {
          const { rows: d } = await appPool.query(`SELECT 1 FROM person WHERE id=$1 AND dept_id::text=$2`, [ownerPersonId, vis.deptId]);
          inScope = d.length > 0;
        } else {
          const userIds =
            vis.scope === 'team' ? [...(await perms.loadSubordinateIds(input.actorUserId))] : [String(input.actorUserId)];
          const { rows: ps } = await appPool.query(
            `SELECT 1 FROM icap_user WHERE org_id=$1 AND person_id=$2 AND deleted_at IS NULL AND id::text = ANY($3::text[])`,
            [ORG_ID, ownerPersonId, userIds],
          );
          inScope = ps.length > 0;
        }
      }
      if (!inScope) {
        throw new ForbiddenException({ code: 'OUT_OF_SCOPE', message: '该线索不在你的可见范围内，不能改判' });
      }
    }
    if (input.to === 'rejected' && !['S1', 'S2', 'lost'].includes(inq.funnel_stage)) {
      throw new ConflictException({
        code: 'REQUIRES_LOST_PATH',
        message: `询盘已进入 ${inq.funnel_stage}，不得改判为废单；请走「推进/回退阶段」置 lost（需主管复核）`,
      });
    }

    const traceId = randomUUID();
    const reason = input.reason.trim();
    const isEscalate = input.to === 'escalate';
    // 转人工（to=review）属「待审核判断」，不算人工判断结论：只写 manualTransfer 留痕，不写 adjudication，
    //   否则列表会把「转人工」误显示成「改判」。人工判断（active / rejected）才写 adjudication。
    const isTransfer = input.to === 'review';

    // 三道关人工结论：只覆盖 inquiry.triage 里的「当前结论」，原结论记进 adjudication.gates 留痕（原始件与历史判定不动）。
    const triage = isRecord(inq.triage) ? inq.triage : {};
    const curFilter = isRecord(triage.filter) ? triage.filter : {};
    const curIdentify = isRecord(triage.identify) ? triage.identify : {};
    const curDedup = isRecord(triage.dedup) ? triage.dedup : {};
    const gateChanges: Record<string, { from: string; to: string }> = {};
    const gatePatch: Record<string, unknown> = {};
    if (gates.filter) {
      gateChanges.filter = { from: curFilter.pass === false ? 'block' : 'pass', to: gates.filter };
      gatePatch.filter = { ...curFilter, pass: gates.filter === 'pass', manual: true };
    }
    if (gates.identify) {
      gateChanges.identify = { from: curIdentify.missingCritical === true ? 'incomplete' : 'complete', to: gates.identify };
      gatePatch.identify = { ...curIdentify, missingCritical: gates.identify === 'incomplete', manual: true };
    }
    if (gates.dedup) {
      gateChanges.dedup = { from: typeof curDedup.decision === 'string' ? curDedup.decision : 'new', to: gates.dedup };
      gatePatch.dedup = { ...curDedup, decision: gates.dedup, manual: true };
    }

    const at = new Date().toISOString();
    const gateTrace = Object.keys(gateChanges).length > 0 ? { gates: gateChanges } : {};
    const adjudication = {
      to: input.to,
      from: inq.status,
      reason,
      actorUserId: input.actorUserId,
      at,
      traceId,
      ...gateTrace,
    };
    const manualTransfer = {
      to: input.to,
      from: inq.status,
      reason,
      actorUserId: input.actorUserId,
      at,
      traceId,
      ...gateTrace,
    };
    // 转人工 / 提交上级都不是人工判断结论，只留痕「谁发起的、为什么」，结论待人工判断后再改判
    const patch = isTransfer || isEscalate ? { manualTransfer, ...gatePatch } : { adjudication, ...gatePatch };
    const queueType = input.level ? 'level_fix' : inq.status === 'rejected' ? 'reject_appeal' : 'low_confidence_triage';
    let reviewQueued = false;

    await tx(async (q) => {
      if (isEscalate) {
        // 提交上级判定：当前状态与等级一律不动，只把「无法判定 + 已确认的三关结论」留痕，等上级判定后再改判
        await q(
          `UPDATE inquiry SET triage=COALESCE(triage,'{}'::jsonb) || $2::jsonb, updated_at=now()
            WHERE org_id=$1 AND id=$3`,
          [ORG_ID, JSON.stringify(patch), inq.id],
        );
        return;
      }
      await q(
        `UPDATE inquiry SET status=$2, level=COALESCE($3, level), triage=COALESCE(triage,'{}'::jsonb) || $4::jsonb, updated_at=now()
          WHERE org_id=$1 AND id=$5`,
        [ORG_ID, input.to, input.level ?? null, JSON.stringify(patch), inq.id],
      );
      // 关闭既有未关闭的三关人工队列项 + 提交上级待处理项（结论回写，作为优化样本；处理人留痕在 outcome.actorUserId）
      await q(
        `UPDATE review_queue SET closed_at=now(), outcome=$3::jsonb
          WHERE org_id=$1 AND ref_type='inquiry' AND ref_id=$2 AND closed_at IS NULL
            AND queue_type IN ('low_confidence_triage','dedup_review','missing_elements','reject_appeal','level_fix','escalate_leader','escalate_admin')`,
        [ORG_ID, inq.id, JSON.stringify({ adjudicated: input.to, reason, actorUserId: input.actorUserId })],
      );
      if (isTransfer) {
        const due = new Date();
        // due 按工作日历（与自动路径同口径：复核 ≤4 工作小时）
        const { deadline } = await this.cal.computeDeadline(due, REVIEW_WORK_HOURS);
        const ins = await q(
          `INSERT INTO review_queue (org_id, queue_type, ref_type, ref_id, priority, reason, due_at, submitted_by_user_id)
           VALUES ($1,$2,'inquiry',$3,$4,$5,$6,$7) RETURNING id`,
          // 人工裁定只会产生 level_fix / reject_appeal / low_confidence_triage（dedup_review 属自动路径
          // enqueueReview 专查撞单），因此这里不存在高优先分支，恒取普通档 5。
          [ORG_ID, queueType, inq.id, 5, `人工裁定: ${reason}`, deadline, input.actorUserId],
        );
        reviewQueued = ins.rows.length > 0;
      }
    });

    // 自己无法判定 → 落「提交上级」待处理队列（≤4 工作小时），由上级判定后再改判；本条不改当前结论
    let escalation: { queueId: number; assignedRole: string; dueAt: string | null } | undefined;
    if (isEscalate) {
      if (!this.workbench) throw new BadRequestException('提交上级通道未启用，请联系系统管理员');
      if (input.actorUserId == null) throw new BadRequestException('无法识别提交人，不能提交上级判定');
      const r = await this.workbench.escalate(
        { kind: 'leader', refType: 'inquiry', refId: inq.id, reason },
        { userId: input.actorUserId, roles: input.actorRoles ?? [] },
      );
      escalation = { queueId: r.queueId, assignedRole: r.assignedRole, dueAt: r.dueAt };
    }

    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'user',$3,'triplegate_adjudicate','triplegate.raw',$4,$5,$6::jsonb)`,
      [
        ORG_ID,
        traceId,
        input.actorUserId,
        input.to === 'active' ? 'allow' : 'ask',
        String(input.rawId),
        JSON.stringify({
          rawId: input.rawId,
          inquiryId: inq.id,
          from: inq.status,
          to: input.to,
          level: input.level ?? null,
          reason,
          gates: gateChanges,
          escalation: escalation ?? null,
        }),
      ],
    );

    // 裁定为放行且尚无归属 → 尝试主链路自动分派（失败降级不阻断，可手动分派）
    let assigned = false;
    if (input.to === 'active' && inq.owner_person_id == null && this.assign) {
      try {
        await this.assign.assignInquiryFor(inq.id);
        assigned = true;
      } catch (e) {
        this.logger.warn(JSON.stringify({ event: 'assign_after_adjudicate_failed', inquiryId: inq.id, err: (e as Error).message, traceId }));
      }
    }

    this.logger.log(
      JSON.stringify({
        event: 'triplegate_adjudicate',
        rawId: input.rawId,
        inquiryId: inq.id,
        from: inq.status,
        to: input.to,
        level: input.level ?? null,
        gates: gateChanges,
        reviewQueued,
        escalated: escalation?.queueId ?? null,
        traceId,
      }),
    );
    return {
      inquiryId: inq.id,
      // 提交上级判定不改当前状态与等级：原样回传，避免前端误以为已改判
      status: isEscalate ? inq.status : input.to,
      level: isEscalate ? inq.level : (input.level ?? inq.level),
      reviewQueued,
      assigned,
      ...(Object.keys(gateChanges).length > 0 ? { gates: gateChanges } : {}),
      ...(escalation ? { escalation } : {}),
    };
  }

  /**
   * 未过三道关的原始件 → 人工直接放行入有效询盘（不重跑三道关）。
   * 台账行还没有关联询盘时，改判只支持「放行入有效询盘」：按人工结论新建 inquiry（S1）并留痕；
   * 原始件 inquiry_raw 仍仅追加不动。已按查重归并到别的询盘、或同渠道原始编号已有询盘时拒绝，避免重复建单。
   */
  private async releaseUnprocessedRaw(input: {
    rawId: number;
    to: 'active' | 'review' | 'rejected' | 'escalate';
    level?: string | null;
    reason: string;
    actorUserId: number | null;
    gates: AdjudicateGates;
  }): Promise<{
    inquiryId: number;
    status: string;
    level: string | null;
    reviewQueued: boolean;
    assigned: boolean;
    gates?: Record<string, { from: string; to: string }>;
  }> {
    const { rows } = await appPool.query(
      `SELECT id, channel, external_ref, triage_extract, confidence, merged_into_inquiry_id
         FROM inquiry_raw WHERE org_id=$1 AND id=$2`,
      [ORG_ID, input.rawId],
    );
    const raw = rows[0] as
      | {
          id: number;
          channel: string;
          external_ref: string | null;
          triage_extract: unknown;
          confidence: string | number | null;
          merged_into_inquiry_id: number | null;
        }
      | undefined;
    if (!raw) throw new NotFoundException(`inquiry_raw ${input.rawId} 不存在`);
    if (raw.merged_into_inquiry_id != null) {
      throw new ConflictException({
        code: 'RAW_MERGED',
        message: `该原始件已按查重归并到询盘 #${raw.merged_into_inquiry_id}，不能单独放行；请到该询盘处理`,
      });
    }
    if (input.to !== 'active') {
      throw new BadRequestException({
        code: 'RAW_NOT_TRIAGED',
        message: '该原始件尚未过三道关，改判只支持「放行入有效询盘」；需要其它结论请先执行「重跑三道关」',
      });
    }
    if (raw.external_ref) {
      const ex = await appPool.query(
        `SELECT id FROM inquiry WHERE org_id=$1 AND channel=$2 AND external_ref=$3 AND deleted_at IS NULL LIMIT 1`,
        [ORG_ID, raw.channel, raw.external_ref],
      );
      if (ex.rows.length > 0) {
        throw new ConflictException({
          code: 'INQUIRY_EXISTS',
          message: `同渠道原始编号已存在询盘 #${ex.rows[0].id}，请到该询盘处理`,
        });
      }
    }

    const reason = input.reason.trim();
    const traceId = randomUUID();
    const at = new Date().toISOString();
    const extract = isRecord(raw.triage_extract) ? raw.triage_extract : {};
    const elements = isRecord(extract.elements) ? extract.elements : {};
    const purchaseStage = typeof extract.purchaseStage === 'string' ? extract.purchaseStage : null;
    const gateChanges: Record<string, { from: string; to: string }> = {};
    if (input.gates.filter) gateChanges.filter = { from: 'unprocessed', to: input.gates.filter };
    if (input.gates.identify) gateChanges.identify = { from: 'unprocessed', to: input.gates.identify };
    if (input.gates.dedup) gateChanges.dedup = { from: 'unprocessed', to: input.gates.dedup };

    // 三道关结论按「人工放行」落：过滤放行 / 识别按人工选择 / 查重默认新客户，均标 manual 以便与 AI 判定区分。
    const triage = {
      filter: { pass: true, category: 'clean', confidence: 1, reason: '人工放行（原始件未过三道关）', manual: true },
      identify: {
        elements,
        purchaseStage,
        confidence: 1,
        missingCritical: input.gates.identify === 'incomplete',
        reason: '人工放行（原始件未过三道关）',
        manual: true,
      },
      dedup: {
        decision: input.gates.dedup ?? 'new',
        confidence: 1,
        reason: '人工放行（原始件未过三道关）',
        manual: true,
      },
      adjudication: {
        to: 'active',
        from: 'unprocessed',
        reason,
        actorUserId: input.actorUserId,
        at,
        traceId,
        manualRelease: true,
        ...(Object.keys(gateChanges).length > 0 ? { gates: gateChanges } : {}),
      },
    };

    const created = new Date();
    const ins = await appPool.query(
      `INSERT INTO inquiry (org_id, customer_id, raw_id, channel, external_ref, elements, purchase_stage, score, level, triage, confidence, funnel_stage, stage_entered_at, source, status, created_at)
       VALUES ($1,NULL,$2,$3,$4,$5::jsonb,$6,NULL,$7,$8::jsonb,$9,'S1',$10,'manual','active',now())
       RETURNING id`,
      [
        ORG_ID,
        raw.id,
        raw.channel,
        raw.external_ref,
        JSON.stringify(elements),
        purchaseStage,
        input.level ?? null,
        JSON.stringify(triage),
        raw.confidence ?? null,
        created,
      ],
    );
    const inquiryId = Number(ins.rows[0].id);
    await this.logFunnelEvent(inquiryId, null, 'S1', 'ingest', traceId, input.actorUserId, `triplegate:manual_release（${reason}）`);
    // SLA 首响截止（工作日历；A 级 4h，其余 24h 工作小时）
    await this.setSlaDue(inquiryId, created, input.level ?? '');

    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'user',$3,'triplegate_adjudicate','triplegate.raw','allow',$4,$5::jsonb)`,
      [
        ORG_ID,
        traceId,
        input.actorUserId,
        String(input.rawId),
        JSON.stringify({
          rawId: input.rawId,
          inquiryId,
          from: 'unprocessed',
          to: 'active',
          level: input.level ?? null,
          reason,
          gates: gateChanges,
          manualRelease: true,
        }),
      ],
    );

    // 放行后尝试主链路自动分派（失败降级不阻断，可手动分派）
    let assigned = false;
    if (this.assign) {
      try {
        await this.assign.assignInquiryFor(inquiryId);
        assigned = true;
      } catch (e) {
        this.logger.warn(JSON.stringify({ event: 'assign_after_manual_release_failed', inquiryId, err: (e as Error).message, traceId }));
      }
    }

    this.logger.log(JSON.stringify({ event: 'triplegate_manual_release', rawId: input.rawId, inquiryId, to: 'active', level: input.level ?? null, assigned, traceId }));
    return {
      inquiryId,
      status: 'active',
      level: input.level ?? null,
      reviewQueued: false,
      assigned,
      ...(Object.keys(gateChanges).length > 0 ? { gates: gateChanges } : {}),
    };
  }

  /**
   * 转人工（M2 审核方式三态：AI → 转人工·待审核判断 → 改判）。
   * AI 无法判断时把线索挂起等人工判断：只置 status=review 并落人工判断队列（≤4 工作小时），
   * 不改三道关结论、不写 triage.adjudication（因此不算「改判」，列表仍显示「转人工·待审核判断」）。
   * 处理人留痕：triage.manualTransfer.actorUserId（发起人 + 时间 + 原因 + traceId）+ review_queue.submitted_by_user_id。
   * 已分派线索一律拒绝（与改判同口径）；已有未闭环人工判断队列项时幂等，不重复入队。
   */
  async transferToManual(input: { rawId: number; reason: string; actorUserId: number | null }): Promise<{
    inquiryId: number;
    status: string;
    reviewQueued: boolean;
    queueId: number | null;
    alreadyPending: boolean;
    traceId: string;
  }> {
    const reason = String(input.reason ?? '').trim();
    if (!reason) throw new BadRequestException('转人工必须填写说明（留痕）');
    const { rows } = await appPool.query(
      `SELECT id, status, owner_person_id FROM inquiry
        WHERE org_id=$1 AND raw_id=$2 AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1`,
      [ORG_ID, input.rawId],
    );
    if (rows.length === 0) {
      throw new ConflictException({ code: 'RAW_NOT_TRIAGED', message: '该原始件尚未过三道关，无法转人工' });
    }
    const inq = rows[0] as { id: number; status: string; owner_person_id: number | null };
    if (inq.owner_person_id != null) {
      throw new ConflictException({ code: 'ALREADY_ASSIGNED', message: '该线索已分派，不能转人工；转人工与改判仅限未分派线索' });
    }

    const traceId = randomUUID();
    const { rows: open } = await appPool.query(
      `SELECT id FROM review_queue
        WHERE org_id=$1 AND ref_type='inquiry' AND ref_id=$2 AND closed_at IS NULL
          AND queue_type IN ('low_confidence_triage','dedup_review','missing_elements','reject_appeal','level_fix','escalate_leader','escalate_admin')
        ORDER BY priority, due_at NULLS LAST LIMIT 1`,
      [ORG_ID, inq.id],
    );
    const alreadyPending = open.length > 0;
    let queueId: number | null = alreadyPending ? Number(open[0].id) : null;
    const manualTransfer = { to: 'review', from: inq.status, reason, actorUserId: input.actorUserId, at: new Date().toISOString(), traceId };

    await tx(async (q) => {
      await q(
        `UPDATE inquiry SET status='review', triage=COALESCE(triage,'{}'::jsonb) || $2::jsonb, updated_at=now()
          WHERE org_id=$1 AND id=$3`,
        [ORG_ID, JSON.stringify({ manualTransfer }), inq.id],
      );
      if (!alreadyPending) {
        // due 按工作日历（与自动路径同口径：人工判断 ≤4 工作小时）
        const { deadline } = await this.cal.computeDeadline(new Date(), REVIEW_WORK_HOURS);
        const ins = await q(
          `INSERT INTO review_queue (org_id, queue_type, ref_type, ref_id, priority, reason, due_at, submitted_by_user_id)
           VALUES ($1,'low_confidence_triage','inquiry',$2,5,$3,$4,$5) RETURNING id`,
          [ORG_ID, inq.id, `转人工: ${reason}`, deadline, input.actorUserId],
        );
        queueId = ins.rows.length > 0 ? Number(ins.rows[0].id) : null;
      }
    });

    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'user',$3,'triplegate_transfer_manual','triplegate.raw','ask',$4,$5::jsonb)`,
      [
        ORG_ID,
        traceId,
        input.actorUserId,
        String(input.rawId),
        JSON.stringify({ rawId: input.rawId, inquiryId: inq.id, from: inq.status, to: 'review', reason, queueId, alreadyPending }),
      ],
    );
    this.logger.log(JSON.stringify({ event: 'triplegate_transfer_manual', rawId: input.rawId, inquiryId: inq.id, queueId, alreadyPending, traceId }));
    return { inquiryId: inq.id, status: 'review', reviewQueued: !alreadyPending, queueId, alreadyPending, traceId };
  }

  /**
   * 有效询盘列表（M2-01，只读投影列展示；归属/漏斗权威在 ownership/事件）。
   * 除投影列外，还要回答「这单是谁审的、谁分的」：
   *  - review_mode/reviewer：审核方式三态——pending=转人工（待审核判断，存在未闭环人工判断队列项）/
   *    manual=改判（人工已判断，inquiry.triage.adjudication 为权威信号）/ ai=AI 判定；reviewer 为处理人留痕，
   *    transfer_by 为转人工 / 提交上级的发起人（两者都不算改判）。
   *  - assigner：未分派（无归属人）=「未分派」；自主领取（owner_source=claim）=「认领」；
   *    人工分派 / 改派（ownership.actor_user_id 有值，如销售部主管 / 经理）= 操作人姓名；其余（自动分派 / 回收 / 继承）=「AI」；
   *  - owner_name：归属人显示姓名而非 person 编号（person 为 HR 只读主数据）。
   *  - sea / assign_note / manual_assignable：AI 分派结论与「手动分派」可见性——未分派且 AI 未落到人
   *    （公海兜底 / 无任何归属记录）时才允许人工指定归属销售，已分派线索不显示（不夺单）。
   *  - subject：原始件主题（inquiry_raw.raw_subject），列表直接展示便于按内容识别。
   *  - assigned_at：分派时间（当前归属记录最近一次写入时刻，M3 线索列表末列用；无归属记录为空）。
   *  - current_status：当前状态（结果值，与阶段名一一对应，如 S5已二次跟进 / S4背调未通过 / S8已丢单）；
   *    派生口径在 domain resolveFunnelStatus，本层只负责把三道关状态、归属人、最新背调报告与丢单前阶段取齐。
   * mine=true：只返回「本人有权查看」的询盘（M3 转化漏斗线索列表用）——按 inquiry:view 的授予范围并按职级收紧：
   *   company 全量 / department 归属人同部门 / team 本人及全部下级 / self 仅本人；
   *   公海线索（无归属人）全员可见，一并列出（认领仍在 M3-06 分派与公海页操作）。缺省（不传 mine）保持全量，M2 市场部视图不受影响。
   */
  /**
   * 本人对 inquiry:view 的最宽可及范围（与 PermissionGuard 同一判定口径：deny 优先 → null；
   * 授予范围再按 person.class 推导的职级范围收紧）。只算「范围档」，单行判定仍由守卫/各服务负责。
   */
  private async visibleScope(userId: number): Promise<{ scope: Scope; deptId: string } | null> {
    const perms = this.perms;
    if (!perms) return null;
    const grants = (await perms.getGrants(userId)).filter((g) => g.capability === 'inquiry:view' || g.capability === '*');
    if (grants.length === 0 || grants.some((g) => g.effect === 'deny')) return null;
    const org = await perms.loadOrgIdentity(userId);
    const rank = scopeFromClass(org.personClass);
    const width: Record<Scope, number> = { self: 1, team: 2, department: 3, company: 4 };
    const best = grants
      .filter((g) => g.effect === 'allow')
      .map((g) => (rank && width[g.scope] > width[rank] ? rank : g.scope))
      .sort((a, b) => width[b] - width[a])[0];
    return best ? { scope: best, deptId: org.deptId } : null;
  }

  async listValid(
    filter: { level?: string; channel?: string; limit?: number; actorUserId?: number; mine?: boolean; includeReview?: boolean } = {},
  ): Promise<unknown[]> {
    if (filter.level && !['A', 'B', 'C', 'D'].includes(filter.level)) throw new BadRequestException('非法等级');
    // 本人可见范围：先按授予 + 职级算出最宽可及档，再落到「可见 person 编号 / 可见部门」两个过滤条件之一。
    let visiblePersonIds: number[] | null = null;
    let visibleDeptId: string | null = null;
    if (filter.mine) {
      const perms = this.perms;
      if (!perms || filter.actorUserId == null) throw new BadRequestException('无法判定本人可见范围');
      const vis = await this.visibleScope(filter.actorUserId);
      if (vis === null) return []; // 无授权或被 deny：一条也不给
      if (vis.scope !== 'company') {
        if (vis.scope === 'department' && vis.deptId) {
          visibleDeptId = vis.deptId;
        } else {
          // team：本人在闭包内取全部下级；self / 部门缺失回落：仅本人
          const userIds =
            vis.scope === 'team' ? [...(await perms.loadSubordinateIds(filter.actorUserId))] : [String(filter.actorUserId)];
          const { rows: ps } = await appPool.query(
            `SELECT DISTINCT person_id FROM icap_user
              WHERE org_id=$1 AND person_id IS NOT NULL AND deleted_at IS NULL AND id::text = ANY($2::text[])`,
            [ORG_ID, userIds],
          );
          visiblePersonIds = ps.map((r) => Number(r.person_id));
          // 不因空集早退：公海线索（无归属人）全员可见，账号未关联人员主数据时仍能列到公海
        }
      }
    }
    const params: unknown[] = [ORG_ID];
    // includeReview：M2 列表要把「转人工·待审核判断」（status=review）一并列出，供人工判断后改判；
    //   缺省仍只列有效询盘（M3 线索列表 / M6 分派规则页口径不变）。
    const statusCond = filter.includeReview ? `i.status IN ('active','review')` : `i.status='active'`;
    let where = `i.org_id=$1 AND i.deleted_at IS NULL AND ${statusCond}`;
    if (filter.level) {
      params.push(filter.level);
      where += ` AND i.level=$${params.length}`;
    }
    if (filter.channel) {
      params.push(filter.channel);
      where += ` AND i.channel=$${params.length}`;
    }
    if (visiblePersonIds) {
      params.push(visiblePersonIds);
      // 公海线索（无归属人）不受私海范围限制，一并列出
      where += ` AND (i.owner_person_id IS NULL OR i.owner_person_id = ANY($${params.length}::bigint[]))`;
    }
    if (visibleDeptId) {
      params.push(visibleDeptId);
      where += ` AND (i.owner_person_id IS NULL OR ow.dept_id = $${params.length})`;
    }
    params.push(Math.min(filter.limit ?? 50, 200));
    const { rows } = await appPool.query(
      `SELECT i.id, i.raw_id, i.channel, i.external_ref, i.customer_id, i.score, i.level, i.funnel_stage, i.funnel_sub_stage,
              i.owner_person_id, i.sla_due_at, i.created_at, i.stage_entered_at, i.status,
              r.raw_subject                                               AS subject,
              -- 当前状态（结果值）派生所需：丢单前阶段 + 最新背调报告结论
              le.from_stage                                               AS lost_from_stage,
              br.review_status                                            AS diligence_review_status,
              br.redline                                                  AS diligence_redline,
              (i.triage ? 'adjudication')                                AS is_adjudicated,
              i.triage->'adjudication'->>'reason'                        AS adjudication_reason,
              i.triage->'adjudication'->>'at'                            AS adjudicated_at,
              -- 审核方式三态：pending=转人工（待审核判断）/ manual=改判（人工已判断）/ ai=AI 判定
              CASE WHEN rv.open_review THEN 'pending'
                   WHEN i.triage ? 'adjudication' THEN 'manual'
                   ELSE 'ai' END                                        AS review_mode,
              -- 处理人留痕：改判后为人工判断处理人；待审核判断时带出转人工发起人；未经人工为 AI
              CASE WHEN rv.open_review THEN COALESCE('待人工判断（转自 ' || mt.display_name || '）', '待人工判断')
                   WHEN i.triage ? 'adjudication' THEN COALESCE(adj.display_name, '人工')
                   ELSE 'AI' END                                        AS reviewer,
              mt.display_name                                            AS transfer_by,
              CASE
                WHEN i.owner_person_id IS NULL THEN '未分派'
                WHEN o.owner_source = 'claim' THEN '认领'
                WHEN au.display_name IS NOT NULL THEN au.display_name
                ELSE 'AI'
              END                                                          AS assigner,
              -- 分派时间：归属记录最近一次写入时刻（分派 / 改派 / 认领 / 回收均会刷新）；无归属记录时为空
              o.updated_at                                               AS assigned_at,
              o.owner_source,
              o.sea                                                      AS sea,
              o.note                                                     AS assign_note,
              -- 手动分派可见性：有效且未分派且 AI 未落到人（公海兜底 / 无任何归属记录：分派异常、撞单待仲裁）；
              -- 「转人工·待审核判断」（status=review）不在此列，结论未出不得分派
              (i.status='active' AND i.owner_person_id IS NULL AND (o.sea IS NULL OR o.sea = 'public')) AS manual_assignable,
              COALESCE(ow.real_name, '未分配')                            AS owner_name
         FROM inquiry i
         LEFT JOIN LATERAL (
           -- owner_person_id 存 person 编号；同一客户的询盘共享一条归属记录（客户级为权威）
           SELECT o2.owner_source, o2.actor_user_id, o2.sea, o2.note, o2.updated_at FROM ownership o2
            WHERE o2.org_id=i.org_id AND o2.deleted_at IS NULL
              AND ((i.customer_id IS NOT NULL AND o2.entity_type='customer' AND o2.entity_id=i.customer_id)
                OR (i.customer_id IS NULL     AND o2.entity_type='inquiry'  AND o2.entity_id=i.id))
            ORDER BY (o2.entity_type='customer')::int DESC, o2.updated_at DESC LIMIT 1
         ) o ON true
         -- 改判人：triage.adjudication.actorUserId 存 icap_user.id；非数字脏值不参与 cast（避免整查询报错）
         LEFT JOIN icap_user adj
                ON adj.id = CASE WHEN i.triage->'adjudication'->>'actorUserId' ~ '^[0-9]+$'
                                 THEN (i.triage->'adjudication'->>'actorUserId')::bigint END
               AND adj.org_id = i.org_id AND adj.deleted_at IS NULL
         LEFT JOIN icap_user au ON au.id = o.actor_user_id AND au.org_id = i.org_id AND au.deleted_at IS NULL
         -- 转人工 / 提交上级发起人：triage.manualTransfer.actorUserId 存 icap_user.id（不算改判，仅留痕）
         LEFT JOIN icap_user mt
                ON mt.id = CASE WHEN i.triage->'manualTransfer'->>'actorUserId' ~ '^[0-9]+$'
                                THEN (i.triage->'manualTransfer'->>'actorUserId')::bigint END
               AND mt.org_id = i.org_id AND mt.deleted_at IS NULL
         LEFT JOIN person ow ON ow.id = i.owner_person_id
         LEFT JOIN inquiry_raw r ON r.id = i.raw_id AND r.org_id = i.org_id
         LEFT JOIN LATERAL (
           -- 未闭环的人工判断队列项（三关复核 / 提交上级）→ 该单处于「转人工·待审核判断」
           SELECT EXISTS (
             SELECT 1 FROM review_queue rq
              WHERE rq.org_id=i.org_id AND rq.ref_type='inquiry' AND rq.ref_id=i.id AND rq.closed_at IS NULL
                AND rq.queue_type IN ('low_confidence_triage','dedup_review','missing_elements','level_fix','reject_appeal','escalate_leader','escalate_admin')
           ) AS open_review
         ) rv ON true
         -- 末条漏斗事件：丢单时用它的 from_stage 拼「S?已丢单」（如 S5已丢单 / S8已丢单）
         LEFT JOIN LATERAL (
           SELECT fe.from_stage FROM funnel_event fe
            WHERE fe.org_id=i.org_id AND fe.inquiry_id=i.id
            ORDER BY fe.created_at DESC, fe.id DESC LIMIT 1
         ) le ON true
         -- 最新一份背调报告（优先本询盘，其次同客户）：S4 结果值区分 已背调 / 待背调 / 背调未通过
         LEFT JOIN LATERAL (
           SELECT b.review_status, b.redline FROM background_report b
            WHERE b.org_id=i.org_id
              AND (b.inquiry_id=i.id OR (i.customer_id IS NOT NULL AND b.customer_id=i.customer_id))
            ORDER BY (b.inquiry_id=i.id)::int DESC, b.created_at DESC, b.id DESC LIMIT 1
         ) br ON true
        WHERE ${where} ORDER BY i.sla_due_at NULLS LAST, i.created_at DESC LIMIT $${params.length}`,
      params,
    );
    // 超时预警列（M6 超时规则）：按「下一步待执行环节」的「完成时间 / 预警时间」逐行计算，
    // 文案写明还没执行的那个环节将超时或已超时（如当前状态 S5已二次跟进 → 写「三次跟进」）；正常态为 null。
    // 计时起点 = 进入当前阶段 / 环节的时刻（上一环节完成时刻）。规则未注入时回落领域默认，保证列表恒可用。
    const cal: Calendar = await this.cal.calendar();
    const rules = (await this.stageTimeout?.rules()) ?? DEFAULT_STAGE_TIMEOUT_RULES;
    const now = new Date();
    return rows.map((r) => {
      const entered = r.stage_entered_at ? new Date(r.stage_entered_at as string) : null;
      const elapsed = entered ? diffWorkHours(cal, entered, now, [], 'all') : 0;
      // 当前状态（结果值）与下一步待执行环节共用同一份派生输入
      const statusInput = {
        stage: r.funnel_stage,
        subStage: r.funnel_sub_stage,
        inquiryStatus: r.status,
        assigned: r.owner_person_id != null,
        diligenceReviewStatus: r.diligence_review_status,
        diligenceRedline: r.diligence_redline,
        lostFromStage: r.lost_from_stage,
      };
      const st = StageTimeoutService.assess(rules, statusInput, elapsed);
      return {
        ...r,
        stage_timeout: st.text,
        stage_timeout_level: st.level,
        // 当前状态（结果值）：与阶段名一一对应；列表列直接展示，不再让使用者自己拼阶段与环节
        current_status: resolveFunnelStatus(statusInput),
      };
    });
  }
}

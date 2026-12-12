// 三道关编排服务（WP-05 / M2-01-02、M2-01-03、M2-01-04、M2-02、M6-01/02）。
// 流程：读 inquiry_raw → 启发式 Agent 信号 → 实体查重 → 域纯函数 runTripgate 判定 → 落库：
//   rejected：inquiry status=rejected（废单，可申诉）；
//   review：inquiry status=review + review_queue（低置信/疑似/要素缺失，due 按工作日历）；
//   accepted：upsert customer（部分唯一 dedup_key，命中他人私海禁静默并入）+ contact + inquiry(active) + funnel_event(S1)。
// 同 external_ref 命中软删行 → 复活（清 deleted_at + 新 raw + funnel_event=revive），禁止新建重复（uq_inquiry_ext）。
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { appPool, tx } from '@icap/db';
import {
  customerDedupKey,
  runTripgate,
  type TriageResult,
  type IdentitySignals,
} from '@icap/domain';
import { analyzeRaw } from './agent.js';
import { CalendarService } from '../sla/calendar.service.js';
import { AssignService } from '../assign/assign.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const REVIEW_WORK_HOURS = 4; // 人工复核 ≤4 工作小时（M6-06/D3.15）
const FR_A_WORK_HOURS = 4; // A 级首响 ≤4 工作小时
const FR_OTHER_WORK_HOURS = 24; // 其余 ≤24 工作小时

function hashKey(k: string): string {
  return createHash('sha256').update(k).digest('hex');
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
  constructor(private readonly cal: CalendarService, @Optional() private readonly assign?: AssignService) {}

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
    const analysis = analyzeRaw({ body: raw.raw_body, subject: raw.raw_subject, hints: opts.identityHints });
    const dedup = await this.lookupDedup(analysis.identity, opts.requesterPersonId ?? null);
    const tri = runTripgate(
      {
        filter: analysis.filter,
        identify: { elements: analysis.elements, extractConfidence: analysis.extractConfidence, scoreDims: analysis.scoreDims },
        dedup,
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

    const { inquiryId, revived: r } = await this.persistInquiry(raw, tri, customerId, traceId, opts.requesterPersonId ?? null, opts.actorUserId ?? null);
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

  /** 查重：命中 active 客户（强键）→ 高相似 + 归属判定；命中他人私海 → decideDedup 转 review。 */
  private async lookupDedup(identity: IdentitySignals, requesterPersonId: number | null) {
    const key = customerDedupKey(identity);
    if (!key) return { similarity: 0.2, requesterPersonId };
    const { rows } = await appPool.query(
      `SELECT c.id, o.owner_person_id
         FROM customer c
         LEFT JOIN ownership o ON o.org_id=c.org_id AND o.entity_type='customer' AND o.entity_id=c.id AND o.deleted_at IS NULL
        WHERE c.org_id=$1 AND c.dedup_key_hash=$2 AND c.deleted_at IS NULL
        LIMIT 1`,
      [ORG_ID, hashKey(key)],
    );
    if (rows.length === 0) return { similarity: 0.2, requesterPersonId };
    return {
      similarity: 0.95,
      matchedCustomerId: Number(rows[0].id),
      targetOwnerPersonId: rows[0].owner_person_id != null ? Number(rows[0].owner_person_id) : null,
      requesterPersonId,
    };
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

  /** 落 inquiry：同 external_ref 命中软删 → 复活；命中 active → 复用（不新建重复）；否则新建。 */
  private async persistInquiry(
    raw: { id: number; channel: string; external_ref: string | null; raw_subject: string | null; lang: string | null },
    tri: TriageResult,
    customerId: number | null,
    traceId: string,
    requesterPersonId: number | null,
    actorUserId: number | null,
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

  private async logFunnelEvent(inquiryId: number, fromStage: string | null, toStage: string, eventType: string, traceId: string, actorUserId: number | null): Promise<void> {
    await appPool.query(
      `INSERT INTO funnel_event (org_id, inquiry_id, from_stage, to_stage, event_type, actor_user_id, reason, trace_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [ORG_ID, inquiryId, fromStage, toStage, eventType, actorUserId, `triplegate:${eventType}`, traceId],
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
   * - to：active=放行入有效询盘 / review=转人工复核 / rejected=判为废单（可申诉）。
   * - 已进入转化流程（S3+）不允许改废单，应走「丢单」（funnel event）。
   */
  async adjudicate(input: {
    rawId: number;
    to: 'active' | 'review' | 'rejected';
    level?: string | null;
    reason: string;
    actorUserId: number | null;
  }): Promise<{ inquiryId: number; status: string; level: string | null; reviewQueued: boolean; assigned: boolean }> {
    if (!input.reason || input.reason.trim().length === 0) throw new BadRequestException('人工裁定必须附理由（留痕）');
    if (!['active', 'review', 'rejected'].includes(input.to)) throw new BadRequestException(`非法裁定结果: ${input.to}`);
    if (input.level && !['A', 'B', 'C', 'D'].includes(input.level)) throw new BadRequestException('非法等级');

    const { rows } = await appPool.query(
      `SELECT id, status, level, funnel_stage, owner_person_id FROM inquiry
        WHERE org_id=$1 AND raw_id=$2 AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1`,
      [ORG_ID, input.rawId],
    );
    if (rows.length === 0) {
      throw new ConflictException({ code: 'RAW_NOT_TRIAGED', message: '该原始件尚未过三道关，请先执行「重跑三道关」' });
    }
    const inq = rows[0] as { id: number; status: string; level: string | null; funnel_stage: string; owner_person_id: number | null };
    if (input.to === 'rejected' && !['S1', 'S2', 'lost'].includes(inq.funnel_stage)) {
      throw new ConflictException({
        code: 'REQUIRES_LOST_PATH',
        message: `询盘已进入 ${inq.funnel_stage}，不得改判为废单；请走「推进/回退阶段」置 lost（需主管复核）`,
      });
    }

    const traceId = randomUUID();
    const reason = input.reason.trim();
    const adjudication = { to: input.to, from: inq.status, reason, actorUserId: input.actorUserId, at: new Date().toISOString(), traceId };
    const queueType = input.level ? 'level_fix' : inq.status === 'rejected' ? 'reject_appeal' : 'low_confidence_triage';
    let reviewQueued = false;

    await tx(async (q) => {
      await q(
        `UPDATE inquiry SET status=$2, level=COALESCE($3, level), triage=COALESCE(triage,'{}'::jsonb) || jsonb_build_object('adjudication', $4::jsonb), updated_at=now()
          WHERE org_id=$1 AND id=$5`,
        [ORG_ID, input.to, input.level ?? null, JSON.stringify(adjudication), inq.id],
      );
      // 关闭既有未关闭的三关人工队列项（结论回写，作为优化样本）
      await q(
        `UPDATE review_queue SET closed_at=now(), outcome=$3::jsonb
          WHERE org_id=$1 AND ref_type='inquiry' AND ref_id=$2 AND closed_at IS NULL
            AND queue_type IN ('low_confidence_triage','dedup_review','missing_elements','reject_appeal','level_fix')`,
        [ORG_ID, inq.id, JSON.stringify({ adjudicated: input.to, reason, actorUserId: input.actorUserId })],
      );
      if (input.to === 'review') {
        const due = new Date();
        // due 按工作日历（与自动路径同口径：复核 ≤4 工作小时）
        const { deadline } = await this.cal.computeDeadline(due, REVIEW_WORK_HOURS);
        const ins = await q(
          `INSERT INTO review_queue (org_id, queue_type, ref_type, ref_id, priority, reason, due_at)
           VALUES ($1,$2,'inquiry',$3,$4,$5,$6) RETURNING id`,
          // 人工裁定只会产生 level_fix / reject_appeal / low_confidence_triage（dedup_review 属自动路径
          // enqueueReview 专查撞单），因此这里不存在高优先分支，恒取普通档 5。
          [ORG_ID, queueType, inq.id, 5, `人工裁定: ${reason}`, deadline],
        );
        reviewQueued = ins.rows.length > 0;
      }
    });

    await appPool.query(
      `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
       VALUES ($1,$2,'user',$3,'triplegate_adjudicate','triplegate.raw',$4,$5,$6::jsonb)`,
      [
        ORG_ID,
        traceId,
        input.actorUserId,
        input.to === 'active' ? 'allow' : 'ask',
        String(input.rawId),
        JSON.stringify({ rawId: input.rawId, inquiryId: inq.id, from: inq.status, to: input.to, level: input.level ?? null, reason }),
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

    this.logger.log(JSON.stringify({ event: 'triplegate_adjudicate', rawId: input.rawId, inquiryId: inq.id, from: inq.status, to: input.to, level: input.level ?? null, reviewQueued, traceId }));
    return { inquiryId: inq.id, status: input.to, level: input.level ?? inq.level, reviewQueued, assigned };
  }

  /**
   * 有效询盘列表（M2-01，只读投影列展示；归属/漏斗权威在 ownership/事件）。
   * 除投影列外，还要回答「这单是谁审的、谁分的」：
   *  - review_mode/reviewer：inquiry.triage.adjudication 是人工改判的唯一权威信号（无则为 AI 判定）；
   *  - assigner：ownership.actor_user_id 有值即人工操作（认领/改派/释放），自主领取回落到归属人，其余为 AI；
   *  - owner_name：归属人显示姓名而非 person 编号（person 为 HR 只读主数据）。
   */
  async listValid(filter: { level?: string; channel?: string; limit?: number } = {}): Promise<unknown[]> {
    if (filter.level && !['A', 'B', 'C', 'D'].includes(filter.level)) throw new BadRequestException('非法等级');
    const params: unknown[] = [ORG_ID];
    let where = `i.org_id=$1 AND i.deleted_at IS NULL AND i.status='active'`;
    if (filter.level) {
      params.push(filter.level);
      where += ` AND i.level=$${params.length}`;
    }
    if (filter.channel) {
      params.push(filter.channel);
      where += ` AND i.channel=$${params.length}`;
    }
    params.push(Math.min(filter.limit ?? 50, 200));
    const { rows } = await appPool.query(
      `SELECT i.id, i.channel, i.external_ref, i.customer_id, i.score, i.level, i.funnel_stage,
              i.owner_person_id, i.sla_due_at, i.created_at,
              (i.triage ? 'adjudication')                                AS is_adjudicated,
              i.triage->'adjudication'->>'reason'                        AS adjudication_reason,
              i.triage->'adjudication'->>'at'                            AS adjudicated_at,
              CASE WHEN i.triage ? 'adjudication' THEN 'manual' ELSE 'ai' END AS review_mode,
              COALESCE(adj.display_name, 'AI')                           AS reviewer,
              COALESCE(au.display_name, CASE WHEN o.owner_source = 'claim' THEN ow.real_name END, 'AI') AS assigner,
              o.owner_source,
              COALESCE(ow.real_name, '未分配')                            AS owner_name
         FROM inquiry i
         LEFT JOIN LATERAL (
           -- owner_person_id 存 person 编号；同一客户的询盘共享一条归属记录（客户级为权威）
           SELECT o2.owner_source, o2.actor_user_id FROM ownership o2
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
         LEFT JOIN person ow ON ow.id = i.owner_person_id
        WHERE ${where} ORDER BY i.sla_due_at NULLS LAST, i.created_at DESC LIMIT $${params.length}`,
      params,
    );
    return rows;
  }
}

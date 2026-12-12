// 首响 / 跟进编排（WP-12 / M3-02-01、M3-02-05、M6-07）。
// 首响 Agent 本阶段 mock：接入 M7 RAG 门控（承诺类仅引用已验证知识）→ 落 inquiry_draft（待人工审定）。
// 硬门控：100% 人工审定后方可发；承诺类强制主管及以上审定 + 仅引用 M7 已验证；越权发件 100% 执行前拦截 + 审计；
//   通道合规（consent + SPF/DKIM/DMARC + IP/频率，本阶段 mock 校验）；未"确认可开发"不触达（复用 WP-11 门）。
// 自动回执即时但不计首响；首响达标按工作日历（锚点=有效询盘入库）。判定口径下沉 @icap/domain。
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool } from '@icap/db';
import {
  assessFirstResponseMet,
  canApproveDraft,
  canDraftTransition,
  canSend,
  checkSendAuthorization,
  commitRefsOk,
  countsAsFirstResponse,
  evaluateChannelCompliance,
  firstResponseSlaWorkHours,
  receiptTier,
  type ChannelCompliance,
  type DraftKind,
  type DraftStatus,
  type DraftTier,
  type KnowledgeRefInput,
} from '@icap/domain';
import { CalendarService } from '../sla/calendar.service.js';
import { DiligenceService } from '../diligence/diligence.service.js';
import { KnowledgeService } from '../knowledge/knowledge.service.js';
import { FunnelService } from '../funnel/funnel.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
// 本阶段通道合规为 mock 配置（P2 接真实 DNS/发送域校验 + IP 预热监控 + 频率计数）。
const CHANNEL_COMPLIANCE: Record<string, ChannelCompliance> = {
  email: { spf: true, dkim: true, dmarc: true, ipWarmedUp: true, frequencyOk: true, hasUnsubscribe: true },
};

export interface DraftRow {
  id: number;
  inquiry_id: number;
  customer_id: number | null;
  channel: string;
  kind: DraftKind;
  tier: DraftTier;
  status: DraftStatus;
  knowledge_refs: KnowledgeRefInput[];
  owner_person_id: number | null;
  [k: string]: unknown;
}

export interface CreateDraftInput {
  inquiryId: number;
  kind?: DraftKind;
  channel?: string;
  lang?: string;
  subject?: string;
  body?: string;
  actorUserId: number;
}

@Injectable()
export class FollowupService {
  private readonly logger = new Logger('followup');

  constructor(
    private readonly cal: CalendarService,
    private readonly diligence: DiligenceService,
    private readonly knowledge: KnowledgeService,
    private readonly funnel: FunnelService,
  ) {}

  /** 首响/跟进草稿生成：接 M7 RAG 承诺检索（仅已验证）→ 判 tier → 落待审草稿（不自动发送）。 */
  async createDraft(input: CreateDraftInput): Promise<{ id: number; tier: DraftTier; status: DraftStatus; knowledgeRefs: number[] }> {
    const inq = await this.#loadInquiry(input.inquiryId);
    const kind = input.kind ?? 'first_response';
    const channel = input.channel ?? (inq.channel as string);
    const body = input.body ?? '';
    // 承诺类判定：正文/要素含价格·交期·认证 → commit（受最严门控）
    const wantsCommit = /价|price|报价|交期|lead.?time|认证|cert|ce|rohs/i.test(`${input.subject ?? ''} ${body}`);
    let tier: DraftTier = wantsCommit ? 'commit' : 'info';
    const refs: KnowledgeRefInput[] = [];
    const refMeta: { id: number; version: number; tier: string; commitment: boolean }[] = [];
    if (kind === 'receipt') {
      tier = receiptTier(tier); // 回执无承诺
    } else if (wantsCommit) {
      // 承诺类：检索 M7 已验证知识；命中不足（outcome!=usable）→ 不生成承诺（降级 info，转人工）
      const term = (inq.elements as Record<string, unknown>)?.product ?? input.subject ?? 'product';
      const res = await this.knowledge.search(String(term), { commitment: true, context: { type: 'inquiry', id: input.inquiryId, userId: input.actorUserId } });
      if (res.outcome === 'usable') {
        for (const r of res.results) {
          refs.push({ id: r.id, tier: r.evidenceTier });
          refMeta.push({ id: r.id, version: r.version, tier: r.evidenceTier, commitment: true });
        }
      } else {
        tier = 'info'; // 命中不足降级：仅内部参考，不承诺
        this.logger.warn(JSON.stringify({ event: 'draft_commit_downgrade', inquiryId: input.inquiryId, note: res.note }));
      }
    }
    const { rows } = await appPool.query(
      `INSERT INTO inquiry_draft
         (org_id, inquiry_id, customer_id, channel, kind, tier, status, lang, subject, body, knowledge_refs,
          auto_receipt, owner_person_id, created_by, created_agent, trace_id)
       VALUES ($1,$2,$3,$4,$5,$6,'pending_review',$7,$8,$9,$10::jsonb,$11,$12,$13,'first_response.agent',$14)
       RETURNING id`,
      [
        ORG_ID, input.inquiryId, inq.customer_id ?? null, channel, kind, tier, input.lang ?? 'en',
        input.subject ?? `Re: ${String(inq.subject ?? 'inquiry')}`, body, JSON.stringify(refMeta),
        kind === 'receipt', inq.owner_person_id ?? null, input.actorUserId, randomUUID(),
      ],
    );
    const id = Number(rows[0].id);
    this.logger.log(JSON.stringify({ event: 'draft_created', id, inquiryId: input.inquiryId, kind, tier, refs: refMeta.length }));
    return { id, tier, status: 'pending_review', knowledgeRefs: refs.map((r) => r.id) };
  }

  /** 人工审定：pending_review→approved/rejected/voided；承诺类强制主管及以上；承诺引用须全为已验证（绕过=0）。 */
  async review(id: number, to: DraftStatus, reason: string | undefined, actorUserId: number, roles: string[]): Promise<{ status: DraftStatus; sendable: boolean }> {
    const cur = await this.#loadDraft(id);
    if (!canDraftTransition(cur.status, to)) {
      throw new ConflictException({ code: 'ILLEGAL_REVIEW', message: `${cur.status} 不能经审定到 ${to}` });
    }
    if (to === 'voided' && !reason) throw new BadRequestException('作废必须附理由');
    let sendable = false;
    if (to === 'approved') {
      if (!canApproveDraft(roles, cur.tier)) {
        throw new ForbiddenException({ code: 'REVIEW_NOT_AUTHORIZED', message: `${cur.tier === 'commit' ? '承诺类' : '草稿'}审定权限不足（承诺类须销售主管及以上）` });
      }
      if (cur.tier === 'commit') {
        const gate = commitRefsOk(cur.knowledge_refs ?? [], new Date());
        if (!gate.ok) throw new ConflictException({ code: 'COMMIT_REF_UNVERIFIED', message: `承诺草稿引用未验证/过期知识（条目 ${gate.bad.join(',')}），不得批准` });
      }
      sendable = true;
    }
    await appPool.query(
      `UPDATE inquiry_draft SET status=$2, reviewed_by=$3, reviewed_at=now(), review_reason=$4, sendable=$5, void_reason=$6, updated_at=now()
        WHERE org_id=$1 AND id=$7`,
      [ORG_ID, to, actorUserId, reason ?? null, sendable, to === 'voided' ? reason : null, id],
    );
    if (cur.status === 'pending_review' && to !== 'pending_review') await this.#closeReviewQueue(id);
    this.logger.log(JSON.stringify({ event: 'draft_review', id, to, actorUserId, sendable }));
    return { status: to, sendable };
  }

  /** 发送（执行前授权）：100% 已审定 + 可开发门 + 发件权限 + 通道合规；任一不过 → 拦截 + 审计。 */
  async send(id: number, actorUserId: number, _roles: string[]): Promise<{ sent: boolean; messageId: string; firstResponseMet?: 'met' | 'breached'; workHours?: number }> {
    const cur = await this.#loadDraft(id);
    const g = canSend(cur.status);
    if (!g.ok) {
      await this.#audit(actorUserId, 'draft.send.blocked', id, g.reason);
      throw new ConflictException({ code: 'NOT_APPROVED', message: g.reason });
    }
    // 未"确认可开发"不进入主动触达（红线/待审 → 拦截）
    const gate = await this.diligence.checkOutreachGate({ inquiryId: cur.inquiry_id, customerId: cur.customer_id ?? undefined });
    if (!gate.canOutreach) {
      await this.#audit(actorUserId, 'draft.send.blocked', id, `outreach_gate: ${gate.reason}`);
      throw new ForbiddenException({ code: 'OUTREACH_BLOCKED', message: `不可主动触达：${gate.reason}` });
    }
    // 发件权限（M6-07）：收件客户归属=发件人，或有效白名单例外；越权执行前拦截
    const owner = await this.#resolveOwner(cur);
    const exceptions = await this.#loadExceptions(cur.customer_id);
    const auth = checkSendAuthorization({ ownerPersonId: owner, senderUserId: actorUserId, exceptions });
    if (!auth.allowed) {
      await this.#audit(actorUserId, 'draft.send.blocked', id, `send_auth: ${auth.code} ${auth.reason}`);
      throw new ForbiddenException({ code: 'SEND_FORBIDDEN', message: auth.reason });
    }
    // 通道合规（M3-02-05）
    const consentGranted = await this.#hasConsent(cur.customer_id, cur.channel);
    const cc = evaluateChannelCompliance(cur.channel, { ...(CHANNEL_COMPLIANCE[cur.channel] ?? {}), consentGranted });
    if (!cc.ok) {
      await this.#audit(actorUserId, 'draft.send.blocked', id, `channel: ${cc.blockers.join(';')}`);
      throw new ForbiddenException({ code: 'CHANNEL_NONCOMPLIANT', message: `通道合规未过：${cc.blockers.join('；')}` });
    }
    // 发送成功：mock 通道回执消息 ID；首响达标按工作日历（锚点=有效询盘入库，扣除红线挂起）
    const inq = await this.#loadInquiry(cur.inquiry_id);
    const messageId = `msg-${randomUUID().slice(0, 8)}`;
    const sentAt = new Date();
    let workHours: number | undefined;
    let met: 'met' | 'breached' | undefined;
    if (countsAsFirstResponse(cur.kind)) {
      const anchor = new Date(inq.created_at as string);
      const paused = inq.sla_paused ? [{ startMs: anchor.getTime(), endMs: sentAt.getTime() }] : [];
      workHours = await this.cal.elapsedWorkHours(anchor, sentAt, { paused });
      const sla = firstResponseSlaWorkHours(inq.level as 'A' | 'B' | 'C' | 'D' | null);
      met = assessFirstResponseMet(workHours, sla);
      await appPool.query(
        `UPDATE inquiry_draft SET sent_at=$2, sent_message_id=$3, first_response_work_hours=$4, first_response_sla_hours=$5, first_response_met=$6, updated_at=now()
          WHERE org_id=$1 AND id=$7`,
        [ORG_ID, sentAt, messageId, workHours, sla, met === 'met', id],
      );
      // 正式首响发送 → 漏斗 S4→S5（唯一改阶段路径：提交事件再投影）
      if (cur.kind === 'first_response') {
        await this.funnel.submitStageEvent(cur.inquiry_id, { toStage: 'S5', reason: `首响发送 ${messageId}`, actorUserId, triggerType: 'auto' }).catch((e) =>
          this.logger.warn(JSON.stringify({ event: 'draft_funnel_skip', id, error: (e as Error).message })),
        );
      }
    } else {
      await appPool.query(`UPDATE inquiry_draft SET sent_at=$2, sent_message_id=$3, updated_at=now() WHERE org_id=$1 AND id=$4`, [ORG_ID, sentAt, messageId, id]);
    }
    await this.#audit(actorUserId, 'draft.sent', id, `${cur.kind}/${cur.tier} ${messageId}`);
    this.logger.log(JSON.stringify({ event: 'draft_send', id, kind: cur.kind, tier: cur.tier, messageId, firstResponseMet: met, workHours }));
    return { sent: true, messageId, firstResponseMet: met, workHours };
  }

  /** 渠道自动确认回执：S1 即时发送、模板无承诺、不计首响指标、不推进漏斗（仅留痕）。 */
  async sendAutoReceipt(inquiryId: number, opts: { channel?: string; body?: string; actorUserId?: number } = {}): Promise<{ id: number; counted: boolean }> {
    const inq = await this.#loadInquiry(inquiryId);
    const channel = opts.channel ?? (inq.channel as string);
    const { rows } = await appPool.query(
      `INSERT INTO inquiry_draft
         (org_id, inquiry_id, customer_id, channel, kind, tier, status, lang, body, auto_receipt, sendable, owner_person_id, created_by, sent_at, sent_message_id, trace_id)
       VALUES ($1,$2,$3,$4,'receipt','info','approved','en',$5,true,false,$6,$7,now(),$8,$9)
       RETURNING id`,
      [ORG_ID, inquiryId, inq.customer_id ?? null, channel, opts.body ?? 'Thanks for your inquiry, we will reply shortly.', inq.owner_person_id ?? null, opts.actorUserId ?? null, `rcpt-${randomUUID().slice(0, 8)}`, randomUUID()],
    );
    this.logger.log(JSON.stringify({ event: 'auto_receipt_sent', inquiryId, id: Number(rows[0].id), counted: false }));
    return { id: Number(rows[0].id), counted: countsAsFirstResponse('receipt') };
  }

  // —— 主数据辅助 ——
  async getDraft(id: number): Promise<unknown> {
    return this.#loadDraft(id);
  }

  async listPending(limit = 50): Promise<unknown[]> {
    const { rows } = await appPool.query(
      `SELECT id, inquiry_id, channel, kind, tier, created_at FROM inquiry_draft
        WHERE org_id=$1 AND deleted_at IS NULL AND status='pending_review' ORDER BY created_at ASC LIMIT $2`,
      [ORG_ID, limit],
    );
    return rows;
  }

  /** 白名单例外登记（须主管审批留痕，M6-07）。 */
  async grantException(customerId: number, personId: number, approvedBy: number, opts: { until?: string; reason?: string } = {}): Promise<{ id: number }> {
    const { rows } = await appPool.query(
      `INSERT INTO send_exception (org_id, customer_id, person_id, approved_by, approved_at, until_at, reason)
       VALUES ($1,$2,$3,$4,now(),$5,$6)
       ON CONFLICT (org_id, customer_id, person_id) WHERE deleted_at IS NULL
       DO UPDATE SET approved_by=$4, approved_at=now(), until_at=$5, reason=$6, deleted_at=NULL
       RETURNING id`,
      [ORG_ID, customerId, personId, approvedBy, opts.until ?? null, opts.reason ?? null],
    );
    return { id: Number(rows[0].id) };
  }

  /** 通道许可登记（GDPR/CAN-SPAM）。 */
  async setConsent(input: { customerId?: number; contactId?: number; channel: string; state: 'granted' | 'withdrawn' | 'unknown'; source?: string; evidence?: string }): Promise<{ id: number }> {
    const { rows } = await appPool.query(
      `INSERT INTO consent_record (org_id, customer_id, contact_id, channel, state, source, evidence, granted_at, withdrawn_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [
        ORG_ID, input.customerId ?? null, input.contactId ?? null, input.channel, input.state, input.source ?? 'manual', input.evidence ?? null,
        input.state === 'granted' ? new Date() : null, input.state === 'withdrawn' ? new Date() : null,
      ],
    );
    return { id: Number(rows[0].id) };
  }

  // —— 内部 ——
  async #loadInquiry(id: number): Promise<Record<string, unknown>> {
    const { rows } = await appPool.query(`SELECT * FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, id]);
    if (rows.length === 0) throw new NotFoundException(`inquiry ${id} 不存在`);
    return rows[0] as Record<string, unknown>;
  }

  async #loadDraft(id: number): Promise<DraftRow> {
    const { rows } = await appPool.query(`SELECT * FROM inquiry_draft WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, id]);
    if (rows.length === 0) throw new NotFoundException(`草稿 ${id} 不存在`);
    return rows[0] as DraftRow;
  }

  /** 收件归属权威源 ownership（customer 优先，回落 inquiry 投影）。 */
  async #resolveOwner(draft: DraftRow): Promise<number | null> {
    if (draft.customer_id != null) {
      const { rows } = await appPool.query(
        `SELECT owner_person_id FROM ownership WHERE org_id=$1 AND entity_type='customer' AND entity_id=$2 AND deleted_at IS NULL`,
        [ORG_ID, draft.customer_id],
      );
      if (rows.length > 0 && rows[0].owner_person_id != null) return Number(rows[0].owner_person_id);
    }
    const inq = await this.#loadInquiry(draft.inquiry_id);
    return inq.owner_person_id == null ? null : Number(inq.owner_person_id);
  }

  async #loadExceptions(customerId: number | null): Promise<{ personId: number; approvedBy: number | null; until: string | null }[]> {
    if (customerId == null) return [];
    const { rows } = await appPool.query(
      `SELECT person_id, approved_by, until_at FROM send_exception WHERE org_id=$1 AND customer_id=$2 AND deleted_at IS NULL`,
      [ORG_ID, customerId],
    );
    return rows.map((r) => ({ personId: Number(r.person_id), approvedBy: r.approved_by == null ? null : Number(r.approved_by), until: r.until_at }));
  }

  async #hasConsent(customerId: number | null, channel: string): Promise<boolean> {
    if (customerId == null) return false;
    const { rows } = await appPool.query(
      `SELECT 1 FROM consent_record WHERE org_id=$1 AND customer_id=$2 AND channel=$3 AND state='granted' ORDER BY created_at DESC LIMIT 1`,
      [ORG_ID, customerId, channel],
    );
    return rows.length > 0;
  }

  async #closeReviewQueue(draftId: number): Promise<void> {
    await appPool.query(
      `UPDATE review_queue SET closed_at=now(), outcome=$3::jsonb WHERE org_id=$1 AND queue_type='draft_review' AND ref_type='draft' AND ref_id=$2 AND closed_at IS NULL`,
      [ORG_ID, draftId, JSON.stringify({ action: 'reviewed' })],
    );
  }

  async #audit(actorUserId: number, intent: string, draftId: number, detail: string): Promise<void> {
    await appPool
      .query(
        `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
         VALUES ($1,$2,'user',$3,'draft_send','followup.agent',$4,$5,$6::jsonb)`,
        [ORG_ID, randomUUID(), actorUserId, intent.endsWith('.blocked') ? 'deny' : 'allow', String(draftId), JSON.stringify({ draftId, detail })],
      )
      .catch((e) => this.logger.warn(JSON.stringify({ event: 'audit_skip', error: (e as Error).message })));
  }
}

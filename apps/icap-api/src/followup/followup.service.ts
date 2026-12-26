// 首响 / 跟进编排（WP-12 / M3-04-01、M3-04-05；发送门/草稿审定读 M6-09 台账，原事件委托页已并入）。
// 首响 Agent 本阶段 mock：接入 M7 RAG 门控（承诺类仅引用已验证知识）→ 落 inquiry_draft（待人工审定）。
// 硬门控：100% 人工审定后方可发；承诺类强制主管及以上审定 + 仅引用 M7 已验证；越权发件 100% 执行前拦截 + 审计；
//   通道合规（consent + SPF/DKIM/DMARC + IP/频率，本阶段 mock 校验）；未"确认可开发"不触达（复用 WP-11 门）。
// 自动回执即时但不计首响；首响达标按工作日历（锚点=有效询盘入库）。判定口径下沉 @icap/domain。
// 跟单工作台读模型（本窗口新增）：待跟进询盘列表复用 TripgateService 的「本人有权查看」口径，不另建一套可见性规则。
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool } from '@icap/db';
import {
  assessFirstResponseMet,
  buildChannelAccountMap,
  canApproveDraft,
  canDraftTransition,
  canSend,
  checkSendAuthorization,
  commitRefsOk,
  composeFollowupDraft,
  countsAsFirstResponse,
  evaluateChannelCompliance,
  evaluateChannelContactVerify,
  firstResponseSlaWorkHours,
  followupKindFromPendingStage,
  isFunnelStage,
  isFunnelSubStage,
  looksCommitment,
  receiptTier,
  resolveFunnelStatus,
  resolvePendingStageKey,
  resolveSenderAccount,
  stageOrder,
  subStageOrder,
  type ChannelAccount,
  type ChannelCompliance,
  type ContactSendVerifyView,
  type DraftKind,
  type DraftStatus,
  type DraftTier,
  type FunnelStatusInput,
  type FunnelSubStage,
  type KnowledgeRefInput,
} from '@icap/domain';
import { CalendarService } from '../sla/calendar.service.js';
import { DiligenceService } from '../diligence/diligence.service.js';
import { KnowledgeService } from '../knowledge/knowledge.service.js';
import { FunnelService } from '../funnel/funnel.service.js';
import { ApprovalRegistryService } from '../approval/approval-registry.service.js';
import { TripgateService } from '../triplegate/triplegate.service.js';
import { FeishuService } from '../feishu/feishu.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
// 本阶段通道合规为 mock 配置（P2 接真实 DNS/发送域校验 + IP 预热监控 + 频率计数）。
const CHANNEL_COMPLIANCE: Record<string, ChannelCompliance> = {
  email: { spf: true, dkim: true, dmarc: true, ipWarmedUp: true, frequencyOk: true, hasUnsubscribe: true },
};
// 跟单弹窗可改档的草稿类型（回执档走「其他操作 → 发送自动回执」，不在弹窗内改）。
const KIND_CHOICES = new Set<string>(['first_response', 'followup_2', 'followup_3']);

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
  /** 本次发件账号（邮箱地址 / 渠道侧稳定 ID）；渠道有账号概念时必落，未选由服务端取清单首个。 */
  senderAccount?: string | null;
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
    /** 只复用其「本人有权查看的询盘」口径（含 inquiry:view 授予范围 × 职级收紧），待跟进列表不另建一套可见性规则。 */
    @Optional() private readonly tripgate?: TripgateService,
    /** M6-09 审批台账（唯一定义入口）：发送门委托、审定代行均从此读。 */
    @Optional() private readonly registry?: ApprovalRegistryService,
    @Optional() private readonly feishu?: FeishuService,
  ) {}

  /** 首响/跟进草稿生成：接 M7 RAG 承诺检索（仅已验证）→ 判 tier → 落待审草稿（不自动发送）。 */
  async createDraft(input: CreateDraftInput, opts: { skipReminder?: boolean } = {}): Promise<{ id: number; tier: DraftTier; status: DraftStatus; knowledgeRefs: number[] }> {
    const inq = await this.#loadInquiry(input.inquiryId);
    const kind = input.kind ?? 'first_response';
    const channel = input.channel ?? (inq.channel as string);
    const body = input.body ?? '';
    // 承诺类判定：正文/要素含价格·交期·认证 → commit（受最严门控）；口径与草稿预览同源（domain looksCommitment）
    const wantsCommit = looksCommitment(input.subject, body);
    let tier: DraftTier = wantsCommit ? 'commit' : 'info';
    // 发件账号：一个渠道数据源行内常配多个身份（多邮箱 / 多 WhatsApp 号 / 多主页），必须落定用哪个发出。
    //   人工未选按清单首个兜底；选了不在已启用清单内的（配置被改过或前端传脏值）直接拒绝，不留错痕。
    const sender = resolveSenderAccount(channel, await this.#channelAccounts(channel), input.senderAccount);
    if (!sender.ok) throw new BadRequestException(sender.reason);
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
          auto_receipt, owner_person_id, created_by, created_agent, sender_account, trace_id)
       VALUES ($1,$2,$3,$4,$5,$6,'pending_review',$7,$8,$9,$10::jsonb,$11,$12,$13,'first_response.agent',$15,$14)
       RETURNING id`,
      [
        ORG_ID, input.inquiryId, inq.customer_id ?? null, channel, kind, tier, input.lang ?? 'en',
        input.subject ?? `Re: ${String(inq.subject ?? 'inquiry')}`, body, JSON.stringify(refMeta),
        kind === 'receipt', inq.owner_person_id ?? null, input.actorUserId, randomUUID(), sender.value,
      ],
    );
    const id = Number(rows[0].id);
    this.logger.log(
      JSON.stringify({ event: 'draft_created', id, inquiryId: input.inquiryId, kind, tier, senderAccount: sender.value, refs: refMeta.length }),
    );
    // 非自动回执且非「编辑后发送」串行动作 → 落待审即飞书提醒主管/经理审定人
    if (!opts.skipReminder && kind !== 'receipt') {
      await this.#notifyDraftReviewers(id, tier, input.actorUserId);
    }
    return { id, tier, status: 'pending_review', knowledgeRefs: refs.map((r) => r.id) };
  }

  /** 草稿审定飞书提醒：主管/经理角色 + draft.review 生效受托人（排除草稿创建人；尽力投递不阻断）。 */
  async #notifyDraftReviewers(draftId: number, tier: DraftTier, actorUserId: number): Promise<void> {
    if (!this.feishu) return;
    try {
      const exclude = [actorUserId];
      const roleIds = await this.feishu.findUsersByRoles(['sales_supervisor', 'sales_manager'], { excludeUserIds: exclude });
      const delegIds = await this.feishu.findDelegateeUserIds('draft.review', { excludeUserIds: exclude });
      const ids = [...new Set([...roleIds, ...delegIds])];
      await this.feishu.notifyApprovalBatch(ids.map((userId) => ({ userId })), {
        title: `草稿审定提醒：有${tier === 'commit' ? '承诺类' : '跟进'}草稿待您审定`,
        body: `跟进草稿 #${draftId} 已生成待审定（类型：${tier === 'commit' ? '承诺类，须主管及以上审定' : '普通跟进'}），请登录系统审定后再发送。`,
        link: '/app/M3/followup',
        traceId: `aq_draft_${draftId}`,
      });
    } catch (e) {
      this.logger.warn(JSON.stringify({ event: 'draft_reviewer_notify_failed', draftId, error: (e as Error).message }));
    }
  }

  /** 人工审定：pending_review→approved/rejected/voided；承诺类强制主管及以上；承诺引用须全为已验证（绕过=0）。 */
  async review(id: number, to: DraftStatus, reason: string | undefined, actorUserId: number, roles: string[]): Promise<{ status: DraftStatus; sendable: boolean }> {
    const cur = await this.#loadDraft(id);
    if (!canDraftTransition(cur.status, to)) {
      throw new ConflictException({ code: 'ILLEGAL_REVIEW', message: `${cur.status} 不能经审定到 ${to}` });
    }
    if (to === 'voided' && !reason) throw new BadRequestException('作废必须附理由');
    let sendable = false;
    let delegatedFrom: number | null = null;
    if (to === 'approved') {
      if (!canApproveDraft(roles, cur.tier)) {
        // M6-09 台账委托（draft.review）：本人角色不够时，若受托于某个本就有权审定的委托人，
        //   可借其权限代为审定（承诺类门槛仍按委托人角色判定，铁律不因台账放松）；留「受委托代行」痕迹。
        delegatedFrom = await this.#draftReviewPrincipal(actorUserId, cur.tier);
      }
      if (delegatedFrom == null && !canApproveDraft(roles, cur.tier)) {
        throw new ForbiddenException({ code: 'REVIEW_NOT_AUTHORIZED', message: `${cur.tier === 'commit' ? '承诺类' : '草稿'}审定权限不足（承诺类须销售主管及以上；如需代行请到 M6-09 台账登记委托）` });
      }
      if (cur.tier === 'commit') {
        const gate = commitRefsOk(cur.knowledge_refs ?? [], new Date());
        if (!gate.ok) throw new ConflictException({ code: 'COMMIT_REF_UNVERIFIED', message: `承诺草稿引用未验证/过期知识（条目 ${gate.bad.join(',')}），不得批准` });
      }
      sendable = true;
    }
    const traceReason = delegatedFrom != null ? `${reason ?? ''}${reason ? ' ' : ''}（受委托代行：委托人 #${delegatedFrom}）` : reason ?? null;
    if (delegatedFrom != null) {
      this.logger.warn(JSON.stringify({ event: 'draft_review_delegated', id, actorUserId, delegatedFrom, tier: cur.tier }));
    }
    await appPool.query(
      `UPDATE inquiry_draft SET status=$2, reviewed_by=$3, reviewed_at=now(), review_reason=$4, sendable=$5, void_reason=$6, updated_at=now()
        WHERE org_id=$1 AND id=$7`,
      [ORG_ID, to, actorUserId, traceReason, sendable, to === 'voided' ? reason : null, id],
    );
    if (cur.status === 'pending_review' && to !== 'pending_review') await this.#closeReviewQueue(id);
    this.logger.log(JSON.stringify({ event: 'draft_review', id, to, actorUserId, sendable, delegatedFrom }));
    return { status: to, sendable };
  }

  /**
   * 台账委托（draft.review）下的代行审定人：返回本就具备该档审定权限的委托人账号编号，无则 null。
   * 台账服务未注入 / 读取异常时一律返回 null（不放开审定门，fail-closed）。
   */
  async #draftReviewPrincipal(actorUserId: number, tier: DraftTier): Promise<number | null> {
    if (!this.registry) return null;
    let principals: number[] = [];
    try {
      principals = await this.registry.principalsOf('draft.review', actorUserId);
    } catch (err) {
      this.logger.warn(JSON.stringify({ event: 'registry_delegation_read_failed', enforcerKey: 'draft.review', message: (err as Error).message }));
      return null;
    }
    for (const p of principals) {
      if (p === actorUserId) continue;
      const { rows } = await appPool.query(`SELECT role_code FROM icap_user_role WHERE org_id=$1 AND user_id=$2`, [ORG_ID, p]);
      if (canApproveDraft(rows.map((r) => String(r.role_code)), tier)) return p;
    }
    return null;
  }

  /** 发送（执行前授权）：100% 已审定 + 可开发门 + 发件权限 + 通道合规；任一不过 → 拦截 + 审计。 */
  async send(id: number, actorUserId: number, _roles: string[]): Promise<{ sent: boolean; messageId: string; firstResponseMet?: 'met' | 'breached'; workHours?: number; contactVerifyHint?: string }> {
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
    // 发件权限（M6-09 台账 send.override 委托行）：收件客户归属=发件人，或有生效中的越归属发件授权；越权执行前拦截
    // 两侧 id 口径对齐：owner_person_id 存 person.id，而会话给的是 icap_user.id，
    // 先转成发件人的 person 编号再判（否则真实账号永远为「越权发件」，弹窗「发送」打不出去）。
    const owner = await this.#resolveOwner(cur);
    const senderPersonId = await this.#personOfUser(actorUserId);
    const exceptions = await this.#loadExceptions(cur.customer_id);
    const auth = checkSendAuthorization({ ownerPersonId: owner, senderUserId: senderPersonId ?? actorUserId, exceptions });
    if (!auth.allowed) {
      await this.#audit(actorUserId, 'draft.send.blocked', id, `send_auth: ${auth.code} ${auth.reason}`);
      throw new ForbiddenException({ code: 'SEND_FORBIDDEN', message: auth.reason });
    }
    // 通道合规（M3-04-05）
    const consentGranted = await this.#hasConsent(cur.customer_id, cur.channel);
    const cc = evaluateChannelCompliance(cur.channel, { ...(CHANNEL_COMPLIANCE[cur.channel] ?? {}), consentGranted });
    if (!cc.ok) {
      await this.#audit(actorUserId, 'draft.send.blocked', id, `channel: ${cc.blockers.join(';')}`);
      throw new ForbiddenException({ code: 'CHANNEL_NONCOMPLIANT', message: `通道合规未过：${cc.blockers.join('；')}` });
    }
    // 联系方式验证门（M3-04-11）：unverified 不拦截（仅返回浅色提示）；仅该客户该通道已登记联系方式全部 invalid 时硬拦。
    // 注意：本阶段通道为 mock 发送，mock 成功绝不回写 verify_state（不把模拟发送当真实送达/验证）。
    const cv = await this.#contactVerifyGate(cur.customer_id, cur.channel);
    if (cv.block) {
      await this.#audit(actorUserId, 'draft.send.blocked', id, `contact_invalid: ${cv.hint ?? ''}`);
      throw new ConflictException({ code: 'CONTACT_INVALID', message: cv.hint });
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
      // 发送后推进漏斗（唯一改阶段路径：提交事件再投影）：
      //   首响发送 → 进入 S5-2 二次跟进；二次跟进发送 → 进入 S5-3 三次跟进；三次跟进与回执不推进。
      const targetSub: FunnelSubStage | null =
        cur.kind === 'first_response' ? 'S5-2' : cur.kind === 'followup_2' ? 'S5-3' : null;
      if (targetSub) {
        const curStage = String(inq.funnel_stage ?? '');
        const curSub = inq.funnel_sub_stage == null ? null : String(inq.funnel_sub_stage);
        // 已到或已越过目标环节（重复发送 / 已进入 S6 报价及之后 / lost）不再提交事件
        const reached =
          (curStage === 'S5' && isFunnelSubStage(curSub) && subStageOrder(curSub) >= subStageOrder(targetSub)) ||
          (isFunnelStage(curStage) && stageOrder(curStage) > stageOrder('S5')) ||
          curStage === 'lost';
        if (!reached) {
          const label = cur.kind === 'first_response' ? '首响' : '二次跟进';
          await this.funnel
            .submitStageEvent(cur.inquiry_id, { toStage: 'S5', toSubStage: targetSub, reason: `${label}发送 ${messageId}`, actorUserId, triggerType: 'auto' })
            .catch((e) => this.logger.warn(JSON.stringify({ event: 'draft_funnel_skip', id, error: (e as Error).message })));
        }
      }
    } else {
      await appPool.query(`UPDATE inquiry_draft SET sent_at=$2, sent_message_id=$3, updated_at=now() WHERE org_id=$1 AND id=$4`, [ORG_ID, sentAt, messageId, id]);
    }
    await this.#audit(actorUserId, 'draft.sent', id, `${cur.kind}/${cur.tier} ${messageId}`);
    this.logger.log(JSON.stringify({ event: 'draft_send', id, kind: cur.kind, tier: cur.tier, messageId, firstResponseMet: met, workHours }));
    return { sent: true, messageId, firstResponseMet: met, workHours, contactVerifyHint: cv.hint ?? undefined };
  }

  /** 渠道自动确认回执：S1 即时发送、模板无承诺、不计首响指标、不推进漏斗（仅留痕）。 */
  async sendAutoReceipt(
    inquiryId: number,
    opts: { channel?: string; body?: string; senderAccount?: string | null; actorUserId?: number } = {},
  ): Promise<{ id: number; counted: boolean; senderAccount: string | null }> {
    const inq = await this.#loadInquiry(inquiryId);
    const channel = opts.channel ?? (inq.channel as string);
    // 发件账号与草稿主流程同口径：一个通道常配多个身份，未选按清单首个兜底，选了不在已启用清单内的直接拒绝（回执同样留痕）。
    const sender = resolveSenderAccount(channel, await this.#channelAccounts(channel), opts.senderAccount);
    if (!sender.ok) throw new BadRequestException(sender.reason);
    const { rows } = await appPool.query(
      `INSERT INTO inquiry_draft
         (org_id, inquiry_id, customer_id, channel, kind, tier, status, lang, body, auto_receipt, sendable, owner_person_id, created_by, sent_at, sent_message_id, sender_account, trace_id)
       VALUES ($1,$2,$3,$4,'receipt','info','approved','en',$5,true,false,$6,$7,now(),$8,$9,$10)
       RETURNING id`,
      [ORG_ID, inquiryId, inq.customer_id ?? null, channel, opts.body ?? 'Thanks for your inquiry, we will reply shortly.', inq.owner_person_id ?? null, opts.actorUserId ?? null, `rcpt-${randomUUID().slice(0, 8)}`, sender.value, randomUUID()],
    );
    this.logger.log(
      JSON.stringify({ event: 'auto_receipt_sent', inquiryId, id: Number(rows[0].id), channel, senderAccount: sender.value, counted: false }),
    );
    return { id: Number(rows[0].id), counted: countsAsFirstResponse('receipt'), senderAccount: sender.value };
  }

  // —— 主数据辅助 ——
  async getDraft(id: number): Promise<unknown> {
    return this.#loadDraft(id);
  }

  async listPending(limit = 50): Promise<unknown[]> {
    const { rows } = await appPool.query(
      `SELECT id, inquiry_id, channel, kind, tier, sender_account, created_at FROM inquiry_draft
        WHERE org_id=$1 AND deleted_at IS NULL AND status='pending_review' ORDER BY created_at ASC LIMIT $2`,
      [ORG_ID, limit],
    );
    return rows;
  }

  // —— 跟单工作台读模型（M3「跟单」页专用）———
  /**
   * 待跟进询盘列表：本人有权查看的询盘中，下一步待执行环节落在 S5 三档（首响 / 二次 / 三次跟进）的那些。
   * 环节归属用 domain resolvePendingStageKey（与列表「超时预警」列同源，不另算一套）：
   *   S4 已背调 → 待首响；S5-1（已首响）→ 待二次跟进；S5-2 → 待三次跟进；S5-3 跟进已尽→不再列入。
   * 附最新一份背调报告的触达门结论（一次批量取，不做逐行 N+1），供列表直读「可否主动触达」。
   */
  async listFollowups(filter: { actorUserId?: number; limit?: number } = {}): Promise<unknown[]> {
    const scope = await this.#visibleInquiries(filter);
    const targets: Record<string, unknown>[] = [];
    for (const r of scope) {
      const statusInput: FunnelStatusInput = {
        stage: r.funnel_stage,
        subStage: r.funnel_sub_stage,
        inquiryStatus: r.status,
        assigned: r.owner_person_id != null,
        diligenceReviewStatus: r.diligence_review_status,
        diligenceRedline: r.diligence_redline,
        lostFromStage: r.lost_from_stage,
      };
      const pendingKey = resolvePendingStageKey(statusInput);
      const kind = followupKindFromPendingStage(pendingKey);
      if (!kind) continue;
      targets.push({ ...r, pending_stage: pendingKey, kind });
    }
    if (targets.length === 0) return [];
    const ids = targets.map((r) => Number(r.id)).filter((n) => Number.isInteger(n) && n > 0);
    const { rows: reports } = await appPool.query(
      `SELECT i.id AS inquiry_id, b.light, b.review_status, b.id AS report_id
         FROM inquiry i
         JOIN LATERAL (
           SELECT br.light, br.review_status, br.id FROM background_report br
            WHERE br.org_id=i.org_id
              AND (br.inquiry_id=i.id OR (i.customer_id IS NOT NULL AND br.customer_id=i.customer_id))
            ORDER BY (br.inquiry_id=i.id)::int DESC, br.created_at DESC, br.id DESC LIMIT 1
         ) b ON true
        WHERE i.org_id=$1 AND i.id = ANY($2::bigint[])`,
      [ORG_ID, ids],
    );
    const gateBy = new Map<number, { light: string; review_status: string; report_id: number }>(
      reports.map((r) => [Number(r.inquiry_id), r as { light: string; review_status: string; report_id: number }]),
    );
    // 本批询盘已落的待审草稿（一条询盘可能多份，取最新一份的状态做提示）
    const { rows: drafts } = await appPool.query(
      `SELECT DISTINCT ON (d.inquiry_id) d.inquiry_id, d.id AS draft_id, d.kind AS draft_kind, d.tier AS draft_tier, d.status AS draft_status
         FROM inquiry_draft d
        WHERE d.org_id=$1 AND d.inquiry_id = ANY($2::bigint[]) AND d.deleted_at IS NULL
        ORDER BY d.inquiry_id, d.created_at DESC, d.id DESC`,
      [ORG_ID, ids],
    );
    const draftBy = new Map<number, Record<string, unknown>>(drafts.map((d) => [Number(d.inquiry_id), d as Record<string, unknown>]));
    return targets.map((r) => {
      const rep = gateBy.get(Number(r.id));
      const draft = draftBy.get(Number(r.id));
      return {
        inquiry_id: Number(r.id),
        raw_id: r.raw_id ?? null,
        subject: r.subject ?? null,
        channel: r.channel ?? null,
        level: r.level ?? null,
        customer_id: r.customer_id ?? null,
        owner_name: r.owner_name ?? '未分配',
        current_status: r.current_status ?? resolveFunnelStatus({ stage: r.funnel_stage, subStage: r.funnel_sub_stage }),
        pending_stage: r.pending_stage,
        kind: r.kind,
        stage_timeout: r.stage_timeout ?? null,
        stage_timeout_level: r.stage_timeout_level ?? null,
        // 触达门：无报告时与后端同口径（尚未背调 → 不可主动触达）
        can_outreach: rep ? rep.light !== 'red' && rep.review_status === 'approved' : false,
        outreach_note: rep ? (rep.light === 'red' ? '红线冻结：需人工改判解除' : rep.review_status !== 'approved' ? '未确认可开发' : '已确认可开发') : '尚未背调',
        latest_draft_id: draft ? Number(draft.draft_id) : null,
        latest_draft_status: draft ? String(draft.draft_status) : null,
      };
    });
  }

  /**
   * AI 草稿预览（弹窗打开即调）：按待执行环节定 kind → 模板生成主题/正文 → 连同询盘要素、触达门结果一并返回。
   * 返回的正文人工可改；改后若命中承诺表述，服务端 createDraft 会判为 commit 档（需主管审定）。
   * kindOverride：弹窗内人工切换「草稿类型」后按该档重新生成话术（仍要求该询盘处于待跟进环节，环节口径不变）。
   */
  async draftPreview(inquiryId: number, kindOverride?: string | null): Promise<Record<string, unknown>> {
    const { rows } = await appPool.query(
      `SELECT i.id, i.raw_id, i.customer_id, i.channel, i.level, i.elements, i.funnel_stage, i.funnel_sub_stage, i.status, i.owner_person_id,
              le.from_stage AS lost_from_stage,
              br.review_status AS diligence_review_status,
              br.redline AS diligence_redline,
              r.raw_subject, r.lang,
              ct.name AS contact_name,
              cu.company_name
         FROM inquiry i
         LEFT JOIN inquiry_raw r ON r.id = i.raw_id AND r.org_id = i.org_id
         LEFT JOIN customer cu ON cu.id = i.customer_id AND cu.org_id = i.org_id
         LEFT JOIN LATERAL (
           SELECT c.name FROM contact c
            WHERE c.org_id=i.org_id AND c.customer_id=i.customer_id AND c.deleted_at IS NULL AND c.name IS NOT NULL
            ORDER BY c.created_at ASC LIMIT 1
         ) ct ON true
         LEFT JOIN LATERAL (
           SELECT fe.from_stage FROM funnel_event fe
            WHERE fe.org_id=i.org_id AND fe.inquiry_id=i.id
            ORDER BY fe.created_at DESC, fe.id DESC LIMIT 1
         ) le ON true
         LEFT JOIN LATERAL (
           SELECT b.review_status, b.redline FROM background_report b
            WHERE b.org_id=i.org_id
              AND (b.inquiry_id=i.id OR (i.customer_id IS NOT NULL AND b.customer_id=i.customer_id))
            ORDER BY (b.inquiry_id=i.id)::int DESC, b.created_at DESC, b.id DESC LIMIT 1
         ) br ON true
        WHERE i.org_id=$1 AND i.id=$2 AND i.deleted_at IS NULL`,
      [ORG_ID, inquiryId],
    );
    if (rows.length === 0) throw new NotFoundException(`询盘 ${inquiryId} 不存在`);
    const inq = rows[0] as Record<string, unknown>;
    const statusInput: FunnelStatusInput = {
      stage: inq.funnel_stage,
      subStage: inq.funnel_sub_stage,
      inquiryStatus: inq.status,
      assigned: inq.owner_person_id != null,
      diligenceReviewStatus: inq.diligence_review_status,
      diligenceRedline: inq.diligence_redline,
      lostFromStage: inq.lost_from_stage,
    };
    const pendingKey = resolvePendingStageKey(statusInput);
    const pendingKind = followupKindFromPendingStage(pendingKey);
    if (!pendingKind) {
      throw new BadRequestException(`该询盘当前为「${resolveFunnelStatus(statusInput)}」，不在待跟进环节（首响 / 二次跟进 / 三次跟进）`);
    }
    // 允许在跟进三档之间改档（回执档不属跟进弹窗入口，不开放）；非法值回落待执行环节。
    const override = kindOverride && KIND_CHOICES.has(kindOverride) ? (kindOverride as DraftKind) : null;
    const kind = override ?? pendingKind;
    const el = (inq.elements ?? {}) as Record<string, unknown>;
    const draft = composeFollowupDraft({
      kind,
      rawSubject: inq.raw_subject == null ? null : String(inq.raw_subject),
      product: el.product == null ? null : String(el.product),
      category: el.category == null ? null : String(el.category),
      qty: el.qty == null ? null : String(el.qty),
      contactName: inq.contact_name == null ? null : String(inq.contact_name),
      customerCompany: inq.company_name == null ? null : String(inq.company_name),
    });
    const gate = await this.diligence.checkOutreachGate({ inquiryId, customerId: inq.customer_id == null ? undefined : Number(inq.customer_id) });
    // 发件账号候选：一次把全部渠道的清单带回（弹窗内改通道时前端本地切换，不再追加请求）；
    //   内容取自 M9 采集数据源 config 的非敏感标识（邮箱地址/账号名 + 备注），敏感凭据不随本接口泄露。
    const accountMap = await this.#channelAccountMap();
    const channelKey = String(inq.channel ?? '');
    // 联系方式验证状态（供弹窗切换 email / whatsapp 通道时本地切换提示）：未验证只给浅色提示，失效才禁发。
    const cvChannels = ['email', 'whatsapp'];
    if (channelKey && !cvChannels.includes(channelKey)) cvChannels.push(channelKey);
    const verifyChannels: Record<string, { status: string | null; status_label: string | null; block: boolean; hint: string | null }> = {};
    for (const ch of cvChannels) {
      const v = await this.#contactVerifyGate(inq.customer_id == null ? null : Number(inq.customer_id), ch);
      verifyChannels[ch] = { status: v.status, status_label: v.statusLabel, block: v.block, hint: v.hint };
    }
    return {
      inquiry_id: Number(inq.id),
      raw_id: inq.raw_id ?? null,
      subject: inq.raw_subject ?? null,
      channel: inq.channel,
      channel_accounts: accountMap,
      contact_verify_channels: verifyChannels,
      sender_account: (accountMap[channelKey] ?? [])[0]?.value ?? null,
      level: inq.level,
      lang: inq.lang ?? 'en',
      current_status: resolveFunnelStatus(statusInput),
      pending_stage: pendingKey,
      pending_kind: pendingKind,
      kind,
      // 模板给出的可编辑草稿主体 + 预估分级（与 createDraft 同一判定口径）
      draft_subject: draft.subject,
      draft_body: draft.body,
      tier: looksCommitment(draft.subject, draft.body) ? 'commit' : 'info',
      gate: { canOutreach: gate.canOutreach, freeze: gate.freeze, reason: gate.reason },
    };
  }

  // —— 发件账号（一个渠道多身份）——
  /**
   * 汇总已启用采集数据源，得到「渠道 → 可选发件账号」映射。
   * 只读非敏感标识（提取逻辑与 fail-closed 口径在 @icap/domain collection/accounts.ts），
   * 故本结果可直接给销售侧弹窗使用，不需要挂运维口的数据源查看权限。
   */
  async #channelAccountMap(): Promise<Record<string, ChannelAccount[]>> {
    const { rows } = await appPool.query(
      `SELECT channel_type, config FROM collection_source
        WHERE org_id=$1 AND deleted_at IS NULL AND enabled = true`,
      [ORG_ID],
    );
    return buildChannelAccountMap(
      rows.map((r) => ({ channel: String(r.channel_type ?? ''), config: r.config })),
    ) as Record<string, ChannelAccount[]>;
  }

  /** 单渠道的可选发件账号（无账号概念的渠道返回空数组）。 */
  async #channelAccounts(channel: string): Promise<ChannelAccount[]> {
    return (await this.#channelAccountMap())[channel] ?? [];
  }

  /**
   * 全部通道的可选发件账号扁平列表（一行一账号，带所属通道）。
   * 供 ops 弹窗（如「发送自动回执」）的下拉候选使用：前端按已选通道过滤本结果，避免为每次改通道再发请求。
   */
  async listChannelAccounts(): Promise<{ channel: string; account: string; label: string; detail: string }[]> {
    const map = await this.#channelAccountMap();
    return Object.entries(map).flatMap(([channel, list]) =>
      list.map((a) => ({ channel, account: a.value, label: a.label, detail: a.detail })),
    );
  }

  /**
   * 弹窗「编辑后发送」：生成草稿 → 人工审定通过 → 授权发送，三步服务端串成一次动作。
   * 口径不变：弹窗内人工改写并点「发送」即人工审定动作（仍写 reviewed_by / reviewed_at 留痕），
   *   承诺类仍强制主管及以上（canApproveDraft），发送仍过触达门 + 发件权限 + 通道合规（send 内部）。
   * 中途失败（如承诺类权限不足）→ 草稿已落库为待审，可在「待审定草稿」区继续走主管审定，不丢内容。
   */
  async composeAndSend(
    input: CreateDraftInput,
    roles: string[],
  ): Promise<{ draftId: number; tier: DraftTier; reviewed: DraftStatus; sent: boolean; messageId?: string; firstResponseMet?: 'met' | 'breached'; workHours?: number; contactVerifyHint?: string }> {
    if (!input?.inquiryId) throw new BadRequestException('询盘编号必填');
    if (!input?.body?.trim()) throw new BadRequestException('草稿正文不得为空（弹窗内需先保留或改写 AI 草稿）');
    const created = await this.createDraft(input, { skipReminder: true });
    try {
      const reviewed = await this.review(created.id, 'approved', '跟单弹窗人工改写并审定', input.actorUserId, roles);
      const sent = await this.send(created.id, input.actorUserId, roles);
      return {
        draftId: created.id,
        tier: created.tier,
        reviewed: reviewed.status,
        sent: sent.sent,
        messageId: sent.messageId,
        firstResponseMet: sent.firstResponseMet,
        workHours: sent.workHours,
        contactVerifyHint: sent.contactVerifyHint,
      };
    } catch (e) {
      // 审定/发送中途失败且草稿仍留在待审池 → 此时才提醒主管接手审定（避免正常串行误报）
      const { rows: st } = await appPool.query(`SELECT status FROM inquiry_draft WHERE org_id=$1 AND id=$2 LIMIT 1`, [ORG_ID, created.id]);
      if (st[0]?.status === 'pending_review') await this.#notifyDraftReviewers(created.id, created.tier, input.actorUserId);
      throw e;
    }
  }

  /** 本人有权查看的询盘（同转化漏斗口径）；无法判定范围时回落本组织 active 询盘，保证页面不空转。 */
  async #visibleInquiries(filter: { actorUserId?: number; limit?: number }): Promise<Record<string, unknown>[]> {
    const limit = Math.min(filter.limit ?? 100, 200);
    if (this.tripgate && filter.actorUserId != null) {
      const rows = await this.tripgate.listValid({ mine: true, actorUserId: filter.actorUserId, limit });
      return rows as Record<string, unknown>[];
    }
    const { rows } = await appPool.query(
      `SELECT i.id, i.raw_id, i.customer_id, i.channel, i.level, i.funnel_stage, i.funnel_sub_stage, i.status,
              i.owner_person_id, i.stage_entered_at, r.raw_subject AS subject, COALESCE(p.real_name, '未分配') AS owner_name
         FROM inquiry i
         LEFT JOIN inquiry_raw r ON r.id = i.raw_id AND r.org_id = i.org_id
         LEFT JOIN person p ON p.id = i.owner_person_id
        WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.status='active'
        ORDER BY i.stage_entered_at NULLS LAST, i.created_at DESC LIMIT $2`,
      [ORG_ID, limit],
    );
    return rows as Record<string, unknown>[];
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

  /**
   * icap_user.id → person.id（归属与发件例外均按 person 编号存）。
   * 查不到 person 时回落原 userId：兼容历史数据把 user 编号写进 owner_person_id 的单测 / 旧数据。
   */
  async #personOfUser(userId: number): Promise<number | null> {
    const { rows } = await appPool.query(`SELECT person_id FROM icap_user WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, userId]);
    return rows.length > 0 && rows[0].person_id != null ? Number(rows[0].person_id) : null;
  }

  /**
   * 越归属发件的放行依据（M6-09 唯一定义入口，0071 收编）：唯一事实源为 approval_item 中
   * 锁定「越归属发件例外审批」（enforcer_key='send.override'）的生效委托行（kind='delegation'、
   * enabled、未过期、按客户范围 ref_type='customer'/ref_id）；旧表 event_delegation（原事件委托页）退役归档只读，
   * 不再作为读源。返回形状沿用领域层入参，personId 由受托人账号反解（未关联人员的账号回落其 user id）；
   * approvedBy 取委托人。
   */
  async #loadExceptions(customerId: number | null): Promise<{ personId: number; approvedBy: number | null; until: string | null }[]> {
    if (customerId == null) return [];
    const { rows } = await appPool.query(
      `SELECT COALESCE(du.person_id, d.delegatee_id) AS person_id, d.delegator_id AS approved_by, d.until_at
         FROM approval_item d
         JOIN approval_item t ON t.org_id = d.org_id AND t.id = d.target_item_id AND t.deleted_at IS NULL
         LEFT JOIN icap_user du ON du.org_id = d.org_id AND du.id = d.delegatee_id AND du.deleted_at IS NULL
        WHERE d.org_id=$1 AND t.enforcer_key='send.override' AND d.kind='delegation' AND d.enabled AND d.deleted_at IS NULL
          AND d.ref_type='customer' AND d.ref_id=$2 AND (d.until_at IS NULL OR d.until_at >= now())`,
      [ORG_ID, customerId],
    );
    return rows.map((r) => ({ personId: Number(r.person_id), approvedBy: r.approved_by == null ? null : Number(r.approved_by), until: r.until_at }));
  }

  async #contactVerifyGate(customerId: number | null, channel: string): Promise<ContactSendVerifyView> {
    if (customerId == null) return { fieldKey: null, status: null, statusLabel: null, block: false, hint: null };
    const { rows } = await appPool.query(
      `SELECT email, phone, whatsapp, verify_state FROM contact WHERE org_id=$1 AND customer_id=$2 AND deleted_at IS NULL`,
      [ORG_ID, customerId],
    );
    return evaluateChannelContactVerify(channel, rows);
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

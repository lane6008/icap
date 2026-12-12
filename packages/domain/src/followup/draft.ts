// 首响/跟进草稿 + 发件门控纯逻辑（WP-12 / M3-02-01、M3-02-05、M6-07）。
// 唯一职责：草稿审核状态机、承诺类强制人工审定与知识门控、发件权限（收件客户归属=发件人，
//   越权执行前拦截）、通道合规聚合（SPF/DKIM/DMARC + 许可 + IP/频率）、回执不计首响、首响达标判定。
// 判定口径全部下沉此处（可 100% 单测）；承诺知识门控复用 @icap/domain knowledge/evidence。
// 业务域禁止裸自然时间常量（见 eslint no-raw-time-constants）；本模块只吃"已算好的工作小时数"。
import { canUseForCommitment, effectiveTier, type EvidenceTier } from '../knowledge/evidence.js';

// —— 草稿分级与状态机 ——————————————————————————————————
/** info=不含价格/交期/认证承诺；commit=含承诺类（强制人工审定 + 仅引用已验证知识）。 */
export const DRAFT_TIERS = ['info', 'commit'] as const;
export type DraftTier = (typeof DRAFT_TIERS)[number];

/** 草稿种类：首响 / 二次跟进 / 三次跟进 / 渠道自动回执（不计首响、无承诺）。 */
export const DRAFT_KINDS = ['first_response', 'followup_2', 'followup_3', 'receipt'] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];

export const DRAFT_STATUSES = ['pending_review', 'approved', 'rejected', 'voided'] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

// 状态机：pending_review→approved/rejected/voided；approved/rejected→voided（作废/撤回）；voided 终态。
// 发送不改变审核态（发送以 sent_at 标记），仅"已批准"方可发送；作废后不得再发。
export const DRAFT_TRANSITIONS: Record<DraftStatus, readonly DraftStatus[]> = {
  pending_review: ['approved', 'rejected', 'voided'],
  approved: ['voided'],
  rejected: ['voided'],
  voided: [],
};

export function canDraftTransition(from: DraftStatus, to: DraftStatus): boolean {
  return DRAFT_TRANSITIONS[from].includes(to);
}

// —— 人工审定授权（承诺类强制更高级审定）———————————————————
const SALES_CHAIN = ['sales_rep', 'sales_supervisor', 'sales_manager', 'gm', 'owner'];
const SUPERVISOR_PLUS = ['sales_supervisor', 'sales_manager', 'gm', 'owner'];

/**
 * 首响草稿 100% 人工审定（任何 tier 都不得跳过审核直接发送）。
 * 承诺类（commit）强制主管及以上人工审定（价格/交期/认证），销售专员不得自批承诺草稿。
 */
export function canApproveDraft(actorRoles: string[], tier: DraftTier): boolean {
  if (tier === 'commit') return actorRoles.some((r) => SUPERVISOR_PLUS.includes(r));
  return actorRoles.some((r) => SALES_CHAIN.includes(r));
}

/** 发送前置：必须"已批准"且未作废（未审=100% 拦截，执行前授权）。 */
export function canSend(status: DraftStatus): { ok: boolean; reason: string } {
  if (status === 'approved') return { ok: true, reason: '已人工审定，可授权发送' };
  if (status === 'pending_review') return { ok: false, reason: '未经人工审定，禁止发送（首响草稿 100% 人工审定）' };
  if (status === 'rejected') return { ok: false, reason: '草稿已驳回，禁止发送' };
  return { ok: false, reason: '草稿已作废，禁止发送' };
}

// —— 承诺知识门控（仅引用 M7 已验证且未过期知识）————————————
export interface KnowledgeRefInput {
  id: number;
  tier: EvidenceTier; // 声明级
  confidence?: number | null;
  validUntil?: Date | string | null;
}

/** 承诺类草稿引用校验：任一引用非"生效已验证且未过期"→不通过（绕过路径=0）。 */
export function commitRefsOk(refs: KnowledgeRefInput[], now: Date): { ok: boolean; bad: number[] } {
  const bad = refs.filter((r) => !canUseForCommitment({ tier: r.tier, confidence: r.confidence, validUntil: r.validUntil }, now)).map((r) => r.id);
  return { ok: bad.length === 0, bad };
}

/** 生效等级聚合：承诺草稿若引用降级（低置信/未验证）→自动降为不可承诺（服务层据此阻断或降级为 info）。 */
export function effectiveTierOf(ref: KnowledgeRefInput): EvidenceTier {
  return effectiveTier(ref.tier, ref.confidence ?? null);
}

// —— 发件权限校验（M6-07：收件客户归属=发件人，越权执行前拦截）———
export interface SendAuthContext {
  ownerPersonId: number | null; // 客户/询盘归属权威源（NULL=公海）
  senderUserId: number;
  exceptions?: { personId: number; approvedBy?: number | null; until?: Date | string | null }[]; // 白名单例外（须主管审批留痕）
  now?: Date;
}

export interface SendAuthResult {
  allowed: boolean;
  code: 'ok' | 'owner_match' | 'whitelist' | 'public_sea' | 'cross_owner';
  reason: string;
}

export function checkSendAuthorization(ctx: SendAuthContext): SendAuthResult {
  const now = ctx.now ?? new Date();
  if (ctx.ownerPersonId === ctx.senderUserId && ctx.ownerPersonId !== null) {
    return { allowed: true, code: 'owner_match', reason: '收件客户归属=发件人，放行' };
  }
  const ex = ctx.exceptions?.find(
    (e) => e.personId === ctx.senderUserId && (e.until == null || new Date(e.until).getTime() > now.getTime()),
  );
  if (ex) {
    if (ex.approvedBy == null) return { allowed: false, code: 'cross_owner', reason: '白名单例外未经主管审批，拒绝' };
    return { allowed: true, code: 'whitelist', reason: '白名单例外（已主管审批、未过期），放行并留痕' };
  }
  if (ctx.ownerPersonId === null) {
    return { allowed: false, code: 'public_sea', reason: '客户处公海（无归属），不得私自触达，须先认领' };
  }
  return { allowed: false, code: 'cross_owner', reason: '越权发件：收件客户归属非发件人且无有效白名单例外，拦截并审计' };
}

// —— 通道合规与防封号（M3-02-05）——————————————————————
export interface ChannelCompliance {
  spf?: boolean;
  dkim?: boolean;
  dmarc?: boolean;
  ipWarmedUp?: boolean;
  frequencyOk?: boolean;
  consentGranted?: boolean; // 许可（GDPR/CAN-SPAM opt-in）
  hasUnsubscribe?: boolean; // 退订链接
}

/** 邮件通道强校验（SPF/DKIM/DMARC + 许可 + IP 预热 + 频率 + 退订）；即时通讯类校许可。 */
export function evaluateChannelCompliance(channel: string, cc: ChannelCompliance): { ok: boolean; blockers: string[] } {
  const blockers: string[] = [];
  if (!cc.consentGranted) blockers.push('缺少收件许可/同意（consent），不得群发（GDPR/CAN-SPAM）');
  if (channel === 'email') {
    if (!cc.spf) blockers.push('SPF 未通过');
    if (!cc.dkim) blockers.push('DKIM 未通过');
    if (!cc.dmarc) blockers.push('DMARC 未通过');
    if (!cc.ipWarmedUp) blockers.push('发件 IP 未预热完成（封号风险）');
    if (!cc.frequencyOk) blockers.push('超出发送频率阈值（限流保护）');
    if (!cc.hasUnsubscribe) blockers.push('营销类缺少退订链接');
  }
  return { ok: blockers.length === 0, blockers };
}

// —— 自动回执即时但不计首响（M3-02-01 / 4.2 口径）——————
/** 渠道自动确认回执（模板、无承诺）即时发送，但不构成正式首响、不计入首响达标指标。 */
export function countsAsFirstResponse(kind: DraftKind): boolean {
  return kind !== 'receipt';
}

/** 回执不得含承诺：若被判 commit → 强制降为 info（回执仅确认收到，无价格/交期/认证）。 */
export function receiptTier(tier: DraftTier): DraftTier {
  return tier === 'commit' ? 'info' : tier;
}

// —— 首响达标判定（工作小时口径，锚点=有效询盘入库）——————
/**
 * elapsedWorkHours 由 CalendarService 经 libs/sla 从锚点算出（已扣除红线挂起）。
 * slaWorkHours 取 firstResponseSlaWorkHours（A 级 4 / 其余 24 工作小时）。
 */
export function assessFirstResponseMet(elapsedWorkHours: number, slaWorkHours: number): 'met' | 'breached' {
  return elapsedWorkHours <= slaWorkHours ? 'met' : 'breached';
}

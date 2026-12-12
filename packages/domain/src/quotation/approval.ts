// 报价审批流纯逻辑（WP-13 / M3-03-03、M3-03-07、PRD 3.2/3.3 会签口径）。
// 档位：折扣 ≤5% 自决 / 5–10% 主管 / >10% 或 ≥USD 50k 或 高/极高付款风险 → 经理+gm；多档取最严。
// 自决=免提审但必须留痕：命中自决阈值时系统自动生成已批记录（approver=self、reason），下游仍按记录校验。
// 非自决档：审批人须为提交人严格上级且 ≠ 提交人（杜绝同级/自确认）。
// 会签节点（财务/法务/技术）由 duty_tag 指派处理人、不新增角色、只有否决/放行权。纯确定性、可 100% 单测。

import { type DutyTag } from '../identity/duty.js';

export type ApprovalTier = 'self' | 'supervisor' | 'manager_gm';
export type QuotStatus = 'draft' | 'pending_review' | 'approved' | 'rejected' | 'voided';
export type ApprovalNodeStatus = 'pending' | 'approved' | 'rejected';

// 阈值（闭区间判定后严格小于：≤5% 走自决、>5% 走上级）
export const DISCOUNT_SELF_MAX = 0.05; // 折扣率 ≤5% → 自决
export const DISCOUNT_SUP_MAX = 0.1; // 5%<折扣≤10% → 主管；>10% → 经理+gm
export const AMOUNT_GM_MIN_USD = 50000; // ≥USD50k → 经理+gm
export const HIGH_RISK_PAYMENT: readonly string[] = ['high', 'extreme']; // 高/极高付款风险 → 经理+gm

const TIER_WIDTH: Record<ApprovalTier, number> = { self: 0, supervisor: 1, manager_gm: 2 };

export interface ApprovalInput {
  discountRate: number; // 0–1
  amountUsd: number; // 报价总额（USD）
  paymentRisk?: string | null; // low/low_medium/medium/high/extreme（对齐 diligence payment_risk）
  taxInclusive?: boolean; // DDP/DAP/DPU 含目的国税费 → 升一档（至少主管）
}

/** 各维度分别定档后取最严。 */
export function resolveApprovalTier(input: ApprovalInput): ApprovalTier {
  const tiers: ApprovalTier[] = [];
  const d = input.discountRate;
  if (d > DISCOUNT_SUP_MAX) tiers.push('manager_gm');
  else if (d > DISCOUNT_SELF_MAX) tiers.push('supervisor');
  else tiers.push('self');
  if (input.amountUsd >= AMOUNT_GM_MIN_USD) tiers.push('manager_gm');
  if (input.paymentRisk != null && HIGH_RISK_PAYMENT.includes(input.paymentRisk)) tiers.push('manager_gm');
  if (input.taxInclusive) tiers.push('supervisor');
  return tiers.reduce<ApprovalTier>((acc, t) => (TIER_WIDTH[t] > TIER_WIDTH[acc] ? t : acc), 'self');
}

export function isSelfDecision(tier: ApprovalTier): boolean {
  return tier === 'self';
}

// —— 报价单状态机（版本链不覆盖已批准；驳回回草稿；作废终态）——
export const QUOT_TRANSITIONS: Record<QuotStatus, readonly QuotStatus[]> = {
  draft: ['pending_review', 'voided'],
  pending_review: ['approved', 'rejected', 'voided'],
  approved: ['voided'], // 已批准仅可作废，新版本另起版本链（不覆盖）
  rejected: ['draft', 'voided'], // 驳回回草稿可改后再提
  voided: [],
};

export function canQuotTransition(from: QuotStatus, to: QuotStatus): boolean {
  return QUOT_TRANSITIONS[from].includes(to);
}

/** 已批准版本不可覆盖：任何对 approved 行的改写（除 status→voided）均视为非法。 */
export function isVersionLocked(status: QuotStatus): boolean {
  return status === 'approved';
}

// —— 审批人合法性 ——
export interface ApproverCheckInput {
  approverId: number;
  submitterId: number;
  tier: ApprovalTier;
  approverSubordinateIds: Set<number>; // 审批人下级闭包（含本人），由闭包表派生
}

export interface ApproverCheckResult {
  ok: boolean;
  selfDecision: boolean;
  reason: string;
}

/**
 * 自决：approver=submitter 允许（系统自动生成已批记录，approver=self、reason=阈值内自决）。
 * 非自决：approver 必须为 submitter 的严格上级（submitter ∈ approver 下级闭包）且 approver ≠ submitter。
 * 越权：同级/自确认/无隶属 → 拒（对应验收 approver=submitter 且非自决档 = 0 例）。
 */
export function approverValid(input: ApproverCheckInput): ApproverCheckResult {
  const self = input.approverId === input.submitterId;
  if (isSelfDecision(input.tier)) {
    return { ok: true, selfDecision: true, reason: '阈值内自决：系统生成已批记录（approver=self）并留痕' };
  }
  // 非自决档禁止 approver=submitter（自确认）
  if (self) return { ok: false, selfDecision: false, reason: '非自决档不得自确认（approver≠submitter）' };
  const superior = input.approverSubordinateIds.has(input.submitterId);
  if (!superior) return { ok: false, selfDecision: false, reason: '审批人非提交人严格上级（同级/无隶属拒绝）' };
  return { ok: true, selfDecision: false, reason: '严格上级审批' };
}

// —— 会签节点要求（不新增角色，duty_tag 派单）——
export interface CountersignNeed {
  tag: DutyTag;
  required: boolean;
  reason: string;
}

/**
 * 需哪些职能会签：含成本链/税则口径确认→finance；条款合规（认证声明/出口管制/反倾销命中）→legal+tech。
 * P1：finance/legal 为首批；tech 会签随 P2（此处仅反倾销命中场景预留）。
 */
export function requiredCountersigns(input: {
  hasCostChain: boolean;
  taxInclusive: boolean;
  antiDumpHit: boolean;
  hasCertClaim: boolean;
  exportControlled: boolean;
}): CountersignNeed[] {
  const needs: CountersignNeed[] = [];
  needs.push({
    tag: 'finance',
    required: input.hasCostChain || input.taxInclusive,
    reason: input.hasCostChain || input.taxInclusive ? '成本/退税/关税口径确认 → 财务会签' : '无成本/税费口径，免财务会签',
  });
  needs.push({
    tag: 'legal',
    required: input.antiDumpHit || input.hasCertClaim || input.exportControlled,
    reason: input.antiDumpHit || input.hasCertClaim || input.exportControlled ? '认证声明/出口管制/反倾销命中 → 法务会签' : '无合规条款，免法务会签',
  });
  needs.push({
    tag: 'tech',
    required: input.antiDumpHit || input.exportControlled,
    reason: input.antiDumpHit || input.exportControlled ? '反倾销/出口管制 → 技术会签' : '无技术条款，免技术会签',
  });
  return needs;
}

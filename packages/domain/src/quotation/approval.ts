// 报价审批流纯逻辑（WP-13 / M3-05-03、M3-05-05、PRD 3.2/3.3 会签口径）。
// 档位：折扣 ≤5% 自决 / 5–10% 主管 / >10% 或 ≥USD 50k 或 高/极高付款风险 → 经理+gm；多档取最严。
// 自决=免上级但必须留痕：命中自决阈值时系统自动生成上级已批记录（approver=self、reason）。
// 非自决档：审批人须为提交人严格上级且 ≠ 提交人（杜绝同级/自确认）。
// 会签节点（财务/产品）按产品类型驱动、由 quotation_signer 指派处理人、不新增角色、只有否决/放行权。纯确定性、可 100% 单测。

export type ApprovalTier = 'self' | 'supervisor' | 'manager_gm';
export type SignerFunction = 'finance' | 'product';
export type ProductType = 'standard' | 'non_standard';
export type QuotStatus = 'draft' | 'pending_review' | 'approved' | 'rejected' | 'voided';
export type ApprovalNodeStatus = 'pending' | 'approved' | 'rejected';

// 档位阈值（M6-09 唯一定义入口改造，迁移 0071）：下列常量为代码默认值（台账 rules 列为 NULL 时回退），
// 内置行 quotation.tier 的 rules 可在 M6-09 页修改，执行点实时传入 resolveApprovalTier(input, rules)。
// 审批人合法性纪律（approverValid 铁律）不受台账控制，恒定在代码。

const TIER_WIDTH: Record<ApprovalTier, number> = { self: 0, supervisor: 1, manager_gm: 2 };

export interface ApprovalInput {
  discountRate: number; // 0–1
  amountUsd: number; // 报价总额（USD）
  paymentRisk?: string | null; // low/low_medium/medium/high/extreme（对齐 diligence payment_risk）
  taxInclusive?: boolean; // DDP/DAP/DPU 含目的国税费 → 升一档（至少主管）
}

// —— 档位可配参数（与 approval_item.rules jsonb / 迁移 0071 内置行同形）——
export interface QuotTierRules {
  discountSelfMax: number; // 折扣率 ≤ 此值 → 自决
  discountSupervisorMax: number; // 此值<折扣≤ 上限 → 主管；超上限 → 经理+gm
  amountGmMinUsd: number; // ≥ 此金额 → 经理+gm
  highRiskPayments: string[]; // 命中列表的付款风险 → 经理+gm
  taxInclusiveUplift: boolean; // DDP/DAP/DPU 含目的国税费 → 升一档（至少主管）
}

/** 代码默认阈值（闭区间判定后严格小于：≤5% 走自决、>5% 走上级）。 */
export const DEFAULT_QUOT_TIER_RULES: QuotTierRules = {
  discountSelfMax: 0.05, // 折扣率 ≤5% → 自决
  discountSupervisorMax: 0.1, // 5%<折扣≤10% → 主管；>10% → 经理+gm
  amountGmMinUsd: 50000, // ≥USD50k → 经理+gm
  highRiskPayments: ['high', 'extreme'], // 高/极高付款风险 → 经理+gm
  taxInclusiveUplift: true,
};

/** 旧常量名保留为默认值别名（既有引用/单测不破坏）。 */
export const DISCOUNT_SELF_MAX = DEFAULT_QUOT_TIER_RULES.discountSelfMax;
export const DISCOUNT_SUP_MAX = DEFAULT_QUOT_TIER_RULES.discountSupervisorMax;
export const AMOUNT_GM_MIN_USD = DEFAULT_QUOT_TIER_RULES.amountGmMinUsd;
export const HIGH_RISK_PAYMENT: readonly string[] = DEFAULT_QUOT_TIER_RULES.highRiskPayments;

/** 各维度分别定档后取最严；rules 缺省＝代码默认（台账未配参数时的回退）。 */
export function resolveApprovalTier(input: ApprovalInput, rules: QuotTierRules = DEFAULT_QUOT_TIER_RULES): ApprovalTier {
  const tiers: ApprovalTier[] = [];
  const d = input.discountRate;
  if (d > rules.discountSupervisorMax) tiers.push('manager_gm');
  else if (d > rules.discountSelfMax) tiers.push('supervisor');
  else tiers.push('self');
  if (input.amountUsd >= rules.amountGmMinUsd) tiers.push('manager_gm');
  if (input.paymentRisk != null && rules.highRiskPayments.includes(input.paymentRisk)) tiers.push('manager_gm');
  if (input.taxInclusive && rules.taxInclusiveUplift) tiers.push('supervisor');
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

// —— 会签节点要求（不新增角色，quotation_signer 派单）——
export interface CountersignNeed {
  tag: SignerFunction;
  required: boolean;
  reason: string;
}

/**
 * 需哪些职能会签（按产品类型）：财务对所有报价必签（核价/退税/关税口径确认）；
 * 非标产品在财务之外追加产品会签（评估设计方案与核算成本）。标准品不需产品会签。
 */
export function requiredCountersigns(input: { productType: ProductType }): CountersignNeed[] {
  const nonStandard = input.productType === 'non_standard';
  return [
    {
      tag: 'finance',
      required: true,
      reason: '财务主管为必签环节（核价/退税/关税口径确认）',
    },
    {
      tag: 'product',
      required: nonStandard,
      reason: nonStandard ? '非标（定制）产品 → 产品经理/产品部经理加签（评估设计方案与核算成本）' : '标准产品，免产品会签',
    },
  ];
}

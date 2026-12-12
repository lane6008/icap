// 知识证据分级与承诺门控纯逻辑（WP-12A / M7-02、M7-04）。
// 三级证据：已验证/待验证/未验证（低置信视同未验证）；验证工作流状态机；有效期失效判定；
// 系统门控：未验证 / 已过期知识禁止进入对外承诺类生成（价格/交期/认证）。纯确定性、可 100% 单测。

export const EVIDENCE_TIERS = ['verified', 'pending', 'unverified'] as const;
export type EvidenceTier = (typeof EVIDENCE_TIERS)[number];

export const KNOWLEDGE_TYPES = [
  'product',
  'cert',
  'faq',
  'talking_point',
  'value_point',
  'clause_template',
  'tariff',
  'rebate',
] as const;
export type KnowledgeType = (typeof KNOWLEDGE_TYPES)[number];

/** 承诺类相关（价格/交期/认证）类型：受最严门控。 */
export const COMMITMENT_TYPES: readonly KnowledgeType[] = ['product', 'cert', 'tariff', 'rebate'];

/** 低置信阈值：置信 < 该值 → 证据等级视同未验证（M7-02）。 */
export const LOW_CONFIDENCE_THRESHOLD = 0.6;

/** 生效证据等级：unverified 或低置信 → unverified；否则按声明等级。 */
export function effectiveTier(declared: EvidenceTier, confidence?: number | null): EvidenceTier {
  if (declared === 'unverified') return 'unverified';
  if (confidence != null && confidence < LOW_CONFIDENCE_THRESHOLD) return 'unverified';
  return declared;
}

export function isExpired(validUntil: Date | string | null | undefined, now: Date): boolean {
  if (!validUntil) return false;
  const t = typeof validUntil === 'string' ? Date.parse(validUntil) : validUntil.getTime();
  return t <= now.getTime();
}

/** 承诺门控：仅"已验证（生效等级）且未过期"可用于对外承诺（价格/交期/认证）。 */
export function canUseForCommitment(
  entry: { tier: EvidenceTier; confidence?: number | null; validUntil?: Date | string | null },
  now: Date,
): boolean {
  return effectiveTier(entry.tier, entry.confidence) === 'verified' && !isExpired(entry.validUntil, now);
}

/** 是否可被检索引用（非过期）；过期知识一律不可引用。 */
export function canReference(entry: { validUntil?: Date | string | null }, now: Date): boolean {
  return !isExpired(entry.validUntil, now);
}

// —— 验证工作流状态机（提交→待验证→已验证/驳回；已验证内容变更须回退待验证重验）——
export type VerifyAction = 'submit' | 'approve' | 'reject';

export const VERIFY_FLOW: Record<EvidenceTier, readonly EvidenceTier[]> = {
  unverified: ['pending'], // 提交
  pending: ['verified', 'unverified'], // 通过 / 驳回（回未验证）
  verified: ['pending'], // 变更需重新提交验证
};

export function canTierTransition(from: EvidenceTier, to: EvidenceTier): boolean {
  return VERIFY_FLOW[from].includes(to);
}

export function tierForAction(from: EvidenceTier, action: VerifyAction): EvidenceTier {
  if (action === 'submit') return 'pending';
  if (action === 'approve') return 'verified';
  return 'unverified'; // reject
}

/**
 * 验证人授权（PRD 3.3：商品/认证=市场部经理，话术/模板=销售部经理；主管/gm/owner 亦可）。
 * DB CHECK 另保证"无验证人不得 verified"（服务层再挡类型）。
 */
const PRODUCT_LIKE: readonly KnowledgeType[] = ['product', 'cert', 'tariff', 'rebate'];
const TALK_LIKE: readonly KnowledgeType[] = ['faq', 'talking_point', 'value_point', 'clause_template'];

export function verifierRoleForType(type: KnowledgeType): string {
  if (PRODUCT_LIKE.includes(type)) return 'marketing_manager';
  if (TALK_LIKE.includes(type)) return 'sales_manager';
  return 'marketing_manager';
}

export function isVerifierAuthorized(roles: string[], type: KnowledgeType): boolean {
  const elevated = ['ops_supervisor', 'gm', 'owner'];
  return roles.includes(verifierRoleForType(type)) || elevated.some((r) => roles.includes(r));
}

// —— 命中不足降级（M7-03：不生成承诺，转内部参考 / 人工）——
export type RetrievalOutcome = 'usable' | 'internal_only' | 'handoff';

export function decideRetrieval(input: { commitment: boolean; hitCount: number; minHits: number }): RetrievalOutcome {
  if (input.hitCount >= input.minHits) return 'usable';
  // 命中不足：承诺类宁可转人工也不生成，非承诺降级仅内部参考
  return input.commitment ? 'handoff' : 'internal_only';
}

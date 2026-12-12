// 报价要素完整性与有效期纯逻辑（WP-13 / M3-03-01）。
// 报价单对外要素齐备方可提交审批（缺项禁提审）；Incoterms 2020 术语；含目的国税费术语触发税则校验；
// 有效期到期自动标记失效并提示重报。纯确定性、可 100% 单测。

export const REQUIRED_ELEMENTS = [
  'product_name',
  'model',
  'hs_code',
  'spec',
  'quantity',
  'unit_price',
  'currency',
  'incoterm',
  'incoterm_place',
  'payment_term',
  'lead_time',
  'validity_days',
  'moq',
  'packing',
  'cert_requirement',
] as const;
export type QuotElement = (typeof REQUIRED_ELEMENTS)[number];

// Incoterms 2020 集合
export const INCOTERMS = ['EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DPU', 'DAP', 'DDP'] as const;
export type Incoterm = (typeof INCOTERMS)[number];

// 含目的国税费的术语（触发反倾销/关税/制裁校验，见 tariff.ts）
export const TAX_INCLUSIVE_TERMS: readonly Incoterm[] = ['DAP', 'DPU', 'DDP'];

export function isTaxInclusive(term: unknown): boolean {
  return typeof term === 'string' && (TAX_INCLUSIVE_TERMS as readonly string[]).includes(term);
}

export function isValidIncoterm(term: unknown): term is Incoterm {
  return typeof term === 'string' && (INCOTERMS as readonly string[]).includes(term);
}

/** 要素是否为"已填"（非空字符串、非 null/undefined；数字/布尔视为已填；空数组/空对象视为缺）。 */
function isFilled(v: unknown): boolean {
  if (v == null) return false;
  if (typeof v === 'string') return v.trim() !== '';
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v === 'boolean') return true;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v as object).length > 0;
  return false;
}

export interface ElementsCheckResult {
  ok: boolean;
  missing: QuotElement[];
  invalidIncoterm: boolean;
}

/** 完整性校验：逐项必填 + Incoterms 合法。缺项禁提审。 */
export function checkElementsComplete(elements: Record<string, unknown>): ElementsCheckResult {
  const missing = REQUIRED_ELEMENTS.filter((k) => !isFilled(elements?.[k]));
  const invalidIncoterm = isFilled(elements?.incoterm) && !isValidIncoterm(elements.incoterm);
  return { ok: missing.length === 0 && !invalidIncoterm, missing, invalidIncoterm };
}

/** 有效期到期判定：issuedAt + validityDays（自然日口径用于对外报价有效期，非 SLA 计时；用日期加法避免裸时间常量）。 */
export function isQuotationExpired(validityDays: number | null | undefined, issuedAt: Date | string, now: Date): boolean {
  if (validityDays == null || validityDays <= 0) return false;
  const exp = new Date(issuedAt);
  exp.setUTCDate(exp.getUTCDate() + validityDays);
  return exp.getTime() <= now.getTime();
}

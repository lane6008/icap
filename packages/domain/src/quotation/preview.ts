// 报价要素预填（从询盘已提取要素拼装报价草稿初值）。
// 纪律：只带出「询盘里确定就是报价要素」的键，绝不把客户目标价当报价单价（口径不同：目标价是买方期望，
// 报价单价是我方对外结论，须由销售核定成本链后填入）；缺项原样列出，交由 checkElementsComplete 做提审硬门。
// 询盘要素键（product/category/material/qty/target_price_usd/destination）与报价 15 项要素键名不同，故须显式映射。
import { REQUIRED_ELEMENTS, type QuotElement } from './elements.js';

export interface QuotationPreview {
  /** 预填后的报价要素（仅含能确定带出的键，缺项不出现在对象里）。 */
  elements: Record<string, unknown>;
  /** 已成功带出的要素（键名，供程序判断）。 */
  filled: QuotElement[];
  /** 仍需人工补的要素（键名，与 checkElementsComplete 的缺项口径一致）。 */
  missing: QuotElement[];
  /** 已带出要素的中文串（直接可展示，避开前端再维一份要素名）。 */
  filledText: string;
  /** 缺项要素的中文串。 */
  missingText: string;
  /** 中文提示：为什么某项没带出、带出值需要注意什么。 */
  notes: string[];
}

/** 报价要素中文名（15 项必填，与 REQUIRED_ELEMENTS 同序）。 */
export const QUOT_ELEMENT_LABELS: Record<QuotElement, string> = {
  product_name: '品名',
  model: '型号',
  hs_code: 'HS 编码',
  spec: '规格',
  quantity: '数量',
  unit_price: '单价',
  currency: '币种',
  incoterm: '贸易术语',
  incoterm_place: '交货地点',
  payment_term: '付款条件',
  lead_time: '交期',
  validity_days: '报价有效期',
  moq: '起订量',
  packing: '包装方式',
  cert_requirement: '认证要求',
};

/** 询盘解析出的产品名占位值：三关提取失败时写 'unclear'，不能作为报价品名。 */
const UNKNOWN_PRODUCT = ['unclear', 'unknown', 'n/a', 'null', ''];

function cleanText(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s || UNKNOWN_PRODUCT.includes(s.toLowerCase())) return null;
  return s;
}

/**
 * 询盘要素 → 报价要素预填。
 * @param inquiryElements inquiry.elements（jsonb）
 * @param currency 缺省币种（报价默认美元计价）
 */
export function buildQuotationPreview(inquiryElements: Record<string, unknown> | null | undefined, currency = 'USD'): QuotationPreview {
  const el = inquiryElements ?? {};
  const out: Record<string, unknown> = {};
  const notes: string[] = [];

  const product = cleanText(el.product);
  if (product) {
    out.product_name = product;
    notes.push(`品名取自询盘「${product}」，请核对是否需拆分为型号/规格。`);
  } else {
    notes.push('询盘未提取到可用品名（缺失或为 unclear），须人工填写。');
  }

  const qty = typeof el.qty === 'number' ? el.qty : Number(el.qty);
  if (Number.isFinite(qty) && qty > 0) {
    out.quantity = qty;
  } else {
    notes.push('询盘未给出可用采购数量，须人工填写。');
  }

  out.currency = currency;

  // 目的地只能带到国家/地区码：Incoterms 交货地点须到口岸或城市，故不直接预填，仅作提示。
  const dest = cleanText(el.destination);
  if (dest) notes.push(`询盘目的国/地区为「${dest}」，交货地点（Incoterm place）须细化到口岸或城市后人工填写。`);

  const target = typeof el.target_price_usd === 'number' ? el.target_price_usd : Number(el.target_price_usd);
  if (Number.isFinite(target) && target > 0) {
    notes.push(`客户目标价 ${target} ${currency}/件仅供参考，不作为报价单价预填——报价单价须按成本链核定后填写。`);
  } else {
    notes.push('询盘未给出客户目标价；报价单价须按成本链核定后填写。');
  }
  notes.push('型号/HS 编码/规格/贸易术语/付款条件/交期/有效期/MOQ/包装/认证要求须由销售补齐（缺项禁止提审）。');

  const filled = REQUIRED_ELEMENTS.filter((k) => k in out);
  const missing = REQUIRED_ELEMENTS.filter((k) => !(k in out));
  const join = (ks: readonly QuotElement[]): string => ks.map((k) => QUOT_ELEMENT_LABELS[k]).join('、');
  return { elements: out, filled, missing, filledText: join(filled), missingText: join(missing), notes };
}

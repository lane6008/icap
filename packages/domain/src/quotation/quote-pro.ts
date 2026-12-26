// 专业外贸报价单（Quotation）领域模型、明细勾稽与统一单据视图（DocSheet）纯函数。
// 设计参考外贸行业标准 Quotation 样板与 CRM/ERP（报价单 → PI 同源延续）：
//  - 单据头（单号/日期/版本/有效期至）、买卖双方抬头（公司/地址/联系人/电话/邮箱/国别）、原产国；
//  - 多行产品明细（品名/型号/规格/HS/数量/单位/单价/金额），金额强制服务端勾稽 = Σ(数量×单价) + 运费 + 保险费；
//  - Incoterms 2020 贸易术语与指定地点、装运港/目的港、运输方式、分批/转运、保险、付款条件、交期、MOQ、包装、认证；
//  - 英文大写金额（SAY ... ONLY）、收款银行资料、报价通用条款（英文对外）与买卖双方签章栏；
//  - 首行明细与报价 15 项必填要素双向同步（quotationProToElements），不破坏缺项禁提审与三维审批门禁；
//  - 内部信息（成本链/毛利/审批档位/折扣率/付款风险/客户目标价）绝不进入对外报价单正文与导出文件；
//  - 未批准单据（草稿/待审/驳回）导出时自动标注 DRAFT 字样，已作废单据由服务端禁止导出，已批准单不可覆盖。
import { addDaysIso, amountInWords } from '../won/pi-pro.js';
import type { DocBlock, DocCell, DocRow, DocSheet } from '../won/pi-pro.js';
import { INCOTERMS } from './elements.js';

export const QUOT_PRO_CURRENCIES = ['USD', 'EUR', 'CNY', 'GBP', 'JPY'] as const;
export const QUOT_PRO_CURRENCY_LABELS: Record<string, string> = {
  USD: '美元（USD）',
  EUR: '欧元（EUR）',
  CNY: '人民币（CNY）',
  GBP: '英镑（GBP）',
  JPY: '日元（JPY）',
};
export const QUOT_PRO_UNITS = ['pcs', 'set', 'bag', 'carton', 'kg', 'ton'] as const;
export const QUOT_PRO_UNIT_LABELS: Record<string, string> = {
  pcs: '件（pcs）',
  set: '套（set）',
  bag: '包/袋（bag）',
  carton: '箱（carton）',
  kg: '千克（kg）',
  ton: '吨（ton）',
};
export const QUOT_INCOTERM_CN: Record<string, string> = {
  EXW: '工厂交货',
  FCA: '货交承运人',
  FAS: '船边交货',
  FOB: '船上交货',
  CFR: '成本加运费',
  CIF: '成本保险加运费',
  CPT: '运费付至',
  CIP: '运费保险付至',
  DPU: '卸货地交货',
  DAP: '目的地交货',
  DDP: '完税后交货',
};
export const QUOT_TRANSPORT_LABELS: Record<string, string> = {
  'By Sea': '海运（By Sea）',
  'By Air': '空运（By Air）',
  'By Rail': '铁路（By Rail）',
  'By Express': '快递（By Express）',
};
export const QUOT_PARTIAL_TRANSSHIPMENT_LABELS: Record<string, string> = { Allowed: '允许', 'Not Allowed': '不允许' };

/** 报价明细行（对外商品与价格明细）。 */
export interface QuotationProItem {
  productName: string;
  model: string;
  hsCode: string;
  spec: string;
  quantity: number | null;
  unit: string;
  unitPrice: number | null;
  amount: number | null;
  remark: string;
}

export interface QuotationProFields {
  quoteNo: string;
  quoteDate: string; // YYYY-MM-DD
  version: number;
  inquiryRef: string; // 客户询盘参考号 / 询盘编号（供溯源）
  currency: string;
  originCountry: string; // 原产国（Country of Origin）
  sellerName: string;
  sellerAddress: string;
  sellerContact: string;
  sellerTel: string;
  sellerEmail: string;
  buyerName: string;
  buyerAddress: string;
  buyerContact: string;
  buyerTel: string;
  buyerEmail: string;
  incoterm: string;
  incotermPlace: string;
  portLoading: string;
  portDestination: string;
  transportMode: string;
  partialShipment: string;
  transshipment: string;
  insurance: string;
  freightAmount: number | null;
  insuranceAmount: number | null;
  paymentTerm: string;
  leadTime: string;
  validityDays: number;
  moq: number | null;
  packing: string;
  certRequirement: string;
  shippingMark: string;
  remark: string; // 对外客户可见备注（不含内部成本/底价）
  bankBeneficiary: string;
  bankName: string;
  bankAccount: string;
  bankSwift: string;
  bankAddress: string;
  items: QuotationProItem[];
}

export const DEFAULT_QUOT_TERMS = {
  originCountry: 'China',
  insuranceDefault: 'To be covered by buyer',
  insuranceSeller: 'To be covered by seller for 110% of invoice value against ICC(A) All Risks',
  shippingMark: 'N/M',
} as const;

const PLACEHOLDER_TEXT = ['unclear', 'unknown', 'n/a', 'null', 'none'];

function text(v: unknown): string {
  if (v == null) return '';
  const s = String(v).trim();
  return PLACEHOLDER_TEXT.includes(s.toLowerCase()) ? '' : s;
}

function num(v: unknown): number | null {
  if (v == null || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Number(n.toFixed(3));
}

export function normalizeQuotationProItem(raw: Record<string, unknown>): QuotationProItem {
  const quantity = num(raw.quantity);
  const unitPrice = num(raw.unitPrice);
  const amount = quantity != null && quantity > 0 && unitPrice != null && unitPrice >= 0 ? round2(quantity * unitPrice) : null;
  return {
    productName: text(raw.productName),
    model: text(raw.model),
    hsCode: text(raw.hsCode),
    spec: text(raw.spec),
    quantity,
    unit: text(raw.unit) || 'pcs',
    unitPrice,
    amount,
    remark: text(raw.remark),
  };
}

export interface QuotationProTotals {
  goodsAmount: number;
  freightAmount: number;
  insuranceAmount: number;
  totalAmount: number;
  totalQuantity: number;
  itemCount: number;
}

export function computeQuotationProTotals(items: QuotationProItem[], freightAmount: number | null, insuranceAmount: number | null): QuotationProTotals {
  let goods = 0;
  let qty = 0;
  for (const it of items) {
    goods += it.amount ?? 0;
    qty += it.quantity ?? 0;
  }
  const fr = freightAmount != null && freightAmount > 0 ? round2(freightAmount) : 0;
  const ins = insuranceAmount != null && insuranceAmount > 0 ? round2(insuranceAmount) : 0;
  return {
    goodsAmount: round2(goods),
    freightAmount: fr,
    insuranceAmount: ins,
    totalAmount: round2(goods + fr + ins),
    totalQuantity: round3(qty),
    itemCount: items.length,
  };
}

/** 报价单附加资料（存 quotation.doc_profile jsonb 的序列化结构）：除 15 要素与单号日期外的对外单据字段。 */
export type QuotationDocProfile = Omit<QuotationProFields, 'quoteDate' | 'version' | 'items'> & {
  items?: QuotationProItem[];
};

/** 表单/接口/库列混合输入 → 规整专业报价单字段（明细金额与总额强制勾稽）。 */
export function normalizeQuotationProFields(raw: Record<string, unknown>, base?: Partial<QuotationProFields> | null): QuotationProFields {
  const pick = (k: string): unknown => (raw[k] !== undefined ? raw[k] : base ? (base as Record<string, unknown>)[k] : undefined);
  const incoterm = text(pick('incoterm')).toUpperCase();
  const isSellerInsurance = incoterm === 'CIF' || incoterm === 'CIP';

  let items: QuotationProItem[];
  if (Array.isArray(raw.items)) {
    items = raw.items
      .filter((x): x is Record<string, unknown> => x != null && typeof x === 'object' && !Array.isArray(x))
      .map(normalizeQuotationProItem);
  } else if (Array.isArray(base?.items) && raw.quantity === undefined && raw.unitPrice === undefined && raw.productName === undefined) {
    items = base!.items!.map((it) => normalizeQuotationProItem(it as unknown as Record<string, unknown>));
  } else {
    const seed = normalizeQuotationProItem({
      productName: pick('productName'),
      model: pick('model'),
      hsCode: pick('hsCode'),
      spec: pick('spec'),
      quantity: pick('quantity'),
      unit: pick('unit') ?? 'pcs',
      unitPrice: pick('unitPrice'),
    });
    items = seed.productName || seed.quantity != null || seed.unitPrice != null ? [seed] : [];
  }

  const first = items[0];
  const vd = num(pick('validityDays'));
  const fr = num(pick('freightAmount'));
  const ins = num(pick('insuranceAmount'));
  const ver = num(pick('version'));

  const out: QuotationProFields = {
    quoteNo: text(pick('quoteNo')),
    quoteDate: text(pick('quoteDate')),
    version: ver != null && ver > 0 ? Math.trunc(ver) : 1,
    inquiryRef: text(pick('inquiryRef')),
    currency: (text(pick('currency')).toUpperCase() || 'USD').slice(0, 8),
    originCountry: text(pick('originCountry')) || DEFAULT_QUOT_TERMS.originCountry,
    sellerName: text(pick('sellerName')),
    sellerAddress: text(pick('sellerAddress')),
    sellerContact: text(pick('sellerContact')),
    sellerTel: text(pick('sellerTel')),
    sellerEmail: text(pick('sellerEmail')),
    buyerName: text(pick('buyerName')),
    buyerAddress: text(pick('buyerAddress')),
    buyerContact: text(pick('buyerContact')),
    buyerTel: text(pick('buyerTel')),
    buyerEmail: text(pick('buyerEmail')),
    incoterm,
    incotermPlace: text(pick('incotermPlace')) || text(pick('portDestination')),
    portLoading: text(pick('portLoading')),
    portDestination: text(pick('portDestination')) || text(pick('incotermPlace')),
    transportMode: text(pick('transportMode')) || 'By Sea',
    partialShipment: text(pick('partialShipment')) || 'Allowed',
    transshipment: text(pick('transshipment')) || 'Allowed',
    insurance: text(pick('insurance')) || (isSellerInsurance ? DEFAULT_QUOT_TERMS.insuranceSeller : DEFAULT_QUOT_TERMS.insuranceDefault),
    freightAmount: fr ?? 0,
    insuranceAmount: ins ?? 0,
    paymentTerm: text(pick('paymentTerm')),
    leadTime: text(pick('leadTime')),
    validityDays: vd != null ? Math.trunc(vd) : 30,
    moq: num(pick('moq')),
    packing: text(pick('packing')),
    certRequirement: text(pick('certRequirement')),
    shippingMark: text(pick('shippingMark')) || DEFAULT_QUOT_TERMS.shippingMark,
    remark: text(pick('remark')),
    bankBeneficiary: text(pick('bankBeneficiary')),
    bankName: text(pick('bankName')),
    bankAccount: text(pick('bankAccount')),
    bankSwift: text(pick('bankSwift')),
    bankAddress: text(pick('bankAddress')),
    items: items.length > 0 ? items : first ? [first] : [],
  };
  if (!out.bankBeneficiary) out.bankBeneficiary = out.sellerName;
  return out;
}

/** 由单据字段回写报价 15 项必填要素（保留原 elements 其它自定义键，如 dest_country），供保存/提审沿用既有硬门。 */
export function quotationProToElements(f: QuotationProFields, baseElements?: Record<string, unknown> | null): Record<string, unknown> {
  const n = normalizeQuotationProFields(f as unknown as Record<string, unknown>);
  const totals = computeQuotationProTotals(n.items, n.freightAmount, n.insuranceAmount);
  const first = n.items[0];
  return {
    ...(baseElements ?? {}),
    product_name: first?.productName || text(baseElements?.product_name),
    model: first?.model || '',
    hs_code: first?.hsCode || '',
    spec: first?.spec || '',
    quantity: first ? (n.items.length === 1 ? (first.quantity ?? 0) : totals.totalQuantity) : 0,
    unit_price: first?.unitPrice ?? 0,
    currency: n.currency,
    incoterm: n.incoterm,
    incoterm_place: n.incotermPlace,
    payment_term: n.paymentTerm,
    lead_time: n.leadTime,
    validity_days: n.validityDays,
    moq: n.moq ?? 0,
    packing: n.packing,
    cert_requirement: n.certRequirement,
  };
}

/** 下载正式报价单标准文档 / 对外发送硬校验：单据要素齐备 + 明细正数 + 总额勾稽。 */
export function checkQuotationProExport(f: QuotationProFields): { ok: boolean; missing: string[]; totalAmount: number } {
  const missing: string[] = [];
  if (!f.quoteNo) missing.push('报价单号');
  if (!f.quoteDate || !/^\d{4}-\d{2}-\d{2}$/.test(f.quoteDate) || Number.isNaN(Date.parse(`${f.quoteDate}T00:00:00Z`))) missing.push('报价日期（YYYY-MM-DD）');
  if (!f.sellerName) missing.push('卖方公司名称');
  if (!f.buyerName) missing.push('买方公司名称');
  if (!f.currency) missing.push('币种');
  if (!f.incoterm) missing.push('贸易术语');
  else if (!(INCOTERMS as readonly string[]).includes(f.incoterm)) missing.push('贸易术语须为合法 Incoterms 2020');
  if (!f.incotermPlace) missing.push('交货地点（贸易术语指定地点）');
  if (!f.paymentTerm) missing.push('付款条件');
  if (!f.leadTime) missing.push('交期');
  if (!(f.validityDays > 0)) missing.push('报价有效期（须大于 0 天）');
  if (!f.packing) missing.push('包装方式');
  if (!f.certRequirement) missing.push('认证要求（无特殊认证请填写「无特殊要求」）');
  if (f.moq == null || f.moq < 0) missing.push('起订量（MOQ，不得为空或负数）');
  if (f.freightAmount != null && f.freightAmount < 0) missing.push('运费金额（不得为负）');
  if (f.insuranceAmount != null && f.insuranceAmount < 0) missing.push('保险费金额（不得为负）');
  if (f.items.length === 0) missing.push('报价明细（至少一行）');
  f.items.forEach((it, i) => {
    const tag = `第${i + 1}行明细`;
    if (!it.productName) missing.push(`${tag}品名`);
    if (!(it.quantity != null && it.quantity > 0)) missing.push(`${tag}数量（须大于 0）`);
    if (!(it.unitPrice != null && it.unitPrice > 0)) missing.push(`${tag}单价（须大于 0，不取客户目标价）`);
  });
  const totals = computeQuotationProTotals(f.items, f.freightAmount, f.insuranceAmount);
  if (!(totals.totalAmount > 0)) missing.push('报价总金额（须大于 0）');
  return { ok: missing.length === 0, missing: [...new Set(missing)], totalAmount: totals.totalAmount };
}

// —— DocSheet 12 栏网格构建 ——
const DARK = '1F2937';
const LIGHT = 'F3F4F6';

function c(textVal: string, span: number, extra: Partial<Omit<DocCell, 'text' | 'span'>> = {}): DocCell {
  return { text: textVal, span, ...extra };
}
function lbl(textVal: string, span = 2): DocCell {
  return c(textVal, span, { bold: true, bg: LIGHT, size: 9 });
}
function head(textVal: string, span: number, align: 'left' | 'center' | 'right' = 'left'): DocCell {
  return c(textVal, span, { bold: true, bg: DARK, color: 'FFFFFF', align, size: 9 });
}
function numCell(textVal: string, span: number, value: number | null, numFmt: string, bold = false): DocCell {
  return c(textVal, span, { align: 'right', numeric: true, value, numFmt, bold });
}
function fmtNum(n: number | null, digits = 2): string {
  if (n == null || !Number.isFinite(n)) return '';
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
function fmtQty(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return '';
  return n.toLocaleString('en-US', { maximumFractionDigits: 3 });
}
function unitLabel(u: string): string {
  const k = u.toLowerCase();
  if (k === 'carton') return 'CTN';
  return k.toUpperCase();
}

function partyLines(p: { name: string; address: string; contact: string; tel: string; email: string; extra?: string }): string {
  return [
    p.name,
    p.address && `Address: ${p.address}`,
    p.contact && `Attn: ${p.contact}`,
    [p.tel && `Tel: ${p.tel}`, p.email && `E-mail: ${p.email}`].filter(Boolean).join('   '),
    p.extra,
  ]
    .filter(Boolean)
    .join('\n');
}

export interface QuotationSheetMeta {
  /** 报价单状态：非 approved 在单据副标题标注 DRAFT（内部参考件），防止未审批价格直接外流。 */
  status?: string;
}

/** 构建专业外贸报价单（Quotation）统一单据视图模型：屏幕纸面预览、.docx、.xlsx 三处共用。 */
export function buildQuotationProSheet(input: QuotationProFields, meta?: QuotationSheetMeta): DocSheet {
  const f = normalizeQuotationProFields(input as unknown as Record<string, unknown>);
  const totals = computeQuotationProTotals(f.items, f.freightAmount, f.insuranceAmount);
  const cur = f.currency || 'USD';
  const validUntil = f.quoteDate && f.validityDays > 0 ? addDaysIso(f.quoteDate, f.validityDays) : '';
  const isApproved = meta?.status === 'approved';
  const statusNote = isApproved ? '' : '   |   DRAFT — FOR REVIEW ONLY / 未批准参考件';

  const sellerText = partyLines({ name: f.sellerName, address: f.sellerAddress, contact: f.sellerContact, tel: f.sellerTel, email: f.sellerEmail });
  const buyerText = partyLines({ name: f.buyerName, address: f.buyerAddress, contact: f.buyerContact, tel: f.buyerTel, email: f.buyerEmail });

  const itemRows: DocRow[] = [
    {
      cells: [
        head('No.', 1, 'center'),
        head('Description of Goods / 品名规格', 5, 'left'),
        head('QTY', 1, 'right'),
        head('Unit', 1, 'center'),
        head(`Unit Price (${cur})`, 2, 'right'),
        head(`Amount (${cur})`, 2, 'right'),
      ],
    },
  ];
  f.items.forEach((it, idx) => {
    const desc = [
      it.productName || '—',
      [it.model && `Model: ${it.model}`, it.spec && `Spec: ${it.spec}`].filter(Boolean).join('  |  '),
      [it.hsCode && `HS Code: ${it.hsCode}`, it.remark && `Note: ${it.remark}`].filter(Boolean).join('  |  '),
    ]
      .filter(Boolean)
      .join('\n');
    itemRows.push({
      minHeightPt: 26,
      cells: [
        c(String(idx + 1), 1, { align: 'center', size: 9 }),
        c(desc, 5, { size: 9 }),
        numCell(fmtQty(it.quantity), 1, it.quantity, '#,##0.###'),
        c(unitLabel(it.unit), 1, { align: 'center', size: 9 }),
        numCell(fmtNum(it.unitPrice, 4), 2, it.unitPrice, '#,##0.0000'),
        numCell(fmtNum(it.amount, 2), 2, it.amount, '#,##0.00'),
      ],
    });
  });
  itemRows.push({
    cells: [
      c('SUBTOTAL（货物金额小计）', 5, { bold: true, bg: LIGHT, align: 'right', size: 9 }),
      numCell(fmtQty(totals.totalQuantity), 1, totals.totalQuantity, '#,##0.###', true),
      c('', 1, { bg: LIGHT }),
      c('', 2, { bg: LIGHT }),
      numCell(fmtNum(totals.goodsAmount), 3, totals.goodsAmount, '#,##0.00', true),
    ],
  });
  if (totals.freightAmount > 0 || totals.insuranceAmount > 0) {
    if (totals.freightAmount > 0) {
      itemRows.push({
        cells: [c('FREIGHT（运费）', 10, { align: 'right', size: 9 }), numCell(fmtNum(totals.freightAmount), 2, totals.freightAmount, '#,##0.00')],
      });
    }
    if (totals.insuranceAmount > 0) {
      itemRows.push({
        cells: [c('INSURANCE（保险费）', 10, { align: 'right', size: 9 }), numCell(fmtNum(totals.insuranceAmount), 2, totals.insuranceAmount, '#,##0.00')],
      });
    }
  }
  itemRows.push({
    cells: [
      c(`TOTAL CIF/CONTRACT AMOUNT（报价总额 ${cur}）`, 10, { bold: true, bg: LIGHT, align: 'right', size: 10 }),
      numCell(fmtNum(totals.totalAmount), 2, totals.totalAmount, '#,##0.00', true),
    ],
  });
  itemRows.push({
    minHeightPt: 22,
    cells: [c(amountInWords(totals.totalAmount, cur), 12, { bold: true, size: 9.5 })],
  });

  const blocks: DocBlock[] = [
    { kind: 'para', text: f.sellerName || 'EXPORTER / SELLER', bold: true, size: 16, align: 'center', spaceAfterPt: 4 },
    {
      kind: 'para',
      text: [f.sellerAddress, f.sellerTel && `Tel: ${f.sellerTel}`, f.sellerEmail && `E-mail: ${f.sellerEmail}`].filter(Boolean).join('   ') || ' ',
      size: 8.5,
      align: 'center',
      color: '4B5563',
      spaceAfterPt: 6,
    },
    { kind: 'para', text: 'QUOTATION', bold: true, size: 20, align: 'center', spaceAfterPt: 2 },
    { kind: 'para', text: `外贸报价单   |   Version: V${f.version}${statusNote}`, bold: true, size: 9.5, align: 'center', color: isApproved ? '4B5563' : 'B45309', spaceAfterPt: 6 },
    {
      kind: 'table',
      rows: [
        { cells: [lbl('Quotation No.（报价单号）'), c(f.quoteNo, 4, { bold: true, size: 9.5 }), lbl('Quote Date（报价日期）'), c(f.quoteDate, 4, { size: 9.5 })] },
        { cells: [lbl('Valid Until（有效期至）'), c(validUntil ? `${validUntil}（${f.validityDays} 天）` : `${f.validityDays} 天`, 4, { bold: true, size: 9 }), lbl('Currency（币种）'), c(`${cur} — ${currencyFullName(cur)}`, 4, { size: 9 })] },
        { cells: [lbl('Your Inquiry Ref.（询盘编号）'), c(f.inquiryRef || '—', 4, { size: 9 }), lbl('Country of Origin（原产国）'), c(f.originCountry || 'China', 4, { size: 9 })] },
      ],
    },
    { kind: 'gap', heightPt: 5 },
    {
      kind: 'table',
      rows: [
        { cells: [head('SELLER / EXPORTER（卖方 / 出口方）', 6), head('BUYER / IMPORTER（买方 / 进口方）', 6)] },
        { minHeightPt: 72, cells: [c(sellerText || '—', 6, { size: 9 }), c(buyerText || '—', 6, { size: 9 })] },
      ],
    },
    { kind: 'gap', heightPt: 5 },
    {
      kind: 'table',
      rows: [
        { cells: [head('COMMERCIAL & DELIVERY TERMS（贸易与商务条款 · Incoterms 2020）', 12)] },
        { cells: [lbl('Price Terms（价格术语）'), c(`${`${f.incoterm} ${f.incotermPlace}`.trim()} (Incoterms 2020)`, 4, { bold: true, size: 9 }), lbl('Transport（运输方式）'), c(f.transportMode || 'By Sea', 4, { size: 9 })] },
        { cells: [lbl('Port of Loading（装运港）'), c(f.portLoading || '—', 4, { size: 9 }), lbl('Port of Destination（目的港）'), c(f.portDestination || f.incotermPlace || '—', 4, { size: 9 })] },
        { cells: [lbl('Time of Delivery（交期）'), c(f.leadTime || '—', 4, { size: 9 }), lbl('Partial / Transhipment'), c(`${f.partialShipment} / ${f.transshipment}`, 4, { size: 8.5 })] },
        { cells: [lbl('Insurance（保险条款）'), c(f.insurance || '—', 4, { size: 8.5 }), lbl('MOQ（起订量）'), c(f.moq != null ? `${fmtQty(f.moq)} ${unitLabel(f.items[0]?.unit ?? 'pcs')}` : '—', 4, { size: 9 })] },
        { cells: [lbl('Payment Terms（付款条件）'), c(f.paymentTerm || '—', 10, { size: 9 })] },
        { cells: [lbl('Packing（包装方式）'), c(f.packing || '—', 4, { size: 9 }), lbl('Certification（认证要求）'), c(f.certRequirement || '—', 4, { size: 9 })] },
      ],
    },
    { kind: 'gap', heightPt: 5 },
    { kind: 'table', rows: itemRows },
  ];

  const hasBank = Boolean(f.bankBeneficiary || f.bankName || f.bankAccount || f.bankSwift);
  if (hasBank) {
    blocks.push(
      { kind: 'gap', heightPt: 5 },
      {
        kind: 'table',
        rows: [
          { cells: [head('BENEFICIARY BANK DETAILS（收款银行资料）', 12)] },
          { cells: [lbl('Beneficiary（收款人）'), c(f.bankBeneficiary || f.sellerName, 4, { size: 9 }), lbl('Beneficiary Bank（开户行）'), c(f.bankName || '—', 4, { size: 9 })] },
          { cells: [lbl('Account No.（账号）'), c(f.bankAccount || '—', 4, { size: 9 }), lbl('SWIFT Code'), c(f.bankSwift || '—', 4, { size: 9 })] },
          ...(f.bankAddress ? [{ cells: [lbl('Bank Address（银行地址）'), c(f.bankAddress, 10, { size: 8.5 })] }] : []),
        ],
      },
    );
  }

  blocks.push(
    { kind: 'gap', heightPt: 6 },
    { kind: 'para', text: 'REMARKS & GENERAL TERMS（报价说明与通用条款）', bold: true, size: 9.5, spaceAfterPt: 3 },
    { kind: 'para', text: `1. VALIDITY: This quotation is valid until ${validUntil || `${f.validityDays} days from quote date`} and subject to our final order confirmation (PI).`, size: 8.5, spaceAfterPt: 2 },
    { kind: 'para', text: `2. PRICE BASIS: Prices are quoted on ${f.incoterm || 'FOB'} ${f.incotermPlace || ''} Incoterms 2020 basis, currency ${cur}.`, size: 8.5, spaceAfterPt: 2 },
    { kind: 'para', text: `3. DELIVERY: Delivery time is ${f.leadTime || 'as stated above'}, counted from receipt of deposit / payment and buyer's confirmation of samples & artwork.`, size: 8.5, spaceAfterPt: 2 },
    { kind: 'para', text: `4. PACKING & SHIPPING MARKS: ${f.packing || 'Standard export packing'}. Shipping marks: ${f.shippingMark || 'N/M'}.`, size: 8.5, spaceAfterPt: 2 },
  );
  if (f.remark) blocks.push({ kind: 'para', text: `5. REMARKS: ${f.remark}`, size: 8.5, spaceAfterPt: 4 });

  blocks.push(
    {
      kind: 'table',
      rows: [
        { cells: [head('FOR THE SELLER（卖方授权签章）', 6, 'center'), head('FOR THE BUYER（买方确认签章）', 6, 'center')] },
        {
          minHeightPt: 78,
          cells: [
            c(`${f.sellerName}\n\nAuthorized Signature & Stamp: __________________\n\nDate: ____________________`, 6, { size: 9 }),
            c(`${f.buyerName}\n\nAuthorized Signature: ___________________________\n\nDate: ____________________`, 6, { size: 9 }),
          ],
        },
      ],
    },
  );

  return { kind: 'quotation', title: 'QUOTATION', subtitle: '外贸报价单', currency: cur, blocks };
}

function currencyFullName(cur: string): string {
  const map: Record<string, string> = { USD: 'US Dollar', EUR: 'Euro', CNY: 'Chinese Yuan (RMB)', GBP: 'British Pound', JPY: 'Japanese Yen' };
  return map[cur] ?? cur;
}

// 专业 PI（形式发票）与大货单（销售确认书 / 大货购销确认单）领域模型与单据视图构建纯函数。
// 设计要点（参考外贸专业 PI / S/C 样板与「10_单据制作与门禁」单一明细源口径）：
//  - 单一 items 明细行数组同时驱动 PI 与大货单，前后 100% 一致、零重复录入；
//  - 总金额强制服务端勾稽 = Σ(数量×单价) + 运费 + 保险费，杜绝手填总额与明细不符；
//  - 构建统一 12 栏网格的 DocSheet 视图模型：前端纸面预览、后端 .docx 导出、.xlsx 导出共用同一份结构；
//  - 纯函数不查库、不读时钟（today 由调用方传入），可 100% 单测。
import { buildPiDraft, normalizePiFields, type PiFields } from './pi.js';

export const PI_PRO_UNITS = ['pcs', 'set', 'bag', 'carton', 'kg', 'ton'] as const;
export const PI_PRO_UNIT_LABELS: Record<string, string> = {
  pcs: '件（pcs）',
  set: '套（set）',
  bag: '包/袋（bag）',
  carton: '箱（carton）',
  kg: '千克（kg）',
  ton: '吨（ton）',
};
export const PI_PRO_CURRENCIES = ['USD', 'EUR', 'CNY', 'GBP'] as const;
export const PI_TRANSPORT_MODES = ['By Sea', 'By Air', 'By Rail', 'By Express'] as const;
export const PI_TRANSPORT_LABELS: Record<string, string> = {
  'By Sea': '海运（By Sea）',
  'By Air': '空运（By Air）',
  'By Rail': '铁路（By Rail）',
  'By Express': '快递（By Express）',
};
export const PI_YES_NO_MODES = ['Allowed', 'Not Allowed'] as const;
export const PI_YES_NO_LABELS: Record<string, string> = { Allowed: '允许', 'Not Allowed': '不允许' };
export const PI_INSPECTION_STANDARDS = [
  'AQL 2.5 / 4.0 (Major / Minor), final inspection before shipment',
  'AQL 1.5 / 2.5 (Major / Minor), final inspection before shipment',
  '100% full inspection by seller, buyer or third-party spot check allowed',
] as const;

/** 产品明细行（PI / 大货单共用唯一明细源）。 */
export interface PiLineItem {
  productName: string;
  modelSpec: string;
  hsCode: string;
  color: string;
  qtyPerPack: string;
  shippingMark: string;
  quantity: number | null;
  unit: string;
  unitPrice: number | null;
  amount: number | null;
  cartons: number | null;
  grossWeight: number | null;
  netWeight: number | null;
  volumeCbm: number | null;
}

export interface PiProFields extends PiFields {
  contractNo: string;
  quoteRef: string;
  paymentDueDate: string;
  sellerAddress: string;
  sellerContact: string;
  sellerTel: string;
  sellerEmail: string;
  buyerContact: string;
  buyerTel: string;
  buyerEmail: string;
  incotermPlace: string;
  transportMode: string;
  partialShipment: string;
  transshipment: string;
  insurance: string;
  freightAmount: number | null;
  insuranceAmount: number | null;
  amountInWords: string;
  shippingMark: string;
  bankBeneficiary: string;
  bankName: string;
  bankAccount: string;
  bankSwift: string;
  bankAddress: string;
  items: PiLineItem[];
  bulkNo: string;
  bulkDate: string;
  buyerPoNo: string;
  factoryName: string;
  productionDays: number | null;
  deliveryDate: string;
  sampleConfirmDate: string;
  labelReq: string;
  inspectionStandard: string;
  qualityClause: string;
  inspectionClause: string;
  forceMajeureClause: string;
  disputeClause: string;
}

export const DEFAULT_LABEL_REQ =
  'Carton shipping marks, barcode labels, care labels and instruction manuals strictly per buyer\'s confirmed artwork before mass production.';

export const DEFAULT_QUALITY_CLAUSE =
  'Quality and workmanship shall strictly conform to the approved pre-production sample and specifications stated in this confirmation. Goods must be brand-new and free from defects.';

export const DEFAULT_INSPECTION_CLAUSE =
  'Final inspection to be conducted by buyer or buyer\'s appointed third-party agency at seller\'s factory before shipment. Any claim for shortage or quality discrepancy must be lodged within 15 days after arrival at destination port, supported by an independent survey report.';

export const DEFAULT_FORCE_MAJEURE_CLAUSE =
  'Neither party shall be held liable for failure or delay in performance due to causes beyond its reasonable control (natural disasters, war, fire, epidemic, port congestion or government restrictions). The affected party shall notify the other party in writing promptly.';

export const DEFAULT_DISPUTE_CLAUSE =
  'All disputes arising from or in connection with this contract shall be settled through friendly negotiation; failing which, the dispute shall be submitted to CIETAC for arbitration in accordance with its arbitration rules. The arbitral award shall be final and binding upon both parties.';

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
  const factor = 10 ** 3;
  return Math.round(n * factor) / factor;
}

export function normalizePiLineItem(raw: Record<string, unknown>): PiLineItem {
  const quantity = num(raw.quantity);
  const unitPrice = num(raw.unitPrice);
  const amount = quantity != null && quantity > 0 && unitPrice != null && unitPrice >= 0 ? round2(quantity * unitPrice) : null;
  const rawUnit = text(raw.unit);
  return {
    productName: text(raw.productName),
    modelSpec: text(raw.modelSpec),
    hsCode: text(raw.hsCode),
    color: text(raw.color),
    qtyPerPack: text(raw.qtyPerPack),
    shippingMark: text(raw.shippingMark) || 'N/M',
    quantity,
    unit: rawUnit || 'pcs',
    unitPrice,
    amount,
    cartons: num(raw.cartons),
    grossWeight: num(raw.grossWeight),
    netWeight: num(raw.netWeight),
    volumeCbm: num(raw.volumeCbm),
  };
}

export interface PiProTotals {
  goodsAmount: number;
  freightAmount: number;
  insuranceAmount: number;
  totalAmount: number;
  totalQuantity: number;
  totalCartons: number;
  totalGrossWeight: number;
  totalNetWeight: number;
  totalVolumeCbm: number;
}

export function computePiProTotals(items: PiLineItem[], freightAmount: number | null, insuranceAmount: number | null): PiProTotals {
  let goods = 0;
  let qty = 0;
  let cartons = 0;
  let gw = 0;
  let nw = 0;
  let cbm = 0;
  for (const it of items) {
    goods += it.amount ?? 0;
    qty += it.quantity ?? 0;
    cartons += it.cartons ?? 0;
    gw += it.grossWeight ?? 0;
    nw += it.netWeight ?? 0;
    cbm += it.volumeCbm ?? 0;
  }
  const fr = freightAmount != null && freightAmount > 0 ? round2(freightAmount) : 0;
  const ins = insuranceAmount != null && insuranceAmount > 0 ? round2(insuranceAmount) : 0;
  return {
    goodsAmount: round2(goods),
    freightAmount: fr,
    insuranceAmount: ins,
    totalAmount: round2(goods + fr + ins),
    totalQuantity: round3(qty),
    totalCartons: cartons,
    totalGrossWeight: round2(gw),
    totalNetWeight: round2(nw),
    totalVolumeCbm: round3(cbm),
  };
}

/** 表单/接口入参 → 干净专业 PI 字段（含明细行规整、明细首行镜像旧平铺字段、总额强制勾稽）。 */
export function normalizePiProFields(raw: Record<string, unknown>, base?: Partial<PiProFields> | null): PiProFields {
  const b = base as Record<string, unknown> | undefined;
  const pick = (k: string): unknown => (raw[k] !== undefined ? raw[k] : b ? b[k] : undefined);
  const baseFlat = normalizePiFields(raw, (base ?? null) as Partial<PiFields> | null);

  let items: PiLineItem[];
  if (Array.isArray(raw.items)) {
    items = raw.items
      .filter((x): x is Record<string, unknown> => x != null && typeof x === 'object' && !Array.isArray(x))
      .map(normalizePiLineItem);
  } else if (base?.items && raw.productName === undefined && raw.quantity === undefined && raw.unitPrice === undefined) {
    items = base.items.map((it) => normalizePiLineItem(it as unknown as Record<string, unknown>));
  } else {
    const seed = normalizePiLineItem({
      productName: baseFlat.productName,
      modelSpec: baseFlat.modelSpec,
      quantity: baseFlat.quantity,
      unit: baseFlat.unit,
      unitPrice: baseFlat.unitPrice,
      shippingMark: text(pick('shippingMark')) || 'N/M',
    });
    items = seed.productName || seed.quantity != null || seed.unitPrice != null ? [seed] : [];
  }

  const frNum = num(pick('freightAmount'));
  const insNum = num(pick('insuranceAmount'));
  const totals = computePiProTotals(items, frNum, insNum);
  const vd = num(pick('validityDays'));

  const out: PiProFields = {
    ...baseFlat,
    // 明细首行镜像兼容旧列表/旧字段（quantity 镜像总数量，totalAmount 强制勾稽）
    productName: items[0]?.productName ?? baseFlat.productName,
    modelSpec: items[0]?.modelSpec ?? baseFlat.modelSpec,
    quantity: items.length > 0 ? totals.totalQuantity : baseFlat.quantity,
    unit: items[0]?.unit ?? baseFlat.unit,
    unitPrice: items[0]?.unitPrice ?? baseFlat.unitPrice,
    totalAmount: totals.totalAmount,
    freightAmount: frNum ?? 0,
    insuranceAmount: insNum ?? 0,
    validityDays: vd == null ? 30 : Math.trunc(vd),
    contractNo: text(pick('contractNo')),
    quoteRef: text(pick('quoteRef')),
    paymentDueDate: text(pick('paymentDueDate')),
    sellerAddress: text(pick('sellerAddress')),
    sellerContact: text(pick('sellerContact')),
    sellerTel: text(pick('sellerTel')),
    sellerEmail: text(pick('sellerEmail')),
    buyerContact: text(pick('buyerContact')),
    buyerTel: text(pick('buyerTel')),
    buyerEmail: text(pick('buyerEmail')),
    incotermPlace: text(pick('incotermPlace')) || baseFlat.portDestination,
    transportMode: text(pick('transportMode')) || 'By Sea',
    partialShipment: text(pick('partialShipment')) || 'Allowed',
    transshipment: text(pick('transshipment')) || 'Allowed',
    insurance: text(pick('insurance')),
    amountInWords: text(pick('amountInWords')),
    shippingMark: text(pick('shippingMark')) || 'N/M',
    bankBeneficiary: text(pick('bankBeneficiary')),
    bankName: text(pick('bankName')),
    bankAccount: text(pick('bankAccount')),
    bankSwift: text(pick('bankSwift')),
    bankAddress: text(pick('bankAddress')),
    items,
    bulkNo: text(pick('bulkNo')),
    bulkDate: text(pick('bulkDate')),
    buyerPoNo: text(pick('buyerPoNo')),
    factoryName: text(pick('factoryName')),
    productionDays: num(pick('productionDays')),
    deliveryDate: text(pick('deliveryDate')),
    sampleConfirmDate: text(pick('sampleConfirmDate')),
    labelReq: text(pick('labelReq')) || DEFAULT_LABEL_REQ,
    inspectionStandard: text(pick('inspectionStandard')) || PI_INSPECTION_STANDARDS[0],
    qualityClause: text(pick('qualityClause')) || DEFAULT_QUALITY_CLAUSE,
    inspectionClause: text(pick('inspectionClause')) || DEFAULT_INSPECTION_CLAUSE,
    forceMajeureClause: text(pick('forceMajeureClause')) || DEFAULT_FORCE_MAJEURE_CLAUSE,
    disputeClause: text(pick('disputeClause')) || DEFAULT_DISPUTE_CLAUSE,
  };
  if (!out.bankBeneficiary) out.bankBeneficiary = out.sellerName;
  out.amountInWords = amountInWords(out.totalAmount, out.currency);
  return out;
}

export interface PiProDraftInput {
  inquiryId: number;
  today: string;
  inquiryElements?: Record<string, unknown> | null;
  quoteElements?: Record<string, unknown> | null;
  quoteCurrency?: string | null;
  quoteAmountUsd?: number | null;
  quoteValidityDays?: number | null;
  quoteRef?: string | null;
  companyName?: string | null;
  customerAddress?: string | null;
  customerCountry?: string | null;
  customerPaymentTerms?: string | null;
}

/** Agent 专业初稿：复用 buildPiDraft 报价口径（绝不拿客户目标价当单价），并补全专业条款、明细与大货默认参数。 */
export function buildPiProDraft(input: PiProDraftInput): { fields: PiProFields; missingLabels: string[]; notes: string[] } {
  const base = buildPiDraft(input);
  const qe = input.quoteElements ?? {};
  const ie = input.inquiryElements ?? {};
  const f = base.fields;
  const compact = input.today.replace(/-/g, '').slice(0, 8);
  const suffix = String(input.inquiryId).padStart(4, '0');
  const incoterm = f.incoterm.toUpperCase();
  const isSellerInsurance = incoterm === 'CIF' || incoterm === 'CIP';
  const leadDays = num(qe.lead_time_days) ?? (text(qe.lead_time).match(/\d+/) ? Number(text(qe.lead_time).match(/\d+/)![0]) : null);

  const rawItem: Record<string, unknown> = {
    productName: f.productName,
    modelSpec: f.modelSpec,
    hsCode: text(qe.hs_code),
    color: '',
    qtyPerPack: text(qe.packing),
    shippingMark: 'N/M',
    quantity: f.quantity,
    unit: f.unit,
    unitPrice: f.unitPrice,
    cartons: null,
    grossWeight: null,
    netWeight: null,
    volumeCbm: null,
  };
  const multi = Array.isArray(qe.items)
    ? (qe.items as Record<string, unknown>[]).map((it) =>
        normalizePiLineItem({
          productName: it.productName ?? it.product_name ?? it.name,
          modelSpec: it.modelSpec ?? it.model ?? it.spec,
          hsCode: it.hsCode ?? it.hs_code,
          color: it.color,
          qtyPerPack: it.qtyPerPack ?? it.packing,
          shippingMark: it.shippingMark ?? it.mark,
          quantity: it.quantity ?? it.qty,
          unit: it.unit,
          unitPrice: it.unitPrice ?? it.unit_price,
          cartons: it.cartons ?? it.ctns,
          grossWeight: it.grossWeight ?? it.gw,
          netWeight: it.netWeight ?? it.nw,
          volumeCbm: it.volumeCbm ?? it.cbm,
        }),
      )
    : [];

  const fields = normalizePiProFields(
    {
      ...f,
      items: multi.length > 0 ? multi : [rawItem],
      contractNo: `CT-${compact}-${suffix}`,
      quoteRef: text(input.quoteRef),
      paymentDueDate: addDaysIso(input.today, 15),
      incotermPlace: f.portDestination,
      transportMode: 'By Sea',
      partialShipment: 'Allowed',
      transshipment: 'Allowed',
      insurance: isSellerInsurance
        ? 'To be covered by seller for 110% of invoice value against ICC(A) All Risks'
        : 'To be covered by buyer',
      freightAmount: 0,
      insuranceAmount: 0,
      shippingMark: 'N/M',
      bulkNo: `SC-${compact}-${suffix}`,
      bulkDate: input.today,
      buyerPoNo: text(ie.po_no) || text(ie.po_number),
      productionDays: leadDays != null && leadDays > 0 ? leadDays : null,
      deliveryDate: leadDays != null && leadDays > 0 ? addDaysIso(input.today, leadDays) : '',
      sampleConfirmDate: '',
      labelReq: DEFAULT_LABEL_REQ,
      inspectionStandard: PI_INSPECTION_STANDARDS[0],
      qualityClause: DEFAULT_QUALITY_CLAUSE,
      inspectionClause: DEFAULT_INSPECTION_CLAUSE,
      forceMajeureClause: DEFAULT_FORCE_MAJEURE_CLAUSE,
      disputeClause: DEFAULT_DISPUTE_CLAUSE,
    },
    f as Partial<PiProFields>,
  );
  fields.paymentTerm = fields.paymentTerm || 'T/T 30% deposit upon order confirmation, 70% balance against B/L copy';
  return { fields, missingLabels: checkPiProSubmit(fields).missing, notes: base.notes };
}

function isIsoDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}

export function addDaysIso(dateIso: string, days: number): string {
  if (!isIsoDate(dateIso)) return '';
  const d = new Date(`${dateIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Math.trunc(days));
  return d.toISOString().slice(0, 10);
}

/** 提交会签 / 导出 PI 标准文档硬门禁：必填齐 + 明细行正数 + 日期/非负校验 + 总额勾稽。 */
export function checkPiProSubmit(f: PiProFields): { ok: boolean; missing: string[]; totalAmount: number } {
  const missing: string[] = [];
  if (!f.piNo) missing.push('PI 编号');
  if (!f.piDate || !isIsoDate(f.piDate)) missing.push('开票日期（YYYY-MM-DD）');
  if (!f.sellerName) missing.push('卖方名称');
  if (!f.buyerName) missing.push('买方公司名称');
  if (!f.currency) missing.push('币种');
  if (!f.incoterm) missing.push('贸易术语');
  if (!f.paymentTerm) missing.push('付款条件');
  if (f.validityDays != null && f.validityDays < 0) missing.push('有效期（天，不得为负）');
  if (f.freightAmount != null && f.freightAmount < 0) missing.push('运费金额（不得为负）');
  if (f.insuranceAmount != null && f.insuranceAmount < 0) missing.push('保险费金额（不得为负）');
  if (f.paymentDueDate && !isIsoDate(f.paymentDueDate)) missing.push('付款到期日格式（YYYY-MM-DD）');

  if (f.items.length === 0) missing.push('产品明细（至少一行）');
  f.items.forEach((it, i) => {
    const tag = `第${i + 1}行明细`;
    if (!it.productName) missing.push(`${tag}品名`);
    if (!(it.quantity != null && it.quantity > 0)) missing.push(`${tag}数量（须大于 0）`);
    if (!(it.unitPrice != null && it.unitPrice > 0)) missing.push(`${tag}单价（须大于 0）`);
    if (it.cartons != null && it.cartons < 0) missing.push(`${tag}箱数（不得为负）`);
  });
  const totals = computePiProTotals(f.items, f.freightAmount, f.insuranceAmount);
  if (!(totals.totalAmount > 0)) missing.push('总金额（须大于 0）');
  return { ok: missing.length === 0, missing: [...new Set(missing)], totalAmount: totals.totalAmount };
}

/** 大货单导出/完整性门禁：在 PI 共用要素之上要求大货单号与交期/生产周期。 */
export function checkBulkProExport(f: PiProFields): { ok: boolean; missing: string[] } {
  const base = checkPiProSubmit(f).missing;
  const extra: string[] = [];
  if (!f.bulkNo) extra.push('大货单编号');
  if (f.bulkDate && !isIsoDate(f.bulkDate)) extra.push('大货单日期格式（YYYY-MM-DD）');
  if (!f.deliveryDate && !(f.productionDays != null && f.productionDays > 0)) extra.push('大货交货日期或生产周期（至少填一项）');
  if (f.deliveryDate && !isIsoDate(f.deliveryDate)) extra.push('大货交货日期格式（YYYY-MM-DD）');
  if (f.productionDays != null && f.productionDays < 0) extra.push('生产周期（不得为负）');
  if (f.sampleConfirmDate && !isIsoDate(f.sampleConfirmDate)) extra.push('产前样确认日期格式（YYYY-MM-DD）');
  return { ok: base.length === 0 && extra.length === 0, missing: [...base, ...extra] };
}

// —— 英文大写金额（SAY ... ONLY）——
const ONES = ['', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN', 'ELEVEN', 'TWELVE', 'THIRTEEN', 'FOURTEEN', 'FIFTEEN', 'SIXTEEN', 'SEVENTEEN', 'EIGHTEEN', 'NINETEEN'];
const TENS = ['', '', 'TWENTY', 'THIRTY', 'FORTY', 'FIFTY', 'SIXTY', 'SEVENTY', 'EIGHTY', 'NINETY'];
const SCALES = ['', 'THOUSAND', 'MILLION', 'BILLION'];

function threeDigits(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h > 0) parts.push(`${ONES[h]} HUNDRED`);
  if (rest > 0) {
    if (rest < 20) parts.push(ONES[rest] ?? '');
    else {
      const t = Math.floor(rest / 10);
      const o = rest % 10;
      parts.push(o > 0 ? `${TENS[t]}-${ONES[o]}` : (TENS[t] ?? ''));
    }
  }
  return parts.join(' ');
}

function underBillion(n: number): string {
  if (n === 0) return 'ZERO';
  const parts: string[] = [];
  for (let s = SCALES.length - 1; s >= 0; s--) {
    const div = 10 ** (3 * s);
    const chunk = Math.floor(n / div) % (10 ** 3);
    if (chunk > 0) parts.push(`${threeDigits(chunk)}${SCALES[s] ? ' ' + SCALES[s] : ''}`);
  }
  return parts.join(' ');
}

const CURRENCY_WORDS: Record<string, string> = { USD: 'US DOLLARS', EUR: 'EUROS', CNY: 'CHINESE YUAN', GBP: 'POUNDS STERLING' };

export function amountInWords(amount: number | null, currency: string): string {
  const safe = amount != null && Number.isFinite(amount) && amount >= 0 ? amount : 0;
  let intPart = Math.floor(safe);
  let cents = Math.round((safe - intPart) * 100);
  if (cents >= 100) {
    intPart += 1;
    cents = 0;
  }
  const cur = (currency || 'USD').toUpperCase();
  const unit = CURRENCY_WORDS[cur] ?? cur;
  const subUnit = cur === 'EUR' ? 'CENTS' : cur === 'GBP' ? 'PENCE' : cur === 'CNY' ? 'FEN' : 'CENTS';
  const body = cents > 0 ? `${underBillion(intPart)} AND ${subUnit} ${threeDigits(cents)}` : underBillion(intPart);
  return `SAY ${unit} ${body} ONLY`;
}

// —— 统一 12 栏文档视图模型（DocSheet）——
export type DocAlign = 'left' | 'center' | 'right';
export interface DocCell {
  text: string;
  span: number; // 1..12
  bold?: boolean;
  align?: DocAlign;
  bg?: string;
  color?: string;
  size?: number; // 磅 pt
  numeric?: boolean;
  value?: number | null;
  numFmt?: string; // Excel number format，如 '#,##0.00'
}
export interface DocRow {
  cells: DocCell[];
  minHeightPt?: number;
}
export type DocBlock =
  | { kind: 'table'; rows: DocRow[] }
  | { kind: 'para'; text: string; bold?: boolean; size?: number; align?: DocAlign; color?: string; spaceAfterPt?: number }
  | { kind: 'gap'; heightPt: number };

export interface DocSheet {
  kind: 'pi' | 'bulk' | 'quotation';
  title: string;
  subtitle: string;
  currency: string;
  blocks: DocBlock[];
}

const DARK = '1F2937';
const LIGHT = 'F3F4F6';
const GRID_COLS = 12;

function c(text: string, span: number, extra: Partial<Omit<DocCell, 'text' | 'span'>> = {}): DocCell {
  return { text, span, ...extra };
}
function lbl(text: string, span = 2): DocCell {
  return c(text, span, { bold: true, bg: LIGHT, size: 9 });
}
function head(text: string, span: number, align: DocAlign = 'left'): DocCell {
  return c(text, span, { bold: true, bg: DARK, color: 'FFFFFF', align, size: 9 });
}
function numCell(text: string, span: number, value: number | null, numFmt: string, bold = false): DocCell {
  return c(text, span, { align: 'right', numeric: true, value, numFmt, bold });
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
  if (k === 'pcs') return 'PCS';
  if (k === 'bag') return 'BAG';
  if (k === 'carton') return 'CTN';
  if (k === 'set') return 'SET';
  return u.toUpperCase();
}

function transLabel(v: string): string {
  return PI_TRANSPORT_LABELS[v] ? v : v || 'By Sea';
}

function sellerLines(f: PiProFields): string {
  return [
    f.sellerName,
    f.sellerAddress && `Address: ${f.sellerAddress}`,
    f.sellerContact && `Attn: ${f.sellerContact}`,
    [f.sellerTel && `Tel: ${f.sellerTel}`, f.sellerEmail && `Email: ${f.sellerEmail}`].filter(Boolean).join('  '),
  ]
    .filter(Boolean)
    .join('\n');
}

function buyerLines(f: PiProFields): string {
  return [
    f.buyerName,
    f.buyerAddress && `Address: ${f.buyerAddress}`,
    f.buyerContact && `Attn: ${f.buyerContact}`,
    [f.buyerTel && `Tel: ${f.buyerTel}`, f.buyerEmail && `Email: ${f.buyerEmail}`].filter(Boolean).join('  '),
  ]
    .filter(Boolean)
    .join('\n');
}

function bannerBlocks(f: PiProFields, title: string, subtitle: string): DocBlock[] {
  return [
    { kind: 'para', text: f.sellerName || 'EXPORTER / SELLER', bold: true, size: 16, align: 'center', spaceAfterPt: 4 },
    {
      kind: 'para',
      text: [f.sellerAddress, f.sellerTel && `Tel: ${f.sellerTel}`, f.sellerEmail && `E-mail: ${f.sellerEmail}`].filter(Boolean).join('   ') || ' ',
      size: 8.5,
      align: 'center',
      color: '4B5563',
      spaceAfterPt: 4,
    },
    { kind: 'para', text: title, bold: true, size: 18, align: 'center', spaceAfterPt: 2 },
    { kind: 'para', text: subtitle, bold: true, size: 9, align: 'center', color: '4B5563', spaceAfterPt: 6 },
  ];
}

function partiesBlock(f: PiProFields): DocBlock {
  return {
    kind: 'table',
    rows: [
      { cells: [head('SELLER / EXPORTER（卖方）', 6), head('BUYER / IMPORTER（买方）', 6)] },
      {
        minHeightPt: 68,
        cells: [
          c(sellerLines(f) || f.sellerName || '—', 6, { size: 9 }),
          c(buyerLines(f) || f.buyerName || '—', 6, { size: 9 }),
        ],
      },
    ],
  };
}

function itemsTableBlock(f: PiProFields, totals: PiProTotals): DocBlock {
  const cur = f.currency || 'USD';
  const rows: DocRow[] = [
    {
      cells: [
        head('No.', 1, 'center'),
        head('Description of Goods', 3, 'left'),
        head('Packing', 1, 'center'),
        head('QTY', 1, 'right'),
        head('Unit', 1, 'center'),
        head(`Unit Price (${cur})`, 2, 'right'),
        head(`Amount (${cur})`, 2, 'right'),
        head('Ctns', 1, 'center'),
      ],
    },
  ];
  f.items.forEach((it, idx) => {
    const desc = [
      it.productName || '—',
      it.modelSpec && `Model/Spec: ${it.modelSpec}`,
      [it.color && `Color: ${it.color}`, it.hsCode && `HS: ${it.hsCode}`].filter(Boolean).join('  |  '),
    ]
      .filter(Boolean)
      .join('\n');
    rows.push({
      minHeightPt: 26,
      cells: [
        c(String(idx + 1), 1, { align: 'center', size: 9 }),
        c(desc, 3, { size: 9 }),
        c(it.qtyPerPack || f.packing || '—', 1, { align: 'center', size: 8.5 }),
        numCell(fmtNum(it.quantity, 0), 1, it.quantity, '#,##0.###', false),
        c(unitLabel(it.unit), 1, { align: 'center', size: 9 }),
        numCell(fmtNum(it.unitPrice, 4), 2, it.unitPrice, '#,##0.0000'),
        numCell(fmtNum(it.amount, 2), 2, it.amount, '#,##0.00'),
        c(it.cartons != null ? String(it.cartons) : '—', 1, { align: 'center', size: 9 }),
      ],
    });
  });
  rows.push({
    cells: [
      c('TOTAL GOODS / 货物合计', 5, { bold: true, bg: LIGHT, align: 'right', size: 9 }),
      c(fmtQty(totals.totalQuantity), 1, { bold: true, bg: LIGHT, align: 'center', size: 9 }),
      c(f.items.length === 1 ? unitLabel(f.items[0]?.unit ?? '') : '', 1, { bg: LIGHT, align: 'center', size: 9 }),
      c('—', 2, { bg: LIGHT, align: 'center', size: 9 }),
      c(`${cur} ${fmtNum(totals.goodsAmount)}`, 2, { bold: true, bg: LIGHT, align: 'right', size: 9 }),
      c(String(totals.totalCartons), 1, { bold: true, bg: LIGHT, align: 'center', size: 9 }),
    ],
  });
  if (totals.freightAmount > 0 || totals.insuranceAmount > 0) {
    rows.push({
      cells: [
        c('Freight / Insurance（运费 / 保险费）', 10, { align: 'right', size: 9 }),
        c(`${fmtNum(totals.freightAmount)} / ${fmtNum(totals.insuranceAmount)}`, 2, { align: 'right', size: 9 }),
      ],
    });
  }
  rows.push({
    cells: [
      c(`TOTAL AMOUNT（总金额 ${cur}）`, 10, { bold: true, bg: LIGHT, align: 'right', size: 10 }),
      c(`${cur} ${fmtNum(totals.totalAmount)}`, 2, { bold: true, bg: LIGHT, align: 'right', size: 10 }),
    ],
  });
  rows.push({ minHeightPt: 22, cells: [c(f.amountInWords || amountInWords(totals.totalAmount, cur), 12, { bold: true, size: 9 })] });
  return { kind: 'table', rows };
}

function bankBlock(f: PiProFields): DocBlock | null {
  if (!f.bankBeneficiary && !f.bankName && !f.bankAccount && !f.bankSwift) return null;
  return {
    kind: 'table',
    rows: [
      { cells: [head('BENEFICIARY BANK DETAILS（收款银行资料）', 12)] },
      { cells: [lbl('Beneficiary'), c(f.bankBeneficiary || f.sellerName, 4, { size: 9 }), lbl('Bank Name'), c(f.bankName || '—', 4, { size: 9 })] },
      { cells: [lbl('Account No.'), c(f.bankAccount || '—', 4, { size: 9 }), lbl('SWIFT'), c(f.bankSwift || '—', 4, { size: 9 })] },
      { cells: [lbl('Bank Address'), c(f.bankAddress || '—', 10, { size: 9 })] },
    ],
  };
}

function signaturesBlock(f: PiProFields, leftTitle: string, rightTitle: string): DocBlock[] {
  return [
    { kind: 'gap', heightPt: 8 },
    {
      kind: 'table',
      rows: [
        { cells: [head(leftTitle, 6, 'center'), head(rightTitle, 6, 'center')] },
        {
          minHeightPt: 88,
          cells: [
            c(`${f.sellerName || ''}\n\nAuthorized Signature & Stamp: __________________\n\nDate: ____________________`, 6, { size: 9 }),
            c(`${f.buyerName || ''}\n\nAuthorized Signature: ___________________________\n\nDate: ____________________`, 6, { size: 9 }),
          ],
        },
      ],
    },
  ];
}

/** 构建专业 PI（形式发票）标准单据视图模型。 */
export function buildPiProSheet(input: PiProFields): DocSheet {
  const f = normalizePiProFields(input as unknown as Record<string, unknown>);
  const totals = computePiProTotals(f.items, f.freightAmount, f.insuranceAmount);
  const validUntil = f.piDate && f.validityDays != null ? addDaysIso(f.piDate, f.validityDays) : '';
  const blocks: DocBlock[] = [
    ...bannerBlocks(f, 'PROFORMA INVOICE', '形式发票'),
    {
      kind: 'table',
      rows: [
        { cells: [lbl('PI No.'), c(f.piNo, 4, { bold: true, size: 9 }), lbl('Issue Date'), c(f.piDate, 4, { size: 9 })] },
        { cells: [lbl('Contract No.'), c(f.contractNo || '—', 4, { size: 9 }), lbl('Payment Due'), c(f.paymentDueDate || '—', 4, { size: 9 })] },
        { cells: [lbl('Quote Ref.'), c(f.quoteRef || '—', 4, { size: 9 }), lbl('Currency / Valid'), c(`${f.currency}${validUntil ? ` / Until ${validUntil}` : ` / ${f.validityDays ?? ''} days`}`, 4, { size: 9 })] },
      ],
    },
    { kind: 'gap', heightPt: 4 },
    partiesBlock(f),
    { kind: 'gap', heightPt: 4 },
    {
      kind: 'table',
      rows: [
        { cells: [lbl('Price Terms'), c(`${f.incoterm} ${f.incotermPlace}`.trim() || '—', 4, { size: 9 }), lbl('Transport'), c(transLabel(f.transportMode), 4, { size: 9 })] },
        { cells: [lbl('Loading Port'), c(f.portLoading || '—', 4, { size: 9 }), lbl('Dest. Port'), c(f.portDestination || '—', 4, { size: 9 })] },
        { cells: [lbl('Time of Shipment'), c(f.leadTime || '—', 4, { size: 9 }), lbl('Partial / Trans.'), c(`${f.partialShipment || 'Allowed'} / ${f.transshipment || 'Allowed'}`, 4, { size: 8.5 })] },
        { cells: [lbl('Packing'), c(f.packing || '—', 4, { size: 9 }), lbl('Insurance'), c(f.insurance || 'To be covered by buyer', 4, { size: 8.5 })] },
        { cells: [lbl('Payment Terms'), c(f.paymentTerm || '—', 10, { size: 9 })] },
        { cells: [lbl('Shipping Marks'), c(f.shippingMark || 'N/M', 10, { size: 9 })] },
      ],
    },
    { kind: 'gap', heightPt: 4 },
    itemsTableBlock(f, totals),
  ];
  const bank = bankBlock(f);
  if (bank) blocks.push({ kind: 'gap', heightPt: 4 }, bank);
  if (f.remark) blocks.push({ kind: 'para', text: `Remarks（客户可见备注）: ${f.remark}`, size: 9, spaceAfterPt: 4 });
  blocks.push(...signaturesBlock(f, 'FOR THE SELLER / 卖方签章', 'FOR THE BUYER / 买方确认签章'));
  return { kind: 'pi', title: 'PROFORMA INVOICE', subtitle: '形式发票', currency: f.currency, blocks };
}

/** 构建大货单（销售确认书 Sales Confirmation / 大货购销确认单）标准单据视图模型。 */
export function buildBulkProSheet(input: PiProFields): DocSheet {
  const f = normalizePiProFields(input as unknown as Record<string, unknown>);
  const totals = computePiProTotals(f.items, f.freightAmount, f.insuranceAmount);
  const blocks: DocBlock[] = [
    ...bannerBlocks(f, 'SALES CONFIRMATION', '大货购销确认单（大货订单）'),
    {
      kind: 'table',
      rows: [
        { cells: [lbl('SC / Bulk No.'), c(f.bulkNo, 4, { bold: true, size: 9 }), lbl('Issue Date'), c(f.bulkDate || f.piDate, 4, { size: 9 })] },
        { cells: [lbl('PI No.'), c(f.piNo || '—', 4, { size: 9 }), lbl('Buyer PO No.'), c(f.buyerPoNo || '—', 4, { size: 9 })] },
        { cells: [lbl('Contract No.'), c(f.contractNo || '—', 4, { size: 9 }), lbl('Total Amount'), c(`${f.currency} ${fmtNum(totals.totalAmount)}`, 4, { bold: true, size: 9 })] },
      ],
    },
    { kind: 'gap', heightPt: 4 },
    partiesBlock(f),
    { kind: 'gap', heightPt: 4 },
    {
      kind: 'table',
      rows: [
        { cells: [head('PRODUCTION & PACKING SCHEDULE（大货生产与包装要素）', 12)] },
        { cells: [lbl('Manufacturer'), c(f.factoryName || 'To be confirmed', 4, { size: 9 }), lbl('Lead Time'), c(f.leadTime || '—', 4, { size: 9 })] },
        { cells: [lbl('Production Days'), c(f.productionDays != null ? `${f.productionDays} days` : '—', 4, { size: 9 }), lbl('Delivery Date'), c(f.deliveryDate || '—', 4, { bold: true, size: 9 })] },
        { cells: [lbl('PPS Confirm'), c(f.sampleConfirmDate || 'Before mass production', 4, { size: 9 }), lbl('Inspection Std.'), c(f.inspectionStandard, 4, { size: 8.5 })] },
        { cells: [lbl('Trade Terms'), c(`${f.incoterm} ${f.incotermPlace}`.trim(), 4, { size: 9 }), lbl('Transport'), c(transLabel(f.transportMode), 4, { size: 9 })] },
        { cells: [lbl('Loading Port'), c(f.portLoading || '—', 4, { size: 9 }), lbl('Dest. Port'), c(f.portDestination || '—', 4, { size: 9 })] },
        { cells: [lbl('Packing'), c(f.packing || '—', 10, { size: 9 })] },
        { cells: [lbl('Label / Artwork'), c(f.labelReq, 10, { size: 8.5 })] },
        { cells: [lbl('Shipping Marks'), c(f.shippingMark || 'N/M', 10, { size: 9 })] },
        { cells: [lbl('Payment Terms'), c(f.paymentTerm || '—', 10, { size: 9 })] },
      ],
    },
    { kind: 'gap', heightPt: 4 },
    itemsTableBlock(f, totals),
    {
      kind: 'table',
      rows: [
        {
          cells: [
            c(
              `TOTAL PACKING SUMMARY: ${totals.totalCartons} CARTONS   |   G.W. ${fmtNum(totals.totalGrossWeight)} KGS   |   N.W. ${fmtNum(totals.totalNetWeight)} KGS   |   MEAS. ${fmtNum(totals.totalVolumeCbm)} CBM`,
              12,
              { bold: true, bg: LIGHT, size: 9 },
            ),
          ],
        },
      ],
    },
    { kind: 'gap', heightPt: 6 },
    { kind: 'para', text: 'TERMS AND CONDITIONS（大货购销合同通用条款）', bold: true, size: 10, spaceAfterPt: 4 },
    { kind: 'para', text: `1. QUALITY: ${f.qualityClause}`, size: 8.5, spaceAfterPt: 3 },
    { kind: 'para', text: `2. PACKING & LABELING: Packing strictly as agreed. ${f.labelReq}`, size: 8.5, spaceAfterPt: 3 },
    {
      kind: 'para',
      text: `3. SHIPMENT: Shipment from ${f.portLoading || 'seller\'s port'} to ${f.portDestination || 'destination port'} by ${f.transportMode.replace(/^By\s+/i, '')}. Partial shipment ${f.partialShipment.toLowerCase()}, transshipment ${f.transshipment.toLowerCase()}. Time of shipment: ${f.leadTime || (f.deliveryDate ? `on or before ${f.deliveryDate}` : 'as agreed')}.`,
      size: 8.5,
      spaceAfterPt: 3,
    },
    { kind: 'para', text: `4. INSURANCE: ${f.insurance || 'To be covered by buyer'}.`, size: 8.5, spaceAfterPt: 3 },
    { kind: 'para', text: `5. INSPECTION & CLAIMS: Inspection standard: ${f.inspectionStandard}. ${f.inspectionClause}`, size: 8.5, spaceAfterPt: 3 },
    { kind: 'para', text: `6. FORCE MAJEURE: ${f.forceMajeureClause}`, size: 8.5, spaceAfterPt: 3 },
    { kind: 'para', text: `7. ARBITRATION: ${f.disputeClause}`, size: 8.5, spaceAfterPt: 3 },
  ];
  if (f.remark) blocks.push({ kind: 'para', text: `8. REMARKS: ${f.remark}`, size: 8.5, spaceAfterPt: 3 });
  blocks.push(...signaturesBlock(f, 'THE SELLER（卖方签字盖章）', 'THE BUYER（买方签字盖章）'));
  return { kind: 'bulk', title: 'SALES CONFIRMATION', subtitle: '大货购销确认单', currency: f.currency, blocks };
}

export { GRID_COLS };

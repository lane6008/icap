// PI（Proforma Invoice，形式发票）制作与会签纯逻辑（M3-07「PI修改」/ M3-01「赢单」跳转 / M6-09「PI会签」执行点配套）。
// 纪律：
//  - 纯函数不查库、不读系统时钟（today 由调用方传入），可 100% 单测；
//  - Agent 初稿沿用报价 draftPreview 惯例：优先取最新报价要素，其次询盘提取要素拼装可编辑初稿，
//    绝不把客户目标价（target_price_usd）当作 PI 单价（口径不同，见 quotation/preview.ts）；
//  - 本模块只生成 PI 单据初稿与流转参数，绝不直接写 won_pi_record（后者是赢单门禁「合同/PI 已归档」的签署件事实源）。

/** PI 状态值域（与 pi_record.status CHECK 一致）。 */
export const PI_STATUSES = ['draft', 'pending_countersign', 'approved', 'rejected'] as const;
export type PiStatus = (typeof PI_STATUSES)[number];

export const PI_STATUS_LABELS: Record<PiStatus, string> = {
  draft: '草稿',
  pending_countersign: '待会签',
  approved: '会签通过',
  rejected: '已否决',
};

export const PI_UNITS = ['pcs', 'set', 'carton', 'kg', 'ton'] as const;
export const PI_UNIT_LABELS: Record<string, string> = { pcs: '件（pcs）', set: '套（set）', carton: '箱（carton）', kg: '千克（kg）', ton: '吨（ton）' };
export const PI_CURRENCIES = ['USD', 'EUR', 'CNY', 'GBP'] as const;

/** PI 单据业务字段（表单 camelCase 键与 API 入参一致）。 */
export interface PiFields {
  piNo: string;
  piDate: string;
  sellerName: string;
  buyerName: string;
  buyerAddress: string;
  productName: string;
  modelSpec: string;
  quantity: number | null;
  unit: string;
  unitPrice: number | null;
  currency: string;
  totalAmount: number | null;
  incoterm: string;
  portLoading: string;
  portDestination: string;
  paymentTerm: string;
  leadTime: string;
  validityDays: number | null;
  packing: string;
  remark: string;
}

export const PI_FIELD_LABELS: Record<keyof PiFields, string> = {
  piNo: 'PI 编号',
  piDate: '开票日期',
  sellerName: '卖方名称',
  buyerName: '买方公司名称',
  buyerAddress: '买方地址',
  productName: '品名',
  modelSpec: '型号规格',
  quantity: '数量',
  unit: '计量单位',
  unitPrice: '单价',
  currency: '币种',
  totalAmount: '总金额',
  incoterm: '贸易术语',
  portLoading: '装运港',
  portDestination: '目的港 / 交货地点',
  paymentTerm: '付款条件',
  leadTime: '交期',
  validityDays: '有效期（天）',
  packing: '包装方式',
  remark: '备注',
};

/** 提交会签时的必填要素（保存草稿不强制；缺项禁止提交会签）。 */
export const PI_SUBMIT_REQUIRED: (keyof PiFields)[] = [
  'piNo',
  'sellerName',
  'buyerName',
  'productName',
  'quantity',
  'unitPrice',
  'currency',
  'incoterm',
  'paymentTerm',
];

const PLACEHOLDER_TEXT = ['unclear', 'unknown', 'n/a', 'null', 'none'];

function text(v: unknown): string {
  if (v == null) return '';
  const s = String(v).trim();
  if (PLACEHOLDER_TEXT.includes(s.toLowerCase())) return '';
  return s;
}

function num(v: unknown): number | null {
  if (v == null || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function posNum(v: unknown): number | null {
  const n = num(v);
  return n != null && n > 0 ? n : null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 表单/接口入参 → 干净 PiFields 结构（字符串 trim、数字转数值或 null；base 用于部分字段回退）。 */
export function normalizePiFields(raw: Record<string, unknown>, base?: Partial<PiFields> | null): PiFields {
  const pick = (k: keyof PiFields): unknown => (raw[k] !== undefined ? raw[k] : base ? (base as Record<string, unknown>)[k] : undefined);
  const validDays = num(pick('validityDays'));
  const rawUnit = text(pick('unit'));
  const currency = text(pick('currency')).toUpperCase();
  return {
    piNo: text(pick('piNo')),
    piDate: text(pick('piDate')),
    sellerName: text(pick('sellerName')),
    buyerName: text(pick('buyerName')),
    buyerAddress: text(pick('buyerAddress')),
    productName: text(pick('productName')),
    modelSpec: text(pick('modelSpec')),
    quantity: num(pick('quantity')),
    unit: rawUnit || 'pcs',
    unitPrice: num(pick('unitPrice')),
    currency: currency || 'USD',
    totalAmount: num(pick('totalAmount')),
    incoterm: text(pick('incoterm')).toUpperCase(),
    portLoading: text(pick('portLoading')),
    portDestination: text(pick('portDestination')),
    paymentTerm: text(pick('paymentTerm')),
    leadTime: text(pick('leadTime')),
    validityDays: validDays == null ? 30 : Math.trunc(validDays),
    packing: text(pick('packing')),
    remark: text(pick('remark')),
  };
}

/**
 * Agent 初稿拼装：最新报价要素（quoteElements，已批或最近报价）优先，其次询盘提取要素。
 * 绝不把 inquiryElements.target_price_usd（客户目标价）预填为 PI 单价。
 */
export function buildPiDraft(input: {
  inquiryId: number;
  today: string; // YYYY-MM-DD（调用方传入）
  inquiryElements?: Record<string, unknown> | null;
  quoteElements?: Record<string, unknown> | null;
  quoteCurrency?: string | null;
  quoteAmountUsd?: number | null;
  quoteValidityDays?: number | null;
  companyName?: string | null;
  customerAddress?: string | null;
  customerCountry?: string | null;
  customerPaymentTerms?: string | null;
}): { fields: PiFields; missingLabels: string[]; notes: string[] } {
  const ie = input.inquiryElements ?? {};
  const qe = input.quoteElements ?? {};
  const notes: string[] = [];
  const hasQuote = Object.keys(qe).length > 0;
  if (hasQuote) notes.push('Agent 初稿已优先带出最近报价单的品名/数量/单价/贸易术语/付款条件等要素，请逐项核对。');
  else notes.push('该询盘尚无报价单要素，Agent 初稿按询盘提取要素带出；单价不取客户目标价，须归属人核定后填写。');

  const productName = text(qe.product_name) || text(ie.product);
  const modelSpec = [text(qe.model), text(qe.spec) || [text(ie.material), text(ie.category)].filter(Boolean).join(' ')].filter(Boolean).join(' / ');
  const quantity = posNum(qe.quantity) ?? posNum(ie.qty);
  const unitPrice = posNum(qe.unit_price);
  const targetPrice = posNum(ie.target_price_usd);
  if (unitPrice != null) notes.push(`PI 单价取报价单价 ${unitPrice}，非客户目标价${targetPrice != null ? `（客户目标价 ${targetPrice} 仅供参考）` : ''}。`);
  else if (targetPrice != null) notes.push(`询盘客户目标价 ${targetPrice} 仅供参考，不作为 PI 单价预填——请核定成本链后填写我方 PI 单价。`);

  const portDest = text(qe.incoterm_place);
  const destCountry = text(ie.destination) || text(input.customerCountry);
  if (!portDest && destCountry) notes.push(`询盘/客户目的国或地区为「${destCountry}」，目的港 / 交货地点须细化到口岸或城市后填写。`);

  const paymentTerm = text(qe.payment_term) || text(input.customerPaymentTerms);
  const currency = text(input.quoteCurrency) || text(qe.currency) || 'USD';
  const totalFromQuote = posNum(input.quoteAmountUsd);
  const totalAmount = quantity != null && unitPrice != null ? round2(quantity * unitPrice) : totalFromQuote;

  const todayCompact = input.today.replace(/-/g, '').slice(0, 8);
  const fields = normalizePiFields(
    {
      piNo: `PI-${todayCompact}-${String(input.inquiryId).padStart(4, '0')}`,
      piDate: input.today,
      sellerName: '',
      buyerName: text(input.companyName),
      buyerAddress: text(input.customerAddress),
      productName,
      modelSpec,
      quantity,
      unit: text(qe.unit) || 'pcs',
      unitPrice,
      currency,
      totalAmount,
      incoterm: text(qe.incoterm),
      portLoading: '',
      portDestination: portDest,
      paymentTerm,
      leadTime: text(qe.lead_time),
      validityDays: posNum(qe.validity_days) ?? posNum(input.quoteValidityDays) ?? 30,
      packing: text(qe.packing),
      remark: '',
    },
  );
  notes.push('卖方名称、装运港等未在询盘/报价中记录的要素须由归属人补充；草稿态不会计入赢单门禁「合同/PI 已归档」。');
  const ready = checkPiReadyForSubmit(fields);
  return { fields, missingLabels: ready.missing, notes };
}

/** 提交会签硬校验：必填要素 + 正数数量/单价 + 非负有效期 + 总金额有效（totalAmount 缺省按 qty*unitPrice 计）。 */
export function checkPiReadyForSubmit(fields: PiFields): { ok: boolean; missing: string[]; totalAmount: number | null } {
  const missing: string[] = [];
  for (const k of PI_SUBMIT_REQUIRED) {
    const v = fields[k];
    if (v == null || v === '' || ((k === 'quantity' || k === 'unitPrice') && !(Number(v) > 0))) missing.push(PI_FIELD_LABELS[k]);
  }
  if (fields.validityDays != null && fields.validityDays < 0) missing.push(`${PI_FIELD_LABELS.validityDays}（不得为负数）`);
  const computedTotal = fields.totalAmount != null && fields.totalAmount > 0
    ? round2(fields.totalAmount)
    : fields.quantity != null && fields.unitPrice != null && fields.quantity > 0 && fields.unitPrice > 0
      ? round2(fields.quantity * fields.unitPrice)
      : null;
  if (computedTotal == null) missing.push(PI_FIELD_LABELS.totalAmount);
  return { ok: missing.length === 0, missing: [...new Set(missing)], totalAmount: computedTotal };
}

// —— M6-09「PI会签」执行点（enforcer_key = pi.countersign）触发参数与判定 ——

/** PI 四方并行会签职能（0081 起，用户 2026-12-24 定）：每次触发会签按此顺序各生成一条待决节点。 */
export const PI_COUNTERSIGN_FUNCTIONS = ['finance', 'legal', 'product', 'gm'] as const;
export type PiCountersignFunction = (typeof PI_COUNTERSIGN_FUNCTIONS)[number];
export const PI_COUNTERSIGN_FUNCTION_LABELS: Record<PiCountersignFunction, string> = {
  finance: '财务',
  legal: '法务',
  product: '产品',
  gm: '总经理',
};

export interface PiCountersignWhen {
  /** 起签金额下限（USD）：0＝全部 PI 提交均触发会签；非 USD 币种单据在设了下限时仍保守触发会签（防跨币漏签）。 */
  minAmountUsd: number;
}

export const DEFAULT_PI_COUNTERSIGN_WHEN: PiCountersignWhen = { minAmountUsd: 0 };

export function normalizePiCountersignWhen(raw: unknown): { ok: true; value: PiCountersignWhen } | { ok: false; message: string } {
  if (raw == null) return { ok: true, value: { ...DEFAULT_PI_COUNTERSIGN_WHEN } };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: '触发条件需为对象（minAmountUsd）' };
  const o = raw as Record<string, unknown>;
  // 兼容存量旧参数 signerFunction（0073～0080 单职能口径）：接受但忽略，四方集合已固定在 PI_COUNTERSIGN_FUNCTIONS。
  const unknown = Object.keys(o).filter((k) => k !== 'signerFunction' && k !== 'minAmountUsd');
  if (unknown.length > 0) return { ok: false, message: `触发条件含未知参数：${unknown.join('、')}（可用：minAmountUsd）` };

  let minAmountUsd = DEFAULT_PI_COUNTERSIGN_WHEN.minAmountUsd;
  if (o.minAmountUsd != null && o.minAmountUsd !== '') {
    const n = Number(o.minAmountUsd);
    if (!Number.isFinite(n) || n < 0 || n > 1000000000) return { ok: false, message: '起签金额下限需在 0 ~ 1000000000 之间的数字（0＝全部触发）' };
    minAmountUsd = n;
  }
  return { ok: true, value: { minAmountUsd } };
}

/** 触发判定：启用且 then=require_countersign 由调用方先判（actionFor）；本函数只判 when 触发面。 */
export function piCountersignTrigger(when: PiCountersignWhen, currency: string, totalAmount: number | null): { required: boolean; reason: string } {
  if (when.minAmountUsd > 0) {
    if (currency.toUpperCase() === 'USD') {
      const amt = totalAmount ?? 0;
      if (amt < when.minAmountUsd) {
        return { required: false, reason: `PI 金额 ${amt} USD 低于 M6-09「PI会签」起签金额下限 ${when.minAmountUsd} USD，本次免会签直接生效` };
      }
      return { required: true, reason: `PI 金额 ${amt} USD 达到起签金额下限 ${when.minAmountUsd} USD` };
    }
    return { required: true, reason: `PI 币种为 ${currency}（非 USD），为避免跨币种折算偏差按保守口径触发会签（起签下限 ${when.minAmountUsd} USD 仅直接比对 USD 单据）` };
  }
  return { required: true, reason: 'M6-09「PI会签」启用且起签金额为 0，全部 PI 提交均须会签' };
}

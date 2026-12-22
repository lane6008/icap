// 报价内部成本链纯逻辑（WP-13 / M3-05-04）。
// 采购含税价 − 退税额（HS 退税率 × 计税基础）+ 运保费 + 目的国关税/税费 + 佣金/平台费 → 落地成本与毛利率。
// 硬纪律：任一必需成本项缺失 → 仅出 pending_pricing 标记，禁止生成/补全任何价格数字（与 M7 承诺门控同纪律）。
// 退税率/关税税率须来自 M7 已验证条目（服务层引用校验），汇率取当日基准并留痕。纯确定性、可 100% 单测。

export const COST_REQUIRED = [
  'purchaseTaxedPrice',
  'rebateRate',
  'taxBase',
  'freight',
  'insurance',
  'destTariff',
  'commission',
  'fxRate',
] as const;
export type CostField = (typeof COST_REQUIRED)[number];

export interface CostSnapshotInput {
  purchaseTaxedPrice?: number | null; // 采购含税价
  rebateRate?: number | null; // HS 退税率（0–1）
  taxBase?: number | null; // 退税计税基础
  freight?: number | null; // 运费
  insurance?: number | null; // 保险费
  destTariff?: number | null; // 目的国关税/税费
  commission?: number | null; // 佣金/平台费
  fxRate?: number | null; // 汇率（当日基准，留痕）
  sellPrice?: number | null; // 对外售价（同币种；用于毛利率，可选）
}

export interface CostResult {
  pendingPricing: boolean; // true=缺成本项，禁止出数字
  missing: CostField[];
  rebateAmount?: number; // 退税额
  landedCost?: number; // 落地成本
  grossMargin?: number; // 毛利率（0–1）
  fxRate?: number;
  snapshotAt: string; // 成本快照时间戳（数字有出处）
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * 计算成本链。缺任一必需项 → pendingPricing=true 且不含任何数字字段（禁 AI 补数字）。
 * 完整时：退税额=退税率×计税基础；落地成本=采购含税价−退税额+运费+保险+目的国关税+佣金；
 * 若给 sellPrice>0 则毛利率=(sellPrice−落地成本)/sellPrice。
 */
export function computeCostChain(input: CostSnapshotInput, snapshotAt: Date = new Date()): CostResult {
  const missing = COST_REQUIRED.filter((k) => num(input[k]) === null);
  if (missing.length > 0) {
    return { pendingPricing: true, missing, snapshotAt: snapshotAt.toISOString() };
  }
  const purchase = num(input.purchaseTaxedPrice) as number;
  const rebateRate = num(input.rebateRate) as number;
  const taxBase = num(input.taxBase) as number;
  const freight = num(input.freight) as number;
  const insurance = num(input.insurance) as number;
  const destTariff = num(input.destTariff) as number;
  const commission = num(input.commission) as number;
  const fxRate = num(input.fxRate) as number;

  const rebateAmount = round2(rebateRate * taxBase);
  const landedCost = round2(purchase - rebateAmount + freight + insurance + destTariff + commission);
  const out: CostResult = {
    pendingPricing: false,
    missing: [],
    rebateAmount,
    landedCost,
    fxRate: round4(fxRate),
    snapshotAt: snapshotAt.toISOString(),
  };
  const sell = num(input.sellPrice);
  if (sell != null && sell > 0) {
    out.grossMargin = round4((sell - landedCost) / sell);
  }
  return out;
}

/** 是否允许对外/对内展示成本数字（缺项时一律否）。 */
export function mayEmitCostNumbers(res: Pick<CostResult, 'pendingPricing'>): boolean {
  return !res.pendingPricing;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

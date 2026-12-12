// 外贸工具箱首批 5 项（WP-18 / M1-04-01…05）—— 纯只读计算，不落库、不新增表/角色/能力。
// 纪律：缺参数/快照 stale·missing 一律返回 pending_param/pending_pricing（绝不臆造数字）；
//   倒计时复用 libs/sla（与 M6-06/workbench 同一计时基准，跨节假日/调休/DST 一致）；
//   赢单 Checklist 即权威 chk_won_gate 判定（evaluateWonGate 为唯一事实源，两者恒一致）。
import { addWorkHours, diffWorkHours, type Calendar, type Interval } from '../sla/index.js';
import { classifyCountdown, firstResponseSlaWorkHours, type AlertLevel } from '../workbench/warning.js';

/** 工具结果判别式：ok 携带数据；pending_* 显式缺项（供前端出提示而非数字）。 */
export type ToolOutcome<T> =
  | { status: 'ok'; data: T }
  | { status: 'pending_param'; missing: string[] }
  | { status: 'pending_pricing'; reason: string };

// ── M1-04-01 首响 SLA 倒计时（复用 libs/sla，锚点=有效询盘入库时刻）──────────────
export interface FirstResponseCountdownInput {
  level: 'A' | 'B' | 'C' | 'D' | null;
  anchor: Date | null; // 有效询盘入库时刻（SLA 锚点）
  now: Date;
  calendar: Calendar;
  paused?: Interval[]; // 红线冻结等挂起区间（扣除后顺延）
  teamScope?: string;
}

export interface FirstResponseCountdown {
  slaWorkHours: number;
  dueAt: string; // ISO
  remainingWorkHours: number; // now→due（负=已超时）
  elapsedWorkHours: number; // anchor→now（已耗）
  alert: AlertLevel;
  breached: boolean;
}

/** 首响倒计时：A 级 ≤4 / 其余 ≤24 工作小时（M6-06），与工作台同源。缺锚点 → pending_param。 */
export function firstResponseCountdown(inp: FirstResponseCountdownInput): ToolOutcome<FirstResponseCountdown> {
  if (!inp.anchor) return { status: 'pending_param', missing: ['anchor'] };
  const scope = inp.teamScope ?? 'all';
  const paused = inp.paused ?? [];
  const slaWorkHours = firstResponseSlaWorkHours(inp.level);
  const due = addWorkHours(inp.calendar, inp.anchor, slaWorkHours, paused, scope);
  const remaining = diffWorkHours(inp.calendar, inp.now, due, paused, scope);
  const elapsed = diffWorkHours(inp.calendar, inp.anchor, inp.now, paused, scope);
  return {
    status: 'ok',
    data: {
      slaWorkHours,
      dueAt: due.toISOString(),
      remainingWorkHours: Number(remaining.toFixed(4)),
      elapsedWorkHours: Number(elapsed.toFixed(4)),
      alert: classifyCountdown(remaining),
      breached: remaining <= 0,
    },
  };
}

// ── M1-04-02 赢单凭证 Checklist（= 权威 chk_won_gate 判定，两者恒一致）─────────────
export interface WonEvidence {
  contractArchived?: boolean; // 销售合同/PI 已归档签署
  paymentTermsConfirmed?: boolean; // 收款条款/付款方式经严格上级确认
  depositReceived?: boolean; // 定金/首款到账确认
  backgroundCleared?: boolean; // 背调红线已放行（无冻结）
  quotationApproved?: boolean; // 报价存在已批准版本
  shipmentPlanReady?: boolean; // 交期/物流/单证方案确认
}

export interface WonGateItem {
  key: keyof WonEvidence;
  label: string;
  done: boolean;
}

export interface WonGateResult {
  passed: boolean;
  items: WonGateItem[];
  missing: string[]; // 未完成凭证的 key 列表
}

/** 赢单门禁凭证清单（权威定义，全部为必需项）。 */
export const WON_GATE_ITEMS: { key: keyof WonEvidence; label: string }[] = [
  { key: 'contractArchived', label: '销售合同/PI 已归档签署' },
  { key: 'paymentTermsConfirmed', label: '收款条款经严格上级确认' },
  { key: 'depositReceived', label: '定金/首款到账确认' },
  { key: 'backgroundCleared', label: '背调红线已放行' },
  { key: 'quotationApproved', label: '报价已批准版本存在' },
  { key: 'shipmentPlanReady', label: '交期/物流/单证方案确认' },
];

/** chk_won_gate：全部必需凭证完成方可赢单。Checklist 与本判定为同一函数（恒一致）。 */
export function evaluateWonGate(ev: WonEvidence): WonGateResult {
  const items = WON_GATE_ITEMS.map((it) => ({ key: it.key, label: it.label, done: Boolean(ev[it.key]) }));
  const missing = items.filter((i) => !i.done).map((i) => i.key as string);
  return { passed: missing.length === 0, items, missing };
}

// ── M1-04-03 报价版本 Diff（已批准版本不可覆盖，仅比对展示字段，缺价不出数字）─────
export interface QuotationVersionView {
  version: number;
  currency: string | null;
  unitPrice: number | null; // pending_pricing 时为 null
  quantity: number | null;
  totalPrice: number | null;
  incoterm: string | null;
  paymentTerms: string | null;
  validityDays: number | null;
  pendingPricing: boolean;
}

export interface FieldChange {
  field: string;
  from: string;
  to: string;
}

export interface QuotationDiff {
  fromVersion: number;
  toVersion: number;
  changes: FieldChange[];
  priceDirection: 'up' | 'down' | 'unchanged' | 'unknown';
  note: string | null;
}

function fmt(v: number | string | null): string {
  if (v === null || v === undefined) return '—';
  return String(v);
}

/** 报价版本差异：逐字段比对；若任一版本待核价（无数字）→ 明确标注不臆造价格结论。 */
export function diffQuotations(base: QuotationVersionView, next: QuotationVersionView): ToolOutcome<QuotationDiff> {
  const pairs: [keyof QuotationVersionView, string][] = [
    ['currency', '币种'],
    ['unitPrice', '单价'],
    ['quantity', '数量'],
    ['totalPrice', '总价'],
    ['incoterm', '贸易术语'],
    ['paymentTerms', '付款条款'],
    ['validityDays', '有效期(天)'],
  ];
  const changes: FieldChange[] = [];
  for (const [k, label] of pairs) {
    const a = base[k];
    const b = next[k];
    if (a !== b) changes.push({ field: label, from: fmt(typeof a === 'number' ? a : (a as string | null)), to: fmt(typeof b === 'number' ? b : (b as string | null)) });
  }
  let direction: QuotationDiff['priceDirection'] = 'unknown';
  let note: string | null = null;
  if (base.pendingPricing || next.pendingPricing) {
    direction = 'unknown';
    note = '存在待核价版本（缺成本项），不计算价格涨跌';
  } else if (base.totalPrice === null || next.totalPrice === null) {
    direction = 'unknown';
    note = '总价缺失，无法比较价格方向';
  } else if (next.totalPrice > base.totalPrice) direction = 'up';
  else if (next.totalPrice < base.totalPrice) direction = 'down';
  else direction = 'unchanged';
  return { status: 'ok', data: { fromVersion: base.version, toVersion: next.version, changes, priceDirection: direction, note } };
}

// ── M1-04-04 交期试算表（自然日/工作日口径，缺参数返回 pending_param）─────────────
export interface LeadTimeInput {
  orderDate: Date | null; // 下单确认日
  productionDays: number | null; // 生产周期（工作日，来自商品主数据/M6 口径）
  transitDays: number | null; // 运输周期（自然日）
}

export interface LeadTimeResult {
  orderDate: string;
  shipByDate: string; // 下单 + 生产（工作日推进，复用日历口径见 api 层；此处按输入自然日累加）
  etaDate: string; // 发货 + 运输
  totalCalendarDays: number;
}

/** 交期试算：缺下单日/生产周期/运输周期任一项 → pending_param，绝不臆造日期。 */
export function estimateLeadTime(inp: LeadTimeInput): ToolOutcome<LeadTimeResult> {
  const missing: string[] = [];
  if (!inp.orderDate) missing.push('orderDate');
  if (inp.productionDays === null || inp.productionDays === undefined || !Number.isFinite(inp.productionDays) || inp.productionDays < 0) missing.push('productionDays');
  if (inp.transitDays === null || inp.transitDays === undefined || !Number.isFinite(inp.transitDays) || inp.transitDays < 0) missing.push('transitDays');
  if (missing.length) return { status: 'pending_param', missing };
  const order = new Date(inp.orderDate!.getTime());
  const ship = new Date(order.getTime());
  ship.setUTCDate(ship.getUTCDate() + inp.productionDays!);
  const eta = new Date(ship.getTime());
  eta.setUTCDate(eta.getUTCDate() + inp.transitDays!);
  return {
    status: 'ok',
    data: {
      orderDate: order.toISOString(),
      shipByDate: ship.toISOString(),
      etaDate: eta.toISOString(),
      totalCalendarDays: inp.productionDays! + inp.transitDays!,
    },
  };
}

// ── M1-04-05 CBM 与柜型估算（缺体积/毛重返回 pending_param，不臆造）───────────────
export interface CartonSpec {
  lengthCm: number | null;
  widthCm: number | null;
  heightCm: number | null;
  quantity: number | null;
  grossKg: number | null; // 单箱毛重
  netKg?: number | null; // 单箱净重（可选）
}

export interface ContainerType {
  code: string;
  cbm: number; // 容积 m³
  maxKg: number; // 最大载重 kg
}

/** 标准柜型容积/载重（对外通用参考值，非时间常量）。 */
export const CONTAINER_TYPES: ContainerType[] = [
  { code: '20GP', cbm: 28, maxKg: 28000 },
  { code: '40GP', cbm: 58, maxKg: 28800 },
  { code: '40HQ', cbm: 68, maxKg: 28800 },
];

export interface ContainerPick {
  code: string;
  count: number;
  cbmUtilization: number; // 0-1
  weightUtilization: number; // 0-1
}

export interface ContainerEstimate {
  cbmPerCarton: number;
  totalCbm: number;
  totalGrossKg: number;
  recommended: ContainerPick;
  options: ContainerPick[];
}

const CM3_PER_M3 = 1_000_000;

function positiveOrNull(v: number | null | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

/** CBM 与柜型估算：缺任一体积维度/数量/毛重 → pending_param；据体积与载重双约束取最严柜型。 */
export function estimateContainer(carton: CartonSpec): ToolOutcome<ContainerEstimate> {
  const missing: string[] = [];
  if (!positiveOrNull(carton.lengthCm)) missing.push('lengthCm');
  if (!positiveOrNull(carton.widthCm)) missing.push('widthCm');
  if (!positiveOrNull(carton.heightCm)) missing.push('heightCm');
  if (!positiveOrNull(carton.quantity)) missing.push('quantity');
  if (!positiveOrNull(carton.grossKg)) missing.push('grossKg');
  if (missing.length) return { status: 'pending_param', missing };

  const cbmPerCarton = (carton.lengthCm! * carton.widthCm! * carton.heightCm!) / CM3_PER_M3;
  const totalCbm = cbmPerCarton * carton.quantity!;
  const totalGrossKg = carton.grossKg! * carton.quantity!;
  const options: ContainerPick[] = CONTAINER_TYPES.map((t) => {
    const byVolume = Math.ceil(totalCbm / t.cbm);
    const byWeight = Math.ceil(totalGrossKg / t.maxKg);
    const count = Math.max(byVolume, byWeight);
    return {
      code: t.code,
      count,
      cbmUtilization: Number((totalCbm / (count * t.cbm)).toFixed(4)),
      weightUtilization: Number((totalGrossKg / (count * t.maxKg)).toFixed(4)),
    };
  });
  // 推荐：柜数最少，其次单柜容积利用率更高（更少柜 → 更省）。
  const recommended = options.slice().sort((a, b) => a.count - b.count || b.cbmUtilization - a.cbmUtilization)[0]!;
  return {
    status: 'ok',
    data: {
      cbmPerCarton: Number(cbmPerCarton.toFixed(4)),
      totalCbm: Number(totalCbm.toFixed(4)),
      totalGrossKg: Number(totalGrossKg.toFixed(2)),
      recommended,
      options,
    },
  };
}

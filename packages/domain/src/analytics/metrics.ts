// 基础 BI 看板指标口径（WP-15 / M4-01/02/03、PRD 9.1）。
// 纪律：不新增第二套"触达/活动"事实表——所有触达类指标从既有事实源派生（inquiry + inquiry_draft 发送留痕
//   + funnel_event + quotation + ownership）。本模块为纯确定性口径函数（输入已派生的行、输出统计），
//   由 api analytics 服务从库中加载并喂入，保证与 9.1 一致且可 100% 单测。
// 首响达标：A 级 ≤4 工作小时、其余 ≤24；自动回执/AI 暂复不计。成交周期止于 won 置位（工作日中位 + P90，不用均值）。
// 赢单率：分母含"复核后 lost"，未复核丢单不入分母；公海未认领单列"无人认领量"。

// Level / FUNNEL_STAGES 复用既有权威定义（避免 barrel 重复导出冲突）
import { type Level } from '../inquiry/scoring.js';
import { FUNNEL_STAGES } from '../funnel/state-machine.js';

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

// —— 分位数（中位 + P90，线性插值；不用均值规避长尾失真）——
export function percentile(values: number[], p: number): number | null {
  const xs = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  if (xs.length === 1) return round4(xs[0]!);
  const rank = (p / 100) * (xs.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const frac = rank - lo;
  const a = xs[lo]!;
  const b = xs[hi]!;
  return round4(a + (b - a) * frac);
}
export function median(values: number[]): number | null {
  return percentile(values, 50);
}

// —— 首响时长 / 达标率（9.1）——
export const FIRST_RESPONSE_SLA: Record<Level, number> = { A: 4, B: 24, C: 24, D: 24 };
export function firstResponseSlaHours(level?: string | null): number {
  return level && level in FIRST_RESPONSE_SLA ? FIRST_RESPONSE_SLA[level as Level] : FIRST_RESPONSE_SLA.B;
}
export interface FirstResponseRow {
  level?: string | null;
  workHours: number | null; // 有效询盘入库 → 正式首响发送 的工作小时（已扣红线挂起）
  counted: boolean; // 仅计入的正式首响（非自动回执 / 非 AI 暂复）
}
export function isFirstResponseMet(row: FirstResponseRow): boolean {
  if (!row.counted || row.workHours == null) return false;
  return row.workHours <= firstResponseSlaHours(row.level);
}
export interface RateResult {
  denominator: number;
  numerator: number;
  rate: number | null;
}
export function firstResponseStats(rows: FirstResponseRow[]): RateResult {
  const counted = rows.filter((r) => r.counted && r.workHours != null);
  const numerator = counted.filter(isFirstResponseMet).length;
  return { denominator: counted.length, numerator, rate: counted.length ? round4(numerator / counted.length) : null };
}

// —— 3 次跟进覆盖率（分母=统计期内进入 S4 及以后有效询盘；分子=各档均有 ≥1 已发送针对性跟进）——
export interface TouchRow {
  enteredS4Plus: boolean;
  d3: boolean; // 首响后 72h 档有已发送跟进（空洞催问已剔除）
  d7: boolean; // 1 周档
  d14: boolean; // 2 周档
}
export function isTouchCovered(t: TouchRow): boolean {
  return t.d3 && t.d7 && t.d14;
}
export function touchCoverageStats(rows: TouchRow[]): RateResult {
  const denom = rows.filter((r) => r.enteredS4Plus);
  const numerator = denom.filter(isTouchCovered).length;
  return { denominator: denom.length, numerator, rate: denom.length ? round4(numerator / denom.length) : null };
}

// —— 赢单率 / 报价→赢单率 / 成交周期 ——
export interface OutcomeRow {
  claimed: boolean; // 已认领（非公海未认领）
  quoted: boolean; // 已发送报价
  won: boolean; // won 置位（成交确认凭证归档）
  lost: boolean; // 丢单申报
  lostReviewed: boolean; // 丢单经销售主管复核
}
export interface WinRateResult extends RateResult {
  unclaimed: number; // 公海未认领量（单列，不入任一漏斗分母）
}
/** 赢单率（人/组/渠道/国别通用）：分母 = won + 复核后 lost；未复核丢单不入分母。 */
export function winRateStats(rows: OutcomeRow[]): WinRateResult {
  const claimed = rows.filter((r) => r.claimed);
  const denominator = claimed.filter((r) => r.won || (r.lost && r.lostReviewed)).length;
  const numerator = claimed.filter((r) => r.won).length;
  return { denominator, numerator, rate: denominator ? round4(numerator / denominator) : null, unclaimed: rows.filter((r) => !r.claimed).length };
}
/** 报价→赢单率：分母 = 已发送报价去重询盘数，分子 = 其中 won；统一询盘口径。 */
export function quotationWinRate(rows: OutcomeRow[]): WinRateResult {
  const quoted = rows.filter((r) => r.claimed && r.quoted);
  const denominator = quoted.length;
  const numerator = quoted.filter((r) => r.won).length;
  return { denominator, numerator, rate: denominator ? round4(numerator / denominator) : null, unclaimed: rows.filter((r) => !r.claimed).length };
}
/** 成交周期（止于 won 置位）：输入为各 won 询盘"入库→won"工作日数，输出中位 + P90。 */
export function dealCycleStats(wonWorkDays: number[]): { count: number; median: number | null; p90: number | null } {
  const xs = wonWorkDays.filter((v) => Number.isFinite(v) && v >= 0);
  return { count: xs.length, median: median(xs), p90: percentile(xs, 90) };
}

// —— 漏斗各阶段统计（存量/流量/转化率/流失分布；阶段进入以状态机事件为准）——
export interface FunnelEventRow {
  toStage: string;
}
export interface FunnelStats {
  stock: Record<string, number>; // 当前各阶段存量
  inflow: Record<string, number>; // 统计期内进入各阶段流量（事件计数）
  conversion: Record<string, number | null>; // 阶段 → 下一阶段转化率（流量法）
  lostCount: number;
}
export function funnelStats(currentStageOfInquiries: string[], events: FunnelEventRow[]): FunnelStats {
  const keys: string[] = [...FUNNEL_STAGES, 'lost'];
  const stock: Record<string, number> = {};
  const inflow: Record<string, number> = {};
  for (const k of keys) {
    stock[k] = 0;
    inflow[k] = 0;
  }
  for (const s of currentStageOfInquiries) if (s in stock) stock[s] = (stock[s] ?? 0) + 1;
  for (const e of events) if (e.toStage in inflow) inflow[e.toStage] = (inflow[e.toStage] ?? 0) + 1;
  const conversion: Record<string, number | null> = {};
  FUNNEL_STAGES.forEach((s, i) => {
    const next = FUNNEL_STAGES[i + 1];
    if (!next) {
      conversion[s] = null; // S8 为末档，无下一阶段转化
      return;
    }
    const cur = inflow[s] ?? 0;
    conversion[s] = cur > 0 ? round4((inflow[next] ?? 0) / cur) : null;
  });
  return { stock, inflow, conversion, lostCount: inflow.lost ?? 0 };
}

// —— 每日对账差异（投影 vs 事件流回放）——
export interface ReconRow {
  inquiryId: number;
  projected: string; // inquiry.funnel_stage（当前投影）
  replayed: string; // 事件流末条 to_stage（期望）
}
export function reconSummary(rows: ReconRow[]): { checked: number; mismatched: number; rate: number | null; samples: ReconRow[] } {
  const mismatched = rows.filter((r) => String(r.projected) !== String(r.replayed));
  return {
    checked: rows.length,
    mismatched: mismatched.length,
    rate: rows.length ? round4(mismatched.length / rows.length) : null,
    samples: mismatched.slice(0, 50),
  };
}

// 基础 BI 看板指标口径（WP-15 / M4-02/02/03、PRD 9.1）。
// 纪律：不新增第二套"触达/活动"事实表——所有触达类指标从既有事实源派生（inquiry + inquiry_draft 发送留痕
//   + funnel_event + quotation + ownership）。本模块为纯确定性口径函数（输入已派生的行、输出统计），
//   由 api analytics 服务从库中加载并喂入，保证与 9.1 一致且可 100% 单测。
// 首响达标：A 级 ≤4 工作小时、其余 ≤24；自动回执/AI 暂复不计。成交周期止于 won 置位（工作日中位 + P90，不用均值）。
// 赢单率：分母含"复核后 lost"，未复核输单不入分母；公海未认领单列"无人认领量"。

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
  lost: boolean; // 输单申报
  lostReviewed: boolean; // 输单经销售主管复核
}
export interface WinRateResult extends RateResult {
  unclaimed: number; // 公海未认领量（单列，不入任一漏斗分母）
}
/** 赢单率（人/组/渠道/国别通用）：分母 = won + 复核后 lost；未复核输单不入分母。 */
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

// =============================================================================
// 图表就绪口径（M4 经营看板图表化）
// 纪律：本段只做「已派生行 → 图形可渲染结构」的分组/分箱/归一，不新增任何业务定义；
//   所有比率仍以上方 9.1 权威函数为准，api 侧只加载行喂入，前端不得再算口径。
// =============================================================================

/** 维度分桶（饼/柱通用）：key 保留原码值，中文由前端 labels.ts 映射。 */
export interface DimensionBucket {
  key: string;
  value: number;
}

/**
 * 通用分组计数：keyFn 返回 null / 空串的行归入 fallbackKey；按值降序（同值按键字典序）稳定输出。
 * 国别 / 渠道 / 状态 / 灯色等结构分布图共用此口径，避免各页各自 group 一套。
 */
export function countBy<T>(
  rows: T[],
  keyFn: (row: T) => string | number | null | undefined,
  fallbackKey = 'unknown',
): DimensionBucket[] {
  const m = new Map<string, number>();
  for (const r of rows) {
    const raw = keyFn(r);
    const k = raw === null || raw === undefined || String(raw).trim() === '' ? fallbackKey : String(raw);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m.entries()]
    .map(([key, value]) => ({ key, value }))
    .sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
}

/** 取前 topN，其余并入 otherKey 桶（数据量小时避免图例过密）。 */
export function topBuckets(buckets: DimensionBucket[], topN: number, otherKey = 'other'): DimensionBucket[] {
  if (topN < 1 || buckets.length <= topN) return buckets;
  const head = buckets.slice(0, topN);
  const rest = buckets.slice(topN).reduce((s, b) => s + b.value, 0);
  return rest > 0 ? [...head, { key: otherKey, value: rest }] : head;
}

/**
 * 按业务序重排（漏斗阶段、ABCD 等级等有天然顺序的维度）：order 中缺失的键补 0，
 * order 未列出的键原序追加在后（如 lost、unknown）。
 */
export function orderBuckets(buckets: DimensionBucket[], order: string[], fillZero = true): DimensionBucket[] {
  const m = new Map(buckets.map((b) => [b.key, b.value]));
  const out: DimensionBucket[] = [];
  for (const k of order) {
    const v = m.get(k);
    if (v !== undefined) out.push({ key: k, value: v });
    else if (fillZero) out.push({ key: k, value: 0 });
  }
  for (const b of buckets) if (!order.includes(b.key)) out.push(b);
  return out;
}

/** 漏斗阶段展示序（含 lost 收尾）：图形 x 轴一律以此为准，不在前端重排。 */
export function funnelOrder(): string[] {
  return [...FUNNEL_STAGES, 'lost'];
}
/** 等级展示序。 */
export function levelOrder(): string[] {
  return (['A', 'B', 'C', 'D'] as Level[]).map(String);
}

// —— 时间分桶（折线 / 面积）——
export interface TimePoint {
  bucket: string; // day: YYYY-MM-DD；week: 该周周一 YYYY-MM-DD（ISO，周一起始）
  value: number;
}

function dayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}
function weekKey(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = (t.getUTCDay() + 6) % 7; // 0=周一
  t.setUTCDate(t.getUTCDate() - dow);
  return dayKey(t);
}

/**
 * 时间分桶计数：区间内空桶补 0（保证折线连续不断档）；无日期 / 非法日期的行剔除。
 * 一律按 UTC 日历分桶以保持纯函数确定性（看板粒度为日/周，不受服务器时区漂移影响结论）。
 */
export function bucketTimeSeries<T>(
  rows: T[],
  tsFn: (row: T) => Date | string | number | null | undefined,
  opts: { bucket?: 'day' | 'week'; from?: Date; to?: Date; valueFn?: (row: T) => number } = {},
): TimePoint[] {
  const weekly = opts.bucket === 'week';
  const keyFn = weekly ? weekKey : dayKey;
  const stamps: { k: string; v: number }[] = [];
  for (const r of rows) {
    const raw = tsFn(r);
    if (raw === null || raw === undefined) continue;
    const d = raw instanceof Date ? raw : new Date(raw);
    if (Number.isNaN(d.getTime())) continue;
    const v = opts.valueFn ? opts.valueFn(r) : 1;
    stamps.push({ k: keyFn(d), v: Number.isFinite(v) ? v : 0 });
  }
  let lo = opts.from ? keyFn(opts.from) : stamps.reduce((m, s) => (s.k < m ? s.k : m), stamps[0]?.k ?? '');
  let hi = opts.to ? keyFn(opts.to) : stamps.reduce((m, s) => (s.k > m ? s.k : m), stamps[0]?.k ?? '');
  if (!lo || !hi) return [];
  if (lo > hi) [lo, hi] = [hi, lo];
  const sums = new Map<string, number>();
  for (const s of stamps) sums.set(s.k, (sums.get(s.k) ?? 0) + s.v);
  const stepDays = weekly ? 7 : 1;
  const out: TimePoint[] = [];
  const t = new Date(`${lo}T00:00:00Z`);
  for (let guard = 0; guard <= 2000; guard++) {
    const k = keyFn(t);
    out.push({ bucket: k, value: round4(sums.get(k) ?? 0) });
    if (k >= hi) break;
    t.setUTCDate(t.getUTCDate() + stepDays);
  }
  return out;
}

// —— 数值分箱直方（报价金额、首响工时）——
export interface HistogramBin {
  label: string;
  lo: number;
  hi: number;
  count: number;
}

function binLabel(lo: number, hi: number): string {
  const f = (v: number) => String(Math.round(v * 100) / 100);
  return `${f(lo)}~${f(hi)}`;
}

/** 等宽分箱：非有限值剔除；全部相等退化单箱；末箱右闭（最大值不丢）。 */
export function histogram(values: number[], binCount = 5): HistogramBin[] {
  const xs = values.filter((v) => Number.isFinite(v));
  if (!xs.length) return [];
  const min = Math.min(...xs);
  const max = Math.max(...xs);
  if (min === max) return [{ label: binLabel(min, max), lo: min, hi: max, count: xs.length }];
  const n = Math.max(1, Math.floor(binCount));
  const width = (max - min) / n;
  const bins: HistogramBin[] = Array.from({ length: n }, (_, i) => ({
    label: '',
    lo: min + i * width,
    hi: min + (i + 1) * width,
    count: 0,
  }));
  for (const v of xs) {
    const idx = Math.min(n - 1, Math.max(0, Math.floor((v - min) / width)));
    bins[idx]!.count++;
  }
  for (const b of bins) b.label = binLabel(b.lo, b.hi);
  return bins;
}

/**
 * 固定边界分箱（首响工时按 SLA 档位切：0/4/8/12/24/48）：edges 需升序且 ≥2 项，否则返回 []。
 * 语义为左闭右开，最后一箱右闭；小于首边界或大于末边界的值分别归入首箱/末箱。
 */
export function histogramWithEdges(values: number[], edges: number[]): HistogramBin[] {
  const xs = values.filter((v) => Number.isFinite(v));
  if (edges.length < 2 || edges.some((e, i) => i > 0 && e! <= edges[i - 1]!)) return [];
  const bins: HistogramBin[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    bins.push({ label: binLabel(edges[i]!, edges[i + 1]!), lo: edges[i]!, hi: edges[i + 1]!, count: 0 });
  }
  for (const v of xs) {
    let idx = bins.findIndex((b) => v < b.hi); // 左闭右开：命中首个上界大于值的箱
    if (idx === -1) idx = bins.length - 1; // 末箱右闭，含超界大值与等于末边界
    bins[idx]!.count++;
  }
  return bins;
}

// —— 各阶段停留时长 ——
export interface DwellResult {
  stage: string;
  count: number;
  median: number | null;
  p90: number | null;
}
/** 阶段停留工作日（输入已由 api 侧按工作日历算好天数）：中位 + P90，不用均值。 */
export function stageDwellStats(dwellByStage: Record<string, number[]>): DwellResult[] {
  return Object.entries(dwellByStage).map(([stage, xs]) => ({
    stage,
    count: xs.filter((v) => Number.isFinite(v) && v >= 0).length,
    median: median(xs),
    p90: percentile(xs, 90),
  }));
}

// —— 渠道线索量 / 有效率 / 拦截率（M4-03）——
export interface ChannelRateResult {
  channel: string;
  leads: number;
  valid: number;
  validRate: number | null;
  blocked: number;
  blockRate: number | null;
}
/** 分母=该渠道原始件数；有效件数超过线索量视为脏数据并截断（不让有效率 >100% 误导）。 */
export function channelStats(rows: { channel: string; leads: number; valid: number }[]): ChannelRateResult[] {
  return rows
    .map(({ channel, leads, valid }) => {
      const l = Number.isFinite(leads) && leads > 0 ? Math.floor(leads) : 0;
      const v = Math.max(0, Math.min(Number.isFinite(valid) ? Math.floor(valid) : 0, l));
      return {
        channel,
        leads: l,
        valid: v,
        validRate: l ? round4(v / l) : null,
        blocked: l - v,
        blockRate: l ? round4((l - v) / l) : null,
      };
    })
    .sort((a, b) => b.leads - a.leads || a.channel.localeCompare(b.channel));
}

// —— 查重合并率（M4-03）——
export interface DedupResult {
  decided: number;
  merged: number;
  mergeRate: number | null;
  pending: number;
}
/** 仅 decision ∈ {new, merge} 计入已判定；其余（未跑/未落库）单列 pending，不入分母。 */
export function dedupMergeStats(decisions: (string | null | undefined)[]): DedupResult {
  const xs = decisions.filter((d) => d === 'new' || d === 'merge');
  const merged = xs.filter((d) => d === 'merge').length;
  return {
    decided: xs.length,
    merged,
    mergeRate: xs.length ? round4(merged / xs.length) : null,
    pending: decisions.length - xs.length,
  };
}

// —— 归属流转 / 公海 / 回收（M4-03）——
export interface OwnershipFlowRow {
  sea: string; // private | public
  ownerSource: string | null; // assign | claim | recycle | manual | inherited
  recycled: boolean;
  underProtection: boolean; // protection_end > now
}
export interface OwnershipFlowResult {
  total: number;
  bySource: DimensionBucket[];
  privateSea: number;
  publicSea: number;
  publicRate: number | null;
  recycled: number;
  recycleRate: number | null;
  underProtection: number;
}
export function ownershipFlowStats(rows: OwnershipFlowRow[]): OwnershipFlowResult {
  const total = rows.length;
  const publicSea = rows.filter((r) => r.sea === 'public').length;
  const recycled = rows.filter((r) => r.recycled).length;
  return {
    total,
    bySource: countBy(rows, (r) => r.ownerSource, 'unassigned'),
    privateSea: total - publicSea,
    publicSea,
    publicRate: total ? round4(publicSea / total) : null,
    recycled,
    recycleRate: total ? round4(recycled / total) : null,
    underProtection: rows.filter((r) => r.underProtection).length,
  };
}

// —— 人均持有 / 负载率（M4-04）——
export interface PersonLoadResult {
  personId: number;
  owned: number;
  loadCap: number | null;
  loadRate: number | null;
  overloaded: boolean;
}
/** 无画像或 load_cap≤0 → loadRate null 且不计超限（缺参数不误判为超载）。 */
export function loadStats(ownedByPerson: { personId: number; owned: number }[], capsByPerson: Record<number, number>): PersonLoadResult[] {
  return ownedByPerson
    .map(({ personId, owned }) => {
      const cap = capsByPerson[personId];
      const hasCap = typeof cap === 'number' && Number.isFinite(cap) && cap > 0;
      const n = Number.isFinite(owned) && owned > 0 ? Math.floor(owned) : 0;
      return {
        personId,
        owned: n,
        loadCap: hasCap ? Math.floor(cap!) : null,
        loadRate: hasCap ? round4(n / cap!) : null,
        overloaded: hasCap ? n > cap! : false,
      };
    })
    .sort((a, b) => b.owned - a.owned || a.personId - b.personId);
}

// —— 报价审批时效（M4-04）——
export interface ApprovalNodeTiming {
  decidedHours: number | null; // 已决策：决策时间 − 创建时间（小时）
  slaRemainingHours: number | null; // 未决策：sla_deadline − now（负值即超时）
}
export interface ApprovalLatencyResult {
  total: number;
  decided: number;
  medianHours: number | null;
  p90Hours: number | null;
  pending: number;
  overdue: number;
}
/** 时效只用已决策节点（中位 + P90）；未决策单列 pending / overdue，不入时效分母。 */
export function approvalLatencyStats(nodes: ApprovalNodeTiming[]): ApprovalLatencyResult {
  const done = nodes
    .filter((n) => n.decidedHours !== null && Number.isFinite(n.decidedHours) && n.decidedHours! >= 0)
    .map((n) => n.decidedHours!);
  const pending = nodes.filter((n) => n.decidedHours === null);
  return {
    total: nodes.length,
    decided: done.length,
    medianHours: median(done),
    p90Hours: percentile(done, 90),
    pending: pending.length,
    overdue: pending.filter((n) => n.slaRemainingHours !== null && n.slaRemainingHours < 0).length,
  };
}

// —— 本期 vs 上期（指标一览表）——
export interface PeriodComparison {
  current: number | null;
  previous: number | null;
  delta: number | null;
  deltaRate: number | null;
}
/** 上期为 0 时环比不可算（除零）→ deltaRate 给 null，由前端渲染为「—」。 */
export function currentVsPrev(current: number | null, previous: number | null): PeriodComparison {
  const delta = current !== null && previous !== null ? round4(current - previous) : null;
  const deltaRate =
    delta !== null && previous !== null && previous !== 0 ? round4(delta / Math.abs(previous)) : null;
  return { current, previous, delta, deltaRate };
}

// —— 雷达归一化 ——
/** value/ceiling×100 并 clip 到 [0,100]；值缺失或上限非正 → 0（雷达不出负值与 NaN）。 */
export function normalizeRadar(value: number | null | undefined, ceiling: number): number {
  if (value === null || value === undefined || !Number.isFinite(value)) return 0;
  if (!Number.isFinite(ceiling) || ceiling <= 0) return 0;
  return Math.min(100, Math.max(0, round4((value / ceiling) * 100)));
}

/** 比率（0–1）→ 百分数（一位小数精度内）；null 透传（前端渲染「暂无样本」）。 */
export function toPercent(rate: number | null | undefined): number | null {
  return rate === null || rate === undefined || !Number.isFinite(rate) ? null : round4(rate * 100);
}

/** 漏斗累计到达率：inflow[stage]/inflow[首档]；首档为 0 时全 null（不编造比例）。 */
export function cumulativeReach(inflow: Record<string, number>, stages: string[]): (number | null)[] {
  const base = stages.length ? inflow[stages[0]!] ?? 0 : 0;
  if (!base) return stages.map(() => null);
  return stages.map((s) => round4((inflow[s] ?? 0) / base));
}

// —— 输单原因归类（PRD M3-07-02 原因码；M4-02 流失分布饼图）——
export const LOST_REASON_CODES = [
  'PRICE',
  'LEADTIME',
  'CERT',
  'NO_REPLY',
  'COMPETITOR',
  'BUDGET',
  'RISK',
  'SAMPLE',
] as const;
/** reason 自由文本按包含匹配归到九类原因码，未命中归 OTHER（与 M3-07-02 枚举一致，不新立分类）。 */
export function lostReasonBuckets(reasons: (string | null | undefined)[]): DimensionBucket[] {
  return countBy(reasons, (r) => {
    const s = String(r ?? '').toUpperCase();
    return LOST_REASON_CODES.find((c) => s.includes(c)) ?? 'OTHER';
  });
}


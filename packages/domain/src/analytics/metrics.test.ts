// WP-15 分析口径纯函数单测（9.1：首响达标率 / 3 次跟进覆盖率 / 成交周期中位+P90 / 赢单率含复核后 lost /
//   报价→赢单率 / 漏斗阶段统计 / 对账差异；成交周期工作日基准 countWorkDays）。
import { describe, expect, it } from 'vitest';
import {
  percentile,
  median,
  firstResponseSlaHours,
  isFirstResponseMet,
  firstResponseStats,
  touchCoverageStats,
  winRateStats,
  quotationWinRate,
  dealCycleStats,
  funnelStats,
  reconSummary,
  countWorkDays,
  countBy,
  topBuckets,
  orderBuckets,
  funnelOrder,
  levelOrder,
  bucketTimeSeries,
  histogram,
  histogramWithEdges,
  stageDwellStats,
  channelStats,
  dedupMergeStats,
  ownershipFlowStats,
  loadStats,
  approvalLatencyStats,
  currentVsPrev,
  normalizeRadar,
  toPercent,
  cumulativeReach,
  lostReasonBuckets,
  type Calendar,
} from '../index.js';

const EMPTY_CAL: Calendar = { days: [], defaultTz: 'Asia/Shanghai' }; // 回落周一至周五 09:00–18:00
const iso = (s: string) => new Date(s);

describe('analytics.metrics (WP-15)', () => {
  it('percentile 线性插值 + 空输入 null', () => {
    expect(percentile([], 90)).toBeNull();
    expect(percentile([10], 90)).toBe(10);
    expect(percentile([1, 2, 3, 4], 50)).toBeCloseTo(2.5, 4);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBeCloseTo(9.1, 4);
  });

  it('median = p50', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([])).toBeNull();
  });

  it('首响 SLA 档位：A≤4 其余≤24', () => {
    expect(firstResponseSlaHours('A')).toBe(4);
    expect(firstResponseSlaHours('B')).toBe(24);
    expect(firstResponseSlaHours(null)).toBe(24);
  });

  it('首响达标判定 + 自动回执/未发送不计入', () => {
    expect(isFirstResponseMet({ level: 'A', workHours: 4, counted: true })).toBe(true);
    expect(isFirstResponseMet({ level: 'A', workHours: 4.5, counted: true })).toBe(false);
    expect(isFirstResponseMet({ level: 'B', workHours: 20, counted: false })).toBe(false);
    const s = firstResponseStats([
      { level: 'A', workHours: 3, counted: true },
      { level: 'A', workHours: 6, counted: true },
      { level: 'B', workHours: null, counted: true }, // 无首响发送，入分母? workHours null → 不计入分母
      { level: 'C', workHours: 10, counted: false }, // 回执不计
    ]);
    expect(s.denominator).toBe(2);
    expect(s.numerator).toBe(1);
    expect(s.rate).toBeCloseTo(0.5, 4);
  });

  it('3 次跟进覆盖率：三档齐备才覆盖，S4+ 才入分母', () => {
    const s = touchCoverageStats([
      { enteredS4Plus: true, d3: true, d7: true, d14: true },
      { enteredS4Plus: true, d3: true, d7: true, d14: false },
      { enteredS4Plus: false, d3: true, d7: true, d14: true }, // 未进 S4，不入分母
    ]);
    expect(s.denominator).toBe(2);
    expect(s.numerator).toBe(1);
    expect(s.rate).toBeCloseTo(0.5, 4);
  });

  it('赢单率：分母含复核后 lost，未复核丢单不入分母，公海未认领单列', () => {
    const r = winRateStats([
      { claimed: true, quoted: true, won: true, lost: false, lostReviewed: false },
      { claimed: true, quoted: true, won: false, lost: true, lostReviewed: true }, // 入分母不入分子
      { claimed: true, quoted: false, won: false, lost: true, lostReviewed: false }, // 未复核，不入分母
      { claimed: false, quoted: false, won: false, lost: false, lostReviewed: false }, // 公海未认领
    ]);
    expect(r.denominator).toBe(2);
    expect(r.numerator).toBe(1);
    expect(r.rate).toBeCloseTo(0.5, 4);
    expect(r.unclaimed).toBe(1);
  });

  it('报价→赢单率：仅已发送报价入分母', () => {
    const r = quotationWinRate([
      { claimed: true, quoted: true, won: true, lost: false, lostReviewed: false },
      { claimed: true, quoted: true, won: false, lost: false, lostReviewed: false },
      { claimed: true, quoted: false, won: false, lost: false, lostReviewed: false },
    ]);
    expect(r.denominator).toBe(2);
    expect(r.numerator).toBe(1);
  });

  it('成交周期：中位 + P90（止于 won 工作日数）', () => {
    const c = dealCycleStats([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
    expect(c.count).toBe(10);
    expect(c.median).toBeCloseTo(55, 0);
    expect(c.p90).toBeCloseTo(91, 0);
    expect(dealCycleStats([]).median).toBeNull();
  });

  it('漏斗统计：存量/流量/转化率/流失', () => {
    const f = funnelStats(
      ['S1', 'S2', 'S2', 'lost'],
      [{ toStage: 'S1' }, { toStage: 'S2' }, { toStage: 'S2' }, { toStage: 'S3' }, { toStage: 'lost' }],
    );
    expect(f.stock.S2).toBe(2);
    expect(f.stock.lost).toBe(1);
    expect(f.inflow.S2).toBe(2);
    expect(f.conversion.S1).toBeCloseTo(2, 4); // S2 inflow / S1 inflow = 2/1
    expect(f.conversion.S2).toBeCloseTo(0.5, 4); // S3/S2 = 1/2
    expect(f.lostCount).toBe(1);
  });

  it('对账差异：投影≠回放计为 mismatch', () => {
    const r = reconSummary([
      { inquiryId: 1, projected: 'S5', replayed: 'S5' },
      { inquiryId: 2, projected: 'S4', replayed: 'S5' },
    ]);
    expect(r.checked).toBe(2);
    expect(r.mismatched).toBe(1);
    expect(r.rate).toBeCloseTo(0.5, 4);
    expect(r.samples[0]!.inquiryId).toBe(2);
  });

  it('countWorkDays：跨周末按工作日历回落计数', () => {
    // 2026-01-05 周一 → 2026-01-11 周日：Mon-Fri = 5 个工作日，Sat/Sun = 0
    const days = countWorkDays(EMPTY_CAL, iso('2026-01-05T02:00:00Z'), iso('2026-01-11T02:00:00Z'));
    expect(days).toBe(5);
    expect(countWorkDays(EMPTY_CAL, iso('2026-01-10T02:00:00Z'), iso('2026-01-09T02:00:00Z'))).toBe(0); // 逆序
  });
});

describe('analytics.metrics 图表就绪口径（M4 经营看板图表化）', () => {
  it('countBy：null/空串归 fallback，按值降序同值键字典序', () => {
    const rows = [{ c: 'a' }, { c: 'b' }, { c: 'a' }, { c: null }, { c: '' }];
    expect(countBy(rows, (r) => r.c)).toEqual([
      { key: 'a', value: 2 },
      { key: 'unknown', value: 2 },
      { key: 'b', value: 1 },
    ]);
    expect(countBy([], (r) => (r as never) as string)).toEqual([]);
  });

  it('topBuckets：截断并并入 other；topN<1 或不足时原样返回', () => {
    const b = [{ key: 'x', value: 5 }, { key: 'y', value: 3 }, { key: 'z', value: 2 }];
    expect(topBuckets(b, 2)).toEqual([
      { key: 'x', value: 5 },
      { key: 'y', value: 3 },
      { key: 'other', value: 2 },
    ]);
    expect(topBuckets(b, 0)).toBe(b);
    expect(topBuckets(b, 5)).toBe(b);
  });

  it('orderBuckets：按业务序补 0，未列出键追加末尾', () => {
    const b = [{ key: 'lost', value: 1 }, { key: 'S2', value: 2 }];
    expect(orderBuckets(b, ['S1', 'S2'])).toEqual([
      { key: 'S1', value: 0 },
      { key: 'S2', value: 2 },
      { key: 'lost', value: 1 },
    ]);
  });

  it('funnelOrder / levelOrder：稳定展示序', () => {
    expect(funnelOrder()).toEqual(['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'lost']);
    expect(levelOrder()).toEqual(['A', 'B', 'C', 'D']);
  });

  it('bucketTimeSeries：空桶补 0 保证折线连续；非法日期剔除', () => {
    const rows = [{ t: '2026-01-05T10:00:00Z' }, { t: '2026-01-07T10:00:00Z' }, { t: 'bad' }];
    expect(bucketTimeSeries(rows, (r) => r.t)).toEqual([
      { bucket: '2026-01-05', value: 1 },
      { bucket: '2026-01-06', value: 0 },
      { bucket: '2026-01-07', value: 1 },
    ]);
    expect(bucketTimeSeries([], () => null)).toEqual([]);
    // 周分桶：2026-01-05（周一）与 2026-01-08 同周
    const w = bucketTimeSeries([{ t: '2026-01-05T00:00:00Z' }, { t: '2026-01-08T00:00:00Z' }], (r) => r.t, { bucket: 'week' });
    expect(w).toEqual([{ bucket: '2026-01-05', value: 2 }]);
  });

  it('histogram：等宽末箱右闭；全等退化单箱；非有限值剔除', () => {
    const h = histogram([10, 20, 30, 40, 50], 5);
    expect(h).toHaveLength(5);
    expect(h.reduce((s, b) => s + b.count, 0)).toBe(5);
    expect(h[4]!.count).toBe(1); // 50 落末箱
    expect(histogram([7, 7, 7], 5)).toEqual([{ label: '7~7', lo: 7, hi: 7, count: 3 }]);
    expect(histogram([NaN, 1, 2], 2)).toHaveLength(2);
    expect(histogram([], 5)).toEqual([]);
  });

  it('histogramWithEdges：左闭右开边界归位；非升序边返 []', () => {
    const h = histogramWithEdges([1, 4, 10, 48, 60], [0, 4, 8, 24, 48]);
    expect(h.map((b) => b.count)).toEqual([1, 1, 1, 2]); // 1→[0,4) 4→[4,8) 10→[8,24) 48&60→末箱
    expect(histogramWithEdges([1], [4, 0])).toEqual([]);
    expect(histogramWithEdges([1], [5])).toEqual([]);
  });

  it('stageDwellStats：中位 + P90，非有限/负值不入 count', () => {
    const s = stageDwellStats({ S1: [1, 2, 3], S2: [5] });
    const s1 = s.find((r) => r.stage === 'S1')!;
    expect(s1.count).toBe(3);
    expect(s1.median).toBe(2);
    expect(s1.p90).toBeCloseTo(2.8, 4);
    const s2 = s.find((r) => r.stage === 'S2')!;
    expect(s2.median).toBe(5);
    expect(s2.p90).toBe(5);
  });

  it('channelStats：有效率截断不超 100%，leads=0 → rate null', () => {
    const c = channelStats([{ channel: 'a', leads: 10, valid: 99 }, { channel: 'b', leads: 0, valid: 0 }]);
    expect(c[0]!.valid).toBe(10);
    expect(c[0]!.validRate).toBe(1);
    expect(c[0]!.blocked).toBe(0);
    expect(c[1]!.validRate).toBeNull();
    expect(c[1]!.blockRate).toBeNull();
  });

  it('dedupMergeStats：仅 new/merge 入分母，其余 pending', () => {
    const d = dedupMergeStats(['new', 'merge', 'merge', null, 'x']);
    expect(d).toEqual({ decided: 3, merged: 2, mergeRate: 0.6667, pending: 2 });
    expect(dedupMergeStats([]).mergeRate).toBeNull();
  });

  it('ownershipFlowStats：公海/回收率 + 来源结构', () => {
    const o = ownershipFlowStats([
      { sea: 'private', ownerSource: 'assign', recycled: false, underProtection: true },
      { sea: 'public', ownerSource: null, recycled: true, underProtection: false },
      { sea: 'private', ownerSource: 'claim', recycled: false, underProtection: false },
    ]);
    expect(o.total).toBe(3);
    expect(o.publicSea).toBe(1);
    expect(o.privateSea).toBe(2);
    expect(o.publicRate).toBeCloseTo(0.3333, 4);
    expect(o.recycled).toBe(1);
    expect(o.recycleRate).toBeCloseTo(0.3333, 4);
    expect(o.underProtection).toBe(1);
    expect(o.bySource).toEqual([
      { key: 'assign', value: 1 },
      { key: 'claim', value: 1 },
      { key: 'unassigned', value: 1 },
    ]);
    expect(ownershipFlowStats([]).publicRate).toBeNull();
  });

  it('loadStats：无画像/上限≤0 → loadRate null 且不误判超载', () => {
    const l = loadStats([{ personId: 1, owned: 10 }, { personId: 2, owned: 5 }], { 1: 8 });
    expect(l[0]!.personId).toBe(1);
    expect(l[0]!.loadRate).toBe(1.25);
    expect(l[0]!.overloaded).toBe(true);
    expect(l[1]!.loadCap).toBeNull();
    expect(l[1]!.loadRate).toBeNull();
    expect(l[1]!.overloaded).toBe(false);
  });

  it('approvalLatencyStats：时效只用已决策，pending/overdue 单列', () => {
    const a = approvalLatencyStats([
      { decidedHours: 5, slaRemainingHours: null },
      { decidedHours: null, slaRemainingHours: -2 },
      { decidedHours: null, slaRemainingHours: 3 },
    ]);
    expect(a).toEqual({ total: 3, decided: 1, medianHours: 5, p90Hours: 5, pending: 2, overdue: 1 });
    expect(approvalLatencyStats([]).medianHours).toBeNull();
  });

  it('currentVsPrev：上期为 0 → deltaRate null 防除零', () => {
    expect(currentVsPrev(10, 5)).toEqual({ current: 10, previous: 5, delta: 5, deltaRate: 1 });
    expect(currentVsPrev(10, 0).deltaRate).toBeNull();
    expect(currentVsPrev(null, 5).delta).toBeNull();
  });

  it('normalizeRadar：clip [0,100]，缺值/上限非正 → 0', () => {
    expect(normalizeRadar(50, 100)).toBe(50);
    expect(normalizeRadar(150, 100)).toBe(100);
    expect(normalizeRadar(-5, 100)).toBe(0);
    expect(normalizeRadar(null, 100)).toBe(0);
    expect(normalizeRadar(50, 0)).toBe(0);
  });

  it('toPercent：比率→百分数，null 透传', () => {
    expect(toPercent(0.5)).toBe(50);
    expect(toPercent(null)).toBeNull();
    expect(toPercent(undefined)).toBeNull();
  });

  it('cumulativeReach：首档归一，首档 0 → 全 null', () => {
    expect(cumulativeReach({ S1: 10, S2: 5, S3: 2 }, ['S1', 'S2', 'S3'])).toEqual([1, 0.5, 0.2]);
    expect(cumulativeReach({ S1: 0 }, ['S1', 'S2'])).toEqual([null, null]);
  });

  it('lostReasonBuckets：自由文本归类九码，未命中 OTHER', () => {
    const r = lostReasonBuckets(['price too high', 'CERT issue', 'random', 'PRICE', null]);
    expect(r).toEqual([
      { key: 'OTHER', value: 2 },
      { key: 'PRICE', value: 2 },
      { key: 'CERT', value: 1 },
    ]);
    expect(lostReasonBuckets([])).toEqual([]);
  });
});

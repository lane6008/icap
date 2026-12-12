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

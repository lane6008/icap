import { describe, expect, it } from 'vitest';
import {
  BREAK_EVEN_ROAS,
  aggregateMarketingRoi,
  calcMediaRoiMetrics,
  emptyMediaTotals,
  extractMediaSpendRows,
  normalizeMediaPlatform,
  normalizeMonthKey,
} from './roi.js';

describe('市场媒体投放 ROI 口径', () => {
  it('ROAS / ROI / CPL / CPQL / CAC 公式准确，零分母返回 null', () => {
    const m = calcMediaRoiMetrics({
      ...emptyMediaTotals(),
      impressions: 100000,
      clicks: 2500,
      leads: 100,
      validLeads: 60,
      quotes: 30,
      won: 5,
      spend: 10000,
      revenue: 80000,
    });
    expect(m.roas).toBe(8);
    expect(m.roi).toBe(7); // (80000-10000)/10000
    expect(m.cpl).toBe(100);
    expect(m.cpql).toBeCloseTo(166.67, 2);
    expect(m.cac).toBe(2000);
    expect(m.ctr).toBe(0.025);
    expect(m.cvr).toBe(0.04);
    expect(m.validRate).toBe(0.6);
    expect(m.roasBreakevenMet).toBe(true);

    const zero = calcMediaRoiMetrics(emptyMediaTotals());
    expect(zero.roas).toBeNull();
    expect(zero.roi).toBeNull();
    expect(zero.cpl).toBeNull();
    expect(zero.roasBreakevenMet).toBeNull();
    expect(BREAK_EVEN_ROAS).toBe(4);
  });

  it('平台归一与月份解析兼容中英文写法', () => {
    expect(normalizeMediaPlatform('Meta')).toBe('Meta');
    expect(normalizeMediaPlatform('Facebook 信息流')).toBe('Meta');
    expect(normalizeMediaPlatform('instagram')).toBe('Meta');
    expect(normalizeMediaPlatform('google ads')).toBe('Google');
    expect(normalizeMediaPlatform('阿里巴巴国际站')).toBe('阿里国际站');
    expect(normalizeMonthKey('2026年11月')).toBe('2026-11');
    expect(normalizeMonthKey('2026-05-01')).toBe('2026-05');
    expect(normalizeMonthKey('无效月份')).toBeNull();
  });

  it('从中文表头外部表格抽取并支持列名别名与千分位字符串', () => {
    const rows = extractMediaSpendRows([
      { 月份: '2026-11', 媒体平台: 'facebook', 广告产品: '线索表单', 目标市场: '欧洲', 展示量: '120,000', 点击量: 3600, 询盘数: 180, 有效询盘数: 100, 报价数: 50, 赢单数: 4, '投放费用(USD)': 5400, '成交金额(USD)': 180000 },
      { 月份: '非法', 媒体平台: 'Meta', '投放费用(USD)': 999 },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.platform).toBe('Meta');
    expect(rows[0]!.impressions).toBe(120000);
    expect(rows[0]!.spend).toBe(5400);
    expect(rows[0]!.revenue).toBe(180000);
  });

  it('按窗口月份过滤、平台筛选，月度趋势保持完整近 12 个月且占比合计为 1', () => {
    const recs: ReturnType<typeof extractMediaSpendRows> = [];
    for (let m = 1; m <= 12; m++) {
      const month = `2026-${String(m).padStart(2, '0')}`;
      recs.push({ month, platform: 'Meta', product: '表单', region: '欧洲', impressions: 10000, clicks: 200, leads: 20, validLeads: 12, quotes: 6, won: 1, spend: 1000, revenue: 6000 });
      recs.push({ month, platform: 'Google', product: '搜索', region: '北美', impressions: 8000, clicks: 240, leads: 15, validLeads: 11, quotes: 6, won: 2, spend: 1500, revenue: 12000 });
    }
    const r = aggregateMarketingRoi(recs, { startMonth: '2026-11', endMonth: '2026-12', trendMonths: 12 }) as Record<string, unknown>;
    expect(r.activeMonths).toEqual(['2026-11', '2026-12']);
    expect((r.byMonth as unknown[]).length).toBe(12); // 趋势独立展示全年
    const byPlatform = r.byPlatform as { spendShare: number }[];
    expect(byPlatform).toHaveLength(2);
    expect(byPlatform.reduce((s, b) => s + b.spendShare, 0)).toBeCloseTo(1, 4);
    const kpi = r.kpi as { spend: number; revenue: number; roas: number };
    expect(kpi.spend).toBe(5000);
    expect(kpi.revenue).toBe(36000);

    const filtered = aggregateMarketingRoi(recs, { startMonth: '2026-01', endMonth: '2026-12', platform: 'google' }) as Record<string, unknown>;
    expect((filtered.byPlatform as unknown[]).length).toBe(1);
    expect((filtered.kpi as { spend: number }).spend).toBe(18000);
  });
});

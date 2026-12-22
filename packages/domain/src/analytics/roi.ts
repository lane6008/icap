// 市场渠道媒体投放 ROI 分析口径（纯函数，供 M4-01 经营总览与 M4-03 运营统计共用）。
// 数据源：外部资料库（external_bi_dataset）category='channel_cost' 且 data_kind='table' 的已导入表格，
//         不读知识库、不与 inquiry 内部事实表混算；金额统一 USD。
// 核心口径（对齐主流 B2B CRM / 广告后台）：
//   ROAS 广告支出回报 = 成交金额 / 投放费用
//   ROI 营销投资回报率 = (成交金额 - 投放费用) / 投放费用
//   保本 ROAS = 1 / 毛利率（默认按 25% 毛利率测算 → 4.0，高于保本线表示广告费可被毛利覆盖）
//   CPL 单条询盘成本 = 投放费用 / 询盘数；CPQL 有效询盘成本 = 投放费用 / 有效询盘数
//   CAC 获客成本 = 投放费用 / 赢单数；CTR = 点击量 / 展示量；CVR = 询盘数 / 点击量

export const BREAK_EVEN_GROSS_MARGIN = 0.25;
export const BREAK_EVEN_ROAS = 4;

export interface MediaTotals {
  impressions: number;
  clicks: number;
  leads: number;
  validLeads: number;
  quotes: number;
  won: number;
  spend: number;
  revenue: number;
}

export interface MediaSpendRecord extends MediaTotals {
  month: string; // YYYY-MM
  platform: string;
  product: string;
  region: string;
}

export interface MediaRoiMetrics extends MediaTotals {
  revenueNet: number; // 成交额 − 投放费用（未扣货本与税费）
  roas: number | null;
  roi: number | null;
  ctr: number | null;
  cvr: number | null;
  cpc: number | null;
  cpl: number | null;
  validRate: number | null;
  cpql: number | null;
  quoteRate: number | null;
  winRate: number | null;
  cac: number | null;
  roasBreakevenMet: boolean | null; // roas 是否达到保本参考线（分母 0 时 null）
}

export interface MediaRoiBucket extends MediaRoiMetrics {
  spendShare: number | null;
  revenueShare: number | null;
}

export interface FunnelStageView {
  key: string;
  label: string;
  value: number;
  ratioToTop: number | null;
  stepRate: number | null; // 相对上一阶段的转化率（首阶段为 null）
}

const round2 = (v: number): number => Math.round(v * 100) / 100;
const round4 = (v: number): number => Math.round(v * 10000) / 10000;
const ratio = (num: number, den: number): number | null => (den > 0 ? round4(num / den) : null);
const money = (num: number, den: number): number | null => (den > 0 ? round2(num / den) : null);

export function emptyMediaTotals(): MediaTotals {
  return { impressions: 0, clicks: 0, leads: 0, validLeads: 0, quotes: 0, won: 0, spend: 0, revenue: 0 };
}

export function addMediaTotals(a: MediaTotals, b: MediaTotals): MediaTotals {
  return {
    impressions: a.impressions + b.impressions,
    clicks: a.clicks + b.clicks,
    leads: a.leads + b.leads,
    validLeads: a.validLeads + b.validLeads,
    quotes: a.quotes + b.quotes,
    won: a.won + b.won,
    spend: round2(a.spend + b.spend),
    revenue: round2(a.revenue + b.revenue),
  };
}

export function calcMediaRoiMetrics(t: MediaTotals): MediaRoiMetrics {
  const roas = ratio(t.revenue, t.spend);
  return {
    ...t,
    revenueNet: round2(t.revenue - t.spend),
    roas,
    roi: t.spend > 0 ? round4((t.revenue - t.spend) / t.spend) : null,
    ctr: ratio(t.clicks, t.impressions),
    cvr: ratio(t.leads, t.clicks),
    cpc: money(t.spend, t.clicks),
    cpl: money(t.spend, t.leads),
    validRate: ratio(t.validLeads, t.leads),
    cpql: money(t.spend, t.validLeads),
    quoteRate: ratio(t.quotes, t.validLeads),
    winRate: ratio(t.won, t.validLeads),
    cac: money(t.spend, t.won),
    roasBreakevenMet: roas === null ? null : roas >= BREAK_EVEN_ROAS,
  };
}

function numCell(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : 0;
  const s = String(v ?? '').replace(/[,，\s$¥]/g, '');
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function pickColumn(keys: string[], exact: string[], prefix: string[] = []): string | null {
  for (const name of exact) if (keys.includes(name)) return name;
  for (const p of prefix) {
    const hit = keys.find((k) => k.startsWith(p));
    if (hit) return hit;
  }
  return null;
}

/** 归一媒体平台归属（兼容 Meta / Facebook / Instagram / WhatsApp 及常见英文渠道码写法）。 */
export function normalizeMediaPlatform(raw: string): string {
  const s = raw.trim();
  const low = s.toLowerCase();
  if (low.includes('meta') || low.includes('facebook') || low.includes('instagram') || low.includes('whatsapp')) return 'Meta';
  if (low.includes('google') || low.includes('youtube') || low.includes('goo.gl')) return 'Google';
  if (low.includes('alibaba') || s.includes('阿里国际') || s.includes('国际站')) return '阿里国际站';
  if (low.includes('linkedin') || s.includes('领英')) return 'LinkedIn';
  return s || '其他渠道';
}

export function platformLabelOf(platform: string): string {
  if (platform === 'Meta') return 'Meta（Facebook / Instagram）';
  if (platform === 'Google') return 'Google（搜索 / 展示）';
  if (platform === '阿里国际站') return '阿里国际站';
  if (platform === 'LinkedIn') return 'LinkedIn';
  return platform;
}

/** 归一月份文本为 YYYY-MM；非法返回 null。 */
export function normalizeMonthKey(raw: unknown): string | null {
  const s = String(raw ?? '').trim();
  const m = /^(\d{4})[-/年.](\d{1,2})/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12) return null;
  return `${y}-${String(mo).padStart(2, '0')}`;
}

/** 从外部资料结构化行（中文表头）抽取媒体投放记录；兼容常见 CRM/广告后台模板列名别名。 */
export function extractMediaSpendRows(rows: Record<string, unknown>[]): MediaSpendRecord[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const keys = Object.keys(rows[0] ?? {});
  const cMonth = pickColumn(keys, ['月份', '投放月份', '统计月份'], ['月份', '统计月']);
  const cPlatform = pickColumn(keys, ['媒体平台', '投放平台', '媒体渠道', '渠道', '平台'], ['媒体平台', '投放平台']);
  const cProduct = pickColumn(keys, ['广告产品', '投放产品', '投放形式', '广告类型', '投放渠道'], ['广告产品', '投放产品']);
  const cRegion = pickColumn(keys, ['目标市场', '投放区域', '目标区域', '区域', '地区'], ['目标市场', '投放区域']);
  const cImpr = pickColumn(keys, ['展示量', '曝光量', '展现量'], ['展示', '曝光', '展现']);
  const cClick = pickColumn(keys, ['点击量', '点击数'], ['点击']);
  const cLeads = pickColumn(keys, ['询盘数', '线索量', '线索数', '询盘量', '询盘数量'], ['询盘', '线索']);
  const cValid = pickColumn(keys, ['有效询盘数', '有效线索数', '有效询盘', '有效线索'], ['有效询盘', '有效线索']);
  const cQuote = pickColumn(keys, ['报价数', '报价单数', '商机数', '报价数量'], ['报价', '商机']);
  const cWon = pickColumn(keys, ['赢单数', '成交单数', '订单数', '成交客户数'], ['赢单', '成交']);
  const cSpend = pickColumn(keys, ['投放费用', '广告费用', '消耗金额', '推广费用'], ['投放费用', '广告费用', '消耗']);
  const cRev = pickColumn(keys, ['成交金额', '成交额', '订单金额', '营收金额', '营收'], ['成交金额', '成交额', '营收']);
  if (!cMonth || !cSpend) return [];

  const out: MediaSpendRecord[] = [];
  for (const r of rows) {
    const month = normalizeMonthKey(r[cMonth]);
    if (!month) continue;
    const rec: MediaSpendRecord = {
      month,
      platform: normalizeMediaPlatform(String((cPlatform ? r[cPlatform] : '') ?? '')),
      product: String((cProduct ? r[cProduct] : '') ?? '').trim() || '综合投放',
      region: String((cRegion ? r[cRegion] : '') ?? '').trim() || '未标注市场',
      impressions: cImpr ? numCell(r[cImpr]) : 0,
      clicks: cClick ? numCell(r[cClick]) : 0,
      leads: cLeads ? numCell(r[cLeads]) : 0,
      validLeads: cValid ? numCell(r[cValid]) : 0,
      quotes: cQuote ? numCell(r[cQuote]) : 0,
      won: cWon ? numCell(r[cWon]) : 0,
      spend: cSpend ? numCell(r[cSpend]) : 0,
      revenue: cRev ? numCell(r[cRev]) : 0,
    };
    if (rec.spend > 0 || rec.leads > 0) out.push(rec);
  }
  return out;
}

function toMonthIndex(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return (y ?? 0) * 12 + (m ?? 0);
}
function fromMonthIndex(idx: number): string {
  const y = Math.floor((idx - 1) / 12);
  const m = ((idx - 1) % 12) + 1;
  return `${y}-${String(m).padStart(2, '0')}`;
}

function groupBuckets<T extends { key: string }>(
  items: MediaSpendRecord[],
  keyFn: (r: MediaSpendRecord) => string,
  mapFn: (key: string, m: MediaRoiMetrics) => T,
  totalSpend: number,
  totalRevenue: number,
): (T & MediaRoiBucket)[] {
  const map = new Map<string, MediaTotals>();
  for (const r of items) {
    const k = keyFn(r);
    map.set(k, addMediaTotals(map.get(k) ?? emptyMediaTotals(), r));
  }
  return [...map.entries()]
    .map(([key, t]) => ({
      ...mapFn(key, calcMediaRoiMetrics(t)),
      ...calcMediaRoiMetrics(t),
      spendShare: totalSpend > 0 ? round4(t.spend / totalSpend) : null,
      revenueShare: totalRevenue > 0 ? round4(t.revenue / totalRevenue) : null,
    }))
    .sort((a, b) => b.spend - a.spend || a.key.localeCompare(b.key));
}

export function aggregateMarketingRoi(
  records: MediaSpendRecord[],
  opts: { startMonth: string; endMonth: string; platform?: string | null; trendMonths?: number },
): Record<string, unknown> {
  const platformFilter = opts.platform && opts.platform !== 'all' ? normalizeMediaPlatform(opts.platform) : null;
  const scoped = records.filter((r) => (platformFilter ? r.platform === platformFilter : true));
  const inWindow = scoped.filter((r) => r.month >= opts.startMonth && r.month <= opts.endMonth);

  const totals = inWindow.reduce((acc, r) => addMediaTotals(acc, r), emptyMediaTotals());
  const kpi = calcMediaRoiMetrics(totals);

  const windowMonths: string[] = [];
  const sIdx = toMonthIndex(opts.startMonth);
  const eIdx = toMonthIndex(opts.endMonth);
  for (let i = sIdx; i <= eIdx && windowMonths.length < 240; i++) windowMonths.push(fromMonthIndex(i));

  const activeMonths = [...new Set(inWindow.map((r) => r.month))].sort();
  const allMonths = [...new Set(scoped.map((r) => r.month))].sort();
  const trendCount = opts.trendMonths && opts.trendMonths > 0 ? Math.min(opts.trendMonths, 36) : 12;
  const trendMonths = allMonths.slice(-trendCount);
  const byMonth = trendMonths.map((m) => {
    const t = scoped.filter((r) => r.month === m).reduce((acc, r) => addMediaTotals(acc, r), emptyMediaTotals());
    return { month: m, ...calcMediaRoiMetrics(t) };
  });

  const byPlatform = groupBuckets(
    inWindow,
    (r) => r.platform,
    (platform) => ({ key: platform, platform, platformLabel: platformLabelOf(platform) }),
    totals.spend,
    totals.revenue,
  );
  const byProduct = groupBuckets(
    inWindow,
    (r) => `${r.platform}||${r.product}`,
    (key) => {
      const sep = key.indexOf('||');
      const platform = key.slice(0, sep);
      const product = key.slice(sep + 2);
      return { key, platform, platformLabel: platformLabelOf(platform), product, label: product };
    },
    totals.spend,
    totals.revenue,
  );
  const byRegion = groupBuckets(
    inWindow,
    (r) => r.region,
    (region) => ({ key: region, region, label: region }),
    totals.spend,
    totals.revenue,
  );

  const rawStages: { key: string; label: string; value: number; prev: number }[] = [
    { key: 'impressions', label: '展示量', value: totals.impressions, prev: 0 },
    { key: 'clicks', label: '点击量', value: totals.clicks, prev: totals.impressions },
    { key: 'leads', label: '询盘数', value: totals.leads, prev: totals.clicks },
    { key: 'validLeads', label: '有效询盘', value: totals.validLeads, prev: totals.leads },
    { key: 'quotes', label: '报价数', value: totals.quotes, prev: totals.validLeads },
    { key: 'won', label: '赢单数', value: totals.won, prev: totals.quotes },
  ];
  const funnelStages: FunnelStageView[] = rawStages.map((s, idx) => ({
    key: s.key,
    label: s.label,
    value: s.value,
    ratioToTop: ratio(s.value, totals.impressions),
    stepRate: idx === 0 ? null : ratio(s.value, s.prev),
  }));

  return {
    currency: 'USD',
    platformFilter: platformFilter ?? 'all',
    windowMonths,
    activeMonths,
    allMonths,
    rowCount: inWindow.length,
    totalRowCount: records.length,
    kpi,
    byMonth,
    byPlatform,
    byProduct,
    byRegion,
    funnel: funnelStages,
    benchmark: {
      grossMarginAssumption: BREAK_EVEN_GROSS_MARGIN,
      breakEvenRoas: BREAK_EVEN_ROAS,
      avgRoas: kpi.roas,
      avgCpl: kpi.cpl,
      avgCpql: kpi.cpql,
    },
  };
}

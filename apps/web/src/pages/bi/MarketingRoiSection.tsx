// 市场渠道投放 ROI 分析（M4-01 经营总览与 M4-03 运营统计共用）：
// 数据源为外部资料导入模块「渠道投放与费用」分类表格（接口 /analytics/marketing-roi），仅作 BI 聚合，不进知识库。
// 指标口径在 domain roi.ts 计算：ROAS、ROI、CPL、有效询盘成本、CAC 等；前端仅渲染与按平台筛选。
import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Col, Row, Select, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  AimOutlined, DollarOutlined, FundOutlined, InfoCircleOutlined, LinkOutlined,
  PercentageOutlined, RiseOutlined, TrophyOutlined,
} from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { apiGet } from '../../api.js';
import { ChartCard } from '../../bi/ChartCard.js';
import { useBiPeriod } from '../../bi/PeriodBar.js';
import { AXIS_DEFAULTS, PALETTE, fmtInt, fmtMoney, fmtPct } from '../../bi/theme.js';

type Option = Record<string, unknown>;

interface RoiBucket {
  key: string;
  spend: number;
  revenue: number;
  revenueNet: number;
  impressions: number;
  clicks: number;
  leads: number;
  validLeads: number;
  quotes: number;
  won: number;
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
  roasBreakevenMet: boolean | null;
  spendShare: number | null;
  revenueShare: number | null;
}

interface PlatformBucket extends RoiBucket {
  platform: string;
  platformLabel: string;
}

interface ProductBucket extends RoiBucket {
  platform: string;
  platformLabel: string;
  product: string;
  label: string;
}

interface MonthBucket extends RoiBucket {
  month: string;
}

interface FunnelStage {
  key: string;
  label: string;
  value: number;
  ratioToTop: number | null;
  stepRate: number | null;
}

interface RoiData {
  sinceDays: number;
  activeMonths: string[];
  windowMonths: string[];
  rowCount: number;
  totalRowCount: number;
  kpi: RoiBucket;
  byMonth: MonthBucket[];
  byPlatform: PlatformBucket[];
  byProduct: ProductBucket[];
  funnel: FunnelStage[];
  benchmark: { grossMarginAssumption: number; breakEvenRoas: number; avgRoas: number | null; avgCpl: number | null; avgCpql: number | null };
  source: { datasetCount: number; datasetNames: string[]; windowStart: string; windowEnd: string };
}

const PLATFORM_COLOR: Record<string, string> = {
  Meta: '#1677ff',
  Google: '#13c2c2',
  阿里国际站: '#fa8c16',
  LinkedIn: '#722ed1',
};

const PLATFORM_FILTER_OPTIONS = [
  { value: 'all', label: '全部媒体平台' },
  { value: 'Meta', label: 'Meta（Facebook / Instagram / WhatsApp）' },
  { value: 'Google', label: 'Google（搜索 / 效果最大化 / YouTube）' },
  { value: '阿里国际站', label: '阿里国际站（直通车 / 顶展 / 问鼎）' },
  { value: 'LinkedIn', label: 'LinkedIn（决策者 / 展会定向）' },
];

function platformColor(p: string, idx = 0): string {
  return PLATFORM_COLOR[p] ?? PALETTE[idx % PALETTE.length] ?? '#1677ff';
}

function fmtUsd(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return v.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function fmtRoas(v: number | null | undefined): string {
  return v === null || v === undefined ? '—' : `${v.toFixed(2)} 倍`;
}

function fmtRoi(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;
}

function fmtAxisUsd(v: number): string {
  return fmtMoney(v);
}

const SHORT_MONTH = (m: string) => `${Number(m.slice(5, 7))}月`;

export function MarketingRoiSection() {
  const sinceDays = useBiPeriod();
  const [platform, setPlatform] = useState<string>('all');

  const q = useQuery({
    queryKey: ['bi', 'marketing-roi', sinceDays, platform],
    queryFn: () => apiGet<RoiData>('/analytics/marketing-roi', { sinceDays, platform: platform === 'all' ? undefined : platform }),
    retry: false,
    staleTime: 30_000,
  });
  const d = q.data;
  const hasData = Boolean(d && d.source.datasetCount > 0 && d.kpi.spend > 0);

  const kpiCards = useMemo<Array<{ key: string; label: string; icon: ReactNode; color: string; bg: string; value: string; unit?: string; tag?: ReactNode; footer: ReactNode; hint: string }>>(() => {
    if (!d || !hasData) return [];
    const k = d.kpi;
    const be = d.benchmark.breakEvenRoas;
    const met = k.roasBreakevenMet;
    return [
      {
        key: 'spend',
        label: '投放总费用（美元）',
        icon: <DollarOutlined />,
        color: '#1677ff',
        bg: '#e6f4ff',
        value: fmtMoney(k.spend),
        footer: <>有效询盘 {fmtInt(k.validLeads)} 条 · 赢单 {fmtInt(k.won)} 单</>,
        hint: '统计窗口内已导入渠道投放表的投放费用合计',
      },
      {
        key: 'revenue',
        label: '归因成交金额（美元）',
        icon: <RiseOutlined />,
        color: '#13c2c2',
        bg: '#e6fffb',
        value: fmtMoney(k.revenue),
        footer: <>投入产出净额 {fmtMoney(k.revenueNet)} 美元</>,
        hint: '外部投放表归因的成交金额合计（首单试单口径）；投入产出净额未扣货本与税费',
      },
      {
        key: 'roas',
        label: '广告支出回报（ROAS）',
        icon: <FundOutlined />,
        color: met === null ? '#595959' : met ? '#52c41a' : '#fa8c16',
        bg: met ? '#f6ffed' : '#fffbe6',
        value: k.roas === null ? '—' : `${k.roas.toFixed(2)}`,
        unit: '倍',
        tag: met === null ? null : <Tag color={met ? 'green' : 'orange'} style={{ marginInlineEnd: 0 }}>{met ? '覆盖保本线' : '低于保本线'}</Tag>,
        footer: <>保本参考线 {be.toFixed(2)} 倍（按毛利率 {Math.round(d.benchmark.grossMarginAssumption * 100)}% 测算）</>,
        hint: 'ROAS = 成交金额 ÷ 投放费用；保本 ROAS = 1 ÷ 毛利率',
      },
      {
        key: 'roi',
        label: '营销投资回报率（ROI）',
        icon: <PercentageOutlined />,
        color: k.roi !== null && k.roi >= 0 ? '#52c41a' : '#ff4d4f',
        bg: '#f6ffed',
        value: k.roi === null ? '—' : `${k.roi >= 0 ? '+' : ''}${(k.roi * 100).toFixed(1)}`,
        unit: '%',
        footer: <>（成交金额 − 投放费用）÷ 投放费用</>,
        hint: '收入口径投资回报率，未扣除货物成本与关税运营费用，实际净毛利回报请结合财务 ERP 毛利口径',
      },
      {
        key: 'cpql',
        label: '有效询盘成本',
        icon: <AimOutlined />,
        color: '#722ed1',
        bg: '#f9f0ff',
        value: fmtUsd(k.cpql),
        unit: '美元',
        footer: <>单条询盘成本 {fmtUsd(k.cpl)} 美元 · 有效率 {fmtPct(k.validRate)}</>,
        hint: '有效询盘成本 = 投放费用 ÷ 有效询盘数；较单条询盘成本更贴合 B2B 询盘质量',
      },
      {
        key: 'cac',
        label: '单均获客成本（CAC）',
        icon: <TrophyOutlined />,
        color: '#eb2f96',
        bg: '#fff0f6',
        value: k.cac === null ? '—' : k.cac.toLocaleString('zh-CN', { maximumFractionDigits: 0 }),
        unit: '美元',
        footer: <>有效询盘赢单率 {fmtPct(k.winRate)} · 点击率 {fmtPct(k.ctr)}</>,
        hint: '获客成本 = 投放费用 ÷ 赢单数（按首单客户数口径）',
      },
    ];
  }, [d, hasData]);

  const trendOption = useMemo<Option | null>(() => {
    const ms = d?.byMonth;
    if (!ms?.length || !d || !hasData) return null;
    const be = d.benchmark.breakEvenRoas;
    return {
      color: ['#91caff', '#1677ff', '#fa8c16'],
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: { dataIndex: number }[]) => {
          const m = ms[params[0]?.dataIndex ?? 0];
          if (!m) return '';
          return `<div style="font-weight:600;margin-bottom:4px">${m.month}</div>`
            + `<div>投放费用：$${fmtUsd(m.spend, 0)}</div>`
            + `<div>归因成交额：$${fmtUsd(m.revenue, 0)}</div>`
            + `<div>ROAS：${fmtRoas(m.roas)}　ROI：${fmtRoi(m.roi)}</div>`
            + `<div>询盘：${fmtInt(m.leads)} 条 · 赢单：${fmtInt(m.won)} 单</div>`;
        },
      },
      legend: { top: 0, textStyle: { fontSize: 12 } },
      grid: { left: 16, right: 16, top: 38, bottom: 28, containLabel: true },
      xAxis: { type: 'category', data: ms.map((m) => SHORT_MONTH(m.month)), ...AXIS_DEFAULTS },
      yAxis: [
        { type: 'value', name: '美元', nameTextStyle: { color: '#8c8c8c', fontSize: 11 }, axisLabel: { formatter: fmtAxisUsd, fontSize: 11, color: '#8c8c8c' }, splitLine: { lineStyle: { color: '#f0f0f0' } } },
        { type: 'value', name: 'ROAS（倍）', min: 0, nameTextStyle: { color: '#fa8c16', fontSize: 11 }, axisLabel: { fontSize: 11, color: '#fa8c16' }, splitLine: { show: false } },
      ],
      series: [
        { name: '投放费用', type: 'bar', barMaxWidth: 18, itemStyle: { color: '#91caff', borderRadius: [3, 3, 0, 0] }, data: ms.map((m) => m.spend) },
        { name: '归因成交额', type: 'bar', barMaxWidth: 18, itemStyle: { color: '#1677ff', borderRadius: [3, 3, 0, 0] }, data: ms.map((m) => m.revenue) },
        {
          name: 'ROAS（倍）',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          symbolSize: 7,
          lineStyle: { width: 3, color: '#fa8c16' },
          itemStyle: { color: '#fa8c16', borderColor: '#fff', borderWidth: 1 },
          data: ms.map((m) => m.roas),
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { color: '#52c41a', type: 'dashed', width: 1.5 },
            label: { formatter: `保本参考线 ${be}`, color: '#389e0d', fontSize: 11, position: 'insideEndTop' },
            data: [{ yAxis: be }],
          },
        },
      ],
    };
  }, [d, hasData]);

  const shareOption = useMemo<Option | null>(() => {
    const ps = d?.byPlatform.filter((p) => p.spend > 0) ?? [];
    if (!ps.length || !hasData) return null;
    return {
      tooltip: {
        trigger: 'item',
        formatter: (p: { seriesIndex: number; name: string; value: number; percent: number }) =>
          `${p.name}<br/>${p.seriesIndex === 0 ? '投放预算' : '成交金额'}：$${fmtUsd(p.value, 0)}（占比 ${p.percent}%）`,
      },
      legend: { type: 'scroll', bottom: 0, textStyle: { fontSize: 11 } },
      title: {
        text: '内环预算\n外环成交',
        left: 'center',
        top: '39%',
        textStyle: { fontSize: 12, color: '#8c8c8c', fontWeight: 'normal', lineHeight: 18 },
      },
      series: [
        {
          name: '预算份额',
          type: 'pie',
          radius: ['27%', '44%'],
          center: ['50%', '44%'],
          itemStyle: { borderColor: '#fff', borderWidth: 2, borderRadius: 3 },
          label: { show: false },
          data: ps.map((p, i) => ({ name: p.platformLabel, value: p.spend, itemStyle: { color: platformColor(p.platform, i) } })),
        },
        {
          name: '成交份额',
          type: 'pie',
          radius: ['53%', '71%'],
          center: ['50%', '44%'],
          itemStyle: { borderColor: '#fff', borderWidth: 2, borderRadius: 3 },
          label: { fontSize: 11, color: '#595959', formatter: (p: { percent: number }) => `${p.percent.toFixed(1)}%` },
          data: ps.map((p, i) => ({ name: p.platformLabel, value: p.revenue, itemStyle: { color: platformColor(p.platform, i), opacity: 0.88 } })),
        },
      ],
    };
  }, [d, hasData]);

  const quadrantOption = useMemo<Option | null>(() => {
    const items = d?.byProduct.filter((p) => p.spend > 0 && p.cpql !== null && p.roas !== null) ?? [];
    if (!items.length || !d || !hasData) return null;
    const be = d.benchmark.breakEvenRoas;
    const splitX = d.benchmark.avgCpql ?? 80;
    const maxX = Math.max(splitX, ...items.map((p) => p.cpql ?? 0)) * 1.3;
    const maxY = Math.max(be, ...items.map((p) => p.roas ?? 0)) * 1.25;
    const maxSpend = Math.max(...items.map((p) => p.spend), 1);
    const platforms = [...new Set(items.map((p) => p.platform))];

    const helperSeries: Option = {
      name: '__quadrant_ref',
      type: 'line',
      data: [],
      silent: true,
      markArea: {
        silent: true,
        data: [
          [{ name: '明星放量区', coord: [0, be], label: { position: 'insideTopLeft', fontSize: 11, color: '#389e0d' }, itemStyle: { color: 'rgba(82,196,26,0.07)' } }, { coord: [splitX, maxY] }],
          [{ name: '优质控本区', coord: [splitX, be], label: { position: 'insideTopRight', fontSize: 11, color: '#1677ff' }, itemStyle: { color: 'rgba(22,119,255,0.05)' } }, { coord: [maxX, maxY] }],
          [{ name: '潜力培育区', coord: [0, 0], label: { position: 'insideBottomLeft', fontSize: 11, color: '#d48806' }, itemStyle: { color: 'rgba(250,173,20,0.06)' } }, { coord: [splitX, be] }],
          [{ name: '收缩优化区', coord: [splitX, 0], label: { position: 'insideBottomRight', fontSize: 11, color: '#cf1322' }, itemStyle: { color: 'rgba(255,77,79,0.05)' } }, { coord: [maxX, be] }],
        ],
      },
      markLine: {
        silent: true,
        symbol: 'none',
        lineStyle: { type: 'dashed', color: '#8c8c8c', width: 1 },
        data: [
          { xAxis: splitX, label: { formatter: `均值 ${fmtUsd(splitX, 0)}`, fontSize: 10, color: '#8c8c8c', position: 'end' } },
          { yAxis: be, label: { formatter: `保本线 ${be}`, fontSize: 10, color: '#52c41a', position: 'end' } },
        ],
      },
    };

    return {
      tooltip: {
        trigger: 'item',
        formatter: (p: { data: { raw?: ProductBucket } }) => {
          const r = p.data.raw;
          if (!r) return '';
          return `<div style="font-weight:600;margin-bottom:4px">${r.platformLabel ?? r.platform} · ${r.product}</div>`
            + `<div>投放费用：$${fmtUsd(r.spend, 0)}（占比 ${fmtPct(r.spendShare)}）</div>`
            + `<div>成交金额：$${fmtUsd(r.revenue, 0)}　ROAS：${fmtRoas(r.roas)}</div>`
            + `<div>有效询盘成本：$${fmtUsd(r.cpql)}　ROI：${fmtRoi(r.roi)}</div>`;
        },
      },
      legend: { top: 0, type: 'scroll', data: platforms.map((p) => items.find((x) => x.platform === p)?.platformLabel ?? p), textStyle: { fontSize: 11 } },
      grid: { left: 20, right: 24, top: 42, bottom: 40, containLabel: true },
      xAxis: { type: 'value', name: '有效询盘成本（美元，左低右高）', nameLocation: 'middle', nameGap: 28, min: 0, max: maxX, nameTextStyle: { fontSize: 11, color: '#595959' }, axisLabel: { fontSize: 11, color: '#8c8c8c' }, splitLine: { show: false } },
      yAxis: { type: 'value', name: 'ROAS（倍）', min: 0, max: maxY, nameTextStyle: { fontSize: 11, color: '#595959' }, axisLabel: { fontSize: 11, color: '#8c8c8c' }, splitLine: { lineStyle: { color: '#f5f5f5' } } },
      series: [
        helperSeries,
        ...platforms.map((plat, i) => ({
          name: items.find((x) => x.platform === plat)?.platformLabel ?? plat,
          type: 'scatter',
          itemStyle: { color: platformColor(plat, i), opacity: 0.86, shadowBlur: 6, shadowColor: 'rgba(0,0,0,0.08)' },
          symbolSize: (val: number[]) => 18 + Math.sqrt((val[2] ?? 1) / maxSpend) * 36,
          label: { show: true, position: 'top', fontSize: 10, color: '#595959', formatter: (p: { data: { shortName: string } }) => p.data.shortName },
          labelLayout: { hideOverlap: true },
          data: items.filter((p) => p.platform === plat).map((p) => ({
            name: p.product,
            shortName: p.product.replace(/ 广告$/, '').replace(/广告$/, ''),
            value: [p.cpql, p.roas, p.spend],
            raw: p,
          })),
        })),
      ],
    };
  }, [d, hasData]);

  const productRows = useMemo(() => (d?.byProduct ?? []) as unknown as Record<string, unknown>[], [d]);

  const tableColumns: ColumnsType<ProductBucket> = [
    {
      title: '媒体平台', dataIndex: 'platformLabel', width: 195, fixed: 'left',
      render: (v: string, r: ProductBucket) => (
        <span>
          <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 4, background: platformColor(r.platform), marginRight: 6 }} />
          {v}
        </span>
      ),
    },
    { title: '广告产品', dataIndex: 'product', width: 168, fixed: 'left' as const },
    {
      title: '投放费用（美元）', dataIndex: 'spend', width: 160, align: 'right' as const,
      sorter: (a: ProductBucket, b: ProductBucket) => a.spend - b.spend, defaultSortOrder: 'descend' as const,
      render: (v: number, r: ProductBucket) => (
        <div>
          <div style={{ fontWeight: 600 }}>{fmtUsd(v, 0)}</div>
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>预算占比 {fmtPct(r.spendShare)}</Typography.Text>
        </div>
      ),
    },
    {
      title: '成交金额（美元）', dataIndex: 'revenue', width: 160, align: 'right' as const,
      sorter: (a: ProductBucket, b: ProductBucket) => a.revenue - b.revenue,
      render: (v: number, r: ProductBucket) => (
        <div>
          <div style={{ fontWeight: 600 }}>{fmtUsd(v, 0)}</div>
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>成交占比 {fmtPct(r.revenueShare)}</Typography.Text>
        </div>
      ),
    },
    { title: '询盘数', dataIndex: 'leads', width: 90, align: 'right' as const, sorter: (a: ProductBucket, b: ProductBucket) => a.leads - b.leads, render: (v: number) => fmtInt(v) },
    { title: '有效询盘率', dataIndex: 'validRate', width: 110, align: 'right' as const, sorter: (a: ProductBucket, b: ProductBucket) => (a.validRate ?? 0) - (b.validRate ?? 0), render: (v: number | null) => fmtPct(v) },
    { title: '询盘成本 CPL', dataIndex: 'cpl', width: 122, align: 'right' as const, sorter: (a: ProductBucket, b: ProductBucket) => (a.cpl ?? 0) - (b.cpl ?? 0), render: (v: number | null) => `$${fmtUsd(v)}` },
    { title: '有效询盘成本', dataIndex: 'cpql', width: 118, align: 'right' as const, sorter: (a: ProductBucket, b: ProductBucket) => (a.cpql ?? 0) - (b.cpql ?? 0), render: (v: number | null) => `$${fmtUsd(v)}` },
    { title: '赢单数', dataIndex: 'won', width: 86, align: 'right' as const, sorter: (a: ProductBucket, b: ProductBucket) => a.won - b.won, render: (v: number) => fmtInt(v) },
    { title: '获客成本 CAC', dataIndex: 'cac', width: 128, align: 'right' as const, sorter: (a: ProductBucket, b: ProductBucket) => (a.cac ?? 0) - (b.cac ?? 0), render: (v: number | null) => (v === null ? '—' : `$${fmtUsd(v, 0)}`) },
    {
      title: 'ROAS', dataIndex: 'roas', width: 112, align: 'right' as const,
      sorter: (a: ProductBucket, b: ProductBucket) => (a.roas ?? 0) - (b.roas ?? 0),
      render: (v: number | null, r: ProductBucket) => (
        <Tag color={r.roasBreakevenMet === null ? 'default' : r.roasBreakevenMet ? 'green' : 'orange'} style={{ marginInlineEnd: 0, fontVariantNumeric: 'tabular-nums' }}>
          {fmtRoas(v)}
        </Tag>
      ),
    },
    {
      title: 'ROI', dataIndex: 'roi', width: 110, align: 'right' as const,
      sorter: (a: ProductBucket, b: ProductBucket) => (a.roi ?? 0) - (b.roi ?? 0),
      render: (v: number | null) => <Typography.Text strong style={{ color: v !== null && v >= 0 ? '#389e0d' : '#cf1322' }}>{fmtRoi(v)}</Typography.Text>,
    },
  ];

  return (
    <div style={{ marginTop: 24 }}>
      <Card
        size="small"
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ display: 'inline-block', width: 4, height: 18, borderRadius: 2, background: 'linear-gradient(180deg, #1677ff, #69b1ff)' }} />
            <span style={{ fontSize: 15, fontWeight: 600 }}>市场媒体投放 ROI 分析</span>
            <Tag color="geekblue" style={{ marginInlineEnd: 0 }}>外部资料库 · 渠道投放数据</Tag>
          </div>
        }
        extra={
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <Select
              size="small"
              style={{ width: 285, maxWidth: '60vw' }}
              value={platform}
              onChange={setPlatform}
              options={PLATFORM_FILTER_OPTIONS}
              disabled={!hasData && !q.isLoading}
            />
            <Link to="/app/M4/external-import">
              <Button size="small" type="link" icon={<LinkOutlined />} style={{ paddingInline: 0 }}>
                管理投放资料
              </Button>
            </Link>
          </div>
        }
      >
        {q.isError ? (
          <Alert type="error" showIcon message="加载市场投放 ROI 数据失败" description={(q.error as Error)?.message ?? '请稍后重试'} />
        ) : !q.isLoading && !hasData ? (
          <div style={{ padding: '24px 0', textAlign: 'center' }}>
            <Typography.Paragraph type="secondary" style={{ fontSize: 13 }}>
              尚未在外部资料库中导入「渠道投放与费用」分类的可解析表格，或所选筛选条件下无投放数据。
            </Typography.Paragraph>
            <Link to="/app/M4/external-import">
              <Button type="primary" size="small">前往导入外部资料</Button>
            </Link>
          </div>
        ) : (
          <>
            <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 4, marginBottom: 12 }}>
              数据来源：外部资料导入模块「渠道投放与费用」分类表格（当前生效 {d?.source.datasetCount ?? 0} 份），仅供 BI 统计调用，不纳入知识库。
              统计窗口 {d?.source.windowStart ?? ''} 至 {d?.source.windowEnd ?? ''}，覆盖投放月份：{d?.activeMonths.length ? d.activeMonths.join('、') : '—'}（按自然月归集，当月进行中月份为月内累计口径）；
              金额币种统一为美元（USD）。
            </Typography.Paragraph>

            <Row gutter={[12, 12]}>
              {kpiCards.map((c) => (
                <Col key={c.key} xs={12} sm={12} md={8} xl={4}>
                  <Card size="small" styles={{ body: { padding: '12px 14px', minHeight: 118 } }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {c.label}
                        <Tooltip title={c.hint}>
                          <InfoCircleOutlined style={{ marginLeft: 4, color: '#bfbfbf' }} />
                        </Tooltip>
                      </Typography.Text>
                      <span style={{ width: 26, height: 26, borderRadius: 6, background: c.bg, color: c.color, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        {c.icon}
                      </span>
                    </div>
                    <div style={{ marginTop: 8, display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 22, fontWeight: 700, color: c.key === 'roas' || c.key === 'roi' ? c.color : '#1f2329', fontVariantNumeric: 'tabular-nums' }}>{c.value}</span>
                      {c.unit ? <span style={{ fontSize: 12, color: '#8c8c8c' }}>{c.unit}</span> : null}
                      {c.tag ?? null}
                    </div>
                    <div style={{ marginTop: 8, fontSize: 11, color: '#8c8c8c', lineHeight: 1.4 }}>{c.footer}</div>
                  </Card>
                </Col>
              ))}
            </Row>

            <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
              <Col xs={24} xl={14}>
                <ChartCard
                  title="月度投放费用 · 成交金额与 ROAS 趋势"
                  note="展示投放表内近 12 个自然月投入产出走势（不受上方天数筛选截断）；虚线为保本 ROAS 参考线（毛利率 25% 口径）"
                  option={trendOption}
                  loading={q.isLoading}
                  height={320}
                />
              </Col>
              <Col xs={24} xl={10}>
                <ChartCard
                  title="媒体平台预算份额 vs 成交份额"
                  note="内环为投放预算占比、外环为归因成交额占比；外环占比高于内环表示单位预算产出更高"
                  option={shareOption}
                  loading={q.isLoading}
                  height={320}
                />
              </Col>
              <Col xs={24} xl={13}>
                <ChartCard
                  title="广告产品效益四象限矩阵"
                  note="横轴为有效询盘成本（左低成本、右高成本），纵轴为 ROAS；气泡大小代表投放费用，色块代表所属媒体平台"
                  option={quadrantOption}
                  loading={q.isLoading}
                  height={360}
                />
              </Col>
              <Col xs={24} xl={11}>
                <ChartCard
                  title="广告投放全链路转化漏斗"
                  note="展示 → 点击 → 询盘 → 有效询盘 → 报价 → 赢单 的分步转化效率（统计窗口内汇总）"
                  loading={q.isLoading}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '2px 4px' }}>
                    {(d?.funnel ?? []).map((s, idx, arr) => {
                      const widths = [100, 88, 76, 64, 53, 42];
                      const w = widths[idx] ?? 40;
                      const colors = ['#e6f4ff', '#d6e4ff', '#bae0ff', '#91caff', '#69b1ff', '#4096ff'];
                      const textColors = ['#1f2329', '#1f2329', '#1f2329', '#003a8c', '#002c6b', '#ffffff'];
                      const unit = idx <= 1 ? ' 次' : idx <= 3 ? ' 条' : ' 单';
                      const amountText = (idx <= 1 ? fmtMoney(s.value) : fmtInt(s.value)) + unit;
                      return (
                        <div key={s.key}>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 150px', alignItems: 'center', gap: 12 }}>
                            <div style={{ display: 'flex', justifyContent: 'center' }}>
                              <Tooltip title={`${s.label}：${fmtInt(s.value)}`}>
                                <div
                                  style={{
                                    width: `${w}%`,
                                    background: colors[idx],
                                    color: textColors[idx],
                                    borderRadius: 6,
                                    padding: '7px 12px',
                                    textAlign: 'center',
                                    fontSize: 12,
                                    fontWeight: 500,
                                    whiteSpace: 'nowrap',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                  }}
                                >
                                  {s.label}：{amountText}
                                </div>
                              </Tooltip>
                            </div>
                            <div style={{ fontSize: 11, color: '#595959', whiteSpace: 'nowrap' }}>
                              {s.stepRate === null ? (
                                <Typography.Text type="secondary" style={{ fontSize: 11 }}>漏斗入口</Typography.Text>
                              ) : (
                                <>较上步转化 <strong style={{ color: '#1677ff' }}>{fmtPct(s.stepRate)}</strong></>
                              )}
                            </div>
                          </div>
                          {idx < arr.length - 1 ? <div style={{ height: 2 }} /> : null}
                        </div>
                      );
                    })}
                  </div>
                </ChartCard>
              </Col>
            </Row>

            <div style={{ marginTop: 16 }}>
              <ChartCard
                title="广告产品投放效益明细表"
                note="点击列头可排序；ROAS 标签绿色表示达到保本参考线（4.0 倍）、橙色表示低于保本线；金额单位均为美元"
              >
                <Table<ProductBucket>
                  size="small"
                  rowKey="key"
                  loading={q.isLoading}
                  dataSource={d?.byProduct ?? []}
                  columns={tableColumns}
                  scroll={{ x: 1500 }}
                  pagination={false}
                  summary={() => {
                    const k = d?.kpi;
                    if (!k) return null;
                    return (
                      <Table.Summary.Row style={{ background: '#fafafa', fontWeight: 600 }}>
                        <Table.Summary.Cell index={0} colSpan={2}>合计（加权口径）</Table.Summary.Cell>
                        <Table.Summary.Cell index={2} align="right">{fmtUsd(k.spend, 0)}</Table.Summary.Cell>
                        <Table.Summary.Cell index={3} align="right">{fmtUsd(k.revenue, 0)}</Table.Summary.Cell>
                        <Table.Summary.Cell index={4} align="right">{fmtInt(k.leads)}</Table.Summary.Cell>
                        <Table.Summary.Cell index={5} align="right">{fmtPct(k.validRate)}</Table.Summary.Cell>
                        <Table.Summary.Cell index={6} align="right">${fmtUsd(k.cpl)}</Table.Summary.Cell>
                        <Table.Summary.Cell index={7} align="right">${fmtUsd(k.cpql)}</Table.Summary.Cell>
                        <Table.Summary.Cell index={8} align="right">{fmtInt(k.won)}</Table.Summary.Cell>
                        <Table.Summary.Cell index={9} align="right">{k.cac === null ? '—' : `$${fmtUsd(k.cac, 0)}`}</Table.Summary.Cell>
                        <Table.Summary.Cell index={10} align="right">{fmtRoas(k.roas)}</Table.Summary.Cell>
                        <Table.Summary.Cell index={11} align="right">{fmtRoi(k.roi)}</Table.Summary.Cell>
                      </Table.Summary.Row>
                    );
                  }}
                />
                <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 12, marginBottom: 0 }}>
                  口径说明：ROAS = 成交金额 ÷ 投放费用；ROI =（成交金额 − 投放费用）÷ 投放费用（未扣货本与运营费用）；CPL = 投放费用 ÷ 询盘数；
                  有效询盘成本 = 投放费用 ÷ 有效询盘数；CAC = 投放费用 ÷ 赢单数。保本 ROAS 参考线按行业常见出口毛利率 {Math.round((d?.benchmark.grossMarginAssumption ?? 0.25) * 100)}% 测算（1 ÷ 25% = 4.0 倍），实际盈利请以财务毛利口径为准。
                </Typography.Paragraph>
                {productRows.length === 0 ? <Typography.Text type="secondary">当前筛选周期内无汇总记录。</Typography.Text> : null}
              </ChartCard>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

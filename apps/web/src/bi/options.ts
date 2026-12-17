// 图表 option 构造器：把 api 返回的「图表就绪结构」映射为 ECharts option。前端不做口径运算，仅渲染。
// 类目名一律走 dimLabel（中文），tooltip/legend 默认中文，数字走 theme 格式化。
import { dimLabel } from '../pages/ops/labels.js';
import { AXIS_DEFAULTS, PALETTE, fmtInt, fmtMoney, fmtNum, fmtPct } from './theme.js';

type Option = Record<string, unknown>;

const TOOLTIP = { trigger: 'axis', axisPointer: { type: 'shadow' } } as const;
const TOOLTIP_ITEM = { trigger: 'item' } as const;

export interface Bucket {
  key: string;
  value: number;
}

/** 类目柱状/条形（可横向、堆叠、双值）。`xLabel` 用于把类目 key 转中文。 */
export function barOption(
  buckets: Bucket[],
  opts: { horizontal?: boolean; color?: string; showPct?: boolean; max?: number; label?: string } = {},
): Option {
  const cats = buckets.map((b) => dimLabel(b.key));
  const data = buckets.map((b) => b.value);
  const catAxis = { type: 'category', data: cats, ...AXIS_DEFAULTS };
  const valAxis = { type: 'value', ...AXIS_DEFAULTS };
  return {
    color: opts.color ? [opts.color] : PALETTE,
    tooltip: { ...TOOLTIP, valueFormatter: (v: number) => (opts.showPct ? fmtPct(v) : fmtInt(v)) },
    grid: { left: opts.horizontal ? 80 : 48, right: 24, top: 24, bottom: 32, containLabel: true },
    xAxis: opts.horizontal ? valAxis : catAxis,
    yAxis: opts.horizontal ? { ...catAxis, inverse: true } : valAxis,
    series: [
      {
        name: opts.label ?? '数量',
        type: 'bar',
        data,
        barMaxWidth: 32,
        itemStyle: { borderRadius: opts.horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0] },
        label: { show: true, position: opts.horizontal ? 'right' : 'top', fontSize: 11, color: '#595959' },
      },
    ],
  };
}

/** 多系列柱/折线混合：series 项自带 type/x 索引由 xs 对齐。 */
export function multiSeriesBarOption(
  xs: string[],
  series: { name: string; type: 'bar' | 'line'; data: (number | null)[]; yAxisIndex?: number; color?: string; stack?: string }[],
  opts: { dualAxis?: boolean; valueAxisFormatter?: (v: number) => string } = {},
): Option {
  const valAxisBase = { type: 'value', ...AXIS_DEFAULTS };
  return {
    color: PALETTE,
    tooltip: TOOLTIP,
    legend: { top: 0, textStyle: { fontSize: 12 } },
    grid: { left: 48, right: opts.dualAxis ? 52 : 24, top: 36, bottom: 40, containLabel: true },
    xAxis: { type: 'category', data: xs.map((x) => dimLabel(x)), ...AXIS_DEFAULTS },
    yAxis: opts.dualAxis ? [valAxisBase, { ...valAxisBase, splitLine: { show: false } }] : valAxisBase,
    series: series.map((s) => ({
      name: s.name,
      type: s.type,
      yAxisIndex: s.yAxisIndex ?? 0,
      stack: s.stack,
      smooth: s.type === 'line',
      symbol: 'circle',
      symbolSize: 6,
      itemStyle: s.color ? { color: s.color } : undefined,
      data: s.data,
    })),
  };
}

/** 时间折线/堆叠面积：points 为 [{bucket,value}]，可多组按对齐的 bucket 序列。 */
export function timeLineOption(
  series: { name: string; points: { bucket: string; value: number }[]; area?: boolean }[],
  opts: { xLabel?: string } = {},
): Option {
  // 以最长序列的 bucket 为 x 轴，其余按 bucket 对齐补 null
  const base = series.reduce((m, s) => (s.points.length > m.length ? s.points : m), [] as { bucket: string; value: number }[]);
  const xs = base.map((p) => p.bucket);
  return {
    color: PALETTE,
    tooltip: { trigger: 'axis', valueFormatter: (v: number) => fmtInt(v) },
    legend: { top: 0, textStyle: { fontSize: 12 } },
    grid: { left: 48, right: 24, top: 36, bottom: 40, containLabel: true },
    xAxis: { type: 'category', boundaryGap: false, data: xs, name: opts.xLabel, ...AXIS_DEFAULTS },
    yAxis: { type: 'value', ...AXIS_DEFAULTS },
    series: series.map((s) => {
      const map = new Map(s.points.map((p) => [p.bucket, p.value]));
      return {
        name: s.name,
        type: 'line',
        smooth: true,
        showSymbol: s.points.length <= 2,
        symbolSize: 6,
        areaStyle: s.area ? { opacity: 0.25 } : undefined,
        data: xs.map((x) => map.get(x) ?? 0),
      };
    }),
  };
}

/** 饼 / 环形 / 玫瑰。data 为桶，name 走 dimLabel。 */
export function pieOption(
  buckets: Bucket[],
  opts: { ring?: boolean; rose?: boolean; formatter?: (name: string, value: number, total: number) => string } = {},
): Option {
  const total = buckets.reduce((s, b) => s + b.value, 0);
  return {
    color: PALETTE,
    tooltip: {
      ...TOOLTIP_ITEM,
      formatter: (p: { name: string; value: number }) =>
        opts.formatter
          ? opts.formatter(p.name, p.value, total)
          : `${p.name}：${fmtInt(p.value)}（${total ? ((p.value / total) * 100).toFixed(1) : '0'}%）`,
    },
    legend: { type: 'scroll', bottom: 0, textStyle: { fontSize: 12 } },
    series: [
      {
        type: 'pie',
        radius: opts.rose ? ['18%', '70%'] : opts.ring ? ['45%', '70%'] : '68%',
        center: ['50%', '46%'],
        roseType: opts.rose ? 'area' : undefined,
        avoidLabelOverlap: true,
        itemStyle: { borderRadius: 4, borderColor: '#fff', borderWidth: 1 },
        label: { fontSize: 11, formatter: '{b}\n{d}%' },
        data: buckets.map((b) => ({ name: dimLabel(b.key), value: b.value })),
      },
    ],
  };
}

/** 漏斗图：data 为桶（按业务序），label 显示中文 + 值。 */
export function funnelOption(buckets: Bucket[], opts: { color?: string } = {}): Option {
  return {
    color: opts.color ? [opts.color] : PALETTE,
    tooltip: { ...TOOLTIP_ITEM, formatter: (p: { name: string; value: number }) => `${p.name}：${fmtInt(p.value)}` },
    legend: { top: 0, textStyle: { fontSize: 12 } },
    series: [
      {
        type: 'funnel',
        left: '8%',
        right: '8%',
        top: 32,
        bottom: 12,
        sort: 'descending',
        gap: 2,
        label: { show: true, position: 'inside', fontSize: 11, formatter: '{b}: {c}' },
        itemStyle: { borderColor: '#fff', borderWidth: 1 },
        data: buckets.map((b) => ({ name: dimLabel(b.key), value: b.value })),
      },
    ],
  };
}

/** 雷达：indicators 轴名（中文），series 每维已归一 0–100。 */
export function radarOption(
  indicators: { name: string; max?: number }[],
  series: { name: string; values: number[] }[],
): Option {
  return {
    color: PALETTE,
    tooltip: TOOLTIP_ITEM,
    legend: { top: 0, textStyle: { fontSize: 12 } },
    radar: {
      indicator: indicators.map((i) => ({ name: i.name, max: i.max ?? 100 })),
      radius: '62%',
      center: ['50%', '56%'],
      axisName: { color: '#595959', fontSize: 11 },
      splitLine: { lineStyle: { color: '#eaeaea' } },
      splitArea: { areaStyle: { color: ['#fafafa', '#fff'] } },
    },
    series: [{ type: 'radar', areaStyle: { opacity: 0.18 }, data: series.map((s) => ({ name: s.name, value: s.values })) }],
  };
}

/** 散点/气泡：points [{x,y,size?,name?,group?}]；size 映射 symbolSize（气泡）。 */
export function scatterOption(
  points: { x: number; y: number; size?: number; name?: string; group?: string }[],
  opts: { xName?: string; yName?: string; sizeMax?: number; groups?: Record<string, string> } = {},
): Option {
  const maxSize = opts.sizeMax ?? Math.max(1, ...points.map((p) => p.size ?? 1));
  return {
    color: PALETTE,
    tooltip: {
      ...TOOLTIP_ITEM,
      formatter: (p: { data: number[]; seriesName: string }) =>
        `${p.seriesName}<br/>${opts.xName ?? 'x'}：${fmtNum(p.data[0])}<br/>${opts.yName ?? 'y'}：${fmtMoney(p.data[1])}`,
    },
    legend: { top: 0, textStyle: { fontSize: 12 } },
    grid: { left: 56, right: 24, top: 36, bottom: 40, containLabel: true },
    xAxis: { type: 'value', name: opts.xName, ...AXIS_DEFAULTS },
    yAxis: { type: 'value', name: opts.yName, ...AXIS_DEFAULTS },
    series: Object.entries(groupPoints(points)).map(([group, pts]) => ({
      name: opts.groups?.[group] ?? dimLabel(group),
      type: 'scatter',
      symbolSize: (val: number[]) => 8 + ((val[2] ?? 1) / maxSize) * 24,
      data: pts.map((p) => [p.x, p.y, p.size ?? 0]),
    })),
  };
}

function groupPoints<T extends { group?: string }>(points: T[]): Record<string, T[]> {
  const m: Record<string, T[]> = {};
  for (const p of points) {
    const g = p.group ?? 'default';
    (m[g] ??= []).push(p);
  }
  return m;
}

/** 直方图（分箱柱）：bins [{label,count}]，label 已含区间。 */
export function histogramOption(bins: { label: string; count: number }[], opts: { markLineValue?: number; markLineLabel?: string } = {}): Option {
  const s: Option = {
    type: 'bar',
    data: bins.map((b) => b.count),
    barCategoryGap: '12%',
    itemStyle: { color: PALETTE[0], borderRadius: [4, 4, 0, 0] },
    label: { show: true, position: 'top', fontSize: 11, color: '#595959' },
  };
  if (opts.markLineValue !== undefined) {
    s.markLine = {
      silent: true,
      symbol: 'none',
      lineStyle: { color: PALETTE[3], type: 'dashed' },
      label: { formatter: opts.markLineLabel ?? '门线', color: PALETTE[3], fontSize: 11 },
      data: [{ xAxis: opts.markLineValue }],
    };
  }
  return {
    tooltip: { ...TOOLTIP, valueFormatter: (v: number) => `${fmtInt(v)} 件` },
    grid: { left: 48, right: 24, top: 24, bottom: 40, containLabel: true },
    xAxis: { type: 'category', data: bins.map((b) => b.label), ...AXIS_DEFAULTS, axisLabel: { ...AXIS_DEFAULTS.axisLabel, rotate: 30 } },
    yAxis: { type: 'value', name: '件数', minInterval: 1, ...AXIS_DEFAULTS },
    series: [s],
  };
}

// BI 统一主题：调色板对齐 antd 5 默认 token；数字/比率格式化集中于此（口径已在 domain 算好，此处仅呈现）。
export const PALETTE = [
  '#1677ff', // 蓝（primary）
  '#52c41a', // 绿
  '#faad14', // 橙
  '#ff4d4f', // 红
  '#722ed1', // 紫
  '#13c2c2', // 青
  '#eb2f96', // 粉
  '#fa8c16', // 金橙
  '#2f54eb', // 靛蓝
  '#a0d911', // 黄绿
];

// 语义色（tone 与现有 StatCardDef 对齐）
export const TONE_COLOR: Record<string, string> = {
  good: '#52c41a',
  info: '#1677ff',
  warn: '#faad14',
  danger: '#ff4d4f',
  neutral: '#8c8c8c',
};

/** 轴/网格/字体默认，注入到每个 option.series 外层。 */
export const AXIS_DEFAULTS = {
  axisLine: { lineStyle: { color: '#d9d9d9' } },
  axisLabel: { color: '#8c8c8c', fontSize: 12 },
  splitLine: { lineStyle: { color: '#f0f0f0' } },
};

/** 千分位整数。 */
export function fmtInt(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return Math.round(v).toLocaleString('zh-CN');
}

/** 金额：≥1 万显示「x.x 万」，否则千分位。 */
export function fmtMoney(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  if (Math.abs(v) >= 10000) return `${(v / 10000).toFixed(1)} 万`;
  return Math.round(v).toLocaleString('zh-CN');
}

/** 比率（0–1）→ 一位小数百分数；null → 「暂无样本」标记由调用方兜底。 */
export function fmtPct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(digits)}%`;
}

/** 通用数值（保留有效位 + 千分位）。 */
export function fmtNum(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return Number.isInteger(v) ? v.toLocaleString('zh-CN') : v.toFixed(2);
}

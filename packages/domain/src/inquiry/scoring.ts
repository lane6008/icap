// 询盘分级纯逻辑（WP-05 / M2-01-02 识别、M5-03 价值分层）。
// 五维加权评分（PRD 默认权重，M6 可配置）→ 0–100 分 → ABCD 询盘级；另出客户价值分层。
// 纯函数，无副作用；Agent 只提供各维 0–100 打分，判定口径在此固化并可被阈值覆盖。

export interface ScoreDimensions {
  background: number; // 客户背景实力（默认权重 25%）
  completeness: number; // 需求完整度（25%）
  urgency: number; // 采购紧急度（20%）
  match: number; // 产品匹配度（15%）
  history: number; // 历史互动（15%）
}

export const DEFAULT_WEIGHTS: ScoreDimensions = {
  background: 25,
  completeness: 25,
  urgency: 20,
  match: 15,
  history: 15,
};

export type Level = 'A' | 'B' | 'C' | 'D';

/** 分级阈值（默认）：score ≥ A → 'A'，≥ B → 'B'，≥ C → 'C'，否则 D。 */
export interface LevelThresholds {
  A: number;
  B: number;
  C: number;
}
// eslint-disable-next-line icap/no-raw-time-constants -- 60 为分级评分阈值（0-100），非时间单位，不涉 SLA 计时
export const DEFAULT_LEVEL_THRESHOLDS: LevelThresholds = { A: 80, B: 60, C: 40 };

function clamp01to100(v: number): number {
  if (Number.isNaN(v)) return 0;
  return Math.max(0, Math.min(100, v));
}

/** 加权总分（0–100，两位小数）。权重和不为 100 时按实际权重和归一。 */
export function scoreInquiry(d: ScoreDimensions, weights: ScoreDimensions = DEFAULT_WEIGHTS): number {
  const wSum = weights.background + weights.completeness + weights.urgency + weights.match + weights.history;
  if (wSum <= 0) return 0;
  const raw =
    (clamp01to100(d.background) * weights.background +
      clamp01to100(d.completeness) * weights.completeness +
      clamp01to100(d.urgency) * weights.urgency +
      clamp01to100(d.match) * weights.match +
      clamp01to100(d.history) * weights.history) /
    wSum;
  return Math.round(raw * 100) / 100;
}

export function levelFromScore(score: number, th: LevelThresholds = DEFAULT_LEVEL_THRESHOLDS): Level {
  if (score >= th.A) return 'A';
  if (score >= th.B) return 'B';
  if (score >= th.C) return 'C';
  return 'D';
}

export interface GradedResult {
  score: number;
  level: Level;
}

/** 一步得到分数与等级。 */
export function gradeInquiry(d: ScoreDimensions, weights?: ScoreDimensions, th?: LevelThresholds): GradedResult {
  const score = scoreInquiry(d, weights);
  return { score, level: levelFromScore(score, th) };
}

// —— 客户价值分层（M5-03：战略/重点/普通/观察）——
export type ValueTier = 'strategic' | 'key' | 'normal' | 'watch';

/**
 * 价值分层：综合历史成交额 + 互动频次 + 当前等级。
 * 简化默认口径（可被规则覆盖）：
 *  - strategic：历史成交 ≥ 高阈值，或（高等级 A 且强互动）
 *  - key：等级 A/B 且有互动
 *  - normal：等级 B/C
 *  - watch：其余（低分/无互动）
 */
export function valueTier(input: { level: Level; dealAmount: number; touchCount: number; highDeal?: number; strongTouch?: number }): ValueTier {
  const highDeal = input.highDeal ?? 50000;
  const strongTouch = input.strongTouch ?? 5;
  if (input.dealAmount >= highDeal) return 'strategic';
  if (input.level === 'A' && input.touchCount >= strongTouch) return 'strategic';
  if ((input.level === 'A' || input.level === 'B') && input.touchCount > 0) return 'key';
  if (input.level === 'B' || input.level === 'C') return 'normal';
  return 'watch';
}

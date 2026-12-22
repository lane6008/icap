// M6-03 线索等级规则（可配置）：五维打分权重 + 分值 → ABCD 等级阈值标准。
// 与 inquiry/scoring.ts 同源：本文件只把「默认权重 + 默认分级阈值」显式化为可维护规则，
// 判定口径（加权总分、按分落级）仍在 scoring.ts（scoreInquiry / levelFromScore），本模块负责校验与回落。
// 纪律（不可配，代码强制）：
//  - 五个维度分值各 0~100，由 Agent 抽取产出，规则页只调「权重」与「分级线」，不直接改单条询盘分数；
//  - 权重和不为 100 时按实际权重和归一（见 scoreInquiry），故无需强制凑满 100；但不可全为 0；
//  - 分级阈值须 A > B > C（D 段为「低于 C」兜底，不单设线），否则回落默认。
// 存 icap_setting(key='lead.level.rule')，经理（rule:edit）保存即生效（与查重归一/超时规则同模式）。
import { DEFAULT_LEVEL_THRESHOLDS, DEFAULT_WEIGHTS, type LevelThresholds, type ScoreDimensions } from './scoring.js';

/** 线索等级规则（页面可维护的完整形状）：分值权重 + ABCD 分级阈值。 */
export interface LeadLevelRule {
  /** 五维权重（默认 25/25/20/15/15）：客户背景 / 需求完整度 / 采购紧急度 / 产品匹配度 / 历史互动。 */
  weights: ScoreDimensions;
  /** 分级阈值：score ≥ A → A 级，≥ B → B 级，≥ C → C 级，否则 D 级。 */
  thresholds: LevelThresholds;
}

/** 默认规则（= 历史硬编码行为的显式化：scoring.ts 的 DEFAULT_WEIGHTS + DEFAULT_LEVEL_THRESHOLDS）。 */
export const DEFAULT_LEAD_LEVEL_RULE: LeadLevelRule = {
  weights: { ...DEFAULT_WEIGHTS },
  thresholds: { ...DEFAULT_LEVEL_THRESHOLDS },
};

/** 维度中文标签（告警回显与页面说明共用，避免直出字段码）。 */
export const LEAD_DIMENSION_LABELS: Record<keyof ScoreDimensions, string> = {
  background: '客户背景实力',
  completeness: '需求完整度',
  urgency: '采购紧急度',
  match: '产品匹配度',
  history: '历史互动',
};

const WEIGHT_MIN = 0;
const WEIGHT_MAX = 100;
const SCORE_EPS = 100;

function weightIn(v: unknown, def: number, key: string, warnings: string[]): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (typeof v !== 'number' || Number.isNaN(n) || n < WEIGHT_MIN || n > WEIGHT_MAX) {
    warnings.push(`${key}权重越界/非法（应为 ${WEIGHT_MIN}~${WEIGHT_MAX}），回落默认 ${def}`);
    return def;
  }
  return Math.round(n * SCORE_EPS) / SCORE_EPS;
}

/** 校验并逐项回落 M6-03 线索等级规则；返回生效值 + 告警（页面保存与读兜底共用）。 */
export function validateLeadLevelRule(src: unknown): { rule: LeadLevelRule; warnings: string[] } {
  const warnings: string[] = [];
  const s = (typeof src === 'object' && src !== null ? src : {}) as Record<string, unknown>;
  const w = (s.weights ?? {}) as Record<string, unknown>;
  const t = (s.thresholds ?? {}) as Record<string, unknown>;
  const d = DEFAULT_LEAD_LEVEL_RULE;

  const weights: ScoreDimensions = {
    background: weightIn(w.background, d.weights.background, LEAD_DIMENSION_LABELS.background, warnings),
    completeness: weightIn(w.completeness, d.weights.completeness, LEAD_DIMENSION_LABELS.completeness, warnings),
    urgency: weightIn(w.urgency, d.weights.urgency, LEAD_DIMENSION_LABELS.urgency, warnings),
    match: weightIn(w.match, d.weights.match, LEAD_DIMENSION_LABELS.match, warnings),
    history: weightIn(w.history, d.weights.history, LEAD_DIMENSION_LABELS.history, warnings),
  };
  const wSum = weights.background + weights.completeness + weights.urgency + weights.match + weights.history;
  if (wSum <= 0) {
    warnings.push('五维权重不可全为 0（将导致总分恒为 0、无法分级），回落默认权重');
    Object.assign(weights, d.weights);
  }

  const thIn = (v: unknown, def: number, key: string): number => {
    const n = typeof v === 'number' ? v : Number(v);
    if (typeof v !== 'number' || Number.isNaN(n) || n < WEIGHT_MIN || n > WEIGHT_MAX) {
      warnings.push(`${key}分级线越界/非法（应为 ${WEIGHT_MIN}~${WEIGHT_MAX} 的分值），回落默认 ${def}`);
      return def;
    }
    return Math.round(n * SCORE_EPS) / SCORE_EPS;
  };
  let A = thIn(t.A, d.thresholds.A, 'A 级');
  let B = thIn(t.B, d.thresholds.B, 'B 级');
  let C = thIn(t.C, d.thresholds.C, 'C 级');
  if (!(A > B && B > C)) {
    warnings.push(`分级阈值须满足 A > B > C（当前 A=${A} / B=${B} / C=${C}），回落默认 A${d.thresholds.A}/B${d.thresholds.B}/C${d.thresholds.C}`);
    A = d.thresholds.A;
    B = d.thresholds.B;
    C = d.thresholds.C;
  }

  return { rule: { weights, thresholds: { A, B, C } }, warnings };
}

/** 归一化任意输入为生效规则（读入口用）：非法项逐项回落默认，不产生告警（静默容错）。 */
export function normalizeLeadLevelRule(src: unknown): LeadLevelRule {
  return validateLeadLevelRule(src).rule;
}

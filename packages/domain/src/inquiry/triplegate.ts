// 三道关编排纯逻辑（WP-05 / M2-01-02、M2-01-03）。
// ① 过滤（噪声/套价/货代/钓鱼）② 识别（要素抽取 + 采购阶段 + ABCD 分级）③ 查重（身份归一 + 去重）。
// 每道关输出置信度 + 理由；综合决定：拦截（废单可申诉）/ 放行入有效询盘 / 转人工队列（低置信/疑似/要素缺失）。
// LLM/规则引擎提供原始信号，本模块只做确定性的阈值判定与状态归并（可 100% 单测）。
import { gradeInquiry, type GradedResult, type ScoreDimensions } from './scoring.js';
import { decideDedup, DEFAULT_DEDUP_THRESHOLDS, type DedupInput, type DedupOutcome, type DedupThresholds } from './dedup.js';

export type FilterCategory = 'clean' | 'spam' | 'price_fishing' | 'freight' | 'phishing';
export type TriageDisposition = 'rejected' | 'review' | 'accepted';

export interface FilterSignals {
  /** 各噪声类别命中概率 0–1（分类器输出）。 */
  spam?: number;
  price_fishing?: number;
  freight?: number;
  phishing?: number;
}

export interface FilterOutcome {
  pass: boolean;
  category: FilterCategory;
  confidence: number; // 该判定的置信度
  reason: string;
}

export interface FilterThresholds {
  reject: number; // 单类命中 ≥ reject → 拦截
  review: number; // review ≤ 命中 < reject → 存疑转人工
}
export const DEFAULT_FILTER_THRESHOLDS: FilterThresholds = { reject: 0.85, review: 0.5 };

/** 过滤决策：任一高危类 ≥ reject → 拦截（废单，可申诉）；否则最高类 ≥ review → 存疑；否则放行。 */
export function decideFilter(sig: FilterSignals, th: FilterThresholds = DEFAULT_FILTER_THRESHOLDS): FilterOutcome {
  const entries: [Exclude<FilterCategory, 'clean'>, number][] = [
    ['phishing', sig.phishing ?? 0],
    ['price_fishing', sig.price_fishing ?? 0],
    ['freight', sig.freight ?? 0],
    ['spam', sig.spam ?? 0],
  ];
  let top: [Exclude<FilterCategory, 'clean'>, number] = ['spam', 0];
  for (const e of entries) if (e[1] > top[1]) top = e;
  const [category, score] = top;

  if (score >= th.reject) {
    return { pass: false, category, confidence: score, reason: `命中${category}特征（${score.toFixed(2)}≥${th.reject}），拦截入废单库（可申诉）` };
  }
  if (score >= th.review) {
    return { pass: true, category, confidence: score, reason: `${category}存疑（${score.toFixed(2)}），放行但转人工复核` };
  }
  return { pass: true, category: 'clean', confidence: 1 - score, reason: '未见噪声特征' };
}

export interface IdentifySignals {
  /** 抽取到的要素（产品/型号/数量/规格/目的港/认证/交期/付款/预算），缺省即未识别。 */
  elements: Record<string, unknown>;
  purchaseStage?: string | null;
  extractConfidence: number; // 0–1
  scoreDims: ScoreDimensions; // 五维打分
}

export interface IdentifyOutcome {
  elements: Record<string, unknown>;
  purchaseStage: string | null;
  confidence: number;
  graded: GradedResult;
  missingCritical: boolean; // 要素严重缺失
  reason: string;
}

/** 识别决策：要素抽取置信 + 完整性 + 分级。抽取置信 < review → 存疑；关键要素缺失 → 标记。 */
export function decideIdentify(sig: IdentifySignals, reviewThreshold = 0.6): IdentifyOutcome {
  const graded = gradeInquiry(sig.scoreDims);
  const filled = Object.values(sig.elements).filter((v) => v != null && v !== '').length;
  const missingCritical = filled < 2 || sig.extractConfidence < reviewThreshold;
  const reason = missingCritical
    ? `要素抽取不足（有效 ${filled} 项 / 置信 ${sig.extractConfidence.toFixed(2)}）`
    : `抽取 ${filled} 项要素，分级 ${graded.level}（${graded.score}）`;
  return {
    elements: sig.elements,
    purchaseStage: sig.purchaseStage ?? null,
    confidence: sig.extractConfidence,
    graded,
    missingCritical,
    reason,
  };
}

export interface TriageInput {
  filter: FilterSignals;
  identify: IdentifySignals;
  dedup: DedupInput;
  /** 各关置信低于此值 → 转人工（M2-01-03 低置信）。 */
  reviewThreshold?: number;
  /** ③查重关阈值与自动合并开关（M6-02 可配规则；缺省领域默认）。 */
  dedupThresholds?: DedupThresholds;
}

export interface TriageResult {
  disposition: TriageDisposition;
  traceId: string;
  gates: {
    filter: FilterOutcome;
    identify: IdentifyOutcome;
    dedup: DedupOutcome;
  };
  score: number;
  level: GradedResult['level'];
  reviewReasons: string[]; // 命中人工队列的原因
}

/**
 * 三道关总决策：
 *  - 过滤拦截 → rejected（废单，可申诉）
 *  - 查重 review → review（疑似/他人私海，不静默合并）
 *  - 识别低置信/要素严重缺失 → review
 *  - 否则 accepted（进有效询盘列表 + 画像）
 */
export function runTripgate(input: TriageInput, traceId: string, reviewThreshold = 0.6): TriageResult {
  const filter = decideFilter(input.filter);
  const identify = decideIdentify(input.identify, reviewThreshold);
  const dedup = decideDedup(input.dedup, input.dedupThresholds ?? DEFAULT_DEDUP_THRESHOLDS);

  const reviewReasons: string[] = [];
  if (!filter.pass) {
    return mkResult('rejected', traceId, filter, identify, dedup, identify.graded, reviewReasons);
  }
  if (filter.category !== 'clean' && filter.confidence >= reviewThreshold) reviewReasons.push(filter.reason);
  if (dedup.decision === 'review') reviewReasons.push(dedup.reason);
  if (identify.missingCritical) reviewReasons.push(identify.reason);
  if (identify.confidence < reviewThreshold) reviewReasons.push(`识别置信 ${identify.confidence.toFixed(2)} 低于复核阈值 ${reviewThreshold}`);

  const disposition: TriageDisposition = reviewReasons.length > 0 ? 'review' : 'accepted';
  return mkResult(disposition, traceId, filter, identify, dedup, identify.graded, reviewReasons);
}

function mkResult(
  disposition: TriageDisposition,
  traceId: string,
  filter: FilterOutcome,
  identify: IdentifyOutcome,
  dedup: DedupOutcome,
  graded: GradedResult,
  reviewReasons: string[],
): TriageResult {
  return {
    disposition,
    traceId,
    gates: { filter, identify, dedup },
    score: graded.score,
    level: graded.level,
    reviewReasons,
  };
}

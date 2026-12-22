// 三道关编排纯逻辑（WP-05 / M2-01-02、M2-01-03）。
// ① 过滤（噪声/套价/货代/钓鱼 + M6-01 采集过滤的剔除/目标国家 + M5-03 客户黑名单）② 识别（要素抽取 + 采购阶段 + ABCD 分级）③ 查重（身份归一 + 去重）。
// 每道关输出置信度 + 理由；综合决定：拦截（废单可申诉）/ 放行入有效询盘 / 转人工队列（低置信/疑似/要素缺失）。
// LLM/规则引擎提供原始信号，本模块只做确定性的阈值判定与状态归并（可 100% 单测）。
import { gradeInquiry, type GradedResult, type LevelThresholds, type ScoreDimensions } from './scoring.js';
import { decideDedup, DEFAULT_DEDUP_THRESHOLDS, type DedupInput, type DedupOutcome, type DedupThresholds } from './dedup.js';
import { countryDisplayNames } from '../compliance/country.js';

/** 噪声类（分类器打分比对的四类）。 */
export type NoiseCategory = 'spam' | 'price_fishing' | 'freight' | 'phishing';
/** ① 过滤关结论类别：噪声四类 + 国别两类（M6-01 采集过滤的销售地区口径）+ 拉黑一类（M5-03 客户黑名单）。 */
export type FilterCategory = 'clean' | NoiseCategory | 'excluded_country' | 'outside_target' | 'blacklisted';
export type TriageDisposition = 'rejected' | 'review' | 'accepted';

export interface FilterSignals {
  /** 各噪声类别命中概率 0–1（分类器输出）。 */
  spam?: number;
  price_fishing?: number;
  freight?: number;
  phishing?: number;
  /** 识别到的询盘国别（ISO alpha-2 大写）：命中剔除国家即拦截，不在目标清单即转人工。 */
  countries?: string[];
  /**
   * 发件身份命中已拉黑客户（M5-03 黑名单）时给出，否则为 null/缺省。
   * 由调用方用强键精确命中得出（调用侧不得拿模糊相似结果进来，避免误杀）。
   */
  blacklist?: { customerId?: number | null; customerName?: string | null; reason?: string | null } | null;
}

export interface FilterOutcome {
  pass: boolean;
  category: FilterCategory;
  confidence: number; // 该判定的置信度
  reason: string;
  /** 国别类结论命中的国别码（仅剔除/非目标时给出，供台账与申诉留痕）。 */
  countries?: string[];
}

export interface FilterThresholds {
  reject: number; // 单类命中 ≥ reject → 拦截
  review: number; // review ≤ 命中 < reject → 存疑转人工
  /** M6-01 采集过滤 · 剔除国家（ISO alpha-2 大写）：命中即拦截；空 = 不做剔除拦截。 */
  excludedCountries?: string[];
  /** M6-01 采集过滤 · 目标国家（ISO alpha-2 大写）：非空时，未落入清单的国别转人工；空 = 不限。 */
  targetCountries?: string[];
}
export const DEFAULT_FILTER_THRESHOLDS: FilterThresholds = { reject: 0.85, review: 0.5, excludedCountries: [], targetCountries: [] };

/**
 * 过滤决策（拉黑优先 → 国别优先于噪声，剔除优先于目标）：
 *  - 命中已拉黑客户 → 拦截（废单，可申诉）——客户级硬口径，与国别/噪声无关；
 *  - 命中剔除国家 → 拦截（废单，可申诉）——这是采集过滤的硬口径，与噪声分数无关；
 *  - 任一噪声类 ≥ reject → 拦截；否则最高类 ≥ review → 存疑放行转人工；
 *  - 目标国家清单非空且识别到的国别不在其中 → 放行但转人工复核（清单为空或国别未知一律不参与）。
 */
export function decideFilter(sig: FilterSignals, th: FilterThresholds = DEFAULT_FILTER_THRESHOLDS): FilterOutcome {
  if (sig.blacklist) {
    const name = String(sig.blacklist.customerName ?? '').trim() || `编号 ${sig.blacklist.customerId ?? '-'}`;
    const reason = String(sig.blacklist.reason ?? '').trim();
    return {
      pass: false,
      category: 'blacklisted',
      confidence: 1,
      reason: `客户「${name}」已拉黑${reason ? `（原因：${reason}）` : ''}，询盘拦截入废单库（可申诉）`,
    };
  }
  const countries = [...new Set((sig.countries ?? []).map((c) => String(c).toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)))];
  const excluded = [...new Set((th.excludedCountries ?? []).map((c) => String(c).toUpperCase()))];
  const targets = [...new Set((th.targetCountries ?? []).map((c) => String(c).toUpperCase()))];
  const excludedHits = countries.filter((c) => excluded.includes(c));
  if (excludedHits.length > 0) {
    return {
      pass: false,
      category: 'excluded_country',
      confidence: 1,
      countries: excludedHits,
      reason: `国别「${countryDisplayNames(excludedHits).join('、')}」命中采集过滤剔除国家，拦截入废单库（可申诉）`,
    };
  }

  const entries: [NoiseCategory, number][] = [
    ['phishing', sig.phishing ?? 0],
    ['price_fishing', sig.price_fishing ?? 0],
    ['freight', sig.freight ?? 0],
    ['spam', sig.spam ?? 0],
  ];
  let top: [NoiseCategory, number] = ['spam', 0];
  for (const e of entries) if (e[1] > top[1]) top = e;
  const [category, score] = top;

  if (score >= th.reject) {
    return { pass: false, category, confidence: score, reason: `命中${category}特征（${score.toFixed(2)}≥${th.reject}），拦截入废单库（可申诉）` };
  }
  if (score >= th.review) {
    return { pass: true, category, confidence: score, reason: `${category}存疑（${score.toFixed(2)}），放行但转人工复核` };
  }
  const outside = targets.length > 0 ? countries.filter((c) => !targets.includes(c)) : [];
  if (outside.length > 0) {
    return {
      pass: true,
      category: 'outside_target',
      confidence: 1,
      countries: outside,
      reason: `国别「${countryDisplayNames(outside).join('、')}」不在目标国家清单（${targets.length} 个）内，放行但转人工复核`,
    };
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
export function decideIdentify(
  sig: IdentifySignals,
  reviewThreshold = 0.6,
  grade?: { weights?: ScoreDimensions; thresholds?: LevelThresholds },
): IdentifyOutcome {
  const graded = gradeInquiry(sig.scoreDims, grade?.weights, grade?.thresholds);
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
  /** ①过滤关阈值 + 采集过滤国别清单（M6-01 可配规则；缺省领域默认，不做国别判定）。 */
  filterThresholds?: FilterThresholds;
  /** 各关置信低于此值 → 转人工（M2-01-03 低置信）。 */
  reviewThreshold?: number;
  /** ③查重关阈值与自动合并开关（M6-02 可配规则；缺省领域默认）。 */
  dedupThresholds?: DedupThresholds;
  /** ②识别关分级权重 + ABCD 阈值（M6-03 可配规则；缺省领域默认）。 */
  grade?: { weights?: ScoreDimensions; thresholds?: LevelThresholds };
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
  reviewReasons: string[]; // 转人工的原因；rejected 时回带拦截依据（废单可申诉，须说明理由）
}

/**
 * 三道关总决策：
 *  - 过滤拦截 → rejected（废单，可申诉）
 *  - 查重 review → review（疑似/他人私海，不静默合并）
 *  - 识别低置信/要素严重缺失 → review
 *  - 否则 accepted（进有效询盘列表 + 画像）
 */
export function runTripgate(input: TriageInput, traceId: string, reviewThreshold = 0.6): TriageResult {
  const filter = decideFilter(input.filter, input.filterThresholds ?? DEFAULT_FILTER_THRESHOLDS);
  const identify = decideIdentify(input.identify, reviewThreshold, input.grade);
  const dedup = decideDedup(input.dedup, input.dedupThresholds ?? DEFAULT_DEDUP_THRESHOLDS);

  const reviewReasons: string[] = [];
  if (!filter.pass) {
    // ①过滤关拦截即出结论：不再走后续放行分支，但把拦截依据回带给调用方（台账改判/申诉要能看到为什么）
    return mkResult('rejected', traceId, filter, identify, dedup, identify.graded, [filter.reason]);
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

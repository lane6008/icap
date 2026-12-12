// 背调报告纯逻辑（WP-11 / M3-01-01…04）。
// 8 层证据链 + 绿/黄/红评级 + 来源·时间戳字段级溯源 + 审核状态机（待审核/确认可开发/改判）+
// 付款风险矩阵 + 红线冻结与首响计时挂起（pause）判定 + "未确认可开发不进入主动触达"门。
// 纯确定性判定；数据来源由背调 Agent / 人工提供，口径在此固化（可 100% 单测）。
import { type Coverage, type ScreeningResult } from './sanction.js';

// —— 8 层证据链（M3-01-03：企业主体→控制关系→经营能力→贸易行为→财务信用→司法风险→合规风险→交易身份）——
export const EVIDENCE_LAYERS = [
  'entity',
  'control',
  'operation',
  'trade',
  'financial',
  'judicial',
  'compliance',
  'identity',
] as const;
export type EvidenceLayer = (typeof EVIDENCE_LAYERS)[number];

export const EVIDENCE_LAYER_LABELS: Record<EvidenceLayer, string> = {
  entity: '企业主体',
  control: '控制关系',
  operation: '经营能力',
  trade: '贸易行为',
  financial: '财务信用',
  judicial: '司法风险',
  compliance: '合规风险',
  identity: '交易身份',
};

export type RiskLight = 'green' | 'yellow' | 'red';

/** 单条证据结论：附来源 + 观察时间戳 + 验证状态；notFound 明示"未查到"（不等同无风险）。 */
export interface EvidenceItem {
  layer: EvidenceLayer;
  conclusion: string;
  source: string; // 来源（渠道/数据商/官网/人工）
  observedAt: string; // ISO 时间戳
  verified: boolean; // 字段级是否已人工/权威源核验
  notFound?: boolean; // 未查到 → 计入待核实清单，不静默当作通过
}

// —— 付款风险矩阵（PRD 4.3 / M3-01-04；高·极高 → 强制深调 + 高风险上级审批）——
export type PaymentType = 'tt_100_prepay' | 'tt_30_70' | 'lc_sight' | 'lc_usance' | 'dp' | 'da' | 'oa';
export type PaymentRisk = 'low' | 'low_medium' | 'medium' | 'high' | 'extreme';

export const PAYMENT_RISK_MATRIX: Record<PaymentType, PaymentRisk> = {
  tt_100_prepay: 'low', // 100% 前 T/T
  tt_30_70: 'low_medium', // 30% T/T 定金 + 70% 见提单副本
  lc_sight: 'medium', // 即期 L/C
  lc_usance: 'high', // 远期 L/C
  dp: 'high', // D/P
  da: 'extreme', // D/A
  oa: 'extreme', // O/A
};

export const HIGH_PAYMENT_RISKS: readonly PaymentRisk[] = ['high', 'extreme'];

/** 高/极高付款风险 → 强制深背调（+ 高风险上级审批，联动 M3-03）。 */
export function requiresDeepDiligence(risk: PaymentRisk | undefined): boolean {
  return risk !== undefined && HIGH_PAYMENT_RISKS.includes(risk);
}

/** 新客户付款条款建议（M3-01-04：新客户建议 30% T/T 定金起步）。 */
export function paymentTermAdvice(input: { isNewCustomer: boolean; risk?: PaymentRisk }): string {
  if (input.risk && HIGH_PAYMENT_RISKS.includes(input.risk)) {
    return '高风险付款条款：建议改用 T/T 定金或即期 L/C，并要求深背调 + 高风险上级审批';
  }
  return input.isNewCustomer ? '新客户建议 30% T/T 定金起步' : '沿用既有授信条款';
}

// —— 审核状态机（待审核 → 确认可开发 / 改判留痕；改判可再核定）——
export type ReviewStatus = 'pending' | 'approved' | 'overridden';

export const REVIEW_TRANSITIONS: Record<ReviewStatus, readonly ReviewStatus[]> = {
  pending: ['approved', 'overridden'],
  approved: ['overridden'], // 已批准后仅可改判（留痕）
  overridden: ['approved', 'overridden'], // 改判后可再核定或再次改判
};

export function isReviewStatus(s: string): s is ReviewStatus {
  return s === 'pending' || s === 'approved' || s === 'overridden';
}

export function canReviewTransition(from: ReviewStatus, to: ReviewStatus): boolean {
  return REVIEW_TRANSITIONS[from].includes(to);
}

// —— 报告判定 ——
export interface ReportAssessmentInput {
  evidence: EvidenceItem[];
  screening: ScreeningResult;
  paymentRisk?: PaymentRisk;
  /** 额外红线标记（冒名采购 / 付款主体≠合同主体 / 改账户诈骗 / 欺诈历史）。 */
  redlineFlags?: string[];
}

export interface ReportAssessment {
  light: RiskLight;
  redline: boolean;
  reasons: string[]; // 定级理由（绿黄红依据）
  pendingVerify: string[]; // 待核实清单（未查到 / 未验证字段）
  deepDiligence: boolean; // 是否需深调（付款风险或高风险国家）
  requiresManualReview: boolean; // 承诺/确认可开发前须人工
  coverageNote: string;
  coverage: Coverage;
}

/**
 * 评级：
 *  - 红线（制裁命中 / 追加红线标记）→ red；
 *  - 否则存在覆盖局限、待核实项、深调触发或合规存疑 → yellow；
 *  - 全部核验且无红旗 → green。
 * 任何情形都不自动"确认可开发"（须人工审核）。
 */
export function assessReport(input: ReportAssessmentInput): ReportAssessment {
  const reasons: string[] = [];
  const pendingVerify: string[] = [];

  for (const e of input.evidence) {
    const label = EVIDENCE_LAYER_LABELS[e.layer];
    if (e.notFound) pendingVerify.push(`${label}：未查到（${e.source}）`);
    else if (!e.verified) pendingVerify.push(`${label}：未验证（${e.source}）`);
  }

  const screening = input.screening;
  const extraRedline = input.redlineFlags ?? [];
  const redline = screening.redline || extraRedline.length > 0;
  if (screening.redline) reasons.push(...screening.redlineReasons);
  if (extraRedline.length) reasons.push(...extraRedline.map((r) => `红线标记：${r}`));

  const deepDiligence = requiresDeepDiligence(input.paymentRisk);
  if (deepDiligence && input.paymentRisk) {
    reasons.push(`付款风险 ${input.paymentRisk}（高/极高）→ 强制深背调 + 高风险上级审批`);
  }

  let light: RiskLight;
  if (redline) {
    light = 'red';
  } else if (
    deepDiligence ||
    screening.requiresManualReview ||
    pendingVerify.length > 0 ||
    screening.hit // 命中高风险国家等非红线红旗
  ) {
    light = 'yellow';
    if (screening.hit && !screening.redline) reasons.push('命中高风险国家/存疑项 → 需人工复核');
    if (pendingVerify.length > 0) reasons.push(`存在 ${String(pendingVerify.length)} 项待核实/未验证`);
  } else {
    light = 'green';
    reasons.push('8 层证据齐备且已验证，合规筛查无命中');
  }

  return {
    light,
    redline,
    reasons,
    pendingVerify,
    deepDiligence,
    requiresManualReview: light !== 'green' || screening.requiresManualReview,
    coverageNote: screening.coverageNote,
    coverage: screening.coverage,
  };
}

// —— 主动触达门 + 首响计时挂起（红线/暂缓 → pause）——
export interface OutreachInput {
  light: RiskLight;
  reviewStatus: ReviewStatus;
}
export interface OutreachDecision {
  canOutreach: boolean; // 仅"确认可开发"(approved) 且非红线 → 可主动触达
  freeze: boolean; // 红线 → 冻结
  slaPause: boolean; // 红线/暂缓 → 首响钟挂起（记录 pause 事件与原因）
  reason: string;
}

/**
 * 兼容 4.3 纪律：未"确认可开发"不进入主动触达；红线/暂缓 → 首响钟挂起。
 * 并行不叠加：非红线的 pending（背调进行中）不挂起首响钟，只拦触达（首响总时限照走）。
 */
export function evaluateOutreach(input: OutreachInput): OutreachDecision {
  const redline = input.light === 'red';
  if (redline) {
    return { canOutreach: false, freeze: true, slaPause: true, reason: '红线冻结：拦截主动触达并挂起首响计时，待人工审批解除' };
  }
  if (input.reviewStatus !== 'approved') {
    return { canOutreach: false, freeze: false, slaPause: false, reason: '未确认可开发：暂不进入主动触达（首响计时并行不挂起）' };
  }
  return { canOutreach: true, freeze: false, slaPause: false, reason: '已确认可开发，允许进入主动触达' };
}

// eslint-disable-next-line icap/no-raw-time-constants -- 60 为快调墙钟性能预算（秒，PRD 性能指标"快背 ≤60s"），非工作日历 SLA 计时
export const QUICK_DILIGENCE_BUDGET_SECONDS = 60;

/** 快调/深调口径（S3）：快调 ≤60 秒自动；深调 ≤1 工作日（工作日历，与首响并行不叠加）。 */
export type DiligenceScheme = 'quick' | 'deep';
export function chooseScheme(trigger: { isNewCustomer: boolean; deepRequired: boolean }): DiligenceScheme {
  return trigger.deepRequired ? 'deep' : 'quick';
}

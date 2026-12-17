// 背调报告纯逻辑（WP-11 / M3-01-01…04）。
// 8 层证据链 + 绿/黄/红评级 + 来源·时间戳字段级溯源 + 审核状态机（待审核/确认可开发/改判）+
// 付款风险矩阵 + 红线冻结与首响计时挂起（pause）判定 + "未确认可开发不进入主动触达"门。
// 纯确定性判定；数据来源由背调 Agent / 人工提供，判定纪律在此固化（可 100% 单测），
// 仅「通过与不通过」的阈值项由 M6-03 判定规则（DiligenceVerdictRule）在线可配。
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

// —— 人工补充取证网址（M3 背调选源弹窗的「其他数据源」）——
// 口径（用户 2026-12-16）：业务侧发起背调时可临时补充目标网址，**只随本次报告留痕**（写入
//   background_report.sources），不登记为 M8 数据源 —— 数据源配置权归系统管理员（channel:edit），
//   业务侧只做选择。取证地决定是否需要经新加坡前置区（境内网址本地直连，无出境语义）。
/** 补充网址在报告快照里的渠道标识（与已登记数据源的 channel_type 区分）。 */
export const SUPPLEMENT_CHANNEL = 'supplement';
/** 单次背调最多补充的网址条数（防止把背调弹窗当站点清单批量提交）。 */
export const SUPPLEMENT_URL_MAX = 10;
/** 单条网址长度上限（避免入库截断与超长白名单绕过）。 */
export const SUPPLEMENT_URL_MAX_LENGTH = 300;
/** 被拒网址回显时的截断长度（纯展示用，避免把整段超长输入塞进页面提示）。 */
const SUPPLEMENT_URL_ECHO_MAX = 64;
/** 境内 TLD 后缀（启发式默认取证地，页面可改）。 */
const CN_TLD_SUFFIXES = ['.cn', '.com.cn', '.net.cn', '.org.cn', '.gov.cn', '.edu.cn'];

export type SupplementRegion = 'cn' | 'sg';

/** 一条人工补充取证网址（layer 为空表示不限层，只作线索登记）。 */
export interface SupplementSource {
  url: string;
  layer: EvidenceLayer | null;
  region: SupplementRegion;
}

/** 归一结果：命中项 + 被拒项（带中文原因，随报告回传供页面列「失败渠道」）。 */
export interface SupplementNormalization {
  items: SupplementSource[];
  rejected: { url: string; reason: string }[];
}

/**
 * 按 TLD 启发式判定取证地：境内后缀 → cn，其余 → sg（境外页面须在新加坡前置区取证）。
 * 只是默认值：页面可改，不宣称准确（后缀与实际托管地可能不一致）。
 */
export function inferSupplementRegion(url: string): SupplementRegion {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return 'sg';
  }
  return CN_TLD_SUFFIXES.some((s) => host.endsWith(s)) ? 'cn' : 'sg';
}

/**
 * 校验并归一条补充网址：只收 http(s)、必须有主机名、无空白、限长、去重由调用方处理。
 * 返回中文原因（页面直出，不直出字段码）。
 */
export function normalizeSupplementUrl(raw: unknown): { ok: true; url: string } | { ok: false; url: string; reason: string } {
  const value = String(raw ?? '').trim();
  if (!value) return { ok: false, url: value, reason: '网址为空' };
  if (value.length > SUPPLEMENT_URL_MAX_LENGTH) {
    return {
      ok: false,
      url: value.slice(0, SUPPLEMENT_URL_ECHO_MAX),
      reason: `网址超过 ${String(SUPPLEMENT_URL_MAX_LENGTH)} 字符`,
    };
  }
  if (/\s/.test(value)) return { ok: false, url: value.slice(0, SUPPLEMENT_URL_ECHO_MAX), reason: '网址不得含空格' };
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return {
      ok: false,
      url: value.slice(0, SUPPLEMENT_URL_ECHO_MAX),
      reason: '不是合法网址（需以 http:// 或 https:// 开头）',
    };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      url: value.slice(0, SUPPLEMENT_URL_ECHO_MAX),
      reason: `仅支持 http/https（当前为 ${parsed.protocol.replace(':', '')}）`,
    };
  }
  if (!parsed.hostname.includes('.')) {
    return { ok: false, url: value.slice(0, SUPPLEMENT_URL_ECHO_MAX), reason: '域名不完整（缺少顶级域）' };
  }
  return { ok: true, url: parsed.toString() };
}

/**
 * 归一整批补充网址：去空白/去重/限条数，非法项进 rejected（不静默丢弃）。
 * layer 只认 EVIDENCE_LAYERS，未知层降为 null（不限层）而不是报错 —— 填错层不该拦住整个背调提交。
 */
export function normalizeSupplementSources(input: unknown): SupplementNormalization {
  const raw = Array.isArray(input) ? input : [];
  const items: SupplementSource[] = [];
  const rejected: { url: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const urlRaw = typeof entry === 'string' ? entry : ((entry as { url?: unknown } | null)?.url ?? '');
    const norm = normalizeSupplementUrl(urlRaw);
    if (!norm.ok) {
      if (norm.url) rejected.push({ url: norm.url, reason: norm.reason });
      continue;
    }
    if (seen.has(norm.url)) continue; // 同址重复提交静默去重（不算失败）
    if (items.length >= SUPPLEMENT_URL_MAX) {
      rejected.push({ url: norm.url, reason: `超出单次最多 ${String(SUPPLEMENT_URL_MAX)} 条` });
      continue;
    }
    seen.add(norm.url);
    const layer = (entry as { layer?: unknown } | null)?.layer;
    const regionRaw = (entry as { region?: unknown } | null)?.region;
    items.push({
      url: norm.url,
      layer: typeof layer === 'string' && (EVIDENCE_LAYERS as readonly string[]).includes(layer) ? (layer as EvidenceLayer) : null,
      region: regionRaw === 'cn' || regionRaw === 'sg' ? regionRaw : inferSupplementRegion(norm.url),
    });
  }
  return { items, rejected };
}

/** 单条证据结论：附来源 + 观察时间戳 + 验证状态；notFound 明示"未查到"（不等同无风险）。 */
export interface EvidenceItem {
  layer: EvidenceLayer;
  conclusion: string;
  source: string; // 来源（渠道/数据商/官网/人工）
  observedAt: string; // ISO 时间戳
  verified: boolean; // 字段级是否已人工/权威源核验
  notFound?: boolean; // 未查到 → 计入待核实清单，不静默当作通过
}

/**
 * 把人工补充取证网址归到对应证据层：只写明「待取证」的补充来源，
 * 绝不把 verified 改成 true / 把 notFound 抹掉（本阶段不发起真实抓取，伪造已验证是红线）。
 * 不限层（layer=null）的补充项不改证据链，仅留在报告 sources 快照里供追溯。
 */
export function applySupplementEvidence(evidence: EvidenceItem[], supplements: SupplementSource[]): EvidenceItem[] {
  if (supplements.length === 0) return evidence;
  const byLayer = new Map<EvidenceLayer, string[]>();
  for (const s of supplements) {
    if (s.layer === null) continue;
    byLayer.set(s.layer, [...(byLayer.get(s.layer) ?? []), s.url]);
  }
  return evidence.map((item) => {
    const urls = byLayer.get(item.layer);
    if (!urls || urls.length === 0) return item;
    // 只追加来源说明：verified / notFound 保持原事实（已核的不降级，未核的不抹掉）
    return {
      ...item,
      source: `${item.source}；人工补充网址 ${urls.join(' / ')}（待取证）`,
      verified: item.verified === true,
    };
  });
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

// —— 审核状态机（统一「改判」入口：通过 / 不通过 / 提交上级审核；红线另有人工放行出口）——
// 2026-12 口径修正：原三态（pending/approved/overridden）下「已通过」之后唯一出口是 overridden，
//   按钮只能叫「改判放行」，词不达意且缺「不通过」「上级审核」两个真实业务结论。现收口为一个改判动作。
export type ReviewStatus = 'pending' | 'approved' | 'rejected' | 'escalated' | 'overridden';

/**
 * 改判结论（页面动作口径，与落库状态一对一）：
 *  - approve   通过（确认可开发）→ approved：放行主动触达。红线报告不可选此项（须走 override）。
 *  - reject    不通过（不可开发）→ rejected：拦主动触达；不改漏斗阶段，恢复须再改判为通过。
 *  - escalate  提交上级审核 → escalated：落「提交上级」待处理队列（≤4 工作小时），本条结论暂不生效。
 *  - override  人工放行（解除红线）→ overridden：仅红线报告有意义——解除首响挂起、允许阶段往下推进，
 *              但主动触达门仍拦（只认 approved），红线客户是否发信留给人工决定（fail-closed）。
 */
export type ReviewAction = 'approve' | 'reject' | 'escalate' | 'override';

export const REVIEW_ACTIONS: readonly ReviewAction[] = ['approve', 'reject', 'escalate', 'override'];

export const REVIEW_ACTION_CN: Record<ReviewAction, string> = {
  approve: '通过（确认可开发）',
  reject: '不通过（不可开发）',
  escalate: '提交上级审核',
  override: '人工放行（解除红线）',
};

export const REVIEW_ACTION_TARGET: Record<ReviewAction, ReviewStatus> = {
  approve: 'approved',
  reject: 'rejected',
  escalate: 'escalated',
  override: 'overridden',
};

/** 可写入的目标状态（pending 是初始态，不是人工结论，不可被「改判」回去）。 */
export const REVIEW_TARGETS: readonly ReviewStatus[] = ['approved', 'rejected', 'escalated', 'overridden'];

export function isReviewTarget(s: unknown): s is ReviewStatus {
  return REVIEW_TARGETS.includes(s as ReviewStatus);
}

/** 各结论可选的起点状态（同态重复提交不算改判，故一律排除自身）。 */
export const REVIEW_TRANSITIONS: Record<ReviewStatus, readonly ReviewStatus[]> = {
  pending: ['approved', 'rejected', 'escalated', 'overridden'],
  approved: ['rejected', 'escalated', 'overridden'], // 已确认可开发 → 撤回不通过 / 送上级 / 红线放行
  rejected: ['approved', 'escalated', 'overridden'], // 不通过可申诉（放行或再送上级）
  escalated: ['approved', 'rejected', 'overridden'], // 上级判定：出终论，不再重复送审
  overridden: ['approved', 'rejected', 'escalated'], // 放行后可再核定
};

/** 背调状态中文（页面直接展示，不直出 review_status 码值）。 */
export const REVIEW_STATUS_CN: Record<ReviewStatus, string> = {
  pending: '待确认',
  approved: '已背调',
  rejected: '背调不通过',
  escalated: '上级审核中',
  overridden: '已改判',
};

export function isReviewStatus(s: string): s is ReviewStatus {
  return s === 'pending' || s === 'approved' || s === 'rejected' || s === 'escalated' || s === 'overridden';
}

export function canReviewTransition(from: ReviewStatus, to: ReviewStatus): boolean {
  return REVIEW_TRANSITIONS[from].includes(to);
}

/** 某结论在当前状态下是否可选（前端置灰与后端校验共用一处口径）。 */
export function isReviewActionAvailable(action: ReviewAction, from: ReviewStatus, redline?: unknown): boolean {
  const to = REVIEW_ACTION_TARGET[action];
  if (!canReviewTransition(from, to)) return false;
  // 红线报告不得判为「通过」：绕过人工复核即破坏 fail-closed
  return !(action === 'approve' && redline === true);
}

/**
 * 背调状态中文（与「S4已背调」同口径，服务端与页面共用，避免两处各写一份漂移）：
 * 红线且尚未出人工结论（pending）→ 红线待处理；已有人工结论的一律按结论展示（红线另有独立标记）。
 */
export function diligenceStatusLabel(reviewStatus: unknown, redline?: unknown): string {
  const raw = String(reviewStatus ?? '');
  const s: ReviewStatus = isReviewStatus(raw) ? raw : 'pending';
  if (redline === true && s === 'pending') return '红线待处理';
  return REVIEW_STATUS_CN[s];
}

// —— 通过与不通过判定规则（M6-03 可配置；存 compliance_rule(code='diligence_verdict')）——
/**
 * 判定规则只回答「查完怎么判」：绿灯（可判「通过」）的门槛与哪些红旗必须压成黄灯（需人工复核）。
 * 不通过（红灯）的触发条件是合规纪律，不在本规则内（制裁筛查命中即红线，红线报告不得判「通过」）。
 * 默认值 = 历史硬编码口径（8 层全验证、零待核实、付款风险与高风险国家一律降级）。
 */
export interface DiligenceVerdictRule {
  /** 判「通过」所需的已验证证据层数下限。1~8（= EVIDENCE_LAYERS 层数）。 */
  passMinVerifiedLayers: number;
  /** 判「通过」允许的最大待核实项（未查到 / 未验证）条数。0~20。 */
  passMaxPendingItems: number;
  /** 付款风险高/极高（触发深背调）时不得判「通过」，一律压黄灯人工复核。 */
  blockHighPaymentRisk: boolean;
  /** 命中高风险国家 / 存疑项时不得判「通过」，一律压黄灯人工复核。 */
  blockHighRiskCountry: boolean;
}

/** 默认判定规则（与旧 assessReport 硬编码行为等价，改动即生效于下一次背调执行）。 */
export const DEFAULT_DILIGENCE_VERDICT: DiligenceVerdictRule = {
  passMinVerifiedLayers: EVIDENCE_LAYERS.length,
  passMaxPendingItems: 0,
  blockHighPaymentRisk: true,
  blockHighRiskCountry: true,
};

/** 待核实项上限的可配范围（页面与校验共用一处口径）。 */
export const DILIGENCE_PENDING_ITEMS_CEILING = 20;

function intIn(v: unknown, min: number, max: number, def: number, key: string, warnings: string[]): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isInteger(n) || n < min || n > max) {
    warnings.push(`${key} 越界/非法（应为 ${min}~${max} 的整数），回落默认 ${def}`);
    return def;
  }
  return n;
}

function boolIn(v: unknown, def: boolean, key: string, warnings: string[]): boolean {
  if (typeof v !== 'boolean') {
    warnings.push(`${key} 非布尔值，回落默认 ${def ? '开启' : '关闭'}`);
    return def;
  }
  return v;
}

/** 校验并逐项回落判定规则；入参刻意放宽为可含非法值（供保存校验与读兜底共用）。 */
export function validateDiligenceVerdictRule(src: unknown): { rule: DiligenceVerdictRule; warnings: string[] } {
  const warnings: string[] = [];
  const s = (typeof src === 'object' && src !== null ? src : {}) as Record<string, unknown>;
  const d = DEFAULT_DILIGENCE_VERDICT;
  const maxLayers = EVIDENCE_LAYERS.length;
  const passMinVerifiedLayers = intIn(s.passMinVerifiedLayers, 1, maxLayers, d.passMinVerifiedLayers, '通过所需已验证证据层数', warnings);
  const passMaxPendingItems = intIn(s.passMaxPendingItems, 0, DILIGENCE_PENDING_ITEMS_CEILING, d.passMaxPendingItems, '允许待核实项上限', warnings);
  const blockHighPaymentRisk = boolIn(s.blockHighPaymentRisk, d.blockHighPaymentRisk, '付款风险高/极高不得判通过', warnings);
  const blockHighRiskCountry = boolIn(s.blockHighRiskCountry, d.blockHighRiskCountry, '命中高风险国家不得判通过', warnings);
  if (passMinVerifiedLayers >= maxLayers && passMaxPendingItems > 0) {
    warnings.push(
      `已验证证据层数要求满 ${maxLayers} 层时，待核实项上限（${passMaxPendingItems}）不会单独起作用（满层已验证即无待核实项），如需放宽请把层数下限调低`,
    );
  }
  return { rule: { passMinVerifiedLayers, passMaxPendingItems, blockHighPaymentRisk, blockHighRiskCountry }, warnings };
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
  /** 本次定级实际使用的判定规则快照（回显与审计用，避免事后改规则对不上口径）。 */
  verdictRule: DiligenceVerdictRule;
  /** 已验证的证据层数（判定依据之一，页面直接展示）。 */
  verifiedLayers: number;
}

/**
 * 评级（判定阈值由 DiligenceVerdictRule 给出，缺省回落领域默认）：
 *  - 红线（制裁命中 / 追加红线标记）→ red，即「不通过」候选，只能人工放行或判不通过；
 *  - 否则名单覆盖不全、待核实/已验证层数不达门槛、付款风险或高风险国家命中 → yellow（需人工复核）；
 *  - 全部满足门槛且无红旗 → green（可判「通过」）。
 * 强制纪律（不可配置）：名单覆盖非全量一律不给绿灯；任何情形都不自动"确认可开发"（须人工审核）。
 */
export function assessReport(
  input: ReportAssessmentInput,
  verdict: DiligenceVerdictRule = DEFAULT_DILIGENCE_VERDICT,
): ReportAssessment {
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

  const verifiedLayers = input.evidence.filter((e) => e.verified && !e.notFound).length;
  // 覆盖不全恒压黄灯（合规强制项：未核验 ≠ 无风险，不因配置放宽）。
  const coverageGap = screening.coverage !== 'full';
  const highRiskCountry = screening.hits.some((h) => h.kind === 'high_risk_country');
  const evidenceShort =
    pendingVerify.length > verdict.passMaxPendingItems || verifiedLayers < verdict.passMinVerifiedLayers;
  const paymentBlocked = verdict.blockHighPaymentRisk && deepDiligence;
  const countryBlocked = verdict.blockHighRiskCountry && highRiskCountry;

  let light: RiskLight;
  if (redline) {
    light = 'red';
  } else if (coverageGap || evidenceShort || paymentBlocked || countryBlocked) {
    light = 'yellow';
    if (countryBlocked) reasons.push('命中高风险国家/存疑项 → 需人工复核');
    if (pendingVerify.length > 0) reasons.push(`存在 ${String(pendingVerify.length)} 项待核实/未验证`);
    if (verifiedLayers < verdict.passMinVerifiedLayers) {
      reasons.push(
        `已验证证据 ${String(verifiedLayers)}/${String(EVIDENCE_LAYERS.length)} 层，未达判「通过」门槛（≥${String(verdict.passMinVerifiedLayers)} 层）`,
      );
    }
  } else {
    light = 'green';
    reasons.push(
      `已验证证据 ${String(verifiedLayers)}/${String(EVIDENCE_LAYERS.length)} 层（≥${String(verdict.passMinVerifiedLayers)} 层）、待核实 ${String(
        pendingVerify.length,
      )} 项（≤${String(verdict.passMaxPendingItems)} 项）、合规筛查无命中 → 可判「通过」（仍须人工确认）`,
    );
  }

  return {
    light,
    redline,
    reasons,
    pendingVerify,
    deepDiligence,
    // 绿即可直接人工确认；黄/红一律须人工复核（覆盖不全已在黄灯分支强制拦下，不再另算）。
    requiresManualReview: light !== 'green',
    coverageNote: screening.coverageNote,
    coverage: screening.coverage,
    verdictRule: { ...verdict },
    verifiedLayers,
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
 * 并行不叠加：非红线的 pending（背调进行中）与 escalated（等上级判定）不挂起首响钟，只拦触达（首响总时限照走）；
 * rejected（判定不可开发）同样只拦触达不动计时——结论已定，是否继续跟进由人工决定，不静默改阶段。
 * overridden（红线人工放行）仍拦触达：放行只解除挂起与阶段门，发件与否留给人工（fail-closed）。
 */
export function evaluateOutreach(input: OutreachInput): OutreachDecision {
  const redline = input.light === 'red';
  if (redline) {
    return { canOutreach: false, freeze: true, slaPause: true, reason: '红线冻结：拦截主动触达并挂起首响计时，待人工审批解除' };
  }
  if (input.reviewStatus === 'rejected') {
    return { canOutreach: false, freeze: false, slaPause: false, reason: '背调不通过：已判定不可开发，禁止主动触达（如需恢复须在背调页改判为通过）' };
  }
  if (input.reviewStatus === 'escalated') {
    return { canOutreach: false, freeze: false, slaPause: false, reason: '上级审核中：待判定后再确认可开发（首响计时并行不挂起）' };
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

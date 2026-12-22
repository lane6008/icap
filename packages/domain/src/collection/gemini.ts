// Gemini 联网搜索（渠道 gemini_search）—— 背调新增数据源的配置模型与取证纯逻辑（M9-01 / M3-01）。
// 本轮交付「配置面 + 检索意图口径 + 结果归一」的完整实现，不发起真实网络调用：
//   真实资源到位后，检索在新加坡前置区（region='sg'）执行，结果经摆渡回程落广州，PII 一律不出境。
// 纪律：apiKey 属敏感项（已含于 config/mask.DEFAULT_SECRET_CONFIG_KEYS），接口侧整键剥除不回显、留空即不改。
// 纯确定性逻辑，可 100% 单测；落库/调用由 ingest / diligence 服务在其上执行。

import { type EvidenceItem, type EvidenceLayer } from '../diligence/report.js';

export const GEMINI_MODELS = ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash'] as const;
export type GeminiModel = (typeof GEMINI_MODELS)[number];

/** Gemini 联网检索要求返回的语种（与询盘语种口径一致）。 */
export const GEMINI_LANGUAGES = ['en', 'zh', 'es', 'ru', 'pt', 'ja', 'de', 'fr', 'ar'] as const;

export const DEFAULT_GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

/** 数值区间（连接超时为「建立 API 连接的超时秒数」，非调度周期常量）。 */
export const GEMINI_LIMITS = {
  timeoutSec: { min: 5, max: 300 },
  maxOutputTokens: { min: 256, max: 8192 },
} as const;

/** 数据源 config jsonb 中 Gemini 渠道的生效形态。 */
export interface GeminiSearchConfig {
  apiEndpoint: string;
  model: string;
  /** 敏感项：原值落库、不回显；未录入为 null。 */
  apiKey?: string | null;
  /** Google Search grounding（联网检索接地）开关；关闭则退化为纯模型知识，不作背调取证依据。 */
  searchGrounding: boolean;
  timeoutSec: number;
  maxOutputTokens: number;
  language: string;
  /** 自动采集间隔（分）。背调场景只手动发起，通常留空；填写也不会进入定时调度（见 scenarioAllowsAuto）。 */
  pullIntervalMin?: number | null;
}

// eslint-disable-next-line icap/no-raw-time-constants -- 60 为 Gemini HTTP 单次请求超时上限（秒，连接+响应），非工作日历 SLA 计时
const DEFAULT_TIMEOUT_SEC = 60;

export const DEFAULT_GEMINI_SEARCH: GeminiSearchConfig = {
  apiEndpoint: DEFAULT_GEMINI_ENDPOINT,
  model: 'gemini-2.5-pro',
  apiKey: null,
  searchGrounding: true,
  timeoutSec: DEFAULT_TIMEOUT_SEC,
  maxOutputTokens: 2048,
  language: 'en',
  pullIntervalMin: null,
};

export type GeminiConfigInput = Partial<GeminiSearchConfig> | Record<string, unknown> | null | undefined;

function readString(v: unknown, def: string): string {
  return typeof v === 'string' && v.trim() ? v.trim() : def;
}

function readNumber(v: unknown, def: number): number {
  const n = typeof v === 'number' ? v : Number(typeof v === 'string' ? v.trim() : NaN);
  return Number.isFinite(n) ? n : def;
}

/** 归一 Gemini 配置：缺失/非法项回落默认值（不抛异常，供保存前后各调用一次）。 */
export function normalizeGeminiConfig(input: GeminiConfigInput): GeminiSearchConfig {
  const src = (input ?? {}) as Record<string, unknown>;
  const language = readString(src.language, DEFAULT_GEMINI_SEARCH.language);
  return {
    apiEndpoint: readString(src.apiEndpoint, DEFAULT_GEMINI_SEARCH.apiEndpoint),
    model: readString(src.model, DEFAULT_GEMINI_SEARCH.model),
    apiKey: typeof src.apiKey === 'string' && src.apiKey.trim() ? src.apiKey.trim() : (src.apiKey ?? null) as string | null,
    searchGrounding: src.searchGrounding === false ? false : true,
    timeoutSec: readNumber(src.timeoutSec, DEFAULT_GEMINI_SEARCH.timeoutSec),
    maxOutputTokens: readNumber(src.maxOutputTokens, DEFAULT_GEMINI_SEARCH.maxOutputTokens),
    language: (GEMINI_LANGUAGES as readonly string[]).includes(language) ? language : DEFAULT_GEMINI_SEARCH.language,
    pullIntervalMin:
      src.pullIntervalMin === null || src.pullIntervalMin === undefined || src.pullIntervalMin === ''
        ? null
        : readNumber(src.pullIntervalMin, 0) || null,
  };
}

/**
 * 校验 Gemini 配置，返回中文错误清单（空数组=合法）。
 * 硬项：端点必须 https（凭据跨网传输）、模型/语种在枚举内、联网接地开启才可用于背调、数值在区间内。
 */
export function validateGeminiConfig(input: GeminiConfigInput): string[] {
  const errs: string[] = [];
  const cfg = normalizeGeminiConfig(input);
  // 自动采集间隔单独判：留空（undefined/null/空串）是合法语义「不参与定时采集」，只有填了才要求 > 0。
  const rawInterval = (input as Record<string, unknown> | null | undefined)?.pullIntervalMin;
  const intervalFilled = rawInterval !== undefined && rawInterval !== null && rawInterval !== '';
  if (intervalFilled && (!Number.isFinite(Number(rawInterval)) || Number(rawInterval) <= 0)) {
    errs.push('自动采集间隔须大于 0 分钟（不参与定时采集请留空）');
  }
  if (!/^https:\/\//i.test(cfg.apiEndpoint)) errs.push('API 端点必须以 https:// 开头（凭据不得明文跨网传输）');
  if (!(GEMINI_MODELS as readonly string[]).includes(cfg.model)) errs.push(`模型不在支持清单：${cfg.model}`);
  if (cfg.timeoutSec < GEMINI_LIMITS.timeoutSec.min || cfg.timeoutSec > GEMINI_LIMITS.timeoutSec.max) {
    errs.push(`连接超时须在 ${GEMINI_LIMITS.timeoutSec.min}~${GEMINI_LIMITS.timeoutSec.max} 秒之间`);
  }
  if (cfg.maxOutputTokens < GEMINI_LIMITS.maxOutputTokens.min || cfg.maxOutputTokens > GEMINI_LIMITS.maxOutputTokens.max) {
    errs.push(`最大输出 token 须在 ${GEMINI_LIMITS.maxOutputTokens.min}~${GEMINI_LIMITS.maxOutputTokens.max} 之间`);
  }
  if (!cfg.searchGrounding) errs.push('未开启 Google Search grounding：关闭后仅为模型内置知识，不得作为背调取证依据');
  return errs;
}

// —— 检索意图：按 8 层证据链拆角度，逐角度一条查询意图，报告可按角度回溯 ——
export interface GeminiQueryAngle {
  key: string;
  label: string;
  /** 该角度取证的证据层（对齐 diligence/report 的 EVIDENCE_LAYERS）。 */
  layers: EvidenceLayer[];
}

export const GEMINI_QUERY_ANGLES: GeminiQueryAngle[] = [
  { key: 'entity', label: '企业主体与工商注册信息', layers: ['entity'] },
  { key: 'control', label: '股权结构与关联控制关系', layers: ['control'] },
  { key: 'operation', label: '经营能力、产品与业务规模', layers: ['operation'] },
  { key: 'trade', label: '贸易行为与进出口记录', layers: ['trade'] },
  { key: 'financial', label: '财务信用与付款口碑', layers: ['financial'] },
  { key: 'judicial', label: '司法风险与涉诉/破产记录', layers: ['judicial'] },
  { key: 'compliance', label: '制裁、出口管制与合规负面舆情', layers: ['compliance'] },
  { key: 'identity', label: '联系人身份、职位与真实性核实', layers: ['identity'] },
];

/** 待核实主体（只允许公开信息出境，字段口径对齐 ferry/task 的 EXPORTABLE_FIELDS）。 */
export interface DiligenceSubject {
  companyName?: string | null;
  domain?: string | null;
  country?: string | null;
  contactName?: string | null;
  publicProfileUrl?: string | null;
}

/** 单角度检索结论（真实调用返回后按此归一；notFound 明示「未查到」，不等同无风险）。 */
export interface GeminiFinding {
  angle: string;
  layer: EvidenceLayer;
  conclusion: string;
  sourceUrls: string[];
  confidence: 'high' | 'medium' | 'low';
  notFound?: boolean;
  observedAt: string;
}

/** 构造联网检索提示词：明确角色、仅公开信息、逐角度、强制给出来源 URL 与「未查到」声明。 */
export function buildGeminiPrompt(
  subject: DiligenceSubject,
  angles: GeminiQueryAngle[] = GEMINI_QUERY_ANGLES,
  language: string = DEFAULT_GEMINI_SEARCH.language,
): string {
  const ident = [
    subject.companyName ? `Company: ${subject.companyName}` : null,
    subject.domain ? `Website domain: ${subject.domain}` : null,
    subject.country ? `Country: ${subject.country}` : null,
    subject.contactName ? `Contact person: ${subject.contactName}` : null,
    subject.publicProfileUrl ? `Public profile: ${subject.publicProfileUrl}` : null,
  ]
    .filter(Boolean)
    .join(' | ');
  const angleList = angles.map((a, i) => `${i + 1}. ${a.key} — ${a.label}`).join('\n');
  return [
    'You are a foreign-trade counterparty due-diligence researcher. Use live web search and cite every claim.',
    `Subject: ${ident || 'unknown'}`,
    '',
    'Investigate ONLY publicly available information, from these angles:',
    angleList,
    '',
    'Rules:',
    '- Return JSON: {"findings":[{"angle","conclusion","sourceUrls":[],"confidence":"high|medium|low","notFound":bool}]}.',
    '- Every conclusion MUST carry at least one source URL; never invent sources.',
    '- If nothing verifiable is found for an angle, set notFound=true and say so; do NOT treat absence of evidence as absence of risk.',
    `- Write conclusions in language code "${language}" unless overridden.`,
  ].join('\n');
}

/** 把检索结论折成背调报告的 8 层证据链条目（未带来源 URL 的结论降为待核实，不静默记为已验证）。 */
export function geminiFindingsToEvidence(
  findings: readonly GeminiFinding[] | null | undefined,
  fallbackSource = 'gemini_web_search',
): EvidenceItem[] {
  const now = new Date().toISOString();
  return (findings ?? []).map((f) => ({
    layer: f.layer,
    conclusion: f.conclusion,
    source: f.sourceUrls?.length ? `${fallbackSource}: ${f.sourceUrls.join(', ')}` : fallbackSource,
    observedAt: f.observedAt || now,
    verified: !f.notFound && !!f.sourceUrls?.length && f.confidence === 'high',
    notFound: !!f.notFound,
  }));
}

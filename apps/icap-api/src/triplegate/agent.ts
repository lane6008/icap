// 三道关启发式信号器（WP-05）。
// 真实场景由 agent-core 的三道关 Agent（LLM 意图识别/抽取/翻译）产出信号；本阶段为可 100% 测的确定性启发式，
// 输出与 @icap/domain runTripgate 期望的 TriageInput 对齐（filter/identify/scoreDims/identity/countries）。
// 绝不静默放行：无信号即低置信 → 由 tripgate 归入人工队列。
import { collectCountrySignals, type FilterSignals, type IdentitySignals, type ScoreDimensions } from '@icap/domain';

/** 三道关入参：hints 除身份强键外，还接受显式国别（手工录入 / 名片解析 / 新加坡前置区回传）。 */
export type AgentHints = Partial<IdentitySignals> & { country?: string | null; destination?: string | null };

export interface AgentInput {
  body: string;
  subject?: string | null;
  hints?: AgentHints;
}

export interface AgentAnalysis {
  filter: FilterSignals;
  /** 询盘国别信号（ISO alpha-2 大写）：M6-01 采集过滤的剔除/目标国家比对口径。 */
  countries: string[];
  elements: Record<string, unknown>;
  extractConfidence: number;
  scoreDims: ScoreDimensions;
  identity: IdentitySignals;
}

const PHISHING = /\b(western union|wire transfer|bank details|beneficiary|swift code.*free|money transfer|inheritance)\b/i;
const PRICE_FISHING = /\b(free sample|price list|catalog(ue)?|just (checking|comparing)|competitor|market research)\b/i;
const FREIGHT = /\b(freight|shipping agent|logistics|customs clearance|forwarder|fcl|lcl)\b/i;
const SPAM = /\b(opt[- ]?out|unsubscribe|mass market|% ?discount|viagra|crypto bonus)\b/i;
const URGENT = /\b(urgent|asap|immediately|within \d+ ?(days|hours)|asap)\b/i;

const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/;
const QTY_RE = /\b(\d[\d,]*)\s*(pcs|pieces|units|sets|tons?|kgs?|meters?|m)\b/i;
const BUDGET_RE = /(\$|usd|€|eur)\s?\d[\d,.]*/i;
const PORT_RE = /\b(?:to|port of|desti\w+)\s+([A-Z][a-zA-Z ]{2,20})/;

function ratioSignals(text: string): FilterSignals {
  return {
    phishing: PHISHING.test(text) ? 0.9 : 0.05,
    price_fishing: PRICE_FISHING.test(text) ? 0.7 : 0.1,
    freight: FREIGHT.test(text) ? 0.65 : 0.1,
    spam: SPAM.test(text) ? 0.9 : 0.05,
  };
}

/** 启发式分析原始文本 → 三道关信号（供纯函数 runTripgate 判定）。 */
export function analyzeRaw(input: AgentInput): AgentAnalysis {
  const text = `${input.subject ?? ''}\n${input.body ?? ''}`;
  const hints = input.hints ?? {};

  const emailMatch = text.match(EMAIL_RE);
  const email = hints.email ?? emailMatch?.[0] ?? null;

  const elements: Record<string, unknown> = {};
  const qty = text.match(QTY_RE);
  if (qty) elements.qty = Number((qty[1] ?? '0').replace(/,/g, ''));
  const budget = text.match(BUDGET_RE);
  if (budget) elements.budget = budget[0];
  const port = text.match(PORT_RE);
  if (port) elements.destination_port = (port[1] ?? '').trim();
  // 产品：优先 hint/subject 首段，退化取正文首词（演示口径）
  const product = (hints as { product?: string }).product ?? (input.subject ? input.subject.trim() : null);
  if (product) elements.product = product;

  const filled = Object.keys(elements).length;
  const extractConfidence = Math.min(0.95, 0.45 + 0.15 * filled);

  const identity: IdentitySignals = {
    email,
    companyName: hints.companyName ?? null,
    domain: hints.domain ?? (email ? email.split('@')[1] : null),
    phone: hints.phone ?? null,
    address: hints.address ?? null,
  };

  const scoreDims: ScoreDimensions = {
    background: 50 + (identity.companyName ? 20 : 0) + (identity.domain ? 10 : 0),
    completeness: Math.min(100, filled * 22 + 20),
    urgency: URGENT.test(text) ? 85 : 40,
    match: elements.product ? 70 : 30,
    history: 30, // 历史互动需 M5 主数据，首采基线 30
  };

  // 国别只取结构化线索：显式字段 → 带标签写法（Country:/国家：/Ship to:）→ 邮箱 ccTLD 兜底。
  const countries = collectCountrySignals({ values: [hints.country, hints.destination], text, email });

  return { filter: { ...ratioSignals(text), countries }, countries, elements, extractConfidence, scoreDims, identity };
}

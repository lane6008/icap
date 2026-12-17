// 新加坡前置区 Agent（审核）提供者：判定「是否产品询盘 / 是否代表公司 / 各身份字段归属 / 正文剔除纯个人身份」。
//
// 纪律（用户定稿 2026-12-14）：
//  - PII 仅指**纯个人身份**；代表公司的身份信息必须保留 —— 这是 Agent 要解决的关键。
//  - Agent 只产出**信号**（AgentJudgement）；保留/剔除/舍弃的最终判定由 @icap/domain 的
//    decideAgentReview 确定性完成（含 fail-closed），本文件不做放行决定。
//  - 启发式实现可在无 LLM 凭据时跑通联调；LLM 实现走可配置 HTTP 端点，失败即抛错（上层按舍弃处理）。
import {
  isFreeEmailDomain,
  type AgentJudgement,
  type AgentReviewRule,
  type AgentReviewScope,
  type IdentityCandidate,
} from '@icap/domain';

export interface AgentCandidate {
  field: string;
  value: string;
}

export interface AgentInput {
  scope: AgentReviewScope;
  rawSubject?: string | null;
  rawBody: string;
  /** 采集适配器给出的候选身份字段（尚未判定归属）。 */
  candidates: AgentCandidate[];
  companyName?: string | null;
  domain?: string | null;
  website?: string | null;
}

export interface AgentProvider {
  readonly name: string;
  readonly promptVersion: string;
  judge(input: AgentInput, rule: AgentReviewRule): Promise<AgentJudgement>;
}

// —— 启发式信号词（确定性，可复现）——
const INQUIRY_KEYWORDS: readonly string[] = [
  'inquiry',
  'enquiry',
  'quote',
  'quotation',
  'rfq',
  'price',
  'pricing',
  'sample',
  'order',
  'quantity',
  'pcs',
  'moq',
  'bottle',
  'jar',
  'packaging',
  'cap',
  'pump',
  '询盘',
  '询价',
  '报价',
  '采购',
  '样品',
  '数量',
  '起订',
];

const COMPANY_SUFFIXES: readonly string[] = [
  'ltd',
  'limited',
  'llc',
  'inc',
  'corp',
  'co.,',
  'gmbh',
  'bv',
  'pty',
  'plc',
  's.a',
  'srl',
  '有限公司',
  '股份有限公司',
  '集团',
];

const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/g;

function countHits(text: string, words: readonly string[]): number {
  const lower = text.toLowerCase();
  let n = 0;
  for (const w of words) if (lower.includes(w)) n += 1;
  return n;
}

/** 是否处于「商务语境」：有公司名 + （企业邮箱或域名/官网任一）。 */
function isBusinessContext(input: AgentInput, rule: AgentReviewRule): boolean {
  if (!input.companyName || input.companyName.trim() === '') return false;
  if (input.domain || input.website) return true;
  return input.candidates.some((c) => c.field === 'companyEmail' && !isFreeEmailDomain(c.value, rule));
}

/** 单个候选身份字段的归属判定（启发式）。 */
function classifyCandidate(c: AgentCandidate, input: AgentInput, rule: AgentReviewRule, business: boolean): IdentityCandidate {
  const value = (c.value ?? '').trim();
  if (rule.personalFields.includes(c.field)) return { field: c.field, value, kind: 'person', confidence: 0.95 };
  switch (c.field) {
    case 'companyName':
    case 'domain':
    case 'website':
      return { field: c.field, value, kind: 'company', confidence: 0.9 };
    case 'companyEmail':
      return isFreeEmailDomain(value, rule)
        ? { field: c.field, value, kind: business ? 'uncertain' : 'person', confidence: business ? 0.5 : 0.8 }
        : { field: c.field, value, kind: 'company', confidence: 0.85 };
    case 'contactName':
      return business ? { field: c.field, value, kind: 'company', confidence: 0.78 } : { field: c.field, value, kind: 'uncertain', confidence: 0.5 };
    case 'companyPhone':
    case 'socialAccount':
      // 电话/社媒公私难辨：商务语境（有公司名 + 企业邮箱/域名）判为代表公司，否则判不了。
      return business ? { field: c.field, value, kind: 'company', confidence: 0.72 } : { field: c.field, value, kind: 'uncertain', confidence: 0.45 };
    default:
      return { field: c.field, value, kind: 'uncertain', confidence: 0.4 };
  }
}

/** 剔除正文中的纯个人身份片段：免费邮箱域邮箱 + 被判为 person 的候选值。 */
function redactBody(body: string, personValues: string[], rule: AgentReviewRule): { redacted: string; residual: number } {
  let out = body ?? '';
  out = out.replace(EMAIL_RE, (m) => (isFreeEmailDomain(m, rule) ? '[REDACTED:personal-email]' : m));
  for (const v of personValues) {
    if (v && v.length >= 3) out = out.split(v).join('[REDACTED:personal]');
  }
  // 复扫：残留的免费邮箱域邮箱 / 纯个人值
  let residual = 0;
  const emails = out.match(EMAIL_RE) ?? [];
  for (const e of emails) if (isFreeEmailDomain(e, rule)) residual += 1;
  for (const v of personValues) if (v && v.length >= 3 && out.includes(v)) residual += 1;
  return { redacted: out, residual };
}

/** 启发式 Agent（无 LLM 依赖，可复现）。 */
export class HeuristicAgentProvider implements AgentProvider {
  readonly name = 'heuristic';
  readonly promptVersion = 'v1';

  async judge(input: AgentInput, rule: AgentReviewRule): Promise<AgentJudgement> {
    const text = `${input.rawSubject ?? ''}\n${input.rawBody ?? ''}`;
    const hits = countHits(text, INQUIRY_KEYWORDS);
    const isProductInquiry = hits > 0;
    const inqConf = hits >= 2 ? 0.85 : hits === 1 ? 0.6 : 0.2;

    const companyName = (input.companyName ?? '').trim();
    const suffixHit = countHits(companyName, COMPANY_SUFFIXES) > 0;
    const business = isBusinessContext(input, rule);
    const representsCompany = companyName !== '';
    const compConf = !representsCompany ? 0.2 : input.domain || input.website ? 0.9 : suffixHit ? 0.85 : 0.7;

    const identities = (input.candidates ?? []).map((c) => classifyCandidate(c, input, rule, business));
    const personValues = identities.filter((i) => i.kind === 'person').map((i) => i.value);
    const { redacted, residual } = redactBody(input.rawBody ?? '', personValues, rule);

    return {
      isProductInquiry,
      isProductInquiryConfidence: inqConf,
      representsCompany,
      representsCompanyConfidence: compConf,
      identities,
      redactedBody: redacted,
      redactionConfidence: residual === 0 ? 0.9 : 0.4,
      residualPersonal: residual,
      model: this.name,
      promptVersion: this.promptVersion,
    };
  }
}

/**
 * LLM Agent（HTTP 端点）。契约：POST {scope, rawSubject, rawBody, candidates, companyName, domain, website, rule}
 * → 200 AgentJudgement JSON。端点不可用/契约不符 → 抛错（上层按 fail-closed 舍弃，不静默放行）。
 */
export class LlmAgentProvider implements AgentProvider {
  readonly name: string;
  readonly promptVersion: string;
  constructor(
    private readonly endpoint: string,
    private readonly apiKey: string | undefined,
    private readonly timeoutMs: number,
  ) {
    this.name = process.env.ICAP_AGENT_MODEL ?? 'llm-http';
    this.promptVersion = process.env.ICAP_AGENT_PROMPT_VERSION ?? 'v1';
  }

  async judge(input: AgentInput, rule: AgentReviewRule): Promise<AgentJudgement> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
        },
        body: JSON.stringify({ ...input, rule }),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`agent endpoint ${res.status}`);
      const j = (await res.json()) as Partial<AgentJudgement>;
      if (typeof j.isProductInquiry !== 'boolean' || typeof j.representsCompany !== 'boolean' || !Array.isArray(j.identities)) {
        throw new Error('agent endpoint 返回契约不符');
      }
      return {
        isProductInquiry: j.isProductInquiry,
        isProductInquiryConfidence: Number(j.isProductInquiryConfidence ?? 0),
        representsCompany: j.representsCompany,
        representsCompanyConfidence: Number(j.representsCompanyConfidence ?? 0),
        identities: j.identities as IdentityCandidate[],
        redactedBody: typeof j.redactedBody === 'string' ? j.redactedBody : '',
        redactionConfidence: Number(j.redactionConfidence ?? 0),
        residualPersonal: Number(j.residualPersonal ?? 0),
        model: j.model ?? this.name,
        promptVersion: j.promptVersion ?? this.promptVersion,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

/** 按环境变量选择 provider：配了 ICAP_AGENT_ENDPOINT 用 LLM，否则启发式。 */
export function createAgentProvider(): AgentProvider {
  const endpoint = process.env.ICAP_AGENT_ENDPOINT;
  if (!endpoint) return new HeuristicAgentProvider();
  return new LlmAgentProvider(endpoint, process.env.ICAP_AGENT_API_KEY, Number(process.env.ICAP_AGENT_TIMEOUT_MS ?? '20000'));
}

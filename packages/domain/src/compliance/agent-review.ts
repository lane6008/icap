// 境外（新加坡前置区）Agent 审核规则纯逻辑（M6 新增规则码：sg_agent_review）。
//
// 用户定稿口径（2026-12-14）：
//  - PII 仅指「纯个人身份」；**代表公司的身份信息必须保留**（这是 Agent 要解决的关键）。
//  - A 询盘：必须是产品询盘 + 必须代表公司 + 去掉纯个人身份；**判断不了就整条舍弃**（fail-closed，
//    因为运营在广州、无法人工审核）。
//  - B 背调：剔除 PII 与「不能判定为非 PII 的个人信息」——即**字段级剔除**（不整条丢弃），
//    公司级信息仍落库并可摆渡。
//  - 规则在 M6 可维护，修改须审核 + 会签（治理在 API 层；本模块只做确定性判定，可 100% 单测）。
//
// 纪律：Agent（LLM/启发式）只提供**信号**（是否询盘/是否公司/各身份字段归属/正文剔除结果），
//   本模块做确定性阈值判定与 fail-closed 兜底；合规强制项不可被配置关闭。
// 禁裸时间常量规则：本模块不含时间常量。

import type { EvidenceLayer } from '../diligence/report.js';

// —— 身份归属三分类：代表公司 / 纯个人 / 判不了 ——
export const IDENTITY_KINDS = ['company', 'person', 'uncertain'] as const;
export type IdentityKind = (typeof IDENTITY_KINDS)[number];

export const AGENT_REVIEW_SCOPES = ['inquiry', 'diligence'] as const;
export type AgentReviewScope = (typeof AGENT_REVIEW_SCOPES)[number];

/** 判定不确定时的处置：询盘=整条舍弃；背调=仅剔除该字段。 */
export const UNCERTAIN_POLICIES = ['discard_record', 'drop_field'] as const;
export type UncertainPolicy = (typeof UNCERTAIN_POLICIES)[number];

/** 不确定处置口径 → 中文（页面列表用；不直出码值）。 */
export const UNCERTAIN_POLICY_LABEL: Record<UncertainPolicy, string> = {
  discard_record: '整条舍弃',
  drop_field: '仅剔除该字段',
};

/** 单个身份字段的 Agent 判定。 */
export interface IdentityCandidate {
  field: string;
  value: string;
  kind: IdentityKind;
  /** 归属判定置信度 0..1。 */
  confidence: number;
}

/** Agent（LLM 或启发式）产出的原始信号；本模块只消费，不产生。 */
export interface AgentJudgement {
  isProductInquiry: boolean;
  isProductInquiryConfidence: number;
  representsCompany: boolean;
  representsCompanyConfidence: number;
  /** 各身份字段的归属判定（含公司名/域名/官网/联系人/邮箱/电话/社媒等）。 */
  identities: IdentityCandidate[];
  /** 剔除纯个人身份片段后的自由文本。 */
  redactedBody: string;
  /** 正文剔除置信度 0..1。 */
  redactionConfidence: number;
  /** 剔除后复扫仍残留的纯个人身份片段数（>0 一律舍弃，fail-closed）。 */
  residualPersonal: number;
  model: string;
  promptVersion: string;
}

/** M6 可维护的 Agent 审核规则（合规强制项不可关闭，校验时强制置真/抬升）。 */
export interface AgentReviewRule {
  /** 必须确为产品询盘（合规强制）。 */
  requireProductInquiry: boolean;
  /** 必须代表公司（合规强制）。 */
  requireCompany: boolean;
  /** 剔除纯个人身份（合规强制）。 */
  dropPersonalIdentity: boolean;
  /** 自由文本必须先剔除纯个人身份才可摆渡（合规强制）。 */
  redactFreeText: boolean;
  /** 询盘：身份判不了 → 整条舍弃（合规强制）。 */
  uncertainPolicyInquiry: UncertainPolicy;
  /** 背调：身份判不了 → 仅剔除该字段（合规强制）。 */
  uncertainPolicyDiligence: UncertainPolicy;
  /** 判定置信度下限（低于即舍弃）；合规下限 0.5，不可调低。 */
  minConfidence: number;
  /** 正文剔除置信度下限（低于即舍弃）；合规下限 0.5，不可调低。 */
  minRedactionConfidence: number;
  /** 免费邮箱域（判为纯个人/不确定的强信号）。 */
  freeEmailDomains: string[];
  /** 代表公司的身份字段（保留）。 */
  companyFields: string[];
  /** 纯个人身份字段（一律剔除）。 */
  personalFields: string[];
}

// 合规下限：置信度阈值不得低于此值（防止把 fail-closed 调成"全放行"）。
const MIN_CONFIDENCE_FLOOR = 0.5;

export const DEFAULT_FREE_EMAIL_DOMAINS: readonly string[] = [
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.uk',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'aol.com',
  'icloud.com',
  'me.com',
  'proton.me',
  'protonmail.com',
  'qq.com',
  '163.com',
  '126.com',
  'sina.com',
  'foxmail.com',
  'yeah.net',
];

export const DEFAULT_COMPANY_FIELDS: readonly string[] = [
  'companyName',
  'domain',
  'website',
  'companyEmail',
  'companyPhone',
  'contactName',
  'socialAccount',
];

export const DEFAULT_PERSONAL_FIELDS: readonly string[] = [
  'personalEmail',
  'personalPhone',
  'personalSocial',
  'idNumber',
  'homeAddress',
  'personalMessenger',
];

/**
 * 身份字段码 → 中文（页面列表用）。
 * 与 DEFAULT_COMPANY_FIELDS / DEFAULT_PERSONAL_FIELDS 同源；未登记字段原样返回（不臆造中文名）。
 */
export const IDENTITY_FIELD_LABEL: Record<string, string> = {
  companyName: '公司名称',
  domain: '企业域名',
  website: '官网',
  companyEmail: '公司邮箱',
  companyPhone: '公司电话',
  contactName: '联系人姓名',
  socialAccount: '公司社媒账号',
  personalEmail: '个人邮箱',
  personalPhone: '个人电话',
  personalSocial: '个人社媒账号',
  idNumber: '身份证件号',
  homeAddress: '家庭住址',
  personalMessenger: '个人通讯账号',
};

export const DEFAULT_AGENT_REVIEW_RULE: AgentReviewRule = {
  requireProductInquiry: true,
  requireCompany: true,
  dropPersonalIdentity: true,
  redactFreeText: true,
  uncertainPolicyInquiry: 'discard_record',
  uncertainPolicyDiligence: 'drop_field',
  minConfidence: 0.7,
  minRedactionConfidence: 0.8,
  freeEmailDomains: [...DEFAULT_FREE_EMAIL_DOMAINS],
  companyFields: [...DEFAULT_COMPANY_FIELDS],
  personalFields: [...DEFAULT_PERSONAL_FIELDS],
};

export interface AgentRuleValidation {
  ok: boolean;
  resolved: AgentReviewRule;
  warnings: string[];
}

function ratioFloor(v: unknown, def: number, key: string, warnings: string[]): number {
  // 缺省 = 沿用默认（不告警）；仅当显式给了非法值/越界值才告警回落。
  if (v === undefined || v === null) return def;
  if (typeof v !== 'number' || Number.isNaN(v) || v < 0 || v > 1) {
    warnings.push(`${key} 越界/非法，回落默认 ${def}`);
    return def;
  }
  if (v < MIN_CONFIDENCE_FLOOR) {
    warnings.push(`${key}=${v} 低于合规下限 ${MIN_CONFIDENCE_FLOOR}（fail-closed 不可调低），已抬升`);
    return MIN_CONFIDENCE_FLOOR;
  }
  return v;
}

function strList(v: unknown, def: readonly string[], key: string, warnings: string[]): string[] {
  if (v == null) return [...def];
  if (!Array.isArray(v)) {
    warnings.push(`${key} 非数组，回落默认`);
    return [...def];
  }
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== 'string') {
      warnings.push(`${key} 含非字符串项，已忽略`);
      continue;
    }
    const s = item.trim();
    if (s !== '' && !out.includes(s)) out.push(s);
  }
  return out;
}

/**
 * 校验并回落 M6 Agent 审核规则。
 * 合规强制项（必须询盘/必须公司/剔除纯个人/正文脱敏/不确定即舍弃或剔除）一律强制置真/固定口径，
 * 置信度阈值不得低于合规下限——避免通过配置把 fail-closed 改成"全放行"。
 */
export function validateAgentReviewRule(r: Partial<AgentReviewRule> | null | undefined): AgentRuleValidation {
  const warnings: string[] = [];
  const src = r ?? {};
  const enforceTrue = (v: boolean | undefined, key: string): boolean => {
    if (v === false) warnings.push(`${key} 为合规强制项，不可关闭，已强制置真`);
    return true;
  };
  const enforcePolicy = (v: unknown, want: UncertainPolicy, key: string): UncertainPolicy => {
    if (v === undefined || v === null) return want; // 缺省沿用强制口径
    if (v !== want) warnings.push(`${key} 为合规强制口径（${want}），不可更改，已强制回落`);
    return want;
  };
  const resolved: AgentReviewRule = {
    requireProductInquiry: enforceTrue(src.requireProductInquiry, 'requireProductInquiry'),
    requireCompany: enforceTrue(src.requireCompany, 'requireCompany'),
    dropPersonalIdentity: enforceTrue(src.dropPersonalIdentity, 'dropPersonalIdentity'),
    redactFreeText: enforceTrue(src.redactFreeText, 'redactFreeText'),
    uncertainPolicyInquiry: enforcePolicy(src.uncertainPolicyInquiry, 'discard_record', 'uncertainPolicyInquiry'),
    uncertainPolicyDiligence: enforcePolicy(src.uncertainPolicyDiligence, 'drop_field', 'uncertainPolicyDiligence'),
    minConfidence: ratioFloor(src.minConfidence, DEFAULT_AGENT_REVIEW_RULE.minConfidence, 'minConfidence', warnings),
    minRedactionConfidence: ratioFloor(
      src.minRedactionConfidence,
      DEFAULT_AGENT_REVIEW_RULE.minRedactionConfidence,
      'minRedactionConfidence',
      warnings,
    ),
    freeEmailDomains: strList(src.freeEmailDomains, DEFAULT_FREE_EMAIL_DOMAINS, 'freeEmailDomains', warnings),
    companyFields: strList(src.companyFields, DEFAULT_COMPANY_FIELDS, 'companyFields', warnings),
    personalFields: strList(src.personalFields, DEFAULT_PERSONAL_FIELDS, 'personalFields', warnings),
  };
  return { ok: warnings.length === 0, resolved, warnings };
}

/** 取某 scope 的不确定处置口径。 */
export function uncertainPolicyFor(scope: AgentReviewScope, rule: AgentReviewRule): UncertainPolicy {
  return scope === 'inquiry' ? rule.uncertainPolicyInquiry : rule.uncertainPolicyDiligence;
}

/** 邮箱域名（用于免费邮箱域判定）。 */
export function emailDomainOf(value: string): string | null {
  const at = value.lastIndexOf('@');
  if (at < 0) return null;
  const d = value.slice(at + 1).trim().toLowerCase();
  return d === '' ? null : d;
}

/** 是否免费邮箱域（纯个人/不确定的强信号）。 */
export function isFreeEmailDomain(value: string, rule: AgentReviewRule): boolean {
  const d = emailDomainOf(value);
  return d !== null && rule.freeEmailDomains.includes(d);
}

export interface KeptIdentity {
  field: string;
  value: string;
}
export interface DroppedIdentity {
  field: string;
  value: string;
  kind: IdentityKind;
  reason: string;
}

export interface AgentReviewDecision {
  scope: AgentReviewScope;
  accepted: boolean;
  /** 舍弃原因（accepted=false 时非空）。 */
  discardReason: string | null;
  reasons: string[];
  kept: KeptIdentity[];
  dropped: DroppedIdentity[];
  /** 可摆渡的自由文本（已剔除纯个人身份；accepted=false 时为空串）。 */
  body: string;
  /** 本条综合置信度（取各判定置信度最小值）。 */
  confidence: number;
  model: string;
  promptVersion: string;
}

function clamp01(v: number): number {
  if (Number.isNaN(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * 身份策略：按归属分类 + 置信度 + 字段白/黑名单决定保留/剔除。
 *  - person（纯个人身份）→ 一律剔除；
 *  - uncertain（判不了）→ 按 scope 口径：询盘整条舍弃 / 背调仅剔除该字段；
 *  - company（代表公司）→ 保留（置信度不足按 uncertain 处理，fail-closed）；
 *  - personalFields 黑名单字段即便被判 company 也剔除（防误判）。
 */
export function applyIdentityPolicy(
  identities: IdentityCandidate[],
  rule: AgentReviewRule,
  scope: AgentReviewScope,
): { kept: KeptIdentity[]; dropped: DroppedIdentity[]; uncertainHit: boolean } {
  const kept: KeptIdentity[] = [];
  const dropped: DroppedIdentity[] = [];
  let uncertainHit = false;
  const policy = uncertainPolicyFor(scope, rule);

  for (const it of identities) {
    if (!it || typeof it.field !== 'string') continue;
    const value = typeof it.value === 'string' ? it.value.trim() : '';
    if (value === '') continue;
    const conf = clamp01(it.confidence ?? 0);
    const kind: IdentityKind = conf < rule.minConfidence && it.kind === 'company' ? 'uncertain' : it.kind;

    if (rule.personalFields.includes(it.field)) {
      dropped.push({ field: it.field, value, kind: 'person', reason: '纯个人身份字段（黑名单），一律剔除' });
      continue;
    }
    if (kind === 'person') {
      dropped.push({ field: it.field, value, kind, reason: '判定为纯个人身份，剔除' });
      continue;
    }
    if (kind === 'uncertain') {
      uncertainHit = true;
      if (policy === 'drop_field') {
        dropped.push({ field: it.field, value, kind, reason: `无法判定是否代表公司（置信 ${conf.toFixed(2)}），按背调口径剔除该字段` });
        continue;
      }
      // discard_record：调用方据 uncertainHit 整条舍弃；此处不保留该字段。
      dropped.push({ field: it.field, value, kind, reason: `无法判定是否代表公司（置信 ${conf.toFixed(2)}），按询盘口径整条舍弃` });
      continue;
    }
    // company：仅保留白名单内的公司身份字段（未登记字段按不确定处理，fail-closed）
    if (!rule.companyFields.includes(it.field)) {
      uncertainHit = true;
      dropped.push({ field: it.field, value, kind: 'uncertain', reason: '未登记为公司身份字段，按不确定处理' });
      continue;
    }
    kept.push({ field: it.field, value });
  }
  return { kept, dropped, uncertainHit };
}

/**
 * 总判定（fail-closed）：
 *  - 询盘：必须产品询盘 + 必须代表公司（置信度不足即舍弃）+ 正文非空且剔除达标；
 *  - 背调：不要求「产品询盘」，但必须代表公司；正文可空（以公司级取证结论为主）；
 *  - 身份策略（见 applyIdentityPolicy）；询盘遇 uncertain → 整条舍弃，背调仅剔除字段；
 *  - 必须至少保留公司名 + 至少一个代表公司的身份（"代表公司的身份必须有"）；
 *  - 自由文本剔除置信达标、复扫无残留纯个人身份（仅在正文适用时）。
 */
export function decideAgentReview(
  scope: AgentReviewScope,
  judgement: AgentJudgement,
  rule: AgentReviewRule = DEFAULT_AGENT_REVIEW_RULE,
): AgentReviewDecision {
  const reasons: string[] = [];
  const j = judgement;
  const inqConf = clamp01(j.isProductInquiryConfidence ?? 0);
  const compConf = clamp01(j.representsCompanyConfidence ?? 0);
  const redConf = clamp01(j.redactionConfidence ?? 0);
  const { kept, dropped, uncertainHit } = applyIdentityPolicy(Array.isArray(j.identities) ? j.identities : [], rule, scope);

  const isInquiry = scope === 'inquiry';
  if (isInquiry && rule.requireProductInquiry) {
    if (!j.isProductInquiry) reasons.push('非产品询盘，舍弃');
    else if (inqConf < rule.minConfidence) reasons.push(`询盘判定置信 ${inqConf.toFixed(2)} 低于阈值 ${rule.minConfidence}`);
  }
  if (rule.requireCompany) {
    if (!j.representsCompany) reasons.push('不代表公司，舍弃');
    else if (compConf < rule.minConfidence) reasons.push(`公司判定置信 ${compConf.toFixed(2)} 低于阈值 ${rule.minConfidence}`);
  }
  if (uncertainHit && uncertainPolicyFor(scope, rule) === 'discard_record') {
    reasons.push('存在无法判定归属的身份信息，按询盘口径整条舍弃');
  }

  const companyName = kept.find((k) => k.field === 'companyName')?.value ?? '';
  if (companyName === '') reasons.push('缺少公司名（必须非空）');
  if (kept.filter((k) => k.field !== 'companyName').length === 0) {
    reasons.push('缺少代表公司的身份信息（至少保留一项：官网/公司邮箱/公司电话/联系人/社媒）');
  }

  const body = typeof j.redactedBody === 'string' ? j.redactedBody.trim() : '';
  // 正文口径：询盘必须有非空正文；背调以公司级取证结论为主，正文可空（为空则不适用正文剔除校验）。
  const bodyApplicable = isInquiry || body !== '';
  if (rule.redactFreeText && bodyApplicable) {
    if (isInquiry && body === '') reasons.push('剔除纯个人身份后正文为空，舍弃');
    if (redConf < rule.minRedactionConfidence) {
      reasons.push(`正文剔除置信 ${redConf.toFixed(2)} 低于阈值 ${rule.minRedactionConfidence}`);
    }
    if ((j.residualPersonal ?? 0) > 0) reasons.push(`复扫仍残留 ${String(j.residualPersonal)} 处纯个人身份，舍弃`);
  }

  const confidence = isInquiry
    ? Math.min(inqConf, compConf, redConf)
    : Math.min(compConf, bodyApplicable ? redConf : compConf);
  const accepted = reasons.length === 0;
  return {
    scope,
    accepted,
    discardReason: accepted ? null : reasons.join('；'),
    reasons,
    kept,
    dropped,
    body: accepted ? body : '',
    confidence,
    model: j.model ?? 'unknown',
    promptVersion: j.promptVersion ?? 'unknown',
  };
}

// —— 摆渡载荷契约（SG → 广州），两侧共用同一类型，避免口径漂移 ——

/** SG 侧审核通过的境外询盘（可摆渡）。仅含代表公司的身份信息。 */
export interface SgFerryInquiryPayload {
  kind: 'inquiry';
  sourceId: number | null;
  channel: string;
  externalRef: string | null;
  rawSubject: string | null;
  /** 已剔除纯个人身份的自由文本（询盘内容）。 */
  body: string;
  lang: string | null;
  receivedAt: string | null;
  /** 代表公司的身份信息（companyName 必填）。 */
  identities: KeptIdentity[];
  agentConfidence: number;
  agentModel: string;
  agentPromptVersion: string;
  traceId: string;
}

/** SG 侧审核通过的境外背调取证（可摆渡）。仅公司级结论，不含纯个人身份。 */
export interface SgFerryDiligencePayload {
  kind: 'diligence';
  sourceId: number | null;
  channel: string;
  /** 幂等锚：对应广州侧已发起的背调报告号或任务号。 */
  reportRef: string | null;
  companyName: string;
  domain: string | null;
  website: string | null;
  /** 代表公司的身份信息（可空）。 */
  identities: KeptIdentity[];
  /** 公司级取证结论（8 层证据链）。 */
  findings: { layer: EvidenceLayer; conclusion: string; source: string; observedAt: string }[];
  agentConfidence: number;
  agentModel: string;
  agentPromptVersion: string;
  traceId: string;
}

export type SgFerryPayload = SgFerryInquiryPayload | SgFerryDiligencePayload;

/** 载荷是否含纯个人身份字段（摆渡入口的兜底硬拦：黑名单字段一律拒收）。 */
export function hasPersonalIdentity(payload: SgFerryPayload, rule: AgentReviewRule = DEFAULT_AGENT_REVIEW_RULE): boolean {
  return payload.identities.some((i) => rule.personalFields.includes(i.field));
}

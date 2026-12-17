// 跨境合规门禁 + 采集/背调规则校验纯逻辑（WP-17 / M6-01/03、PRD 第七章跨境合规、PIPL/GDPR/新加坡 PDPA）。
// 上线门禁纪律：PIA 已出具 + 出境法定路径已确认（三选一），方可对**真实客户数据**启用跨境链路；
//   否则回落"仅脱敏样本联调"，绝不静默放行真实数据出境（PDP E0 / PRD 第七章 V1.4 评审前置）。
// 出境字段最小化清单复用 ferry/task（EXPORTABLE_FIELDS），此处只判定门禁与规则合法性，无副作用。
// 禁裸时间常量规则：本模块不含时间常量。

// —— 出境法定路径（数据出境合规路径三选一）——
export const LAWFUL_BASES = ['security_assessment', 'standard_contract', 'certification'] as const;
export type LawfulBasis = (typeof LAWFUL_BASES)[number];

export const LAWFUL_BASIS_LABEL: Record<LawfulBasis, string> = {
  security_assessment: '国家网信办安全评估',
  standard_contract: '个人信息出境标准合同备案',
  certification: '个人信息保护认证',
};

export function isLawfulBasis(v: string | null | undefined): v is LawfulBasis {
  return !!v && (LAWFUL_BASES as readonly string[]).includes(v);
}

/**
 * 出境白名单字段 → 中文（页面列表用）。
 * 与 ferry/task 的 EXPORTABLE_FIELDS 同源：页面一律展示中文名，不直出字段码。
 */
export const EXPORTABLE_FIELD_LABEL: Record<string, string> = {
  domain: '企业域名',
  publicCompanyName: '公开企业名称',
  publicProfileUrl: '公开主页链接',
};

export interface CrossBorderAttestation {
  piaApproved: boolean; // PIA 评估报告已出具并签署
  exportPathConfirmed: boolean; // 出境法定路径已确认
  lawfulBasis: LawfulBasis | null;
}

export interface CrossBorderGateResult {
  allowed: boolean;
  mode: 'live' | 'sample_only';
  reasons: string[];
}

/** 跨境门禁判定：三项齐备方可对真实数据启用；否则回落"仅脱敏样本联调"（附拒绝原因，不静默）。 */
export function evaluateCrossBorderGate(a: Partial<CrossBorderAttestation> | null | undefined): CrossBorderGateResult {
  const reasons: string[] = [];
  if (!a?.piaApproved) reasons.push('PIA 未出具/未签署');
  if (!a?.exportPathConfirmed) reasons.push('出境法定路径未确认');
  if (!isLawfulBasis(a?.lawfulBasis)) reasons.push('缺少合法出境路径（安全评估/标准合同备案/个人信息保护认证）');
  const allowed = reasons.length === 0;
  return { allowed, mode: allowed ? 'live' : 'sample_only', reasons };
}

/** 数据源是否受门禁约束：真实客户数据受约束；脱敏样本（联调）不受约束。 */
export function requiresLiveGate(origin: string | undefined): boolean {
  return origin === 'real';
}

// —— M6-01 采集过滤与合规规则（可配置，但合规强制项不可被关闭）——
export interface CollectionFilterRule {
  noise: number; // 噪声特征阈值 0..1
  priceHunting: number; // 套价特征阈值
  freightForwarder: number; // 货代特征阈值
  phishing: number; // 钓鱼特征阈值
  maxRateRps: number; // 采集频率上限（次/秒）
  authorizedAccountsOnly: boolean; // 仅授权账号采集（合规强制）
  honorPlatformTerms: boolean; // 遵守平台条款（合规强制）
  dataMinimization: boolean; // 数据最小化 + 可删除（合规强制）
  /** 销售地区 · 目标国家（ISO 3166-1 alpha-2，大写）。空数组 = 不限。 */
  targetCountries: string[];
  /** 销售地区 · 剔除国家（ISO 3166-1 alpha-2，大写）。与目标重叠时剔除优先。 */
  excludedCountries: string[];
}

// 采集速率合理上限（每秒请求数 req/s），非时间/SLA 常量。
const MAX_RATE_RPS_CEILING = 1000; // eslint-disable-line icap/no-raw-time-constants

export const DEFAULT_COLLECTION_FILTER: CollectionFilterRule = {
  noise: 0.6,
  priceHunting: 0.6,
  freightForwarder: 0.6,
  phishing: 0.7,
  maxRateRps: 5,
  authorizedAccountsOnly: true,
  honorPlatformTerms: true,
  dataMinimization: true,
  targetCountries: [],
  excludedCountries: [],
};

export interface RuleValidation<T> {
  ok: boolean; // 无告警（严格合法）
  resolved: T; // 回落后的生效配置
  warnings: string[];
}

function ratio(v: number | undefined, def: number, key: string, warnings: string[]): number {
  if (typeof v !== 'number' || Number.isNaN(v) || v < 0 || v > 1) {
    warnings.push(`${key} 越界/缺失，回落默认 ${def}`);
    return def;
  }
  return v;
}

const COUNTRY_CODE_RE = /^[A-Z]{2}$/;

/** 规范化国家码列表：去空白/大写/仅留 ISO alpha-2/去重；缺省静默返回空数组（不产生告警）。 */
function countryList(v: unknown, key: string, warnings: string[]): string[] {
  if (v == null) return [];
  if (!Array.isArray(v)) {
    warnings.push(`${key} 非数组，已忽略`);
    return [];
  }
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== 'string') {
      warnings.push(`${key} 含非字符串项，已忽略`);
      continue;
    }
    const code = item.trim().toUpperCase();
    if (!COUNTRY_CODE_RE.test(code)) {
      warnings.push(`${key} 含非法国家码 ${item}，已忽略`);
      continue;
    }
    if (!out.includes(code)) out.push(code);
  }
  return out;
}

/** 校验并回落 M6-01 采集过滤规则；合规强制项（授权账号/平台条款/数据最小化）不允许被关闭。 */
export function validateCollectionFilterRule(r: Partial<CollectionFilterRule> | null | undefined): RuleValidation<CollectionFilterRule> {
  const warnings: string[] = [];
  const src = r ?? {};
  const enforceTrue = (v: boolean | undefined, key: string): boolean => {
    if (v === false) {
      warnings.push(`${key} 为合规强制项，不可关闭，已强制置真`);
      return true;
    }
    return true;
  };
  // 销售地区：剔除优先——同时出现在目标与剔除的国家，从目标中移除并告警。
  const excludedCountries = countryList(src.excludedCountries, 'excludedCountries', warnings);
  const targetRaw = countryList(src.targetCountries, 'targetCountries', warnings);
  const targetCountries = targetRaw.filter((c) => !excludedCountries.includes(c));
  if (targetCountries.length !== targetRaw.length) {
    warnings.push('目标国家与剔除国家重叠，剔除优先，重叠项已从目标国家移除');
  }
  const resolved: CollectionFilterRule = {
    noise: ratio(src.noise, DEFAULT_COLLECTION_FILTER.noise, 'noise', warnings),
    priceHunting: ratio(src.priceHunting, DEFAULT_COLLECTION_FILTER.priceHunting, 'priceHunting', warnings),
    freightForwarder: ratio(src.freightForwarder, DEFAULT_COLLECTION_FILTER.freightForwarder, 'freightForwarder', warnings),
    phishing: ratio(src.phishing, DEFAULT_COLLECTION_FILTER.phishing, 'phishing', warnings),
    maxRateRps:
      typeof src.maxRateRps === 'number' && !Number.isNaN(src.maxRateRps) && src.maxRateRps > 0 && src.maxRateRps <= MAX_RATE_RPS_CEILING
        ? src.maxRateRps
        : (warnings.push(`maxRateRps 越界/缺失，回落默认 ${DEFAULT_COLLECTION_FILTER.maxRateRps}`), DEFAULT_COLLECTION_FILTER.maxRateRps),
    authorizedAccountsOnly: enforceTrue(src.authorizedAccountsOnly, 'authorizedAccountsOnly'),
    honorPlatformTerms: enforceTrue(src.honorPlatformTerms, 'honorPlatformTerms'),
    dataMinimization: enforceTrue(src.dataMinimization, 'dataMinimization'),
    targetCountries,
    excludedCountries,
  };
  return { ok: warnings.length === 0, resolved, warnings };
}

// —— M6-03 渠道背调方案映射（渠道 → 快调/深调 + 数据源组合 + 红线清单）——
export const DILIGENCE_PLANS = ['quick', 'deep'] as const;
export type DiligencePlan = (typeof DILIGENCE_PLANS)[number];

export interface ChannelDiligenceRule {
  channel: string;
  plan: DiligencePlan;
  dataSources: string[];
  trigger: string; // 触发条件描述
  redlineList: string; // 红线清单标识
}

// 已知渠道集合（对齐 collection_source.channel_type）。gemini_search 为背调专用新增源（不参与询盘采集）。
export const DILIGENCE_CHANNELS = ['alibaba', 'mic', 'globalsources', 'email', 'website', 'whatsapp', 'facebook', 'instagram', 'linkedin', 'card', 'feishu_forward', 'gemini_search'] as const;

// 默认分渠道方案（PRD M3-01-01 / M6-03）：平台=快调（档案+官网），邮件/官网=快调，社媒（facebook/instagram/linkedin）/名片=深调（数据商补结构化）。
export const DEFAULT_CHANNEL_DILIGENCE: Record<string, ChannelDiligenceRule> = {
  alibaba: { channel: 'alibaba', plan: 'quick', dataSources: ['platform_buyer_profile', 'website_verify'], trigger: 'on_new_inquiry', redlineList: 'sanction_basic' },
  mic: { channel: 'mic', plan: 'quick', dataSources: ['platform_buyer_profile', 'website_verify'], trigger: 'on_new_inquiry', redlineList: 'sanction_basic' },
  email: { channel: 'email', plan: 'quick', dataSources: ['domain_registry', 'business_registration', 'age_check'], trigger: 'on_new_inquiry', redlineList: 'sanction_basic' },
  website: { channel: 'website', plan: 'quick', dataSources: ['domain_registry', 'business_registration'], trigger: 'on_new_inquiry', redlineList: 'sanction_basic' },
  facebook: { channel: 'facebook', plan: 'deep', dataSources: ['public_profile_render', 'third_party_enrich'], trigger: 'on_new_inquiry', redlineList: 'sanction_full' },
  instagram: { channel: 'instagram', plan: 'deep', dataSources: ['public_profile_render', 'third_party_enrich'], trigger: 'on_new_inquiry', redlineList: 'sanction_full' },
  linkedin: { channel: 'linkedin', plan: 'deep', dataSources: ['public_profile_render', 'third_party_enrich'], trigger: 'on_new_inquiry', redlineList: 'sanction_full' },
  whatsapp: { channel: 'whatsapp', plan: 'deep', dataSources: ['phone_carrier', 'business_registration'], trigger: 'on_new_inquiry', redlineList: 'sanction_full' },
  card: { channel: 'card', plan: 'quick', dataSources: ['domain_registry', 'business_registration'], trigger: 'on_new_inquiry', redlineList: 'sanction_basic' },
  // Gemini 联网搜索：面向已选定主体的按需取证（非询盘触发），全 8 层证据角度 + 全名单。
  gemini_search: { channel: 'gemini_search', plan: 'deep', dataSources: ['gemini_web_search', 'public_profile_render', 'domain_registry'], trigger: 'manual_on_demand', redlineList: 'sanction_full' },
};

/** 解析渠道背调方案：命中返回配置副本，未知渠道回落保守"深调 + 全名单"（不静默降级为不查）。 */
export function resolveDiligencePlan(channel: string, rules: Record<string, ChannelDiligenceRule> = DEFAULT_CHANNEL_DILIGENCE): ChannelDiligenceRule {
  const hit = rules[channel];
  if (hit) return { ...hit, dataSources: [...hit.dataSources] };
  return {
    channel,
    plan: 'deep',
    dataSources: ['domain_registry', 'business_registration', 'third_party_enrich'],
    trigger: 'on_new_inquiry',
    redlineList: 'sanction_full',
  };
}

export interface DiligenceValidation {
  ok: boolean;
  warnings: string[];
}

/** 校验分渠道背调规则映射：渠道须属已知集合、方案合法、数据源非空、红线清单非空。入参刻意放宽为可含非法值（供校验/回落）。 */
export function validateDiligenceRules(rules: Record<string, { plan?: string; dataSources?: string[]; redlineList?: string }> | null | undefined): DiligenceValidation {
  const warnings: string[] = [];
  if (!rules || Object.keys(rules).length === 0) {
    return { ok: false, warnings: ['空规则映射，回落默认分渠道方案'] };
  }
  for (const [channel, r] of Object.entries(rules)) {
    if (!(DILIGENCE_CHANNELS as readonly string[]).includes(channel)) warnings.push(`未知渠道 ${channel}`);
    if (r?.plan !== 'quick' && r?.plan !== 'deep') warnings.push(`${channel}.plan 非法（须 quick/deep）`);
    if (!Array.isArray(r?.dataSources) || r.dataSources.length === 0) warnings.push(`${channel}.dataSources 为空`);
    if (!r?.redlineList) warnings.push(`${channel}.redlineList 缺失（不得为空，避免静默放行）`);
  }
  return { ok: warnings.length === 0, warnings };
}

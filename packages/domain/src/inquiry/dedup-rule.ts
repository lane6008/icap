// M6-02 查重归一规则（可配置）：比对时间窗 / 实体归一阈值 / 强键权重 / 自动合并总开关 / 同单判定。
// 纪律（不可配，代码强制）：
//  - 内容完全相同 ≠ 同一客户：相似度只按身份强键（邮箱/电话/公司名/域名）加权计算，正文不参与实体归一；
//    免费邮箱域（gmail/hotmail 等）的域名命中不计分——同模板正文的不同客户不会被自动合并。
//  - 同一客户 ≠ 同一单业务：实体归一后，仅当同客户 + 同单窗口内 + 商品/主题相似度达标才归并同一询盘。
//  - 疑似（review ≤ sim < merge）永不静默合并；命中他人私海转人工仲裁（dedup.ts decideDedup）。
// 存 icap_setting(key='dedup.rule')，经理（rule:edit）保存即生效（与超时规则/工作日历同模式）。

/** 查重归一规则（页面可维护的完整形状）。 */
export interface DedupRule {
  /** 客户比对窗口（天）：新询盘只与窗口内有往来询盘的客户做归一比对。1~365。 */
  customerWindowDays: number;
  /** 同单判定窗口（天）：同客户两条询盘间隔 ≤ 本值且主题相近 → 归并同一单业务。1~90。 */
  dealWindowDays: number;
  /** 自动合并线：综合相似度 ≥ 此值直接并到既有客户。0.5~1。 */
  mergeThreshold: number;
  /** 人工仲裁线：≥ 此值但低于合并线 → 进「查重仲裁」队列交人工。0.1~mergeThreshold。 */
  reviewThreshold: number;
  /** 自动合并总开关：关闭后达到合并线也转人工仲裁（保守模式）。 */
  autoMerge: boolean;
  /** 强键权重（0~1）：邮箱/电话/公司名/域名各自命中对综合相似度的贡献。 */
  weights: { email: number; phone: number; company: number; domain: number };
  /** 同单判定下限：同客户两条询盘主题相似度 ≥ 此值才算同一单业务。0~1。 */
  subjectMinSimilarity: number;
}

/** 默认规则（= 历史硬编码行为的显式化：强键命中即高相似 0.95 ≥ merge 0.9 → 自动合并）。 */
export const DEFAULT_DEDUP_RULE: DedupRule = {
  customerWindowDays: 90,
  dealWindowDays: 14,
  mergeThreshold: 0.9,
  reviewThreshold: 0.6,
  autoMerge: true,
  weights: { email: 1, phone: 0.8, company: 0.6, domain: 0.5 },
  subjectMinSimilarity: 0.7,
};

/** 常见免费邮箱域：这些域的「域名命中」不代表同一公司主体（不同人可共用同一免费域）。 */
export const FREE_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  'gmail.com',
  'googlemail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'yahoo.co.uk',
  'yahoo.cn',
  'ymail.com',
  'aol.com',
  'icloud.com',
  'me.com',
  'mail.ru',
  'yandex.com',
  'yandex.ru',
  'gmx.com',
  'gmx.net',
  'protonmail.com',
  'proton.me',
  'qq.com',
  '163.com',
  '126.com',
  'sina.com',
  'sohu.com',
  'foxmail.com',
]);

/** 是否免费邮箱域（大小写不敏感）。注意：与 compliance/agent-review.ts 的 isFreeEmailDomain(value, rule) 不同，本函数查内置不可配集合。 */
export function isFreeEmailHost(d: string | null | undefined): boolean {
  const t = (d ?? '').trim().toLowerCase();
  return t.length > 0 && FREE_EMAIL_DOMAINS.has(t);
}

/**
 * 身份强键相似度：对双方都具备的维度按权重计分（命中记该维权重），得分 = 命中权重和 / 可比权重和。
 * 域名维度的纪律：任一侧邮箱为免费域时不计入（防"同 gmail 域 → 同客户"误判）。
 * 无可比维度返回 0（内容相似不参与，见文件头纪律）。
 */
export function scoreIdentitySimilarity(
  a: { email?: string; domain?: string; company?: string; phone?: string },
  b: { email?: string; domain?: string; company?: string; phone?: string },
  weights: DedupRule['weights'] = DEFAULT_DEDUP_RULE.weights,
): number {
  let hit = 0;
  let total = 0;
  if (a.email && b.email) {
    total += weights.email;
    if (a.email === b.email) hit += weights.email;
  }
  if (a.phone && b.phone) {
    total += weights.phone;
    if (a.phone === b.phone) hit += weights.phone;
  }
  if (a.company && b.company) {
    total += weights.company;
    if (a.company === b.company) hit += weights.company;
  }
  if (a.domain && b.domain && !isFreeEmailHost(a.domain) && !isFreeEmailHost(b.domain)) {
    total += weights.domain;
    if (a.domain === b.domain) hit += weights.domain;
  }
  return total > 0 ? hit / total : 0;
}

/** 主题/正文近似相似度：小写、仅取字母数字 token 的 Jaccard 系数（0~1）。供同单判定。 */
export function subjectSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  const tokens = (s: string | null | undefined): Set<string> =>
    new Set(((s ?? '').toLowerCase().match(/[a-z0-9\u4e00-\u9fff]+/g) ?? []));
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}

const RATIO_PRECISION = 1000; // eslint-disable-line icap/no-raw-time-constants -- 小数舍入精度（保留 3 位），非时间/SLA 常量

function intIn(v: unknown, min: number, max: number, def: number, key: string, warnings: string[]): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isInteger(n) || n < min || n > max) {
    warnings.push(`${key} 越界/非法（应为 ${min}~${max} 的整数），回落默认 ${def}`);
    return def;
  }
  return n;
}

function ratioIn(v: unknown, min: number, max: number, def: number, key: string, warnings: string[]): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (typeof v !== 'number' || Number.isNaN(n) || n < min || n > max) {
    warnings.push(`${key} 越界/非法（应为 ${min}~${max}），回落默认 ${def}`);
    return def;
  }
  return Math.round(n * RATIO_PRECISION) / RATIO_PRECISION;
}

/** 归一化任意输入为生效规则（读入口用）：非法项逐项回落默认，不产生告警（静默容错）。 */
export function normalizeDedupRule(src: unknown): DedupRule {
  return validateDedupRule(src).rule;
}

/** 校验并逐项回落 M6-02 查重归一规则；返回生效值 + 告警（页面保存与读兜底共用）。 */
export function validateDedupRule(src: unknown): { rule: DedupRule; warnings: string[] } {
  const warnings: string[] = [];
  const s = (typeof src === 'object' && src !== null ? src : {}) as Record<string, unknown>;
  const w = (s.weights ?? {}) as Record<string, unknown>;
  const d = DEFAULT_DEDUP_RULE;

  const customerWindowDays = intIn(s.customerWindowDays, 1, 365, d.customerWindowDays, '客户比对窗口', warnings);
  const dealWindowDays = intIn(s.dealWindowDays, 1, 90, d.dealWindowDays, '同单判定窗口', warnings);
  const mergeThreshold = ratioIn(s.mergeThreshold, 0.5, 1, d.mergeThreshold, '自动合并线', warnings);
  let reviewThreshold = ratioIn(s.reviewThreshold, 0.1, 1, d.reviewThreshold, '人工仲裁线', warnings);
  if (reviewThreshold >= mergeThreshold) {
    warnings.push(`人工仲裁线（${reviewThreshold}）必须低于自动合并线（${mergeThreshold}），回落默认 ${d.reviewThreshold}`);
    reviewThreshold = d.reviewThreshold;
  }
  const autoMerge = typeof s.autoMerge === 'boolean' ? s.autoMerge : (warnings.push('自动合并开关非法取值，回落默认「开」'), d.autoMerge);
  const weights = {
    email: ratioIn(w.email, 0, 1, d.weights.email, '邮箱权重', warnings),
    phone: ratioIn(w.phone, 0, 1, d.weights.phone, '电话权重', warnings),
    company: ratioIn(w.company, 0, 1, d.weights.company, '公司名权重', warnings),
    domain: ratioIn(w.domain, 0, 1, d.weights.domain, '域名权重', warnings),
  };
  if (weights.email === 0 && weights.phone === 0 && weights.company === 0 && weights.domain === 0) {
    warnings.push('四项强键权重不可全为 0（将导致永不合并），回落默认权重');
    Object.assign(weights, d.weights);
  }
  const subjectMinSimilarity = ratioIn(s.subjectMinSimilarity, 0, 1, d.subjectMinSimilarity, '同单主题相似度下限', warnings);

  return { rule: { customerWindowDays, dealWindowDays, mergeThreshold, reviewThreshold, autoMerge, weights, subjectMinSimilarity }, warnings };
}

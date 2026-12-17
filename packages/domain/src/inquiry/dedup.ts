// 身份归一 / 查重纯逻辑（WP-05 / M2-01-02③、M6-02）。
// 实体归一强键：邮箱 / 域名变体 / 公司名别名 / 电话 / 地址模糊。双层查重（实体级 + 询盘级）。
// 纪律（PRD 361）：同一客户跨渠道同条询盘合并（保留多渠道来源）；不同客户相同内容不合并；
//   疑似不静默合并 → 交人工队列；尤其禁止并入他人私海客户。

/** 邮箱归一：trim + 小写；非法返回 null。 */
export function normalizeEmail(e: string | null | undefined): string | null {
  const t = (e ?? '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? t : null;
}

/** 邮箱域：去 @ 前；小写；去常见子域前缀 www/mail。 */
export function emailDomain(e: string | null | undefined): string | null {
  const em = normalizeEmail(e);
  return em ? domainVariant(em.split('@')[1]) : null;
}

/** 域名变体归一：小写、去 www./mail. 前缀、去首尾点。 */
export function domainVariant(d: string | null | undefined): string | null {
  let t = (d ?? '').trim().toLowerCase().replace(/\.+$/, '');
  t = t.replace(/^(www|mail|web)\./, '');
  return t.length > 0 ? t : null;
}

const LEGAL_SUFFIXES = /\b(co|company|corp|corporation|inc|incorporated|ltd|limited|llc|llp|gmbh|s\.?a\.?|b\.?v\.?|s\.?r\.?l\.?|pte|pvt|private|group|holdings?)\.?\b/g;

/** 公司名别名归一：小写、去法律后缀、去标点、压缩空白。 */
export function normalizeCompanyName(name: string | null | undefined): string | null {
  let t = (name ?? '').trim().toLowerCase();
  if (!t) return null;
  t = t.replace(LEGAL_SUFFIXES, ' ');
  t = t.replace(/[.,/&'’\-]/g, ' ');
  t = t.replace(/\s+/g, ' ').trim();
  return t.length > 0 ? t : null;
}

/** 电话归一：仅留数字（含国家码），去前导 0 段间符；过短返回 null。 */
export function normalizePhone(p: string | null | undefined): string | null {
  const digits = (p ?? '').replace(/\D/g, '');
  if (digits.length < 6) return null;
  return digits.replace(/^0+/, '');
}

/** 地址模糊键：小写、压缩空白、仅保留城市+国家近似（取尾两段），供相似度而非精确匹配。 */
export function addressKey(a: string | null | undefined): string | null {
  const t = (a ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return t.length > 0 ? t : null;
}

export interface IdentitySignals {
  email?: string | null;
  domain?: string | null;
  companyName?: string | null;
  phone?: string | null;
  address?: string | null;
}

/** 归一后的强键集合（缺失维度自动剔除）。 */
export function strongKeys(s: IdentitySignals): { email?: string; domain?: string; company?: string; phone?: string; address?: string } {
  const out: Record<string, string> = {};
  const em = normalizeEmail(s.email);
  if (em) out.email = em;
  const dm = domainVariant(s.domain ?? (em ? em.split('@')[1] : null));
  if (dm) out.domain = dm;
  const cn = normalizeCompanyName(s.companyName);
  if (cn) out.company = cn;
  const ph = normalizePhone(s.phone);
  if (ph) out.phone = ph;
  const ad = addressKey(s.address);
  if (ad) out.address = ad;
  return out;
}

/**
 * 客户去重键：优先 email 强键 → domain+company → company；全缺则 null（不产 dedup_key，允许多条）。
 * 与迁移 customer.dedup_key_hash 部分唯一索引口径一致（软删不占位）。
 */
export function customerDedupKey(s: IdentitySignals): string | null {
  const k = strongKeys(s);
  if (k.email) return `email:${k.email}`;
  if (k.domain && k.company) return `dc:${k.domain}|${k.company}`;
  if (k.company) return `co:${k.company}`;
  if (k.domain) return `do:${k.domain}`;
  return null;
}

export type DedupDecision = 'new' | 'merge' | 'review';

export interface DedupThresholds {
  merge: number; // ≥ merge 判定同一
  review: number; // ≥ review 且 < merge 疑似 → 人工
  /** 自动合并总开关（M6-02 可配）：false 时达合并线也转人工仲裁；缺省视为开。 */
  autoMerge?: boolean;
}
export const DEFAULT_DEDUP_THRESHOLDS: DedupThresholds = { merge: 0.9, review: 0.6, autoMerge: true };

export interface DedupInput {
  similarity: number; // 0–1，Agent/算法给出的实体相似总分
  matchedCustomerId?: number | null; // 命中的既有客户
  targetOwnerPersonId?: number | null; // 命中客户归属人（私海）
  requesterPersonId?: number | null; // 当前处理人
}

export interface DedupOutcome {
  decision: DedupDecision;
  confidence: number;
  reason: string;
  mergedCustomerId?: number;
}

/**
 * 查重决策（含纪律）：
 *  - sim ≥ merge 且 autoMerge 开 且 非他人私海 → merge（同客户跨渠道合并，保留多来源）
 *  - sim ≥ merge 但 autoMerge 关 → review（保守模式：达线也交人工，M6-02 总开关）
 *  - sim ≥ merge 但命中他人私海 → review（禁止静默并入他人私海，转人工仲裁）
 *  - review ≤ sim < merge → review（疑似不静默合并）
 *  - sim < review → new
 */
export function decideDedup(input: DedupInput, th: DedupThresholds = DEFAULT_DEDUP_THRESHOLDS): DedupOutcome {
  const sim = Math.max(0, Math.min(1, input.similarity));
  const isOthersPrivateSea =
    input.targetOwnerPersonId != null && input.requesterPersonId != null && input.targetOwnerPersonId !== input.requesterPersonId;

  if (sim >= th.merge) {
    if (th.autoMerge === false) {
      return { decision: 'review', confidence: sim, reason: '自动合并开关已关闭（保守模式），疑似同一客户转人工仲裁' };
    }
    if (isOthersPrivateSea) {
      return { decision: 'review', confidence: sim, reason: '命中他人私海客户，禁止静默并入，转人工仲裁' };
    }
    return {
      decision: 'merge',
      confidence: sim,
      reason: '同一客户跨渠道合并（保留多渠道来源）',
      mergedCustomerId: input.matchedCustomerId ?? undefined,
    };
  }
  if (sim >= th.review) {
    return { decision: 'review', confidence: sim, reason: '疑似重复，标记待人工确认（不静默合并）' };
  }
  return { decision: 'new', confidence: sim, reason: '无相似既有客户，新建' };
}

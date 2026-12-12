// 客户主数据导入纯逻辑（WP-09 / M5-03）。多源（Excel/CSV/vCard）解析后统一走此归一 + 查重 + 错误报告。
// 入库率目标 ≥98%：仅硬性缺项（无公司名且无邮箱且无电话）判 invalid，其余尽量归一入库；命中已有 dedup_key 判 duplicate。
import { normalizeEmail, customerDedupKey, type IdentitySignals } from '../inquiry/dedup.js';

export interface RawCustomerRow {
  companyName?: string | null;
  email?: string | null;
  phone?: string | null;
  country?: string | null;
  region?: string | null;
  website?: string | null;
  address?: string | null;
  [k: string]: unknown;
}

export interface NormalizedCustomer {
  companyName: string | null;
  email: string | null;
  phone: string | null;
  country: string | null;
  region: string | null;
  website: string | null;
  address: string | null;
  dedupKey: string | null;
}

export type ImportDecision = 'create' | 'duplicate' | 'invalid';

export interface ImportRowResult {
  index: number;
  decision: ImportDecision;
  normalized: NormalizedCustomer;
  errors: string[];
  matchedDedupKey?: string | null;
}

/** 归一一行原始客户数据 → 强键 dedup_key（与 customer.dedup_key_hash 口径一致）。 */
export function normalizeCustomerRow(row: RawCustomerRow): NormalizedCustomer {
  const signals: IdentitySignals = {
    companyName: row.companyName ?? null,
    email: row.email ?? null,
    phone: row.phone ?? null,
    address: row.address ?? null,
  };
  const email = normalizeEmail(row.email);
  const website = (row.website ?? null) ? String(row.website).trim().toLowerCase() : null;
  return {
    companyName: row.companyName ? String(row.companyName).trim() : null,
    email,
    phone: signals.phone ?? null,
    country: row.country ? String(row.country).trim() : null,
    region: row.region ? String(row.region).trim() : null,
    website,
    address: row.address ? String(row.address).trim() : null,
    dedupKey: customerDedupKey(signals),
  };
}

/**
 * 判定单行导入结果：
 *  - invalid：公司名/邮箱/电话全缺（无任何可识别身份，避免空档）；
 *  - duplicate：dedup_key 命中已有集合（existingKeys）或本批次先前已出现；
 *  - create：其余。
 */
export function classifyImportRow(index: number, row: RawCustomerRow, existingKeys: Set<string>, seenInBatch: Set<string>): ImportRowResult {
  const normalized = normalizeCustomerRow(row);
  const errors: string[] = [];
  if (!normalized.companyName && !normalized.email && !normalized.phone) {
    errors.push('缺可识别身份：公司名/邮箱/电话至少其一');
    return { index, decision: 'invalid', normalized, errors };
  }
  if (normalized.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized.email)) {
    errors.push('邮箱格式可疑');
  }
  if (normalized.dedupKey && (existingKeys.has(normalized.dedupKey) || seenInBatch.has(normalized.dedupKey))) {
    return { index, decision: 'duplicate', normalized, errors, matchedDedupKey: normalized.dedupKey };
  }
  return { index, decision: 'create', normalized, errors, matchedDedupKey: normalized.dedupKey };
}

export interface ImportReport {
  total: number;
  created: number;
  duplicate: number;
  invalid: number;
  ingestRate: number;
  rows: ImportRowResult[];
}

/** 汇总整批导入报告（入库率 = (create+duplicate 视为已建档去重命中) / total；invalid 计失败）。 */
export function buildImportReport(rows: ImportRowResult[]): ImportReport {
  const created = rows.filter((r) => r.decision === 'create').length;
  const duplicate = rows.filter((r) => r.decision === 'duplicate').length;
  const invalid = rows.filter((r) => r.decision === 'invalid').length;
  const total = rows.length;
  return {
    total,
    created,
    duplicate,
    invalid,
    ingestRate: total === 0 ? 1 : (total - invalid) / total,
    rows,
  };
}

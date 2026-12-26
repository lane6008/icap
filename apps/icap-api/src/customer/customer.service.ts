// 客户主数据（WP-09 / M5-03）：多源导入（Excel/CSV/vCard 解析后）过查重 + 错误报告；合并仲裁。
// 复用 domain identity/import.ts 归一 + 查重（入库率 ≥98%，invalid 才失败）；与 tripgate 同 dedup_key_hash（sha256）口径。
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { appPool, tx } from '@icap/db';
import {
  classifyImportRow,
  buildImportReport,
  CONTACT_FIELD_LABELS,
  CONTACT_VERIFY_METHOD_LABELS,
  CONTACT_VERIFY_STATUS_LABELS,
  fieldValueOf,
  isContactVerifyStatus,
  mergeVerifyEntry,
  normalizeContactFieldKey,
  normalizeVerifyEntry,
  normalizeVerifyState,
  type ContactFieldKey,
  type ContactVerifyEntry,
  type ImportReport,
  type RawCustomerRow,
} from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const VERIFY_FIELD_ORDER: readonly ContactFieldKey[] = ['email', 'phone', 'wa'];

interface ContactVerifyRow {
  id: number | string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  verify_state?: unknown;
}

/** 把联系人展开为「一联系方式一行」的验证视图（只含有值字段，键统一 email/phone/wa，全部带中文标签）。 */
function toContactVerifyItems(c: ContactVerifyRow) {
  const vs = normalizeVerifyState(c.verify_state);
  return VERIFY_FIELD_ORDER.flatMap((fk) => {
    const value = fieldValueOf(c, fk);
    if (value == null) return [];
    const e: ContactVerifyEntry = vs[fk] ?? normalizeVerifyEntry(null);
    return [{
      contact_id: Number(c.id),
      contact_name: c.name ?? null,
      field_key: fk,
      field_label: CONTACT_FIELD_LABELS[fk],
      value,
      status: e.status,
      status_label: CONTACT_VERIFY_STATUS_LABELS[e.status],
      method: e.method,
      method_label: CONTACT_VERIFY_METHOD_LABELS[e.method],
      verified_at: e.verifiedAt,
      source: e.source,
      note: e.note,
      updated_by: e.updatedBy,
      time: e.time,
    }];
  });
}

function hashKey(k: string): string {
  return createHash('sha256').update(k).digest('hex');
}

/** 画像枚举值域（与迁移 0067 的 DB CHECK 同源；页面中文映射见 apps/web/src/pages/ops/labels.ts，存码显中）。 */
const TRADE_ROLES: readonly string[] = ['manufacturer', 'brand', 'trader', 'retail', 'wholesale', 'distributor', 'ecommerce', 'contractor', 'agent', 'end_user', 'other'];
const EMPLOYEE_SCALES: readonly string[] = ['1-10', '11-50', '51-200', '201-500', '501-1000', '1000+'];
const ANNUAL_REVENUES: readonly string[] = ['lt100k', '100k-500k', '500k-1m', '1m-10m', '10m-50m', 'gt50m'];
const PURCHASE_CYCLES: readonly string[] = ['spot', 'monthly', 'quarterly', 'semiannual', 'annual', 'project'];
const PAYMENT_TERMS: readonly string[] = ['tt', 'lc', 'dp', 'da', 'oa', 'wu', 'paypal'];
const INCOTERMS: readonly string[] = ['exw', 'fca', 'fob', 'cfr', 'cif', 'dap', 'ddp'];
const LIFECYCLES: readonly string[] = ['lead', 'contacted', 'quoted', 'sampled', 'first_order', 'repeat', 'dormant', 'lost'];
const LEVELS: readonly string[] = ['A', 'B', 'C', 'D'];
const VALUE_TIERS: readonly string[] = ['strategic', 'key', 'normal', 'watch'];

/**
 * 客户可写字段白名单（入参 camelCase → 列名），与迁移 0067 的画像列族一一对应。
 * 新增/修改/导入共用一张表（逻辑归并），避开三处各写一遍 COALESCE；
 * 枚举值域与 DB CHECK 同源，越界当场 400（不把脏码写进去再由页面直推英文）。
 */
const CUSTOMER_FIELDS: readonly {
  key: string;
  col: string;
  label: string;
  enum?: readonly string[];
  int?: boolean;
  num?: boolean;
  jsonb?: boolean;
  list?: boolean;
}[] = [
  { key: 'companyName', col: 'company_name', label: '公司名' },
  { key: 'country', col: 'country', label: '国家' },
  { key: 'region', col: 'region', label: '区域' },
  { key: 'type', col: 'type', label: '贸易角色', enum: TRADE_ROLES },
  { key: 'level', col: 'level', label: '等级', enum: LEVELS },
  { key: 'valueTier', col: 'value_tier', label: '价值档', enum: VALUE_TIERS },
  { key: 'website', col: 'website', label: '官网' },
  { key: 'taxNo', col: 'tax_no', label: '税号' },
  { key: 'creditScore', col: 'credit_score', label: '信用分', num: true },
  { key: 'industry', col: 'industry', label: '行业' },
  { key: 'employeeScale', col: 'employee_scale', label: '员工规模', enum: EMPLOYEE_SCALES },
  { key: 'foundedYear', col: 'founded_year', label: '成立年份', int: true },
  { key: 'annualRevenue', col: 'annual_revenue', label: '年营业额', enum: ANNUAL_REVENUES },
  { key: 'address', col: 'address', label: '公司地址' },
  { key: 'city', col: 'city', label: '城市' },
  { key: 'mainProducts', col: 'main_products', label: '主营产品' },
  { key: 'targetMarkets', col: 'target_markets', label: '目标市场', jsonb: true, list: true },
  { key: 'socialLinks', col: 'social_links', label: '社媒主页', jsonb: true },
  { key: 'purchaseCycle', col: 'purchase_cycle', label: '采购周期', enum: PURCHASE_CYCLES },
  { key: 'paymentTerms', col: 'payment_terms', label: '付款方式', enum: PAYMENT_TERMS },
  { key: 'incotermPref', col: 'incoterm_pref', label: '贸易条款偏好', enum: INCOTERMS },
  { key: 'lifecycleStage', col: 'lifecycle_stage', label: '客户生命周期', enum: LIFECYCLES },
  { key: 'sourceDetail', col: 'source_detail', label: '来源明细' },
  { key: 'tags', col: 'tags', label: '标签', jsonb: true, list: true },
  { key: 'remark', col: 'remark', label: '备注' },
];

/** 客户建档/修改入参（只接白名单字段；未提交的列不新增也不改写，保留既有「留空=不改」口径）。 */
export interface CustomerInput {
  companyName?: string;
  country?: string;
  region?: string;
  type?: string;
  level?: string;
  valueTier?: string;
  website?: string;
  taxNo?: string;
  creditScore?: number;
  industry?: string;
  employeeScale?: string;
  foundedYear?: number;
  annualRevenue?: string;
  address?: string;
  city?: string;
  mainProducts?: string;
  targetMarkets?: string[] | string;
  socialLinks?: Record<string, string> | string;
  purchaseCycle?: string;
  paymentTerms?: string;
  incotermPref?: string;
  lifecycleStage?: string;
  sourceDetail?: string;
  tags?: string[] | string;
  remark?: string;
  sourceChannel?: string;
}

@Injectable()
export class CustomerService {
  private readonly logger = new Logger('customer');

  /** 批量导入：先查库内既有 dedup_key，再逐行判定（create/duplicate/invalid），create 落库，返回错误报告。
   *  导入属人工主数据录入，落库即入册（admitted_source='import'），不等背调。 */
  async importCustomers(rows: RawCustomerRow[], sourceChannel = 'manual', actorUserId?: number | null): Promise<ImportReport> {
    if (!Array.isArray(rows) || rows.length === 0) throw new BadRequestException('导入数据为空');
    const { rows: existing } = await appPool.query(`SELECT dedup_key FROM customer WHERE org_id=$1 AND deleted_at IS NULL AND dedup_key IS NOT NULL`, [ORG_ID]);
    const existingKeys = new Set<string>(existing.map((r) => r.dedup_key as string));
    const seen = new Set<string>();
    const results = rows.map((row, i) => {
      const res = classifyImportRow(i, row, existingKeys, seen);
      if (res.matchedDedupKey) seen.add(res.matchedDedupKey);
      return res;
    });
    // 落库 create 项（幂等 ON CONFLICT uq_customer_dedup 兜底并发）
    for (const r of results) {
      if (r.decision !== 'create' || !r.normalized.dedupKey) {
        if (r.decision === 'create') {
          // 无强键（极少：仅有 country 等）→ 仍建档但无 dedup_key（允许多条，不阻塞）
          await appPool.query(
            `INSERT INTO customer (org_id, company_name, country, region, website, source_channel, value_tier, admitted_at, admitted_by, admitted_source)
             VALUES ($1,$2,$3,$4,$5,$6,NULL,now(),$7,'import')`,
            [ORG_ID, r.normalized.companyName ?? r.normalized.email ?? '未命名客户', r.normalized.country, r.normalized.region, r.normalized.website, sourceChannel, actorUserId ?? null],
          );
        }
        continue;
      }
      const key = r.normalized.dedupKey;
      await appPool.query(
        `INSERT INTO customer (org_id, company_name, country, region, website, source_channel, dedup_key, dedup_key_hash, admitted_at, admitted_by, admitted_source)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9,'import')
         ON CONFLICT (org_id, dedup_key_hash) WHERE deleted_at IS NULL AND dedup_key_hash IS NOT NULL DO NOTHING`,
        [ORG_ID, r.normalized.companyName ?? r.normalized.email ?? key, r.normalized.country, r.normalized.region, r.normalized.website, sourceChannel, key, hashKey(key), actorUserId ?? null],
      );
    }
    const report = buildImportReport(results);
    this.logger.log(JSON.stringify({ event: 'customer_import', total: report.total, created: report.created, duplicate: report.duplicate, invalid: report.invalid }));
    return report;
  }

  /** 客户列表：支持公司名/国家/区域模糊查询 + 等级/价值档/来源渠道/贸易角色/生命周期/黑名单状态精确筛选。
   *  入册闸门（用户 2026-12-21 口径）：默认只列 admitted_at 非空的客户，即「背调通过 / 人工录入」的正式主数据；
   *  三道关刚放行的客户只是查重锚点，需 admitted='pending' 才查得到（排障用）。 */
  async listCustomers(filter: {
    q?: string;
    country?: string;
    region?: string;
    level?: string;
    valueTier?: string;
    sourceChannel?: string;
    tradeRole?: string;
    lifecycle?: string;
    blacklist?: string;
    admitted?: string;
    limit?: number;
  } = {}): Promise<unknown[]> {
    const limit = filter.limit && filter.limit > 0 ? filter.limit : 50;
    const conds = ['org_id=$1', 'deleted_at IS NULL', 'merged_into_id IS NULL'];
    const params: unknown[] = [ORG_ID];
    const push = (clause: string, val: unknown): void => {
      params.push(val);
      conds.push(clause.replace('?', `$${params.length}`));
    };
    if (filter.q) push('lower(company_name) LIKE ?', `%${filter.q.toLowerCase()}%`);
    if (filter.country) push('country ILIKE ?', `%${filter.country}%`);
    if (filter.region) push('region ILIKE ?', `%${filter.region}%`);
    if (filter.level) push('level = ?', filter.level.toUpperCase());
    if (filter.valueTier) push('value_tier = ?', filter.valueTier);
    if (filter.sourceChannel) push('source_channel = ?', filter.sourceChannel);
    // 画像维度筛选：贸易角色（customer.type）与客户生命周期，枚举越界一律忽略（不拼进 SQL）
    if (filter.tradeRole && TRADE_ROLES.includes(filter.tradeRole)) push('type = ?', filter.tradeRole);
    if (filter.lifecycle && LIFECYCLES.includes(filter.lifecycle)) push('lifecycle_stage = ?', filter.lifecycle);
    // 黑名单筛选：blacklisted 拉黑中 / released 已解除 / none 从未拉黑（其余值忽略）
    if (filter.blacklist === 'blacklisted' || filter.blacklist === 'released') push('blacklist_state = ?', filter.blacklist);
    else if (filter.blacklist === 'none') conds.push('blacklist_state IS NULL');
    // 入册状态：pending=未背调确认的线索（需显式筛选才看到），all=已入册 + 未入册全给，其余（含不传）=只给已入册
    if (filter.admitted === 'pending') conds.push('admitted_at IS NULL');
    else if (filter.admitted !== 'all') conds.push('admitted_at IS NOT NULL');
    params.push(limit);
    // blacklist_state 不补 'none'：从未拉黑行直出 NULL，列表「黑名单」列按空值渲染为破折号（不占文字）
    const { rows } = await appPool.query(
      `SELECT id, company_name, country, region, type, level, value_tier, source_channel, website, owner_ref, dedup_key,
              industry, employee_scale, annual_revenue, lifecycle_stage, main_products, tags, remark,
              blacklist_state, blacklisted_at, blacklist_reason, released_at, release_reason,
              admitted_at, admitted_source, created_at
        FROM customer
        WHERE ${conds.join(' AND ')}
        ORDER BY created_at DESC LIMIT $${params.length}`,
      params,
    );
    return rows;
  }

  /** 单条新增客户（增）：手动录入主数据与画像字段，source_channel 默认 manual，生命周期默认「线索」。
   *  人工录入即主数据维护动作，落库同时入册（admitted_source='manual'），不等背调。 */
  async createCustomer(input: CustomerInput, actorUserId?: number | null): Promise<{ customerId: number }> {
    if (!input.companyName || !input.companyName.trim()) throw new BadRequestException('公司名必填');
    const fields = this.#pickFields(input);
    // lifecycle_stage 默认由系统给 'lead'（人工显式选了则尊重人工值），故从通用列里拆出单独占位，避免 INSERT 列名重复。
    const lifecycle = fields.find((f) => f.col === 'lifecycle_stage')?.val ?? 'lead';
    const rest = fields.filter((f) => f.col !== 'lifecycle_stage');
    const cols = ['org_id', 'source_channel', 'lifecycle_stage', 'profile_filled_at', 'admitted_at', 'admitted_by', 'admitted_source', ...rest.map((f) => f.col)];
    const vals = ['$1', '$2', '$3', 'now()', 'now()', '$4', "'manual'", ...rest.map((f, i) => (f.jsonb ? `$${i + 5}::jsonb` : `$${i + 5}`))];
    const { rows } = await appPool.query(
      `INSERT INTO customer (${cols.join(', ')}) VALUES (${cols.map((_, i) => vals[i]).join(',')}) RETURNING id`,
      [ORG_ID, input.sourceChannel ?? 'manual', lifecycle, actorUserId ?? null, ...rest.map((f) => f.val)],
    );
    const customerId = Number(rows[0].id);
    this.logger.log(JSON.stringify({ event: 'customer_create', customerId, fields: rest.length, actorUserId: actorUserId ?? null }));
    return { customerId };
  }

  /** 修改客户（改）：仅更新传入字段（COALESCE 保留原值）；归属/等级中的派生量仍由漏斗与分派链路维护。 */
  async updateCustomer(id: number, input: CustomerInput, actorUserId?: number | null): Promise<{ ok: boolean }> {
    const { rows } = await appPool.query(`SELECT id FROM customer WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, id]);
    if (rows.length === 0) throw new NotFoundException(`customer ${id} 不存在`);
    const fields = this.#pickFields(input);
    if (fields.length === 0) return { ok: true }; // 一个字段都没传 → 不动行（避免空提交也刷 updated_at）
    const sets = fields.map((f, i) => `${f.col} = COALESCE($${i + 3}${f.jsonb ? '::jsonb' : ''}, ${f.col})`).join(', ');
    await appPool.query(
      `UPDATE customer SET ${sets},
              profile_filled_at = now(),
              profile_updated_by = COALESCE($2, profile_updated_by),
              updated_at = now()
        WHERE org_id=$1 AND id=$${fields.length + 3} AND deleted_at IS NULL`,
      [ORG_ID, actorUserId ?? null, ...fields.map((f) => f.val), id],
    );
    this.logger.log(JSON.stringify({ event: 'customer_update', id, fields: fields.length }));
    return { ok: true };
  }

  /** 入参清洗：只认白名单列，跳过未提交与空值，枚举越界 / 数值非法 / JSON 非法当场 400。 */
  #pickFields(input: CustomerInput): { col: string; jsonb: boolean; val: unknown }[] {
    const out: { col: string; jsonb: boolean; val: unknown }[] = [];
    for (const f of CUSTOMER_FIELDS) {
      const src = (input as Record<string, unknown>)[f.key];
      if (src === undefined || src === null || src === '') continue;
      let v: unknown = src;
      if (typeof v === 'string') v = v.trim();
      if (f.enum) {
        const code = f.key === 'level' ? String(v).toUpperCase() : String(v);
        if (!f.enum.includes(code)) throw new BadRequestException(`非法${f.label}：${String(v)}`);
        v = code;
      }
      if (f.int || f.num) {
        const n = Number(v);
        if (!Number.isFinite(n)) throw new BadRequestException(`${f.label}必须是数字：${String(v)}`);
        // 成立年份在服务层就按 DB CHECK 同区间拦住，避免把脏值送到库里报 23514（页面只能直显英文错误）。
        if (f.key === 'foundedYear' && (n < 1900 || n > 2100)) throw new BadRequestException('成立年份需在 1900-2100 之间');
        v = f.int ? Math.round(n) : n;
      }
      if (f.jsonb) {
        if (f.list) {
          v = Array.isArray(v)
            ? v.map((x) => String(x).trim()).filter((x) => x)
            : String(v)
                .split(/[,，;；\s]+/)
                .map((x) => x.trim())
                .filter((x) => x);
        } else if (typeof v === 'string') {
          try {
            v = JSON.parse(v) as unknown;
          } catch {
            throw new BadRequestException(`${f.label}需为 JSON 对象，如 {"linkedin":"https://..."}`);
          }
        }
        v = JSON.stringify(v ?? (f.key === 'socialLinks' ? {} : []));
      }
      out.push({ col: f.col, jsonb: !!f.jsonb, val: v });
    }
    return out;
  }

  /** 删除客户（删）：软删（置 deleted_at），不物理删；已有归属/询盘不受影响，列表不再展示。 */
  async deleteCustomer(id: number, actorUserId: number): Promise<{ ok: boolean }> {
    const { rowCount } = await appPool.query(`UPDATE customer SET deleted_at=now(), updated_at=now() WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, id]);
    if (!rowCount) throw new NotFoundException(`customer ${id} 不存在`);
    this.logger.log(JSON.stringify({ event: 'customer_delete', id, actorUserId }));
    return { ok: true };
  }

  /** 合并仲裁：source 并入 target（指针式，可回滚，不物理删）；询盘/归属改指 target。 */
  async mergeCustomers(sourceId: number, targetId: number, actorUserId: number): Promise<{ ok: boolean }> {
    if (sourceId === targetId) throw new BadRequestException('不可自合并');
    const tgt = await appPool.query(`SELECT id FROM customer WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, targetId]);
    if (tgt.rows.length === 0) throw new NotFoundException(`target customer ${targetId} 不存在`);
    const src = await appPool.query(`SELECT id, merged_into_id FROM customer WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, sourceId]);
    if (src.rows.length === 0) throw new NotFoundException(`source customer ${sourceId} 不存在`);
    if (src.rows[0].merged_into_id) throw new ConflictException('source 已被合并');
    await tx(async (qq) => {
      await qq(`UPDATE inquiry SET customer_id=$2, updated_at=now() WHERE org_id=$1 AND customer_id=$3 AND deleted_at IS NULL`, [ORG_ID, targetId, sourceId]);
      await qq(`UPDATE ownership SET deleted_at=now(), updated_at=now() WHERE org_id=$1 AND entity_type='customer' AND entity_id=$2 AND deleted_at IS NULL`, [ORG_ID, sourceId]);
      await qq(`UPDATE customer SET merged_into_id=$2, deleted_at=now(), updated_at=now() WHERE org_id=$1 AND id=$3`, [ORG_ID, targetId, sourceId]);
    });
    this.logger.log(JSON.stringify({ event: 'customer_merge', sourceId, targetId, actorUserId }));
    return { ok: true };
  }

  /**
   * 拉黑客户（M5-03）：原因必填留痕，幂等拒绝重复拉黑。
   * 影响面：自本时刻起该客户的新询盘在①过滤关被拦为废单；存量询盘/归属/报价/跟进一律不改写。
   */
  async blacklistCustomer(id: number, actorUserId: number, reason?: string): Promise<{ ok: boolean; customerId: number }> {
    const text = (reason ?? '').trim();
    if (!text) throw new BadRequestException('拉黑原因必填（写入黑名单台账与询盘拦截理由）');
    if (text.length > 500) throw new BadRequestException('拉黑原因过长（≤ 500 字）');
    const { rows } = await appPool.query(
      `SELECT id, company_name, blacklist_state FROM customer WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL AND merged_into_id IS NULL`,
      [ORG_ID, id],
    );
    if (rows.length === 0) throw new NotFoundException(`customer ${id} 不存在`);
    if (rows[0].blacklist_state === 'blacklisted') throw new ConflictException(`客户「${rows[0].company_name}」已在黑名单中，无需重复拉黑`);
    await appPool.query(
      `UPDATE customer
          SET blacklist_state='blacklisted', blacklisted_at=now(), blacklisted_by=$2,
              blacklist_reason=$3, released_at=NULL, released_by=NULL, release_reason=NULL, updated_at=now()
        WHERE org_id=$1 AND id=$4 AND deleted_at IS NULL`,
      [ORG_ID, actorUserId, text, id],
    );
    await this.#audit(actorUserId, 'customer_blacklist', id, { reason: text, companyName: rows[0].company_name });
    this.logger.log(JSON.stringify({ event: 'customer_blacklist', id, actorUserId }));
    return { ok: true, customerId: id };
  }

  /** 解除拉黑（M5-03）：同样必填原因；解除后新询盘恢复正常采集（历史废单不回改）。 */
  async releaseBlacklist(id: number, actorUserId: number, reason?: string): Promise<{ ok: boolean; customerId: number }> {
    const text = (reason ?? '').trim();
    if (!text) throw new BadRequestException('解除原因必填（留痕可审计）');
    if (text.length > 500) throw new BadRequestException('解除原因过长（≤ 500 字）');
    const { rows } = await appPool.query(
      `SELECT id, company_name, blacklist_state FROM customer WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`,
      [ORG_ID, id],
    );
    if (rows.length === 0) throw new NotFoundException(`customer ${id} 不存在`);
    if (rows[0].blacklist_state !== 'blacklisted') throw new ConflictException(`客户「${rows[0].company_name}」当前不处于拉黑状态，无需解除`);
    await appPool.query(
      `UPDATE customer
          SET blacklist_state='released', released_at=now(), released_by=$2, release_reason=$3, updated_at=now()
        WHERE org_id=$1 AND id=$4 AND deleted_at IS NULL`,
      [ORG_ID, actorUserId, text, id],
    );
    await this.#audit(actorUserId, 'customer_blacklist_release', id, { reason: text, companyName: rows[0].company_name });
    this.logger.log(JSON.stringify({ event: 'customer_blacklist_release', id, actorUserId }));
    return { ok: true, customerId: id };
  }

  /** 写审计（失败只告警不阻断业务），与原事件委托页同一纪律。 */
  async #audit(
    actorUserId: number | null,
    intent: string,
    id: number,
    payload: Record<string, unknown>,
    toolId = 'customer:blacklist',
  ): Promise<void> {
    await appPool
      .query(
        `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
         VALUES ($1,$2,CASE WHEN $3::bigint IS NULL THEN 'system' ELSE 'user' END,$3,$4,$7,'allow',$5::text,$6::jsonb)`,
        [ORG_ID, randomUUID(), actorUserId, intent, String(id), JSON.stringify(payload), toolId],
      )
      .catch((e) => this.logger.warn(JSON.stringify({ event: 'audit_skip', error: (e as Error).message })));
  }

  /** M3-04-11 / M5-03 联系方式验证状态列表（扁平一行一联系方式，供核验弹窗展示）。 */
  async listContactVerifications(customerId: number): Promise<unknown[]> {
    const cust = await appPool.query(`SELECT 1 FROM customer WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, customerId]);
    if (cust.rows.length === 0) throw new NotFoundException(`customer ${customerId} 不存在`);
    const { rows } = await appPool.query(
      `SELECT id, name, email, phone, whatsapp, verify_state
         FROM contact WHERE org_id=$1 AND customer_id=$2 AND deleted_at IS NULL ORDER BY id`,
      [ORG_ID, customerId],
    );
    return rows.flatMap((r) => toContactVerifyItems(r as ContactVerifyRow));
  }

  /** 人工核验登记（M3-04-11 / M5-03）：只改目标联系方式单键（保留其他键），method=manual，核验依据必填并写审计。
   *  许可状态 granted/withdrawn 属 consent_state / consent_record，绝不折算进验证状态。 */
  async updateContactVerifyState(
    customerId: number,
    contactId: number,
    input: { fieldKey?: string; status?: string; note?: string },
    actorUserId: number | null,
  ): Promise<Record<string, unknown>> {
    const fieldKey = normalizeContactFieldKey(input?.fieldKey);
    if (!fieldKey) throw new BadRequestException('验证字段须为 email / phone / wa（或 whatsapp）');
    if (!isContactVerifyStatus(input?.status)) {
      throw new BadRequestException('验证状态须为四态之一：unverified 未验证 / reachable 渠道可达 / valid 有效 / invalid 失效');
    }
    const status = input.status;
    const note = String(input?.note ?? '').trim();
    if (!note) throw new BadRequestException('核验依据说明必填（如：客户邮件回复确认 / 硬退信 550 / 展会当面核实）');
    if (note.length > 500) throw new BadRequestException('核验依据说明不得超过 500 字');
    // 会话 user_id 来自 pg bigint，运行时为字符串，须显式转 number 供 mergeVerifyEntry 落 updatedBy
    const operatorId = actorUserId != null && Number.isFinite(Number(actorUserId)) && Number(actorUserId) > 0 ? Number(actorUserId) : null;
    const nowIso = new Date().toISOString();

    const result = await tx(async (q) => {
      const { rows } = await q(
        `SELECT id, customer_id, name, email, phone, whatsapp, verify_state
           FROM contact WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE`,
        [ORG_ID, contactId],
      );
      const row = rows[0] as (ContactVerifyRow & { customer_id: number | string }) | undefined;
      if (!row || Number(row.customer_id) !== customerId) throw new NotFoundException(`联系人 ${contactId} 不属于客户 ${customerId} 或不存在`);
      if (fieldValueOf(row, fieldKey) == null) throw new BadRequestException('该联系人未填写此联系方式，无法登记验证状态');
      const prev = normalizeVerifyState(row.verify_state)[fieldKey]?.status ?? 'unverified';
      const next = mergeVerifyEntry(
        row.verify_state,
        fieldKey,
        { status, method: 'manual', source: '人工核验', note, updatedBy: operatorId },
        nowIso,
      );
      await q(`UPDATE contact SET verify_state=$2::jsonb WHERE id=$1`, [contactId, JSON.stringify(next)]);
      const item = toContactVerifyItems({ ...row, verify_state: next }).find((it) => it.field_key === fieldKey);
      return { fromStatus: prev, item };
    });

    await this.#audit(
      operatorId,
      'contact_verify_manual',
      contactId,
      { customerId, contactId, fieldKey, fromStatus: result.fromStatus, toStatus: status, note },
      'customer:import',
    );
    this.logger.log(JSON.stringify({ event: 'contact_verify_manual', customerId, contactId, fieldKey, status, actorUserId }));
    return { ok: true, item: result.item };
  }

  /** 360° 时间线（仅询盘流水，保留兼容）。 */
  async timeline(customerId: number): Promise<unknown[]> {
    const { rows } = await appPool.query(
      `SELECT id, funnel_stage, channel, level, created_at FROM inquiry WHERE org_id=$1 AND customer_id=$2 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 200`,
      [ORG_ID, customerId],
    );
    return rows;
  }

  /** 360° 数据：客户全部信息详情（主数据 + 联系人 + 归属 + 询盘 + 报价 + 背调 + 许可 + 发送例外）。 */
  async detail360(customerId: number): Promise<Record<string, unknown>> {
    const base: unknown[] = [ORG_ID, customerId];
    const live = 'deleted_at IS NULL';
    const { rows } = await appPool.query(
      `SELECT id, company_name, country, region AS region_name, type, level, value_tier, credit_score,
              source_channel, owner_ref, rfm, aliases, website, tax_no, merged_into_id, created_at, updated_at,
              industry, employee_scale, founded_year, annual_revenue, address, city, main_products,
              target_markets, social_links, purchase_cycle, payment_terms, incoterm_pref, lifecycle_stage,
              source_detail, tags, remark, profile_filled_at, profile_updated_by,
              admitted_at, admitted_by, admitted_source,
              COALESCE(blacklist_state,'none') AS blacklist_state, blacklisted_at, blacklist_reason, released_at, release_reason
         FROM customer WHERE org_id=$1 AND id=$2 AND ${live}`,
      base,
    );
    if (rows.length === 0) throw new NotFoundException(`customer ${customerId} 不存在`);
    const customer = rows[0];
    const [contacts, ownership, inquiries, quotations, reports, consents, exceptions] = await Promise.all([
      appPool.query(
        `SELECT id, name AS contact_name, title AS job_title, decision_role, email, phone, whatsapp, lang, tz,
                verify_state, consent_state, source_channel, created_at
           FROM contact WHERE org_id=$1 AND customer_id=$2 AND ${live} ORDER BY id`,
        base,
      ),
      appPool.query(
        `SELECT id, owner_person_id, sea, owner_source, protection_start, protection_end, recycled_at, note, updated_at
           FROM ownership WHERE org_id=$1 AND entity_type='customer' AND entity_id=$2 AND ${live} ORDER BY id DESC`,
        base,
      ),
      appPool.query(
        `SELECT id, channel, level, score, funnel_stage, stage_entered_at, purchase_stage, status, source,
                owner_person_id, sla_due_at, created_at
           FROM inquiry WHERE org_id=$1 AND customer_id=$2 AND ${live} ORDER BY created_at DESC LIMIT 200`,
        base,
      ),
      appPool.query(
        `SELECT id, inquiry_id, version, status, approval_tier, currency, amount_usd, discount_rate, payment_risk,
                incoterm, dest_country, expires_at, created_at
           FROM quotation WHERE org_id=$1 AND customer_id=$2 AND ${live} ORDER BY id DESC LIMIT 200`,
        base,
      ),
      appPool.query(
        `SELECT id, inquiry_id, channel, scheme, light, redline, review_status, screening, payment_type, payment_risk,
                deep_diligence, coverage, created_at
           FROM background_report WHERE org_id=$1 AND customer_id=$2 ORDER BY id DESC LIMIT 100`,
        base,
      ),
      appPool.query(
        `SELECT id, contact_id, channel, state, source, granted_at, withdrawn_at, created_at
           FROM consent_record WHERE org_id=$1 AND customer_id=$2 ORDER BY id DESC LIMIT 200`,
        base,
      ),
      appPool.query(
        `SELECT id, person_id, reason, until_at, approved_at, created_at
           FROM send_exception WHERE org_id=$1 AND customer_id=$2 AND ${live} ORDER BY id DESC LIMIT 100`,
        base,
      ),
    ]);
    return {
      客户主数据: customer,
      联系人: contacts.rows.map((c: ContactVerifyRow & Record<string, unknown>) => ({
        ...c,
        verify_state: normalizeVerifyState(c.verify_state, c.created_at instanceof Date ? c.created_at.toISOString() : ''),
      })),
      归属记录: ownership.rows,
      询盘记录: inquiries.rows,
      报价记录: quotations.rows,
      背调报告: reports.rows,
      许可记录: consents.rows,
      发送例外: exceptions.rows,
    };
  }
}

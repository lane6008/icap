// 客户主数据（WP-09 / M5-03）：多源导入（Excel/CSV/vCard 解析后）过查重 + 错误报告；合并仲裁。
// 复用 domain identity/import.ts 归一 + 查重（入库率 ≥98%，invalid 才失败）；与 tripgate 同 dedup_key_hash（sha256）口径。
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { appPool, tx } from '@icap/db';
import { classifyImportRow, buildImportReport, type ImportReport, type RawCustomerRow } from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

function hashKey(k: string): string {
  return createHash('sha256').update(k).digest('hex');
}

@Injectable()
export class CustomerService {
  private readonly logger = new Logger('customer');

  /** 批量导入：先查库内既有 dedup_key，再逐行判定（create/duplicate/invalid），create 落库，返回错误报告。 */
  async importCustomers(rows: RawCustomerRow[], sourceChannel = 'manual'): Promise<ImportReport> {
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
            `INSERT INTO customer (org_id, company_name, country, region, website, source_channel, value_tier) VALUES ($1,$2,$3,$4,$5,$6,NULL)`,
            [ORG_ID, r.normalized.companyName ?? r.normalized.email ?? '未命名客户', r.normalized.country, r.normalized.region, r.normalized.website, sourceChannel],
          );
        }
        continue;
      }
      const key = r.normalized.dedupKey;
      await appPool.query(
        `INSERT INTO customer (org_id, company_name, country, region, website, source_channel, dedup_key, dedup_key_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (org_id, dedup_key_hash) WHERE deleted_at IS NULL AND dedup_key_hash IS NOT NULL DO NOTHING`,
        [ORG_ID, r.normalized.companyName ?? r.normalized.email ?? key, r.normalized.country, r.normalized.region, r.normalized.website, sourceChannel, key, hashKey(key)],
      );
    }
    const report = buildImportReport(results);
    this.logger.log(JSON.stringify({ event: 'customer_import', total: report.total, created: report.created, duplicate: report.duplicate, invalid: report.invalid }));
    return report;
  }

  /** 客户列表：支持公司名/国家/区域模糊查询 + 等级/价值档/来源渠道精确筛选。 */
  async listCustomers(filter: {
    q?: string;
    country?: string;
    region?: string;
    level?: string;
    valueTier?: string;
    sourceChannel?: string;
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
    params.push(limit);
    const { rows } = await appPool.query(
      `SELECT id, company_name, country, region, type, level, value_tier, source_channel, website, owner_ref, dedup_key, created_at
         FROM customer
        WHERE ${conds.join(' AND ')}
        ORDER BY created_at DESC LIMIT $${params.length}`,
      params,
    );
    return rows;
  }

  /** 单条新增客户（增）：手动录入主数据，source_channel 默认 manual。 */
  async createCustomer(input: {
    companyName: string;
    country?: string;
    region?: string;
    type?: string;
    level?: string;
    valueTier?: string;
    sourceChannel?: string;
    website?: string;
  }): Promise<{ customerId: number }> {
    if (!input.companyName || !input.companyName.trim()) throw new BadRequestException('公司名必填');
    if (input.level && !['A', 'B', 'C', 'D'].includes(input.level.toUpperCase())) throw new BadRequestException(`非法等级：${String(input.level)}`);
    if (input.valueTier && !['strategic', 'key', 'normal', 'watch'].includes(input.valueTier)) throw new BadRequestException(`非法价值档：${String(input.valueTier)}`);
    const { rows } = await appPool.query(
      `INSERT INTO customer (org_id, company_name, country, region, type, level, value_tier, source_channel, website)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [ORG_ID, input.companyName.trim(), input.country ?? null, input.region ?? null, input.type ?? null, input.level ? input.level.toUpperCase() : null, input.valueTier ?? null, input.sourceChannel ?? 'manual', input.website ?? null],
    );
    const customerId = Number(rows[0].id);
    this.logger.log(JSON.stringify({ event: 'customer_create', customerId }));
    return { customerId };
  }

  /** 修改客户（改）：仅更新传入字段（COALESCE 保留原值）。 */
  async updateCustomer(
    id: number,
    input: { companyName?: string; country?: string; region?: string; type?: string; level?: string; valueTier?: string; website?: string },
  ): Promise<{ ok: boolean }> {
    const { rows } = await appPool.query(`SELECT id FROM customer WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, id]);
    if (rows.length === 0) throw new NotFoundException(`customer ${id} 不存在`);
    if (input.level && !['A', 'B', 'C', 'D'].includes(input.level.toUpperCase())) throw new BadRequestException(`非法等级：${String(input.level)}`);
    if (input.valueTier && !['strategic', 'key', 'normal', 'watch'].includes(input.valueTier)) throw new BadRequestException(`非法价值档：${String(input.valueTier)}`);
    await appPool.query(
      `UPDATE customer SET
         company_name = COALESCE($2, company_name),
         country = COALESCE($3, country),
         region = COALESCE($4, region),
         type = COALESCE($5, type),
         level = COALESCE($6, level),
         value_tier = COALESCE($7, value_tier),
         website = COALESCE($8, website),
         updated_at = now()
       WHERE org_id=$1 AND id=$9 AND deleted_at IS NULL`,
      [ORG_ID, input.companyName?.trim() || null, input.country ?? null, input.region ?? null, input.type ?? null, input.level ? input.level.toUpperCase() : null, input.valueTier ?? null, input.website ?? null, id],
    );
    this.logger.log(JSON.stringify({ event: 'customer_update', id }));
    return { ok: true };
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
              source_channel, owner_ref, rfm, aliases, website, tax_no, merged_into_id, created_at, updated_at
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
      联系人: contacts.rows,
      归属记录: ownership.rows,
      询盘记录: inquiries.rows,
      报价记录: quotations.rows,
      背调报告: reports.rows,
      许可记录: consents.rows,
      发送例外: exceptions.rows,
    };
  }
}

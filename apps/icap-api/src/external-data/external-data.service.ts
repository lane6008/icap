// M4-07 资料导入：外部资料独立存储与 BI 专用读取服务。
// 边界铁律：只读写 external_bi_dataset 表 + 审计表 agent_audit_event；绝不调用 KnowledgeService、绝不写 knowledge_* 表。
// 供 BI 模块调用的只读入口：list / detail（含解析后的 headers+rows）/ file（原件下载）/ biSummary（按分类汇总）。
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool } from '@icap/db';
import { ExternalFileParseError, parseExternalFile } from './table-parser.js';
import type { CellValue } from './table-parser.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

export const EXTERNAL_CATEGORIES: { key: string; label: string }[] = [
  { key: 'trade_customs', label: '海关与贸易数据' },
  { key: 'industry_market', label: '行业与市场研究' },
  { key: 'competitor', label: '竞品与市场价格' },
  { key: 'channel_cost', label: '渠道投放与费用' },
  { key: 'exhibition', label: '展会与活动数据' },
  { key: 'other', label: '其他外部资料' },
];
const CATEGORY_LABELS: Record<string, string> = Object.fromEntries(EXTERNAL_CATEGORIES.map((c) => [c.key, c.label]));
const DATA_KIND_LABELS: Record<string, string> = { table: '表格数据', document: '文档资料' };

export interface ExternalImportInput {
  name?: string;
  category?: string;
  periodStart?: string | null;
  periodEnd?: string | null;
  sourceDesc?: string;
  remark?: string;
  file?: { name?: string; mime?: string; data?: string } | null;
  actorUserId?: number | null;
}

interface RawRow extends Record<string, unknown> {
  id: string | number;
}

function fmtDateText(s: string | null | undefined): string {
  if (!s) return '';
  return String(s).slice(0, 10);
}

function periodText(start: string, end: string): string {
  if (start && end) return `${start} 至 ${end}`;
  if (start) return `${start} 起`;
  if (end) return `截至 ${end}`;
  return '未标注周期';
}

function validDateText(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function mapRow(r: RawRow, withData = false): Record<string, unknown> {
  const category = String(r.category ?? '');
  const dataKind = String(r.data_kind ?? '');
  const ps = fmtDateText(r.period_start as string | null);
  const pe = fmtDateText(r.period_end as string | null);
  const base: Record<string, unknown> = {
    id: Number(r.id),
    name: String(r.name ?? ''),
    category,
    categoryLabel: CATEGORY_LABELS[category] ?? category,
    dataKind,
    dataKindLabel: DATA_KIND_LABELS[dataKind] ?? dataKind,
    periodStart: ps || null,
    periodEnd: pe || null,
    periodText: periodText(ps, pe),
    sourceDesc: r.source_desc == null ? '' : String(r.source_desc),
    remark: r.remark == null ? '' : String(r.remark),
    fileName: String(r.file_name ?? ''),
    fileMime: String(r.file_mime ?? ''),
    fileSize: Number(r.file_size ?? 0),
    rowCount: Number(r.row_count ?? 0),
    uploadedByName: r.uploaded_by_name == null ? '' : String(r.uploaded_by_name),
    createdAt: r.created_at ?? null,
  };
  if (withData) {
    base.headers = Array.isArray(r.headers) ? r.headers : [];
    base.rows = Array.isArray(r.rows) ? (r.rows as Record<string, CellValue>[]) : [];
  }
  return base;
}

@Injectable()
export class ExternalDataService {
  private readonly logger = new Logger('external-data');

  async list(opts: { category?: string; keyword?: string; limit?: number }): Promise<unknown> {
    const params: unknown[] = [ORG_ID];
    let where = `d.org_id = $1 AND d.deleted_at IS NULL`;
    if (opts.category) {
      if (!CATEGORY_LABELS[opts.category]) throw new BadRequestException('资料分类筛选值不合法');
      params.push(opts.category);
      where += ` AND d.category = $${params.length}`;
    }
    const kw = String(opts.keyword ?? '').trim();
    if (kw) {
      params.push(`%${kw}%`);
      where += ` AND (d.name ILIKE $${params.length} OR d.file_name ILIKE $${params.length} OR COALESCE(d.source_desc,'') ILIKE $${params.length})`;
    }
    const limitRaw = Number(opts.limit ?? 100);
    const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 100;
    params.push(limit);
    const { rows } = await appPool.query(
      `SELECT d.id, d.name, d.category, d.data_kind, to_char(d.period_start,'YYYY-MM-DD') AS period_start,
              to_char(d.period_end,'YYYY-MM-DD') AS period_end, d.source_desc, d.remark, d.file_name, d.file_mime,
              d.file_size, d.row_count, d.created_at, u.display_name AS uploaded_by_name
         FROM external_bi_dataset d
         LEFT JOIN icap_user u ON u.id = d.uploaded_by AND u.org_id = d.org_id
        WHERE ${where}
        ORDER BY d.id DESC
        LIMIT $${params.length}`,
      params,
    );
    return { items: (rows as RawRow[]).map((r) => mapRow(r)), summary: await this.#overallSummary() };
  }

  /** BI 看板专用汇总接口：按分类给出资料份数与数据行数（全部中文 label 随行返回，可直接渲染）。 */
  async biSummary(): Promise<unknown> {
    const overall = await this.#overallSummary();
    const { rows } = await appPool.query(
      `SELECT category, count(*)::int AS dataset_count, COALESCE(sum(row_count),0)::int AS total_rows
         FROM external_bi_dataset WHERE org_id=$1 AND deleted_at IS NULL
        GROUP BY category ORDER BY dataset_count DESC, category ASC`,
      [ORG_ID],
    );
    return {
      ...overall,
      categories: (rows as RawRow[]).map((r) => ({
        category: String(r.category),
        categoryLabel: CATEGORY_LABELS[String(r.category)] ?? String(r.category),
        datasetCount: Number(r.dataset_count),
        totalRows: Number(r.total_rows),
      })),
    };
  }

  async detail(id: number, withData = true): Promise<Record<string, unknown>> {
    const { rows } = await appPool.query(
      `SELECT d.id, d.name, d.category, d.data_kind, to_char(d.period_start,'YYYY-MM-DD') AS period_start,
              to_char(d.period_end,'YYYY-MM-DD') AS period_end, d.source_desc, d.remark, d.file_name, d.file_mime,
              d.file_size, d.headers, d.rows, d.row_count, d.created_at, u.display_name AS uploaded_by_name
         FROM external_bi_dataset d
         LEFT JOIN icap_user u ON u.id = d.uploaded_by AND u.org_id = d.org_id
        WHERE d.org_id=$1 AND d.id=$2 AND d.deleted_at IS NULL LIMIT 1`,
      [ORG_ID, id],
    );
    if (!rows[0]) throw new NotFoundException('外部资料不存在或已删除');
    return mapRow(rows[0] as RawRow, withData);
  }

  /** 下载原件（base64）。 */
  async file(id: number): Promise<{ id: number; name: string; mime: string; size: number; data: string }> {
    const { rows } = await appPool.query(
      `SELECT id, file_name, file_mime, file_size, file_data FROM external_bi_dataset
        WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL LIMIT 1`,
      [ORG_ID, id],
    );
    const r = rows[0] as RawRow | undefined;
    if (!r) throw new NotFoundException('外部资料不存在或已删除');
    return {
      id: Number(r.id),
      name: String(r.file_name),
      mime: String(r.file_mime),
      size: Number(r.file_size),
      data: String(r.file_data),
    };
  }

  async create(input: ExternalImportInput, actorUserId: number | null): Promise<Record<string, unknown>> {
    const name = String(input.name ?? '').trim();
    if (!name || name.length > 200) throw new BadRequestException('请填写资料名称（1–200 字）');
    const category = String(input.category ?? '').trim();
    if (!CATEGORY_LABELS[category]) throw new BadRequestException('请选择有效的资料分类');

    const periodStart = input.periodStart ? String(input.periodStart).trim() : '';
    const periodEnd = input.periodEnd ? String(input.periodEnd).trim() : '';
    if (periodStart && !validDateText(periodStart)) throw new BadRequestException('统计起始日期格式应为 YYYY-MM-DD');
    if (periodEnd && !validDateText(periodEnd)) throw new BadRequestException('统计截止日期格式应为 YYYY-MM-DD');
    if (periodStart && periodEnd && periodStart > periodEnd) throw new BadRequestException('统计截止日期不能早于起始日期');

    const sourceDesc = String(input.sourceDesc ?? '').trim();
    if (sourceDesc.length > 255) throw new BadRequestException('来源说明不能超过 255 字');
    const remark = String(input.remark ?? '').trim();
    if (remark.length > 999) throw new BadRequestException('备注不能超过 999 字');

    let parsed;
    try {
      parsed = parseExternalFile(input.file);
    } catch (e) {
      if (e instanceof ExternalFileParseError) throw new BadRequestException(e.message);
      throw e;
    }

    const { rows } = await appPool.query(
      `INSERT INTO external_bi_dataset
         (org_id, name, category, data_kind, period_start, period_end, source_desc, remark,
          file_name, file_mime, file_size, file_data, headers, rows, row_count, uploaded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15,$16)
       RETURNING id`,
      [
        ORG_ID, name, category, parsed.dataKind, periodStart || null, periodEnd || null, sourceDesc || null, remark || null,
        parsed.fileName, parsed.fileMime, parsed.fileSize, parsed.fileData,
        JSON.stringify(parsed.headers), JSON.stringify(parsed.rows), parsed.rows.length, actorUserId,
      ],
    );
    const id = Number((rows[0] as RawRow).id);
    await this.#audit(actorUserId, 'external_data_import', `id=${id};kind=${parsed.dataKind};rows=${parsed.rows.length}`);
    return this.detail(id, true);
  }

  async remove(id: number, actorUserId: number | null): Promise<{ id: number; deleted: boolean }> {
    if (!Number.isInteger(id) || id <= 0) throw new BadRequestException('资料编号不合法');
    const { rows } = await appPool.query(
      `UPDATE external_bi_dataset SET deleted_at=now(), updated_at=now()
        WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING id`,
      [ORG_ID, id],
    );
    if (rows.length === 0) throw new NotFoundException('外部资料不存在或已删除');
    await this.#audit(actorUserId, 'external_data_delete', `id=${id}`);
    return { id, deleted: true };
  }

  async #overallSummary(): Promise<{ totalCount: number; tableCount: number; documentCount: number; totalRows: number; lastImportedAt: unknown }> {
    const { rows } = await appPool.query(
      `SELECT count(*)::int AS total_count,
              count(*) FILTER (WHERE data_kind='table')::int AS table_count,
              count(*) FILTER (WHERE data_kind='document')::int AS document_count,
              COALESCE(sum(row_count),0)::int AS total_rows,
              max(created_at) AS last_imported_at
         FROM external_bi_dataset WHERE org_id=$1 AND deleted_at IS NULL`,
      [ORG_ID],
    );
    const r = (rows[0] ?? {}) as RawRow;
    return {
      totalCount: Number(r.total_count ?? 0),
      tableCount: Number(r.table_count ?? 0),
      documentCount: Number(r.document_count ?? 0),
      totalRows: Number(r.total_rows ?? 0),
      lastImportedAt: r.last_imported_at ?? null,
    };
  }

  async #audit(actorId: number | null, toolId: string, outputRef: string): Promise<void> {
    await appPool
      .query(
        `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref)
         VALUES ($1,$2,'user',$3,'external_data',$4,'allow',$5)`,
        [ORG_ID, randomUUID(), actorId, toolId, outputRef],
      )
      .catch((e: Error) => this.logger.warn(JSON.stringify({ event: 'audit_skip', tool: toolId, error: e.message })));
  }
}

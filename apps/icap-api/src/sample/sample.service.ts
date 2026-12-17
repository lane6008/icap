// 寄样登记（M3-04-01 手动登记部分）：按询盘记录寄样说明 + 上传寄样凭证。
// 凭证内容以 base64 落 sample_record.voucher_data（不落二进制、不出对象存储）；
//   仅接受图片与 PDF，单条原始大小 ≤ 5MB；列表不回传凭证内容，凭证按编号单独读取。
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { appPool } from '@icap/db';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
/** 凭证原始大小上限（字节）：5MB。 */
const MAX_VOUCHER_BYTES = 5 * 1024 * 1024;
/** 允许的凭证类型：图片与 PDF。 */
const ALLOWED_VOUCHER_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf']);
const BASE64_RE = /^[A-Za-z0-9+/=\s]+$/;

export interface VoucherInput {
  name?: string;
  mime?: string;
  data?: string;
}

export interface CreateSampleInput {
  inquiryId: number;
  note: string;
  voucher?: VoucherInput | null;
  actorUserId?: number | null;
}

export interface VoucherView {
  id: number;
  name: string;
  mime: string;
  size: number;
  /** base64 内容（不含 data: 前缀）。 */
  data: string;
}

@Injectable()
export class SampleService {
  private readonly logger = new Logger('sample');

  /** 登记一条寄样记录（说明必填；凭证可空）。 */
  async create(input: CreateSampleInput): Promise<{ id: number; inquiryId: number; hasVoucher: boolean }> {
    const inquiryId = Number(input.inquiryId);
    if (!Number.isInteger(inquiryId) || inquiryId <= 0) throw new BadRequestException('询盘编号不合法');
    const note = String(input.note ?? '').trim();
    if (note.length === 0) throw new BadRequestException('寄样说明必填');
    const { rows } = await appPool.query(`SELECT id, customer_id FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, inquiryId]);
    const inq = rows[0];
    if (!inq) throw new NotFoundException(`inquiry ${inquiryId} 不存在`);

    const v = input.voucher ?? null;
    let voucherName: string | null = null;
    let voucherMime: string | null = null;
    let voucherSize: number | null = null;
    let voucherData: string | null = null;
    if (v && (v.data != null || v.name != null)) {
      voucherName = String(v.name ?? '').trim();
      const raw = String(v.data ?? '').trim();
      if (voucherName.length === 0) throw new BadRequestException('凭证缺少文件名');
      if (raw.length === 0) throw new BadRequestException('凭证缺少内容');
      if (!BASE64_RE.test(raw)) throw new BadRequestException('凭证内容不是合法的 base64');
      const buf = Buffer.from(raw, 'base64');
      if (buf.length === 0) throw new BadRequestException('凭证内容为空');
      if (buf.length > MAX_VOUCHER_BYTES) throw new BadRequestException('凭证超过 5MB 上限，请压缩后重试');
      voucherMime = String(v.mime ?? '').trim().toLowerCase() || 'application/octet-stream';
      if (!ALLOWED_VOUCHER_MIME.has(voucherMime)) throw new BadRequestException('凭证仅支持图片（PNG / JPEG / WEBP / GIF）或 PDF');
      voucherSize = buf.length;
      voucherData = raw;
    }

    const { rows: ins } = await appPool.query(
      `INSERT INTO sample_record (org_id, inquiry_id, customer_id, note, voucher_name, voucher_mime, voucher_size, voucher_data, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [ORG_ID, inquiryId, inq.customer_id ?? null, note, voucherName, voucherMime, voucherSize, voucherData, input.actorUserId ?? null],
    );
    const id = Number(ins[0].id);
    this.logger.log(JSON.stringify({ event: 'sample_created', id, inquiryId, hasVoucher: voucherData != null, actorUserId: input.actorUserId ?? null }));
    return { id, inquiryId, hasVoucher: voucherData != null };
  }

  /** 寄样记录列表（不回传凭证内容）。 */
  async list(filter: { inquiryId?: number; limit?: number } = {}): Promise<unknown[]> {
    const params: unknown[] = [ORG_ID];
    let where = 's.org_id=$1 AND s.deleted_at IS NULL';
    if (filter.inquiryId != null && Number.isFinite(Number(filter.inquiryId))) {
      params.push(Number(filter.inquiryId));
      where += ` AND s.inquiry_id=$${params.length}`;
    }
    params.push(Math.min(Number(filter.limit ?? 50) || 50, 200));
    const { rows } = await appPool.query(
      `SELECT s.id, s.inquiry_id, s.customer_id, s.note, s.voucher_name, s.voucher_mime, s.voucher_size,
              (s.voucher_data IS NOT NULL) AS has_voucher, s.created_by, s.created_at,
              COALESCE(u.display_name, '—') AS created_by_name
         FROM sample_record s
         LEFT JOIN icap_user u ON u.id = s.created_by AND u.org_id = s.org_id
        WHERE ${where} ORDER BY s.created_at DESC, s.id DESC LIMIT $${params.length}`,
      params,
    );
    return rows;
  }

  /** 读取单条凭证内容（base64）。 */
  async getVoucher(id: number): Promise<VoucherView> {
    const { rows } = await appPool.query(
      `SELECT id, voucher_name, voucher_mime, voucher_size, voucher_data FROM sample_record
        WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`,
      [ORG_ID, id],
    );
    const row = rows[0];
    if (!row) throw new NotFoundException(`寄样记录 ${id} 不存在`);
    if (row.voucher_data == null) throw new NotFoundException('该寄样记录没有上传凭证');
    return {
      id: Number(row.id),
      name: String(row.voucher_name ?? ''),
      mime: String(row.voucher_mime ?? 'application/octet-stream'),
      size: Number(row.voucher_size ?? 0),
      data: String(row.voucher_data),
    };
  }
}

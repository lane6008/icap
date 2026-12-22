// 赢单 PI / 合同凭证归档（M3-07）：赢单门禁校验与确认赢单两处必传的 PI 凭证落库入口。
// 复用寄样凭证口径：图片 / PDF，base64 落 won_pi_record.file_data（不落二进制、不出对象存储），原始 ≤5MB；
// 一条询盘一条当前 PI（覆盖式归档）。落库后 toolbox.wonChecklist 的「合同/PI 已归档」门禁项自动置真（单一事实源）。
// 能力复用 won:confirm（销售主管及以上，销售专员 deny），不新增能力点。
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { appPool } from '@icap/db';
import type { WonGateResult } from '@icap/domain';
import { ToolboxService } from '../toolbox/toolbox.service.js';
import { FunnelService, type SubmitResult } from '../funnel/funnel.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
/** PI 原始大小上限（字节）：5MB（与寄样凭证同口径）。 */
const MAX_PI_BYTES = 5 * 1024 * 1024;
/** 允许的 PI 类型：图片与 PDF。 */
const ALLOWED_PI_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf']);
const BASE64_RE = /^[A-Za-z0-9+/=\s]+$/;

export interface PiInput {
  name?: string;
  mime?: string;
  data?: string;
}

export interface PiView {
  inquiryId: number;
  name: string;
  mime: string;
  size: number;
  /** base64 内容（不含 data: 前缀）。 */
  data: string;
}

@Injectable()
export class WonService {
  private readonly logger = new Logger('won');

  constructor(
    private readonly tools: ToolboxService,
    private readonly funnel: FunnelService,
  ) {}

  /** 校验并覆盖式归档一条询盘的当前 PI / 合同凭证（返回是否新建）。 */
  async #savePi(inquiryId: number, pi: PiInput | null | undefined, actorUserId: number | null): Promise<void> {
    if (!Number.isInteger(inquiryId) || inquiryId <= 0) throw new BadRequestException('询盘编号不合法');
    const { rows: inq } = await appPool.query(`SELECT id FROM inquiry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL LIMIT 1`, [ORG_ID, inquiryId]);
    if (inq.length === 0) throw new NotFoundException(`询盘 ${inquiryId} 不存在`);

    const name = String(pi?.name ?? '').trim();
    const raw = String(pi?.data ?? '').trim();
    if (name.length === 0) throw new BadRequestException('请上传 PI / 合同凭证');
    if (raw.length === 0) throw new BadRequestException('PI 凭证缺少内容');
    if (!BASE64_RE.test(raw)) throw new BadRequestException('PI 凭证内容不是合法的 base64');
    const buf = Buffer.from(raw, 'base64');
    if (buf.length === 0) throw new BadRequestException('PI 凭证内容为空');
    if (buf.length > MAX_PI_BYTES) throw new BadRequestException('PI 凭证超过 5MB 上限，请压缩后重试');
    const mime = String(pi?.mime ?? '').trim().toLowerCase() || 'application/octet-stream';
    if (!ALLOWED_PI_MIME.has(mime)) throw new BadRequestException('PI 凭证仅支持图片（PNG / JPEG / WEBP / GIF）或 PDF');

    await appPool.query(
      `INSERT INTO won_pi_record (org_id, inquiry_id, file_name, file_mime, file_size, file_data, uploaded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (org_id, inquiry_id) WHERE deleted_at IS NULL
       DO UPDATE SET file_name=EXCLUDED.file_name, file_mime=EXCLUDED.file_mime, file_size=EXCLUDED.file_size,
                     file_data=EXCLUDED.file_data, uploaded_by=EXCLUDED.uploaded_by, updated_at=now()`,
      [ORG_ID, inquiryId, name, mime, buf.length, raw, actorUserId],
    );
    this.logger.log(JSON.stringify({ event: 'won_pi_archived', inquiryId, name, size: buf.length, actorUserId }));
  }

  /** M3-07 行内「赢单门禁校验」：先归档本次上传的 PI，再返回门禁校验结果（PI 已归档项自动置真）。 */
  async checklist(input: { inquiryId: number; pi?: PiInput | null; actorUserId: number | null }): Promise<{ inquiryId: number } & WonGateResult> {
    const inquiryId = Number(input.inquiryId);
    await this.#savePi(inquiryId, input.pi, input.actorUserId);
    return this.tools.wonChecklist(inquiryId, input.actorUserId ?? 0);
  }

  /** M3-07 行内「确认赢单」：先归档本次上传的 PI，再提交 S8 赢单漏斗事件（阶段跃迁仍走唯一事件路径）。 */
  async confirm(
    input: { inquiryId: number; pi?: PiInput | null; toStage: string; reason: string; actorUserId: number | null; actorRoles?: string[] },
  ): Promise<SubmitResult & { inquiryId: number }> {
    const inquiryId = Number(input.inquiryId);
    await this.#savePi(inquiryId, input.pi, input.actorUserId);
    const result = await this.funnel.submitStageEvent(inquiryId, {
      toStage: input.toStage,
      reason: input.reason,
      actorUserId: input.actorUserId,
      actorRoles: input.actorRoles ?? [],
      triggerType: 'manual',
    });
    return { ...result, inquiryId };
  }

  /** 读取某询盘当前归档的 PI 凭证（base64，供事后查看；内容不随列表返回）。 */
  async getPi(inquiryId: number): Promise<PiView> {
    const { rows } = await appPool.query(
      `SELECT inquiry_id, file_name, file_mime, file_size, file_data FROM won_pi_record
        WHERE org_id=$1 AND inquiry_id=$2 AND deleted_at IS NULL LIMIT 1`,
      [ORG_ID, inquiryId],
    );
    const row = rows[0];
    if (!row) throw new NotFoundException(`询盘 ${inquiryId} 尚未归档 PI / 合同凭证`);
    return {
      inquiryId: Number(row.inquiry_id),
      name: String(row.file_name ?? ''),
      mime: String(row.file_mime ?? 'application/octet-stream'),
      size: Number(row.file_size ?? 0),
      data: String(row.file_data),
    };
  }
}

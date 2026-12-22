// 知识库最小集（WP-12A / M7-01…04）。唯一知识主数据；证据三级 + 验证工作流 + 版本链不覆盖 +
// 有效期失效 + RAG 检索（向量 + 全文 + 证据过滤 + 命中不足降级）+ 引用溯源。
// 承诺类（价格/交期/认证）仅可引用"已验证且未过期"知识——门控口径在 @icap/domain（可单测），
// 检索/绕过路径为 0（SQL 直接过滤 tier + 有效期，DB CHECK 兜底无验证人不得 verified）。
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool, tx } from '@icap/db';
import {
  canReference,
  canTierTransition,
  decideRetrieval,
  effectiveTier,
  isVerifierAuthorized,
  tierForAction,
  verifierRoleForType,
  type EvidenceTier,
  type KnowledgeType,
  type VerifyAction,
} from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const EMBED_DIM = 1536;
const MIN_HITS = 1;

// ── 多媒体附件（M7-01 知识条目新建）：图片 / 文档 / 音视频，base64 内嵌落 knowledge_entry.attachments jsonb ──
/** 附件原始大小上限（字节）：10MB（多媒体较凭证放宽）。 */
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const BASE64_RE = /^[A-Za-z0-9+/=\s]+$/;
/** 允许的附件类型前缀 / 精确 MIME：图片、音视频、PDF 及常见办公文档。 */
const ALLOWED_ATTACHMENT_MIME = new Set(['application/pdf']);
const ALLOWED_ATTACHMENT_PREFIX = ['image/', 'video/', 'audio/'];

function isAttachmentAllowed(mime: string): boolean {
  return ALLOWED_ATTACHMENT_MIME.has(mime) || ALLOWED_ATTACHMENT_PREFIX.some((p) => mime.startsWith(p));
}

/** 单个上传附件入参（前端 type='file' 值形）。 */
export interface AttachmentInput {
  name?: string;
  mime?: string;
  data?: string;
}

/** 列表/详情回显用的附件元数据（不含 base64 内容）。 */
export interface AttachmentMeta {
  index: number;
  name: string;
  mime: string;
  size: number;
  hasData: boolean;
}

/** 单附件内容读取返回（base64，不含 data: 前缀）。 */
export interface AttachmentView {
  index: number;
  name: string;
  mime: string;
  size: number;
  data: string;
}

/** 校验并归一化单个上传附件为库内元素（{name,mime,size,data}）；非法即抛。 */
function normalizeAttachment(att: AttachmentInput | null | undefined): { name: string; mime: string; size: number; data: string } | null {
  if (!att || (att.data == null && att.name == null)) return null;
  const name = String(att.name ?? '').trim();
  const raw = String(att.data ?? '').trim();
  if (name.length === 0) throw new BadRequestException('附件缺少文件名');
  if (raw.length === 0) throw new BadRequestException('附件缺少内容');
  if (!BASE64_RE.test(raw)) throw new BadRequestException('附件内容不是合法的 base64');
  const buf = Buffer.from(raw, 'base64');
  if (buf.length === 0) throw new BadRequestException('附件内容为空');
  if (buf.length > MAX_ATTACHMENT_BYTES) throw new BadRequestException('附件超过 10MB 上限，请压缩后重试');
  const mime = String(att.mime ?? '').trim().toLowerCase() || 'application/octet-stream';
  if (!isAttachmentAllowed(mime)) throw new BadRequestException('附件仅支持图片、音频、视频、PDF 或常见文档');
  return { name, mime, size: buf.length, data: raw };
}

/** 把库内 attachments 数组转为脱敏元数据（剥掉 base64 内容，仅供列表/详情展示）。 */
function toAttachmentMeta(list: unknown[]): AttachmentMeta[] {
  return list.map((item, index) => {
    const o = (item ?? {}) as Record<string, unknown>;
    const data = typeof o.data === 'string' ? o.data : '';
    return {
      index,
      name: String(o.name ?? ''),
      mime: String(o.mime ?? 'application/octet-stream'),
      size: Number(o.size ?? (data ? Math.floor((data.length * 3) / 4) : 0)),
      hasData: data.length > 0,
    };
  });
}

/** 确定性 mock 嵌入（本阶段无 LLM 嵌入服务）：字符哈希映射到 1536 维并归一，供 HNSW 联调用。 */
function mockEmbed(text: string): number[] {
  const v = new Array<number>(EMBED_DIM).fill(0);
  const s = text ?? '';
  for (let i = 0; i < s.length; i++) {
    const idx = (s.charCodeAt(i) * (i + 7)) % EMBED_DIM;
    v[idx] = (v[idx] ?? 0) + 1;
  }
  let norm = 0;
  for (const x of v) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  return v.map((x) => x / norm);
}

function toVectorSql(vec: number[]): string {
  return `[${vec.join(',')}]`;
}

/** #load 行类型化（noUncheckedIndexedAccess 下避免逐处断言）。 */
interface LoadedEntry {
  id: number;
  type: string;
  title: string;
  lang: string;
  content: string;
  fields: Record<string, unknown>;
  field_sources: Record<string, unknown>;
  attachments: unknown[];
  evidence_tier: string;
  source: string;
  confidence: number | null;
  valid_from: string | null;
  valid_until: string | null;
  version: number;
  status: string;
}

export interface CreateEntryInput {
  type: KnowledgeType;
  title: string;
  lang?: string;
  content?: string;
  fields?: Record<string, unknown>;
  fieldSources?: Record<string, { source: string; at: string }>;
  attachments?: unknown[];
  /** 单个多媒体附件（图片 / 音视频 / 文档）；服务端归一后并入 attachments。 */
  attachment?: AttachmentInput | null;
  source?: string;
  confidence?: number;
  validFrom?: string;
  validUntil?: string;
  actorUserId?: number;
}

export interface SearchOptions {
  commitment: boolean; // 承诺类检索：仅已验证且未过期
  type?: KnowledgeType;
  limit?: number;
  requestId?: string;
  context?: { type?: string; id?: number; userId?: number };
}

export interface RetrievedEntry {
  id: number;
  type: KnowledgeType;
  title: string;
  version: number;
  evidenceTier: EvidenceTier; // 生效等级（低置信降级后）
  declaredTier: EvidenceTier;
  rank: number;
}

export interface SearchResponse {
  outcome: 'usable' | 'internal_only' | 'handoff';
  requestId: string;
  results: RetrievedEntry[];
  note: string;
}

@Injectable()
export class KnowledgeService {
  private readonly logger = new Logger('knowledge');

  /** 新建条目：默认未验证（外部源 feishu/wiki 一律未验证）；带 mock 嵌入 + tsv 触发器。 */
  async create(input: CreateEntryInput): Promise<{ id: number; evidenceTier: EvidenceTier }> {
    if (!input.title) throw new BadRequestException('title 必填');
    const tier: EvidenceTier = 'unverified';
    const embedding = toVectorSql(mockEmbed(`${input.title} ${input.content ?? ''}`));
    // 附件：既有 OSS 引用位（attachments）+ 本次上传的单媒体附件（attachment）合并落 jsonb（base64 内嵌）。
    const merged: unknown[] = Array.isArray(input.attachments) ? [...input.attachments] : [];
    const single = normalizeAttachment(input.attachment);
    if (single) merged.push(single);
    const { rows } = await appPool.query(
      `INSERT INTO knowledge_entry
         (org_id, type, title, lang, content, fields, field_sources, attachments, evidence_tier, source,
          confidence, valid_from, valid_until, version, embedding, created_by)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9,$10,$11,$12::timestamptz,$13::timestamptz,1,$14::vector,$15)
       RETURNING id, evidence_tier`,
      [
        ORG_ID, input.type, input.title, input.lang ?? 'zh', input.content ?? '',
        JSON.stringify(input.fields ?? {}), JSON.stringify(input.fieldSources ?? {}), JSON.stringify(merged),
        tier, input.source ?? 'manual', input.confidence ?? null, input.validFrom ?? null, input.validUntil ?? null,
        embedding, input.actorUserId ?? null,
      ],
    );
    return { id: Number(rows[0].id), evidenceTier: rows[0].evidence_tier as EvidenceTier };
  }

  /** 修订：已验证/待验证内容变更 → 新版本链（不覆盖旧行，旧行 archived，新行回 pending 重验）。 */
  async revise(id: number, changes: Partial<CreateEntryInput>, actorUserId: number): Promise<{ id: number; version: number }> {
    const cur = await this.#load(id);
    const newTier: EvidenceTier = 'pending'; // 修订需重新验证
    const embedding = toVectorSql(mockEmbed(`${changes.title ?? cur.title} ${changes.content ?? cur.content}`));
    const newId = await tx(async (q) => {
      const r = await q(
        `INSERT INTO knowledge_entry
           (org_id, type, title, lang, content, fields, field_sources, attachments, evidence_tier, source,
            confidence, valid_from, valid_until, version, supersedes_id, embedding, created_by)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9,$10,$11,$12::timestamptz,$13::timestamptz,$14,$15,$16::vector,$17)
         RETURNING id`,
        [
          ORG_ID, changes.type ?? cur.type, changes.title ?? cur.title, changes.lang ?? cur.lang,
          changes.content ?? cur.content, JSON.stringify(changes.fields ?? cur.fields), JSON.stringify(changes.fieldSources ?? cur.field_sources),
          JSON.stringify(changes.attachments ?? cur.attachments), newTier, changes.source ?? cur.source,
          changes.confidence ?? cur.confidence, changes.validFrom ?? cur.valid_from, changes.validUntil ?? cur.valid_until,
          cur.version + 1, cur.id, embedding, actorUserId,
        ],
      );
      await q(`UPDATE knowledge_entry SET status='archived', updated_at=now() WHERE org_id=$1 AND id=$2`, [ORG_ID, cur.id]);
      return Number(r.rows[0].id);
    });
    this.logger.log(JSON.stringify({ event: 'knowledge_revise', fromId: cur.id, newId, version: cur.version + 1, actorUserId }));
    return { id: newId, version: cur.version + 1 };
  }

  /** 验证工作流：submit/approve/reject；approve 须类型匹配验证人；reject 须理由；入流水表。 */
  async verify(id: number, action: VerifyAction, reason: string | undefined, actorUserId: number, roles: string[]): Promise<{ evidenceTier: EvidenceTier }> {
    const cur = await this.#load(id);
    const from = cur.evidence_tier as EvidenceTier;
    const to = tierForAction(from, action);
    if (!canTierTransition(from, to)) {
      throw new ConflictException({ code: 'ILLEGAL_VERIFY', message: `${from} 不能经 ${action} 到 ${to}` });
    }
    if (action === 'reject' && !reason) throw new BadRequestException('驳回必须附理由');
    if (action === 'approve') {
      if (!isVerifierAuthorized(roles, cur.type as KnowledgeType)) {
        throw new ForbiddenException({ code: 'NOT_VERIFIER', message: `无 ${cur.type} 类验证权限（应由 ${verifierRoleForType(cur.type as KnowledgeType)} 或主管/总经理/老板验证）` });
      }
      if (!canReference({ validUntil: cur.valid_until }, new Date())) {
        throw new ConflictException({ code: 'EXPIRED', message: '条目已过期，不得验证为已验证，请修订有效期后重验' });
      }
    }
    await tx(async (q) => {
      const isVerified = to === 'verified';
      await q(
        `UPDATE knowledge_entry SET evidence_tier=$2, verified_by=$3, verified_at=$4, updated_at=now()
           WHERE org_id=$1 AND id=$5`,
        [ORG_ID, to, isVerified ? actorUserId : null, isVerified ? new Date() : null, id],
      );
      await q(
        `INSERT INTO knowledge_verification (org_id, entry_id, from_tier, to_tier, action, actor_user_id, reason)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [ORG_ID, id, from, to, action, actorUserId, reason ?? null],
      );
    });
    this.logger.log(JSON.stringify({ event: 'knowledge_verify', id, action, from, to, actorUserId }));
    return { evidenceTier: to };
  }

  /** RAG 检索：全文（tsvector）+ 证据过滤 + 有效期过滤；承诺类仅 verified 且未过期；命中不足降级。 */
  async search(query: string, opts: SearchOptions): Promise<SearchResponse> {
    const requestId = opts.requestId ?? randomUUID();
    const limit = Math.min(opts.limit ?? 5, 50);
    // 承诺类：仅已验证（声明级）且未过期；非承诺：全部 active 且未过期（低置信在返回后降级）
    const { rows } = await appPool.query(
      `SELECT id, type, title, version, evidence_tier, confidence, valid_until,
              ts_rank(tsv, plainto_tsquery('simple', $2)) AS rank
         FROM knowledge_entry
        WHERE org_id=$1 AND deleted_at IS NULL AND status='active'
          AND ($3::varchar IS NULL OR type=$3)
          AND (valid_until IS NULL OR valid_until > now())
          AND ($4::boolean = false OR evidence_tier='verified')
          AND tsv @@ plainto_tsquery('simple', $2)
        ORDER BY rank DESC, updated_at DESC
        LIMIT $5`,
      [ORG_ID, query, opts.type ?? null, opts.commitment, limit],
    );
    // 服务层再挡一次生效等级（低置信 → 承诺检索视为未验证，不返回）
    const results: RetrievedEntry[] = rows
      .map((r) => {
        const declared = r.evidence_tier as EvidenceTier;
        const eff = effectiveTier(declared, r.confidence == null ? null : Number(r.confidence));
        return {
          id: Number(r.id), type: r.type as KnowledgeType, title: r.title, version: Number(r.version),
          evidenceTier: eff, declaredTier: declared, rank: Number(r.rank ?? 0),
        };
      })
      .filter((e) => (opts.commitment ? e.evidenceTier === 'verified' : true)); // 有效期已由 SQL 过滤

    const outcome = decideRetrieval({ commitment: opts.commitment, hitCount: results.length, minHits: MIN_HITS });
    const note =
      outcome === 'usable'
        ? '命中充分，可引用（承诺类仅已验证）'
        : outcome === 'handoff'
          ? '命中不足：承诺类不生成，转人工'
          : '命中不足：仅内部参考，不用于对外承诺';

    // 引用溯源：仅为最终返回的条目落 knowledge_reference（每次引用可回溯）
    if (results.length > 0) {
      await tx(async (q) => {
        for (const e of results) {
          await q(
            `INSERT INTO knowledge_reference (org_id, entry_id, entry_version, evidence_tier, commitment, request_id, context_type, context_id, requested_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [ORG_ID, e.id, e.version, e.evidenceTier, opts.commitment, requestId, opts.context?.type ?? null, opts.context?.id ?? null, opts.context?.userId ?? null],
          );
        }
      });
    }
    this.logger.log(JSON.stringify({ event: 'knowledge_search', requestId, commitment: opts.commitment, hits: results.length, outcome }));
    return { outcome, requestId, results, note };
  }

  async list(filter: { type?: KnowledgeType; tier?: EvidenceTier }, limit = 50): Promise<unknown[]> {
    const { rows } = await appPool.query(
      `SELECT id, type, title, lang, evidence_tier, version, status, valid_until, updated_at
         FROM knowledge_entry
        WHERE org_id=$1 AND deleted_at IS NULL
          AND ($2::varchar IS NULL OR type=$2)
          AND ($3::varchar IS NULL OR evidence_tier=$3)
        ORDER BY updated_at DESC LIMIT $4`,
      [ORG_ID, filter.type ?? null, filter.tier ?? null, limit],
    );
    return rows;
  }

  async get(id: number): Promise<unknown> {
    const entry = await this.#load(id);
    // 附件内容（base64）不随详情回传，仅给元数据；单附件按索引单独读取（与寄样凭证同口径）。
    const att = Array.isArray(entry.attachments) ? entry.attachments : [];
    return { ...entry, attachments: toAttachmentMeta(att) };
  }

  /** 读取单条附件内容（base64）：按 attachments 数组下标定位。 */
  async getAttachment(id: number, index: number): Promise<AttachmentView> {
    const entry = await this.#load(id);
    const att = Array.isArray(entry.attachments) ? entry.attachments : [];
    const item = att[index];
    if (!item) throw new NotFoundException(`条目 ${id} 不存在第 ${index + 1} 个附件`);
    const o = item as Record<string, unknown>;
    const data = typeof o.data === 'string' ? o.data : '';
    if (!data) throw new NotFoundException('该附件没有可读取的内容（可能为外部引用）');
    return {
      index,
      name: String(o.name ?? ''),
      mime: String(o.mime ?? 'application/octet-stream'),
      size: Number(o.size ?? Math.floor((data.length * 3) / 4)),
      data,
    };
  }

  async pending(limit = 50): Promise<unknown[]> {
    const { rows } = await appPool.query(
      `SELECT id, type, title, evidence_tier, source, updated_at FROM knowledge_entry
        WHERE org_id=$1 AND deleted_at IS NULL AND evidence_tier='pending' ORDER BY updated_at ASC LIMIT $2`,
      [ORG_ID, limit],
    );
    return rows;
  }

  async #load(id: number): Promise<LoadedEntry> {
    const { rows } = await appPool.query(`SELECT * FROM knowledge_entry WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [ORG_ID, id]);
    if (rows.length === 0) throw new NotFoundException(`知识条目 ${id} 不存在`);
    return rows[0] as LoadedEntry;
  }
}

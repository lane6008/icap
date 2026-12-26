// 采集域纯逻辑（WP-04 / M2-01-01、M2-02、M2-03、M9-01）。
// 只做无副作用的归一与不变量校验，落库/幂等由 ingest 服务在此之上执行。
// 关键纪律：
//  - 幂等键 = org + channel + external_ref（渠道原始 ID）；缺 external_ref 不参与幂等（多为手动新增）。
//  - received_at（客户发出/服务端收到）与 fetched_at（系统抓取）分离，且 received_at ≤ fetched_at；
//    SLA 锚点用"有效询盘入库时刻"（inquiry.created_at，WP-05），二者仅作留痕，不直接当 SLA 起点。

export const CHANNELS = [
  'alibaba',
  'mic',
  'globalsources',
  'email',
  'website',
  'whatsapp',
  'facebook',
  'instagram',
  'linkedin',
  'card',
  'manual',
  'feishu_forward',
  'gemini_search',
  'customs_data',
] as const;
export type Channel = (typeof CHANNELS)[number];

export const ACCESS_MODES = ['api', 'imap', 'webhook', 'playwright'] as const;
export type AccessMode = (typeof ACCESS_MODES)[number];

export const SOURCE_REGIONS = ['cn', 'sg'] as const;
export type SourceRegion = (typeof SOURCE_REGIONS)[number];

export const SOURCE_HEALTH = ['ok', 'degraded', 'down'] as const;
export type SourceHealth = (typeof SOURCE_HEALTH)[number];

export function isChannel(v: string): v is Channel {
  return (CHANNELS as readonly string[]).includes(v);
}

/**
 * 采集数据源列表（M9-01）展示顺序：按业务主线排（官网/平台直连 → 邮箱 → 社媒 → 人工录入 → 其他平台 → 背调专用源）。
 * 未列出的渠道（含 manual / feishu_forward 及未来新增）一律排到最后，同级再按渠道名。
 */
export const SOURCE_CHANNEL_ORDER: readonly Channel[] = [
  'website',
  'alibaba',
  'email',
  'facebook',
  'instagram',
  'linkedin',
  'whatsapp',
  'card',
  'globalsources',
  'mic',
  'gemini_search',
  'customs_data',
];

/** 渠道在列表中的排序权重（越小越前；未知渠道给表长→落尾）。 */
export function channelSortRank(channel: string): number {
  const i = SOURCE_CHANNEL_ORDER.indexOf(channel as Channel);
  return i === -1 ? SOURCE_CHANNEL_ORDER.length : i;
}

/** 原始消息（适配器归一后的统一形态）。 */
export interface RawMessage {
  channel: Channel;
  externalRef?: string | null; // 渠道原始 ID（幂等键的一部分）
  rawSubject?: string | null;
  rawBody: string;
  attachments?: unknown[];
  lang?: string | null;
  receivedAt?: string | null; // 客户发出/服务端收到（ISO 字符串）
  fetchedAt?: string | null; // 系统抓取（ISO 字符串）
  sourceId?: number | null; // → collection_source
  /** 邮件类渠道：发件人地址（仅供渠道识别规则匹配，不落 inquiry_raw 列）。 */
  from?: string | null;
  /** 邮件类渠道：收件邮箱账号（本数据源下哪个邮箱收到；规则可按邮箱限定）。 */
  account?: string | null;
}

/** 归一渠道原始 ID：去空白；空串归 null（不参与幂等）。 */
export function normalizeExternalRef(ref: string | null | undefined): string | null {
  const t = (ref ?? '').trim();
  return t.length > 0 ? t : null;
}

/** 幂等键：缺 external_ref 返回 null（不可幂等，允许多条）。 */
export function idempotencyKey(orgId: number, channel: Channel, externalRef: string | null | undefined): string | null {
  const ref = normalizeExternalRef(externalRef);
  return ref === null ? null : `${orgId}:${channel}:${ref}`;
}

export interface IngestTimes {
  receivedAt: string;
  fetchedAt: string;
}

/**
 * 解析入库时间戳，维持不变量 received_at ≤ fetched_at。
 * - fetchedAt 缺省=now（系统此刻抓取）。
 * - receivedAt 缺省=fetchedAt（无客户发出信息时不虚构更早时间）。
 * - 若 receivedAt 晚于 fetchedAt（时钟漂移/脏数据），钳制为 fetchedAt，避免负时长。
 */
export function resolveIngestTimes(
  receivedAt: string | null | undefined,
  fetchedAt: string | null | undefined,
  now: Date = new Date(),
): IngestTimes {
  const fetched = fetchedAt ? new Date(fetchedAt) : now;
  let received = receivedAt ? new Date(receivedAt) : fetched;
  if (isNaN(received.getTime())) received = fetched;
  if (isNaN(fetched.getTime())) {
    // fetchedAt 脏：回退为 received（若也脏则回退 now）
    return { receivedAt: received.toISOString(), fetchedAt: received.toISOString() };
  }
  if (received.getTime() > fetched.getTime()) received = fetched;
  return { receivedAt: received.toISOString(), fetchedAt: fetched.toISOString() };
}

/** 采集台账入库行（幂等 upsert 前的规范化记录）。 */
export interface InquiryRawRecord {
  orgId: number;
  sourceId: number | null;
  channel: Channel;
  externalRef: string | null;
  rawSubject: string | null;
  rawBody: string;
  attachments: unknown[];
  lang: string | null;
  receivedAt: string;
  fetchedAt: string;
  traceId: string;
}

/** 把 RawMessage 规范成待落库行（含幂等键与时间不变量）。 */
export function buildInquiryRaw(msg: RawMessage, orgId: number, traceId: string, now: Date = new Date()): InquiryRawRecord {
  const times = resolveIngestTimes(msg.receivedAt, msg.fetchedAt, now);
  return {
    orgId,
    sourceId: msg.sourceId ?? null,
    channel: msg.channel,
    externalRef: normalizeExternalRef(msg.externalRef),
    rawSubject: (msg.rawSubject ?? '').trim() || null,
    rawBody: msg.rawBody ?? '',
    attachments: Array.isArray(msg.attachments) ? msg.attachments : [],
    lang: (msg.lang ?? '').trim() || null,
    receivedAt: times.receivedAt,
    fetchedAt: times.fetchedAt,
    traceId,
  };
}

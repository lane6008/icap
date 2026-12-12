// 渠道适配器插件化（WP-04 / M2-01-01）。
// 统一接口 ChannelAdapter：把各渠道原始载荷归一为 RawMessage，供 IngestService 幂等入库。
// - website：官网表单 Webhook（真实，push 载荷直接归一）。
// - email：IMAP 真实拉取（imapflow + mailparser），按数据源 config.mailboxes 逐邮箱取未读邮件；
//   无邮箱配置/无凭据时显式抛错由上层降级为 degraded，绝不静默返回空并谎报 ok。
// - alibaba/mic/whatsapp/facebook/instagram/linkedin：本阶段 mock 适配器（生成占位样本，source 明确标注 mock）。
import { randomUUID } from 'node:crypto';
import { ImapFlow, type MailboxLockObject } from 'imapflow';
import { simpleParser, type ParsedMail } from 'mailparser';
import type { Channel, RawMessage, AccessMode } from '@icap/domain';

/** 渠道推送/拉取到的原始载荷（各适配器自有形态）。 */
export interface AdapterPayload {
  [k: string]: unknown;
  externalRef?: string | null;
  subject?: string | null;
  body?: string | null;
  lang?: string | null;
  receivedAt?: string | null;
  attachments?: unknown[];
}

/** 拉取上下文：数据源 id + 该数据源的 config（含 mailboxes / pageSize / timeoutSec / markRead）。 */
export interface FetchContext {
  sourceId?: number | null;
  config?: Record<string, unknown> | null;
}

/**
 * 拉取结果：
 * - messages：已归一、可直接入库的消息。
 * - errors：部分失败说明（单邮箱连不上 / 单封邮件取不到或解析失败）；不阻断其余结果，由上层记日志。
 */
export interface FetchResult {
  messages: RawMessage[];
  errors: string[];
}

export interface ChannelAdapter {
  readonly channel: Channel;
  readonly accessMode: AccessMode;
  readonly isMock: boolean;
  /** 归一：渠道载荷 → RawMessage（幂等键与时间戳不变量在 buildInquiryRaw 统一处理）。 */
  normalize(payload: AdapterPayload): RawMessage;
  /** 主动拉取（定时采集入口）；webhook/mock 无拉取语义时不实现。 */
  fetch?(ctx?: FetchContext): Promise<FetchResult>;
}

// —— 官网表单 Webhook（真实：入站 HTTP 载荷归一）——
export class WebsiteWebhookAdapter implements ChannelAdapter {
  readonly channel = 'website' as const;
  readonly accessMode = 'webhook' as const;
  readonly isMock = false;
  normalize(p: AdapterPayload): RawMessage {
    return {
      channel: this.channel,
      // 官网表单以提交 id 作外部键；缺省用提交时刻保证唯一
      externalRef: (p.externalRef as string) ?? (p.formId as string) ?? `web-${p.submittedAt ?? Date.now()}`,
      rawSubject: (p.subject as string) ?? '官网表单询盘',
      rawBody: String(p.body ?? p.message ?? ''),
      lang: (p.lang as string) ?? null,
      receivedAt: (p.receivedAt as string) ?? (p.submittedAt as string) ?? null,
      fetchedAt: new Date().toISOString(),
      attachments: Array.isArray(p.attachments) ? (p.attachments as unknown[]) : [],
    };
  }
}

// —— 邮件 IMAP（真实拉取：imapflow 取未读原文 + mailparser 解析）——

/** 数据源 config.mailboxes 单项（与前端 EmailConfigModal 字段一致）。 */
interface ImapMailbox {
  account: string;
  label?: string;
  password?: string;
  imapHost?: string;
  imapPort?: number;
  /** 是否隐式 TLS；缺省按端口判断（993 隐式 TLS，143 走 STARTTLS）。 */
  secure?: boolean;
  /** 收件文件夹，缺省 INBOX。 */
  folder?: string;
  /** 单邮箱覆盖全局「拉取后标记已读」。 */
  markRead?: boolean;
}

/** 环境变量回退（未在数据源里登记 mailboxes 时使用）。 */
interface ImapEnv {
  host?: string;
  user?: string;
  pass?: string;
  port?: number;
  folder?: string;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function num(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
}

function clampInt(v: unknown, min: number, max: number, dflt: number): number {
  const n = num(v);
  if (n === undefined) return dflt;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

/** 正文：优先纯文本；仅有 HTML 时粗略去标签（避免把整段 HTML 灌进 raw_body）。 */
function bodyOf(mail: ParsedMail): string {
  const text = typeof mail.text === 'string' ? mail.text : '';
  if (text.trim() !== '') return text;
  const html = typeof mail.html === 'string' ? mail.html : '';
  if (html.trim() === '') return '';
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 发件人：取地址（渠道识别规则按发件人域名匹配，比整串显示名可靠）。 */
function fromOf(mail: ParsedMail): string | null {
  const addr = mail.from?.value?.[0]?.address?.trim();
  if (addr) return addr;
  const text = mail.from?.text?.trim();
  return text ? text : null;
}

/** 把 imapflow 的通用错误（多为 "Command failed"）补上服务端状态/原文，便于定位是认证、连接还是命令问题。 */
function describeImapError(e: unknown): string {
  const err = e as { message?: string; responseStatus?: string; responseText?: string; code?: string };
  const parts = [err.message ?? 'imap_error'];
  if (err.responseStatus) parts.push(`status=${err.responseStatus}`);
  if (err.responseText) parts.push(`text=${err.responseText}`);
  if (err.code) parts.push(`code=${err.code}`);
  return parts.join(' ');
}

// eslint-disable-next-line icap/no-raw-time-constants -- 1000 仅为「秒→毫秒」单位换算（timeoutSec 是用户配置的连接超时秒数），非工作日历 SLA 计时
const MS_PER_SECOND = 1000;

export class EmailImapAdapter implements ChannelAdapter {
  readonly channel = 'email' as const;
  readonly accessMode = 'imap' as const;
  readonly isMock = false;
  constructor(private readonly env?: ImapEnv) {}
  normalize(p: AdapterPayload): RawMessage {
    return {
      channel: this.channel,
      externalRef: (p.messageId as string) ?? (p.externalRef as string) ?? null, // IMAP Message-ID 幂等
      rawSubject: (p.subject as string) ?? null,
      rawBody: String(p.body ?? ''),
      lang: (p.lang as string) ?? null,
      receivedAt: (p.date as string) ?? (p.receivedAt as string) ?? null,
      fetchedAt: new Date().toISOString(),
      attachments: Array.isArray(p.attachments) ? (p.attachments as unknown[]) : [],
      // 发件人 / 收件邮箱：仅供数据源 config.channelRules 做渠道识别（如把 LinkedIn 通知邮件归到 linkedin），不落 inquiry_raw 列。
      from: (p.from as string) ?? null,
      account: (p.account as string) ?? (p.to as string) ?? null,
    };
  }

  /**
   * 按数据源 config.mailboxes 逐邮箱拉取未读邮件。
   * - 一个邮箱都不可用（全部连接/认证失败）→ 抛错，由上层降级为 degraded（不静默谎报 ok）。
   * - 部分邮箱/单封邮件失败 → 保留已取到的结果，失败原因放进 errors。
   * - 未配置任何可用邮箱 → 抛 imap_not_configured。
   */
  async fetch(ctx?: FetchContext): Promise<FetchResult> {
    const cfg = (ctx?.config ?? {}) as Record<string, unknown>;
    const mailboxes = this.resolveMailboxes(cfg);
    if (mailboxes.length === 0) throw new Error('imap_not_configured');

    const pageSize = clampInt(cfg.pageSize, 1, 500, 100);
    const timeoutSec = clampInt(cfg.timeoutSec, 1, 300, 30);
    const markRead = cfg.markRead === true;

    const messages: RawMessage[] = [];
    const errors: string[] = [];
    let okMailboxes = 0;
    for (const mb of mailboxes) {
      try {
        const got = await this.fetchMailbox(mb, { pageSize, timeoutSec, markRead: mb.markRead ?? markRead });
        messages.push(...got.messages);
        errors.push(...got.errors);
        okMailboxes += 1;
      } catch (e) {
        errors.push(`${mb.account}: ${describeImapError(e)}`);
      }
    }
    if (okMailboxes === 0) throw new Error(`imap_all_mailboxes_failed: ${errors.join('; ')}`);
    return { messages, errors };
  }

  /** 解析可用邮箱列表：优先数据源 config.mailboxes（显式配置即以它为准，全禁用=不拉）；否则回退 env 单邮箱。 */
  private resolveMailboxes(cfg: Record<string, unknown>): ImapMailbox[] {
    if (Array.isArray(cfg.mailboxes)) {
      const out: ImapMailbox[] = [];
      for (const it of cfg.mailboxes) {
        if (!it || typeof it !== 'object') continue;
        const m = it as Record<string, unknown>;
        if (m.enabled === false) continue;
        const account = str(m.account);
        if (!account) continue;
        out.push({
          account,
          label: str(m.label) || undefined,
          password: str(m.password) || undefined,
          imapHost: str(m.imapHost) || str(m.host) || this.env?.host,
          imapPort: num(m.imapPort) ?? num(m.port) ?? this.env?.port,
          secure: typeof m.secure === 'boolean' ? m.secure : undefined,
          folder: str(m.folder) || undefined,
          markRead: typeof m.markRead === 'boolean' ? m.markRead : undefined,
        });
      }
      return out;
    }
    if (this.env?.host && this.env?.user) {
      return [
        {
          account: this.env.user,
          password: this.env.pass,
          imapHost: this.env.host,
          imapPort: this.env.port,
          folder: this.env.folder,
        },
      ];
    }
    return [];
  }

  /** 单邮箱拉取：SELECT/EXAMINE → SEARCH UNSEEN → 取最新 pageSize 封原文 → 解析归一。 */
  private async fetchMailbox(
    mb: ImapMailbox,
    opts: { pageSize: number; timeoutSec: number; markRead: boolean },
  ): Promise<FetchResult> {
    const host = mb.imapHost;
    if (!host) throw new Error('imap_host_missing');
    if (!mb.password) throw new Error('imap_password_missing');
    const port = mb.imapPort ?? 993;
    const folder = mb.folder ?? 'INBOX';
    const client = new ImapFlow({
      host,
      port,
      secure: mb.secure ?? port !== 143, // 993 隐式 TLS；143 交由 imapflow 按服务端能力 STARTTLS
      auth: { user: mb.account, pass: mb.password },
      logger: false,
      // 拉完即断的短连接：不需要自动 IDLE（避免每次命令后多一轮往返）
      disableAutoIdle: true,
      connectionTimeout: opts.timeoutSec * MS_PER_SECOND,
      greetingTimeout: opts.timeoutSec * MS_PER_SECOND,
      socketTimeout: opts.timeoutSec * MS_PER_SECOND,
    });

    const messages: RawMessage[] = [];
    const errors: string[] = [];
    let lock: MailboxLockObject | null = null;
    try {
      await client.connect();
      // imapflow 取原文走 BODY[]（无 BODY.PEEK），读写模式会顺带置 \Seen；
      // 不标记已读时必须以只读（EXAMINE）开箱，否则会把未读邮件误标为已读。
      lock = await client.getMailboxLock(folder, { readOnly: !opts.markRead });
      const found = await client.search({ seen: false }, { uid: true });
      const uids = Array.isArray(found) ? [...found].sort((a, b) => a - b) : [];
      const targets = uids.slice(-opts.pageSize); // 未读积压时取最新的 pageSize 封
      for (const uid of targets) {
        try {
          const msg = await client.fetchOne(uid, { uid: true, flags: true, source: true }, { uid: true });
          if (!msg || !msg.source) {
            errors.push(`${mb.account}#${uid}: empty_source`);
            continue;
          }
          const mail = await simpleParser(msg.source);
          messages.push(
            this.normalize({
              // Message-ID 优先作幂等键；缺失时回退「邮箱+文件夹+UID」，避免无键导致每轮重复入库
              messageId: str(mail.messageId) || `imap-uid:${mb.account}:${folder}:${uid}`,
              subject: mail.subject ?? null,
              body: bodyOf(mail),
              date: mail.date instanceof Date && !Number.isNaN(mail.date.getTime()) ? mail.date.toISOString() : null,
              from: fromOf(mail),
              account: mb.account,
              // 附件只留元信息（不落二进制），供后续三道关/人工复核参考
              attachments: (mail.attachments ?? []).map((a) => ({
                kind: 'mail_attachment',
                name: a.filename ?? null,
                contentType: a.contentType ?? null,
                size: typeof a.size === 'number' ? a.size : null,
              })),
            }),
          );
          if (opts.markRead) await client.messageFlagsAdd(uid, ['\\Seen'], { uid: true });
        } catch (e) {
          errors.push(`${mb.account}#${uid}: ${describeImapError(e)}`);
        }
      }
    } catch (e) {
      throw new Error(describeImapError(e)); // 连接/认证/开箱/检索失败：本邮箱整体不可用
    } finally {
      lock?.release();
      try {
        await client.logout();
      } catch {
        client.close();
      }
    }
    return { messages, errors };
  }
}

// —— 平台 / WhatsApp / 社媒（facebook/instagram/linkedin）：mock 适配器（占位样本，source=mock 明示）——
export class MockAdapter implements ChannelAdapter {
  readonly accessMode = 'api' as const;
  readonly isMock = true;
  constructor(readonly channel: Channel) {}
  normalize(p: AdapterPayload): RawMessage {
    return {
      channel: this.channel,
      externalRef: (p.externalRef as string) ?? `mock-${this.channel}-${randomUUID()}`,
      rawSubject: (p.subject as string) ?? `[mock:${this.channel}] 询盘`,
      rawBody: String(p.body ?? '（mock 占位载荷，待真实渠道接入）'),
      lang: (p.lang as string) ?? 'en',
      receivedAt: (p.receivedAt as string) ?? null,
      fetchedAt: new Date().toISOString(),
      attachments: [],
    };
  }
}

/** 适配器注册表：按渠道取插件。 */
const registry = new Map<Channel, ChannelAdapter>();

export function registerAdapter(adapter: ChannelAdapter): void {
  registry.set(adapter.channel, adapter);
}
export function getAdapter(channel: Channel): ChannelAdapter | undefined {
  return registry.get(channel);
}
export function listAdapters(): ChannelAdapter[] {
  return [...registry.values()];
}

/** 默认注册（app 启动时调用一次）。 */
export function registerDefaultAdapters(): void {
  registerAdapter(new WebsiteWebhookAdapter());
  registerAdapter(
    new EmailImapAdapter({
      host: process.env.ICAP_IMAP_HOST,
      user: process.env.ICAP_IMAP_USER,
      pass: process.env.ICAP_IMAP_PASS,
      port: process.env.ICAP_IMAP_PORT ? Number(process.env.ICAP_IMAP_PORT) : undefined,
      folder: process.env.ICAP_IMAP_FOLDER,
    }),
  );
  for (const ch of ['alibaba', 'mic', 'whatsapp', 'facebook', 'instagram', 'linkedin'] as Channel[]) registerAdapter(new MockAdapter(ch));
}

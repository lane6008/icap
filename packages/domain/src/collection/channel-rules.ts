// 渠道识别规则（纯逻辑，无副作用）：把某数据源采集到的消息按规则改写入库渠道。
// 典型场景：企业邮箱源里同时收到官网表单通知、LinkedIn 消息通知等不同来源的邮件，
// 需要在入库时按「收件邮箱 / 发件人 / 主题关键字 / 正文关键字」把来源渠道标对（如归 linkedin）。
// 幂等键含 channel，故同一封邮件只能归一个渠道：LinkedIn 等「仅以通知邮件到达」的渠道虽在列表里单列一行，
// 但不自己连 IMAP（同邮箱被两个源各拉一次会重复入库），只登记通知邮箱与识别条件，实际拉取由企业邮箱源执行。
// 纪律：规则必须至少给一个匹配条件；无条件的规则一律不命中，避免把整个邮箱误判成别的渠道。
import { isChannel, type Channel, type RawMessage } from './index.js';

export interface ChannelRule {
  /** 规则名（留痕用）。 */
  name?: string;
  /** 限定收件邮箱账号（精确匹配，忽略大小写）。 */
  account?: string;
  /** 发件人包含（忽略大小写）。 */
  fromContains?: string;
  /** 主题包含任一关键字（忽略大小写）。 */
  subjectKeywords?: string[];
  /** 正文包含（忽略大小写）。 */
  bodyContains?: string;
  /** 命中后归入的渠道（必须是 CHANNELS 内的值）。 */
  channel?: string;
  /** 默认启用；显式 false 才跳过。 */
  enabled?: boolean;
}

export interface ChannelRuleResult {
  /** 改写后的消息（未命中则原样返回）。 */
  msg: RawMessage;
  /** 命中的规则（未命中为 null）。 */
  rule: ChannelRule | null;
}

const has = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** 单条规则是否命中：所有已给条件都要满足（AND），且至少给了一个条件。 */
export function matchChannelRule(rule: ChannelRule, msg: RawMessage): boolean {
  const conds: boolean[] = [];
  if (has(rule.account)) conds.push((msg.account ?? '').trim().toLowerCase() === rule.account.trim().toLowerCase());
  if (has(rule.fromContains)) conds.push((msg.from ?? '').toLowerCase().includes(rule.fromContains.trim().toLowerCase()));
  if (Array.isArray(rule.subjectKeywords)) {
    const kws = rule.subjectKeywords.filter(has).map((k) => k.trim().toLowerCase());
    if (kws.length > 0) conds.push(kws.some((k) => (msg.rawSubject ?? '').toLowerCase().includes(k)));
  }
  if (has(rule.bodyContains)) conds.push((msg.rawBody ?? '').toLowerCase().includes(rule.bodyContains.trim().toLowerCase()));
  return conds.length > 0 && conds.every(Boolean);
}

/**
 * 按顺序应用规则：首条命中即改写 channel，并在 attachments 追加命中留痕
 * （inquiry_raw 是仅追加表，不改表结构即可追溯是哪条规则改的）。
 */
export function applyChannelRules(rules: unknown, msg: RawMessage): ChannelRuleResult {
  if (!Array.isArray(rules) || rules.length === 0) return { msg, rule: null };
  for (const raw of rules) {
    if (!raw || typeof raw !== 'object') continue;
    const rule = raw as ChannelRule;
    if (rule.enabled === false) continue;
    if (!has(rule.channel) || !isChannel(rule.channel)) continue;
    if (!matchChannelRule(rule, msg)) continue;
    const channel = rule.channel as Channel;
    return {
      msg: {
        ...msg,
        channel,
        attachments: [
          ...(Array.isArray(msg.attachments) ? msg.attachments : []),
          { kind: 'channel_rule', rule: rule.name ?? null, channel },
        ],
      },
      rule,
    };
  }
  return { msg, rule: null };
}

// —— 从「邮箱代收」型数据源派生识别规则 ——
// 口径：LinkedIn 这类渠道在数据源列表里与其他渠道一样单列一行，但它不自己连邮箱（同一邮箱被两个源各拉一次会因
// 幂等键含 channel 而重复入库），只登记「通知邮箱 + 识别条件」；实际 IMAP 拉取仍由企业邮箱源执行，
// 入库前按本函数派生的规则改写渠道。故规则的可编辑入口在各渠道数据源行的「修改配置」里，
// 企业邮箱弹窗只做统一只读展示。

/** 参与派生的数据源行（只需这三列，其余字段忽略）。 */
export interface ChannelSourceLike {
  /** 渠道类型（collection_source.channel_type）。 */
  channel: string;
  /** 数据源是否启用；显式 false 则不派生。 */
  enabled?: boolean;
  /** collection_source.config。 */
  config?: unknown;
}

/** 该源是否为「邮箱代收」登记型（LinkedinConfigModal 的 email_forward 模式）。 */
export function isMailboxForwardSource(config: unknown): boolean {
  return !!config && typeof config === 'object' && (config as { mode?: unknown }).mode === 'email_forward';
}

const asStr = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * 汇总各渠道数据源 config 派生识别规则：
 * - 只处理 `config.mode === 'email_forward'` 且渠道合法（非 email）的启用源；
 * - 条件取 `fromContains` / `subjectKeywords[]` / `bodyContains`，一个都没填则不派生（防把整箱邮件误判）；
 * - `config.mailboxes[]` 每个启用邮箱派生一条（限定收件邮箱精确匹配），未登记邮箱时派生一条不限定收件邮箱的规则；
 * - 规则名带渠道与邮箱，便于在 inquiry_raw 命中留痕里回溯是哪一源改的。
 */
export function buildSourceChannelRules(sources: ChannelSourceLike[] | null | undefined): ChannelRule[] {
  if (!Array.isArray(sources)) return [];
  const out: ChannelRule[] = [];
  for (const s of sources) {
    if (!s || typeof s !== 'object') continue;
    if (s.enabled === false) continue;
    if (!has(s.channel) || !isChannel(s.channel) || s.channel === 'email') continue;
    const cfg = (s.config ?? null) as Record<string, unknown> | null;
    if (!cfg || cfg.mode !== 'email_forward') continue;

    const fromContains = asStr(cfg.fromContains);
    const bodyContains = asStr(cfg.bodyContains);
    const subjectKeywords = Array.isArray(cfg.subjectKeywords)
      ? cfg.subjectKeywords.map(asStr).filter((k) => k !== '')
      : [];
    if (!fromContains && !bodyContains && subjectKeywords.length === 0) continue; // 无条件不派生

    const mailboxes = Array.isArray(cfg.mailboxes)
      ? (cfg.mailboxes as Record<string, unknown>[]).filter((mb) => mb && mb.enabled !== false && asStr(mb.account) !== '')
      : [];
    const accounts = mailboxes.length > 0 ? mailboxes.map((mb) => asStr(mb.account)) : [null];
    for (const account of accounts) {
      out.push({
        name: account ? `${s.channel}:${account}` : s.channel,
        account: account ?? undefined,
        fromContains: fromContains || undefined,
        subjectKeywords: subjectKeywords.length > 0 ? subjectKeywords : undefined,
        bodyContains: bodyContains || undefined,
        channel: s.channel,
        enabled: true,
      });
    }
  }
  return out;
}

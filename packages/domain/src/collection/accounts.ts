// 通道发件账号清单（纯逻辑，无副作用）：从采集数据源 config 中提取「该渠道可以用哪些身份发出去」。
// 事实前提：一个渠道数据源行内往往放多个账号（企业邮箱 config.mailboxes[]、WhatsApp config.numbers[]、
//   Facebook config.pages[]、Instagram config.accounts[]），平台直连类则是顶层单账号（阿里 config.sellerAccount）。
//   故跟单发件时必须选定用哪个账号发出，否则事后无法追溯这封邮件/这条消息是以哪个身份触达客户的。
// 纪律：
//  1) 只读白名单键。password / accessToken / pageAccessToken 等敏感项一律不取、不外传，
//     本模块的返回体可直接进前端下拉，不需要调用方再脱敏。
//  2) fail-closed：config 里显式 enabled=false 的账号不给出；数组缺失/脏项跳过，不猜默认账号。
//  3) 展示文案全中文（detail 带中文前缀），不把字段码或英文枚举直出到页面。
import { isChannel, type Channel } from './index.js';

/** 一个可选的发件账号（已脱敏，可直接展示）。 */
export interface ChannelAccount {
  /** 落库与回传的账号标识：邮箱地址，或渠道侧稳定 ID（Page ID / Phone number ID / IG 账号 ID）。 */
  value: string;
  /** 展示主名（数据源里维护的备注名，如「销售」「新加坡主号」）；未填回落 value。 */
  label: string;
  /** 补充说明（中文前缀 + 技术事实值），供下拉括号内展示；无可补充信息时为空串。 */
  detail: string;
}

/** 账号放在 config 的哪个数组键下（多账号渠道）。 */
export const CHANNEL_ACCOUNT_LIST_KEYS: Partial<Record<Channel, string>> = {
  email: 'mailboxes',
  linkedin: 'mailboxes',
  whatsapp: 'numbers',
  facebook: 'pages',
  instagram: 'accounts',
};

/** 账号放在 config 的哪个顶层单值键下（平台直连类，一般只有一个身份）。 */
export const CHANNEL_ACCOUNT_SINGLE_KEYS: Partial<Record<Channel, string>> = {
  alibaba: 'sellerAccount',
};

/** 数组渠道里取哪个键作标识与展示名：valueKey 稳定标识，nameKey 展示名，detailKey 补充信息。 */
const LIST_ITEM_KEYS: Record<string, { valueKey: string; nameKey: string; detailPrefix: string; detailKey: string }> = {
  mailboxes: { valueKey: 'account', nameKey: 'label', detailPrefix: '发件服务器', detailKey: 'smtpHost' },
  numbers: { valueKey: 'id', nameKey: 'name', detailPrefix: '号码', detailKey: 'phoneNumber' },
  pages: { valueKey: 'id', nameKey: 'name', detailPrefix: '主页 ID', detailKey: 'id' },
  accounts: { valueKey: 'id', nameKey: 'name', detailPrefix: '账号 ID', detailKey: 'id' },
};

const has = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** 该渠道是否存在「发件账号」概念（有则前端给出二级下拉，无则不显示）。 */
export function channelHasAccounts(channel: string): boolean {
  if (!isChannel(channel)) return false;
  return CHANNEL_ACCOUNT_LIST_KEYS[channel] != null || CHANNEL_ACCOUNT_SINGLE_KEYS[channel] != null;
}

/** 从单个数据源 config 提取该渠道的可用发件账号（脏配置返回空数组，不抛错）。 */
export function extractChannelAccounts(channel: string, config: unknown): ChannelAccount[] {
  if (!isChannel(channel)) return [];
  if (!config || typeof config !== 'object') return [];
  const cfg = config as Record<string, unknown>;
  const out: ChannelAccount[] = [];

  const listKey = CHANNEL_ACCOUNT_LIST_KEYS[channel];
  if (listKey) {
    const keys = LIST_ITEM_KEYS[listKey];
    const items = cfg[listKey];
    if (keys && Array.isArray(items)) {
      for (const raw of items) {
        if (!raw || typeof raw !== 'object') continue;
        const item = raw as Record<string, unknown>;
        if (item.enabled === false) continue;
        const value = item[keys.valueKey];
        if (!has(value)) continue;
        const name = item[keys.nameKey];
        const detail = item[keys.detailKey];
        out.push({
          value: value.trim(),
          label: has(name) ? (name as string).trim() : value.trim(),
          // 标识与名称同源时不重复展示（如主页只填了 ID 没填名称）
          detail: has(detail) && detail.trim() !== value.trim() ? `${keys.detailPrefix} ${detail.trim()}` : '',
        });
      }
    }
  }

  const singleKey = CHANNEL_ACCOUNT_SINGLE_KEYS[channel];
  if (singleKey) {
    const value = cfg[singleKey];
    if (has(value)) {
      const account = value.trim();
      const site = has(cfg.site) ? (cfg.site as string).trim() : '';
      out.push({ value: account, label: account, detail: site ? `站点 ${site}` : '' });
    }
  }

  return dedupeAccounts(out);
}

/** 按标识去重（忽略大小写），保留首次出现的展示信息；顺序即下拉顺序。 */
export function dedupeAccounts(accounts: ChannelAccount[]): ChannelAccount[] {
  const seen = new Set<string>();
  const out: ChannelAccount[] = [];
  for (const a of accounts) {
    const key = a.value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out;
}

/**
 * 汇总多个数据源行，得到「渠道 → 可选发件账号」映射。
 * 同渠道配了多行数据源时合并去重；没有账号概念的渠道不进映射（前端据此判断要不要出下拉）。
 */
export function buildChannelAccountMap(rows: Array<{ channel: string; config: unknown }>): Partial<Record<Channel, ChannelAccount[]>> {
  const merged: Partial<Record<Channel, ChannelAccount[]>> = {};
  for (const row of rows ?? []) {
    if (!isChannel(row.channel) || !channelHasAccounts(row.channel)) continue;
    const found = extractChannelAccounts(row.channel, row.config);
    if (found.length === 0) continue;
    merged[row.channel] = dedupeAccounts([...(merged[row.channel] ?? []), ...found]);
  }
  return merged;
}

/** 下拉展示文案：备注名 + 标识（+ 补充信息），全中文前缀。 */
export function accountDisplayText(account: ChannelAccount): string {
  const head = account.label === account.value ? account.value : `${account.label}（${account.value}）`;
  return account.detail ? `${head} · ${account.detail}` : head;
}

export interface SenderAccountResolution {
  /** 校验是否通过（不通过时服务层据此拒绝落库，不静默丢弃人工选择）。 */
  ok: boolean;
  /** 最终应记录的账号；渠道无账号概念时为 null。 */
  value: string | null;
  /** 不通过 / 回落原因（中文，可直接回前端提示）。 */
  reason?: string;
}

/**
 * 定稿本次发件账号：渠道无账号概念 → null（不记录）；人工未选 → 取清单首个；
 * 选了但不在清单 → 不通过（配置被改过或前端传了脏值，宁可拦下也不留错痕）。
 */
export function resolveSenderAccount(
  channel: string,
  accounts: ChannelAccount[] | undefined,
  requested: string | null | undefined,
): SenderAccountResolution {
  if (!channelHasAccounts(channel)) return { ok: true, value: null };
  const list = accounts ?? [];
  const first = list[0];
  if (first == null) {
    return { ok: false, value: null, reason: `「${channel}」渠道尚未配置可用发件账号（请到数据源配置里启用至少一个账号）` };
  }
  const want = (requested ?? '').trim();
  if (want === '') return { ok: true, value: first.value, reason: `未指定发件账号，默认取第一个：${first.label}` };
  const hit = list.find((a) => a.value.toLowerCase() === want.toLowerCase());
  if (!hit) return { ok: false, value: null, reason: `发件账号「${want}」不在该渠道已启用的账号清单中，请重新选择` };
  return { ok: true, value: hit.value };
}

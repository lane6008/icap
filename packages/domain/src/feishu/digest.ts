// 飞书出站/验证码纯逻辑（WP-16 / M10-01/02/03、M9-05）。
// 仅确定性纯函数：摘要裁剪（通知只带摘要+回链，非全文）、投递模式决策（绑定→私聊、未绑定→一次性展示兜底）、
// 验证码格式与常量。PII 脱敏复用 security/dlp（已 100% 单测）；密码哈希/校验在 api 侧。禁裸时间常量：TTL 以"分钟"表达。

export const VERIFY_CODE_LENGTH = 6;
export const VERIFY_CODE_TTL_MINUTES = 5;
export const VERIFY_CODE_MAX_ATTEMPTS = 5;
export const DIGEST_MAX_LEN = 200;

/** 通知摘要：折叠空白为单空格、裁剪到上限并加省略号（保证"仅摘要+回链"，非全文）。 */
export function buildDigest(text: string, maxLen = DIGEST_MAX_LEN): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  if (flat.length <= maxLen) return flat;
  return flat.slice(0, Math.max(0, maxLen - 1)).trimEnd() + '…';
}

/** 摘要是否在上限内（出站内容合规断言用）。 */
export function withinDigestLimit(digest: string, maxLen = DIGEST_MAX_LEN): boolean {
  return (digest ?? '').length <= maxLen;
}

/** 投递模式：已绑定 open_id → 机器人私聊；未绑定 → 一次性展示 + 线下转交兜底（M10-03）。 */
export function resolveDeliveryMode(bound: boolean): 'p2p' | 'one_time_display' {
  return bound ? 'p2p' : 'one_time_display';
}

/** 归一化验证码输入：仅保留数字，截断到期望长度。 */
export function normalizeVerifyCode(input: string, length = VERIFY_CODE_LENGTH): string {
  return (input ?? '').replace(/\D/g, '').slice(0, length);
}

/** 验证码格式校验：纯数字且长度匹配。 */
export function isVerifyCodeFormat(code: string, length = VERIFY_CODE_LENGTH): boolean {
  return /^\d+$/.test(code ?? '') && code.length === length;
}

/** 是否可消费挑战：未消费、未超限（过期时刻判定在 api 侧用 DB 时间）。 */
export function canConsumeChallenge(consumed: boolean, attempts: number, maxAttempts = VERIFY_CODE_MAX_ATTEMPTS): boolean {
  return !consumed && attempts < maxAttempts;
}

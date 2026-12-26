// 会话空闲超时（无操作退回登录页）纯规则：M9-09「登录防护与会话」页可配，存 icap_setting(key='session.idle_timeout_minutes')。
// 仅约束「无操作空闲时长」，登录满 12 小时的绝对有效期（ABSOLUTE_MS）不变。

/** 会话空闲超时（分钟）缺省值 / 允许范围。 */
export const SESSION_IDLE_DEFAULT_MINUTES = 15;
export const SESSION_IDLE_MIN_MINUTES = 10;
// eslint-disable-next-line icap/no-raw-time-constants -- 会话空闲超时上限 60 分钟边界常量，非 SLA 业务计时
export const SESSION_IDLE_MAX_MINUTES = 60;

/** 会话空闲超时（分钟）是否合法：必须为 10~60 的整数分钟。 */
export function isValidSessionIdleMinutes(v: unknown): boolean {
  const n = Number(v);
  return Number.isInteger(n) && n >= SESSION_IDLE_MIN_MINUTES && n <= SESSION_IDLE_MAX_MINUTES;
}

/** 归一化会话空闲超时（分钟）：缺省 / 非法 / 越界一律回落 15 分钟（读配置时用，不抛错）。 */
export function normalizeSessionIdleMinutes(v: unknown): number {
  return isValidSessionIdleMinutes(v) ? Number(v) : SESSION_IDLE_DEFAULT_MINUTES;
}

/** 分钟 → 毫秒。 */
export function sessionIdleMs(minutes: number): number {
  // eslint-disable-next-line icap/no-raw-time-constants -- 分钟→毫秒单位换算，非 SLA 业务计时
  return minutes * 60 * 1000;
}

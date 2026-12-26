// 在线状态纯逻辑（WP-09 / M5-01/02 会话心跳）。安全型时限按自然时间（不套工作日历，见 PRD 4.3 口径分界）。
// 在线判据：存在未撤销会话且 last_active_at 距今 ≤ TTL。缺省 TTL 5 分钟（300 自然秒）；
// 实际取值可由 M9「登录防护与会话」页的「在线判定窗口」设置覆盖（icap_setting key='presence.heartbeat_ttl_seconds'，
// 存储仍为秒 { ttlSeconds }，对外表单按分钟配置），允许范围 1~60 分钟（60~3600 秒）。
// 说明：以下常量均为技术在线判定窗口（非 SLA 业务计时），不走 libs/sla。
export const HEARTBEAT_TTL_MS = 300_000; // 5 分钟（缺省）

/** 在线判定窗口（秒）缺省值 / 允许范围（底层存储单位）。 */
export const HEARTBEAT_TTL_DEFAULT_SECONDS = 300;
// eslint-disable-next-line icap/no-raw-time-constants -- 在线窗口下限 1 分钟换算为秒，非 SLA 业务计时
export const HEARTBEAT_TTL_MIN_SECONDS = 60;
// eslint-disable-next-line icap/no-raw-time-constants -- 在线窗口上限 60 分钟换算为秒，非 SLA 业务计时
export const HEARTBEAT_TTL_MAX_SECONDS = 3600;

/** 在线判定窗口（分钟）缺省值 / 允许范围（M9-09 表单口径）。 */
export const HEARTBEAT_TTL_DEFAULT_MINUTES = 5;
export const HEARTBEAT_TTL_MIN_MINUTES = 1;
// eslint-disable-next-line icap/no-raw-time-constants -- 在线窗口上限 60 分钟边界常量，非 SLA 业务计时
export const HEARTBEAT_TTL_MAX_MINUTES = 60;

/** 在线判定窗口（秒）是否合法：必须为允许范围内的整数。 */
export function isValidHeartbeatTtlSeconds(v: unknown): boolean {
  const n = Number(v);
  return Number.isInteger(n) && n >= HEARTBEAT_TTL_MIN_SECONDS && n <= HEARTBEAT_TTL_MAX_SECONDS;
}

/** 归一化在线判定窗口（秒）：缺省 / 非法 / 越界一律回落缺省值（读配置时用，不抛错）。 */
export function normalizeHeartbeatTtlSeconds(v: unknown): number {
  return isValidHeartbeatTtlSeconds(v) ? Number(v) : HEARTBEAT_TTL_DEFAULT_SECONDS;
}

/** 在线判定窗口（分钟）是否合法：必须为 1~60 的整数分钟。 */
export function isValidHeartbeatTtlMinutes(v: unknown): boolean {
  const n = Number(v);
  return Number.isInteger(n) && n >= HEARTBEAT_TTL_MIN_MINUTES && n <= HEARTBEAT_TTL_MAX_MINUTES;
}

/** 分钟 → 秒。 */
export function heartbeatTtlSecondsFromMinutes(minutes: number): number {
  // eslint-disable-next-line icap/no-raw-time-constants -- 分钟→秒单位换算，非 SLA 业务计时
  return minutes * 60;
}

/** 库内秒值转表单回显分钟数：四舍五入到整分钟并夹在允许区间，非法值回落默认分钟。 */
export function heartbeatTtlMinutesFromSeconds(seconds: unknown): number {
  if (!isValidHeartbeatTtlSeconds(seconds)) return HEARTBEAT_TTL_DEFAULT_MINUTES;
  // eslint-disable-next-line icap/no-raw-time-constants -- 秒→分钟单位换算，非 SLA 业务计时
  const m = Math.round(Number(seconds) / 60);
  return Math.min(HEARTBEAT_TTL_MAX_MINUTES, Math.max(HEARTBEAT_TTL_MIN_MINUTES, m));
}

/** 秒 → 毫秒。 */
export function heartbeatTtlMs(seconds: number): number {
  // eslint-disable-next-line icap/no-raw-time-constants -- 秒→毫秒单位换算，非 SLA 业务计时
  return seconds * 1000;
}

export interface PresenceInput {
  lastActiveAt: Date | string | null;
  revokedAt?: Date | string | null;
  now?: Date;
}

/** 依据最近心跳与撤销状态判定在线/离线。 */
export function isOnline(input: PresenceInput, ttlMs: number = HEARTBEAT_TTL_MS): boolean {
  if (input.revokedAt) return false;
  if (!input.lastActiveAt) return false;
  const last = input.lastActiveAt instanceof Date ? input.lastActiveAt.getTime() : new Date(input.lastActiveAt).getTime();
  const now = (input.now ?? new Date()).getTime();
  return now - last <= ttlMs;
}

/** 汇总每人在线状态（取每个用户最近一条有效会话心跳）。 */
export function presenceMap(
  sessions: { userId: number; lastActiveAt: Date | string | null; revokedAt?: Date | string | null }[],
  now = new Date(),
  ttlMs: number = HEARTBEAT_TTL_MS,
): Map<number, boolean> {
  const latest = new Map<number, number>();
  for (const s of sessions) {
    if (s.revokedAt) continue;
    const t = s.lastActiveAt instanceof Date ? s.lastActiveAt.getTime() : s.lastActiveAt ? new Date(s.lastActiveAt).getTime() : 0;
    const prev = latest.get(s.userId) ?? 0;
    if (t > prev) latest.set(s.userId, t);
  }
  const out = new Map<number, boolean>();
  for (const [userId, t] of latest) out.set(userId, now.getTime() - t <= ttlMs);
  return out;
}

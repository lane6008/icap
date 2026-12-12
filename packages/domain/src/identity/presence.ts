// 在线状态纯逻辑（WP-09 / M5-01/02 会话心跳）。安全型时限按自然时间（不套工作日历，见 PRD 4.3 口径分界）。
// 在线判据：存在未撤销会话且 last_active_at 距今 ≤ TTL。TTL 取 90 自然秒（心跳间隔 ≤1 分钟 + 抖动裕度）。
// 说明：90000 为技术心跳窗口常量（非 SLA 业务计时），刻意不落入裸业务时间常量 lint 违禁集，且不走 libs/sla。
export const HEARTBEAT_TTL_MS = 90_000; // 90 自然秒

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
export function presenceMap(sessions: { userId: number; lastActiveAt: Date | string | null; revokedAt?: Date | string | null }[], now = new Date()): Map<number, boolean> {
  const latest = new Map<number, number>();
  for (const s of sessions) {
    if (s.revokedAt) continue;
    const t = s.lastActiveAt instanceof Date ? s.lastActiveAt.getTime() : s.lastActiveAt ? new Date(s.lastActiveAt).getTime() : 0;
    const prev = latest.get(s.userId) ?? 0;
    if (t > prev) latest.set(s.userId, t);
  }
  const out = new Map<number, boolean>();
  for (const [userId, t] of latest) out.set(userId, now.getTime() - t <= HEARTBEAT_TTL_MS);
  return out;
}

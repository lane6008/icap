// 定时拉取到期判定（纯逻辑，无副作用）：调度器按各数据源 config.pullIntervalMin 决定是否该拉一次。
// 纪律：
//  - 未配置间隔（null/undefined/≤0/非数字）一律不自动拉取，避免无间隔配置时被每轮 tick 反复触发。
//  - 上次「尝试」时间也参与判定：拉取失败时 DB 的 last_pull_at 不更新，若只看它会变成每轮热重试。
//  - 两个时间都为空（从未拉过）视为到期，首轮即拉一次。

export interface PullDueInput {
  /** 上次成功拉取时间（collection_source.last_pull_at）。 */
  lastPullAt?: Date | string | null;
  /** 上次尝试时间（调度器内存守卫；失败也要算，防热重试）。 */
  lastAttemptAt?: Date | string | null;
  /** 自动采集间隔（分钟）；无效值表示不启用定时拉取。 */
  intervalMin?: number | null;
  /** 判定时刻（默认当前时间）。 */
  now?: Date;
}

// eslint-disable-next-line icap/no-raw-time-constants -- 60*1000 仅为「分钟→毫秒」单位换算（采集间隔配置以分钟为单位），非工作日历 SLA 计时
const MS_PER_MINUTE = 60 * 1000;

function toTime(v: Date | string | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  const t = v instanceof Date ? v.getTime() : new Date(v).getTime();
  return Number.isFinite(t) ? t : null; // 非法时间串按「没有」处理
}

/** 是否已到该数据源的自动采集间隔。 */
export function isPullDue(input: PullDueInput): boolean {
  const interval = input.intervalMin;
  if (typeof interval !== 'number' || !Number.isFinite(interval) || interval <= 0) return false;
  const now = (input.now ?? new Date()).getTime();
  const lastPull = toTime(input.lastPullAt);
  const lastAttempt = toTime(input.lastAttemptAt);
  const ref = lastPull === null ? lastAttempt : lastAttempt === null ? lastPull : Math.max(lastPull, lastAttempt);
  if (ref === null) return true; // 从未拉过 → 首轮即拉
  return now - ref >= interval * MS_PER_MINUTE;
}

// 工作日历 SLA 内核（M6-06 超时规则页维护）—— 全系统 SLA 唯一计时基准。
// 业务域禁止裸毫秒/小时常量（见 eslint 本地规则 no-raw-time-constants，sla 为权威实现故豁免）。
// 覆盖：周末 / 法定节假日(holiday) / 调休上班(makeup) / DST；未单独维护的日期按每周工作日规则计时（source=week_rule），
// 未配置规则时才回落"周一至周五 09:00–18:00"（source=fallback）。
// 所有墙钟时刻按各日 tz 解析为瞬时（UTC ms），跨天以 tz 日历推进，保证与人工核算一致。
// 每周工作日规则（week-rule.ts）：未单独维护的日期按配置的工作日 / 休息日与工作时段计时，
// 未配置时回落"周一至周五 09:00–18:00"。
import type { WeekRule, WeekdayIndex } from './week-rule.js';

export * from './week-rule.js';

export type DayType = 'work' | 'rest' | 'holiday' | 'makeup';

export interface CalendarDay {
  date: string; // YYYY-MM-DD
  dayType: DayType;
  tz: string; // IANA，如 Asia/Shanghai
  teamScope: string; // 团队范围（all / 具体团队键）
  workStart?: string; // HH:mm，缺省取工作时段默认
  workEnd?: string; // HH:mm
  note?: string; // 维护备注（如「国庆」），仅列表展示与行内修改回显用，不参与计时
}

export interface WorkWindow {
  startMin: number; // 距本地 00:00 的分钟
  endMin: number;
}

export type DaySource = 'calendar' | 'week_rule' | 'fallback';

export interface ResolvedDay {
  dateKey: string;
  tz: string;
  windows: WorkWindow[]; // 空数组 = 非工作日
  source: DaySource;
}

export interface Calendar {
  days: CalendarDay[];
  defaultTz?: string; // 回落日使用的时区
  /** 每周工作日规则（可选）：未单独维护的日期按此判定工作日 / 休息日与工作时段。 */
  weekRule?: WeekRule;
}

export interface Interval {
  startMs: number;
  endMs: number;
}

const MIN_PER_HOUR = 60;
const FALLBACK_TZ = 'Asia/Shanghai';
const FALLBACK_START_MIN = 9 * MIN_PER_HOUR; // 09:00
const FALLBACK_END_MIN = 18 * MIN_PER_HOUR; // 18:00
const MS_PER_MIN = 60 * 1000;

// —— 时区工具（Intl，无第三方依赖）———————————————————————————————
const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dayFormatter(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    dtfCache.set(tz, f);
  }
  return f;
}

const DOW_MAP: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

interface ZonedParts {
  y: number;
  mo: number;
  d: number;
  hh: number;
  mm: number;
  ss: number;
  dow: number;
}

function zonedParts(instantMs: number, tz: string): ZonedParts {
  const map: Record<string, string> = {};
  for (const p of dayFormatter(tz).formatToParts(new Date(instantMs))) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  return {
    y: Number(map.year),
    mo: Number(map.month),
    d: Number(map.day),
    hh: Number(map.hour),
    mm: Number(map.minute),
    ss: Number(map.second),
    dow: DOW_MAP[map.weekday?.slice(0, 3) ?? 'Mon'] ?? 1,
  };
}

function tzOffsetMinutes(instantMs: number, tz: string): number {
  const z = zonedParts(instantMs, tz);
  const asUtc = Date.UTC(z.y, z.mo - 1, z.d, z.hh, z.mm, z.ss);
  return Math.round((asUtc - instantMs) / MS_PER_MIN);
}

/** 把 tz 墙钟 (y,mo,d,hh,mm) 转为瞬时，DST 处迭代校正一次。 */
function wallToInstant(tz: string, y: number, mo: number, d: number, hh: number, mm: number, ss = 0): number {
  const utcGuess = Date.UTC(y, mo - 1, d, hh, mm, ss);
  let inst = utcGuess - tzOffsetMinutes(utcGuess, tz) * MS_PER_MIN;
  const off2 = tzOffsetMinutes(inst, tz);
  if (off2 !== tzOffsetMinutes(utcGuess, tz)) inst = utcGuess - off2 * MS_PER_MIN;
  return inst;
}

function dateKeyOf(y: number, mo: number, d: number): string {
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function parseHHmm(s: string | undefined, fallback: number): number {
  if (!s) return fallback;
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return fallback;
  return Number(m[1]) * MIN_PER_HOUR + Number(m[2]);
}

function windowsFromDay(day: CalendarDay): WorkWindow[] {
  if (day.dayType === 'rest' || day.dayType === 'holiday') return [];
  const start = parseHHmm(day.workStart, FALLBACK_START_MIN);
  const end = parseHHmm(day.workEnd, FALLBACK_END_MIN);
  if (end <= start) return [];
  return [{ startMin: start, endMin: end }];
}

/** 全司范围的两种历史写法（all 为代码默认，company 为早期录入）。 */
const GLOBAL_SCOPES = new Set(['all', 'company']);

/**
 * 解析某瞬时所在日历日。
 * 优先级：逐日维护（具体团队 ＞ 全司）＞ 每周工作日规则 ＞ 内置回落（周一至周五 09:00–18:00）。
 */
export function resolveDay(cal: Calendar, instantMs: number, teamScope = 'all'): ResolvedDay {
  const tz = cal.defaultTz ?? FALLBACK_TZ;
  const z = zonedParts(instantMs, tz);
  const dateKey = dateKeyOf(z.y, z.mo, z.d);
  const sameDay = cal.days.filter((d) => d.date === dateKey);
  const found = sameDay.find((d) => d.teamScope === teamScope) ?? sameDay.find((d) => GLOBAL_SCOPES.has(d.teamScope));
  if (found) {
    return { dateKey, tz: found.tz, windows: windowsFromDay(found), source: 'calendar' };
  }
  const rule = cal.weekRule;
  if (rule) {
    const ruleTz = rule.tz || tz;
    const start = parseHHmm(rule.workStart, FALLBACK_START_MIN);
    const end = parseHHmm(rule.workEnd, FALLBACK_END_MIN);
    // 星期几按规则自己的时区判定（与默认时区不同日时也不误判）
    const dow = ruleTz === tz ? z.dow : zonedParts(instantMs, ruleTz).dow;
    const isWorkday = rule.workdays.includes(dow as WeekdayIndex);
    return {
      dateKey,
      tz: ruleTz,
      windows: isWorkday && end > start ? [{ startMin: start, endMin: end }] : [],
      source: 'week_rule',
    };
  }
  // 回落：周一至周五 09:00–18:00，否则非工作日
  const isWeekday = z.dow >= 1 && z.dow <= 5;
  return {
    dateKey,
    tz,
    windows: isWeekday ? [{ startMin: FALLBACK_START_MIN, endMin: FALLBACK_END_MIN }] : [],
    source: 'fallback',
  };
}

/** 该时刻是否处于工作时段。 */
export function isWorkTime(cal: Calendar, at: Date, teamScope = 'all'): boolean {
  const ms = at.getTime();
  const day = resolveDay(cal, ms, teamScope);
  const z = zonedParts(ms, day.tz);
  const minuteOfDay = z.hh * MIN_PER_HOUR + z.mm + z.ss / MIN_PER_HOUR;
  return day.windows.some((w) => minuteOfDay >= w.startMin && minuteOfDay < w.endMin);
}

function dayWindowInstants(day: ResolvedDay): { start: number; end: number }[] {
  const [y, mo, d] = day.dateKey.split('-').map(Number) as [number, number, number];
  return day.windows.map((w) => ({
    start: wallToInstant(day.tz, y, mo, d, Math.floor(w.startMin / MIN_PER_HOUR), w.startMin % MIN_PER_HOUR),
    end: wallToInstant(day.tz, y, mo, d, Math.floor(w.endMin / MIN_PER_HOUR), w.endMin % MIN_PER_HOUR),
  }));
}

function startOfNextDay(cal: Calendar, instantMs: number, teamScope: string): number {
  const day = resolveDay(cal, instantMs, teamScope);
  const [y, mo, d] = day.dateKey.split('-').map(Number) as [number, number, number];
  // 次日 00:00（本地墙钟）
  const next = new Date(Date.UTC(y, mo - 1, d));
  next.setUTCDate(next.getUTCDate() + 1);
  return wallToInstant(day.tz, next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0, 0);
}

/** 下一个（或当前）处于工作时段的瞬时。 */
export function nextWorkInstant(cal: Calendar, at: Date, teamScope = 'all'): Date {
  let cursor = at.getTime();
  const cap = 400; // 防御性上限（约一年多）
  for (let i = 0; i < cap; i++) {
    const day = resolveDay(cal, cursor, teamScope);
    for (const win of dayWindowInstants(day)) {
      if (cursor < win.start) return new Date(win.start); // 当天晚些时候开始
      if (cursor >= win.start && cursor < win.end) return new Date(cursor); // 正在工作
    }
    cursor = startOfNextDay(cal, cursor, teamScope);
  }
  return new Date(cursor);
}

/** 合并重叠/相邻区间（去零长、按起点排序）。 */
function mergeIntervals(list: Interval[]): Interval[] {
  const s = list.filter((i) => i.endMs > i.startMs).sort((a, b) => a.startMs - b.startMs);
  const out: Interval[] = [];
  for (const iv of s) {
    const last = out[out.length - 1];
    if (last && iv.startMs <= last.endMs) last.endMs = Math.max(last.endMs, iv.endMs);
    else out.push({ ...iv });
  }
  return out;
}

/** 从 [lo,hi] 扣除 paused，返回剩余可计段子区间。 */
function subtract(lo: number, hi: number, paused: Interval[]): Interval[] {
  let segs: Interval[] = [{ startMs: lo, endMs: hi }];
  for (const p of paused) {
    const next: Interval[] = [];
    for (const s of segs) {
      if (p.endMs <= s.startMs || p.startMs >= s.endMs) {
        next.push(s);
        continue;
      }
      if (p.startMs > s.startMs) next.push({ startMs: s.startMs, endMs: p.startMs });
      if (p.endMs < s.endMs) next.push({ startMs: p.endMs, endMs: s.endMs });
    }
    segs = next;
  }
  return segs;
}

/** 从 start 起推进 hours 个工作小时（可选跳过 paused 区间）→ 截止瞬时。 */
export function addWorkHours(
  cal: Calendar,
  start: Date,
  hours: number,
  paused: Interval[] = [],
  teamScope = 'all',
): Date {
  const skip = mergeIntervals(paused);
  let needMs = hours * MIN_PER_HOUR * MS_PER_MIN;
  let cursor = nextWorkInstant(cal, start, teamScope).getTime();
  const cap = 4000; // 防御上限
  for (let i = 0; i < cap && needMs > 0; i++) {
    const day = resolveDay(cal, cursor, teamScope);
    const wins = dayWindowInstants(day);
    for (const win of wins) {
      const segStart = Math.max(cursor, win.start);
      if (segStart >= win.end) continue;
      for (const seg of subtract(segStart, win.end, skip)) {
        const lenMs = seg.endMs - seg.startMs;
        if (lenMs <= 0) continue;
        if (needMs <= lenMs) return new Date(seg.startMs + needMs);
        needMs -= lenMs;
      }
      cursor = Math.max(cursor, win.end);
    }
    cursor = Math.max(startOfNextDay(cal, cursor, teamScope), cursor + 1);
  }
  return new Date(cursor);
}

/** from→to 之间累计的工作小时（负区间返回 0；可选扣除 paused）。 */
export function diffWorkHours(
  cal: Calendar,
  from: Date,
  to: Date,
  paused: Interval[] = [],
  teamScope = 'all',
): number {
  const endMs = to.getTime();
  let t = from.getTime();
  if (endMs <= t) return 0;
  const skip = mergeIntervals(paused);
  let workMs = 0;
  const cap = 4000;
  for (let i = 0; i < cap && t < endMs; i++) {
    const day = resolveDay(cal, t, teamScope);
    const wins = dayWindowInstants(day);
    for (const win of wins) {
      const segStart = Math.max(t, win.start);
      const segEnd = Math.min(endMs, win.end);
      if (segEnd <= segStart) continue;
      for (const seg of subtract(segStart, segEnd, skip)) workMs += seg.endMs - seg.startMs;
    }
    t = Math.max(startOfNextDay(cal, t, teamScope), t + 1);
  }
  return workMs / MS_PER_MIN / MIN_PER_HOUR;
}

/** 统计 [from,to] 覆盖的工作日数（有工作时段的日子计 1，跨周末/节假日/调休按日历；用于成交周期工作日口径）。 */
export function countWorkDays(cal: Calendar, from: Date, to: Date, teamScope = 'all'): number {
  if (to.getTime() < from.getTime()) return 0;
  let cursor = from.getTime();
  const endMs = to.getTime();
  let days = 0;
  const cap = 4000; // 防御上限（约十余年）
  for (let i = 0; i < cap && cursor <= endMs; i++) {
    const day = resolveDay(cal, cursor, teamScope);
    if (day.windows.length > 0) days += 1;
    cursor = startOfNextDay(cal, cursor, teamScope);
  }
  return days;
}

// —— pause/resume：SLA 时钟（红线冻结等挂起，恢复后顺延）———————————
export interface SlaClock {
  anchorMs: number;
  pausedAtMs: number | null;
  intervals: Interval[]; // 已闭合的挂起区间
}

export function createClock(anchor: Date): SlaClock {
  return { anchorMs: anchor.getTime(), pausedAtMs: null, intervals: [] };
}

export function pause(clock: SlaClock, at: Date): SlaClock {
  if (clock.pausedAtMs !== null) return clock; // 已挂起，幂等
  return { ...clock, pausedAtMs: at.getTime() };
}

export function resume(clock: SlaClock, at: Date): SlaClock {
  if (clock.pausedAtMs === null) return clock; // 未挂起，幂等
  const iv: Interval = { startMs: clock.pausedAtMs, endMs: at.getTime() };
  return { ...clock, pausedAtMs: null, intervals: iv.endMs > iv.startMs ? [...clock.intervals, iv] : clock.intervals };
}

/** 时钟的有效挂起区间（含进行中的挂起，截至 now）。 */
export function clockPausedIntervals(clock: SlaClock, now: Date): Interval[] {
  const open = clock.pausedAtMs !== null ? [{ startMs: clock.pausedAtMs, endMs: now.getTime() }] : [];
  return [...clock.intervals, ...open];
}

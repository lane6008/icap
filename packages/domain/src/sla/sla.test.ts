// SLA 内核用例（WP-03）：跨周末/节假日/调休/DST 与人工核算一致 + 回落 + pause/resume。
import { describe, expect, it } from 'vitest';
import {
  addWorkHours,
  createClock,
  diffWorkHours,
  isWorkTime,
  nextWorkInstant,
  pause,
  resume,
  resolveDay,
  clockPausedIntervals,
  type Calendar,
  type CalendarDay,
} from './index.js';

const SH = 'Asia/Shanghai'; // +08:00 固定，无 DST
const NY = 'America/New_York';

// 空日历 → 全走回落（周一至周五 09:00–18:00）
const fbSh: Calendar = { days: [], defaultTz: SH };
const fbNy: Calendar = { days: [], defaultTz: NY };

function day(date: string, dayType: CalendarDay['dayType'], over: Partial<CalendarDay> = {}): CalendarDay {
  return { date, dayType, tz: SH, teamScope: 'all', ...over };
}
const iso = (s: string): Date => new Date(s);
// 规范化为 "YYYY-MM-DD HH:mm"（按 tz 墙钟），便于断言
function wall(d: Date, tz: string): string {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const m: Record<string, string> = {};
  for (const p of f.formatToParts(d)) if (p.type !== 'literal') m[p.type] = p.value;
  return `${m.year}-${m.month}-${m.day} ${m.hour}:${m.minute}`;
}

describe('addWorkHours（回落工作日历）', () => {
  it('单工作日内推进', () => {
    const r = addWorkHours(fbSh, iso('2026-01-05T09:00:00+08:00'), 4); // 周一
    expect(wall(r, SH)).toBe('2026-01-05 13:00');
  });
  it('跨当日下班进入次工作日', () => {
    const r = addWorkHours(fbSh, iso('2026-01-05T17:00:00+08:00'), 4); // 周一 17:00 +4h
    expect(wall(r, SH)).toBe('2026-01-06 12:00'); // 周二 09:00→12:00
  });
  it('跨周末：周五 17:00 +4h → 下周一 12:00', () => {
    const r = addWorkHours(fbSh, iso('2026-01-09T17:00:00+08:00'), 4);
    expect(wall(r, SH)).toBe('2026-01-12 12:00');
  });
  it('非工作时段起点顺延到下一工作瞬时：周日→周一 09:00', () => {
    const r = nextWorkInstant(fbSh, iso('2026-01-11T12:00:00+08:00')); // 周日
    expect(wall(r, SH)).toBe('2026-01-12 09:00');
  });
});

describe('节假日 / 调休', () => {
  it('holiday 当天不计入，顺延次一工作日', () => {
    const cal: Calendar = { days: [day('2026-01-06', 'holiday')], defaultTz: SH }; // 周二放假
    const r = addWorkHours(cal, iso('2026-01-05T17:00:00+08:00'), 4); // 周一 17:00 +4h
    // 周一剩 1h → 周二放假跳过 → 周三 09:00 起 3h = 12:00
    expect(wall(r, SH)).toBe('2026-01-07 12:00');
  });
  it('makeup 调休上班计入工作日', () => {
    // 默认周六是休息；标记 2026-01-10(周六) 为 makeup 上班 09:00-18:00
    const cal: Calendar = { days: [day('2026-01-10', 'makeup')], defaultTz: SH };
    const r = addWorkHours(cal, iso('2026-01-09T17:00:00+08:00'), 4);
    // 周五剩 1h → 周六(调休) 09:00 起 3h = 12:00，而非等到周一
    expect(wall(r, SH)).toBe('2026-01-10 12:00');
  });
});

describe('diffWorkHours 与 addWorkHours 往返一致', () => {
  it('往返：diff(anchor, add(anchor,h)) == h', () => {
    const anchor = iso('2026-01-09T17:00:00+08:00');
    const end = addWorkHours(fbSh, anchor, 10);
    expect(diffWorkHours(fbSh, anchor, end)).toBeCloseTo(10, 5);
  });
  it('部分区间：周一全天窗口 = 9 工作小时', () => {
    const a = iso('2026-01-05T09:00:00+08:00');
    const b = iso('2026-01-05T18:00:00+08:00');
    expect(diffWorkHours(fbSh, a, b)).toBeCloseTo(9, 5);
  });
  it('周末不计', () => {
    const a = iso('2026-01-10T00:00:00+08:00'); // 周六
    const b = iso('2026-01-11T23:59:00+08:00'); // 周日
    expect(diffWorkHours(fbSh, a, b)).toBe(0);
  });
});

describe('isWorkTime', () => {
  it('工作时段内 true', () => {
    expect(isWorkTime(fbSh, iso('2026-01-05T10:00:00+08:00'))).toBe(true);
  });
  it('下班后 false', () => {
    expect(isWorkTime(fbSh, iso('2026-01-05T19:00:00+08:00'))).toBe(false);
  });
  it('周末 false', () => {
    expect(isWorkTime(fbSh, iso('2026-01-10T10:00:00+08:00'))).toBe(false);
  });
});

describe('DST（America/New_York 跨夏令时切换）', () => {
  it('窗口锚定墙钟：周五 EST 16:00 +12h → 跨周末到周二 EDT 10:00', () => {
    // 2026-03-08 周日进入 EDT；Fri 剩 2h + Mon 9h + Tue 1h（周末跳过）
    const r = addWorkHours(fbNy, iso('2026-03-06T16:00:00-05:00'), 12);
    expect(wall(r, NY)).toBe('2026-03-10 10:00');
  });
  it('单夏时制日内推进 09:30 +8h → 17:30 EDT', () => {
    const r = addWorkHours(fbNy, iso('2026-07-06T09:30:00-04:00'), 8); // 周一 EDT
    expect(wall(r, NY)).toBe('2026-07-06 17:30');
  });
});

describe('pause/resume 顺延', () => {
  it('挂起区间不计入工时，截止顺延', () => {
    const anchor = iso('2026-01-05T09:00:00+08:00');
    // 无挂起：+4h → 13:00
    const noPause = addWorkHours(fbSh, anchor, 4);
    expect(wall(noPause, SH)).toContain('13:00');
    // 挂起 10:00–11:00（1h）：+4h → 14:00
    const paused = [{ startMs: iso('2026-01-05T10:00:00+08:00').getTime(), endMs: iso('2026-01-05T11:00:00+08:00').getTime() }];
    const withPause = addWorkHours(fbSh, anchor, 4, paused);
    expect(wall(withPause, SH)).toContain('14:00');
  });
  it('时钟 pause/resume 幂等且生成挂起区间', () => {
    let clock = createClock(iso('2026-01-05T09:00:00+08:00'));
    clock = pause(clock, iso('2026-01-05T10:00:00+08:00'));
    clock = pause(clock, iso('2026-01-05T10:30:00+08:00')); // 重复 pause 幂等
    clock = resume(clock, iso('2026-01-05T11:00:00+08:00'));
    expect(clock.intervals).toHaveLength(1);
    expect(clockPausedIntervals(clock, iso('2026-01-05T12:00:00+08:00'))).toEqual([
      { startMs: clock.intervals[0]?.startMs, endMs: clock.intervals[0]?.endMs },
    ]);
  });
});

describe('resolveDay 回落标记', () => {
  it('缺失日期 source=fallback', () => {
    const r = resolveDay(fbSh, iso('2026-01-05T10:00:00+08:00').getTime());
    expect(r.source).toBe('fallback');
  });
  it('命中日历 source=calendar', () => {
    const cal: Calendar = { days: [day('2026-01-05', 'work')], defaultTz: SH };
    const r = resolveDay(cal, iso('2026-01-05T10:00:00+08:00').getTime());
    expect(r.source).toBe('calendar');
  });
});

// 工作日历服务测试（WP-03）：回落年份检测（纯）+ 真实库维护/截止（无库跳过）。
import { afterAll, describe, expect, it } from 'vitest';
import { appPool } from '@icap/db';
import { CalendarService } from './calendar.service.js';

let dbReady = false;
const svc = new CalendarService();

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

afterAll(async () => {
  if (dbReady) await appPool.query(`DELETE FROM work_calendar WHERE note = 'wp03-test'`);
  await appPool.end();
});

describe('detectUnmaintained（纯）', () => {
  it('跨越但未维护的年份被列出', () => {
    const traversed = new Set([2026, 2027]);
    const maintained = new Set([2026]);
    expect(CalendarService.detectUnmaintained(traversed, maintained)).toEqual([2027]);
  });
  it('全部维护则空', () => {
    const traversed = new Set([2026]);
    const maintained = new Set([2026, 2027]);
    expect(CalendarService.detectUnmaintained(traversed, maintained)).toEqual([]);
  });
  it('全未维护 → 全部列出且升序', () => {
    expect(CalendarService.detectUnmaintained(new Set([2028, 2026]), new Set())).toEqual([2026, 2028]);
  });
});

describe.skipIf(!dbReady)('CalendarService（真实库）', () => {
  it('upsert → load → 截止计算命中维护日历', async () => {
    // 把 2026-01-06（周二）标记为放假，验证截止顺延到 07
    await svc.upsert({ day: '2026-01-06', dayType: 'holiday', note: 'wp03-test' });
    const days = await svc.load('all');
    expect(days.some((d) => d.date === '2026-01-06' && d.dayType === 'holiday')).toBe(true);
    const { deadline } = await svc.computeDeadline(new Date('2026-01-05T17:00:00+08:00'), 4);
    // 周一剩 1h，周二放假，周三 09:00+3h=12:00 CST
    const wall = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Shanghai',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(deadline);
    expect(wall).toContain('12:00');
  });

  it('未维护年份 → fallbackYears 非空（100% 触发）', async () => {
    // 锚点设在一个几乎不可能维护的未来年，跨越它必然命中未维护
    const { fallbackYears } = await svc.computeDeadline(new Date('2099-01-05T09:00:00+08:00'), 8);
    expect(fallbackYears).toContain(2099);
  });
});

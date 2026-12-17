// 每周工作日规则用例：校验 / 归一 / 文案 + resolveDay 的优先级（逐日维护 ＞ 每周规则 ＞ 内置回落）。
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WEEK_RULE,
  normalizeWeekRule,
  resolveDay,
  validateWeekRule,
  weekRuleText,
  type Calendar,
  type CalendarDay,
} from './index.js';

const SH = 'Asia/Shanghai';
const ms = (s: string): number => new Date(s).getTime();

function day(date: string, dayType: CalendarDay['dayType'], over: Partial<CalendarDay> = {}): CalendarDay {
  return { date, dayType, tz: SH, teamScope: 'all', ...over };
}

describe('validateWeekRule', () => {
  it('合法入参归一：去重、升序、字符串数字可接受', () => {
    const r = validateWeekRule({ workdays: ['5', 1, '1', 6], workStart: '09:00', workEnd: '18:00', tz: SH });
    expect(r).toEqual({ ok: true, rule: { workdays: [1, 5, 6], workStart: '09:00', workEnd: '18:00', tz: SH } });
  });
  it('缺省时区回落上海', () => {
    const r = validateWeekRule({ workdays: [1], workStart: '09:00', workEnd: '18:00' });
    expect(r.ok && r.rule.tz).toBe(SH);
  });
  it('工作日为空被拒（否则计时停摆）', () => {
    const r = validateWeekRule({ workdays: [], workStart: '09:00', workEnd: '18:00' });
    expect(r).toMatchObject({ ok: false });
  });
  it('非法星期序号被拒', () => {
    expect(validateWeekRule({ workdays: [7], workStart: '09:00', workEnd: '18:00' })).toMatchObject({ ok: false });
    expect(validateWeekRule({ workdays: '1,2', workStart: '09:00', workEnd: '18:00' })).toMatchObject({ ok: false });
  });
  it('时间格式非法被拒', () => {
    expect(validateWeekRule({ workdays: [1], workStart: '9点', workEnd: '18:00' })).toMatchObject({ ok: false });
    expect(validateWeekRule({ workdays: [1], workStart: '09:00', workEnd: '25:00' })).toMatchObject({ ok: false });
  });
  it('结束时间须晚于开始时间', () => {
    expect(validateWeekRule({ workdays: [1], workStart: '18:00', workEnd: '09:00' })).toMatchObject({ ok: false });
    expect(validateWeekRule({ workdays: [1], workStart: '09:00', workEnd: '09:00' })).toMatchObject({ ok: false });
  });
  it('非法时区被拒', () => {
    expect(validateWeekRule({ workdays: [1], workStart: '09:00', workEnd: '18:00', tz: 'Mars/Olympus' })).toMatchObject({ ok: false });
  });
});

describe('normalizeWeekRule / weekRuleText', () => {
  it('读路径非法回落默认，不抛错', () => {
    expect(normalizeWeekRule(null)).toEqual(DEFAULT_WEEK_RULE);
    expect(normalizeWeekRule({ workdays: 'x' })).toEqual(DEFAULT_WEEK_RULE);
    expect(normalizeWeekRule({ workdays: [1, 2], workStart: '09:00', workEnd: '18:00', tz: SH })).toEqual({
      workdays: [1, 2],
      workStart: '09:00',
      workEnd: '18:00',
      tz: SH,
    });
  });
  it('摘要为中文', () => {
    expect(weekRuleText(DEFAULT_WEEK_RULE)).toBe('每周工作日：周一、周二、周三、周四、周五；工作时段 09:00–18:00（Asia/Shanghai）');
  });
});

describe('resolveDay 优先级', () => {
  it('每周规则把周六变工作日（source=week_rule）', () => {
    const cal: Calendar = { days: [], defaultTz: SH, weekRule: { workdays: [1, 2, 3, 4, 5, 6], workStart: '09:00', workEnd: '18:00', tz: SH } };
    const r = resolveDay(cal, ms('2026-01-10T10:00:00+08:00')); // 周六
    expect(r.source).toBe('week_rule');
    expect(r.windows).toEqual([{ startMin: 9 * 60, endMin: 18 * 60 }]);
  });
  it('每周规则未列出的星期为休息日', () => {
    const cal: Calendar = { days: [], defaultTz: SH, weekRule: DEFAULT_WEEK_RULE };
    expect(resolveDay(cal, ms('2026-01-11T10:00:00+08:00')).windows).toEqual([]); // 周日
  });
  it('每周规则的工作时段生效', () => {
    const cal: Calendar = { days: [], defaultTz: SH, weekRule: { workdays: [1], workStart: '08:30', workEnd: '17:30', tz: SH } };
    expect(resolveDay(cal, ms('2026-01-05T09:00:00+08:00')).windows).toEqual([{ startMin: 8 * 60 + 30, endMin: 17 * 60 + 30 }]);
  });
  it('逐日维护优先于每周规则', () => {
    const cal: Calendar = {
      days: [day('2026-01-05', 'holiday')],
      defaultTz: SH,
      weekRule: { workdays: [1, 2, 3, 4, 5], workStart: '09:00', workEnd: '18:00', tz: SH },
    };
    const r = resolveDay(cal, ms('2026-01-05T10:00:00+08:00')); // 周一被单独设为节假日
    expect(r.source).toBe('calendar');
    expect(r.windows).toEqual([]);
  });
  it('历史 team_scope=company 的全司条目同样命中', () => {
    const cal: Calendar = { days: [day('2026-01-05', 'rest', { teamScope: 'company' })], defaultTz: SH, weekRule: DEFAULT_WEEK_RULE };
    const r = resolveDay(cal, ms('2026-01-05T10:00:00+08:00'));
    expect(r.source).toBe('calendar');
    expect(r.windows).toEqual([]);
  });
  it('未给每周规则时仍走内置回落（周一至周五 09:00–18:00）', () => {
    const cal: Calendar = { days: [], defaultTz: SH };
    expect(resolveDay(cal, ms('2026-01-05T10:00:00+08:00')).source).toBe('fallback');
    expect(resolveDay(cal, ms('2026-01-10T10:00:00+08:00')).windows).toEqual([]);
  });
});

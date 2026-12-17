// WP-08 工作台预警/排序纯逻辑单测（门禁：红黄口径与 M6-06 一致、紧急度排序）。
import { describe, expect, it } from 'vitest';
import {
  classifyCountdown,
  firstResponseSlaWorkHours,
  sortByUrgency,
  sortByAlert,
  alertSeverity,
} from './warning.js';

describe('classifyCountdown（按剩余工作小时）', () => {
  it('剩余 ≤0 → breached；≤critical → red；≤warning → yellow；否则 ok', () => {
    expect(classifyCountdown(-2)).toBe('breached');
    expect(classifyCountdown(0)).toBe('breached');
    expect(classifyCountdown(0.5)).toBe('red'); // critical=1
    expect(classifyCountdown(1)).toBe('red');
    expect(classifyCountdown(3)).toBe('yellow'); // warning=4
    expect(classifyCountdown(4)).toBe('yellow');
    expect(classifyCountdown(10)).toBe('ok');
  });
  it('自定义阈值生效', () => {
    expect(classifyCountdown(6, { warningWorkHours: 8, criticalWorkHours: 2 })).toBe('yellow');
    expect(classifyCountdown(1.5, { warningWorkHours: 8, criticalWorkHours: 2 })).toBe('red');
  });
});

describe('firstResponseSlaWorkHours（M6-06 A 级 4h/其余 24h）', () => {
  it('A 级 4；其余 24', () => {
    expect(firstResponseSlaWorkHours('A')).toBe(4);
    expect(firstResponseSlaWorkHours('B')).toBe(24);
    expect(firstResponseSlaWorkHours('C')).toBe(24);
    expect(firstResponseSlaWorkHours(null)).toBe(24);
  });
});

describe('排序', () => {
  it('sortByUrgency 剩余升序（超时最前）', () => {
    const out = sortByUrgency([{ remainingWorkHours: 5 }, { remainingWorkHours: -1 }, { remainingWorkHours: 2 }]);
    expect(out.map((x) => x.remainingWorkHours)).toEqual([-1, 2, 5]);
  });
  it('sortByAlert 先严重度后剩余', () => {
    const items = [
      { alert: 'ok' as const, remainingWorkHours: 100 },
      { alert: 'breached' as const, remainingWorkHours: -3 },
      { alert: 'red' as const, remainingWorkHours: 1 },
      { alert: 'breached' as const, remainingWorkHours: -10 },
    ];
    expect(sortByAlert(items).map((x) => x.remainingWorkHours)).toEqual([-10, -3, 1, 100]);
  });
  it('alertSeverity 顺序', () => {
    expect(alertSeverity('breached')).toBeLessThan(alertSeverity('red'));
    expect(alertSeverity('red')).toBeLessThan(alertSeverity('yellow'));
    expect(alertSeverity('yellow')).toBeLessThan(alertSeverity('ok'));
  });
});

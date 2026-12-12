// 定时拉取到期判定单测（门禁）：无间隔不拉 / 从未拉过即拉 / 未到间隔不拉 / 到间隔拉 / 失败尝试也算 / 非法时间按无处理。
import { describe, expect, it } from 'vitest';
import { isPullDue } from './schedule.js';

const NOW = new Date('2026-12-12T10:00:00Z');
const minAgo = (m: number): Date => new Date(NOW.getTime() - m * 60_000);

describe('isPullDue', () => {
  it('未配置间隔一律不自动拉取', () => {
    expect(isPullDue({ intervalMin: null, now: NOW })).toBe(false);
    expect(isPullDue({ intervalMin: undefined, now: NOW })).toBe(false);
    expect(isPullDue({ intervalMin: 0, now: NOW })).toBe(false);
    expect(isPullDue({ intervalMin: -5, now: NOW })).toBe(false);
    expect(isPullDue({ intervalMin: Number.NaN, now: NOW })).toBe(false);
  });

  it('从未拉过 → 首轮即拉', () => {
    expect(isPullDue({ intervalMin: 15, lastPullAt: null, lastAttemptAt: null, now: NOW })).toBe(true);
  });

  it('未到间隔不拉、到间隔拉', () => {
    expect(isPullDue({ intervalMin: 15, lastPullAt: minAgo(10), now: NOW })).toBe(false);
    expect(isPullDue({ intervalMin: 15, lastPullAt: minAgo(15), now: NOW })).toBe(true);
    expect(isPullDue({ intervalMin: 15, lastPullAt: minAgo(60), now: NOW })).toBe(true);
  });

  it('失败尝试也参与判定（防每轮热重试）', () => {
    // 上次成功很久以前，但刚刚尝试失败过 → 仍需等满间隔
    expect(isPullDue({ intervalMin: 15, lastPullAt: minAgo(120), lastAttemptAt: minAgo(2), now: NOW })).toBe(false);
    // 尝试时间早于成功时间时以较新的为准
    expect(isPullDue({ intervalMin: 15, lastPullAt: minAgo(2), lastAttemptAt: minAgo(120), now: NOW })).toBe(false);
    // 两者都超过间隔 → 到期
    expect(isPullDue({ intervalMin: 15, lastPullAt: minAgo(120), lastAttemptAt: minAgo(30), now: NOW })).toBe(true);
  });

  it('非法时间串按「没有」处理，字符串时间正常解析', () => {
    expect(isPullDue({ intervalMin: 15, lastPullAt: 'not-a-date', now: NOW })).toBe(true);
    expect(isPullDue({ intervalMin: 15, lastPullAt: minAgo(10).toISOString(), now: NOW })).toBe(false);
  });
});

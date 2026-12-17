// M6-04/05 分派与公私海规则：校验回落 + 生命周期阈值注入。
import { describe, expect, it } from 'vitest';
import { DEFAULT_ASSIGN_RULE, normalizeAssignRule, validateAssignRule } from './assign-rule.js';
import { claimReleaseAt, computeProtectionEnd, evaluateRecycle, reminderAt } from './lifecycle.js';

describe('validateAssignRule（逐项回落 + 告警）', () => {
  it('缺省输入回落全部默认值', () => {
    const { rule, warnings } = validateAssignRule(undefined);
    expect(rule).toEqual(DEFAULT_ASSIGN_RULE);
    expect(warnings.length).toBeGreaterThan(0);
  });

  it('合法整表原样生效且无告警', () => {
    const src = { defaultClaimCap: 80, protectionNewDays: 5, protectionContactedDays: 45, protectionOpportunityDays: 90, claimFirstTouchHours: 72, recycleReminderHours: 12 };
    const { rule, warnings } = validateAssignRule(src);
    expect(warnings).toEqual([]);
    expect(rule).toEqual(src);
  });

  it('越界项回落默认', () => {
    const { rule, warnings } = validateAssignRule({ defaultClaimCap: 0, protectionNewDays: 999, claimFirstTouchHours: 5000 });
    expect(rule.defaultClaimCap).toBe(DEFAULT_ASSIGN_RULE.defaultClaimCap);
    expect(rule.protectionNewDays).toBe(DEFAULT_ASSIGN_RULE.protectionNewDays);
    expect(rule.claimFirstTouchHours).toBe(DEFAULT_ASSIGN_RULE.claimFirstTouchHours);
    expect(warnings.length).toBeGreaterThanOrEqual(3);
  });

  it('提醒提前量 ≥ 释放窗口 → 回落为严格短于窗口', () => {
    const { rule, warnings } = validateAssignRule({ claimFirstTouchHours: 24, recycleReminderHours: 48 });
    expect(rule.recycleReminderHours).toBe(23); // min(默认 24, 24-1)
    expect(rule.recycleReminderHours).toBeLessThan(rule.claimFirstTouchHours);
    expect(warnings.some((w) => w.includes('回收前提醒'))).toBe(true);
    const wider = validateAssignRule({ claimFirstTouchHours: 96, recycleReminderHours: 120 });
    expect(wider.rule.recycleReminderHours).toBe(DEFAULT_ASSIGN_RULE.recycleReminderHours); // min(24, 95)
    const tight = validateAssignRule({ claimFirstTouchHours: 1, recycleReminderHours: 1 });
    expect(tight.rule.recycleReminderHours).toBe(1); // 下限 1，不允许 0 / 负数
  });

  it('新分配保护期 > 已沟通保护期 → 新分配回落默认', () => {
    const { rule, warnings } = validateAssignRule({ protectionNewDays: 100, protectionContactedDays: 30 });
    expect(rule.protectionNewDays).toBe(DEFAULT_ASSIGN_RULE.protectionNewDays);
    expect(rule.protectionContactedDays).toBe(30);
    expect(warnings.some((w) => w.includes('新分配保护期'))).toBe(true);
  });

  it('normalize 静默容错（非法项回落不抛）', () => {
    expect(normalizeAssignRule({ defaultClaimCap: 'x' }).defaultClaimCap).toBe(DEFAULT_ASSIGN_RULE.defaultClaimCap);
  });
});

describe('生命周期阈值注入', () => {
  const start = new Date('2026-01-05T08:00:00Z');

  it('computeProtectionEnd：缺省=默认 7 天，传 rule 生效自定义', () => {
    expect(computeProtectionEnd(start, 'newAssign')).toEqual(new Date('2026-01-12T08:00:00Z'));
    const custom = computeProtectionEnd(start, 'contacted', { protectionContactedDays: 100, protectionNewDays: 7, protectionOpportunityDays: 60 });
    expect(custom).toEqual(new Date('2026-04-15T08:00:00Z'));
    expect(computeProtectionEnd(start, 'deal')).toBeNull();
  });

  it('claimReleaseAt / reminderAt 支持自定义小时', () => {
    expect(claimReleaseAt(start, 12)).toEqual(new Date('2026-01-05T20:00:00Z'));
    expect(reminderAt(start, 6)).toEqual(new Date('2026-01-05T02:00:00Z'));
  });

  it('evaluateRecycle：自定义首触窗口生效（24h 未首触回收 vs 默认不回收）', () => {
    const claimedAt = new Date('2026-01-05T08:00:00Z');
    const now = new Date('2026-01-06T10:00:00Z'); // +26h
    const base = { sea: 'private' as const, ownerPersonId: 1, protectionEnd: null, claimedAt, firstTouchAt: null, now };
    expect(evaluateRecycle(base).action).toBe('remind'); // 默认 48h：26h 进入 24h 提醒带
    expect(evaluateRecycle({ ...base, claimFirstTouchHours: 24, recycleReminderHours: 6 }).action).toBe('recycle');
    expect(evaluateRecycle({ ...base, claimFirstTouchHours: 72, recycleReminderHours: 6 }).action).toBe('none');
  });
});

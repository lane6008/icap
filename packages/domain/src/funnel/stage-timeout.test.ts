// 阶段超时规则纯逻辑（M6 超时规则）：换算、分类、校验、归一与文案。
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STAGE_TIMEOUT_RULES,
  TIMEOUT_STAGE_KEYS,
  classifyStageTimeout,
  durationToWorkHours,
  formatStageDuration,
  isFirstResponseDone,
  isTimeoutStageKey,
  normalizeStageTimeoutRules,
  stageRemainingWorkHours,
  stageTimeoutText,
  validateStageTimeoutRule,
} from './stage-timeout.js';

describe('时长换算与默认值', () => {
  it('工作日按 9 工作小时折算', () => {
    expect(durationToWorkHours({ value: 1, unit: 'work_days' })).toBe(9);
    expect(durationToWorkHours({ value: 14, unit: 'work_days' })).toBe(126);
    expect(durationToWorkHours({ value: 4, unit: 'work_hours' })).toBe(4);
  });
  it('S8 终态不设时限', () => {
    expect(DEFAULT_STAGE_TIMEOUT_RULES.S8).toEqual({ complete: null, warn: null });
    expect(formatStageDuration(null)).toBe('不设时限');
  });
  it('规则键覆盖 7 主阶段（S2–S8）+ S5 三档子阶段；S1 不设档', () => {
    expect(TIMEOUT_STAGE_KEYS).toEqual(['S2', 'S3', 'S4', 'S5-1', 'S5-2', 'S5-3', 'S6', 'S7', 'S8']);
    expect(isTimeoutStageKey('S5-2')).toBe(true);
    expect(isTimeoutStageKey('S5')).toBe(false);
    expect(isTimeoutStageKey('S1')).toBe(false);
    expect(isTimeoutStageKey('lost')).toBe(false);
  });
  it('S5 三档子阶段默认阈值分档递增', () => {
    expect(DEFAULT_STAGE_TIMEOUT_RULES['S5-1']).toEqual({ complete: { value: 1, unit: 'work_days' }, warn: { value: 2, unit: 'work_hours' } });
    expect(DEFAULT_STAGE_TIMEOUT_RULES['S5-2']).toEqual({ complete: { value: 7, unit: 'work_days' }, warn: { value: 3, unit: 'work_days' } });
    expect(DEFAULT_STAGE_TIMEOUT_RULES['S5-3']).toEqual({ complete: { value: 14, unit: 'work_days' }, warn: { value: 7, unit: 'work_days' } });
  });
});

describe('classifyStageTimeout（按剩余工作小时）', () => {
  const rule = { complete: { value: 14, unit: 'work_days' as const }, warn: { value: 7, unit: 'work_days' as const } };
  it('剩余 ≤0 已超时；≤预警时长 将超时；否则正常', () => {
    expect(classifyStageTimeout(stageRemainingWorkHours(130, rule), rule)).toBe('breached');
    expect(classifyStageTimeout(stageRemainingWorkHours(126, rule), rule)).toBe('breached');
    expect(classifyStageTimeout(stageRemainingWorkHours(100, rule), rule)).toBe('warning');
    expect(classifyStageTimeout(stageRemainingWorkHours(63, rule), rule)).toBe('warning');
    expect(classifyStageTimeout(stageRemainingWorkHours(10, rule), rule)).toBe('ok');
  });
  it('不设时限恒为正常', () => {
    const none = { complete: null, warn: null };
    expect(stageRemainingWorkHours(9999, none)).toBeNull();
    expect(classifyStageTimeout(null, none)).toBe('ok');
  });
});

describe('validateStageTimeoutRule', () => {
  it('预警时间必须短于完成时间', () => {
    const bad = validateStageTimeoutRule({ complete: { value: 1, unit: 'work_hours' }, warn: { value: 1, unit: 'work_hours' } });
    expect(bad.ok).toBe(false);
    const ok = validateStageTimeoutRule({ complete: { value: 1, unit: 'work_days' }, warn: { value: 2, unit: 'work_hours' } });
    expect(ok).toEqual({ ok: true, rule: { complete: { value: 1, unit: 'work_days' }, warn: { value: 2, unit: 'work_hours' } } });
  });
  it('未设完成时间时不能单独设预警时间；两者皆空=不设时限', () => {
    expect(validateStageTimeoutRule({ complete: null, warn: { value: 1, unit: 'work_hours' } }).ok).toBe(false);
    expect(validateStageTimeoutRule({ complete: null, warn: null })).toEqual({ ok: true, rule: { complete: null, warn: null } });
  });
  it('非数字 / 非正 / 越界 / 单位非法一律拒', () => {
    expect(validateStageTimeoutRule({ complete: { value: 'x', unit: 'work_hours' } }).ok).toBe(false);
    expect(validateStageTimeoutRule({ complete: { value: 0, unit: 'work_hours' } }).ok).toBe(false);
    expect(validateStageTimeoutRule({ complete: { value: 400, unit: 'work_days' } }).ok).toBe(false);
    expect(validateStageTimeoutRule({ complete: { value: 1, unit: 'hours' } }).ok).toBe(false);
  });
});

describe('normalizeStageTimeoutRules（读入口逐阶段回落默认）', () => {
  it('未落库 / 非法落库回落默认，合法落库以落库为准', () => {
    const out = normalizeStageTimeoutRules({ S3: { complete: { value: 2, unit: 'work_hours' }, warn: null }, S2: { complete: 'bad' } });
    expect(out.S3).toEqual({ complete: { value: 2, unit: 'work_hours' }, warn: null });
    expect(out.S2).toEqual(DEFAULT_STAGE_TIMEOUT_RULES.S2);
    expect(out['S5-2']).toEqual(DEFAULT_STAGE_TIMEOUT_RULES['S5-2']);
  });
  it('显式落库「不设时限」不被默认值覆盖', () => {
    const out = normalizeStageTimeoutRules({ 'S5-1': { complete: null, warn: null } });
    expect(out['S5-1']).toEqual({ complete: null, warn: null });
  });
  it('已删除的 S1 键与已废弃的 S5 主阶段键不参与归一', () => {
    const out = normalizeStageTimeoutRules({
      S1: { complete: { value: 4, unit: 'work_hours' }, warn: null },
      S5: { complete: { value: 99, unit: 'work_days' }, warn: null },
    });
    expect(Object.keys(out)).toEqual([...TIMEOUT_STAGE_KEYS]);
  });
});

describe('stageTimeoutText（阶段名 + 将超时 / 已超时多长时间）', () => {
  it('正常态返回 null', () => {
    expect(stageTimeoutText('S5-2', 'ok', 100)).toBeNull();
  });
  it('将超时：只写阶段名（带阶段代码），不写具体时长', () => {
    expect(stageTimeoutText('S5-2', 'warning', 12.34)).toBe('S5 商机跟进·二次跟进 将超时');
    expect(stageTimeoutText('S2', 'warning', 1)).toBe('S2 询盘审核 将超时');
  });
  it('已超时：时长单位跟随该阶段完成时间的设置单位', () => {
    expect(stageTimeoutText('S6', 'breached', -3, { complete: { value: 4, unit: 'work_hours' }, warn: null })).toBe('S6 报价 已超时 3 工作小时');
    expect(stageTimeoutText('S6', 'breached', -4, { complete: { value: 14, unit: 'work_days' }, warn: null })).toBe('S6 报价 已超时 0.4 工作日');
  });
});

describe('isFirstResponseDone（按漏斗推进判定首响是否已执行）', () => {
  it('S1–S4 与 S5-1 首响环节未执行；S5-2 起及 S6 以后已执行；非阶段视为未执行', () => {
    expect(isFirstResponseDone('S1')).toBe(false);
    expect(isFirstResponseDone('S4')).toBe(false);
    expect(isFirstResponseDone('S5', 'S5-1')).toBe(false);
    expect(isFirstResponseDone('S5')).toBe(false);
    expect(isFirstResponseDone('S5', 'S5-2')).toBe(true);
    expect(isFirstResponseDone('S5', 'S5-3')).toBe(true);
    expect(isFirstResponseDone('S6')).toBe(true);
    expect(isFirstResponseDone('S8')).toBe(true);
    expect(isFirstResponseDone('lost')).toBe(false);
  });
});

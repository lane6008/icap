// 阶段跃迁前置门：只拦前进边且缺凭证；回退 / 退单 / 丢单 / 未列出的边一律放行（无门）。
import { describe, expect, it } from 'vitest';
import { evaluateStageGate, isDiligenceCleared, requiredStageEvidence } from './stage-gate.js';

describe('requiredStageEvidence（前进边凭证表）', () => {
  it('S4→S5 要背调结论 + 首响发出', () => {
    expect(requiredStageEvidence('S4', 'S5')).toEqual(['diligence', 'firstResponse']);
  });

  it('S5→S6 要报价单，S6→S7 要寄样登记', () => {
    expect(requiredStageEvidence('S5', 'S6')).toEqual(['quotation']);
    expect(requiredStageEvidence('S6', 'S7')).toEqual(['sample']);
  });

  it('跳级 S6→S8 / S5→S8 只要求到得了的那一环（不要求寄样）', () => {
    expect(requiredStageEvidence('S6', 'S8')).toEqual(['quotation']);
    expect(requiredStageEvidence('S5', 'S8')).toEqual(['firstResponse', 'quotation']);
  });

  it('S3→S4 与 S1→S2 / S2→S3 无前置单据；回退与丢单不设门', () => {
    expect(requiredStageEvidence('S3', 'S4')).toEqual([]);
    expect(requiredStageEvidence('S1', 'S2')).toEqual([]);
    expect(requiredStageEvidence('S6', 'S5')).toEqual([]);
    expect(requiredStageEvidence('S7', 'S6')).toEqual([]);
    expect(requiredStageEvidence('S7', 'lost')).toEqual([]);
  });
});

describe('evaluateStageGate（拦截与中文原因）', () => {
  it('凭证齐备 → ok', () => {
    const r = evaluateStageGate('S4', 'S5', { diligenceCleared: true, firstResponseSent: true });
    expect(r).toEqual({ ok: true, missing: [], reason: null });
  });

  it('全缺 → 一次列全缺失项（不逐条打回）', () => {
    const r = evaluateStageGate('S4', 'S5', {});
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual(['diligence', 'firstResponse']);
    expect(r.reason).toContain('背调已确认可开发');
    expect(r.reason).toContain('首响已发出');
    expect(r.reason).toContain('S4→S5');
  });

  it('缺一项即拦（部分满足不放行）', () => {
    const r = evaluateStageGate('S6', 'S7', { quotationApproved: true });
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual(['sample']);
    expect(r.reason).toContain('寄样已登记');
  });

  it('无门的边即使零凭证也放行', () => {
    expect(evaluateStageGate('S7', 'S6', {}).ok).toBe(true);
    expect(evaluateStageGate('S8', 'lost', {}).ok).toBe(true);
  });
});

describe('isDiligenceCleared（与「S4已背调」同口径）', () => {
  it('approved / overridden 视为已出结论', () => {
    expect(isDiligenceCleared('approved')).toBe(true);
    expect(isDiligenceCleared('overridden')).toBe(true);
  });

  it('pending / 无报告 / 其他值视为未出结论', () => {
    expect(isDiligenceCleared('pending')).toBe(false);
    expect(isDiligenceCleared(null)).toBe(false);
    expect(isDiligenceCleared(undefined)).toBe(false);
  });

  it('红线未解除时 approved 不算通过，改判（overridden）算人工解除', () => {
    expect(isDiligenceCleared('approved', true)).toBe(false);
    expect(isDiligenceCleared('overridden', true)).toBe(true);
    expect(isDiligenceCleared('approved', false)).toBe(true);
  });
});

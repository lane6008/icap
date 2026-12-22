// 审批与委托规则（M6-10）纯逻辑单测：类型值域 / 添加校验 / 委托登记校验 / 状态与委托状态列推导。
import { describe, expect, it } from 'vitest';
import { approvalDelegText, delegationState, isApprovalKind, parseUntilDate, validateApprovalItem } from './approval.js';

const NOW = new Date('2026-12-21T08:00:00Z');
const base = { kind: 'delegation', targetItemId: 3, delegatorId: 7, delegateeId: 8, reason: '休假交接，代为审批' };

describe('事项类型值域', () => {
  it('三类型合法，其余拒绝', () => {
    expect(['approval', 'countersign', 'delegation'].every(isApprovalKind)).toBe(true);
    expect(isApprovalKind('review')).toBe(false);
    expect(isApprovalKind(null)).toBe(false);
  });
});

describe('validateApprovalItem 审批/会签行', () => {
  it('最小合法：仅类型+名称，规整并清空委托字段', () => {
    const r = validateApprovalItem({ kind: 'approval', name: ' 付款条件特批 ' }, NOW);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.name).toBe('付款条件特批');
      expect(r.value.triggerDesc).toBeNull();
      expect(r.value.delegateeId).toBeNull();
      expect(r.value.until).toBeNull();
      expect(r.value.enabled).toBe(true);
    }
  });
  it('名称为空拒绝', () => {
    expect(validateApprovalItem({ kind: 'approval', name: '   ' }, NOW)).toMatchObject({ ok: false, message: expect.stringContaining('事项名称') });
  });
  it('未知类型拒绝', () => {
    expect(validateApprovalItem({ kind: 'xxx', name: 'a' }, NOW)).toMatchObject({ ok: false, message: expect.stringContaining('未知事项类型') });
  });
  it('超长名称拒绝（>128 字）', () => {
    expect(validateApprovalItem({ kind: 'countersign', name: '长'.repeat(129) }, NOW)).toMatchObject({ ok: false });
  });
});

describe('validateApprovalItem 委托行', () => {
  it('四要素齐全即通过（字符串数字归一）', () => {
    const r = validateApprovalItem({ ...base, targetItemId: '3', until: '2026-12-31' }, NOW);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.kind).toBe('delegation');
      expect(r.value.name).toBe('');
      expect(r.value.targetItemId).toBe(3);
      expect(r.value.delegateeId).toBe(8);
      expect(r.value.until).toBeInstanceOf(Date);
    }
  });
  it('未锚定事项拒绝（事项不写死但必须挂到某个事项）', () => {
    expect(validateApprovalItem({ ...base, targetItemId: null }, NOW)).toMatchObject({ ok: false, message: expect.stringContaining('事项') });
  });
  it('自委托一律拒绝', () => {
    expect(validateApprovalItem({ ...base, delegateeId: 7 }, NOW)).toMatchObject({ ok: false, message: expect.stringContaining('不得为委托人本人') });
  });
  it('缺原因拒绝', () => {
    expect(validateApprovalItem({ ...base, reason: ' ' }, NOW)).toMatchObject({ ok: false, message: expect.stringContaining('原因') });
  });
  it('有效期早于今天拒绝；填今天合法', () => {
    expect(validateApprovalItem({ ...base, until: '2026-12-20' }, NOW)).toMatchObject({ ok: false, message: expect.stringContaining('早于今天') });
    expect(validateApprovalItem({ ...base, until: '2026-12-21' }, NOW).ok).toBe(true);
  });
  it('委托行手填名称被拒（名称由锚定事项生成）', () => {
    expect(validateApprovalItem({ ...base, name: '我自己起' }, NOW)).toMatchObject({ ok: false, message: expect.stringContaining('自动生成') });
  });
});

describe('parseUntilDate', () => {
  it('空值 → null（长期）', () => {
    expect(parseUntilDate('', NOW)).toEqual({ ok: true, value: null });
  });
  it('非法日期报中文', () => {
    expect(parseUntilDate('不是日期', NOW)).toMatchObject({ ok: false, message: expect.stringContaining('合法日期') });
  });
  it('修改档 allowPast 允许过去日期（改回用）', () => {
    expect(parseUntilDate('2026-01-01', NOW, true).ok).toBe(true);
  });
});

describe('delegationState / approvalDelegText', () => {
  it('enabled=false → revoked（优先于过期）', () => {
    expect(delegationState({ enabled: false, untilAt: '2026-01-01' }, NOW)).toBe('revoked');
  });
  it('until 已过 → expired；未过/长期 → active', () => {
    expect(delegationState({ enabled: true, untilAt: '2026-12-20' }, NOW)).toBe('expired');
    expect(delegationState({ enabled: true, untilAt: '2026-12-22' }, NOW)).toBe('active');
    expect(delegationState({ enabled: true, untilAt: null }, NOW)).toBe('active');
  });
  it('无生效委托 → 「—」；有则并集去重', () => {
    expect(approvalDelegText([])).toBe('—');
    expect(approvalDelegText(['张三', '张三', '李四'])).toBe('已委托：张三、李四');
  });
});

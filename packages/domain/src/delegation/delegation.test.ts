// 事件委托纯逻辑单测（原事件委托页）：事项值域 / 四要素校验 / 生效判定 / 派生状态。
import { describe, expect, it } from 'vitest';
import {
  DELEGATION_MATTERS,
  delegationStatus,
  isDelegationEffective,
  isDelegationMatter,
  validateDelegation,
} from './delegation.js';

const NOW = new Date('2026-12-21T09:00:00');
const base = { matter: 'send_auth', delegatorId: 7, delegateeId: 8, refType: 'customer', refId: 101, reason: '原归属人休假，协作代跟' };

describe('委托事项值域', () => {
  it('一期仅两事项', () => {
    expect(DELEGATION_MATTERS).toEqual(['send_auth', 'deal_confirm']);
    expect(isDelegationMatter('send_auth')).toBe(true);
    expect(isDelegationMatter('countersign')).toBe(false);
  });
});

describe('委托登记校验', () => {
  it('四要素齐全（事项/委托人/受托人/原因）即通过并规整', () => {
    const r = validateDelegation(base, NOW);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value).toMatchObject({ matter: 'send_auth', delegatorId: 7, delegateeId: 8, refType: 'customer', refId: 101, until: null });
    }
  });

  it('未知事项 / 原因空 / 编号非法 → 拒绝', () => {
    expect(validateDelegation({ ...base, matter: 'unknown' }, NOW)).toMatchObject({ ok: false });
    expect(validateDelegation({ ...base, reason: '   ' }, NOW)).toMatchObject({ ok: false, message: expect.stringContaining('原因') });
    expect(validateDelegation({ ...base, delegatorId: '0' }, NOW)).toMatchObject({ ok: false, message: expect.stringContaining('委托人') });
    expect(validateDelegation({ ...base, delegateeId: 'abc' }, NOW)).toMatchObject({ ok: false, message: expect.stringContaining('受托人') });
  });

  it('自委托一律拒绝', () => {
    expect(validateDelegation({ ...base, delegateeId: 7 }, NOW)).toMatchObject({ ok: false, message: expect.stringContaining('不得为委托人本人') });
  });

  it('发件授权必须锚定客户；成交确认受托不带范围（带了即清空）', () => {
    expect(validateDelegation({ ...base, refType: null, refId: null }, NOW)).toMatchObject({ ok: false, message: expect.stringContaining('客户编号') });
    expect(validateDelegation({ ...base, refType: 'customer', refId: 'x' }, NOW)).toMatchObject({ ok: false });
    const r = validateDelegation({ ...base, matter: 'deal_confirm', refType: 'customer', refId: 101 }, NOW);
    expect(r.ok && r.value.refType).toBeNull();
    expect(r.ok && r.value.refId).toBeNull();
  });

  it('有效期：非法日期与早于今天拒绝，填当天通过，留空为长期', () => {
    expect(validateDelegation({ ...base, until: '不是日期' }, NOW)).toMatchObject({ ok: false, message: expect.stringContaining('合法日期') });
    expect(validateDelegation({ ...base, until: '2026-12-20' }, NOW)).toMatchObject({ ok: false, message: expect.stringContaining('早于今天') });
    expect(validateDelegation({ ...base, until: '2026-12-21' }, NOW).ok).toBe(true);
    expect(validateDelegation({ ...base, until: '' }, NOW)).toMatchObject({ ok: true });
  });
});

describe('委托生效判定', () => {
  it('长期有效 / 未到期 / 已撤销 / 未到期但已撤销 各态正确', () => {
    expect(isDelegationEffective({ status: 'active', startsAt: NOW, untilAt: null }, NOW)).toBe(true);
    expect(isDelegationEffective({ status: 'active', startsAt: NOW, untilAt: '2026-12-31T00:00:00' }, NOW)).toBe(true);
    expect(isDelegationEffective({ status: 'revoked', startsAt: NOW, untilAt: null }, NOW)).toBe(false);
    expect(isDelegationEffective({ status: 'active', startsAt: '2026-12-25T00:00:00', untilAt: null }, NOW)).toBe(false);
  });
  it('过期行不再放行（发送门禁按此恢复拦截）', () => {
    expect(isDelegationEffective({ status: 'active', startsAt: NOW, untilAt: '2026-12-01T00:00:00' }, NOW)).toBe(false);
  });
});

describe('委托派生展示状态', () => {
  it('revoked > expired > active 优先序', () => {
    expect(delegationStatus({ status: 'revoked', untilAt: null }, NOW)).toBe('revoked');
    expect(delegationStatus({ status: 'active', untilAt: '2026-12-01T00:00:00' }, NOW)).toBe('expired');
    expect(delegationStatus({ status: 'active', untilAt: null }, NOW)).toBe('active');
  });
});

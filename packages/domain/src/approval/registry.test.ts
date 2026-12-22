// M6-10 唯一定义入口执行关联注册表单测：值域 / 停用许可 / rules 校验 / 委托解析 / 档位读源。
import { describe, expect, it } from 'vitest';
import {
  ENFORCER_KEYS,
  MANDATORY_ENFORCER_KEYS,
  RULES_ACCEPTING_ENFORCERS,
  activeDelegateeIds,
  delegationMatches,
  gateAction,
  isEnforcerKey,
  isStopAllowed,
  normalizeCountersignRules,
  normalizeEnforcerRules,
  normalizeQuotTierRules,
} from './registry.js';
import { DEFAULT_QUOT_TIER_RULES, resolveApprovalTier } from '../quotation/approval.js';

const NOW = new Date('2026-12-21T08:00:00Z');

describe('执行点关联键值域', () => {
  it('16 键唯一且与强制名单相容', () => {
    expect(ENFORCER_KEYS).toHaveLength(16);
    expect(new Set(ENFORCER_KEYS).size).toBe(16);
    expect(MANDATORY_ENFORCER_KEYS).toHaveLength(9);
    expect(MANDATORY_ENFORCER_KEYS.every(isEnforcerKey)).toBe(true);
    expect(RULES_ACCEPTING_ENFORCERS.every(isEnforcerKey)).toBe(true);
  });
  it('未知键拒绝', () => {
    expect(isEnforcerKey('quotation.tier')).toBe(true);
    expect(isEnforcerKey('quotation.other')).toBe(false);
    expect(isEnforcerKey(null)).toBe(false);
  });
});

describe('gateAction 停用=跳过', () => {
  it('启用→enforce；非强制停用→skip；强制行直改停用仍按 enforce 兜底', () => {
    expect(gateAction({ enabled: true, mandatory: false })).toBe('enforce');
    expect(gateAction({ enabled: null, mandatory: null })).toBe('enforce');
    expect(gateAction({ enabled: false, mandatory: false })).toBe('skip');
    expect(gateAction({ enabled: false, mandatory: true })).toBe('enforce');
  });
});

describe('isStopAllowed 强制行锁死', () => {
  it('mandatory 行拒绝停用（中文提示），其余放行', () => {
    expect(isStopAllowed({ mandatory: true }).ok).toBe(false);
    expect(isStopAllowed({ mandatory: true }).message).toContain('合规强制');
    expect(isStopAllowed({ mandatory: false, enforcerKey: 'quotation.tier' })).toEqual({ ok: true });
    expect(isStopAllowed({ mandatory: false })).toEqual({ ok: true });
  });
});

describe('normalizeQuotTierRules 档位参数', () => {
  it('null→全默认', () => {
    const r = normalizeQuotTierRules(null);
    expect(r.ok && r.value).toEqual(DEFAULT_QUOT_TIER_RULES);
  });
  it('部分覆盖：缺省键回退默认', () => {
    const r = normalizeQuotTierRules({ discountSelfMax: 0.02 });
    expect(r.ok && r.value.discountSelfMax).toBe(0.02);
    expect(r.ok && r.value.amountGmMinUsd).toBe(50000);
  });
  it('未知键/越界/自sup倒挂/非法风险值/非布尔 均拒绝', () => {
    expect(normalizeQuotTierRules({ discountMax: 0.1 })).toMatchObject({ ok: false, message: expect.stringContaining('未知参数') });
    expect(normalizeQuotTierRules({ discountSelfMax: 1.5 })).toMatchObject({ ok: false });
    expect(normalizeQuotTierRules({ discountSelfMax: 0.2, discountSupervisorMax: 0.1 })).toMatchObject({ ok: false, message: expect.stringContaining('必须小于') });
    expect(normalizeQuotTierRules({ highRiskPayments: ['bogus'] })).toMatchObject({ ok: false, message: expect.stringContaining('非法值') });
    expect(normalizeQuotTierRules({ highRiskPayments: [] })).toMatchObject({ ok: false });
    expect(normalizeQuotTierRules({ taxInclusiveUplift: 'yes' })).toMatchObject({ ok: false });
    expect(normalizeQuotTierRules([1, 2])).toMatchObject({ ok: false, message: expect.stringContaining('JSON 对象') });
  });
});

describe('normalizeCountersignRules 会签参数', () => {
  it('合法组合通过，其余拒绝', () => {
    expect(normalizeCountersignRules({ signerFunction: 'finance', applyTo: 'all' })).toMatchObject({ ok: true });
    expect(normalizeCountersignRules({ signerFunction: 'legal', applyTo: 'all' })).toMatchObject({ ok: false });
    expect(normalizeCountersignRules({ signerFunction: 'product', applyTo: 'always' })).toMatchObject({ ok: false });
    expect(normalizeCountersignRules(null)).toMatchObject({ ok: false });
  });
});

describe('normalizeEnforcerRules 分发', () => {
  it('quotation.tier 走档位；会签行走职能；无键/无参执行点拒绝', () => {
    expect(normalizeEnforcerRules('quotation.tier', { amountGmMinUsd: 30000 }).ok).toBe(true);
    expect(normalizeEnforcerRules('quotation.countersign.product', { signerFunction: 'product', applyTo: 'non_standard' }).ok).toBe(true);
    expect(normalizeEnforcerRules(null, { a: 1 })).toMatchObject({ ok: false, message: expect.stringContaining('执行点关联键') });
    expect(normalizeEnforcerRules('won.confirm', { a: 1 })).toMatchObject({ ok: false, message: expect.stringContaining('无可配参数') });
    expect(normalizeEnforcerRules('won.confirm', null)).toEqual({ ok: true, value: null });
  });
});

describe('resolveApprovalTier 台账 rules 实时生效', () => {
  it('默认与现行为一致（回归基线）', () => {
    expect(resolveApprovalTier({ discountRate: 0.05, amountUsd: 100 })).toBe('self');
    expect(resolveApprovalTier({ discountRate: 0.06, amountUsd: 100 })).toBe('supervisor');
    expect(resolveApprovalTier({ discountRate: 0.11, amountUsd: 100 })).toBe('manager_gm');
    expect(resolveApprovalTier({ discountRate: 0.01, amountUsd: 50000 })).toBe('manager_gm');
    expect(resolveApprovalTier({ discountRate: 0.01, amountUsd: 100, paymentRisk: 'extreme' })).toBe('manager_gm');
    expect(resolveApprovalTier({ discountRate: 0, amountUsd: 100, taxInclusive: true })).toBe('supervisor');
  });
  it('自定义 rules 改档位：自决上限收紧、金额门槛下调、含税升档关闭', () => {
    const rules = { ...DEFAULT_QUOT_TIER_RULES, discountSelfMax: 0.02, amountGmMinUsd: 10000, taxInclusiveUplift: false };
    expect(resolveApprovalTier({ discountRate: 0.03, amountUsd: 100 }, rules)).toBe('supervisor');
    expect(resolveApprovalTier({ discountRate: 0.01, amountUsd: 20000 }, rules)).toBe('manager_gm');
    expect(resolveApprovalTier({ discountRate: 0, amountUsd: 100, taxInclusive: true }, rules)).toBe('self');
  });
});

describe('delegationMatches / activeDelegateeIds 委托解析', () => {
  const future = new Date('2026-12-31T00:00:00Z');
  const past = new Date('2026-12-01T00:00:00Z');
  it('全局委托命中任意客户；客户范围仅命中 refId', () => {
    expect(delegationMatches({ delegatorId: 7, delegateeId: 8, untilAt: future }, { now: NOW, customerId: 999 })).toBe(true);
    expect(delegationMatches({ delegatorId: 7, delegateeId: 8, refType: 'customer', refId: 3117, untilAt: future }, { now: NOW, customerId: 3117 })).toBe(true);
    expect(delegationMatches({ delegatorId: 7, delegateeId: 8, refType: 'customer', refId: 3117, untilAt: future }, { now: NOW, customerId: 3118 })).toBe(false);
    expect(delegationMatches({ delegatorId: 7, delegateeId: 8, refType: 'customer', refId: 3117, untilAt: future }, { now: NOW })).toBe(false);
  });
  it('过期与未知范围类型不匹配（宁拦勿放）', () => {
    expect(delegationMatches({ delegatorId: 7, delegateeId: 8, untilAt: past }, { now: NOW })).toBe(false);
    expect(delegationMatches({ delegatorId: 7, delegateeId: 8, refType: 'order', refId: 5 }, { now: NOW, customerId: 5 })).toBe(false);
  });
  it('按委托人取生效受托人并去重', () => {
    const rows = [
      { delegatorId: 7, delegateeId: 8, untilAt: future },
      { delegatorId: 7, delegateeId: 8, refType: 'customer', refId: 3117, untilAt: future },
      { delegatorId: 7, delegateeId: 9, refType: 'customer', refId: 3117, untilAt: future },
      { delegatorId: 7, delegateeId: 10, untilAt: past },
      { delegatorId: 6, delegateeId: 11, untilAt: future },
    ];
    expect(activeDelegateeIds(rows, 7, { now: NOW, customerId: 3117 })).toEqual([8, 9]);
    expect(activeDelegateeIds(rows, 7, { now: NOW })).toEqual([8]);
    expect(activeDelegateeIds(rows, 5, { now: NOW })).toEqual([]);
  });
});

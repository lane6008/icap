import { describe, expect, it } from 'vitest';
import { DEFAULT_QUOT_TIER_RULES } from '../quotation/approval.js';
import { ENFORCER_KEYS } from './registry.js';
import { GATE_ACTIONS, enforcerSpecOf, normalizeEnforcerDefinition, readEnforcerDefinition, toRulesJson, ENFORCER_SPECS } from './enforcer-spec.js';

describe('GATE_ACTIONS 词表', () => {
  it('含核心动作且去重', () => {
    expect(new Set(GATE_ACTIONS).size).toBe(GATE_ACTIONS.length);
    expect(GATE_ACTIONS).toContain('require_approval');
    expect(GATE_ACTIONS).toContain('block');
  });
});

describe('ENFORCER_SPECS 覆盖', () => {
  it('16 个执行点全有 spec，且 mandatory 集合与 registry 对齐', () => {
    for (const k of ENFORCER_KEYS) {
      expect(enforcerSpecOf(k)).toBeTruthy();
      const spec = ENFORCER_SPECS[k];
      if (spec.mandatory) expect(spec.lockedThen).toBe(true);
      expect(spec.thenOptions).toContain(spec.thenDefault);
    }
  });
  it('未知执行点返回 null', () => {
    expect(enforcerSpecOf('quotation.nope')).toBeNull();
    expect(enforcerSpecOf(null)).toBeNull();
  });
});

describe('normalizeEnforcerDefinition：quotation.tier 触发可配 / 动作锁定', () => {
  it('旧扁平阈值形状兼容为 when，then 回退 require_approval', () => {
    const r = normalizeEnforcerDefinition('quotation.tier', { amountGmMinUsd: 25000 });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.when.amountGmMinUsd).toBe(25000);
      expect(r.value.when.discountSelfMax).toBe(DEFAULT_QUOT_TIER_RULES.discountSelfMax);
      expect(r.value.then).toBe('require_approval');
    }
  });
  it('新形状 {when,then} 正常解析', () => {
    const r = normalizeEnforcerDefinition('quotation.tier', { when: { amountGmMinUsd: 30000 }, then: 'require_approval' });
    expect(r.ok && r.value.when.amountGmMinUsd).toBe(30000);
  });
  it('锁定动作改 then 被拒', () => {
    expect(normalizeEnforcerDefinition('quotation.tier', { when: {}, then: 'auto_apply' })).toMatchObject({ ok: false });
  });
  it('未知触发键被拒', () => {
    expect(normalizeEnforcerDefinition('quotation.tier', { when: { bogus: 1 } })).toMatchObject({ ok: false });
  });
});

describe('normalizeEnforcerDefinition：可改动作的门', () => {
  it('risk_gate.change 可选 auto_apply / require_approval，缺省 require_approval', () => {
    expect(normalizeEnforcerDefinition('risk_gate.change', { then: 'auto_apply' })).toMatchObject({ ok: true, value: { then: 'auto_apply' } });
    expect(normalizeEnforcerDefinition('risk_gate.change', null)).toMatchObject({ ok: true, value: { then: 'require_approval', when: {} } });
  });
  it('risk_gate.change 选不在白名单的动作被拒', () => {
    expect(normalizeEnforcerDefinition('risk_gate.change', { then: 'block' })).toMatchObject({ ok: false });
  });
  it('escalation.chain 可选 skip，无触发参数', () => {
    expect(normalizeEnforcerDefinition('escalation.chain', { then: 'skip' })).toMatchObject({ ok: true, value: { then: 'skip' } });
    expect(normalizeEnforcerDefinition('escalation.chain', { when: { foo: 1 } })).toMatchObject({ ok: false });
  });
});

describe('normalizeEnforcerDefinition：铁律行动作锁定', () => {
  it('draft.review 只能 require_manual_review', () => {
    expect(normalizeEnforcerDefinition('draft.review', { then: 'skip' })).toMatchObject({ ok: false });
    expect(normalizeEnforcerDefinition('draft.review', null)).toMatchObject({ ok: true, value: { then: 'require_manual_review' } });
  });
  it('compliance.block_manual 只能 block', () => {
    expect(normalizeEnforcerDefinition('compliance.block_manual', null)).toMatchObject({ ok: true, value: { then: 'block' } });
  });
});

describe('normalizeEnforcerDefinition：会签与发件门', () => {
  it('产品会签职能固定，applyTo 可配', () => {
    expect(normalizeEnforcerDefinition('quotation.countersign.product', { when: { applyTo: 'all' } })).toMatchObject({ ok: true, value: { then: 'require_countersign' } });
    expect(normalizeEnforcerDefinition('quotation.countersign.product', { when: { signerFunction: 'finance', applyTo: 'all' } })).toMatchObject({ ok: false });
  });
  it('PI会签：职能可选财务/产品、起签金额可配，动作可切自决/跳过；非法值被拒', () => {
    expect(normalizeEnforcerDefinition('pi.countersign', { when: { signerFunction: 'product', minAmountUsd: 10000 }, then: 'self_decide' })).toMatchObject({
      ok: true,
      value: { when: { signerFunction: 'product', minAmountUsd: 10000 }, then: 'self_decide' },
    });
    expect(normalizeEnforcerDefinition('pi.countersign', { when: { signerFunction: null, minAmountUsd: null }, then: null })).toMatchObject({
      ok: true,
      value: { when: { signerFunction: 'finance', minAmountUsd: 0 }, then: 'require_countersign' },
    });
    expect(normalizeEnforcerDefinition('pi.countersign', { when: { signerFunction: 'legal' } })).toMatchObject({ ok: false });
    expect(normalizeEnforcerDefinition('pi.countersign', { when: { minAmountUsd: -5 } })).toMatchObject({ ok: false });
    expect(normalizeEnforcerDefinition('pi.countersign', { then: 'block' })).toMatchObject({ ok: false });
  });
  it('越归属发件 scope 固定 customer，越界被拒', () => {
    expect(normalizeEnforcerDefinition('send.override', { when: { scope: 'customer' } })).toMatchObject({ ok: true });
    expect(normalizeEnforcerDefinition('send.override', { when: { scope: 'region' } })).toMatchObject({ ok: false });
  });
});

describe('未绑定执行点', () => {
  it('null key 拒绝（不再有纯说明行）', () => {
    expect(normalizeEnforcerDefinition(null, { amountGmMinUsd: 1 })).toMatchObject({ ok: false, message: expect.stringContaining('执行点') });
  });
});

describe('读写往返', () => {
  it('toRulesJson + readEnforcerDefinition 一致；非法 rules 读回 null', () => {
    const def = { when: { amountGmMinUsd: 42000 }, then: 'require_approval' as const };
    const back = readEnforcerDefinition('quotation.tier', toRulesJson(def));
    expect(back?.when.amountGmMinUsd).toBe(42000);
    expect(back?.then).toBe('require_approval');
    // 无执行点 → readEnforcerDefinition null
    expect(readEnforcerDefinition(null, {})).toBeNull();
  });
});

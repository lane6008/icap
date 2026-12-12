// WP-12A 知识证据分级与承诺门控纯逻辑单测。
import { describe, expect, it } from 'vitest';
import {
  canReference,
  canTierTransition,
  canUseForCommitment,
  decideRetrieval,
  effectiveTier,
  isExpired,
  isVerifierAuthorized,
  tierForAction,
  verifierRoleForType,
} from './evidence.js';

const NOW = new Date('2026-06-01T00:00:00Z');

describe('证据分级', () => {
  it('低置信视同未验证', () => {
    expect(effectiveTier('verified', 0.4)).toBe('unverified');
    expect(effectiveTier('verified', 0.9)).toBe('verified');
    expect(effectiveTier('unverified', 0.99)).toBe('unverified');
    expect(effectiveTier('pending')).toBe('pending');
  });
});

describe('有效期失效', () => {
  it('过期判定', () => {
    expect(isExpired(new Date('2026-01-01T00:00:00Z'), NOW)).toBe(true);
    expect(isExpired(new Date('2026-12-01T00:00:00Z'), NOW)).toBe(false);
    expect(isExpired(null, NOW)).toBe(false);
  });
});

describe('承诺门控', () => {
  it('仅已验证且未过期可承诺', () => {
    expect(canUseForCommitment({ tier: 'verified', validUntil: new Date('2026-12-01T00:00:00Z') }, NOW)).toBe(true);
  });
  it('过期不可承诺/不可引用', () => {
    expect(canUseForCommitment({ tier: 'verified', validUntil: new Date('2026-01-01T00:00:00Z') }, NOW)).toBe(false);
    expect(canReference({ validUntil: new Date('2026-01-01T00:00:00Z') }, NOW)).toBe(false);
  });
  it('待验证/未验证不可承诺', () => {
    expect(canUseForCommitment({ tier: 'pending' }, NOW)).toBe(false);
    expect(canUseForCommitment({ tier: 'verified', confidence: 0.3 }, NOW)).toBe(false); // 低置信降级
  });
});

describe('验证工作流状态机', () => {
  it('unverified→pending→verified/reject；verified 变更须重验', () => {
    expect(canTierTransition('unverified', 'pending')).toBe(true);
    expect(canTierTransition('pending', 'verified')).toBe(true);
    expect(canTierTransition('pending', 'unverified')).toBe(true); // 驳回
    expect(canTierTransition('unverified', 'verified')).toBe(false); // 不可跳
    expect(canTierTransition('verified', 'pending')).toBe(true); // 变更后重验
    expect(canTierTransition('verified', 'unverified')).toBe(false);
  });
  it('动作映射目标等级', () => {
    expect(tierForAction('unverified', 'submit')).toBe('pending');
    expect(tierForAction('pending', 'approve')).toBe('verified');
    expect(tierForAction('pending', 'reject')).toBe('unverified');
  });
});

describe('验证人授权（类型→角色）', () => {
  it('商品/认证=市场部经理，话术/模板=销售部经理，主管/gm/owner 亦可', () => {
    expect(verifierRoleForType('product')).toBe('marketing_manager');
    expect(verifierRoleForType('talking_point')).toBe('sales_manager');
    expect(isVerifierAuthorized(['marketing_manager'], 'cert')).toBe(true);
    expect(isVerifierAuthorized(['sales_manager'], 'faq')).toBe(true);
    expect(isVerifierAuthorized(['sales_rep'], 'product')).toBe(false);
    expect(isVerifierAuthorized(['ops_supervisor'], 'tariff')).toBe(true);
  });
});

describe('命中不足降级', () => {
  it('够命中 usable；不足承诺转人工、非承诺转内部参考', () => {
    expect(decideRetrieval({ commitment: true, hitCount: 3, minHits: 1 })).toBe('usable');
    expect(decideRetrieval({ commitment: true, hitCount: 0, minHits: 1 })).toBe('handoff');
    expect(decideRetrieval({ commitment: false, hitCount: 0, minHits: 1 })).toBe('internal_only');
  });
});

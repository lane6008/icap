// WP-17 跨境合规门禁 + 采集/背调规则纯函数单测（100%，门禁项）。
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHANNEL_DILIGENCE,
  DEFAULT_COLLECTION_FILTER,
  LAWFUL_BASES,
  evaluateCrossBorderGate,
  isLawfulBasis,
  requiresLiveGate,
  resolveDiligencePlan,
  validateCollectionFilterRule,
  validateDiligenceRules,
} from './crossborder.js';

describe('evaluateCrossBorderGate（上线门禁）', () => {
  it('三项齐备 → live 放行', () => {
    const g = evaluateCrossBorderGate({ piaApproved: true, exportPathConfirmed: true, lawfulBasis: 'standard_contract' });
    expect(g.allowed).toBe(true);
    expect(g.mode).toBe('live');
    expect(g.reasons).toHaveLength(0);
  });

  it('任一缺失 → sample_only 且附原因（不静默放行）', () => {
    expect(evaluateCrossBorderGate(null).mode).toBe('sample_only');
    expect(evaluateCrossBorderGate(null).reasons.length).toBe(3);
    const partial = evaluateCrossBorderGate({ piaApproved: true, exportPathConfirmed: false, lawfulBasis: null });
    expect(partial.allowed).toBe(false);
    expect(partial.reasons).toContain('出境法定路径未确认');
    expect(partial.reasons.some((r) => r.includes('合法出境路径'))).toBe(true);
  });

  it('法定路径仅认三选一', () => {
    expect(isLawfulBasis('security_assessment')).toBe(true);
    expect(isLawfulBasis('standard_contract')).toBe(true);
    expect(isLawfulBasis('certification')).toBe(true);
    expect(isLawfulBasis('self_declaration')).toBe(false);
    expect(isLawfulBasis(null)).toBe(false);
    expect(LAWFUL_BASES).toHaveLength(3);
  });

  it('真实数据受门禁约束，脱敏样本不受', () => {
    expect(requiresLiveGate('real')).toBe(true);
    expect(requiresLiveGate('sample')).toBe(false);
    expect(requiresLiveGate(undefined)).toBe(false);
  });
});

describe('validateCollectionFilterRule（M6-01）', () => {
  it('合法配置 → ok、原值保留', () => {
    const v = validateCollectionFilterRule({ noise: 0.5, priceHunting: 0.7, freightForwarder: 0.4, phishing: 0.8, maxRateRps: 10 });
    expect(v.ok).toBe(true);
    expect(v.warnings).toHaveLength(0);
    expect(v.resolved.noise).toBe(0.5);
    expect(v.resolved.maxRateRps).toBe(10);
  });

  it('阈值越界 → 回落默认 + 告警', () => {
    const v = validateCollectionFilterRule({ noise: 1.5, phishing: -0.2 });
    expect(v.ok).toBe(false);
    expect(v.resolved.noise).toBe(DEFAULT_COLLECTION_FILTER.noise);
    expect(v.resolved.phishing).toBe(DEFAULT_COLLECTION_FILTER.phishing);
    expect(v.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it('合规强制项不允许被关闭（授权账号/平台条款/数据最小化）', () => {
    const v = validateCollectionFilterRule({ authorizedAccountsOnly: false, honorPlatformTerms: false, dataMinimization: false });
    expect(v.resolved.authorizedAccountsOnly).toBe(true);
    expect(v.resolved.honorPlatformTerms).toBe(true);
    expect(v.resolved.dataMinimization).toBe(true);
    expect(v.warnings.filter((w) => w.includes('合规强制项')).length).toBe(3);
  });
});

describe('分渠道背调规则（M6-03）', () => {
  it('已知渠道命中默认方案', () => {
    const r = resolveDiligencePlan('alibaba');
    expect(r.plan).toBe('quick');
    expect(r.dataSources).toContain('platform_buyer_profile');
  });

  it('社媒(facebook/instagram/linkedin)/WhatsApp → 深调 + 全名单', () => {
    expect(resolveDiligencePlan('facebook').plan).toBe('deep');
    expect(resolveDiligencePlan('instagram').plan).toBe('deep');
    expect(resolveDiligencePlan('linkedin').plan).toBe('deep');
    expect(resolveDiligencePlan('whatsapp').redlineList).toBe('sanction_full');
  });

  it('未知渠道 → 保守深调 + 全名单（不静默降级为不查）', () => {
    const r = resolveDiligencePlan('unknown_channel');
    expect(r.plan).toBe('deep');
    expect(r.redlineList).toBe('sanction_full');
    expect(r.channel).toBe('unknown_channel');
  });

  it('返回副本不污染默认表', () => {
    const r = resolveDiligencePlan('email');
    r.dataSources.push('mutated');
    expect(DEFAULT_CHANNEL_DILIGENCE.email!.dataSources).not.toContain('mutated');
  });

  it('规则映射校验：空表回落告警、非法渠道/方案/空数据源/缺红线清单各出告警', () => {
    expect(validateDiligenceRules({}).ok).toBe(false);
    const bad = validateDiligenceRules({
      alibaba: { plan: 'none', dataSources: [], redlineList: '' },
      mystery: { plan: 'quick', dataSources: ['x'], redlineList: 'r' },
    });
    expect(bad.ok).toBe(false);
    expect(bad.warnings.some((w) => w.includes('未知渠道 mystery'))).toBe(true);
    expect(bad.warnings.some((w) => w.includes('alibaba.plan'))).toBe(true);
    expect(bad.warnings.some((w) => w.includes('dataSources'))).toBe(true);
    expect(bad.warnings.some((w) => w.includes('redlineList'))).toBe(true);
    const good = validateDiligenceRules({ email: { plan: 'quick', dataSources: ['domain_registry'], redlineList: 'sanction_basic' } });
    expect(good.ok).toBe(true);
  });
});

// WP-11 背调 + 合规 + 审核纯逻辑单测。
import { describe, expect, it } from 'vitest';
import { normalizeMatchKey, screenSanctions, type SanctionRecord } from './sanction.js';
import {
  PAYMENT_RISK_MATRIX,
  assessReport,
  canReviewTransition,
  chooseScheme,
  evaluateOutreach,
  paymentTermAdvice,
  requiresDeepDiligence,
  type EvidenceItem,
} from './report.js';

const records: SanctionRecord[] = [
  { list: 'OFAC_SDN', kind: 'sanction', matchKey: 'acmetrading', displayName: 'ACME TRADING LLC' },
  { list: 'ENTITY_LIST', kind: 'export_control', matchKey: 'badco', displayName: 'BAD CO' },
  { list: 'FATF_BLACK', kind: 'high_risk_country', matchKey: 'nowhere', displayName: 'FATF Blacklist Jurisdiction', country: 'NW' },
];

describe('合规制裁筛查', () => {
  it('归一匹配键去空白标点', () => {
    expect(normalizeMatchKey('ACME Trading, LLC')).toBe('acmetradingllc');
    expect(normalizeMatchKey('')).toBe('');
  });
  it('命中制裁名单 → 红线', () => {
    const r = screenSanctions({ companyName: 'Acme Trading' }, records, 'full');
    expect(r.redline).toBe(true);
    expect(r.hit).toBe(true);
    expect(r.redlineReasons.length).toBeGreaterThan(0);
  });
  it('高风险国家命中 → 非红线但需人工复核', () => {
    const r = screenSanctions({ destinationCountry: 'Nowhere' }, records, 'full');
    expect(r.redline).toBe(false);
    expect(r.hit).toBe(true);
    expect(r.requiresManualReview).toBe(true);
  });
  it('未命中但名单源 manual → 不静默放行，仍需人工核验', () => {
    const r = screenSanctions({ companyName: 'Good Supplier Ltd' }, records, 'manual');
    expect(r.hit).toBe(false);
    expect(r.redline).toBe(false);
    expect(r.coverage).toBe('manual');
    expect(r.requiresManualReview).toBe(true);
    expect(r.coverageNote).toContain('未查到');
  });
});

describe('付款风险矩阵', () => {
  it('D/A、O/A 极高风险；100% 前 T/T 低', () => {
    expect(PAYMENT_RISK_MATRIX.oa).toBe('extreme');
    expect(PAYMENT_RISK_MATRIX.tt_100_prepay).toBe('low');
    expect(requiresDeepDiligence('high')).toBe(true);
    expect(requiresDeepDiligence('medium')).toBe(false);
    expect(requiresDeepDiligence(undefined)).toBe(false);
  });
  it('新客户建议 30% T/T 起步；高风险条款改建议', () => {
    expect(paymentTermAdvice({ isNewCustomer: true })).toContain('30%');
    expect(paymentTermAdvice({ isNewCustomer: true, risk: 'extreme' })).toContain('高风险');
  });
});

describe('审核状态机', () => {
  it('pending→approved/overridden 合法；approved→pending 非法', () => {
    expect(canReviewTransition('pending', 'approved')).toBe(true);
    expect(canReviewTransition('pending', 'overridden')).toBe(true);
    expect(canReviewTransition('approved', 'overridden')).toBe(true);
    expect(canReviewTransition('approved', 'pending')).toBe(false);
    expect(canReviewTransition('overridden', 'approved')).toBe(true);
  });
});

const verifiedEvidence = (): EvidenceItem[] =>
  (
    [
      'entity',
      'control',
      'operation',
      'trade',
      'financial',
      'judicial',
      'compliance',
      'identity',
    ] as EvidenceItem['layer'][]
  ).map((layer) => ({ layer, conclusion: 'ok', source: 'web', observedAt: '2026-01-01T00:00:00Z', verified: true }));

describe('报告评级', () => {
  it('制裁命中 → 红', () => {
    const screening = screenSanctions({ companyName: 'Acme Trading' }, records, 'full');
    const a = assessReport({ evidence: verifiedEvidence(), screening });
    expect(a.light).toBe('red');
    expect(a.redline).toBe(true);
  });
  it('追加红线标记 → 红', () => {
    const screening = screenSanctions({ companyName: 'Good' }, records, 'full');
    const a = assessReport({ evidence: verifiedEvidence(), screening, redlineFlags: ['付款主体≠合同主体'] });
    expect(a.light).toBe('red');
  });
  it('存在未查到项 → 黄 + 待核实', () => {
    const screening = screenSanctions({ companyName: 'Good' }, records, 'full');
    const ev = verifiedEvidence();
    ev[0] = { ...ev[0]!, notFound: true };
    const a = assessReport({ evidence: ev, screening });
    expect(a.light).toBe('yellow');
    expect(a.pendingVerify.length).toBeGreaterThan(0);
  });
  it('全绿（覆盖 full + 已验证 + 无命中）', () => {
    const screening = screenSanctions({ companyName: 'Good' }, records, 'full');
    const a = assessReport({ evidence: verifiedEvidence(), screening });
    expect(a.light).toBe('green');
    expect(a.requiresManualReview).toBe(false);
  });
  it('高付款风险 → 需深调且黄', () => {
    const screening = screenSanctions({ companyName: 'Good' }, records, 'full');
    const a = assessReport({ evidence: verifiedEvidence(), screening, paymentRisk: 'extreme' });
    expect(a.deepDiligence).toBe(true);
    expect(a.light).toBe('yellow');
  });
});

describe('主动触达门 + 首响挂起', () => {
  it('红线 → 冻结 + pause', () => {
    const d = evaluateOutreach({ light: 'red', reviewStatus: 'pending' });
    expect(d.freeze).toBe(true);
    expect(d.slaPause).toBe(true);
    expect(d.canOutreach).toBe(false);
  });
  it('未确认（pending 非红线）→ 拦触达但不挂起首响钟（并行不叠加）', () => {
    const d = evaluateOutreach({ light: 'yellow', reviewStatus: 'pending' });
    expect(d.canOutreach).toBe(false);
    expect(d.slaPause).toBe(false);
    expect(d.freeze).toBe(false);
  });
  it('已确认可开发 → 放行', () => {
    const d = evaluateOutreach({ light: 'green', reviewStatus: 'approved' });
    expect(d.canOutreach).toBe(true);
  });
});

describe('分渠道方案', () => {
  it('deepRequired → deep，否则 quick', () => {
    expect(chooseScheme({ isNewCustomer: true, deepRequired: true })).toBe('deep');
    expect(chooseScheme({ isNewCustomer: true, deepRequired: false })).toBe('quick');
  });
});

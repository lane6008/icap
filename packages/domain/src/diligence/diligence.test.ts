// WP-11 背调 + 合规 + 审核纯逻辑单测。
import { describe, expect, it } from 'vitest';
import { normalizeMatchKey, screenSanctions, type SanctionRecord } from './sanction.js';
import {
  PAYMENT_RISK_MATRIX,
  REVIEW_TARGETS,
  SUPPLEMENT_CHANNEL,
  SUPPLEMENT_URL_MAX,
  applySupplementEvidence,
  assessReport,
  canReviewTransition,
  chooseScheme,
  DEFAULT_DILIGENCE_VERDICT,
  diligenceStatusLabel,
  evaluateOutreach,
  inferSupplementRegion,
  isReviewActionAvailable,
  isReviewTarget,
  normalizeSupplementSources,
  normalizeSupplementUrl,
  paymentTermAdvice,
  requiresDeepDiligence,
  validateDiligenceVerdictRule,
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

describe('审核状态机（统一「改判」四结论）', () => {
  it('可写入的结论只有四个，pending 是初始态不可被改判回去', () => {
    expect(REVIEW_TARGETS).toEqual(['approved', 'rejected', 'escalated', 'overridden']);
    expect(isReviewTarget('escalated')).toBe(true);
    expect(isReviewTarget('pending')).toBe(false);
    expect(isReviewTarget('archived')).toBe(false);
  });
  it('四个结论从任一其他状态均可到达（同态重复提交不算改判）', () => {
    for (const from of ['pending', 'approved', 'rejected', 'escalated', 'overridden'] as const) {
      for (const to of REVIEW_TARGETS) {
        expect(canReviewTransition(from, to)).toBe(from !== to);
      }
    }
  });
  it('旧口径的非法路径仍非法（approved→pending 回到初始态）', () => {
    expect(canReviewTransition('approved', 'pending')).toBe(false);
  });
  it('红线报告不可选「通过」，但可选其余三个结论', () => {
    expect(isReviewActionAvailable('approve', 'pending', true)).toBe(false);
    expect(isReviewActionAvailable('reject', 'pending', true)).toBe(true);
    expect(isReviewActionAvailable('escalate', 'pending', true)).toBe(true);
    expect(isReviewActionAvailable('override', 'pending', true)).toBe(true);
    expect(isReviewActionAvailable('approve', 'pending', false)).toBe(true);
    // 目标态不可达时一律不可选（已 approved 不能再判通过）
    expect(isReviewActionAvailable('approve', 'approved', false)).toBe(false);
  });
  it('状态中文标签单一来源；红线未放行显示「红线待处理」', () => {
    expect(diligenceStatusLabel('pending')).toBe('待确认');
    expect(diligenceStatusLabel('approved')).toBe('已背调');
    expect(diligenceStatusLabel('rejected')).toBe('背调不通过');
    expect(diligenceStatusLabel('escalated')).toBe('上级审核中');
    expect(diligenceStatusLabel('overridden')).toBe('已改判');
    expect(diligenceStatusLabel('rejected', true)).toBe('背调不通过');
    expect(diligenceStatusLabel('pending', true)).toBe('红线待处理');
    expect(diligenceStatusLabel('approved', true)).toBe('已背调');
    expect(diligenceStatusLabel('weird')).toBe('待确认');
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

describe('通过与不通过判定规则（M6-03）', () => {
  const fullScreening = (): ReturnType<typeof screenSanctions> => screenSanctions({ companyName: 'Good' }, records, 'full');

  it('默认规则 = 历史口径：8 层已验证 + 无命中 → 绿（可判通过）', () => {
    const a = assessReport({ evidence: verifiedEvidence(), screening: fullScreening() });
    expect(a.light).toBe('green');
    expect(a.verifiedLayers).toBe(8);
    expect(a.verdictRule).toEqual(DEFAULT_DILIGENCE_VERDICT);
    expect(a.requiresManualReview).toBe(false);
  });

  it('名单覆盖不全 → 一律黄（合规强制项，放宽其他阈值也不放行）', () => {
    const manual = screenSanctions({ companyName: 'Good' }, records, 'manual');
    const a = assessReport(
      { evidence: verifiedEvidence(), screening: manual },
      { passMinVerifiedLayers: 1, passMaxPendingItems: 20, blockHighPaymentRisk: false, blockHighRiskCountry: false },
    );
    expect(a.light).toBe('yellow');
    expect(a.requiresManualReview).toBe(true);
  });

  it('已验证层数下限可调：6 层默认黄，降到 6 层即绿', () => {
    const ev = verifiedEvidence().map((e, i) => (i < 2 ? { ...e, verified: false } : e));
    expect(assessReport({ evidence: ev, screening: fullScreening() }).light).toBe('yellow');
    const relaxed = assessReport(
      { evidence: ev, screening: fullScreening() },
      { ...DEFAULT_DILIGENCE_VERDICT, passMinVerifiedLayers: 6, passMaxPendingItems: 2 },
    );
    expect(relaxed.light).toBe('green');
    expect(relaxed.verifiedLayers).toBe(6);
  });

  it('付款风险高/极高不得判通过（可关）：关闭后按证据门槛放行', () => {
    const b = assessReport(
      { evidence: verifiedEvidence(), screening: fullScreening(), paymentRisk: 'extreme' },
      { ...DEFAULT_DILIGENCE_VERDICT, blockHighPaymentRisk: false },
    );
    expect(b.light).toBe('green');
    expect(b.deepDiligence).toBe(true); // 深调触发事实仍如实回传
  });

  it('高风险国家命中不得判通过（可关）：默认拦并写明理由', () => {
    const s = screenSanctions({ destinationCountry: 'Nowhere' }, records, 'full');
    const a = assessReport({ evidence: verifiedEvidence(), screening: s });
    expect(a.light).toBe('yellow');
    expect(a.reasons.some((r) => r.includes('高风险国家'))).toBe(true);
    const b = assessReport({ evidence: verifiedEvidence(), screening: s }, { ...DEFAULT_DILIGENCE_VERDICT, blockHighRiskCountry: false });
    expect(b.light).toBe('green');
    expect(b.reasons.some((r) => r.includes('高风险国家'))).toBe(false);
  });

  it('红线不受判定规则影响：全放宽仍判红（不通过候选）', () => {
    const a = assessReport(
      { evidence: verifiedEvidence(), screening: screenSanctions({ companyName: 'Acme Trading' }, records, 'full') },
      { passMinVerifiedLayers: 1, passMaxPendingItems: 20, blockHighPaymentRisk: false, blockHighRiskCountry: false },
    );
    expect(a.light).toBe('red');
    expect(a.redline).toBe(true);
  });

  it('校验回落：越界/非法逐项回落默认并告警', () => {
    const v = validateDiligenceVerdictRule({ passMinVerifiedLayers: 99, passMaxPendingItems: -1, blockHighPaymentRisk: 'yes', blockHighRiskCountry: null });
    expect(v.rule).toEqual(DEFAULT_DILIGENCE_VERDICT);
    expect(v.warnings).toHaveLength(4);
  });

  it('校验告警：满层要求下待核实上限不会单独起作用', () => {
    const v = validateDiligenceVerdictRule({ passMaxPendingItems: 5 });
    expect(v.rule.passMinVerifiedLayers).toBe(8);
    expect(v.warnings.some((w) => w.includes('不会单独起作用'))).toBe(true);
  });

  it('空入参回落默认（未落库时页面仍能回显）', () => {
    expect(validateDiligenceVerdictRule(null).rule).toEqual(DEFAULT_DILIGENCE_VERDICT);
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
  it('人工放行（overridden）仍不放行主动触达：只认「通过」', () => {
    const d = evaluateOutreach({ light: 'green', reviewStatus: 'overridden' });
    expect(d.canOutreach).toBe(false);
    expect(d.slaPause).toBe(false);
  });
  it('背调不通过（rejected）→ 拦触达，但不冻结不挂起首响钟', () => {
    const d = evaluateOutreach({ light: 'yellow', reviewStatus: 'rejected' });
    expect(d.canOutreach).toBe(false);
    expect(d.freeze).toBe(false);
    expect(d.slaPause).toBe(false);
    expect(d.reason).toContain('背调不通过');
  });
  it('上级审核中（escalated）→ 拦触达，首响计时并行不挂起', () => {
    const d = evaluateOutreach({ light: 'yellow', reviewStatus: 'escalated' });
    expect(d.canOutreach).toBe(false);
    expect(d.freeze).toBe(false);
    expect(d.slaPause).toBe(false);
    expect(d.reason).toContain('上级审核中');
  });
  it('红线优先于改判结论：仍冻结 + 挂起', () => {
    const d = evaluateOutreach({ light: 'red', reviewStatus: 'escalated' });
    expect(d.freeze).toBe(true);
    expect(d.slaPause).toBe(true);
  });
});

describe('分渠道方案', () => {
  it('deepRequired → deep，否则 quick', () => {
    expect(chooseScheme({ isNewCustomer: true, deepRequired: true })).toBe('deep');
    expect(chooseScheme({ isNewCustomer: true, deepRequired: false })).toBe('quick');
  });
});

describe('其他数据源：人工补充取证网址', () => {
  it('只收 http(s) 完整域名，否则给中文原因', () => {
    expect(normalizeSupplementUrl('https://www.acme.com/about')).toEqual({ ok: true, url: 'https://www.acme.com/about' });
    expect(normalizeSupplementUrl('  http://acme.cn  ').ok).toBe(true);
    expect(normalizeSupplementUrl('ftp://acme.com')).toMatchObject({ ok: false, reason: expect.stringContaining('http') });
    expect(normalizeSupplementUrl('acme.com')).toMatchObject({ ok: false, reason: expect.stringContaining('http://') });
    expect(normalizeSupplementUrl('https://localhost')).toMatchObject({ ok: false, reason: expect.stringContaining('顶级域') });
    expect(normalizeSupplementUrl('https://a b.com')).toMatchObject({ ok: false, reason: expect.stringContaining('空格') });
    expect(normalizeSupplementUrl(undefined)).toMatchObject({ ok: false, reason: '网址为空' });
    expect(normalizeSupplementUrl(`https://acme.com/${'x'.repeat(400)}`)).toMatchObject({ ok: false });
  });

  it('取证地启发式：境内后缀 → cn，其余 → sg', () => {
    expect(inferSupplementRegion('https://www.acme.com.cn/about')).toBe('cn');
    expect(inferSupplementRegion('https://acme.cn')).toBe('cn');
    expect(inferSupplementRegion('https://acme.de')).toBe('sg');
    expect(inferSupplementRegion('https://acme.co.uk')).toBe('sg');
    expect(inferSupplementRegion('not a url')).toBe('sg');
  });

  it('整批归一：去重/限条数/非法不静默丢弃', () => {
    const r = normalizeSupplementSources([
      { url: 'https://acme.com', layer: 'entity' },
      { url: 'https://acme.com/' }, // 归一后同址 → 静默去重
      { url: 'https://beian.gov.cn', layer: 'judicial', region: 'cn' },
      { url: 'https://bad', layer: 'nonexistent_layer' },
      '',
      'https://plain-string.com',
    ]);
    expect(r.items.map((s) => s.url)).toEqual(['https://acme.com/', 'https://beian.gov.cn/', 'https://plain-string.com/']);
    expect(r.items[0]).toEqual({ url: 'https://acme.com/', layer: 'entity', region: 'sg' });
    expect(r.items[1]?.region).toBe('cn'); // 显式取证地优先
    expect(r.rejected).toEqual([{ url: 'https://bad', reason: expect.stringContaining('顶级域') }]);
  });

  it('超出单次上限的部分进 rejected', () => {
    const many = Array.from({ length: SUPPLEMENT_URL_MAX + 3 }, (_, i) => ({ url: `https://s${String(i)}.com` }));
    const r = normalizeSupplementSources(many);
    expect(r.items).toHaveLength(SUPPLEMENT_URL_MAX);
    expect(r.rejected).toHaveLength(3);
    expect(r.rejected[0]?.reason).toContain(String(SUPPLEMENT_URL_MAX));
  });

  it('非数组入参与空输入一律归空（不抛错）', () => {
    expect(normalizeSupplementSources(undefined).items).toEqual([]);
    expect(normalizeSupplementSources({ url: 'https://acme.com' }).items).toEqual([]);
  });

  it('补充网址归到指定证据层：只标「待取证」，绝不抹掉未验证事实', () => {
    const evidence: EvidenceItem[] = [
      { layer: 'entity', conclusion: '未查到', source: 'none', observedAt: 'x', verified: false, notFound: true },
      { layer: 'judicial', conclusion: '公开渠道已核', source: 'web_mock', observedAt: 'x', verified: true, notFound: false },
      { layer: 'trade', conclusion: '未查到', source: 'none', observedAt: 'x', verified: false, notFound: true },
    ];
    const out = applySupplementEvidence(evidence, [
      { url: 'https://acme.com', layer: 'entity', region: 'sg' },
      { url: 'https://court.example', layer: 'judicial', region: 'sg' },
      { url: 'https://free.example', layer: null, region: 'cn' },
    ]);
    expect(out[0]?.source).toContain('https://acme.com');
    expect(out[0]?.verified).toBe(false);
    expect(out[1]?.source).toContain('https://court.example');
    expect(out[1]?.verified).toBe(true); // 原本已验证的不降级，但补充网址仍留痕
    expect(out[2]).toEqual(evidence[2]); // 未被提及的层不变（不限层网址不改证据链）
    expect(applySupplementEvidence(evidence, [])).toBe(evidence);
  });

  it('补充渠道标识与已登记数据源渠道不冲突', () => {
    expect(SUPPLEMENT_CHANNEL).toBe('supplement');
  });
});


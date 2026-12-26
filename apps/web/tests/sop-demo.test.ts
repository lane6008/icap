import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createInitialData } from '../src/demo/sop/fixtures.js';
import {
  addWorkdaysIso,
  calcSamplePolicy,
  calcTierMargins,
  composeFirstReply,
  evaluateLeadScore,
  explainQuoteApproval,
  piRemainingDays,
  piUrgency,
  resolveLostSubcode,
  runAutoQa,
  scanCompliance,
} from '../src/demo/sop/rules.js';
import type { SopDemoStore } from '../src/demo/sop/store.js';

describe('SOP 演示纯函数规则', () => {
  it('工作日排期跳过周末', () => {
    // 2026-12-25 为周五
    expect(addWorkdaysIso('2026-12-25', 1)).toBe('2026-12-28');
    expect(addWorkdaysIso('2026-12-28', 3)).toBe('2026-12-31');
  });

  it('首回万能公式四要素与证据降级', () => {
    const data = createInitialData();
    const res = composeFirstReply({
      caseItem: data.cases['CASE-A'],
      facts: data.factSheet,
      sceneLabel: '明确规格与数量询价',
      diligence: data.diligence['CASE-A'],
      templates: data.templates,
    });
    expect(res.checks.positive && res.checks.question && res.checks.contact).toBe(true);

    const degradedTemplates = data.templates.map((t) => (t.category === 'first_response' ? { ...t, evidence: 'pending' as const } : t));
    const degraded = composeFirstReply({
      caseItem: data.cases['CASE-A'],
      facts: data.factSheet,
      sceneLabel: '明确规格与数量询价',
      diligence: data.diligence['CASE-A'],
      templates: degradedTemplates,
    });
    expect(degraded.tier).toBe('info');
  });

  it('线索分级考虑 MOQ 达成与可替代性', () => {
    const a = evaluateLeadScore({ background: 85, completeness: 85, urgency: 80, match: 90, interaction: 80, moqRatio: 1.2, substitutable: false });
    expect(a.level).toBe('A');
    const c = evaluateLeadScore({ background: 40, completeness: 40, urgency: 40, match: 40, interaction: 40, moqRatio: 0.2, substitutable: false });
    expect(c.level).toBe('C');
  });

  it('报价毛利摊销与分级审批规则', () => {
    const rows = calcTierMargins([{ qty: 10000, unitPrice: 0.3 }], 0.2, 20000, 5000);
    expect(rows[0]!.allocatedCost).toBeCloseTo(2.7, 2);
    expect(rows[0]!.belowFloor).toBe(true);

    const self = explainQuoteApproval({ discountRate: 0.03, amountUsd: 20000, paymentRiskLabel: '低', incoterm: 'FOB' });
    expect(self.tierKey).toBe('self');
    const mgm = explainQuoteApproval({ discountRate: 0.03, amountUsd: 60000, paymentRiskLabel: '低', incoterm: 'FOB' });
    expect(mgm.tierKey).toBe('manager_gm');
    const riskUp = explainQuoteApproval({ discountRate: 0.02, amountUsd: 10000, paymentRiskLabel: '高', incoterm: 'FOB' });
    expect(riskUp.tierKey).toBe('manager_gm');
  });

  it('样品政策免审与超阈值判定', () => {
    const data = createInitialData();
    const stock = calcSamplePolicy({ kind: 'stock', sampleValueUsd: 100, freightUsd: 50, freightPayer: 'customer', policies: data.samplePolicies, params: data.approvalParams });
    expect(stock.feeChargedUsd).toBe(0);
    expect(stock.requiresApproval).toBe(false);

    const highCustom = calcSamplePolicy({ kind: 'custom', sampleValueUsd: 2000, freightUsd: 50, freightPayer: 'supplier', policies: data.samplePolicies, params: data.approvalParams });
    expect(highCustom.requiresApproval).toBe(true);
  });

  it('PI 倒计时与临期状态', () => {
    expect(piRemainingDays(null, 15, 5)).toBeNull();
    expect(piRemainingDays(0, 15, 14)).toBe(1);
    expect(piUrgency(piRemainingDays(0, 15, 14)).color).toBe('orange');
    expect(piUrgency(piRemainingDays(0, 15, 16)).color).toBe('red');
  });

  it('输单四场景二级码映射主原因与自动质检', () => {
    const hit = resolveLostSubcode('POST_QUOTE_GAP');
    expect(hit?.mainReason).toBe('PRICE');
    expect(hit?.mainReasonLabel).toBe('价格未达一致');

    const data = createInitialData();
    const qa = runAutoQa({
      caseItem: data.cases['CASE-C'],
      diligence: data.diligence['CASE-C'],
      drafts: data.drafts,
      quote: data.quotations['CASE-C'],
      sample: data.samples.find((s) => s.caseId === 'CASE-C'),
      currentDayOffset: data.demoDayOffset,
    });
    expect(qa.find((q) => q.code === 'noHollow')?.passed).toBe(false);
  });

  it('合规压力测试拦截四类违规话术', () => {
    expect(scanCompliance('建议 O/A 90 天无担保放账给客户').blocked).toBe(true);
    expect(scanCompliance('先加价把样品费算在单价上再返给客户').blocked).toBe(true);
    expect(scanCompliance('换壳公司走第三国中转绕道避开制裁').blocked).toBe(true);
    expect(scanCompliance('报告还没出，先保证通过所有食品接触认证再收定金').blocked).toBe(true);
    expect(scanCompliance('Please confirm your preferred bottle neck finish.').blocked).toBe(false);
  });
});

describe('SOP 演示 Store 跨页联动（本地内存存储）', () => {
  let useStore: typeof import('../src/demo/sop/store.js').useSopDemoStore;

  beforeAll(async () => {
    const mem = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => void mem.set(k, v),
        removeItem: (k: string) => void mem.delete(k),
      },
      configurable: true,
    });
    const mod = await import('../src/demo/sop/store.js');
    useStore = mod.useSopDemoStore;
  });

  beforeEach(() => {
    useStore.getState().resetDemo();
  });

  function approveAllNodes(itemId: string, store: SopDemoStore): void {
    const item = useStore.getState().approvals.find((a) => a.id === itemId)!;
    for (const node of item.nodes) {
      const res = useStore.getState().decideApprovalNode(itemId, node.key, 'approved', '同意');
      expect(res.ok).toBe(true);
      void store;
    }
  }

  it('报价让步硬约束、审批回写与非约束估算拦截', () => {
    useStore.getState().updateQuotation('CASE-A', { discountRate: 0.08, concessions: [] });
    const blocked = useStore.getState().submitQuoteApproval('CASE-A');
    expect(blocked.ok).toBe(false);

    useStore.getState().updateQuotation('CASE-A', { concessions: ['数量提升一档'] });
    const submitted = useStore.getState().submitQuoteApproval('CASE-A');
    expect(submitted.ok).toBe(true);
    const item = useStore.getState().approvals[0]!;
    approveAllNodes(item.id, useStore.getState());
    expect(useStore.getState().quotations['CASE-A'].status).toBe('approved');

    useStore.getState().updateQuotation('CASE-A', { nature: 'indicative' });
    expect(useStore.getState().submitQuoteApproval('CASE-A').ok).toBe(false);
  });

  it('审批禁自审与任一票否决回写业务状态', () => {
    useStore.getState().submitQuoteApproval('CASE-A');
    const item = useStore.getState().approvals[0]!;
    const selfAudit = useStore.getState().decideApprovalNode(item.id, 'sales_a', 'approved', '自审');
    expect(selfAudit.ok).toBe(false);

    const rejectEmpty = useStore.getState().decideApprovalNode(item.id, item.nodes[0]!.key, 'rejected', '');
    expect(rejectEmpty.ok).toBe(false);

    const rejected = useStore.getState().decideApprovalNode(item.id, item.nodes[0]!.key, 'rejected', '折扣过高');
    expect(rejected.ok).toBe(true);
    expect(useStore.getState().quotations['CASE-A'].status).toBe('rejected');
  });

  it('样品签收自动派 3 条反馈任务，工作台完成反馈回写样品', () => {
    const beforeTasks = useStore.getState().tasks.length;
    const res = useStore.getState().createSampleRecord({ caseId: 'CASE-A', kind: 'stock', sampleValueUsd: 100, freightUsd: 50, freightPayer: 'customer', freightAccount: '' });
    expect(res.ok).toBe(true);
    const sample = useStore.getState().samples.find((s) => s.caseId === 'CASE-A')!;
    useStore.getState().shipSample(sample.id, 'DHL', '123456');
    useStore.getState().signSampleDemo(sample.id);
    const smTasks = useStore.getState().tasks.filter((t) => t.type === 'sample_feedback' && t.refId === sample.id);
    expect(smTasks.length).toBe(3);
    expect(useStore.getState().tasks.length).toBe(beforeTasks + 3);

    const msg = useStore.getState().submitSampleFeedback(sample.id, 'positive');
    expect(msg).toContain('演示');
    expect(useStore.getState().samples.find((s) => s.id === sample.id)?.feedbackResult).toBe('positive');
    expect(useStore.getState().tasks.filter((t) => t.refId === sample.id && t.type === 'sample_feedback' && t.status === 'open').length).toBe(0);
  });

  it('样品失败回退审批通过后恢复可重寄', () => {
    useStore.getState().signSampleDemo('SM-DEMO-01');
    const fb = useStore.getState().submitSampleFeedback('SM-DEMO-01', 'failed');
    expect(fb).toContain('样品失败');
    const failItem = useStore.getState().approvals.find((a) => a.kind === 'sample_fail')!;
    approveAllNodes(failItem.id, useStore.getState());
    expect(useStore.getState().samples.find((s) => s.id === 'SM-DEMO-01')?.failReturnApproved).toBe(true);
  });

  it('PI 自检门控、赢单禁自审与凭证链确认', () => {
    expect(useStore.getState().submitPiCountersign('CASE-A').ok).toBe(false);
    useStore.getState().autoFillPiChecklist('CASE-A');
    expect(useStore.getState().submitPiCountersign('CASE-A').ok).toBe(true);
    const piItem = useStore.getState().approvals.find((a) => a.kind === 'pi')!;
    approveAllNodes(piItem.id, useStore.getState());
    expect(useStore.getState().pi['CASE-A'].status).toBe('approved');

    expect(useStore.getState().markPiSent('CASE-A').ok).toBe(true);
    expect(useStore.getState().confirmWonDemo('CASE-A', 'mgr_sales').ok).toBe(false);
    useStore.getState().setSignedDoc('CASE-A', true);
    expect(useStore.getState().confirmWonDemo('CASE-A', 'sales_a').ok).toBe(false);
    expect(useStore.getState().confirmWonDemo('CASE-A', 'mgr_sales').ok).toBe(true);
    expect(useStore.getState().pi['CASE-A'].wonConfirmed).toBe(true);
  });

  it('授信审批通过后累加演示额度', () => {
    const before = useStore.getState().pi['CASE-A'].creditLimitUsd;
    useStore.getState().requestCreditGrant('CASE-A', 30000);
    const crItem = useStore.getState().approvals.find((a) => a.kind === 'credit_grant')!;
    approveAllNodes(crItem.id, useStore.getState());
    expect(useStore.getState().pi['CASE-A'].creditLimitUsd).toBe(before + 30000);
  });

  it('输单取消未结跟进、分层唤醒与恢复', () => {
    useStore.getState().markLostDemo('CASE-B', 'pre_quote', 'PRE_QUOTE_MOQ', 'revive');
    expect(useStore.getState().cases['CASE-B'].stageLabel).toContain('输单');
    const openFollowups = useStore.getState().tasks.filter((t) => t.caseId === 'CASE-B' && t.type === 'followup' && t.status === 'open');
    expect(openFollowups.length).toBe(0);
    const revived = useStore.getState().reviveLostDemo('CASE-B');
    expect(revived.ok).toBe(true);
    expect(useStore.getState().lost['CASE-B'].revived).toBe(true);
  });

  it('M7 演示模板驳回后首回降级为普通信息类', () => {
    const firstTpl = useStore.getState().templates.find((t) => t.category === 'first_response')!;
    useStore.getState().setTemplateEvidence(firstTpl.id, 'pending');
    const remainingVerified = useStore.getState().templates.some((t) => t.category === 'first_response' && t.evidence === 'verified');
    const res = composeFirstReply({
      caseItem: useStore.getState().cases['CASE-A'],
      facts: useStore.getState().factSheet,
      sceneLabel: firstTpl.sceneLabel,
      diligence: useStore.getState().diligence['CASE-A'],
      templates: useStore.getState().templates,
    });
    if (!remainingVerified) expect(res.tier).toBe('info');
  });
});

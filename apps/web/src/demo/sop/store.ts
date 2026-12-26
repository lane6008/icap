// SOP 演示前端数据总线（Zustand + localStorage 持久化）。
// 铁律：本 store 只改浏览器本地演示状态，绝不调用任何真实写接口。
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { createInitialData } from './fixtures.js';
import {
  calcSamplePolicy,
  composeMoqAlternatives,
  composePlaybookDraft,
  demoIsoFromOffset,
  explainQuoteApproval,
  addDaysIso,
  addWorkdaysIso,
  piRemainingDays,
  resolveLostSubcode,
} from './rules.js';
import { SAMPLE_KIND_LABELS } from './labels.js';
import type {
  Archetype,
  ApprovalItemDemo,
  ApprovalNode,
  ApprovalParamsDemo,
  CaseId,
  DraftDemo,
  FactSheet,
  LostRecord,
  PiDemo,
  ProfileData,
  QuotationDemo,
  RhythmParamsDemo,
  SampleDemo,
  SamplePolicyRule,
  SopDemoData,
  TemplateItem,
} from './types.js';

const STORAGE_VERSION = 1;
const STORAGE_NAME = 'icap_sop_demo_v1';

let seq = 1;
function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

function personNameOf(key: string): string {
  const map: Record<string, string> = {
    sales_a: '林晓（销售专员）',
    sup_a: '周敏（销售主管）',
    mgr_sales: '王强（销售部经理）',
    fin_li: '陈静（财务主管）',
    leg_zhao: '赵宁（法务经理）',
    prd_sun: '孙杰（产品经理）',
    gm_qian: '钱峰（总经理）',
  };
  return map[key] ?? '周敏（销售主管）';
}

function makeNodes(rolePersonKeys: string[]): ApprovalNode[] {
  return rolePersonKeys.map((personKey) => {
    const full = personNameOf(personKey);
    const roleLabel = full.replace(/.*（(.*)）/, '$1');
    return { key: personKey, roleKey: personKey, roleLabel, signerName: full, status: 'pending', opinion: '' };
  });
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export interface SopDemoActions {
  resetDemo: () => void;
  fastForwardDays: (days: number) => void;
  setActiveApproverKey: (key: string) => void;
  // WP-03 背调
  setArchetype: (caseId: CaseId, archetype: Archetype) => void;
  toggleQuestion: (caseId: CaseId, questionId: string, field: 'resolved' | 'inFirstReply') => void;
  applyRestrictedRelease: (caseId: CaseId) => { ok: boolean; message: string };
  toggleRestrictedFlag: (caseId: CaseId) => void;
  // WP-05 草稿与审定
  saveDraft: (draft: DraftDemo) => void;
  submitDraftReview: (draftId: string) => void;
  decideDraft: (draftId: string, approved: boolean, reviewerLabel: string) => void;
  sendDraftDemo: (draftId: string) => { ok: boolean; message: string };
  sendAutoReceiptDemo: (caseId: CaseId, body: string, sceneLabel: string) => void;
  simulateCustomerReply: (caseId: CaseId) => void;
  // WP-06 / WP-07 十连环与画像
  saveProfile: (caseId: CaseId, profile: ProfileData) => void;
  sendPlaybookStepDemo: (caseId: CaseId, stepIndex: number) => { ok: boolean; message: string };
  resumePlaybook: (caseId: CaseId) => void;
  // WP-02 MOQ 替代
  sendMoqAlternativeDemo: (caseId: CaseId, optionKey: string) => void;
  acceptMoqAlternativeDemo: (caseId: CaseId) => void;
  // WP-08/09/10/11 报价
  updateQuotation: (caseId: CaseId, patch: Partial<QuotationDemo>) => void;
  submitQuoteApproval: (caseId: CaseId) => { ok: boolean; message: string };
  requestQuoteExtend: (caseId: CaseId, extraDays: number) => { ok: boolean; message: string };
  requestPriceTermCountersign: (caseId: CaseId) => { ok: boolean; message: string };
  // WP-12/13 样品
  updateSamplePolicy: (kind: SamplePolicyRule['kind'], patch: Partial<SamplePolicyRule>) => void;
  createSampleRecord: (input: {
    caseId: CaseId;
    kind: SampleDemo['kind'];
    sampleValueUsd: number;
    freightUsd: number;
    freightPayer: SampleDemo['freightPayer'];
    freightAccount: string;
  }) => { ok: boolean; message: string };
  updateSample: (id: string, patch: Partial<SampleDemo>) => void;
  shipSample: (id: string, carrier: string, trackingNo: string) => { ok: boolean; message: string };
  advanceSampleTransit: (id: string) => void;
  signSampleDemo: (id: string) => void;
  submitSampleFeedback: (id: string, result: 'positive' | 'neutral' | 'failed', taskId?: string) => string;
  confirmPresample: (id: string) => void;
  // WP-14/15/16/17 PI 与赢单边界
  togglePiChecklist: (caseId: CaseId, key: string, checked: boolean) => void;
  autoFillPiChecklist: (caseId: CaseId) => void;
  submitPiCountersign: (caseId: CaseId) => { ok: boolean; message: string };
  markPiSent: (caseId: CaseId) => { ok: boolean; message: string };
  recordPiRemind: (caseId: CaseId) => void;
  setSignedDoc: (caseId: CaseId, uploaded: boolean) => void;
  confirmWonDemo: (caseId: CaseId, actorKey: string) => { ok: boolean; message: string };
  requestCreditGrant: (caseId: CaseId, amountUsd: number) => { ok: boolean; message: string };
  setErpState: (caseId: CaseId, patch: Partial<PiDemo['erp']>) => void;
  createRepeatInquiryDemo: (caseId: CaseId) => void;
  // WP-18/19 输单与唤醒
  markLostDemo: (caseId: CaseId, scene: string, subcode: string, wakeTier: 'revive' | 'passive') => void;
  reviveLostDemo: (caseId: CaseId) => { ok: boolean; message: string };
  // 任务与质检
  completeTask: (taskId: string, note?: string) => void;
  dispatchWarningTask: (caseId: CaseId, title: string, detail: string) => void;
  saveManualQa: (caseId: CaseId, scores: { professionalism: number; empathy: number; drive: number; compliance: number }) => void;
  // WP-20 知识与参数
  updateFactSheet: (patch: Partial<FactSheet>) => void;
  setTemplateEvidence: (templateId: string, evidence: TemplateItem['evidence']) => void;
  updateApprovalParams: (patch: Partial<ApprovalParamsDemo>) => void;
  updateRhythm: (patch: Partial<RhythmParamsDemo>) => void;
  runComplianceDemo: (text: string, blockedInfo: { ruleLabel: string; suggestion: string } | null) => void;
  // 审批中心统一裁决
  decideApprovalNode: (approvalId: string, personKey: string, decision: 'approved' | 'rejected', opinion: string) => { ok: boolean; message: string };
}

export type SopDemoStore = SopDemoData & SopDemoActions;

function applyApprovalOutcome(data: SopDemoData, item: ApprovalItemDemo): SopDemoData {
  const next = { ...data };
  if (item.kind === 'quote_tier' && item.refId) {
    const cid = item.refId as CaseId;
    next.quotations = { ...next.quotations, [cid]: { ...next.quotations[cid], status: item.status === 'approved' ? 'approved' : 'rejected' } };
  }
  if ((item.kind === 'quote_extend' || item.kind === 'price_term') && item.refId) {
    const cid = item.refId as CaseId;
    const q = next.quotations[cid];
    const extraApplications = q.extraApplications.map((e) => (e.kind === item.kind && e.statusLabel === '审批中' ? { ...e, statusLabel: item.status === 'approved' ? '已通过' : '已驳回' } : e));
    next.quotations = {
      ...next.quotations,
      [cid]: { ...q, validityDays: item.kind === 'quote_extend' && item.status === 'approved' && item.metaValue ? q.validityDays + item.metaValue : q.validityDays, extraApplications },
    };
  }
  if (item.kind === 'sample_cost' && item.refId) {
    next.samples = next.samples.map((s) =>
      s.id === item.refId ? { ...s, status: item.status === 'approved' ? 'ready_to_ship' : 'draft' } : s,
    );
  }
  if (item.kind === 'sample_fail' && item.refId) {
    next.samples = next.samples.map((s) =>
      s.id === item.refId && item.status === 'approved' ? { ...s, failReturnApproved: true, status: 'ready_to_ship' } : s,
    );
  }
  if (item.kind === 'credit_grant' && item.refId && item.metaValue && item.status === 'approved') {
    const cid = item.refId as CaseId;
    next.pi = { ...next.pi, [cid]: { ...next.pi[cid], creditLimitUsd: next.pi[cid].creditLimitUsd + item.metaValue } };
  }
  if (item.kind === 'pi' && item.refId) {
    const cid = item.refId as CaseId;
    next.pi = { ...next.pi, [cid]: { ...next.pi[cid], status: item.status === 'approved' ? 'approved' : 'rejected' } };
  }
  if (item.kind === 'restricted_release' && item.refId) {
    const cid = item.refId as CaseId;
    if (item.status === 'approved') {
      next.diligence = { ...next.diligence, [cid]: { ...next.diligence[cid], releasedNonRedline: true, lampLabel: '受限复核已放行·非红线（演示）' } };
    }
  }
  return next;
}

export const useSopDemoStore = create<SopDemoStore>()(
  persist(
    (set, get) => {
      const mutateData = (fn: (draft: SopDemoData) => SopDemoData): void => {
        const state = get();
        const snapshot: SopDemoData = {
          demoDayOffset: state.demoDayOffset,
          factSheet: state.factSheet,
          templates: state.templates,
          cases: state.cases,
          diligence: state.diligence,
          drafts: state.drafts,
          quotations: state.quotations,
          samplePolicies: state.samplePolicies,
          samples: state.samples,
          pi: state.pi,
          lost: state.lost,
          tasks: state.tasks,
          approvals: state.approvals,
          approvalParams: state.approvalParams,
          rhythm: state.rhythm,
          complianceLogs: state.complianceLogs,
          manualQaScores: state.manualQaScores,
          activeApproverKey: state.activeApproverKey,
        };
        set(fn(clone(snapshot)));
      };

      const pushApproval = (item: ApprovalItemDemo): void => {
        mutateData((d) => ({ ...d, approvals: [item, ...d.approvals] }));
      };

      return {
        ...createInitialData(),

        resetDemo: () => set(createInitialData()),
        fastForwardDays: (days) => {
          mutateData((d) => {
            const nextOffset = d.demoDayOffset + days;
            let tasks = d.tasks;
            for (const cid of ['CASE-A', 'CASE-B', 'CASE-C'] as CaseId[]) {
              const pi = d.pi[cid];
              const rem = piRemainingDays(pi.sentDayOffset, pi.validityDays, nextOffset);
              if (pi.sentDayOffset !== null && !pi.wonConfirmed && rem !== null && rem <= 3) {
                const taskId = `TASK-PI-${cid}-${nextOffset}`;
                if (!tasks.some((t) => t.id === taskId || (t.type === 'pi_remind' && t.caseId === cid && t.status === 'open'))) {
                  tasks = [
                    {
                      id: taskId,
                      type: 'pi_remind',
                      title: `${d.cases[cid].customerName}：PI ${pi.number} 有效期提醒（剩余 ${rem} 天）`,
                      caseId: cid,
                      dueIso: demoIsoFromOffset(nextOffset),
                      status: 'open',
                      detail: 'PI 即将到期，请确认客户回签进度或发送客观催款提醒。',
                      refId: cid,
                    },
                    ...tasks,
                  ];
                }
              }
            }
            return { ...d, demoDayOffset: nextOffset, tasks };
          });
        },
        setActiveApproverKey: (key) => set({ activeApproverKey: key }),

        setArchetype: (caseId, archetype) =>
          mutateData((d) => ({ ...d, diligence: { ...d.diligence, [caseId]: { ...d.diligence[caseId], archetype } } })),

        toggleQuestion: (caseId, questionId, field) =>
          mutateData((d) => {
            const cur = d.diligence[caseId];
            return {
              ...d,
              diligence: {
                ...d.diligence,
                [caseId]: { ...cur, openQuestions: cur.openQuestions.map((q) => (q.id === questionId ? { ...q, [field]: !q[field] } : q)) },
              },
            };
          }),

        toggleRestrictedFlag: (caseId) =>
          mutateData((d) => {
            const cur = d.diligence[caseId];
            const nextFlag = !cur.restrictedNonRedline;
            return { ...d, diligence: { ...d.diligence, [caseId]: { ...cur, restrictedNonRedline: nextFlag, lampLabel: nextFlag ? '非红线受限复核中（演示）' : '绿灯·可开发（演示）', releasedNonRedline: false } } };
          }),

        applyRestrictedRelease: (caseId) => {
          const d = get();
          const dil = d.diligence[caseId];
          if (!dil.restrictedNonRedline) return { ok: false, message: '本案例未处于非红线受限状态。注意：制裁/禁运红线永远不可例外放行。' };
          const item: ApprovalItemDemo = {
            id: nextId('AP-RST'),
            kind: 'restricted_release',
            title: `${d.cases[caseId].customerName} · 非红线受限复核例外放行`,
            caseLabel: d.cases[caseId].title,
            submitterKey: 'sales_a',
            submitterName: personNameOf('sales_a'),
            summary: '业务坚持开发非红线灰名单冻结客户，申请例外放行（制裁/出口管制红线不适用）',
            concessionSummary: '',
            status: 'pending',
            dayOffset: d.demoDayOffset,
            nodes: makeNodes(['sup_a', 'fin_li']),
            refId: caseId,
          };
          pushApproval(item);
          return { ok: true, message: '已发起「受限对象例外放行」演示审批，请到演示审批中心处置。' };
        },

        saveDraft: (draft) =>
          mutateData((d) => {
            const exists = d.drafts.some((x) => x.id === draft.id);
            return { ...d, drafts: exists ? d.drafts.map((x) => (x.id === draft.id ? draft : x)) : [draft, ...d.drafts] };
          }),

        submitDraftReview: (draftId) =>
          mutateData((d) => ({ ...d, drafts: d.drafts.map((x) => (x.id === draftId ? { ...x, status: 'pending' } : x)) })),

        decideDraft: (draftId, approved, reviewerLabel) =>
          mutateData((d) => ({
            ...d,
            drafts: d.drafts.map((x) => (x.id === draftId ? { ...x, status: approved ? 'approved' : 'rejected', reviewerLabel } : x)),
          })),

        sendDraftDemo: (draftId) => {
          const d = get();
          const dr = d.drafts.find((x) => x.id === draftId);
          if (!dr) return { ok: false, message: '未找到该演示草稿' };
          if (dr.status !== 'approved' && dr.status !== 'draft') return { ok: false, message: '仅「审定已通过」或「草稿」可演示发送' };
          mutateData((cur) => {
            const c = cur.cases[dr.caseId];
            const nextCase = { ...c, lastActiveDayOffset: cur.demoDayOffset };
            if (dr.kindLabel === '首响' || dr.kindLabel === 'MOQ 替代方案') {
              nextCase.firstResponseSent = true;
              nextCase.slaActive = false;
            }
            const tasks = cur.tasks.map((t) => (t.caseId === dr.caseId && t.type === 'followup' && t.status === 'open' ? { ...t, status: 'done' as const } : t));
            return { ...cur, drafts: cur.drafts.map((x) => (x.id === draftId ? { ...x, status: 'sent' } : x)), cases: { ...cur.cases, [dr.caseId]: nextCase }, tasks };
          });
          return { ok: true, message: '演示发送成功（未调用真实发送接口，未触达任何外部通道）。' };
        },

        sendAutoReceiptDemo: (caseId, body, sceneLabel) =>
          mutateData((d) => ({
            ...d,
            drafts: [
              {
                id: nextId('DR-RC'),
                caseId,
                kindLabel: '非正式自动回执',
                sceneLabel,
                subject: `Auto-reply: ${d.cases[caseId].product}`,
                body,
                tier: 'info',
                status: 'sent',
                evidenceNote: '非正式回执（不计首响 SLA）',
              },
              ...d.drafts,
            ],
            cases: { ...d.cases, [caseId]: { ...d.cases[caseId] } },
          })),

        simulateCustomerReply: (caseId) =>
          mutateData((d) => {
            const c = d.cases[caseId];
            return {
              ...d,
              cases: {
                ...d.cases,
                [caseId]: {
                  ...c,
                  firstResponseSent: true,
                  slaActive: false,
                  linkEstablished: true,
                  linkDayOffset: c.linkDayOffset ?? d.demoDayOffset,
                  playbookPaused: true,
                  pauseReason: '客户已回复·已建立双向链接，十连环自动暂停',
                  stageLabel: 'S5 商机跟进（已建立链接）',
                  lastActiveDayOffset: d.demoDayOffset,
                },
              },
              tasks: d.tasks.map((t) =>
                t.caseId === caseId && t.type === 'followup' && t.status === 'open'
                  ? { ...t, status: 'done', detail: `${t.detail}（客户已回复，自动核销）` }
                  : t,
              ),
            };
          }),

        saveProfile: (caseId, profile) =>
          mutateData((d) => ({
            ...d,
            cases: { ...d.cases, [caseId]: { ...d.cases[caseId], profile: { ...profile, confirmed: true }, lastActiveDayOffset: d.demoDayOffset } },
          })),

        sendPlaybookStepDemo: (caseId, stepIndex) => {
          const d = get();
          const c = d.cases[caseId];
          if (c.playbookPaused) return { ok: false, message: `十连环已暂停：${c.pauseReason || '客户已建立链接'}，如需继续请先恢复或走常规跟进。` };
          const gaps = d.rhythm.stepGapsWorkdays;
          const gapDays = gaps[Math.min(stepIndex, gaps.length - 1)] ?? 3;
          const draftResult = composePlaybookDraft({
            stepIndex,
            stepLabel: `十连环第 ${stepIndex + 1} 步`,
            caseItem: c,
            facts: d.factSheet,
            templates: d.templates,
          });
          const dueIso = addWorkdaysIso(demoIsoFromOffset(d.demoDayOffset), gapDays);
          mutateData((cur) => {
            const taskId = `TASK-PB-${caseId}`;
            const nextTasks = cur.tasks.filter((t) => t.id !== taskId);
            const remainingSteps = stepIndex + 1 < 8;
            const nextTasksFinal = remainingSteps
              ? [
                  {
                    id: taskId,
                    type: 'followup',
                    title: `${cur.cases[caseId].customerName}：十连环第 ${stepIndex + 2} 步跟进`,
                    caseId,
                    dueIso,
                    status: 'open' as const,
                    detail: `按前密后疏节奏间隔 ${gapDays} 个工作日推进下一价值触点。`,
                  },
                  ...nextTasks,
                ]
              : nextTasks;
            return {
              ...cur,
              drafts: [{ id: nextId('DR-PB'), caseId, kindLabel: '十连环跟进', sceneLabel: `十连环第 ${stepIndex + 1} 步`, subject: draftResult.subject, body: draftResult.body, tier: draftResult.tier, status: 'sent', evidenceNote: draftResult.evidenceNote, templateId: draftResult.templateId }, ...cur.drafts],
              cases: {
                ...cur.cases,
                [caseId]: {
                  ...cur.cases[caseId],
                  playbookStep: Math.min(stepIndex + 1, 8),
                  firstResponseSent: true,
                  slaActive: false,
                  playbookLogs: [...cur.cases[caseId].playbookLogs, { stepIndex, dayOffset: cur.demoDayOffset, actionLabel: `已演示发送第 ${stepIndex + 1} 触` }],
                  lastActiveDayOffset: cur.demoDayOffset,
                },
              },
              tasks: nextTasksFinal,
            };
          });
          return { ok: true, message: `第 ${stepIndex + 1} 触已演示发送，下一步任务已同步到销售工作台（演示任务池）。` };
        },

        resumePlaybook: (caseId) =>
          mutateData((d) => ({
            ...d,
            cases: { ...d.cases, [caseId]: { ...d.cases[caseId], playbookPaused: false, pauseReason: '' } },
          })),

        sendMoqAlternativeDemo: (caseId, optionKey) =>
          mutateData((d) => {
            const c = d.cases[caseId];
            const opt = composeMoqAlternatives(c, d.factSheet).find((o) => o.key === optionKey) ?? composeMoqAlternatives(c, d.factSheet)[0]!;
            return {
              ...d,
              drafts: [{ id: nextId('DR-MOQ'), caseId, kindLabel: 'MOQ 替代方案', sceneLabel: opt.title, subject: `Alternative proposal for ${c.product}`, body: opt.body, tier: 'info', status: 'sent', evidenceNote: '引用已验证 MOQ 替代模板（演示）' }, ...d.drafts],
              cases: { ...d.cases, [caseId]: { ...c, firstResponseSent: true, slaActive: false, lastActiveDayOffset: d.demoDayOffset } },
            };
          }),

        acceptMoqAlternativeDemo: (caseId) =>
          mutateData((d) => ({
            ...d,
            cases: {
              ...d.cases,
              [caseId]: { ...d.cases[caseId], moqAccepted: true, level: 'B', levelScore: Math.max(d.cases[caseId].levelScore, 68), stageLabel: 'S5 商机跟进（已接受现货替代）', linkEstablished: true, linkDayOffset: d.demoDayOffset, playbookPaused: true, pauseReason: '客户接受替代方案并建立双向链接' },
            },
          })),

        updateQuotation: (caseId, patch) =>
          mutateData((d) => {
            const cur = d.quotations[caseId];
            const merged = { ...cur, ...patch };
            const tier = merged.tiers[merged.selectedTierIndex] ?? merged.tiers[0]!;
            merged.amountUsd = Math.round(tier.unitPrice * tier.qty * (1 - merged.discountRate) * 100) / 100;
            return { ...d, quotations: { ...d.quotations, [caseId]: merged } };
          }),

        submitQuoteApproval: (caseId) => {
          const d = get();
          const q = d.quotations[caseId];
          const explain = explainQuoteApproval({ discountRate: q.discountRate, amountUsd: q.amountUsd, paymentRiskLabel: q.paymentRiskLabel, incoterm: q.incoterm });
          if (q.discountRate > 0.05 && q.concessions.length === 0 && d.approvalParams.concessionHardBlock) {
            return { ok: false, message: '折扣超过 5% 须至少填写一项「让步交换条件」（当前为硬约束演示参数，可在 M6-09 演示参数卡关闭硬约束）。' };
          }
          if (q.nature === 'indicative') {
            return { ok: false, message: '当前报价性质为「非约束估算」，不能提交正式报价审批。请先切换为「正式报价」。' };
          }
          const personChain = explain.tierKey === 'self' ? ['fin_li'] : explain.tierKey === 'supervisor' ? ['sup_a', 'fin_li'] : ['mgr_sales', 'gm_qian', 'fin_li'];
          const item: ApprovalItemDemo = {
            id: nextId('AP-QT'),
            kind: 'quote_tier',
            title: `${d.cases[caseId].customerName} · 报价单折扣审批（${explain.tierLabel}）`,
            caseLabel: d.cases[caseId].title,
            submitterKey: 'sales_a',
            submitterName: personNameOf('sales_a'),
            summary: `报价总额 ${q.amountUsd.toLocaleString('en-US')} 美元，申请折扣 ${(q.discountRate * 100).toFixed(1)}%，贸易条款 ${q.incoterm}，付款条件 ${q.paymentTerm === 'oa30' ? 'O/A 赊销 30 天' : q.paymentTerm.toUpperCase()}`,
            concessionSummary: q.concessions.length > 0 ? `${q.concessions.join('；')}${q.concessionNote ? `（${q.concessionNote}）` : ''}` : '未填写让步交换条件',
            status: 'pending',
            dayOffset: d.demoDayOffset,
            nodes: makeNodes(personChain),
            refId: caseId,
          };
          mutateData((cur) => {
            const withQuote = { ...cur, quotations: { ...cur.quotations, [caseId]: { ...cur.quotations[caseId], status: 'pending' } } };
            return { ...withQuote, approvals: [item, ...withQuote.approvals] };
          });
          return { ok: true, message: `已提交演示报价审批（${explain.tierLabel}），可到 M1-04 或本页「演示审批中心」处理。` };
        },

        requestQuoteExtend: (caseId, extraDays) => {
          const d = get();
          const item: ApprovalItemDemo = {
            id: nextId('AP-EXT'),
            kind: 'quote_extend',
            title: `${d.cases[caseId].customerName} · 报价延期特批（延长 ${extraDays} 天）`,
            caseLabel: d.cases[caseId].title,
            submitterKey: 'sales_a',
            submitterName: personNameOf('sales_a'),
            summary: `申请在原有效期基础上延长 ${extraDays} 天（免审延期上限参数：${d.approvalParams.quoteExtendFreeDays} 天；历史已批版本不覆盖）`,
            concessionSummary: '另起新版本，不覆盖历史版本',
            status: 'pending',
            dayOffset: d.demoDayOffset,
            nodes: makeNodes(['sup_a']),
            refId: caseId,
            metaValue: extraDays,
          };
          mutateData((cur) => {
            const q = cur.quotations[caseId];
            if (extraDays <= cur.approvalParams.quoteExtendFreeDays) {
              return { ...cur, quotations: { ...cur.quotations, [caseId]: { ...q, validityDays: q.validityDays + extraDays, extraApplications: [{ kind: 'quote_extend', summary: `延期 ${extraDays} 天在免审额度内自动生效`, statusLabel: '已通过' }, ...q.extraApplications] } } };
            }
            return { ...cur, approvals: [item, ...cur.approvals], quotations: { ...cur.quotations, [caseId]: { ...q, extraApplications: [{ kind: 'quote_extend', summary: `申请延期 ${extraDays} 天`, statusLabel: '审批中' }, ...q.extraApplications] } } };
          });
          return { ok: extraDays <= d.approvalParams.quoteExtendFreeDays, message: extraDays <= d.approvalParams.quoteExtendFreeDays ? `延期 ${extraDays} 天在免审参数内，已自动演示生效。` : `延期超过免审天数，已发起「报价延期特批」演示审批。` };
        },

        requestPriceTermCountersign: (caseId) => {
          const d = get();
          const q = d.quotations[caseId];
          const need = q.fxDeviationPct > d.approvalParams.fxDeviationThresholdPct || q.incoterm !== 'FOB';
          if (!need) return { ok: false, message: `当前汇率偏差 ${q.fxDeviationPct}% 未超阈值（${d.approvalParams.fxDeviationThresholdPct}%）且贸易条款为 FOB，无需触发条款会签。可调高汇率偏差再试。` };
          const item: ApprovalItemDemo = {
            id: nextId('AP-PT'),
            kind: 'price_term',
            title: `${d.cases[caseId].customerName} · 汇率与贸易条款变更会签`,
            caseLabel: d.cases[caseId].title,
            submitterKey: 'sales_a',
            submitterName: personNameOf('sales_a'),
            summary: `贸易条款 ${q.incoterm}，当前汇率偏差 ${q.fxDeviationPct}%（触发阈值 ${d.approvalParams.fxDeviationThresholdPct}%），需财务并行会签`,
            concessionSummary: '',
            status: 'pending',
            dayOffset: d.demoDayOffset,
            nodes: makeNodes(['fin_li', 'prd_sun']),
            refId: caseId,
          };
          mutateData((cur) => {
            const qq = cur.quotations[caseId];
            return { ...cur, approvals: [item, ...cur.approvals], quotations: { ...cur.quotations, [caseId]: { ...qq, extraApplications: [{ kind: 'price_term', summary: `汇率偏差 ${qq.fxDeviationPct}% / ${qq.incoterm} 条款会签`, statusLabel: '审批中' }, ...qq.extraApplications] } } };
          });
          return { ok: true, message: '已触发「汇率与贸易条款变更会签」演示审批。' };
        },

        updateSamplePolicy: (kind, patch) =>
          mutateData((d) => ({ ...d, samplePolicies: d.samplePolicies.map((p) => (p.kind === kind ? { ...p, ...patch } : p)) })),

        createSampleRecord: (input) => {
          const d = get();
          const policy = d.samplePolicies.find((p) => p.kind === input.kind);
          const calc = calcSamplePolicy({ ...input, policies: d.samplePolicies, params: d.approvalParams });
          const id = nextId('SM');
          const rec: SampleDemo = {
            id,
            caseId: input.caseId,
            kind: input.kind,
            sampleValueUsd: input.sampleValueUsd,
            feeChargedUsd: calc.feeChargedUsd,
            freightUsd: input.freightUsd,
            freightPayer: input.freightPayer,
            freightAccount: input.freightAccount,
            offsetText: policy?.offsetText ?? '',
            status: calc.requiresApproval ? 'pending_fee' : 'ready_to_ship',
            carrier: '',
            trackingNo: '',
            timeline: [{ dayOffset: d.demoDayOffset, text: `登记寄样申请：${calc.reason}` }],
            signedDayOffset: null,
            feedbackPlan: [],
            feedbackResult: 'none',
            presampleConfirmed: false,
            failReturnApproved: false,
          };
          mutateData((cur) => ({ ...cur, samples: [rec, ...cur.samples] }));
          if (calc.requiresApproval) {
            pushApproval({
              id: nextId('AP-SM'),
              kind: 'sample_cost',
              title: `${d.cases[input.caseId].customerName} · ${SAMPLE_KIND_LABELS[input.kind]}费用审批`,
              caseLabel: d.cases[input.caseId].title,
              submitterKey: 'sales_a',
              submitterName: personNameOf('sales_a'),
              summary: calc.reason,
              concessionSummary: policy ? `大货抵扣约定：${policy.offsetText}` : '',
              status: 'pending',
              dayOffset: d.demoDayOffset,
              nodes: makeNodes(['sup_a']),
              refId: id,
            });
          }
          return { ok: true, message: calc.requiresApproval ? '样品申请已登记，因超免审额度已自动发起样品费用演示审批。' : '样品申请已登记，费用在免审额度内，可直接录入快递单号寄出。' };
        },

        updateSample: (id, patch) => mutateData((d) => ({ ...d, samples: d.samples.map((s) => (s.id === id ? { ...s, ...patch } : s)) })),

        shipSample: (id, carrier, trackingNo) => {
          const target = get().samples.find((s) => s.id === id);
          if (!target) return { ok: false, message: '未找到样品记录' };
          if (target.status !== 'ready_to_ship') return { ok: false, message: '样品费尚未通过审批或已发出，当前状态不可寄出' };
          mutateData((d) => ({
            ...d,
            samples: d.samples.map((s) => (s.id === id ? { ...s, status: 'shipped', carrier, trackingNo, timeline: [...s.timeline, { dayOffset: d.demoDayOffset, text: `已寄出（${carrier}，单号 ${trackingNo}）` }] } : s)),
          }));
          return { ok: true, message: '已录入快递单号并标记寄出（演示物流轨迹已生成）' };
        },

        advanceSampleTransit: (id) =>
          mutateData((d) => ({
            ...d,
            samples: d.samples.map((s) => {
              if (s.id !== id || s.status === 'signed' || s.status === 'draft' || s.status === 'pending_fee') return s;
              const nextStatus = s.status === 'shipped' ? 'in_transit' : s.status;
              const texts = ['包裹已到达起运港分拨中心', '国际干线运输中', '已到达目的国清关口岸', '目的国派送中'];
              const text = texts[Math.min(s.timeline.length - 1, texts.length - 1)] ?? '物流轨迹更新';
              return { ...s, status: nextStatus, timeline: [...s.timeline, { dayOffset: d.demoDayOffset, text: `${text}（演示轨迹）` }] };
            }),
          })),

        signSampleDemo: (id) =>
          mutateData((d) => {
            const baseIso = demoIsoFromOffset(d.demoDayOffset);
            let newTasks = d.tasks;
            const samples = d.samples.map((s) => {
              if (s.id !== id || s.status === 'signed') return s;
              const plan = [3, 7, 20].map((n) => ({ label: `签收后第 ${n} 个工作日测试反馈`, dueIso: addWorkdaysIso(baseIso, n), done: false }));
              for (const p of plan) {
                newTasks = [{ id: nextId('TASK-SM'), type: 'sample_feedback', title: `${d.cases[s.caseId].customerName}：${p.label}`, caseId: s.caseId, dueIso: p.dueIso, status: 'open', detail: `样品编号 ${s.id}（${SAMPLE_KIND_LABELS[s.kind]}），签收日起算 3/7/20 工作日节点。`, refId: s.id }, ...newTasks];
              }
              return { ...s, status: 'signed' as const, signedDayOffset: d.demoDayOffset, feedbackPlan: plan, timeline: [...s.timeline, { dayOffset: d.demoDayOffset, text: '客户已签收样品（演示），已自动生成 3/7/20 工作日反馈任务' }] };
            });
            return { ...d, samples, tasks: newTasks };
          }),

        submitSampleFeedback: (id, result, taskId) => {
          const d = get();
          const target = d.samples.find((s) => s.id === id);
          if (!target) return '未找到样品记录';
          const needFailApproval = result === 'failed' && (d.approvalParams.sampleFailReviewAll || target.kind === 'custom');
          mutateData((cur) => ({
            ...cur,
            samples: cur.samples.map((s) => (s.id === id ? { ...s, feedbackResult: result, feedbackPlan: s.feedbackPlan.map((p, idx) => (idx === 0 ? { ...p, done: true } : p)) } : s)),
            tasks: cur.tasks.map((t) => {
              if (taskId && t.id === taskId) return { ...t, status: 'done' as const };
              if (!taskId && t.refId === id && t.type === 'sample_feedback' && t.status === 'open') return { ...t, status: 'done' as const };
              return t;
            }),
          }));
          if (needFailApproval) {
            pushApproval({
              id: nextId('AP-SF'),
              kind: 'sample_fail',
              title: `${d.cases[target.caseId].customerName} · 样品测试失败退回重报价确认`,
              caseLabel: d.cases[target.caseId].title,
              submitterKey: 'sales_a',
              submitterName: personNameOf('sales_a'),
              summary: '客户样品测试反馈失败，申请 S7→S6 回退重新报价（保留历史样品记录，不删除）',
              concessionSummary: '',
              status: 'pending',
              dayOffset: get().demoDayOffset,
              nodes: makeNodes(['sup_a']),
              refId: id,
            });
            return '反馈已保存；因测试失败且命中回退复核参数，已发起「样品失败回退确认」演示审批，审批通过后样品可重新寄出。';
          }
          return '测试反馈已保存并核销对应工作台任务（演示）';
        },

        confirmPresample: (id) =>
          mutateData((d) => ({ ...d, samples: d.samples.map((s) => (s.id === id ? { ...s, presampleConfirmed: true } : s)) })),

        togglePiChecklist: (caseId, key, checked) =>
          mutateData((d) => ({ ...d, pi: { ...d.pi, [caseId]: { ...d.pi[caseId], checklist: { ...d.pi[caseId].checklist, [key]: checked } } } })),

        autoFillPiChecklist: (caseId) =>
          mutateData((d) => {
            const keys = ['spec', 'price', 'incoterm', 'payment', 'leadtime', 'validity', 'bank', 'customer'];
            const checklist: Record<string, boolean> = {};
            keys.forEach((k) => (checklist[k] = true));
            return { ...d, pi: { ...d.pi, [caseId]: { ...d.pi[caseId], checklist } } };
          }),

        submitPiCountersign: (caseId) => {
          const d = get();
          const pi = d.pi[caseId];
          const keys = ['spec', 'price', 'incoterm', 'payment', 'leadtime', 'validity', 'bank', 'customer'];
          const missing = keys.filter((k) => !pi.checklist[k]).length;
          if (missing > 0) return { ok: false, message: `PI 自检清单还有 ${missing} 项未勾选确认，请补全后再提交会签。` };
          const item: ApprovalItemDemo = {
            id: nextId('AP-PI'),
            kind: 'pi',
            title: `${d.cases[caseId].customerName} · PI 四方并行会签（${pi.number}）`,
            caseLabel: d.cases[caseId].title,
            submitterKey: 'sales_a',
            submitterName: personNameOf('sales_a'),
            summary: `PI 单号 ${pi.number}，付款条件 ${paymentLabelOf(pi.paymentTerm)}，有效期 ${pi.validityDays} 天；四方并行全部放行生效、任一否决整单驳回`,
            concessionSummary: '',
            status: 'pending',
            dayOffset: d.demoDayOffset,
            nodes: makeNodes(['fin_li', 'leg_zhao', 'prd_sun', 'gm_qian']),
            refId: caseId,
          };
          mutateData((cur) => ({ ...cur, pi: { ...cur.pi, [caseId]: { ...pi, status: 'pending' } }, approvals: [item, ...cur.approvals] }));
          return { ok: true, message: 'PI 已提交四方并行会签（演示）。请到演示审批中心切换财务/法务/产品/总经理身份并行签核。' };
        },

        markPiSent: (caseId) => {
          const d = get();
          const pi = d.pi[caseId];
          if (pi.status !== 'approved') return { ok: false, message: 'PI 会签尚未通过，不能标记为「已发客户」' };
          if (pi.sentDayOffset !== null) return { ok: true, message: 'PI 已记录发送时间，无需重复发送' };
          mutateData((cur) => ({
            ...cur,
            pi: { ...cur.pi, [caseId]: { ...pi, sentDayOffset: cur.demoDayOffset } },
            tasks: [
              { id: nextId('TASK-PI'), type: 'pi_remind', title: `${cur.cases[caseId].customerName}：PI 已发待客户确认/定金`, caseId, dueIso: addDaysIso(demoIsoFromOffset(cur.demoDayOffset), pi.validityDays), status: 'open', detail: `PI 有效期 ${pi.validityDays} 天，到期前 3 天进入临期提醒。`, refId: caseId },
              ...cur.tasks,
            ],
          }));
          return { ok: true, message: '已记录「PI 已发客户」时间并进入有效期跟踪队列（仅本地演示状态）' };
        },

        recordPiRemind: (caseId) =>
          mutateData((d) => {
            const pi = d.pi[caseId];
            return { ...d, pi: { ...d.pi, [caseId]: { ...pi, remindCount: pi.remindCount + 1 } }, tasks: d.tasks.map((t) => (t.type === 'pi_remind' && t.caseId === caseId ? { ...t, status: 'done' } : t)) };
          }),

        setSignedDoc: (caseId, uploaded) =>
          mutateData((d) => ({ ...d, pi: { ...d.pi, [caseId]: { ...d.pi[caseId], signedDocUploaded: uploaded } } })),

        confirmWonDemo: (caseId, actorKey) => {
          const d = get();
          const pi = d.pi[caseId];
          if (actorKey === 'sales_a') return { ok: false, message: '禁自审铁律：归属人本人（林晓）不能拍定赢单，请切换「严格上级」身份操作。' };
          if (pi.status !== 'approved') return { ok: false, message: 'PI 四方会签尚未全部通过，不满足赢单凭证门' };
          if (!pi.signedDocUploaded) return { ok: false, message: '尚未归档 PI/合同签署件，请先在上方勾选上传签署件（演示）' };
          mutateData((cur) => ({
            ...cur,
            pi: { ...cur.pi, [caseId]: { ...pi, wonConfirmed: true, wonDayOffset: cur.demoDayOffset } },
            cases: { ...cur.cases, [caseId]: { ...cur.cases[caseId], stageLabel: 'S8 赢单（演示确认）' } },
            tasks: cur.tasks.map((t) => (t.caseId === caseId && t.type === 'pi_remind' ? { ...t, status: 'done' } : t)),
          }));
          return { ok: true, message: '已模拟严格上级确认赢单（仅改本地演示状态，未写 funnel_event 与真实赢单表）' };
        },

        requestCreditGrant: (caseId, amountUsd) => {
          const d = get();
          const item: ApprovalItemDemo = {
            id: nextId('AP-CR'),
            kind: 'credit_grant',
            title: `${d.cases[caseId].customerName} · 客户授信额度审批（申请 ${amountUsd} 美元）`,
            caseLabel: d.cases[caseId].title,
            submitterKey: 'sales_a',
            submitterName: personNameOf('sales_a'),
            summary: `申请赊销授信额度 ${amountUsd} 美元（账期 30 天），用于无预付款条款评估`,
            concessionSummary: '要求客户提供资信报告并配合信用保险投保',
            status: 'pending',
            dayOffset: d.demoDayOffset,
            nodes: makeNodes(['fin_li', 'gm_qian']),
            refId: caseId,
            metaValue: amountUsd,
          };
          mutateData((cur) => ({ ...cur, approvals: [item, ...cur.approvals] }));
          return { ok: true, message: '已提交客户授信审批（演示），请到演示审批中心切换财务与总经理身份放行。' };
        },
        
        setErpState: (caseId, patch) =>
          mutateData((d) => {
            const pi = d.pi[caseId];
            const erp = { ...pi.erp, ...patch };
            let tasks = d.tasks;
            if (erp.shipment !== 'none' && !tasks.some((t) => t.caseId === caseId && t.type === 'after_sale')) {
              const baseIso = demoIsoFromOffset(d.demoDayOffset);
              tasks = [
                { id: nextId('TASK-AS1'), type: 'after_sale', title: `${d.cases[caseId].customerName}：出货后使用回访`, caseId, dueIso: addDaysIso(baseIso, 7), status: 'open', detail: '由 ERP 出货回传（只读）触发的售后回访任务，不影响 ICAP 赢单事实。' },
                { id: nextId('TASK-AS2'), type: 'after_sale', title: `${d.cases[caseId].customerName}：采购周期复购提醒（61 天）`, caseId, dueIso: addDaysIso(baseIso, 61), status: 'open', detail: '按化妆品包材常规复购周期生成的复购线索提醒。' },
                ...tasks,
              ];
            }
            return { ...d, pi: { ...d.pi, [caseId]: { ...pi, erp } }, tasks };
          }),

        createRepeatInquiryDemo: (caseId) =>
          mutateData((d) => ({
            ...d,
            tasks: [{ id: nextId('TASK-REP'), type: 'after_sale', title: `复购新询盘（演示新卡）：${d.cases[caseId].customerName} · 关联原老客户`, caseId, dueIso: demoIsoFromOffset(d.demoDayOffset), status: 'open', detail: '复购需求作为关联原客户的新询盘卡片进入新漏斗，不改写历史 S8 赢单记录。' }, ...d.tasks],
          })),

        markLostDemo: (caseId, scene, subcode, wakeTier) =>
          mutateData((d) => {
            const resolved = resolveLostSubcode(subcode);
            const rec: LostRecord = {
              lost: true,
              scene,
              subcode,
              mainReason: resolved?.mainReason ?? 'NO_REPLY',
              wakeTier,
              revived: false,
              newFunnelCardLabel: '',
            };
            return {
              ...d,
              lost: { ...d.lost, [caseId]: rec },
              cases: { ...d.cases, [caseId]: { ...d.cases[caseId], stageLabel: '已输单（演示终态）', playbookPaused: true, pauseReason: '商机已输单，跟进序列终止' } },
              tasks: d.tasks.map((t) => (t.caseId === caseId && (t.type === 'followup' || t.type === 'pi_remind') && t.status === 'open' ? { ...t, status: 'done' } : t)),
            };
          }),

        reviveLostDemo: (caseId) => {
          const l = get().lost[caseId];
          if (!l.lost) return { ok: false, message: '该案例尚未标记输单' };
          if (l.wakeTier !== 'revive') return { ok: false, message: '该客户为「仅被动接收（搁置）」分层，不进入主动定期唤醒队列' };
          if (l.revived) return { ok: false, message: '该客户已完成一次演示唤醒，请勿重复唤醒' };
          mutateData((d) => {
            const cardLabel = `新漏斗线索卡（演示）：${d.cases[caseId].customerName} · 关联原客户从 S3 重新分派`;
            return {
              ...d,
              lost: { ...d.lost, [caseId]: { ...l, revived: true, newFunnelCardLabel: cardLabel } },
              tasks: [{ id: nextId('TASK-WK'), type: 'wake', title: `${cardLabel} · 首次唤醒跟进`, caseId, dueIso: demoIsoFromOffset(d.demoDayOffset), status: 'open', detail: composeReviveText(d.cases[caseId].product) }, ...d.tasks],
            };
          });
          return { ok: true, message: '已模拟 revive 唤醒：保留原输单记录不变，生成关联原客户的新漏斗演示卡与新跟进任务。' };
        },

        completeTask: (taskId, note) =>
          mutateData((d) => ({
            ...d,
            tasks: d.tasks.map((t) => (t.id === taskId ? { ...t, status: 'done', detail: note ? `${t.detail}（处理备注：${note}）` : t.detail } : t)),
            samples: d.samples.map((s) => {
              const t = d.tasks.find((x) => x.id === taskId);
              if (t && t.refId === s.id && t.type === 'sample_feedback') {
                return { ...s, feedbackResult: s.feedbackResult === 'none' ? 'positive' : s.feedbackResult, feedbackPlan: s.feedbackPlan.map((p, i) => (i === 0 ? { ...p, done: true } : p)) };
              }
              return s;
            }),
          })),

        dispatchWarningTask: (caseId, title, detail) =>
          mutateData((d) => ({ ...d, tasks: [{ id: nextId('TASK-QA'), type: 'qa_warning', title, caseId, dueIso: demoIsoFromOffset(d.demoDayOffset), status: 'open', detail }, ...d.tasks] })),

        saveManualQa: (caseId, scores) => mutateData((d) => ({ ...d, manualQaScores: { ...d.manualQaScores, [caseId]: scores } })),

        updateFactSheet: (patch) => mutateData((d) => ({ ...d, factSheet: { ...d.factSheet, ...patch } })),

        setTemplateEvidence: (templateId, evidence) =>
          mutateData((d) => ({ ...d, templates: d.templates.map((t: TemplateItem) => (t.id === templateId ? { ...t, evidence } : t)) })),

        updateApprovalParams: (patch) => mutateData((d) => ({ ...d, approvalParams: { ...d.approvalParams, ...patch } })),

        updateRhythm: (patch) => mutateData((d) => ({ ...d, rhythm: { ...d.rhythm, ...patch } })),

        runComplianceDemo: (text, blockedInfo) =>
          mutateData((d) => {
            if (!blockedInfo) return d;
            return {
              ...d,
              complianceLogs: [{ id: nextId('CP'), ruleLabel: blockedInfo.ruleLabel, hitText: text, actionLabel: '已拦截（演示）', suggestion: blockedInfo.suggestion }, ...d.complianceLogs],
            };
          }),

        decideApprovalNode: (approvalId, personKey, decision, opinion) => {
          const d = get();
          const item = d.approvals.find((a) => a.id === approvalId);
          if (!item) return { ok: false, message: '未找到该演示审批单' };
          if (item.status !== 'pending') return { ok: false, message: '该演示审批单已完结，不能重复处理' };
          if (personKey === item.submitterKey) return { ok: false, message: '禁自审铁律：当前审批身份是提交人本人，不能审批本人提交的申请。' };
          const node = item.nodes.find((n) => n.key === personKey);
          if (!node) return { ok: false, message: `当前身份「${personNameOf(personKey)}」不在本单的审批/会签节点中，请切换到对应节点身份。` };
          if (node.status !== 'pending') return { ok: false, message: '您负责的该节点已处理完毕' };
          if (decision === 'rejected' && !opinion.trim()) return { ok: false, message: '否决/驳回时必须填写理由（必填留痕）' };

          mutateData((cur) => {
            const target = cur.approvals.find((a) => a.id === approvalId)!;
            const nodes = target.nodes.map((n) => (n.key === personKey ? { ...n, status: decision, opinion: opinion || '同意' } : n));
            let status: ApprovalItemDemo['status'] = 'pending';
            if (decision === 'rejected') status = 'rejected';
            else if (nodes.every((n) => n.status === 'approved')) status = 'approved';
            const updatedItem: ApprovalItemDemo = { ...target, nodes, status };
            const nextData: SopDemoData = {
              ...cur,
              approvals: cur.approvals.map((a) => (a.id === approvalId ? updatedItem : a)),
            };
            return applyApprovalOutcome(nextData, updatedItem);
          });
          return { ok: true, message: decision === 'approved' ? '本节点已放行（演示）；如所有节点通过则整单自动生效并回写业务页。' : '本节点已否决（演示），整单已驳回并同步业务页状态。' };
        },
      };
    },
    {
      name: STORAGE_NAME,
      version: STORAGE_VERSION,
      storage: createJSONStorage(() => localStorage),
      migrate: () => createInitialData(),
    },
  ),
);

function paymentLabelOf(term: string): string {
  const m: Record<string, string> = { tt30_70: 'T/T 30% 定金 + 70% 发货前', oa30: 'O/A 赊销 30 天', dp: 'D/P 即期交单', lc: 'L/C 信用证' };
  return m[term] ?? term;
}

function composeReviveText(product: string): string {
  return `唤醒跟进参考：关于 ${product}，我们更新了现货模具目录与工艺选项，请问贵司下一季度的包材采购计划是否已启动？`;
}


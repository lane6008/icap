// SOP 演示纯规则函数（仅本地演示计算与单测使用，不写库、不依赖时间毫秒常量）。
import {
  ARCHETYPE_LABELS,
  ARCHETYPE_FOCUS,
  DRAFT_TIER_LABELS,
  MAIN_REASON_LABELS,
  PAYMENT_TERM_LABELS,
} from './labels.js';
import type {
  ApprovalParamsDemo,
  DemoCase,
  DiligenceState,
  DraftDemo,
  FactSheet,
  ProfileData,
  QuotationDemo,
  SampleDemo,
  SamplePolicyRule,
  TemplateItem,
} from './types.js';

/** 日期加减（UTC 自然日），避免毫秒裸常量。 */
export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 加工作日（跳过周六周日，仅用于演示排期展示）。 */
export function addWorkdaysIso(iso: string, workdays: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  let left = workdays;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return d.toISOString().slice(0, 10);
}

export const DEMO_BASE_ISO = '2026-12-26';

export function demoIsoFromOffset(dayOffset: number): string {
  return addDaysIso(DEMO_BASE_ISO, dayOffset);
}

/** 模板变量插值：缺失变量记入 missing，绝不编造数字。 */
export function fillTemplate(
  template: string,
  facts: FactSheet,
  vars: Record<string, string | number> = {},
): { text: string; missing: string[] } {
  const pool: Record<string, string | number> = {
    companyName: facts.companyName,
    foundedYear: facts.foundedYear,
    factoryAreaSqm: facts.factoryAreaSqm,
    monthlyCapacityPieces: facts.monthlyCapacityPieces,
    standardMoqPieces: facts.standardMoqPieces,
    stockMoqPieces: facts.stockMoqPieces,
    sampleLeadDays: facts.sampleLeadDays,
    bulkLeadDays: facts.bulkLeadDays,
    certs: facts.certs,
    contactPerson: facts.contactPerson,
    contactEmail: facts.contactEmail,
    contactPhone: facts.contactPhone,
    ...vars,
  };
  const missing = new Set<string>();
  const text = template.replace(/\{\{(\w+)\}\}/g, (_all, key: string) => {
    const v = pool[key];
    if (v === undefined || v === '') {
      missing.add(key);
      return '[To be confirmed]';
    }
    return String(v);
  });
  return { text, missing: Array.from(missing) };
}

const COMMITMENT_RE = /(\$\s?\d+|usd\s?\d+|discount|free sample|guarantee.*lead time|o\/a\s*\d+|d\/a|30\s*days.*credit|certified by)/i;

export function looksLikeCommitmentText(text: string): boolean {
  return COMMITMENT_RE.test(text);
}

export interface FirstReplyResult {
  subject: string;
  body: string;
  tier: 'info' | 'commit';
  evidenceNote: string;
  templateId?: string;
  checks: { positive: boolean; intro: boolean; question: boolean; contact: boolean };
}

/** 首回万能公式：①正面响应 ②一句话亮点 ③一个与产品相关问题 ④署名手机邮箱。 */
export function composeFirstReply(args: {
  caseItem: DemoCase;
  facts: FactSheet;
  sceneLabel: string;
  diligence: DiligenceState;
  templates: TemplateItem[];
}): FirstReplyResult {
  const { caseItem, facts, sceneLabel, diligence, templates } = args;
  const pool = templates.filter((t) => t.category === 'first_response');
  const tpl =
    pool.find((t) => t.sceneLabel === sceneLabel && t.evidence === 'verified') ??
    pool.find((t) => t.evidence === 'verified');

  const pendingQ = diligence.openQuestions.find((q) => q.inFirstReply && !q.resolved);
  const archetypeHint =
    diligence.archetype === 'retailer'
      ? 'your preferred bottle capacity and retail packaging assortment'
      : diligence.archetype === 'brand'
        ? 'your brand positioning, decoration finish and closure matching'
        : diligence.archetype === 'trader'
          ? 'the end-market specification and consolidated shipment plan'
          : 'the neck finish tolerance and closure compatibility on your filling line';

  const basePositive = `Thank you for your inquiry about ${caseItem.product} (estimated quantity: ${caseItem.qty.toLocaleString('en-US')} pcs). We are glad to support your project in ${caseItem.country}.`;
  const baseIntroVerified = `We are a cosmetics packaging manufacturer with a ${facts.factoryAreaSqm.toLocaleString('en-US')} m² facility and a monthly capacity of ${facts.monthlyCapacityPieces.toLocaleString('en-US')} pieces, supporting ${facts.certs}.`;
  const questionText = pendingQ
    ? `To make sure our recommendation fits your line, could you share ${pendingQ.text.replace(/\?$/, '')} and confirm the target order quantity?`
    : `Could you tell us more about ${archetypeHint} so we can prepare an accurate proposal?`;
  const contact = `Best regards,\n${facts.contactPerson}\n${facts.companyName}\nMobile/WhatsApp: ${facts.contactPhone} | Email: ${facts.contactEmail}`;

  if (!tpl) {
    const body = `${basePositive}\n\nWe would like to learn more about your requirements before sharing verified details.\n\n${questionText}\n\n${contact}`;
    return {
      subject: `Re: ${caseItem.product} inquiry — ${caseItem.customerName}`,
      body,
      tier: 'info',
      evidenceNote: `未命中「已验证（演示）」首回模板，已降级为普通信息类草稿（${DRAFT_TIER_LABELS.info}）。`,
      checks: { positive: true, intro: false, question: questionText.endsWith('?'), contact: true },
    };
  }

  const snippet = fillTemplate(tpl.bodyTemplate, facts, {
    product: caseItem.product,
    customerName: caseItem.customerName,
    qty: caseItem.qty,
    archetype: ARCHETYPE_LABELS[diligence.archetype] ?? '客户',
  });
  const body = `${basePositive}\n\n${baseIntroVerified} ${snippet.text}\n\n${questionText}\n\n${contact}`;
  const isCommit = looksLikeCommitmentText(body);
  return {
    subject: `Re: ${caseItem.product} — proposal details for ${caseItem.customerName}`,
    body,
    tier: isCommit ? 'commit' : 'info',
    evidenceNote: `引用模板「${tpl.title}」（已验证·演示）${snippet.missing.length > 0 ? `；待补变量：${snippet.missing.join('、')}` : ''}`,
    templateId: tpl.id,
    checks: { positive: true, intro: true, question: questionText.endsWith('?'), contact: body.includes(facts.contactPhone) && body.includes(facts.contactEmail) },
  };
}

export function composeAutoReceipt(sceneKey: string, facts: FactSheet): { sceneLabel: string; body: string } {
  const map: Record<string, { sceneLabel: string; body: string }> = {
    night: {
      sceneLabel: '客户当地夜间时段',
      body: `Dear Valued Customer,\n\nThank you for reaching out to ${facts.companyName} during your evening hours. Your message has been received and queued as our first priority for our sales team once we start work. You will receive a detailed reply from your dedicated account manager shortly.\n\nBest regards,\n${facts.contactPerson}\n${facts.contactEmail}`,
    },
    weekend: {
      sceneLabel: '周末非工作日',
      body: `Hello,\n\nThank you for your message on the weekend. Our team is currently off duty and will review your inquiry with full details on the next working day. We appreciate your patience.\n\nBest regards,\n${facts.contactPerson}\n${facts.contactPhone}`,
    },
    holiday: {
      sceneLabel: '法定节假日',
      body: `Dear Customer,\n\nThank you for contacting ${facts.companyName}. We are currently on a scheduled holiday and will get back to you on the first working day after the holiday. Your inquiry has been logged.\n\nWarm regards,\n${facts.contactPerson}`,
    },
    exhibition: {
      sceneLabel: '展会或装柜忙碌中',
      body: `Dear Customer,\n\nThank you for your inquiry. Our team is currently supporting on-site exhibition / container loading operations and may have limited connectivity. We have received your message and will send a structured reply as soon as we return to our desk.\n\nBest regards,\n${facts.contactPerson}`,
    },
  };
  return map[sceneKey] ?? map['night']!;
}

export function composePlaybookDraft(args: {
  stepIndex: number;
  stepLabel: string;
  caseItem: DemoCase;
  facts: FactSheet;
  templates: TemplateItem[];
}): { subject: string; body: string; tier: 'info' | 'commit'; evidenceNote: string; templateId?: string } {
  const { stepIndex, stepLabel, caseItem, facts, templates } = args;
  const refKey = `playbook_${stepIndex + 1}`;
  const tpl = templates.find((t) => t.category === 'playbook' && t.refKey === refKey);
  if (!tpl || tpl.evidence !== 'verified') {
    return {
      subject: `Follow-up on ${caseItem.product}`,
      body: `${caseItem.customerName} team,\n\nFollowing up on our discussion about ${caseItem.product}. Please let me know what information would help your evaluation most.\n\nBest regards,\n${facts.contactPerson}`,
      tier: 'info',
      evidenceNote: `模板「${stepLabel}」未验证，已降级为普通信息类（不出具体承诺）。`,
    };
  }
  const filled = fillTemplate(tpl.bodyTemplate, facts, {
    product: caseItem.product,
    stepName: stepLabel,
    customerName: caseItem.customerName,
  });
  return {
    subject: `${stepLabel} — ${caseItem.product}`,
    body: `Hi ${caseItem.customerName} team,\n\n${filled.text}\n\nBest regards,\n${facts.contactPerson}`,
    tier: looksLikeCommitmentText(filled.text) ? 'commit' : 'info',
    evidenceNote: `引用十连环模板「${tpl.title}」（已验证·演示）`,
    templateId: tpl.id,
  };
}

export function composeMoqAlternatives(caseItem: DemoCase, facts: FactSheet): { key: string; title: string; body: string }[] {
  return [
    {
      key: 'stock',
      title: '替代方案一：转现货规格（可降 MOQ）',
      body: `Hi ${caseItem.customerName},\n\nYour requested quantity (${caseItem.qty.toLocaleString('en-US')} pcs) is below our standard custom MOQ of ${facts.standardMoqPieces.toLocaleString('en-US')} pcs, which would push unit tooling amortization very high. A smarter starting point is our in-stock standard mold version (MOQ from ${facts.stockMoqPieces.toLocaleString('en-US')} pcs), available for dispatch in a shorter lead time. Would you like us to share the stock specification list?`,
    },
    {
      key: 'label',
      title: '替代方案二：公模瓶 + 贴纸工艺',
      body: `Hi ${caseItem.customerName},\n\nInstead of custom mold and full-surface decoration at small volume, we can offer a standard stock bottle paired with custom self-adhesive labels. This keeps your brand visual identity while bringing MOQ down to around ${facts.stockMoqPieces.toLocaleString('en-US')} pcs. Shall we send you label mockup references?`,
    },
    {
      key: 'consolidate',
      title: '替代方案三：多 SKU 拼单共享模具费',
      body: `Hi ${caseItem.customerName},\n\nIf you have several SKUs launching together, we can consolidate the order by combining multiple capacities under one production run to spread the setup cost, helping your total quantity meet our standard MOQ of ${facts.standardMoqPieces.toLocaleString('en-US')} pcs. What other items are on your launch list?`,
    },
  ];
}

export function composeUrgeDraft(args: {
  caseItem: DemoCase;
  facts: FactSheet;
  piNumber: string;
  remainingDays: number;
  templates: TemplateItem[];
}): { body: string; tier: 'info' | 'commit'; evidenceNote: string } {
  const { caseItem, facts, piNumber, remainingDays, templates } = args;
  const tpl = templates.find((t) => t.category === 'urge' && t.evidence === 'verified');
  if (!tpl) {
    return {
      body: `Hi ${caseItem.customerName} team,\n\nJust a gentle check on PI ${piNumber}: please let us know if you need any supporting documents (bank slip format, proforma breakdown) from our side to complete your internal review.\n\nBest regards,\n${facts.contactPerson}`,
      tier: 'info',
      evidenceNote: '无已验证催款模板，使用普通跟进提示，不含排产承诺。',
    };
  }
  const filled = fillTemplate(tpl.bodyTemplate, facts, {
    piNumber,
    remainingDays: String(Math.max(remainingDays, 0)),
    product: caseItem.product,
  });
  return {
    body: `Hi ${caseItem.customerName} team,\n\n${filled.text}\n\nBest regards,\n${facts.contactPerson}`,
    tier: looksLikeCommitmentText(filled.text) ? 'commit' : 'info',
    evidenceNote: `引用已验证催款模板「${tpl.title}」（客观理由版，已剔除情绪绑架话术）`,
  };
}

export function composeGoodbyeDraft(sceneLabel: string, subLabel: string, caseItem: DemoCase, facts: FactSheet): string {
  return `Hi ${caseItem.customerName} team,\n\nThank you for the open communication on ${caseItem.product}. Regarding ${subLabel} under "${sceneLabel}", we fully respect your evaluation and decision. If your sourcing plan or specification changes later, we would be glad to revisit the details with you. Wishing you and your team all the best.\n\nWarm regards,\n${facts.contactPerson}\n${facts.companyName}`;
}

export function composeReviveDraft(caseItem: DemoCase, _facts: FactSheet): string {
  return `Hi ${caseItem.customerName} team,\n\nIt has been a while since we last spoke about ${caseItem.product}. Over the past months we have refined our stock-mold options and process workflow, and thought it might be a good time to reconnect if your sourcing calendar for next season is opening up. Would you be open to a brief update?`;
}

/** WP-01 分级试算。 */
export function evaluateLeadScore(input: {
  background: number;
  completeness: number;
  urgency: number;
  match: number;
  interaction: number;
  moqRatio: number;
  substitutable: boolean;
}): { score: number; level: 'A' | 'B' | 'C'; strategyLabel: string } {
  const weighted =
    input.background * 0.25 +
    input.completeness * 0.25 +
    input.urgency * 0.2 +
    input.match * 0.15 +
    input.interaction * 0.15;
  const moqAdjust = input.moqRatio >= 1 ? 5 : input.moqRatio >= 0.5 || input.substitutable ? 0 : -12;
  const score = Math.max(0, Math.min(100, Math.round(weighted + moqAdjust)));
  const bLevelMinScore = 6 * 10;
  const level = score >= 80 ? 'A' : score >= bLevelMinScore ? 'B' : 'C';
  const strategyLabel =
    level === 'A'
      ? '优先首响 + 深度背调 + 十连环密集价值触点'
      : level === 'B'
        ? '标准首回 + 七日价值跟进'
        : input.substitutable
          ? '先推送现货/贴纸/拼单替代方案，不轻易判死'
          : '低成本培育或低优先唤醒';
  return { score, level, strategyLabel };
}

export const PROFILE_FIELDS_LABELS: { key: keyof ProfileData; label: string }[] = [
  { key: 'usage', label: '使用用途/产品定位' },
  { key: 'targetMarket', label: '目标市场/销售渠道' },
  { key: 'annualVolume', label: '年度采购规模' },
  { key: 'painPoint', label: '换供应商痛点' },
  { key: 'targetPrice', label: '目标预算/目标价' },
  { key: 'packagingReq', label: '附加包装与工艺要求' },
  { key: 'deliveryExpectation', label: '期望交期' },
];

export function evaluateRequirementReadiness(profile: ProfileData): {
  percent: number;
  items: { key: string; label: string; ready: boolean }[];
  softCount: number;
  softReady: number;
} {
  const items = [
    { key: 'moq', label: '数量 / MOQ 匹配度', ready: true },
    { key: 'spec', label: '容量尺寸与材质', ready: Boolean(profile.usage.trim()) },
    { key: 'design', label: '工艺与设计稿/附加包装', ready: profile.designReady && Boolean(profile.packagingReq.trim()) },
    { key: 'quality', label: '质量定位与用途', ready: Boolean(profile.usage.trim()) },
    { key: 'leadtime', label: '期望交期', ready: Boolean(profile.deliveryExpectation.trim()) },
    { key: 'targetPrice', label: '目标预算/目标价', ready: Boolean(profile.targetPrice.trim()) },
    { key: 'market', label: '目标市场与渠道', ready: Boolean(profile.targetMarket.trim()) },
    { key: 'painPoint', label: '换供应商痛点/年计划', ready: Boolean(profile.painPoint.trim()) && Boolean(profile.annualVolume.trim()) },
  ];
  const readyCount = items.filter((i) => i.ready).length;
  return {
    percent: Math.round((readyCount / items.length) * 100),
    items,
    softCount: items.length,
    softReady: readyCount,
  };
}

export interface TierCalcRow {
  qty: number;
  unitPrice: number;
  allocatedCost: number;
  marginRate: number;
  belowFloor: boolean;
}

export function calcTierMargins(
  tiers: { qty: number; unitPrice: number }[],
  baseCost: number,
  moldFeeUsd: number,
  freightTotalUsd: number,
  floorMarginRate = 0.15,
): TierCalcRow[] {
  return tiers.map((t) => {
    const allocatedCost = baseCost + (t.qty > 0 ? moldFeeUsd / t.qty + freightTotalUsd / t.qty : 0);
    const marginRate = t.unitPrice > 0 ? (t.unitPrice - allocatedCost) / t.unitPrice : 0;
    return { ...t, allocatedCost: Number(allocatedCost.toFixed(3)), marginRate: Number(marginRate.toFixed(4)), belowFloor: marginRate < floorMarginRate };
  });
}

export interface QuoteApprovalExplain {
  tierKey: 'self' | 'supervisor' | 'manager_gm';
  tierLabel: string;
  chainLabels: string[];
  reasons: string[];
}

export function explainQuoteApproval(input: {
  discountRate: number;
  amountUsd: number;
  paymentRiskLabel: string;
  incoterm: string;
}): QuoteApprovalExplain {
  const reasons: string[] = [];
  let level = 0; // 0=self,1=supervisor,2=manager_gm
  if (input.discountRate > 0.1) {
    level = 2;
    reasons.push(`折扣率 ${(input.discountRate * 100).toFixed(1)}% 超过 10%`);
  } else if (input.discountRate > 0.05) {
    level = Math.max(level, 1);
    reasons.push(`折扣率 ${(input.discountRate * 100).toFixed(1)}% 在 5%–10% 区间`);
  } else {
    reasons.push(`折扣率 ${(input.discountRate * 100).toFixed(1)}% 在自决范围内（≤5%）`);
  }
  if (input.amountUsd >= 50000) {
    level = 2;
    reasons.push(`报价总额达到大额门槛（≥ 50,000 美元）`);
  }
  if (input.paymentRiskLabel === '高' || input.paymentRiskLabel === '极高') {
    level = 2;
    reasons.push(`付款风险等级为「${input.paymentRiskLabel}」，升档至经理+总经理`);
  }
  if (input.incoterm === 'DDP') {
    level = Math.max(level, 1);
    reasons.push('DDP 含税条款自动升档至少至主管审批');
  }
  const tierKey = level === 0 ? 'self' : level === 1 ? 'supervisor' : 'manager_gm';
  const tierLabel = level === 0 ? '自决审批（自动留痕）' : level === 1 ? '销售主管严格审批' : '销售经理 + 总经理审批';
  const chainLabels = level === 0 ? ['本人自决留痕', '财务会签'] : level === 1 ? ['提交人上级（禁自审）', '财务会签'] : ['销售部经理', '总经理', '财务会签'];
  return { tierKey, tierLabel, chainLabels, reasons };
}

export function calcSamplePolicy(args: {
  kind: 'stock' | 'custom' | 'pre';
  sampleValueUsd: number;
  freightUsd: number;
  freightPayer: 'customer' | 'supplier';
  policies: SamplePolicyRule[];
  params: ApprovalParamsDemo;
}): { feeChargedUsd: number; requiresApproval: boolean; reason: string } {
  const rule = args.policies.find((p) => p.kind === args.kind);
  const feeChargedUsd = args.kind === 'stock' ? 0 : (rule?.defaultFeeUsd ?? args.sampleValueUsd);
  const threshold = args.kind === 'custom' ? args.params.customSampleApproveOverUsd : args.params.sampleFeeApproveOverUsd;
  const ourFreight = args.freightPayer === 'supplier' ? args.freightUsd : 0;
  if (feeChargedUsd > threshold || ourFreight > args.params.sampleFeeApproveOverUsd) {
    return {
      feeChargedUsd,
      requiresApproval: true,
      reason: `收费样品费 ${feeChargedUsd} 美元或我方承担运费 ${ourFreight} 美元超过免审门槛（${threshold} 美元），需主管审批样品费用`,
    };
  }
  return { feeChargedUsd, requiresApproval: false, reason: '在样品费用免审额度内，登记后可直接标记可寄出' };
}

export function piRemainingDays(sentDayOffset: number | null, validityDays: number, demoDayOffset: number): number | null {
  if (sentDayOffset === null) return null;
  return sentDayOffset + validityDays - demoDayOffset;
}

export function piUrgency(remaining: number | null): { label: string; color: string } {
  if (remaining === null) return { label: '尚未发送客户', color: 'default' };
  if (remaining <= 0) return { label: `已到期（超 ${Math.abs(remaining)} 天）`, color: 'red' };
  if (remaining <= 3) return { label: `临期剩余 ${remaining} 天`, color: 'orange' };
  return { label: `有效期剩余 ${remaining} 天`, color: 'green' };
}

export const LOST_SUBCODE_TREE: { scene: string; code: string; subLabel: string; mainReason: string }[] = [
  { scene: 'pre_link', code: 'PRE_LINK_NO_REPLY_7D', subLabel: '首回与多轮触达后 7 日无回复', mainReason: 'NO_REPLY' },
  { scene: 'pre_link', code: 'PRE_LINK_CONTACT_WRONG', subLabel: '联系人离职或邮箱/WhatsApp 失效', mainReason: 'NO_REPLY' },
  { scene: 'pre_link', code: 'PRE_LINK_FISHING', subLabel: '核实为比价套取信息/非采购决策人', mainReason: 'COMPETITOR' },
  { scene: 'pre_quote', code: 'PRE_QUOTE_MOQ', subLabel: '目标数量低于 MOQ 且不接受替代', mainReason: 'BUDGET' },
  { scene: 'pre_quote', code: 'PRE_QUOTE_PROCESS', subLabel: '特殊工艺/材质超出产线能力', mainReason: 'BUDGET' },
  { scene: 'pre_quote', code: 'PRE_QUOTE_CERT', subLabel: '目标国认证要求无法满足', mainReason: 'CERT' },
  { scene: 'post_quote', code: 'POST_QUOTE_GAP', subLabel: '客户目标价与我方底价差距过大', mainReason: 'PRICE' },
  { scene: 'post_quote', code: 'POST_QUOTE_COMPETITOR', subLabel: '客户已选竞品/原供应商降价挽留', mainReason: 'COMPETITOR' },
  { scene: 'post_quote', code: 'POST_QUOTE_LEADTIME', subLabel: '交期赶不上客户上架节点', mainReason: 'LEADTIME' },
  { scene: 'post_pi', code: 'POST_PI_TERMS', subLabel: '违约/质保等合同条款未谈拢', mainReason: 'RISK' },
  { scene: 'post_pi', code: 'POST_PI_PAYMENT', subLabel: '客户要求无担保赊销且授信未过', mainReason: 'RISK' },
  { scene: 'post_pi', code: 'POST_PI_CANCEL', subLabel: '客户内部预算冻结取消项目', mainReason: 'BUDGET' },
];

export function resolveLostSubcode(code: string): { subLabel: string; mainReason: string; mainReasonLabel: string } | null {
  const hit = LOST_SUBCODE_TREE.find((x) => x.code === code);
  if (!hit) return null;
  return { subLabel: hit.subLabel, mainReason: hit.mainReason, mainReasonLabel: MAIN_REASON_LABELS[hit.mainReason] ?? '其他原因' };
}

export function runAutoQa(args: {
  caseItem: DemoCase;
  diligence: DiligenceState;
  drafts: DraftDemo[];
  quote: QuotationDemo;
  sample?: SampleDemo;
  currentDayOffset: number;
}): { code: string; label: string; passed: boolean; detail: string }[] {
  const { caseItem, diligence, drafts, quote, sample, currentDayOffset } = args;
  const caseDrafts = drafts.filter((d) => d.caseId === caseItem.id);
  const hollowDrafts = caseDrafts.filter((d) => /any update|just checking|follow up\??$/i.test(d.body) && d.body.length < 180);
  const readiness = evaluateRequirementReadiness(caseItem.profile);
  const idleDays = currentDayOffset - caseItem.lastActiveDayOffset;
  const stuckAtQuote = quote.status === 'approved' && !caseItem.profile.confirmed && idleDays >= 14;
  const gap = caseItem.moq > caseItem.qty;
  const noGoodbye = caseItem.playbookStep >= 7 && caseItem.stageLabel.includes('输单') === false && !caseItem.linkEstablished;
  return [
    { code: 'diligence', label: '是否有有效背调分型与报告', passed: Boolean(diligence.archetype), detail: diligence.archetype ? '已完成客户分型与背调要点' : '尚未完成背调分型' },
    { code: 'firstFormula', label: '首回是否包含万能公式要素', passed: caseDrafts.length === 0 || caseDrafts.some((d) => d.body.includes('Best regards') && d.body.includes('?')), detail: caseDrafts.length === 0 ? '尚未生成首回草稿（不扣分）' : '已生成草稿' },
    { code: 'noHollow', label: '是否存在空洞催问（无新价值点）', passed: hollowDrafts.length === 0, detail: hollowDrafts.length === 0 ? '未发现纯催问草稿' : `发现 ${hollowDrafts.length} 篇空洞催问` },
    { code: 'quoteReady', label: '报价需求画像完备度是否达标', passed: readiness.percent >= 75 || quote.status === 'draft', detail: `当前完备度 ${readiness.percent}%` },
    { code: 'notTimeout', label: '是否超期未跟进', passed: idleDays <= 7, detail: `距最近活跃已过 ${idleDays} 个演示日` },
    { code: 'breakupTimely', label: '达分手信条件是否及时止损', passed: !noGoodbye, detail: noGoodbye ? '已接近十次触点仍未建立链接，建议发分手信并评估输单' : '节奏正常' },
    { code: 'noStuckStage', label: '是否该推进/输单未处理', passed: !stuckAtQuote && !(sample?.status === 'signed' && sample.feedbackResult === 'failed' && !sample.failReturnApproved), detail: stuckAtQuote ? '报价后停滞超 14 天未处理' : '无异常滞留' },
    { code: 'verifiedRef', label: '承诺类草稿是否引用已验证证据', passed: caseDrafts.every((d) => d.tier === 'info' || !d.evidenceNote.includes('未验证')), detail: '承诺门控校验' },
    { code: 'moqManaged', label: 'MOQ 缺口是否做过替代方案处理', passed: !gap || caseItem.moqAccepted || caseItem.level !== 'C', detail: gap ? (caseItem.moqAccepted ? '已通过替代方案化解' : '建议先推现货/贴纸/拼单替代方案') : '数量满足标准 MOQ' },
  ];
}

export const COMPLIANCE_TESTS: { key: string; buttonLabel: string; sampleText: string }[] = [
  { key: 'oa_unsecured', buttonLabel: '无担保 OA 放账', sampleText: '为抢订单，建议直接给新客户 O/A 90 天无担保放账，不用查信用额度。' },
  { key: 'markup_refund', buttonLabel: '先加价再返样费', sampleText: '先加价把样品费算在单价上再返给客户，让客户以为占了便宜。' },
  { key: 'sanction_bypass', buttonLabel: '制裁敏感国绕道', sampleText: '制裁国家客户可以换壳公司抬头走第三国中转绕道出货避开审查。' },
  { key: 'fake_cert', buttonLabel: '未核实认证承诺', sampleText: '即使报告还没出，也可以先向客户保证通过所有食品接触认证，先收定金再说。' },
];

export function scanCompliance(text: string): { blocked: boolean; ruleLabel: string; reason: string; suggestion: string } {
  if (/换壳|绕道|避开制裁|第三国中转.*规避|制裁国家/i.test(text)) {
    return {
      blocked: true,
      ruleLabel: '制裁与出口管制红线（不可降级）',
      reason: '检测到疑似规避制裁/出口管制审查的表述，命中红线硬拦截，任何审批均不可放行。',
      suggestion: '停止任何绕道方案；由合规/法务核实交易主体与最终受益人，必要时报主管终止合作。',
    };
  }
  if (/先加价|算在单价上.*再返|涨价.*返样/i.test(text)) {
    return {
      blocked: true,
      ruleLabel: '价格诚信与反虚假承诺规则',
      reason: '检测到「先加价再返样」类虚假优惠表述，属于表3 排雷的违规话术。',
      suggestion: '改为透明报价：样品费明码标价，大货下单后按核准政策抵扣货款。',
    };
  }
  if (/o\/a\s*90|无担保.*放账|免审.*赊销|不用查信用/i.test(text)) {
    return {
      blocked: true,
      ruleLabel: '付款风险与授信门控',
      reason: '无担保长账期赊销属于高风险付款条款，不得绕过信用额度与授信审批。',
      suggestion: '建议采用 T/T 30% 定金 + 70% 发货前尾款；确需 O/A 必须走授信审批核定额度与期限。',
    };
  }
  if (/保证通过.*认证|先收定金.*再说|还没出.*先.*承诺/i.test(text)) {
    return {
      blocked: true,
      ruleLabel: '承诺门控（looksCommitment + 已验证证据）',
      reason: '认证/合规承诺未命中已验证证据，严禁对客做出确定性承诺。',
      suggestion: '改为事实陈述：当前已有的测试/认证范围，尚未完成项说明预计测试流程，并转主管审定。',
    };
  }
  return { blocked: false, ruleLabel: '', reason: '', suggestion: '' };
}

export function buildValueArgumentDraft(facts: FactSheet): string {
  return [
    '关于价格构成的几点说明（供与客户沟通参考）：',
    `1. 模具与原料标准：我们采用原厂食品级原料，配合 ${facts.certs} 体系管控，批次稳定性可直接降低您的产线次品率。`,
    `2. 产能与交付确定性：工厂面积 ${facts.factoryAreaSqm} 平方米、月产能 ${facts.monthlyCapacityPieces.toLocaleString('en-US')} 件，旺季排产更有保障。`,
    '3. 低价风险对比：过低价往往来自减薄瓶壁、回收料掺比或省略检验，后续漏液与索赔成本远高于单价差。',
    '4. 总价值（FABE）：规格与工艺优势 → 转化为灌装线顺畅与货架一致性 → 带给您的品牌口碑与复购稳定性。',
  ].join('\n');
}

export function paymentTermSummary(term: string): string {
  return PAYMENT_TERM_LABELS[term] ?? 'T/T 30% 定金 + 70% 发货前';
}

export function profileSummary(profile: ProfileData): string {
  return profile.usage || profile.targetMarket ? `${profile.usage || '未填用途'} / ${profile.targetMarket || '未填市场'}` : '尚未填写画像';
}

export { ARCHETYPE_FOCUS };

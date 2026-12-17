// WP-13 报价/审批/成本链/税则会签纯逻辑单测（无库依赖）。
import { describe, expect, it } from 'vitest';
import {
  checkElementsComplete,
  buildQuotationPreview,
  isTaxInclusive,
  isValidIncoterm,
  isQuotationExpired,
  computeCostChain,
  mayEmitCostNumbers,
  checkTariff,
  blocksAutoSend,
  resolveApprovalTier,
  isSelfDecision,
  canQuotTransition,
  isVersionLocked,
  approverValid,
  requiredCountersigns,
  assignCountersign,
} from '../index.js';

const FULL_ELEMENTS: Record<string, unknown> = {
  product_name: 'LED 灯珠',
  model: 'SMD-2835',
  hs_code: '8541.41',
  spec: '0.5W 6V',
  quantity: 10000,
  unit_price: 0.12,
  currency: 'USD',
  incoterm: 'FOB',
  incoterm_place: 'Shenzhen',
  payment_term: '30% T/T prepaid',
  lead_time: '25 天',
  validity_days: 30,
  moq: 1000,
  packing: '编带卷装',
  cert_requirement: 'CE,RoHS',
};

describe('quotation/elements', () => {
  it('要素齐备 → ok', () => {
    expect(checkElementsComplete(FULL_ELEMENTS).ok).toBe(true);
  });
  it('缺 HS/单价/交期 → 列出缺项、禁提审', () => {
    const r = checkElementsComplete({ ...FULL_ELEMENTS, hs_code: '', unit_price: null, lead_time: undefined });
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual(expect.arrayContaining(['hs_code', 'unit_price', 'lead_time']));
  });
  it('非法 Incoterms → invalidIncoterm', () => {
    const r = checkElementsComplete({ ...FULL_ELEMENTS, incoterm: 'DDZ' });
    expect(r.invalidIncoterm).toBe(true);
    expect(r.ok).toBe(false);
  });
  it('FOB 非含税 / DDP 含税', () => {
    expect(isTaxInclusive('FOB')).toBe(false);
    expect(isTaxInclusive('DDP')).toBe(true);
    expect(isValidIncoterm('CIF')).toBe(true);
  });
  it('有效期到期判定', () => {
    const issued = new Date('2026-01-01T00:00:00Z');
    expect(isQuotationExpired(30, issued, new Date('2026-01-15T00:00:00Z'))).toBe(false);
    expect(isQuotationExpired(30, issued, new Date('2026-03-01T00:00:00Z'))).toBe(true);
    expect(isQuotationExpired(null, issued, new Date())).toBe(false);
  });
});

describe('quotation/preview 询盘要素预填', () => {
  it('品名/数量可带出，目标价不得当作报价单价预填', () => {
    const r = buildQuotationPreview({
      product: '玻璃化妆品瓶 30ml',
      qty: 5000,
      target_price_usd: 0.65,
      destination: 'SE',
    });
    expect(r.elements.product_name).toBe('玻璃化妆品瓶 30ml');
    expect(r.elements.quantity).toBe(5000);
    expect(r.elements.currency).toBe('USD');
    expect(r.elements.unit_price).toBeUndefined();
    expect(r.missing).toEqual(expect.arrayContaining(['unit_price', 'hs_code', 'incoterm', 'incoterm_place']));
    expect(r.notes.join('')).toContain('不作为报价单价预填');
    expect(r.notes.join('')).toContain('SE');
    expect(r.filledText).toBe('品名、数量、币种');
    expect(r.missingText).toContain('单价');
    expect(r.missingText).toContain('交货地点');
  });
  it('品名为 unclear → 不带出，列入缺项并提示', () => {
    const r = buildQuotationPreview({ product: 'unclear', qty: 100 });
    expect(r.elements.product_name).toBeUndefined();
    expect(r.missing).toContain('product_name');
    expect(r.notes.join('')).toContain('unclear');
  });
  it('数量非法（0 / 非数字）→ 不带出数量', () => {
    expect(buildQuotationPreview({ qty: 0 }).missing).toContain('quantity');
    expect(buildQuotationPreview({ qty: 'abc' }).missing).toContain('quantity');
  });
  it('要素缺失或为 null → 仅剩币种，仍给出补填提示（fail-closed）', () => {
    const r = buildQuotationPreview(null);
    expect(r.filled).toEqual(['currency']);
    expect(r.missing).toHaveLength(14);
    expect(r.missingText.split('、')).toHaveLength(14);
    expect(r.notes.length).toBeGreaterThan(0);
  });
  it('带出的要素加上币种后仍不满足提审硬门', () => {
    const r = buildQuotationPreview({ product: '玻璃精油瓶 10ml', qty: 2000 });
    expect(checkElementsComplete(r.elements).ok).toBe(false);
  });
});

describe('quotation/cost', () => {
  it('缺成本项 → pendingPricing 且不出任何数字', () => {
    const r = computeCostChain({ purchaseTaxedPrice: 100, rebateRate: 0.13 });
    expect(r.pendingPricing).toBe(true);
    expect(r.landedCost).toBeUndefined();
    expect(r.rebateAmount).toBeUndefined();
    expect(mayEmitCostNumbers(r)).toBe(false);
    expect(r.missing).toContain('freight');
  });
  it('成本齐备 → 退税额/落地成本/毛利率', () => {
    const r = computeCostChain({
      purchaseTaxedPrice: 1000,
      rebateRate: 0.13,
      taxBase: 1000,
      freight: 120,
      insurance: 30,
      destTariff: 80,
      commission: 50,
      fxRate: 7.1,
      sellPrice: 1500,
    });
    expect(r.pendingPricing).toBe(false);
    expect(r.rebateAmount).toBe(130); // 0.13*1000
    expect(r.landedCost).toBeCloseTo(1000 - 130 + 120 + 30 + 80 + 50, 2); // 1150
    expect(r.grossMargin).toBeCloseTo((1500 - 1150) / 1500, 4);
    expect(mayEmitCostNumbers(r)).toBe(true);
  });
});

describe('quotation/tariff', () => {
  it('非含税术语 → not_applicable', () => {
    expect(checkTariff({ incoterm: 'FOB', tableAvailable: true, tableExpired: false, hit: false, autoValidateEnabled: true }).verdict).toBe('not_applicable');
  });
  it('命中 → block_manual + 技术法务会签', () => {
    const r = checkTariff({ incoterm: 'DDP', destCountry: 'BR', hsCode: '8541.41', tableAvailable: true, tableExpired: false, hit: true, autoValidateEnabled: true });
    expect(r.verdict).toBe('block_manual');
    expect(r.requiresCountersign).toEqual(expect.arrayContaining(['tech', 'legal']));
    expect(blocksAutoSend(r)).toBe(true);
  });
  it('税表过期 → manual_confirm（不静默放行）', () => {
    const r = checkTariff({ incoterm: 'DDP', tableAvailable: true, tableExpired: true, hit: false, autoValidateEnabled: true });
    expect(r.verdict).toBe('manual_confirm');
    expect(blocksAutoSend(r)).toBe(true);
  });
  it('P1 未开自动校验 → manual_confirm（降级强制人工）', () => {
    expect(checkTariff({ incoterm: 'DDP', tableAvailable: true, tableExpired: false, hit: false, autoValidateEnabled: false }).verdict).toBe('manual_confirm');
  });
  it('P2 表可用未命中开自动校验 → pass_disclaimer', () => {
    const r = checkTariff({ incoterm: 'DDP', tableAvailable: true, tableExpired: false, hit: false, autoValidateEnabled: true });
    expect(r.verdict).toBe('pass_disclaimer');
    expect(r.disclaimer).toContain('海关实征');
  });
});

describe('quotation/approval', () => {
  it('折扣 ≤5% → 自决', () => {
    expect(resolveApprovalTier({ discountRate: 0.05, amountUsd: 1000 })).toBe('self');
    expect(isSelfDecision('self')).toBe(true);
  });
  it('折扣 >10% → manager_gm', () => {
    expect(resolveApprovalTier({ discountRate: 0.12, amountUsd: 1000 })).toBe('manager_gm');
  });
  it('≥USD50k → manager_gm', () => {
    expect(resolveApprovalTier({ discountRate: 0.03, amountUsd: 60000 })).toBe('manager_gm');
  });
  it('高付款风险 → manager_gm', () => {
    expect(resolveApprovalTier({ discountRate: 0.03, amountUsd: 1000, paymentRisk: 'extreme' })).toBe('manager_gm');
  });
  it('多档取最严（5-10% 主管 + 大额升经理）', () => {
    expect(resolveApprovalTier({ discountRate: 0.08, amountUsd: 80000 })).toBe('manager_gm');
  });
  it('含税术语至少主管', () => {
    expect(resolveApprovalTier({ discountRate: 0.01, amountUsd: 100, taxInclusive: true })).toBe('supervisor');
  });
  it('自决：approver=submitter 合法', () => {
    const r = approverValid({ approverId: 7, submitterId: 7, tier: 'self', approverSubordinateIds: new Set([7]) });
    expect(r.ok).toBe(true);
    expect(r.selfDecision).toBe(true);
  });
  it('非自决：自确认被拒', () => {
    expect(approverValid({ approverId: 7, submitterId: 7, tier: 'supervisor', approverSubordinateIds: new Set([7]) }).ok).toBe(false);
  });
  it('非自决：同级（提交人不在下级闭包）被拒', () => {
    expect(approverValid({ approverId: 8, submitterId: 7, tier: 'supervisor', approverSubordinateIds: new Set([8, 9]) }).ok).toBe(false);
  });
  it('非自决：严格上级放行', () => {
    expect(approverValid({ approverId: 8, submitterId: 7, tier: 'supervisor', approverSubordinateIds: new Set([8, 7]) }).ok).toBe(true);
  });
  it('状态机：approved 仅可 voided、不可回 pending；已批准版本锁', () => {
    expect(canQuotTransition('approved', 'voided')).toBe(true);
    expect(canQuotTransition('approved', 'pending_review')).toBe(false);
    expect(canQuotTransition('draft', 'approved')).toBe(false);
    expect(isVersionLocked('approved')).toBe(true);
    expect(isVersionLocked('draft')).toBe(false);
  });
  it('会签要求：成本链→finance；反倾销命中→legal+tech', () => {
    const n = requiredCountersigns({ hasCostChain: true, taxInclusive: false, antiDumpHit: true, hasCertClaim: false, exportControlled: false });
    expect(n.find((x) => x.tag === 'finance')?.required).toBe(true);
    expect(n.find((x) => x.tag === 'legal')?.required).toBe(true);
    expect(n.find((x) => x.tag === 'tech')?.required).toBe(true);
  });
  it('会签派单：有 duty_tag 命中不升级；无人升级 sales_manager 并告警', () => {
    const hit = assignCountersign([{ personId: 21, roles: ['sales_rep'], dutyTag: 'finance' }], 'finance');
    expect(hit.assigneePersonIds).toEqual([21]);
    expect(hit.escalated).toBe(false);
    const esc = assignCountersign([{ personId: 22, roles: ['sales_rep'], dutyTag: 'legal' }], 'finance', { salesManager: { personId: 30, roles: ['sales_manager'], dutyTag: null } });
    expect(esc.escalated).toBe(true);
    expect(esc.assigneePersonIds).toEqual([30]);
  });
});

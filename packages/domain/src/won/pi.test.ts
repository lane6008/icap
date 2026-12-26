import { describe, expect, it } from 'vitest';
import {
  buildPiDraft,
  checkPiReadyForSubmit,
  normalizePiCountersignWhen,
  normalizePiFields,
  piCountersignTrigger,
  PI_COUNTERSIGN_FUNCTIONS,
  PI_COUNTERSIGN_FUNCTION_LABELS,
} from './pi.js';

describe('PI Agent 初稿拼装（buildPiDraft）', () => {
  it('优先取报价要素；无报价单价时绝不拿客户目标价当单价', () => {
    const r = buildPiDraft({
      inquiryId: 42,
      today: '2026-12-22',
      inquiryElements: { product: '玻璃香水瓶 100ml', qty: 3000, target_price_usd: 0.9, destination: 'DE' },
      quoteElements: { product_name: '玻璃香水瓶 100ml 定制盖', quantity: 3000, unit_price: 1.25, incoterm: 'FOB', payment_term: '30% TT 预付，70% 见提单', lead_time: '35 天', packing: '纸箱' },
      quoteCurrency: 'USD',
      companyName: 'Muster GmbH',
      customerCountry: 'DE',
    });
    expect(r.fields.productName).toBe('玻璃香水瓶 100ml 定制盖');
    expect(r.fields.unitPrice).toBe(1.25);
    expect(r.fields.totalAmount).toBe(3750);
    expect(r.fields.buyerName).toBe('Muster GmbH');
    expect(r.fields.piNo).toBe('PI-20261222-0042');
    expect(r.notes.join(' ')).toContain('非客户目标价');
  });

  it('无报价时：带品名数量、不带目标价为单价，列全提交必填缺项中文名', () => {
    const r = buildPiDraft({ inquiryId: 7, today: '2026-12-22', inquiryElements: { product: '乳液瓶', qty: 6000, target_price_usd: 0.48 } });
    expect(r.fields.productName).toBe('乳液瓶');
    expect(r.fields.quantity).toBe(6000);
    expect(r.fields.unitPrice).toBeNull();
    expect(r.missingLabels).toContain('单价');
    expect(r.missingLabels).toContain('卖方名称');
    expect(r.notes.join(' ')).toContain('客户目标价 0.48 仅供参考');
  });

  it('unclear 占位品名视为缺失，不预填进 PI 品名', () => {
    const r = buildPiDraft({ inquiryId: 9, today: '2026-12-22', inquiryElements: { product: 'unclear', qty: 0 } });
    expect(r.fields.productName).toBe('');
    expect(r.fields.quantity).toBeNull();
  });
});

describe('PI 提交校验与入参规整', () => {
  it('数量/单价须正数，totalAmount 缺省按数量×单价自动算', () => {
    const f = normalizePiFields({ piNo: 'PI-1', sellerName: 'S', buyerName: 'B', productName: 'P', quantity: 100, unitPrice: 2.5, currency: 'usd', incoterm: 'fob', paymentTerm: 'TT' });
    expect(f.currency).toBe('USD');
    expect(f.incoterm).toBe('FOB');
    const r = checkPiReadyForSubmit(f);
    expect(r.ok).toBe(true);
    expect(r.totalAmount).toBe(250);
  });
  it('缺项时列出中文标签，有效期负数被拒', () => {
    const f = normalizePiFields({ quantity: -1, unitPrice: 0, validityDays: -3 });
    const r = checkPiReadyForSubmit(f);
    expect(r.ok).toBe(false);
    expect(r.missing.join('、')).toContain('数量');
    expect(r.missing.join('、')).toContain('单价');
    expect(r.missing.join('、')).toContain('有效期');
  });
});

describe('M6-09 PI会签 触发条件（pi.countersign，0081 起四方并行）', () => {
  it('参数规整：空值回默认；仅 minAmountUsd 可配；旧 signerFunction 兼容忽略；非法值拒绝', () => {
    expect(normalizePiCountersignWhen(null)).toMatchObject({ ok: true, value: { minAmountUsd: 0 } });
    expect(normalizePiCountersignWhen({ signerFunction: 'product', minAmountUsd: '5000' })).toMatchObject({ ok: true, value: { minAmountUsd: 5000 } });
    expect(normalizePiCountersignWhen({ foo: 1 }).ok).toBe(false);
    expect(normalizePiCountersignWhen({ minAmountUsd: -5 }).ok).toBe(false);
  });
  it('四方职能集合固定：财务→法务→产品→总经理', () => {
    expect(PI_COUNTERSIGN_FUNCTIONS).toEqual(['finance', 'legal', 'product', 'gm']);
    expect(Object.values(PI_COUNTERSIGN_FUNCTION_LABELS).join('、')).toBe('财务、法务、产品、总经理');
  });
  it('触发面：下限 0 全签；USD 未达下限免签；非 USD 保守触发', () => {
    expect(piCountersignTrigger({ minAmountUsd: 0 }, 'USD', 10).required).toBe(true);
    const low = piCountersignTrigger({ minAmountUsd: 50000 }, 'USD', 20000);
    expect(low.required).toBe(false);
    expect(low.reason).toContain('低于');
    expect(piCountersignTrigger({ minAmountUsd: 50000 }, 'EUR', 20000).required).toBe(true);
    expect(piCountersignTrigger({ minAmountUsd: 50000 }, 'USD', 80000).required).toBe(true);
  });
});

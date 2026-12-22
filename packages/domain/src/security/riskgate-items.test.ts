// 风控闸门项目清单单测（M6-08 列表 + 操作）：项目覆盖、读值、格式化、写入校验、配置补丁。
import { describe, expect, it } from 'vitest';
import { DEFAULT_RISK_GATE, expandRiskGateKeyword, riskGateKeywordLabel, validateRiskGateConfig } from './riskgate.js';
import {
  PAYMENT_RISK_LEVELS,
  RISK_GATE_ITEMS,
  applyRiskGateItem,
  coerceRiskGateValue,
  findRiskGateItem,
  formatRiskGateValue,
  readRiskGateItemValue,
  riskGateLevelOptions,
  toRiskGateEditValue,
  toRiskGateLabels,
} from './riskgate-items.js';

const def = (key: string) => {
  const d = findRiskGateItem(key);
  if (!d) throw new Error(`缺项目 ${key}`);
  return d;
};

describe('riskgate-items 项目清单', () => {
  it('项目键唯一且覆盖 RiskGateConfig 全部字段', () => {
    const keys = RISK_GATE_ITEMS.map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual([
      'discount.autoMax',
      'discount.supervisorMax',
      'largeAmountUsd',
      'veryLargeAmountUsd',
      'paymentRiskAsk',
      'paymentRiskDeny',
      'redlines',
      'highRiskClauses',
      'batchApprovalThreshold',
    ]);
  });

  it('硬规则仅标注拒绝档与红线关键词', () => {
    expect(RISK_GATE_ITEMS.filter((i) => i.hardRule).map((i) => i.key)).toEqual(['paymentRiskDeny', 'redlines']);
  });

  it('未知项目返回 undefined', () => {
    expect(findRiskGateItem('nope')).toBeUndefined();
  });
});

describe('riskgate-items 读值与格式化', () => {
  it('读值覆盖每一项（数组项返回副本）', () => {
    for (const item of RISK_GATE_ITEMS) {
      expect(readRiskGateItemValue(DEFAULT_RISK_GATE, item.key)).toBeDefined();
    }
    const arr = readRiskGateItemValue(DEFAULT_RISK_GATE, 'redlines') as string[];
    arr.push('篡改');
    expect(DEFAULT_RISK_GATE.redlines).not.toContain('篡改');
  });

  it('未知项目读值抛错', () => {
    expect(() => readRiskGateItemValue(DEFAULT_RISK_GATE, 'nope')).toThrow();
  });

  it('格式化：百分比 / 美元 / 条数 / 档位 / 关键词（一律中文，不露英文码）', () => {
    expect(formatRiskGateValue(def('discount.autoMax'), 0.05)).toBe('5%');
    expect(formatRiskGateValue(def('discount.supervisorMax'), 0.075)).toBe('7.5%');
    expect(formatRiskGateValue(def('largeAmountUsd'), 50000)).toBe('$50,000');
    expect(formatRiskGateValue(def('batchApprovalThreshold'), 500)).toBe('500 条');
    expect(formatRiskGateValue(def('paymentRiskAsk'), ['medium', 'high'])).toBe('中 / 高');
    expect(formatRiskGateValue(def('paymentRiskDeny'), ['extreme'])).toBe('极高');
    expect(formatRiskGateValue(def('redlines'), ['制裁', '禁运'])).toBe('被制裁、禁运');
    expect(formatRiskGateValue(def('highRiskClauses'), DEFAULT_RISK_GATE.highRiskClauses)).toBe('赊销（O/A）、承兑交单（D/A）、寄售、全额赊销');
  });

  it('默认红线整组显示中文名（同一含义的中英文词合并）', () => {
    expect(formatRiskGateValue(def('redlines'), DEFAULT_RISK_GATE.redlines)).toBe('被制裁、禁运、拒绝往来方、出口管制');
  });

  it('展示标签：档位与关键词均给中文名', () => {
    expect(toRiskGateLabels(def('paymentRiskAsk'), ['medium', 'high'])).toEqual(['中', '高']);
    expect(toRiskGateLabels(def('redlines'), DEFAULT_RISK_GATE.redlines)).toEqual(['被制裁', '禁运', '拒绝往来方', '出口管制']);
    expect(toRiskGateLabels(def('largeAmountUsd'), 50000)).toEqual([]);
  });

  it('弹窗初值：数值项保留原值（不得丢成空数组），数组项给中文名', () => {
    expect(toRiskGateEditValue(def('largeAmountUsd'), 50000)).toBe(50000);
    expect(toRiskGateEditValue(def('discount.autoMax'), 0.05)).toBe(0.05);
    expect(toRiskGateEditValue(def('batchApprovalThreshold'), 500)).toBe(500);
    expect(toRiskGateEditValue(def('paymentRiskAsk'), ['medium', 'high'])).toEqual(['中', '高']);
    expect(toRiskGateEditValue(def('redlines'), DEFAULT_RISK_GATE.redlines)).toEqual(['被制裁', '禁运', '拒绝往来方', '出口管制']);
  });

  it('档位下拉候选：值为码、文本为中文', () => {
    const opts = riskGateLevelOptions();
    expect(opts).toHaveLength(PAYMENT_RISK_LEVELS.length);
    expect(opts.map((o) => o.value)).toEqual([...PAYMENT_RISK_LEVELS]);
    expect(opts.every((o) => o.label !== '' && o.label !== o.value)).toBe(true);
  });

  it('关键词语义组：码 → 中文名、中文名 → 整组关键词', () => {
    expect(riskGateKeywordLabel('sanctioned')).toBe('被制裁');
    expect(riskGateKeywordLabel('制裁')).toBe('被制裁');
    expect(riskGateKeywordLabel('open_account')).toBe('赊销（O/A）');
    expect(riskGateKeywordLabel('自定义词')).toBe('自定义词');
    expect(expandRiskGateKeyword('禁运')).toEqual(['embargo', '禁运']);
    expect(expandRiskGateKeyword('赊销（O/A）')).toEqual(['O/A', 'open_account']);
    expect(expandRiskGateKeyword('自定义词')).toEqual(['自定义词']);
  });
});

describe('riskgate-items 写入校验', () => {
  it('数值项：合法值通过', () => {
    expect(coerceRiskGateValue(def('discount.autoMax'), 0.08)).toEqual({ ok: true, value: 0.08 });
    expect(coerceRiskGateValue(def('largeAmountUsd'), '80000')).toEqual({ ok: true, value: 80000 });
    expect(coerceRiskGateValue(def('batchApprovalThreshold'), 20)).toEqual({ ok: true, value: 20 });
  });

  it('数值项：越界 / 非数字 / 非整数被拒', () => {
    expect(coerceRiskGateValue(def('discount.autoMax'), 5).ok).toBe(false);
    expect(coerceRiskGateValue(def('discount.autoMax'), -0.1).ok).toBe(false);
    expect(coerceRiskGateValue(def('largeAmountUsd'), 'abc').ok).toBe(false);
    expect(coerceRiskGateValue(def('largeAmountUsd'), -1).ok).toBe(false);
    expect(coerceRiskGateValue(def('batchApprovalThreshold'), 0).ok).toBe(false);
    expect(coerceRiskGateValue(def('batchApprovalThreshold'), 1.5).ok).toBe(false);
  });

  it('档位项：仅接受权威档位（码或中文名），且去重', () => {
    expect(coerceRiskGateValue(def('paymentRiskAsk'), ['medium', 'high', 'medium'])).toEqual({ ok: true, value: ['medium', 'high'] });
    expect(coerceRiskGateValue(def('paymentRiskAsk'), ['中', '高'])).toEqual({ ok: true, value: ['medium', 'high'] });
    expect(coerceRiskGateValue(def('paymentRiskDeny'), '极高')).toEqual({ ok: true, value: ['extreme'] });
    const bad = coerceRiskGateValue(def('paymentRiskDeny'), ['extreme', 'unknown']);
    expect(bad.ok).toBe(false);
    expect(PAYMENT_RISK_LEVELS).toContain('extreme');
  });

  it('关键词项：字符串按逗号/换行拆分，空值被拒', () => {
    expect(coerceRiskGateValue(def('redlines'), '制裁, 禁运\n出口管制')).toEqual({
      ok: true,
      value: ['sanctioned', '制裁', 'embargo', '禁运', '出口管制'],
    });
    expect(coerceRiskGateValue(def('redlines'), '  ').ok).toBe(false);
    expect(coerceRiskGateValue(def('highRiskClauses'), []).ok).toBe(false);
  });

  it('关键词项：提交中文名会展开回整组（保持中英文文本都能命中）', () => {
    expect(coerceRiskGateValue(def('highRiskClauses'), '赊销（O/A）、寄售')).toEqual({
      ok: true,
      value: ['O/A', 'open_account', 'consignment'],
    });
    expect(coerceRiskGateValue(def('redlines'), ['被制裁', '伊朗'])).toEqual({
      ok: true,
      value: ['sanctioned', '制裁', '伊朗'],
    });
  });
});

describe('riskgate-items 配置补丁', () => {
  it('只改目标项，其余保持不变，且不污染原配置', () => {
    const next = applyRiskGateItem(DEFAULT_RISK_GATE, 'largeAmountUsd', 80000);
    expect(next.largeAmountUsd).toBe(80000);
    expect(next.veryLargeAmountUsd).toBe(DEFAULT_RISK_GATE.veryLargeAmountUsd);
    expect(next.discount).toEqual(DEFAULT_RISK_GATE.discount);
    expect(DEFAULT_RISK_GATE.largeAmountUsd).toBe(50000);
  });

  it('折扣子项只改一个键', () => {
    const next = applyRiskGateItem(DEFAULT_RISK_GATE, 'discount.autoMax', 0.03);
    expect(next.discount).toEqual({ autoMax: 0.03, supervisorMax: DEFAULT_RISK_GATE.discount.supervisorMax });
  });

  it('数组项整体替换', () => {
    const next = applyRiskGateItem(DEFAULT_RISK_GATE, 'redlines', ['制裁']);
    expect(next.redlines).toEqual(['制裁']);
  });

  it('未知项目抛错', () => {
    expect(() => applyRiskGateItem(DEFAULT_RISK_GATE, 'nope', 1)).toThrow();
  });

  it('补丁结果仍可通过闸门配置校验', () => {
    const next = applyRiskGateItem(DEFAULT_RISK_GATE, 'batchApprovalThreshold', 50);
    const v = validateRiskGateConfig(next);
    expect(v.ok).toBe(true);
    expect(v.effective.batchApprovalThreshold).toBe(50);
  });
});

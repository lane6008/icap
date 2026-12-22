// M6-03 线索等级规则纯逻辑单测：校验回落 / 权重全 0 兜底 / 分级线 A>B>C 约束 / runTripgate②识别分级按自定义规则落级。
import { describe, expect, it } from 'vitest';
import { DEFAULT_LEAD_LEVEL_RULE, normalizeLeadLevelRule, validateLeadLevelRule } from './lead-level-rule.js';
import { runTripgate } from './triplegate.js';

describe('validateLeadLevelRule（M6-03）', () => {
  it('合法配置 → 无告警、原值保留', () => {
    const v = validateLeadLevelRule({
      weights: { background: 30, completeness: 20, urgency: 20, match: 15, history: 15 },
      thresholds: { A: 85, B: 65, C: 45 },
    });
    expect(v.warnings).toHaveLength(0);
    expect(v.rule.weights.background).toBe(30);
    expect(v.rule.thresholds.A).toBe(85);
  });

  it('空输入 → 回落默认，无告警（读兜底静默）', () => {
    const v = validateLeadLevelRule(undefined);
    expect(v.rule).toEqual(DEFAULT_LEAD_LEVEL_RULE);
  });

  it('权重越界 → 告警 + 该项回落默认', () => {
    const v = validateLeadLevelRule({ weights: { background: 150, completeness: 25, urgency: 20, match: 15, history: 15 }, thresholds: { A: 80, B: 60, C: 40 } });
    expect(v.warnings.some((w) => w.includes('客户背景实力'))).toBe(true);
    expect(v.rule.weights.background).toBe(DEFAULT_LEAD_LEVEL_RULE.weights.background);
  });

  it('权重全为 0 → 告警 + 回落默认权重', () => {
    const v = validateLeadLevelRule({ weights: { background: 0, completeness: 0, urgency: 0, match: 0, history: 0 }, thresholds: { A: 80, B: 60, C: 40 } });
    expect(v.warnings.some((w) => w.includes('全为 0'))).toBe(true);
    expect(v.rule.weights).toEqual(DEFAULT_LEAD_LEVEL_RULE.weights);
  });

  it('分级线非 A>B>C → 告警 + 三项回落默认', () => {
    const v = validateLeadLevelRule({ weights: DEFAULT_LEAD_LEVEL_RULE.weights, thresholds: { A: 50, B: 70, C: 40 } });
    expect(v.warnings.some((w) => w.includes('A > B > C'))).toBe(true);
    expect(v.rule.thresholds).toEqual(DEFAULT_LEAD_LEVEL_RULE.thresholds);
  });

  it('normalizeLeadLevelRule 吞掉告警只给生效值', () => {
    const r = normalizeLeadLevelRule({ weights: { background: 150 }, thresholds: { A: 80, B: 60, C: 40 } });
    expect(r.weights.background).toBe(DEFAULT_LEAD_LEVEL_RULE.weights.background);
  });
});

describe('runTripgate 按 M6-03 分级规则落级', () => {
  const dims = { background: 100, completeness: 100, urgency: 0, match: 0, history: 0 }; // 满分前两项 → 默认权重下 50 分
  const base = {
    filter: { categories: {}, countries: [] } as never,
    identify: { elements: { product: 'x', qty: '2' }, extractConfidence: 0.95, scoreDims: dims },
    dedup: { similarity: 0.1 },
  };

  it('默认阈值（A80/B60/C40）→ 50 分落 C', () => {
    const r = runTripgate(base as never, 't-default');
    expect(r.score).toBe(50);
    expect(r.level).toBe('C');
  });

  it('自定义分级线（C=55）→ 同分改落 D', () => {
    const r = runTripgate({ ...base, grade: { thresholds: { A: 90, B: 70, C: 55 } } } as never, 't-custom');
    expect(r.score).toBe(50);
    expect(r.level).toBe('D');
  });

  it('自定义权重（放大 background）→ 同分维改落 A', () => {
    // background 权重拉到极高：total=100*90 /(90+1+1+1+1)≈95.7 ≥ 80 → A
    const r = runTripgate({ ...base, grade: { weights: { background: 90, completeness: 1, urgency: 1, match: 1, history: 1 }, thresholds: { A: 80, B: 60, C: 40 } } } as never, 't-weight');
    expect(r.level).toBe('A');
  });
});

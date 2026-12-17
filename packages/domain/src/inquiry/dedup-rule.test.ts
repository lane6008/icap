// M6-02 查重归一规则纯逻辑单测：校验回落 / 免费域纪律 / 强键加权相似度 / 同单主题相似度 / decideDedup 自动合并开关。
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DEDUP_RULE,
  isFreeEmailHost,
  normalizeDedupRule,
  scoreIdentitySimilarity,
  subjectSimilarity,
  validateDedupRule,
} from './dedup-rule.js';
import { decideDedup } from './dedup.js';

describe('validateDedupRule（M6-02）', () => {
  it('合法配置 → 无告警、原值保留', () => {
    const v = validateDedupRule({ customerWindowDays: 60, dealWindowDays: 10, mergeThreshold: 0.85, reviewThreshold: 0.5, autoMerge: false, weights: { email: 1, phone: 0.7, company: 0.5, domain: 0.4 }, subjectMinSimilarity: 0.6 });
    expect(v.warnings).toHaveLength(0);
    expect(v.rule.customerWindowDays).toBe(60);
    expect(v.rule.autoMerge).toBe(false);
  });

  it('越界/非法 → 逐项回落默认并告警', () => {
    const v = validateDedupRule({ customerWindowDays: 999, dealWindowDays: 0, mergeThreshold: 1.5, subjectMinSimilarity: -1 });
    expect(v.warnings.length).toBeGreaterThanOrEqual(4);
    expect(v.rule.customerWindowDays).toBe(DEFAULT_DEDUP_RULE.customerWindowDays);
    expect(v.rule.dealWindowDays).toBe(DEFAULT_DEDUP_RULE.dealWindowDays);
    expect(v.rule.mergeThreshold).toBe(DEFAULT_DEDUP_RULE.mergeThreshold);
    expect(v.rule.subjectMinSimilarity).toBe(DEFAULT_DEDUP_RULE.subjectMinSimilarity);
  });

  it('仲裁线 ≥ 合并线 → 仲裁线回落默认', () => {
    const v = validateDedupRule({ mergeThreshold: 0.8, reviewThreshold: 0.9 });
    expect(v.rule.reviewThreshold).toBe(DEFAULT_DEDUP_RULE.reviewThreshold);
    expect(v.warnings.some((w) => w.includes('人工仲裁线'))).toBe(true);
  });

  it('权重全 0 → 回落默认权重（永不合并的保护）', () => {
    const v = validateDedupRule({ weights: { email: 0, phone: 0, company: 0, domain: 0 } });
    expect(v.rule.weights).toEqual(DEFAULT_DEDUP_RULE.weights);
    expect(v.warnings.some((w) => w.includes('权重'))).toBe(true);
  });

  it('空输入 → 全默认，normalizeDedupRule 静默兜底', () => {
    expect(normalizeDedupRule(undefined)).toEqual(DEFAULT_DEDUP_RULE);
    expect(normalizeDedupRule({ garbage: 1 })).toEqual(DEFAULT_DEDUP_RULE);
  });
});

describe('scoreIdentitySimilarity（强键加权）', () => {
  it('邮箱一致（唯一可比维度）→ 1', () => {
    expect(scoreIdentitySimilarity({ email: 'a@acme.com' }, { email: 'a@acme.com' })).toBe(1);
  });

  it('邮箱不同 + 公司名一致 → 按权重比例', () => {
    // email(1) 不命中 + company(0.6) 命中 → 0.6/1.6
    const s = scoreIdentitySimilarity({ email: 'a@acme.com', company: 'acme' }, { email: 'b@acme.com', company: 'acme' });
    expect(s).toBeCloseTo(0.6 / 1.6, 3);
  });

  it('免费邮箱域：域名命中不计分（不同客户同 gmail 不误并）', () => {
    const a = { domain: 'gmail.com', email: 'a@gmail.com' };
    const b = { domain: 'gmail.com', email: 'b@gmail.com' };
    // 仅 email 可比且不命中；domain 被剔除 → 0
    expect(scoreIdentitySimilarity(a, b)).toBe(0);
  });

  it('企业域一致（无其他可比键）→ 1', () => {
    expect(scoreIdentitySimilarity({ domain: 'acme.com' }, { domain: 'acme.com' })).toBe(1);
  });

  it('无可比维度 → 0（内容不参与）', () => {
    expect(scoreIdentitySimilarity({}, {})).toBe(0);
  });
});

describe('subjectSimilarity / isFreeEmailHost', () => {
  it('相同主题 → 1；完全不同 → 0', () => {
    expect(subjectSimilarity('10ml amber glass bottle', '10ml amber glass bottle')).toBe(1);
    expect(subjectSimilarity('glass bottle', 'steel pipe')).toBe(0);
  });

  it('大小写/标点不敏感，部分重叠在 (0,1)', () => {
    const s = subjectSimilarity('10ML Amber Glass Bottle!!', '10ml amber glass jar');
    expect(s).toBeGreaterThan(0);
    expect(s).toBeLessThan(1);
  });

  it('免费域判定大小写不敏感', () => {
    expect(isFreeEmailHost('Gmail.COM')).toBe(true);
    expect(isFreeEmailHost('acme.com')).toBe(false);
    expect(isFreeEmailHost(null)).toBe(false);
  });
});

describe('decideDedup 自动合并开关', () => {
  it('autoMerge=false：达合并线也转人工', () => {
    const r = decideDedup({ similarity: 0.95, matchedCustomerId: 7 }, { merge: 0.9, review: 0.6, autoMerge: false });
    expect(r.decision).toBe('review');
    expect(r.reason).toContain('自动合并');
  });

  it('autoMerge 缺省：保持既有 merge 行为', () => {
    const r = decideDedup({ similarity: 0.95, matchedCustomerId: 7 }, { merge: 0.9, review: 0.6 });
    expect(r.decision).toBe('merge');
  });

  it('他人私海纪律优先于开关：仍 review', () => {
    const r = decideDedup({ similarity: 0.95, matchedCustomerId: 7, targetOwnerPersonId: 3, requesterPersonId: 9 });
    expect(r.decision).toBe('review');
  });
});

// WP-05 三道关/分级/查重 纯逻辑单测（门禁）
import { describe, expect, it } from 'vitest';
import { gradeInquiry, levelFromScore, scoreInquiry, valueTier } from './scoring.js';
import { customerDedupKey, decideDedup, domainVariant, normalizeCompanyName, normalizeEmail, normalizePhone } from './dedup.js';
import { decideFilter, decideIdentify, runTripgate } from './triplegate.js';

describe('scoring 五维加权', () => {
  it('全满 → 100 / A', () => {
    const s = scoreInquiry({ background: 100, completeness: 100, urgency: 100, match: 100, history: 100 });
    expect(s).toBe(100);
    expect(levelFromScore(s)).toBe('A');
  });
  it('前三维满后两维 0 → 70（25+25+20）', () => {
    const g = gradeInquiry({ background: 100, completeness: 100, urgency: 100, match: 0, history: 0 });
    expect(g.score).toBe(70);
    expect(g.level).toBe('B');
  });
  it('输入越界钳制 0–100', () => {
    expect(scoreInquiry({ background: 200, completeness: 100, urgency: 100, match: 100, history: 100 })).toBe(100);
    expect(scoreInquiry({ background: -50, completeness: 0, urgency: 0, match: 0, history: 0 })).toBe(0);
  });
  it('等级边界 80/60/40', () => {
    expect(levelFromScore(80)).toBe('A');
    expect(levelFromScore(79.99)).toBe('B');
    expect(levelFromScore(60)).toBe('B');
    expect(levelFromScore(59)).toBe('C');
    expect(levelFromScore(40)).toBe('C');
    expect(levelFromScore(39)).toBe('D');
  });
});

describe('valueTier 价值分层', () => {
  it('高成交额 → strategic', () => expect(valueTier({ level: 'C', dealAmount: 60000, touchCount: 0 })).toBe('strategic'));
  it('A + 强互动 → strategic', () => expect(valueTier({ level: 'A', dealAmount: 0, touchCount: 5 })).toBe('strategic'));
  it('B + 有互动 → key', () => expect(valueTier({ level: 'B', dealAmount: 0, touchCount: 1 })).toBe('key'));
  it('D 无互动 → watch', () => expect(valueTier({ level: 'D', dealAmount: 0, touchCount: 0 })).toBe('watch'));
});

describe('dedup 归一', () => {
  it('email 大小写/非法', () => {
    expect(normalizeEmail(' Bob@ACME.com ')).toBe('bob@acme.com');
    expect(normalizeEmail('not-an-email')).toBeNull();
  });
  it('domain 去 www 前缀', () => expect(domainVariant('WWW.ACME.com.')).toBe('acme.com'));
  it('公司名去法律后缀', () => expect(normalizeCompanyName('Acme Co., Ltd.')).toBe('acme'));
  it('phone 仅数字去前导零', () => expect(normalizePhone('+86 138-0000-0000')).toBe('8613800000000'));
  it('dedup key 优先 email，其次 domain+company', () => {
    expect(customerDedupKey({ email: 'a@acme.com', companyName: 'Acme Ltd' })).toBe('email:a@acme.com');
    expect(customerDedupKey({ domain: 'acme.com', companyName: 'Acme Ltd' })).toBe('dc:acme.com|acme');
    expect(customerDedupKey({})).toBeNull();
  });
});

describe('decideDedup 纪律', () => {
  it('高相似同归属 → merge', () => {
    expect(decideDedup({ similarity: 0.95, matchedCustomerId: 7, targetOwnerPersonId: 3, requesterPersonId: 3 }).decision).toBe('merge');
  });
  it('高相似命中他人私海 → review（禁静默并入）', () => {
    expect(decideDedup({ similarity: 0.95, matchedCustomerId: 7, targetOwnerPersonId: 9, requesterPersonId: 3 }).decision).toBe('review');
  });
  it('中相似 → review（疑似不静默合并）', () => {
    expect(decideDedup({ similarity: 0.7 }).decision).toBe('review');
  });
  it('低相似 → new', () => expect(decideDedup({ similarity: 0.3 }).decision).toBe('new'));
});

describe('triplegate 三道关', () => {
  const cleanFilter = { spam: 0.1, phishing: 0.05 };
  const goodIdentify = {
    elements: { product: 'LED', qty: 500, port: 'LA' },
    extractConfidence: 0.9,
    scoreDims: { background: 80, completeness: 80, urgency: 70, match: 90, history: 60 },
  };
  it('钓鱼高分 → 拦截 rejected', () => {
    const f = decideFilter({ phishing: 0.95 });
    expect(f.pass).toBe(false);
    expect(f.category).toBe('phishing');
  });
  it('全干净 → clean 放行', () => expect(decideFilter(cleanFilter).category).toBe('clean'));
  it('要素严重缺失 → missingCritical', () => {
    expect(decideIdentify({ elements: { product: 'x' }, extractConfidence: 0.9, scoreDims: goodIdentify.scoreDims }).missingCritical).toBe(true);
  });
  it('总决策 accepted（干净+高置信+新建+要素足）', () => {
    const r = runTripgate({ filter: cleanFilter, identify: goodIdentify, dedup: { similarity: 0.2 } }, 'trace-ok');
    expect(r.disposition).toBe('accepted');
    expect(['A', 'B']).toContain(r.level);
  });
  it('总决策 review（疑似重复）', () => {
    const r = runTripgate({ filter: cleanFilter, identify: goodIdentify, dedup: { similarity: 0.7 } }, 'trace-dup');
    expect(r.disposition).toBe('review');
    expect(r.reviewReasons.length).toBeGreaterThan(0);
  });
  it('总决策 rejected（过滤拦截优先）', () => {
    const r = runTripgate({ filter: { phishing: 0.99 }, identify: goodIdentify, dedup: { similarity: 0.2 } }, 'trace-rej');
    expect(r.disposition).toBe('rejected');
  });
});

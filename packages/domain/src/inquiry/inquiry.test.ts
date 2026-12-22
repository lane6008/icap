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
    expect(r.reviewReasons.join()).toContain('phishing'); // 拦截依据回带，供台账/申诉展示
  });

  // —— M6-01 采集过滤 · 销售地区（剔除→拦截 / 目标清单非空且不符→转人工）——
  it('命中剔除国家 → 拦截为废单，与噪声分无关', () => {
    const f = decideFilter({ ...cleanFilter, countries: ['NG'] }, { reject: 0.85, review: 0.5, excludedCountries: ['NG', 'IR'] });
    expect(f.pass).toBe(false);
    expect(f.category).toBe('excluded_country');
    expect(f.countries).toEqual(['NG']);
    expect(f.reason).toContain('剔除国家');
  });
  it('剔除优先于目标：同时在两份清单时按拦截处理', () => {
    const f = decideFilter({ countries: ['DE'] }, { reject: 0.85, review: 0.5, excludedCountries: ['DE'], targetCountries: ['DE'] });
    expect(f.category).toBe('excluded_country');
    expect(f.pass).toBe(false);
  });
  it('目标清单为空 → 不做目标判定（仅剔除清单参与）', () => {
    const f = decideFilter({ ...cleanFilter, countries: ['BR'] }, { reject: 0.85, review: 0.5, excludedCountries: ['NG'], targetCountries: [] });
    expect(f.category).toBe('clean');
    expect(f.pass).toBe(true);
  });
  it('目标清单非空且国别不在其中 → 放行但标 outside_target', () => {
    const f = decideFilter({ ...cleanFilter, countries: ['BR'] }, { reject: 0.85, review: 0.5, excludedCountries: [], targetCountries: ['DE', 'FR'] });
    expect(f.pass).toBe(true);
    expect(f.category).toBe('outside_target');
    expect(f.reason).toContain('目标国家清单');
  });
  it('判定不出国别 → 既不拦也不转人工（无证据不判定）', () => {
    const th = { reject: 0.85, review: 0.5, excludedCountries: ['NG'], targetCountries: ['DE'] };
    expect(decideFilter(cleanFilter, th).category).toBe('clean');
  });
  it('总决策：非目标国 → review 且理由入队', () => {
    const r = runTripgate(
      {
        filter: { ...cleanFilter, countries: ['BR'] },
        identify: goodIdentify,
        dedup: { similarity: 0.2 },
        filterThresholds: { reject: 0.85, review: 0.5, targetCountries: ['DE', 'FR'] },
      },
      'trace-region',
    );
    expect(r.disposition).toBe('review');
    expect(r.reviewReasons.join()).toContain('目标国家清单');
  });
  it('总决策：剔除国优先于存疑噪声，一律 rejected', () => {
    const r = runTripgate(
      {
        filter: { price_fishing: 0.7, countries: ['IR'] },
        identify: goodIdentify,
        dedup: { similarity: 0.2 },
        filterThresholds: { reject: 0.85, review: 0.5, excludedCountries: ['IR'] },
      },
      'trace-region-rej',
    );
    expect(r.disposition).toBe('rejected');
    expect(r.gates.filter.category).toBe('excluded_country');
    expect(r.reviewReasons.join()).toContain('剔除国家');
  });

  // —— M5-03 客户黑名单→①过滤关硬拦（优先于国别与噪声）——
  it('命中拉黑客户 → 拦截为废单，带出拉黑原因', () => {
    const f = decideFilter({ ...cleanFilter, blacklist: { customerId: 7, customerName: 'Acme Glass', reason: '竞对套价' } });
    expect(f.pass).toBe(false);
    expect(f.category).toBe('blacklisted');
    expect(f.confidence).toBe(1);
    expect(f.reason).toContain('Acme Glass');
    expect(f.reason).toContain('竞对套价');
  });
  it('拉黑优先于剔除国与高危噪声', () => {
    const f = decideFilter(
      { phishing: 0.99, countries: ['IR'], blacklist: { customerId: 3 } },
      { reject: 0.85, review: 0.5, excludedCountries: ['IR'] },
    );
    expect(f.category).toBe('blacklisted');
    expect(f.reason).toContain('编号 3'); // 客户名缺失时回落编号展示
  });
  it('blacklist 为 null/缺省 → 不参与判定', () => {
    expect(decideFilter({ ...cleanFilter, blacklist: null }).category).toBe('clean');
  });
  it('总决策：拉黑客户新询盘一律 rejected 且理由回带', () => {
    const r = runTripgate(
      { filter: { ...cleanFilter, blacklist: { customerId: 9, customerName: 'Nordic Display AB', reason: '欺诈' } }, identify: goodIdentify, dedup: { similarity: 0.2 } },
      'trace-blacklist',
    );
    expect(r.disposition).toBe('rejected');
    expect(r.gates.filter.category).toBe('blacklisted');
    expect(r.reviewReasons.join()).toContain('已拉黑');
  });
});

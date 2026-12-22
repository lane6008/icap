// M6-01 采集过滤 · 国别归一纯函数单测。
// 纪律口径：只认结构化线索（显式字段 / 带标签写法 / 邮箱 ccTLD 兜底），认不出即不产出信号。
import { describe, expect, it } from 'vitest';
import {
  KNOWN_COUNTRY_CODES,
  collectCountrySignals,
  countryDisplayNames,
  countryDisplayName,
  countryFromEmailDomain,
  normalizeCountryCode,
} from './country.js';

describe('normalizeCountryCode（写法归一）', () => {
  it('二字码大小写不敏感', () => {
    expect(normalizeCountryCode('de')).toBe('DE');
    expect(normalizeCountryCode(' NG ')).toBe('NG');
    expect(normalizeCountryCode('us')).toBe('US');
  });

  it('英文全称 / 常见简称 / 中文名均可归一', () => {
    expect(normalizeCountryCode('Germany')).toBe('DE');
    expect(normalizeCountryCode('United States of America')).toBe('US');
    expect(normalizeCountryCode('USA')).toBe('US');
    expect(normalizeCountryCode('尼日利亚')).toBe('NG');
    expect(normalizeCountryCode('阿联酋')).toBe('AE');
    expect(normalizeCountryCode('中国')).toBe('CN');
  });

  it('「UK」归一到 ISO 正式码 GB；组合写法取首段', () => {
    expect(normalizeCountryCode('UK')).toBe('GB');
    expect(normalizeCountryCode('United Kingdom')).toBe('GB');
    expect(normalizeCountryCode('DE / Germany')).toBe('DE');
    expect(normalizeCountryCode('德国 (Germany)')).toBe('DE');
  });

  it('认不出返回 null，绝不猜测', () => {
    expect(normalizeCountryCode('')).toBeNull();
    expect(normalizeCountryCode(null)).toBeNull();
    expect(normalizeCountryCode(undefined)).toBeNull();
    expect(normalizeCountryCode(123)).toBeNull();
    expect(normalizeCountryCode('Wonderland')).toBeNull();
    expect(normalizeCountryCode('Nigeria and Ghana')).toBeNull();
  });
});

describe('countryDisplayName（判定理由回显）', () => {
  it('码 → 「NG 尼日利亚」；目录外回落原码', () => {
    expect(countryDisplayName('ng')).toBe('NG 尼日利亚');
    expect(countryDisplayName('DE')).toBe('DE 德国');
    expect(countryDisplayName('ZZ')).toBe('ZZ');
    expect(countryDisplayName(null)).toBe('');
  });

  it('批量去重剔空', () => {
    expect(countryDisplayNames(['NG', 'ng', '尼日利亚', '', null])).toEqual(['NG 尼日利亚']);
  });
});

describe('countryFromEmailDomain（ccTLD 兜底）', () => {
  it('两字母国家后缀参与', () => {
    expect(countryFromEmailDomain(' purchasing@mueller.de')).toBe('DE');
    expect(countryFromEmailDomain('sato@example.jp')).toBe('JP');
    expect(countryFromEmailDomain('abc.com.br')).toBe('BR');
  });

  it('.com/.net 等通用后缀与品牌域不参与（避免把 .co/.io 当国家）', () => {
    expect(countryFromEmailDomain('buyer@gmail.com')).toBeNull();
    expect(countryFromEmailDomain('startup@studio.co')).toBeNull();
    expect(countryFromEmailDomain('dev@tool.io')).toBeNull();
    expect(countryFromEmailDomain('bot@agent.ai')).toBeNull();
    expect(countryFromEmailDomain('brand.build')).toBeNull();
    expect(countryFromEmailDomain('')).toBeNull();
  });
});

describe('collectCountrySignals（结构化线索次序）', () => {
  it('显式字段优先，且不被 ccTLD 覆盖', () => {
    const got = collectCountrySignals({ values: ['DE'], email: 'sales@trader.ng' });
    expect(got).toEqual(['DE']);
  });

  it('数组字段逐项归一并去重', () => {
    expect(collectCountrySignals({ values: ['Germany', 'DE', null, '尼日利亚'] })).toEqual(['DE', 'NG']);
  });

  it('带标签写法：中英文标签均识别', () => {
    expect(collectCountrySignals({ text: 'Country: Brazil\nWe need 500pcs of valve.' })).toEqual(['BR']);
    expect(collectCountrySignals({ text: '采购询价\n目的国：阿联酋' })).toEqual(['AE']);
    expect(collectCountrySignals({ text: 'Ship to: Portugal, DDP' })).toEqual(['PT']);
    expect(collectCountrySignals({ text: '国家/地区：西班牙' })).toEqual(['ES']);
  });

  it('正文自由提及不当国别信号（顺带提到别国供应商不触发）', () => {
    expect(collectCountrySignals({ text: 'We compared your price with a supplier in Vietnam last year.' })).toEqual([]);
  });

  it('前两类线索全空时才用邮箱 ccTLD 兜底', () => {
    expect(collectCountrySignals({ text: 'Request for quotation, 200 pcs.', email: 'a.b@firm.fr' })).toEqual(['FR']);
  });

  it('无任何线索 → 空数组（由调用方按无证据不判定处理）', () => {
    expect(collectCountrySignals({ text: 'Please quote your best price.', email: 'a.b@gmail.com' })).toEqual([]);
    expect(collectCountrySignals({})).toEqual([]);
  });
});

describe('目录完整性', () => {
  it('常用贸易市场齐全且均为二字大写码', () => {
    expect(KNOWN_COUNTRY_CODES.length).toBeGreaterThan(150);
    for (const c of KNOWN_COUNTRY_CODES) expect(c).toMatch(/^[A-Z]{2}$/);
    for (const c of ['DE', 'US', 'GB', 'FR', 'PT', 'NG', 'IR', 'AE', 'BR', 'SG', 'CN', 'JP']) {
      expect(KNOWN_COUNTRY_CODES).toContain(c);
    }
  });
});

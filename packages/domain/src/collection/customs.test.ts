import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CUSTOMS_CONFIG,
  buildCustomsRequests,
  customsShipmentsToEvidence,
  filterCustomsShipments,
  isChannel,
  isForwarderName,
  normalizeCustomsConfig,
  validateCustomsConfig,
} from '../index.js';

describe('海关数据渠道（customs_data）配置模型与请求构造', () => {
  it('注册为合法渠道枚举', () => {
    expect(isChannel('customs_data')).toBe(true);
  });

  it('默认配置开箱通过校验（ImportYeti 官方端点与 IYApiKey 头）', () => {
    expect(validateCustomsConfig(DEFAULT_CUSTOMS_CONFIG)).toEqual([]);
    const reqs = buildCustomsRequests({ ...DEFAULT_CUSTOMS_CONFIG, apiKey: 'secret-key' }, 'Acme Trading LLC', new Date('2026-12-26T00:00:00Z'));
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.direction).toBe('import');
    expect(reqs[0]!.method).toBe('GET');
    const u = new URL(reqs[0]!.url);
    expect(u.origin).toBe('https://data.importyeti.com');
    expect(u.pathname).toBe('/v1.0/powerquery/us-import/bols');
    expect(u.searchParams.get('company_name')).toBe('Acme Trading LLC');
    expect(u.searchParams.get('page_size')).toBe('50');
    expect(u.searchParams.get('subscription-key')).toBeNull();
    expect(reqs[0]!.headers.IYApiKey).toBe('secret-key');
    expect(reqs[0]!.headers.Authorization).toBeUndefined();
  });

  it('腾道参数规范：catalog/startDate/endDate/importer/exporter 必填与选填，bearer 鉴权不重复加前缀', () => {
    const cfg = normalizeCustomsConfig({
      provider: 'tendata',
      apiEndpoint: 'https://api.example-customs.test',
      searchPath: '/api/v1/trade',
      httpMethod: 'POST',
      authMode: 'bearer',
      apiKey: 'Bearer tok-123',
      catalog: 'us',
      tradeDirection: 'both',
      productKeyword: 'furniture;wood',
      lookbackDays: 365,
    });
    expect(validateCustomsConfig(cfg)).toEqual([]);
    const reqs = buildCustomsRequests(cfg, 'Buyer Co.', new Date('2026-12-26T00:00:00Z'));
    expect(reqs.map((r) => r.direction)).toEqual(['import', 'export']);
    expect(reqs[0]!.headers.Authorization).toBe('Bearer tok-123');
    expect(reqs[0]!.body).toMatchObject({ catalog: 'us', startDate: '2025-12-26', endDate: '2026-12-26', importer: 'Buyer Co.', productDesc: 'furniture;wood' });
    expect(reqs[1]!.body?.exporter).toBe('Buyer Co.');
    expect(reqs[1]!.body?.importer).toBeUndefined();
    expect(reqs[0]!.url.includes('tok-123')).toBe(false);
  });

  it('query_key 鉴权写入 URL 参数、自定义参数名映射生效、HS 编码校验', () => {
    const cfg = {
      provider: 'custom',
      apiEndpoint: 'https://data.example.test',
      searchPath: '/bols/search',
      httpMethod: 'GET',
      authMode: 'query_key',
      apiKeyName: 'subscription-key',
      apiKey: 'k9',
      buyerParam: 'buyer',
      sellerParam: 'seller',
      startParam: 'from',
      endParam: 'to',
      hsCodes: '9403',
    };
    expect(validateCustomsConfig(cfg)).toEqual([]);
    const [req] = buildCustomsRequests(cfg, 'Buyer Ltd', new Date('2026-12-26T00:00:00Z'));
    const u = new URL(req!.url);
    expect(u.pathname).toBe('/bols/search');
    expect(u.searchParams.get('subscription-key')).toBe('k9');
    expect(u.searchParams.get('buyer')).toBe('Buyer Ltd');
    expect(u.searchParams.get('from')).toBe('2025-12-26');
    expect(validateCustomsConfig({ ...cfg, hsCodes: 'abc' }).some((e) => e.includes('HS 编码'))).toBe(true);
    expect(normalizeCustomsConfig({ ...cfg, buyerParam: '' }).buyerParam).toBe('importer');
  });

  it('非 https 端点、腾道缺 catalog、非法 header 名、超时越界均被拦截；空公司名不发请求', () => {
    expect(validateCustomsConfig({ ...DEFAULT_CUSTOMS_CONFIG, apiEndpoint: 'http://x.test' }).length).toBeGreaterThan(0);
    expect(validateCustomsConfig({ ...DEFAULT_CUSTOMS_CONFIG, provider: 'tendata', apiEndpoint: '', searchPath: '', catalog: 'us' }).length).toBe(2);
    expect(validateCustomsConfig({ ...DEFAULT_CUSTOMS_CONFIG, provider: 'tendata', catalog: '' }).some((e) => e.includes('catalog'))).toBe(true);
    expect(validateCustomsConfig({ ...DEFAULT_CUSTOMS_CONFIG, apiKeyName: 'bad header' }).some((e) => e.includes('非法字符'))).toBe(true);
    expect(validateCustomsConfig({ ...DEFAULT_CUSTOMS_CONFIG, timeoutSec: 1 }).some((e) => e.includes('连接超时'))).toBe(true);
    expect(buildCustomsRequests(DEFAULT_CUSTOMS_CONFIG, '   ')).toEqual([]);
  });

  it('结果侧 HS 前缀与货代过滤、证据折算不伪造 verified', () => {
    const rows = [
      { date: '2026-11-01', counterparty: 'Supplier A', hsCode: '9403.40' },
      { date: '2026-10-01', counterparty: 'ABC Freight Forwarder', hsCode: '940340' },
      { date: '2026-09-01', counterparty: 'Supplier B', hsCode: '8501' },
    ];
    const filtered = filterCustomsShipments(rows, { ...DEFAULT_CUSTOMS_CONFIG, hsCodes: '9403', excludeForwarders: true });
    expect(filtered).toHaveLength(1);
    expect(filtered[0]!.counterparty).toBe('Supplier A');
    expect(isForwarderName('某某国际物流有限公司')).toBe(true);

    const ev = customsShipmentsToEvidence(filtered, '海关数据', { ...DEFAULT_CUSTOMS_CONFIG, minShipments: 1 });
    expect(ev.layer).toBe('trade');
    expect(ev.verified).toBe(true);
    expect(ev.notFound).toBe(false);
    const empty = customsShipmentsToEvidence([], '海关数据', DEFAULT_CUSTOMS_CONFIG);
    expect(empty.verified).toBe(false);
    expect(empty.notFound).toBe(true);
  });
});

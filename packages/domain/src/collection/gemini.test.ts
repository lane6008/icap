// Gemini 联网搜索数据源单测：配置归一/校验硬项/检索提示词/证据链折算。
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GEMINI_ENDPOINT,
  DEFAULT_GEMINI_SEARCH,
  GEMINI_LANGUAGES,
  GEMINI_MODELS,
  GEMINI_QUERY_ANGLES,
  buildGeminiPrompt,
  geminiFindingsToEvidence,
  normalizeGeminiConfig,
  validateGeminiConfig,
} from './gemini.js';
import { EVIDENCE_LAYERS } from '../diligence/report.js';
import { DEFAULT_SECRET_CONFIG_KEYS } from '../config/mask.js';
import { isChannel } from './index.js';

describe('Gemini 配置归一', () => {
  it('空入参全量回落默认值', () => {
    const cfg = normalizeGeminiConfig(null);
    expect(cfg).toEqual(DEFAULT_GEMINI_SEARCH);
    expect(cfg.apiEndpoint).toBe(DEFAULT_GEMINI_ENDPOINT);
    expect(cfg.apiKey).toBeNull();
  });
  it('非法模型语种/数值回落默认，字符串数值可用', () => {
    const cfg = normalizeGeminiConfig({ model: 'gpt-4', language: 'klingon', timeoutSec: '45', maxOutputTokens: 'abc' });
    expect(cfg.model).toBe('gpt-4'); // 归一不猜模型，保留原值由 validate 判非法
    expect(cfg.language).toBe(DEFAULT_GEMINI_SEARCH.language);
    expect(cfg.timeoutSec).toBe(45);
    expect(cfg.maxOutputTokens).toBe(DEFAULT_GEMINI_SEARCH.maxOutputTokens);
  });
  it('apiKey 属敏感键（不回显），渠道属合法枚举', () => {
    expect(DEFAULT_SECRET_CONFIG_KEYS).toContain('apiKey');
    expect(isChannel('gemini_search')).toBe(true);
  });
  it('pullIntervalMin 留空/0 一律归 null（不参与定时采集）', () => {
    expect(normalizeGeminiConfig({ pullIntervalMin: '' }).pullIntervalMin).toBeNull();
    expect(normalizeGeminiConfig({ pullIntervalMin: 0 }).pullIntervalMin).toBeNull();
    expect(normalizeGeminiConfig({ pullIntervalMin: 30 }).pullIntervalMin).toBe(30);
  });
});

describe('Gemini 配置校验硬项', () => {
  it('默认配置合法', () => {
    expect(validateGeminiConfig(DEFAULT_GEMINI_SEARCH)).toEqual([]);
  });
  it('http 端点 / 越界超时 / 未知模型 / 关闭联网接地 均被拒', () => {
    const errs = validateGeminiConfig({ apiEndpoint: 'http://x', timeoutSec: 999, model: 'gpt-4', searchGrounding: false });
    expect(errs).toHaveLength(4);
  });
  it('间隔填 0 被拒（留空才合法）', () => {
    expect(validateGeminiConfig({ pullIntervalMin: 0 })).toContain('自动采集间隔须大于 0 分钟（不参与定时采集请留空）');
    expect(validateGeminiConfig({ pullIntervalMin: null })).toEqual([]);
  });
});

describe('检索意图与提示词', () => {
  it('八个角度一一覆盖 8 层证据链', () => {
    const layers = GEMINI_QUERY_ANGLES.flatMap((a) => a.layers);
    expect([...layers].sort()).toEqual([...EVIDENCE_LAYERS].sort());
    expect(GEMINI_MODELS.length).toBeGreaterThan(0);
    expect(GEMINI_LANGUAGES).toContain('en');
  });
  it('提示词含主体信息、逐角度与「未查到不等于无风险」纪律', () => {
    const p = buildGeminiPrompt({ companyName: 'ACME Ltd', domain: 'acme.example', country: 'DE' });
    expect(p).toContain('ACME Ltd');
    expect(p).toContain('acme.example');
    expect(p).toContain('entity');
    expect(p).toContain('do NOT treat absence of evidence as absence of risk');
    expect(p).toContain('sourceUrls');
  });
  it('主体信息缺失时不虚构（Subject: unknown）', () => {
    expect(buildGeminiPrompt({})).toContain('Subject: unknown');
  });
});

describe('检索结论折算证据链', () => {
  const finding = {
    angle: 'entity',
    layer: 'entity' as const,
    conclusion: '注册于 2015 年，注册资本可查',
    sourceUrls: ['https://registry.example/a'],
    confidence: 'high' as const,
    notFound: false,
    observedAt: '2026-12-12T13:00:00.000Z',
  };
  it('高置信 + 有来源 → 记为已验证，来源带 URL', () => {
    const e = geminiFindingsToEvidence([finding])[0]!;
    expect(e.verified).toBe(true);
    expect(e.source).toContain('https://registry.example/a');
    expect(e.layer).toBe('entity');
  });
  it('无来源 URL 不得记为已验证（不静默放行）', () => {
    const e = geminiFindingsToEvidence([{ ...finding, sourceUrls: [], confidence: 'low' }])[0]!;
    expect(e.verified).toBe(false);
    expect(e.source).toBe('gemini_web_search');
  });
  it('notFound 明示未查到', () => {
    const e = geminiFindingsToEvidence([{ ...finding, notFound: true, conclusion: '未查到' }])[0]!;
    expect(e.notFound).toBe(true);
    expect(e.verified).toBe(false);
  });
  it('空/缺省入参返回空数组', () => {
    expect(geminiFindingsToEvidence(null)).toEqual([]);
  });
});

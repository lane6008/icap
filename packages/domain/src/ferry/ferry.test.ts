// WP-10 摆渡 + DB 自检纯逻辑单测。
import { describe, expect, it } from 'vitest';
import {
  buildExportManifest,
  canTransition,
  ferryIdempotencyKey,
  isFerryDirection,
  isLeaseExpired,
  isLoopSafe,
  nextBackoffMs,
  shouldDeadLetter,
} from './task.js';
import { detectHierarchyIssues, failingChecks, overallStatus } from './dbcheck.js';
import {
  DEFAULT_FERRY_CHANNEL,
  FERRY_CHANNEL_SETTING_KEY,
  ferryChannelSummary,
  isLegalFerryPrefix,
  normalizeFerryChannel,
  toStringList,
  validateFerryChannel,
} from './channel.js';
import { evaluateCrossBorderGate } from '../compliance/crossborder.js';

describe('ferry 幂等/方向/状态机', () => {
  it('幂等键 task_id:attempt', () => {
    expect(ferryIdempotencyKey('t1', 2)).toBe('t1:2');
  });
  it('方向校验', () => {
    expect(isFerryDirection('outbound')).toBe(true);
    expect(isFerryDirection('lateral')).toBe(false);
  });
  it('状态迁移合法/非法/终态', () => {
    expect(canTransition('pending', 'running')).toBe(true);
    expect(canTransition('running', 'failed')).toBe(true);
    expect(canTransition('failed', 'running')).toBe(true); // 重试
    expect(canTransition('failed', 'dead')).toBe(true); // DLQ
    expect(canTransition('success', 'running')).toBe(false); // 终态不可逆
    expect(canTransition('dead', 'running')).toBe(false);
    expect(canTransition('pending', 'success')).toBe(false); // 不可跳
  });
  it('DLQ 判定：attempts 达上限转 dead', () => {
    expect(shouldDeadLetter(2, 3)).toBe(false);
    expect(shouldDeadLetter(3, 3)).toBe(true);
  });
});

describe('ferry 防环/租约/退避', () => {
  it('前缀防环：去程 tasks/、回程 results|meta|shots/', () => {
    expect(isLoopSafe('outbound', 'tasks/2026/a.json')).toBe(true);
    expect(isLoopSafe('outbound', 'results/a.json')).toBe(false); // 回程前缀出现在去程=疑似环
    expect(isLoopSafe('inbound', 'shots/x.png')).toBe(true);
    expect(isLoopSafe('inbound', 'tasks/a.json')).toBe(false);
    expect(isLoopSafe('inbound', '')).toBe(false);
  });
  it('租约过期', () => {
    expect(isLeaseExpired(null, 1000)).toBe(true);
    expect(isLeaseExpired(900, 1000)).toBe(true);
    expect(isLeaseExpired(1100, 1000)).toBe(false);
  });
  it('指数退避封顶', () => {
    expect(nextBackoffMs(0)).toBe(30_000);
    expect(nextBackoffMs(1)).toBe(60_000);
    expect(nextBackoffMs(10)).toBe(900_000); // 封顶
  });
});

describe('出境清单最小化', () => {
  it('仅白名单检索键出境，PII 拒绝不静默放行', () => {
    const m = buildExportManifest([
      { field: 'domain', value: 'acme.com' },
      { field: 'publicCompanyName', value: 'ACME Ltd' },
      { field: 'email', value: 'pii@acme.com' },
      { field: 'phone', value: '123' },
    ]);
    expect(m.allowed.map((a) => a.field).sort()).toEqual(['domain', 'publicCompanyName']);
    expect(m.blocked.map((b) => b.field).sort()).toEqual(['email', 'phone']);
  });
});

describe('DB 自检汇总/环检测', () => {
  it('存在 fail → degraded；仅 warn → healthy', () => {
    expect(overallStatus([{ id: 'a', status: 'warn', detail: '' }])).toBe('healthy');
    expect(overallStatus([{ id: 'a', status: 'ok', detail: '' }, { id: 'b', status: 'fail', detail: '' }])).toBe('degraded');
    const f = failingChecks([{ id: 'a', status: 'ok', detail: '' }, { id: 'b', status: 'warn', detail: '' }]);
    expect(f.map((x) => x.id)).toEqual(['b']);
  });
  it('自引用/双节点环/悬垂父/健康', () => {
    expect(detectHierarchyIssues([{ id: 1, managerId: 1 }])).toEqual([{ kind: 'self', nodeIds: [1] }]);
    const dangling = detectHierarchyIssues([{ id: 2, managerId: 99 }]);
    expect(dangling[0]?.kind).toBe('dangling');
    const cyc = detectHierarchyIssues([
      { id: 1, managerId: 2 },
      { id: 2, managerId: 1 },
    ]);
    expect(cyc.some((c) => c.kind === 'cycle')).toBe(true);
    expect(detectHierarchyIssues([{ id: 1, managerId: null }])).toEqual([]);
  });
});

const gateClosed = evaluateCrossBorderGate({ piaApproved: false, exportPathConfirmed: false, lawfulBasis: null });
const gateOpen = evaluateCrossBorderGate({ piaApproved: true, exportPathConfirmed: true, lawfulBasis: 'standard_contract' });

describe('摆渡通道配置（真实字段口径）', () => {
  it('基线自洽：可保存，但因凭据/规则未到位而判"未就绪"', () => {
    expect(FERRY_CHANNEL_SETTING_KEY).toBe('ferry.channel');
    const cfg = normalizeFerryChannel(DEFAULT_FERRY_CHANNEL);
    expect(validateFerryChannel(cfg)).toEqual([]);
    const s = ferryChannelSummary(cfg, gateClosed);
    expect(s.ready).toBe(false);
    expect(s.warnings.some((w) => w.includes('AccessKey Secret 未录入'))).toBe(true);
    expect(s.warnings.some((w) => w.includes('回调 HMAC 密钥未录入'))).toBe(true);
    expect(s.warnings.some((w) => w.includes('跨区域复制规则状态'))).toBe(true);
    expect(s.prefixes).toContain('tasks/');
    expect(s.prefixes).toContain('shots/');
  });
  it('凭据齐备 + 规则启用 + 门禁开 → 就绪', () => {
    const cfg = normalizeFerryChannel({
      ...DEFAULT_FERRY_CHANNEL,
      cnAccessKeyId: 'LTAI-cn',
      sgAccessKeyId: 'LTAI-sg',
      cnAccessKeySecret: 'sk-cn',
      sgAccessKeySecret: 'sk-sg',
      callbackSecret: 'hmac',
      callbackIpAllowlist: ['203.0.113.10', '198.51.100.0/24'],
      replicationStatus: 'enabled',
      dataOrigin: 'real',
    });
    expect(validateFerryChannel(cfg)).toEqual([]);
    const s = ferryChannelSummary(cfg, gateOpen);
    expect(s.warnings).toEqual([]);
    expect(s.ready).toBe(true);
    expect(s.effective_data_origin).toBe('real');
  });
  it('硬口径校验：同桶名/非法桶名/非法 endpoint/两地同 endpoint 均拦', () => {
    const errs = validateFerryChannel({ ...DEFAULT_FERRY_CHANNEL, sgBucket: DEFAULT_FERRY_CHANNEL.cnBucket });
    expect(errs.some((e) => e.includes('两地桶名不得相同'))).toBe(true);
    const bad = validateFerryChannel({ ...DEFAULT_FERRY_CHANNEL, cnBucket: 'Bad_Bucket', sgEndpoint: 'oss oss', cnEndpoint: 'x' });
    expect(bad.length).toBeGreaterThanOrEqual(3);
    const same = validateFerryChannel({ ...DEFAULT_FERRY_CHANNEL, sgEndpoint: DEFAULT_FERRY_CHANNEL.cnEndpoint });
    expect(same.some((e) => e.includes('两地 Endpoint 不得相同'))).toBe(true);
  });
  it('回调地址与 IP 白名单', () => {
    const e1 = validateFerryChannel({ ...DEFAULT_FERRY_CHANNEL, callbackUrl: 'http://api.icap.com/ferry/callback' });
    expect(e1.some((e) => e.includes('必须为 https'))).toBe(true);
    const e2 = validateFerryChannel({ ...DEFAULT_FERRY_CHANNEL, callbackUrl: 'https://api.icap.com/ferry/hooks' });
    expect(e2.some((e) => e.includes('/ferry/callback 结尾'))).toBe(true);
    const e3 = validateFerryChannel({ ...DEFAULT_FERRY_CHANNEL, callbackIpAllowlist: ['10.0.0.0/48', '999.1.1.1', '203.0.113.7'] });
    expect(e3).toHaveLength(2);
  });
  it('防环前缀与删除策略（与 task.ts 同源）', () => {
    expect(isLegalFerryPrefix('outbound', 'tasks/2026/')).toBe(true);
    expect(isLegalFerryPrefix('outbound', 'inquiry')).toBe(false);
    expect(isLegalFerryPrefix('inbound', 'meta/x.json')).toBe(true);
    const e1 = validateFerryChannel({ ...DEFAULT_FERRY_CHANNEL, outboundPrefixes: ['inquiry/'] });
    expect(e1.some((e) => e.includes('与防环口径不符'))).toBe(true);
    const e2 = validateFerryChannel({ ...DEFAULT_FERRY_CHANNEL, outboundPrefixes: ['tasks/'], inboundPrefixes: ['tasks/backup/'] });
    expect(e2.some((e) => e.includes('不得交叠'))).toBe(true);
    const e3 = validateFerryChannel({ ...DEFAULT_FERRY_CHANNEL, replicateDeletions: true, replicateDeleteMarkers: true });
    expect(e3).toHaveLength(2);
  });
  it('数值钳制与退避区间', () => {
    const cfg = normalizeFerryChannel({ ...DEFAULT_FERRY_CHANNEL, leaseTtlSec: 5, replayWindowSec: 99999, rateLimitPerMin: 0, maxAttempts: 99, retryBackoffBaseSec: '45' });
    expect(cfg.leaseTtlSec).toBe(30);
    expect(cfg.replayWindowSec).toBe(1800);
    expect(cfg.rateLimitPerMin).toBe(1);
    expect(cfg.maxAttempts).toBe(10);
    expect(cfg.retryBackoffBaseSec).toBe(45);
    const errs = validateFerryChannel({ ...DEFAULT_FERRY_CHANNEL, retryBackoffBaseSec: 900, retryBackoffCapSec: 30 });
    expect(errs.some((e) => e.includes('退避封顶不得小于退避基数'))).toBe(true);
  });
  it('字符串数组宽松解析（多行 IP / 逗号分隔前缀）', () => {
    expect(toStringList('1.1.1.1, 2.2.2.2\n3.3.3.3;;')).toEqual(['1.1.1.1', '2.2.2.2', '3.3.3.3']);
    expect(toStringList(undefined)).toEqual([]);
    const cfg = normalizeFerryChannel({ ...DEFAULT_FERRY_CHANNEL, inboundPrefixes: 'results/, meta/, shots/', callbackMtls: 'true' });
    expect(cfg.inboundPrefixes).toHaveLength(3);
    expect(cfg.callbackMtls).toBe(true);
    expect(validateFerryChannel(cfg)).toEqual([]);
  });
  it('门禁未开时 real 配置降级为仅样本联调（不静默放行）', () => {
    const cfg = normalizeFerryChannel({ ...DEFAULT_FERRY_CHANNEL, dataOrigin: 'real' });
    const s = ferryChannelSummary(cfg, gateClosed);
    expect(s.effective_data_origin).toBe('sample');
    expect(s.gate_mode).toBe('sample_only');
    expect(s.warnings.some((w) => w.includes('跨境门禁未开'))).toBe(true);
  });
});

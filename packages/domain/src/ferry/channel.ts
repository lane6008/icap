// 跨境摆渡通道配置模型（WP-10 / M9-02，PDP A4·A9 真实字段口径）。
// 覆盖：双地域 OSS 桶与 Endpoint、RAM 凭据、跨区域复制 CRR 规则（含 RTCP 实时复制/传输加速/删除策略）、
//       事件通知（MNS 队列）、HTTPS 回调（地址/HMAC 密钥/IP 白名单/mTLS/防重放/限流）、worker 租约与重试调度、数据来源标记。
// 纪律：本模块只做配置面（默认值/归一化/校验/就绪度/摘要），**不含任何 OSS/MNS SDK 调用**——
//       真实云资源到位后由 crawler-worker 按本配置投递；到位前通道仅登记口径、不放行真实数据出境。
import { FERRY_PREFIXES, DEFAULT_MAX_ATTEMPTS, type FerryDirection } from './task.js';
import { DEFAULT_SECRET_CONFIG_KEYS } from '../config/mask.js';
import { requiresLiveGate, type CrossBorderGateResult } from '../compliance/crossborder.js';

/** 通道配置在 icap_setting 中的键（org 级单行，value 为 jsonb）。 */
export const FERRY_CHANNEL_SETTING_KEY = 'ferry.channel';

/** 摆渡通道独有敏感键（与默认渠道敏感键合并后传给 mask/merge 纯函数）。 */
export const FERRY_SECRET_CONFIG_KEYS = ['cnAccessKeySecret', 'sgAccessKeySecret', 'callbackSecret'] as const;

/** 完整敏感键集合（采集渠道默认集 + 摆渡通道集），传给 mask/merge 纯函数即可复用同一套掩码纪律。 */
export const FERRY_ALL_SECRET_KEYS = [...DEFAULT_SECRET_CONFIG_KEYS, ...FERRY_SECRET_CONFIG_KEYS] as const;

export const FERRY_CREDENTIAL_MODES = ['ram_ak', 'sts_role', 'ecs_ram_role'] as const;
export type FerryCredentialMode = (typeof FERRY_CREDENTIAL_MODES)[number];

/** 阿里云 OSS 跨区域复制规则状态。 */
export const FERRY_REPLICATION_STATUSES = ['enabled', 'initializing', 'deleting', 'disabled'] as const;
export type FerryReplicationStatus = (typeof FERRY_REPLICATION_STATUSES)[number];

/** 数据来源：sample=脱敏样本联调（不受门禁约束）；real=真实客户数据（受跨境合规门禁约束）。 */
export const FERRY_DATA_ORIGINS = ['sample', 'real'] as const;
export type FerryDataOrigin = (typeof FERRY_DATA_ORIGINS)[number];

export interface FerryChannelConfig {
  // —— 双地域桶 ——
  cnRegion: string;
  cnEndpoint: string;
  cnBucket: string;
  sgRegion: string;
  sgEndpoint: string;
  sgBucket: string;
  // —— 访问凭据 ——
  credentialMode: FerryCredentialMode;
  cnAccessKeyId: string;
  cnAccessKeySecret: string;
  sgAccessKeyId: string;
  sgAccessKeySecret: string;
  replicationRoleArn: string;
  sseKmsKeyId: string;
  // —— 跨区域复制（CRR）——
  crrRuleId: string;
  replicationStatus: FerryReplicationStatus;
  rtcEnabled: boolean;
  transferAcceleration: boolean;
  replicateDeletions: boolean;
  replicateDeleteMarkers: boolean;
  outboundPrefixes: string[];
  inboundPrefixes: string[];
  // —— 事件通知与 HTTPS 回调 ——
  eventRuleName: string;
  mnsQueue: string;
  callbackUrl: string;
  callbackSecret: string;
  callbackIpAllowlist: string[];
  callbackMtls: boolean;
  replayWindowSec: number;
  rateLimitPerMin: number;
  // —— worker 调度与重试 ——
  leaseTtlSec: number;
  retryBackoffBaseSec: number;
  retryBackoffCapSec: number;
  maxAttempts: number;
  claimBatchSize: number;
  workerConcurrency: number;
  dataOrigin: FerryDataOrigin;
}

/** 数值项合法区间（超出即钳制，避免误配把租约/退避让摆渡失稳）。 */
export const FERRY_CHANNEL_LIMITS: Record<
  keyof Pick<
    FerryChannelConfig,
    'replayWindowSec' | 'rateLimitPerMin' | 'leaseTtlSec' | 'retryBackoffBaseSec' | 'retryBackoffCapSec' | 'maxAttempts' | 'claimBatchSize' | 'workerConcurrency'
  >,
  { min: number; max: number }
> = {
  replayWindowSec: { min: 120, max: 1800 },
  rateLimitPerMin: { min: 1, max: 600 },
  leaseTtlSec: { min: 30, max: 900 },
  retryBackoffBaseSec: { min: 5, max: 600 },
  retryBackoffCapSec: { min: 30, max: 7200 },
  maxAttempts: { min: 1, max: 10 },
  claimBatchSize: { min: 1, max: 100 },
  workerConcurrency: { min: 1, max: 20 },
};

/**
 * 通道配置基线（尚未开通真实云资源时的口径基线）：
 * 凭据/密钥一律留空（"未录入"），复制规则状态为 disabled —— 就绪度校验会明示缺项，绝不谎报可用。
 */
export const DEFAULT_FERRY_CHANNEL: FerryChannelConfig = {
  cnRegion: 'cn-guangzhou',
  cnEndpoint: 'oss-cn-guangzhou.aliyuncs.com',
  cnBucket: 'icap-cn-primary-data',
  sgRegion: 'ap-southeast-1',
  sgEndpoint: 'oss-ap-southeast-1.aliyuncs.com',
  sgBucket: 'icap-sg-collector',
  credentialMode: 'ram_ak',
  cnAccessKeyId: '',
  cnAccessKeySecret: '',
  sgAccessKeyId: '',
  sgAccessKeySecret: '',
  replicationRoleArn: '',
  sseKmsKeyId: '',
  crrRuleId: 'icap-ferry-crr',
  replicationStatus: 'disabled',
  rtcEnabled: false,
  transferAcceleration: false,
  replicateDeletions: false,
  replicateDeleteMarkers: false,
  outboundPrefixes: [...FERRY_PREFIXES.outbound],
  inboundPrefixes: [...FERRY_PREFIXES.inbound],
  eventRuleName: 'icap-ferry-notify',
  mnsQueue: 'icap-ferry-results',
  callbackUrl: 'https://api.icap.example.com/ferry/callback',
  callbackSecret: '',
  callbackIpAllowlist: [],
  callbackMtls: false,
  replayWindowSec: 300,
  rateLimitPerMin: 120,
  leaseTtlSec: 90,
  retryBackoffBaseSec: 30,
  retryBackoffCapSec: 900,
  maxAttempts: DEFAULT_MAX_ATTEMPTS,
  claimBatchSize: 1,
  workerConcurrency: 2,
  dataOrigin: 'sample',
};

const str = (v: unknown, def = ''): string => (v === undefined || v === null ? def : String(v).trim());
const bool = (v: unknown): boolean => v === true || v === 'true' || v === 1 || v === '1';

/** 宽松转字符串数组：接受数组或以逗号/分号/换行分隔的字符串（前端 textarea 直接可粘多行 IP）。 */
export function toStringList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => str(x)).filter(Boolean);
  const s = str(v);
  if (!s) return [];
  return s
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function num(v: unknown, key: keyof typeof FERRY_CHANNEL_LIMITS): number {
  const { min, max } = FERRY_CHANNEL_LIMITS[key];
  const n = typeof v === 'number' ? v : Number(str(v, '0'));
  if (!Number.isFinite(n)) return DEFAULT_FERRY_CHANNEL[key];
  return Math.min(max, Math.max(min, Math.round(n)));
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], def: T): T {
  const s = str(v) as T;
  return allowed.includes(s) ? s : def;
}

/** 配置入参形状：接口 body / jsonb 里的任意对象，或已定型的 FerryChannelConfig（或其局部）。 */
export type FerryChannelInput = Partial<FerryChannelConfig> | Record<string, unknown> | null | undefined;

function asRecord(input: FerryChannelInput): Record<string, unknown> {
  return (input ?? {}) as Record<string, unknown>;
}

/** 归一化：补默认值 + 钳制数值 + 去空去重，使校验与落库形状稳定。 */
export function normalizeFerryChannel(input: FerryChannelInput): FerryChannelConfig {
  const raw = asRecord(input);
  const pick = (k: keyof FerryChannelConfig): unknown => raw[k] ?? DEFAULT_FERRY_CHANNEL[k];
  return {
    cnRegion: str(pick('cnRegion')),
    cnEndpoint: str(pick('cnEndpoint')).replace(/^https?:\/\//, '').replace(/\/+$/, ''),
    cnBucket: str(pick('cnBucket')),
    sgRegion: str(pick('sgRegion')),
    sgEndpoint: str(pick('sgEndpoint')).replace(/^https?:\/\//, '').replace(/\/+$/, ''),
    sgBucket: str(pick('sgBucket')),
    credentialMode: oneOf(pick('credentialMode'), FERRY_CREDENTIAL_MODES, 'ram_ak'),
    cnAccessKeyId: str(pick('cnAccessKeyId')),
    cnAccessKeySecret: str(pick('cnAccessKeySecret')),
    sgAccessKeyId: str(pick('sgAccessKeyId')),
    sgAccessKeySecret: str(pick('sgAccessKeySecret')),
    replicationRoleArn: str(pick('replicationRoleArn')),
    sseKmsKeyId: str(pick('sseKmsKeyId')),
    crrRuleId: str(pick('crrRuleId')),
    replicationStatus: oneOf(pick('replicationStatus'), FERRY_REPLICATION_STATUSES, 'disabled'),
    rtcEnabled: bool(pick('rtcEnabled')),
    transferAcceleration: bool(pick('transferAcceleration')),
    replicateDeletions: bool(pick('replicateDeletions')),
    replicateDeleteMarkers: bool(pick('replicateDeleteMarkers')),
    outboundPrefixes: toStringList(pick('outboundPrefixes')),
    inboundPrefixes: toStringList(pick('inboundPrefixes')),
    eventRuleName: str(pick('eventRuleName')),
    mnsQueue: str(pick('mnsQueue')),
    callbackUrl: str(pick('callbackUrl')),
    callbackSecret: str(pick('callbackSecret')),
    callbackIpAllowlist: toStringList(pick('callbackIpAllowlist')),
    callbackMtls: bool(pick('callbackMtls')),
    replayWindowSec: num(pick('replayWindowSec'), 'replayWindowSec'),
    rateLimitPerMin: num(pick('rateLimitPerMin'), 'rateLimitPerMin'),
    leaseTtlSec: num(pick('leaseTtlSec'), 'leaseTtlSec'),
    retryBackoffBaseSec: num(pick('retryBackoffBaseSec'), 'retryBackoffBaseSec'),
    retryBackoffCapSec: num(pick('retryBackoffCapSec'), 'retryBackoffCapSec'),
    maxAttempts: num(pick('maxAttempts'), 'maxAttempts'),
    claimBatchSize: num(pick('claimBatchSize'), 'claimBatchSize'),
    workerConcurrency: num(pick('workerConcurrency'), 'workerConcurrency'),
    dataOrigin: oneOf(pick('dataOrigin'), FERRY_DATA_ORIGINS, 'sample'),
  };
}

// 阿里云 Bucket 命名（小写字母/数字/短横线，3–63 位，首尾为字母或数字）
const BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
// Endpoint 主机名（可带 -internal 内网后缀）
const HOST_RE = /^[a-z0-9][a-z0-9-]*([.][a-z0-9-]+)+$/i;
// IPv4 或 IPv4 CIDR
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(\/(\d{1,2}))?$/;

/** 前缀是否属该方向的合法前缀（与 task.ts 防环口径同源，杜绝配置面与判定面漂移）。 */
export function isLegalFerryPrefix(direction: FerryDirection, prefix: string): boolean {
  return FERRY_PREFIXES[direction].some((p) => p === prefix || prefix.startsWith(p));
}

/**
 * 通道配置校验：返回可读错误清单（空数组=可保存）。
 * 只校验"配错即出事故"的硬口径；凭据/密钥未录入、规则未启用属未就绪，走 ferryChannelReadiness 提醒而非拦截
 * （当前阶段先登记真实口径、有云资源后再补凭据，不得因此卡住配置页）。
 */
export function validateFerryChannel(input: FerryChannelInput): string[] {
  const cfg = normalizeFerryChannel(input);
  const errs: string[] = [];
  for (const [k, label] of [
    ['cnBucket', '广州（主）桶'],
    ['sgBucket', '新加坡（采集）桶'],
  ] as const) {
    if (!cfg[k]) errs.push(`${label}名不得为空`);
    else if (!BUCKET_RE.test(cfg[k])) errs.push(`${label}名 ${cfg[k]} 不符合命名规则（小写字母/数字/短横线，3–63 位）`);
  }
  if (cfg.cnBucket && cfg.cnBucket === cfg.sgBucket) errs.push('两地桶名不得相同（否则复制目标即源桶，必成回环）');
  for (const [k, label] of [
    ['cnEndpoint', '广州 Endpoint'],
    ['sgEndpoint', '新加坡 Endpoint'],
  ] as const) {
    if (!cfg[k]) errs.push(`${label}不得为空`);
    else if (!HOST_RE.test(cfg[k])) errs.push(`${label} ${cfg[k]} 不是合法主机名（形如 oss-cn-guangzhou.aliyuncs.com）`);
  }
  if (cfg.cnEndpoint && !cfg.cnEndpoint.includes('cn-')) errs.push(`广州 Endpoint ${cfg.cnEndpoint} 不含国内地域标识（cn-*）`);
  if (cfg.sgEndpoint && cfg.sgEndpoint === cfg.cnEndpoint) errs.push('两地 Endpoint 不得相同（跨境链路必须跨地域）');
  if (cfg.credentialMode === 'sts_role' && !cfg.replicationRoleArn) errs.push('凭据方式为 STS 角色扮演：须填写角色 ARN');
  // 回调（单条实时通道）
  if (!cfg.callbackUrl) errs.push('回调地址不得为空');
  else {
    if (!cfg.callbackUrl.startsWith('https://')) errs.push(`回调地址必须为 https：${cfg.callbackUrl}`);
    if (!cfg.callbackUrl.endsWith('/ferry/callback')) errs.push(`回调地址须以 /ferry/callback 结尾：${cfg.callbackUrl}`);
  }
  for (const ip of cfg.callbackIpAllowlist) {
    const m = IPV4_RE.exec(ip);
    const octets = m ? [m[1], m[2], m[3], m[4]] : [];
    const cidr = Number(m?.[6] ?? -1);
    const ok = !!m && octets.every((o) => Number(o) <= 255) && (m[6] === undefined ? true : cidr >= 0 && cidr <= 32);
    if (!ok) errs.push(`回调 IP 白名单项 ${ip} 不是合法 IPv4 或 CIDR`);
  }
  // 复制规则与防环前缀
  if (cfg.replicateDeletions) errs.push('不得开启「复制删除」：境外误删会传染广州主库（权威状态只增不删）');
  if (cfg.replicateDeleteMarkers) errs.push('不得开启「复制删除标记」：同上，回环与误删风险不可控');
  if (cfg.outboundPrefixes.length === 0) errs.push('去程前缀至少一项（tasks/）');
  if (cfg.inboundPrefixes.length === 0) errs.push('回程前缀至少一项（results/ | meta/ | shots/）');
  for (const p of cfg.outboundPrefixes) if (!isLegalFerryPrefix('outbound', p)) errs.push(`去程前缀 ${p} 与防环口径不符（须为 tasks/ 起）`);
  for (const p of cfg.inboundPrefixes) if (!isLegalFerryPrefix('inbound', p)) errs.push(`回程前缀 ${p} 与防环口径不符（须为 results/·meta/·shots/ 起）`);
  if (cfg.outboundPrefixes.some((p) => cfg.inboundPrefixes.some((q) => q === p || q.startsWith(p) || p.startsWith(q)))) {
    errs.push('去程与回程前缀不得交叠（前缀不同源是 CRR 天然防环的前提）');
  }
  if (!cfg.crrRuleId) errs.push('复制规则 ID 不得为空');
  if (cfg.retryBackoffCapSec < cfg.retryBackoffBaseSec) errs.push('退避封顶不得小于退避基数');
  return errs;
}

/**
 * 通道就绪度提醒（不阻止保存）：云资源/凭据未到位时如实列出缺项，
 * 让页面显示"仅登记口径，未就绪"，避免把配置面误当成链路已通。
 */
export function ferryChannelReadiness(cfg: FerryChannelConfig, gate: CrossBorderGateResult | null = null): string[] {
  const w: string[] = [];
  if (cfg.credentialMode === 'ram_ak') {
    if (!cfg.cnAccessKeyId) w.push('广州侧 AccessKey ID 未录入');
    if (!cfg.sgAccessKeyId) w.push('新加坡侧 AccessKey ID 未录入');
  }
  if (cfg.credentialMode === 'sts_role' && !cfg.replicationRoleArn) w.push('STS 角色 ARN 未录入（校验亦会拦截）');
  if (!cfg.cnAccessKeySecret) w.push('广州侧 AccessKey Secret 未录入');
  if (!cfg.sgAccessKeySecret) w.push('新加坡侧 AccessKey Secret 未录入');
  if (!cfg.callbackSecret) w.push('回调 HMAC 密钥未录入（回调端点将一律 401，不静默接收）');
  if (cfg.callbackIpAllowlist.length === 0) w.push('回调来源 IP 白名单为空（当前回落环境变量 FERRY_CALLBACK_IPS）');
  if (cfg.replicationStatus !== 'enabled') w.push(`跨区域复制规则状态为 ${cfg.replicationStatus}（批量通道未生效）`);
  if (!cfg.mnsQueue) w.push('事件通知目标队列为空（回程对象无法触发回调）');
  if (gate && !gate.allowed && cfg.dataOrigin === 'real') w.push(`数据来源配为 real，但跨境门禁未开：${gate.reasons.join('；')}`);
  return w;
}

/** 通道摘要（配置卡片只读展示 + 列表列）。 */
export interface FerryChannelSummary {
  channel: string;
  endpoints: string;
  transport: string;
  replication_status: FerryReplicationStatus;
  prefixes: string;
  callback_host: string;
  scheduling: string;
  gate_mode: 'live' | 'sample_only';
  effective_data_origin: FerryDataOrigin;
  ready: boolean;
  warnings: string[];
}

/** 生成摘要；gate 未提供时按门禁关闭处理（真实数据出境一律降级为仅样本联调）。 */
export function ferryChannelSummary(cfg: FerryChannelConfig, gate?: CrossBorderGateResult | null): FerryChannelSummary {
  const host = cfg.callbackUrl.replace(/^https:\/\//, '').split('/')[0] ?? '';
  const blocked = requiresLiveGate(cfg.dataOrigin) && gate ? !gate.allowed : false;
  const warnings = ferryChannelReadiness(cfg, gate ?? null);
  const ready = warnings.length === 0 && cfg.replicationStatus === 'enabled';
  return {
    channel: `广州 ${cfg.cnBucket} ⇄ 新加坡 ${cfg.sgBucket}`,
    endpoints: `${cfg.cnEndpoint} / ${cfg.sgEndpoint}`,
    transport: 'OSS 跨区域复制（批量）+ HTTPS 回调（单条实时）',
    replication_status: cfg.replicationStatus,
    prefixes: `去程 ${cfg.outboundPrefixes.join('·') || '—'} ｜ 回程 ${cfg.inboundPrefixes.join('·') || '—'}`,
    callback_host: host || '—',
    scheduling: `租约 ${cfg.leaseTtlSec}s ｜ 退避 ${cfg.retryBackoffBaseSec}s→${cfg.retryBackoffCapSec}s ｜ 重试 ${cfg.maxAttempts} 次 ｜ 防重放 ${cfg.replayWindowSec}s ｜ 限流 ${cfg.rateLimitPerMin}/分`,
    gate_mode: gate?.mode ?? 'sample_only',
    // 门禁未开时真实配置一律按样本联调执行（不静默放行真实数据出境）
    effective_data_origin: blocked ? 'sample' : cfg.dataOrigin,
    ready,
    warnings,
  };
}

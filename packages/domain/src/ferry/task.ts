// 跨境摆渡纯逻辑（WP-10 / M9-02）。仅无副作用的状态机/幂等/防环/租约/出境清单校验，
// 落库/OSS CRR/HTTPS 回调由 ferry 服务在此之上执行。
// 关键纪律（PDP A4/A6）：
//  - task_id + attempt 幂等；去程 tasks/、回程 results·meta·shots/ 前缀不同 → CRR 不复制"复制而来的对象" 天然防环；
//  - 权威状态机 pending→running→success/failed，failed 重试至 maxAttempts 耗尽入 dead（DLQ）；
//  - 租约 + 心跳 TTL（基础设施时限按自然秒，不套工作日历）；
//  - 出境最小化：仅非个人身份检索键（域名/公开公司名/公开主页 URL），PII 一律拒绝出境（留广州）；
//  - 业务场景（询盘采集 / 背调采集）只影响 task_id 与去程子前缀，不改变上述防环与最小化纪律。

import {
  type FerryScenario,
  type TriggerMode,
  isFerryScenario,
  isTriggerMode,
  scenarioAllowsTrigger,
} from '../collection/scenario.js';

export const FERRY_DIRECTIONS = ['outbound', 'inbound'] as const;
export type FerryDirection = (typeof FERRY_DIRECTIONS)[number];

export const FERRY_STATUS = ['pending', 'running', 'success', 'failed', 'dead'] as const;
export type FerryStatus = (typeof FERRY_STATUS)[number];

// 前缀（防环）：去程任务前缀 / 回程结果前缀（互不相同）。
export const FERRY_PREFIXES: Record<FerryDirection, string[]> = {
  outbound: ['tasks/'],
  inbound: ['results/', 'meta/', 'shots/'],
};

// 基础设施时限：租约 TTL / 单次重试退避基数（自然毫秒）。避开裸 60000/3600000/86400000 常量集。
export const LEASE_TTL_MS = 90_000;
export const RETRY_BACKOFF_BASE_MS = 30_000;
export const DEFAULT_MAX_ATTEMPTS = 3;

/** 幂等键：task_id + attempt（同键重复领取/回传不产生第二条事实）。 */
export function ferryIdempotencyKey(taskId: string, attempt: number): string {
  return `${taskId}:${attempt}`;
}

/** 方向合法性。 */
export function isFerryDirection(v: string): v is FerryDirection {
  return (FERRY_DIRECTIONS as readonly string[]).includes(v);
}

// ---- 业务场景化（询盘采集 / 背调采集）----

/**
 * 去程任务的对象子前缀（按场景分流，便于新加坡侧按前缀触发不同采集策略）。
 * 两者均以去程主前缀 tasks/ 开头，不破坏 FERRY_PREFIXES 的防环约定。
 */
export const FERRY_SCENARIO_PREFIX: Record<FerryScenario, string> = {
  inquiry_collect: 'tasks/collect/',
  background_check: 'tasks/diligence/',
};

/**
 * 配置自测（探测）任务的去程子前缀：M9「测试摆渡」专用，只验证「入队→OSS→领取→回调」链路配置是否通，
 * **不携带任何待采目标、不产生真实客户数据出境**。仍以 tasks/ 开头，不破坏 FERRY_PREFIXES 防环约定。
 */
export const FERRY_PROBE_PREFIX = 'tasks/probe/';

/** 场景前缀是否合法（方向必须为去程 outbound，且以该场景子前缀开头）。 */
export function isLegalScenarioPrefix(scenario: FerryScenario, direction: FerryDirection, prefix: string): boolean {
  if (direction !== 'outbound') return isLoopSafe(direction, prefix);
  return isLoopSafe(direction, prefix) && (prefix ?? '').trim().startsWith(FERRY_SCENARIO_PREFIX[scenario]);
}

/**
 * 生成幂等的摆渡任务号：<scenario>.<scope>.<stamp>。
 * scope 为数据源编号或背调报告号；stamp 由调用方传入（分钟粒度即可）→ 同一源同一分钟仅一条任务，重复入队自然合并。
 */
export function buildFerryTaskId(scenario: FerryScenario, scope: string | number, stamp: string): string {
  return `${scenario}.${String(scope)}.${stamp}`;
}

/**
 * 生成自测摆渡任务号：`probe.<scope>.<stamp>`（与业务场景任务号一眼可辨）。
 * 任务行的 scenario 仍按询盘采集入库（受 ferry_task.scenario 枚举约束），靠 `probe.` 前缀与 `tasks/probe/` 区分。
 */
export function buildFerryProbeTaskId(scope: string | number, stamp: string): string {
  return `probe.${String(scope)}.${stamp}`;
}

/** 入队前置校验：场景/触发方式组合是否被允许（背调场景禁止 auto）。 */
export function validateScenarioTrigger(scenario: string, mode: string): string[] {
  const errs: string[] = [];
  if (!isFerryScenario(scenario)) errs.push(`未知业务场景：${scenario}`);
  if (!isTriggerMode(mode)) errs.push(`未知触发方式：${mode}`);
  if (isFerryScenario(scenario) && isTriggerMode(mode) && !scenarioAllowsTrigger(scenario, mode as TriggerMode)) {
    errs.push('背调采集场景只允许单次手动触发（manual）');
  }
  return errs;
}

/** 状态合法性。 */
export function isFerryStatus(v: string): v is FerryStatus {
  return (FERRY_STATUS as readonly string[]).includes(v);
}

/**
 * 防环校验：回程对象若落在去程前缀（或反之），判定为疑似复制回环 → 拒绝。
 * 约定：prefix 必须以本方向的允许前缀之一开头；否则视为跨向复制（环）或非法路径。
 */
export function isLoopSafe(direction: FerryDirection, key: string): boolean {
  const k = (key ?? '').trim();
  if (!k) return false;
  return FERRY_PREFIXES[direction].some((p) => k.startsWith(p));
}

/** 状态机迁移合法性（含失败重试与 DLQ）。 */
export function canTransition(from: FerryStatus, to: FerryStatus): boolean {
  switch (from) {
    case 'pending':
      return to === 'running' || to === 'dead';
    case 'running':
      return to === 'success' || to === 'failed';
    case 'failed':
      return to === 'running' || to === 'dead';
    case 'success':
    case 'dead':
      return false; // 终态
    default:
      return false;
  }
}

/** 失败是否应转入 DLQ（dead）：attempts 已达上限。 */
export function shouldDeadLetter(attempts: number, maxAttempts = DEFAULT_MAX_ATTEMPTS): boolean {
  return attempts >= maxAttempts;
}

/** 租约是否过期（无心跳 → 可被重新领取）。lease 时间以 epoch ms 传入，避免 Date 依赖纯逻辑。 */
export function isLeaseExpired(leaseUntilMs: number | null | undefined, nowMs: number): boolean {
  if (leaseUntilMs == null) return true;
  return leaseUntilMs <= nowMs;
}

/** 计算下次退避（指数，封顶 15 分钟）；供 relay 调度。 */
export function nextBackoffMs(attempt: number, baseMs = RETRY_BACKOFF_BASE_MS, capMs = 900_000): number {
  const raw = baseMs * Math.pow(2, Math.max(0, attempt));
  return Math.min(raw, capMs);
}

// ---- 出境清单（最小化 + 入审计）----

/** 允许出境的非个人身份检索键字段（白名单）。 */
export const EXPORTABLE_FIELDS = ['domain', 'publicCompanyName', 'publicProfileUrl'] as const;
export type ExportableField = (typeof EXPORTABLE_FIELDS)[number];

export interface ExportManifestItem {
  field: string;
  value: string;
}

/** 判定字段是否可出境（仅白名单，大小写敏感，PII 一律 false）。 */
export function isExportableField(field: string): field is ExportableField {
  return (EXPORTABLE_FIELDS as readonly string[]).includes(field as ExportableField);
}

/**
 * 构建出境清单：过滤出白名单字段，收集被拒字段（PII 或未知）。
 * 拒绝清单不为空时仍返回 allowed 子集 + 明示 blocked（不静默放行 PII）。
 */
export function buildExportManifest(items: ExportManifestItem[]): {
  allowed: ExportManifestItem[];
  blocked: { field: string; reason: string }[];
} {
  const allowed: ExportManifestItem[] = [];
  const blocked: { field: string; reason: string }[] = [];
  for (const it of items) {
    if (!it || typeof it.field !== 'string') continue;
    if (isExportableField(it.field)) {
      allowed.push({ field: it.field, value: String(it.value ?? '') });
    } else {
      blocked.push({ field: it.field, reason: '非白名单检索键（疑似 PII/越域），禁止出境' });
    }
  }
  return { allowed, blocked };
}

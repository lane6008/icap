// 8 级漏斗阶段超时规则（M6 超时规则）—— 各阶段「完成时间 / 预警时间」的唯一权威口径。
// 计时基准与 SLA 同源：按工作日历折算的工作小时（1 工作日 = 9 工作小时，PRD 4.2 / M6-08）。
//   规则键 = 还没执行的下一步环节（当前状态是结果值；由 funnel/status.ts 的 resolvePendingStageKey 派生）。
//   完成时间 = 自上一环节完成（进入当前阶段，inquiry.stage_entered_at）起须完成的时限；null = 不设时限。
//   预警时间 = 距完成时间短于该时长即进入预警；null = 不预警。
// 规则键：7 个主阶段（S2–S8）+ S5 商机跟进的三档子阶段（S5 主阶段本身不单独计时，由子阶段承接）。
// S1 询盘采集不设档（2026-12 用户定）：S1 只有「已采集」一个结果值，下一步恒为 S2 询盘审核，无状态消费该档。
// 本模块只吃「已算好的工作小时数」与规则本身，不触碰裸自然时间常量（计时统一走 libs/sla）。
import { FUNNEL_STAGES, isFunnelSubStage, stageOrder, subStageOrder, type FunnelStage, type FunnelSubStage } from './state-machine.js';

export type StageDurationUnit = 'work_hours' | 'work_days';

export const STAGE_DURATION_UNITS: StageDurationUnit[] = ['work_hours', 'work_days'];

/** 1 工作日 = 9 工作小时（PRD 4.2 口径；与既有 7/14 工作日 = 63/126 工作小时一致）。 */
export const WORK_HOURS_PER_WORK_DAY = 9;

/** 单个阈值上限（按所选单位计）：防误填导致永不超时。 */
export const MAX_STAGE_DURATION_VALUE = 365;

export interface StageDuration {
  value: number;
  unit: StageDurationUnit;
}

export interface StageTimeoutRule {
  complete: StageDuration | null;
  warn: StageDuration | null;
}

export type StageTimeoutRules = Record<TimeoutStageKey, StageTimeoutRule>;

/** 超时规则键：7 个主阶段（S2–S8）+ S5 商机跟进的三档子阶段，共 9 档。 */
export const TIMEOUT_STAGE_KEYS = ['S2', 'S3', 'S4', 'S5-1', 'S5-2', 'S5-3', 'S6', 'S7', 'S8'] as const;
export type TimeoutStageKey = (typeof TIMEOUT_STAGE_KEYS)[number];

/** ok=正常；warning=将超时（已进入预警窗口）；breached=已超时。 */
export type StageTimeoutLevel = 'ok' | 'warning' | 'breached';

/** 主阶段中文名（列表用：带阶段代码，便于与漏斗配置对照）。 */
export const FUNNEL_STAGE_LABELS: Record<FunnelStage, string> = {
  S1: 'S1 询盘采集',
  S2: 'S2 询盘审核',
  S3: 'S3 线索分派',
  S4: 'S4 背调',
  S5: 'S5 商机跟进',
  S6: 'S6 报价',
  S7: 'S7 寄样',
  S8: 'S8 赢单',
};

/** 主阶段纯中文名（提示文案用：不带阶段代码）。 */
export const FUNNEL_STAGE_NAMES: Record<FunnelStage, string> = {
  S1: '询盘采集',
  S2: '询盘审核',
  S3: '线索分派',
  S4: '背调',
  S5: '商机跟进',
  S6: '报价',
  S7: '寄样',
  S8: '赢单',
};

/** S5 商机跟进子阶段中文名（列表用：带代码）。 */
export const FUNNEL_SUB_STAGE_LABELS: Record<FunnelSubStage, string> = {
  'S5-1': 'S5-1 首响',
  'S5-2': 'S5-2 二次跟进',
  'S5-3': 'S5-3 三次跟进',
};

/** S5 商机跟进子阶段纯中文名（提示文案用：不带代码）。 */
export const FUNNEL_SUB_STAGE_NAMES: Record<FunnelSubStage, string> = {
  'S5-1': '首响',
  'S5-2': '二次跟进',
  'S5-3': '三次跟进',
};

/** 超时规则键中文名（规则列表用：带代码）。 */
export const TIMEOUT_STAGE_LABELS: Record<TimeoutStageKey, string> = {
  ...FUNNEL_STAGE_LABELS,
  ...FUNNEL_SUB_STAGE_LABELS,
} as Record<TimeoutStageKey, string>;

/** 超时规则键纯中文名（规则列表以外的纯中文场景用：不带代码）。 */
export const TIMEOUT_STAGE_NAMES: Record<TimeoutStageKey, string> = {
  ...FUNNEL_STAGE_NAMES,
  ...FUNNEL_SUB_STAGE_NAMES,
} as Record<TimeoutStageKey, string>;

/**
 * 超时预警展示名（阶段名口径，带阶段代码）：主阶段写「S4 背调」，S5 三档写「S5 商机跟进·首响」等。
 * 列表「超时预警」列用它回答「还没执行的下一步是哪个环节」，与「当前状态」列的结果值（如 S4已背调）分工。
 */
export const TIMEOUT_STAGE_DISPLAY_NAMES: Record<TimeoutStageKey, string> = {
  S2: FUNNEL_STAGE_LABELS.S2,
  S3: FUNNEL_STAGE_LABELS.S3,
  S4: FUNNEL_STAGE_LABELS.S4,
  'S5-1': `${FUNNEL_STAGE_LABELS.S5}·${FUNNEL_SUB_STAGE_NAMES['S5-1']}`,
  'S5-2': `${FUNNEL_STAGE_LABELS.S5}·${FUNNEL_SUB_STAGE_NAMES['S5-2']}`,
  'S5-3': `${FUNNEL_STAGE_LABELS.S5}·${FUNNEL_SUB_STAGE_NAMES['S5-3']}`,
  S6: FUNNEL_STAGE_LABELS.S6,
  S7: FUNNEL_STAGE_LABELS.S7,
  S8: FUNNEL_STAGE_LABELS.S8,
};

const hours = (value: number): StageDuration => ({ value, unit: 'work_hours' });
const days = (value: number): StageDuration => ({ value, unit: 'work_days' });

/**
 * 各阶段默认规则（未配置时回落）：
 * S2 询盘审核 1 工作小时 / 0.5；S3 线索分派 1 工作日 / 2 工作小时；
 * S4 背调 4 工作小时 / 1；S5 商机跟进分三档递增：首响 1 工作日 / 2 工作小时、
 * 二次跟进 7 工作日 / 3 工作日、三次跟进 14 工作日 / 7 工作日；
 * S6 报价 / S7 寄样 14 工作日 / 7 工作日；S8 赢单终态不设时限。
 */
export const DEFAULT_STAGE_TIMEOUT_RULES: StageTimeoutRules = {
  S2: { complete: hours(1), warn: hours(0.5) },
  S3: { complete: days(1), warn: hours(2) },
  S4: { complete: hours(4), warn: hours(1) },
  'S5-1': { complete: days(1), warn: hours(2) },
  'S5-2': { complete: days(7), warn: days(3) },
  'S5-3': { complete: days(14), warn: days(7) },
  S6: { complete: days(14), warn: days(7) },
  S7: { complete: days(14), warn: days(7) },
  S8: { complete: null, warn: null },
};

export function isFunnelStage(v: unknown): v is FunnelStage {
  return typeof v === 'string' && (FUNNEL_STAGES as readonly string[]).includes(v);
}

export function isTimeoutStageKey(v: unknown): v is TimeoutStageKey {
  return typeof v === 'string' && (TIMEOUT_STAGE_KEYS as readonly string[]).includes(v);
}

/**
 * 首响是否已执行（按漏斗推进判定）：进入 S6 及之后，或在 S5 商机跟进内已推进到 S5-2 二次跟进及以后，
 * 即视为首响已执行，首响 SLA 超时不再提示（已执行的环节不预警）。S5-1 首响环节仍算未执行。
 */
export function isFirstResponseDone(stage: unknown, subStage?: unknown): boolean {
  if (!isFunnelStage(stage)) return false;
  if (stage !== 'S5') return stageOrder(stage) > stageOrder('S5');
  return isFunnelSubStage(subStage) && subStageOrder(subStage) >= 2;
}

export function isStageDurationUnit(v: unknown): v is StageDurationUnit {
  return v === 'work_hours' || v === 'work_days';
}

/** 时长 → 工作小时（工作日按 9 工作小时折算）。 */
export function durationToWorkHours(d: StageDuration): number {
  return d.unit === 'work_days' ? d.value * WORK_HOURS_PER_WORK_DAY : d.value;
}

/** 规则 → 工作小时口径（null 表示不设）。 */
export function stageTimeoutWorkHours(rule: StageTimeoutRule): { complete: number | null; warn: number | null } {
  return {
    complete: rule.complete ? durationToWorkHours(rule.complete) : null,
    warn: rule.warn ? durationToWorkHours(rule.warn) : null,
  };
}

/** 距完成时间的剩余工作小时（elapsed 已耗工作小时）；不设时限返回 null。 */
export function stageRemainingWorkHours(elapsedWorkHours: number, rule: StageTimeoutRule): number | null {
  const { complete } = stageTimeoutWorkHours(rule);
  return complete === null ? null : complete - elapsedWorkHours;
}

/** 按剩余工作小时分类：≤0 已超时；≤预警时长 将超时；否则正常；不设时限恒为正常。 */
export function classifyStageTimeout(remainingWorkHours: number | null, rule: StageTimeoutRule): StageTimeoutLevel {
  if (remainingWorkHours === null) return 'ok';
  if (remainingWorkHours <= 0) return 'breached';
  const { warn } = stageTimeoutWorkHours(rule);
  return warn !== null && remainingWorkHours <= warn ? 'warning' : 'ok';
}

function parseDuration(v: unknown, label: string): { ok: true; duration: StageDuration | null } | { ok: false; error: string } {
  if (v === null || v === undefined) return { ok: true, duration: null };
  if (typeof v !== 'object' || Array.isArray(v)) return { ok: false, error: `${label}格式不正确` };
  const raw = v as { value?: unknown; unit?: unknown };
  const num = typeof raw.value === 'string' && raw.value.trim() !== '' ? Number(raw.value) : raw.value;
  if (typeof num !== 'number' || !Number.isFinite(num)) return { ok: false, error: `${label}须填写数字` };
  if (num <= 0) return { ok: false, error: `${label}须大于 0` };
  if (num > MAX_STAGE_DURATION_VALUE) return { ok: false, error: `${label}不得超过 ${MAX_STAGE_DURATION_VALUE}` };
  if (!isStageDurationUnit(raw.unit)) return { ok: false, error: `${label}单位须为工作小时或工作日` };
  return { ok: true, duration: { value: num, unit: raw.unit } };
}

/** 校验一条阶段规则（写入口用）：完成时间可空（不设时限），预警时间必须短于完成时间。 */
export function validateStageTimeoutRule(
  input: unknown,
): { ok: true; rule: StageTimeoutRule } | { ok: false; error: string } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { ok: false, error: '规则格式不正确' };
  const raw = input as { complete?: unknown; warn?: unknown };
  const complete = parseDuration(raw.complete, '完成时间');
  if (!complete.ok) return complete;
  const warn = parseDuration(raw.warn, '预警时间');
  if (!warn.ok) return warn;
  if (complete.duration === null) {
    if (warn.duration !== null) return { ok: false, error: '未设完成时间时不能单独设置预警时间' };
    return { ok: true, rule: { complete: null, warn: null } };
  }
  if (warn.duration === null) return { ok: true, rule: { complete: complete.duration, warn: null } };
  if (durationToWorkHours(warn.duration) >= durationToWorkHours(complete.duration)) {
    return { ok: false, error: '预警时间必须短于完成时间' };
  }
  return { ok: true, rule: { complete: complete.duration, warn: warn.duration } };
}

function cloneRule(rule: StageTimeoutRule): StageTimeoutRule {
  return {
    complete: rule.complete ? { ...rule.complete } : null,
    warn: rule.warn ? { ...rule.warn } : null,
  };
}

/**
 * 读入口归一：逐阶段回落默认。
 * 该阶段未落库（键缺失）→ 默认；已落库但非法 → 默认；已落库且合法 → 以落库为准（可为「不设时限」）。
 */
export function normalizeStageTimeoutRules(raw: unknown): StageTimeoutRules {
  const src = (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const out = {} as StageTimeoutRules;
  for (const stage of TIMEOUT_STAGE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(src, stage)) {
      out[stage] = cloneRule(DEFAULT_STAGE_TIMEOUT_RULES[stage]);
      continue;
    }
    const parsed = validateStageTimeoutRule(src[stage]);
    out[stage] = parsed.ok ? parsed.rule : cloneRule(DEFAULT_STAGE_TIMEOUT_RULES[stage]);
  }
  return out;
}

/** 时长中文口径（列表 / 提示用）。 */
export function formatStageDuration(d: StageDuration | null): string {
  if (!d) return '不设时限';
  return d.unit === 'work_days' ? `${d.value} 工作日` : `${d.value} 工作小时`;
}

/** 超时时长中文口径：单位跟随该阶段完成时间的设置单位（工作小时 / 工作日）。 */
export function formatOverdueDuration(overdueWorkHours: number, rule?: StageTimeoutRule): string {
  const unit = rule?.complete?.unit ?? 'work_hours';
  const value = unit === 'work_days' ? overdueWorkHours / WORK_HOURS_PER_WORK_DAY : overdueWorkHours;
  return `${Math.round(value * 10) / 10} ${unit === 'work_days' ? '工作日' : '工作小时'}`;
}

/**
 * 预警文案：阶段名（带阶段代码）+ 将超时 / 已超时多长时间；正常态返回 null。
 * - 将超时：只写阶段名，不写具体时长。
 * - 已超时：时长单位跟随该阶段完成时间的设置单位（工作小时 / 工作日）。
 * remainingWorkHours 为带符号值（≤0 表示已超时）。
 */
export function stageTimeoutText(
  stage: TimeoutStageKey,
  level: StageTimeoutLevel,
  remainingWorkHours: number | null,
  rule?: StageTimeoutRule,
): string | null {
  if (level === 'ok' || remainingWorkHours === null) return null;
  const name = TIMEOUT_STAGE_DISPLAY_NAMES[stage] ?? stage;
  if (level === 'warning') return `${name} 将超时`;
  return `${name} 已超时 ${formatOverdueDuration(Math.abs(remainingWorkHours), rule)}`;
}

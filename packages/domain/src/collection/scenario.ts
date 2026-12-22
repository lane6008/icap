// 业务场景维度（M9-01 数据源配置 × M9-02 跨境摆渡 × M3 背调采集）。
// 两个场景共用同一套「数据源 + 摆渡通道」底座，但触发方式与出境口径不同：
//  - inquiry_collect  询盘数据采集：可定时自动（按数据源 pullIntervalMin）+ 可单次手动
//  - background_check 背调采集：    只允许单次手动（M3 选源发起），不进入定时调度
// 本模块只做无副作用的枚举/归一/校验，落库与入队由 ingest / ferry 服务在其上执行。
// 禁裸时间常量规则：本模块不含时间常量。

export const FERRY_SCENARIOS = ['inquiry_collect', 'background_check'] as const;
export type FerryScenario = (typeof FERRY_SCENARIOS)[number];

export const SCENARIO_LABELS: Record<FerryScenario, string> = {
  inquiry_collect: '询盘数据采集',
  background_check: '背调采集',
};

export const TRIGGER_MODES = ['auto', 'manual'] as const;
export type TriggerMode = (typeof TRIGGER_MODES)[number];

export const TRIGGER_MODE_LABELS: Record<TriggerMode, string> = {
  auto: '定时自动',
  manual: '单次手动',
};

/** 数据源未显式声明场景时的缺省关联（登记为采集源即默认参与询盘采集）。 */
export const DEFAULT_SOURCE_SCENARIOS: readonly FerryScenario[] = ['inquiry_collect'];

export function isFerryScenario(v: string | null | undefined): v is FerryScenario {
  return !!v && (FERRY_SCENARIOS as readonly string[]).includes(v);
}

export function isTriggerMode(v: string | null | undefined): v is TriggerMode {
  return !!v && (TRIGGER_MODES as readonly string[]).includes(v);
}

/** 场景是否允许定时自动触发：背调采集只做人工按需发起，绝不定时扫出境（最小化 + 有明确授权动作）。 */
export function scenarioAllowsAuto(scenario: FerryScenario): boolean {
  return scenario === 'inquiry_collect';
}

/** 场景与触发方式是否兼容（背调 + auto 为非法组合，入队即拒）。 */
export function scenarioAllowsTrigger(scenario: FerryScenario, mode: TriggerMode): boolean {
  if (scenario === 'background_check') return mode === 'manual';
  return true;
}

/** 场景中文名（未知码值原样保留，便于排障；空集合返回空串）。 */
export function scenarioLabelsOf(values: readonly string[] | null | undefined, sep = ' / '): string {
  return (values ?? []).map((v) => SCENARIO_LABELS[v as FerryScenario] ?? v).join(sep);
}

export interface ScenarioValidation {
  scenarios: FerryScenario[];
  warnings: string[];
}

/**
 * 归一并校验数据源的场景关联：容忍字符串/数组两种入参形态，去重、剔非法值。
 * 全部非法或为空时回落缺省场景（不静默变成「无场景」，否则该源会从两个场景里同时消失）。
 */
export function normalizeScenarios(input: unknown): ScenarioValidation {
  const warnings: string[] = [];
  const raw = typeof input === 'string' ? input.split(',') : Array.isArray(input) ? input : [];
  const out: FerryScenario[] = [];
  for (const item of raw) {
    const v = typeof item === 'string' ? item.trim() : '';
    if (!v) continue;
    if (!isFerryScenario(v)) {
      warnings.push(`未知业务场景 ${item}，已忽略`);
      continue;
    }
    if (!out.includes(v)) out.push(v);
  }
  if (out.length === 0) {
    warnings.push(`业务场景为空，回落缺省「${SCENARIO_LABELS.inquiry_collect}」`);
    return { scenarios: [...DEFAULT_SOURCE_SCENARIOS], warnings };
  }
  return { scenarios: out, warnings };
}

/** 读库/读行判断：该数据源是否服务于某场景（缺省按询盘采集处理，兼容无 scenarios 的历史行）。 */
export function sourceHasScenario(row: { scenarios?: unknown } | null | undefined, scenario: FerryScenario): boolean {
  const list = Array.isArray(row?.scenarios) ? (row!.scenarios as readonly unknown[]) : [];
  if (list.length === 0) return scenario === 'inquiry_collect';
  return list.includes(scenario);
}

/**
 * 该地域的数据源是否涉及跨境摆渡：只有新加坡前置区（sg）需要把任务/结果经 OSS 往返广州主库；
 * 境内源（cn）本地直连拉取、数据直接落广州，**不存在出境语义，一律不得入队摆渡任务**。
 */
export function requiresCrossBorderFerry(region: string | null | undefined): boolean {
  return region === 'sg';
}

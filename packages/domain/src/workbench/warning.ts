// 工作台预警/排序纯逻辑（WP-08 / M1-01…03 四区、M6-06 超时阈值与工作日历口径）。
// 唯一职责：把"剩余工作小时"（由 CalendarService 经 libs/sla 算出，工作日历口径）分类为
//   红/黄/绿/超时，并按紧急度排序。阈值默认值取 PRD 4.2 / M6-06；红黄判定与 SLA 同源，不另立口径。
// 说明：本模块只吃"已算好的工作小时数"，不触碰裸自然时间常量（计时统一走 libs/sla）。

export type AlertLevel = 'ok' | 'yellow' | 'red' | 'breached';

/** 倒计时阈值：剩余 ≤ critical 转红、≤ warning 转黄、≤0 已超时（工作小时）。 */
export interface CountdownThresholds {
  warningWorkHours: number;
  criticalWorkHours: number;
}

export const DEFAULT_COUNTDOWN_THRESHOLDS: CountdownThresholds = {
  warningWorkHours: 4, // 距到期 ≤4 工作小时 → 黄
  criticalWorkHours: 1, // 距到期 ≤1 工作小时 → 红
};

/**
 * 按剩余工作小时分类预警。remainingWorkHours 为带符号：
 *   ≤0 表示已超时（breached）；正值越小越紧急。
 */
export function classifyCountdown(remainingWorkHours: number, th: CountdownThresholds = DEFAULT_COUNTDOWN_THRESHOLDS): AlertLevel {
  if (remainingWorkHours <= 0) return 'breached';
  if (remainingWorkHours <= th.criticalWorkHours) return 'red';
  if (remainingWorkHours <= th.warningWorkHours) return 'yellow';
  return 'ok';
}

/** 首响总时限（M6-06：A 级 ≤4 工作小时，其余 ≤24 工作小时；锚点=有效询盘入库时刻）。 */
export function firstResponseSlaWorkHours(level: 'A' | 'B' | 'C' | 'D' | null | undefined): number {
  return level === 'A' ? 4 : 24;
}

// 各阶段「完成时间 / 预警时间」阈值已开放为可配置（M6 超时规则），权威口径见 funnel/stage-timeout.ts；
// 本模块不再保留写死的阶段停滞阈值，避免与配置形成第二套口径。

/** 预警等级严重度排序权重（breached > red > yellow > ok）。 */
const SEVERITY: Record<AlertLevel, number> = { breached: 0, red: 1, yellow: 2, ok: 3 };

export function alertSeverity(level: AlertLevel): number {
  return SEVERITY[level];
}

/** 按紧急度升序排序：剩余工作小时越少越靠前（超时项最前）。原地不改，返回新数组。 */
export function sortByUrgency<T extends { remainingWorkHours: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.remainingWorkHours - b.remainingWorkHours);
}

/** 组合排序：先按预警严重度，再按剩余工作小时（同级内最紧靠前）。 */
export function sortByAlert<T extends { alert: AlertLevel; remainingWorkHours: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => SEVERITY[a.alert] - SEVERITY[b.alert] || a.remainingWorkHours - b.remainingWorkHours);
}

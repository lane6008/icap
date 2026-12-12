// 工作台预警/排序纯逻辑（WP-08 / M1-01…03 四区、M6-06 阈值、M6-08 口径）。
// 唯一职责：把"剩余工作小时"（由 CalendarService 经 libs/sla 算出，工作日历口径）分类为
//   红/黄/绿/超时，并按紧急度排序。阈值默认值取 PRD 4.2 / M6-06；红黄判定与 SLA 同源，不另立口径。
// 说明：本模块只吃"已算好的工作小时数"，不触碰裸自然时间常量（计时统一走 libs/sla）。
import type { FunnelStage } from '../funnel/state-machine.js';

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

/** 各阶段停滞黄/红阈值（工作小时；PRD 4.2 处置列：S5/S6 停滞 >7 工作日黄、>14 工作日红，1 工作日=9 工作小时）。 */
export const STAGE_STALL_THRESHOLDS: Record<FunnelStage, CountdownThresholds> = {
  S1: { warningWorkHours: 4, criticalWorkHours: 4 }, // 人工复核队列 ≤4 工作小时
  S2: { warningWorkHours: 1, criticalWorkHours: 1 }, // 分派 ≤1 工作小时
  S3: { warningWorkHours: 8, criticalWorkHours: 8 }, // 深调 ≤1 工作日（并行首响）
  S4: { warningWorkHours: 4, criticalWorkHours: 2 }, // 首响总时限（A 级更紧）
  S5: { warningWorkHours: 63, criticalWorkHours: 126 }, // >7 工作日黄、>14 红
  S6: { warningWorkHours: 63, criticalWorkHours: 126 },
  S7: { warningWorkHours: 126, criticalWorkHours: 126 }, // >14 工作日 → 回收评估
  S8: { warningWorkHours: Infinity, criticalWorkHours: Infinity }, // 终态不预警
};

/** 按已耗工作小时对某阶段做停滞判定（elapsed ≥ critical → 红、≥ warning → 黄）。 */
export function classifyStall(elapsedWorkHours: number, stage: FunnelStage, th: CountdownThresholds = STAGE_STALL_THRESHOLDS[stage]): AlertLevel {
  if (!Number.isFinite(th.criticalWorkHours)) return 'ok';
  if (elapsedWorkHours >= th.criticalWorkHours) return 'red';
  if (elapsedWorkHours >= th.warningWorkHours) return 'yellow';
  return 'ok';
}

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

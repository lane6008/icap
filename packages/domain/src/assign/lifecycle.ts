// 询盘公私海生命周期（WP-06 / M6-05）。
// 口径分界（PDP D4 ③）：保护期 = 自然日；领取未首触释放 = 自然小时。二者均非工作时长 SLA（工作时长走 libs/sla + work_calendar）。
// 因此此处用原生 Date 日历推进（setDate/setHours），刻意不调用 SLA 引擎。
import type { Sea } from './rules.js';

/** 保护期天数（自然日）：新分配 3–7 / 有沟通 30 / 有商机 60 / 成交长期（null 不过期）。 */
// eslint-disable-next-line icap/no-raw-time-constants -- 60 为公海保护期"自然日"阈值（D4③），非 SLA 秒/毫秒计时
export const PROTECTION_DAYS = { newAssign: 7, contacted: 30, opportunity: 60, deal: null as number | null };

/** 认领后未首触释放窗口（自然小时）。 */
export const CLAIM_FIRST_TOUCH_HOURS = 48;
/** 回收前提醒提前量（自然小时）。 */
export const RECYCLE_REMINDER_HOURS = 24;
/** 默认私海认领上限（M6-05）。 */
export const DEFAULT_CLAIM_CAP = 50;

export type ProtectionScenario = 'newAssign' | 'contacted' | 'opportunity' | 'deal';

/** 自然日推进（日历日，跨月/年正确，不涉工作时长）。 */
export function addDays(from: Date, days: number): Date {
  const d = new Date(from.getTime());
  d.setDate(d.getDate() + days);
  return d;
}

/** 自然小时推进（绝对时钟，D4③ 回收口径）。 */
export function addHours(from: Date, hours: number): Date {
  const d = new Date(from.getTime());
  d.setHours(d.getHours() + hours);
  return d;
}

/** 保护期止（自然日）；成交档返回 null（长期不过期）。 */
export function computeProtectionEnd(start: Date, scenario: ProtectionScenario): Date | null {
  const days = PROTECTION_DAYS[scenario];
  return days == null ? null : addDays(start, days);
}

/** 认领释放时刻（领取 + 48 自然小时）。 */
export function claimReleaseAt(claimedAt: Date): Date {
  return addHours(claimedAt, CLAIM_FIRST_TOUCH_HOURS);
}

/** 回收前提醒时刻（回收时刻 - 24 自然小时）。 */
export function reminderAt(recycleAt: Date): Date {
  return addHours(recycleAt, -RECYCLE_REMINDER_HOURS);
}

export interface OwnershipLifecycleInput {
  sea: Sea;
  ownerPersonId: number | null;
  protectionEnd: Date | null; // 自然日口径
  claimedAt: Date | null; // 认领入私海时刻（无归属为 null）
  firstTouchAt: Date | null; // 首次有效触达（跟进/回复）
  now: Date;
}

export type RecycleAction = 'none' | 'remind' | 'recycle';
export interface RecycleVerdict {
  action: RecycleAction;
  at?: Date; // remind 时的计划回收时刻
  reason?: string;
}

/**
 * 回收评估（供定时 sweep / 按需校验）：
 * 1) 认领后 CLAIM_FIRST_TOUCH_HOURS 自然小时未首触 → recycle；临近提前 RECYCLE_REMINDER_HOURS 提醒；
 * 2) 保护期自然日到期 → recycle；临近提前提醒；
 * 3) 成交长期 / 无归属 / 公海 → none。
 */
export function evaluateRecycle(o: OwnershipLifecycleInput): RecycleVerdict {
  if (o.sea === 'public' || o.ownerPersonId == null) return { action: 'none' };

  if (o.claimedAt && !o.firstTouchAt) {
    const release = claimReleaseAt(o.claimedAt);
    if (o.now >= release) return { action: 'recycle', reason: `认领 ${CLAIM_FIRST_TOUCH_HOURS} 自然小时未首触 → 释放` };
    if (o.now >= reminderAt(release)) return { action: 'remind', at: release, reason: '认领未首触即将超时回收' };
  }

  if (o.protectionEnd) {
    if (o.now >= o.protectionEnd) return { action: 'recycle', reason: '保护期（自然日）到期 → 回收公海' };
    if (o.now >= reminderAt(o.protectionEnd)) return { action: 'remind', at: o.protectionEnd, reason: '保护期即将到期' };
  }

  return { action: 'none' };
}

/** 离职交接清单（M6-05 离职即交接 / M5-03）：纯结构，供 service 组装需确认项。 */
export interface HandoverItem {
  kind: 'inquiry' | 'customer' | 'sample' | 'approval';
  id: number;
  status: string;
}
export interface HandoverChecklist {
  fromPersonId: number;
  toPersonId: number | null; // null → 交回公海由经理再分派
  items: HandoverItem[];
  note: string;
}
export function buildHandover(fromPersonId: number, toPersonId: number | null, items: HandoverItem[]): HandoverChecklist {
  return {
    fromPersonId,
    toPersonId,
    items,
    note: items.length === 0 ? '无未闭环项，可直接停用归属' : `需双方确认 ${items.length} 项未闭环工作后交接`,
  };
}

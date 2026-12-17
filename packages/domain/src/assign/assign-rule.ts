// M6-04/M6-05 分派与公私海规则（可配置，合并为一个页面维护）。
// 纪律（不可配，代码强制，见 assign/rules.ts assignInquiry 与 assign/collision.ts）：
//  - 分派顺序恒定：定向规则命中 → A 级优先资深 → 择优/轮询兜底 → 无可用候选入公海（不阻断入库）；
//  - 撞单硬拦截：客户已有他人私海活跃归属时禁止静默夺单（须主管改派/仲裁）；
//  - 成交客户长期保护不回收（deal 档无到期日）。
// 存 icap_setting(key='assign.rule')，经理（rule:edit）保存即生效（与查重归一/超时规则同模式）。
// 口径分界（PDP D4③）：保护期 = 自然日；首触释放/回收提醒 = 自然小时。均非工作时长 SLA。

/** 分派与公私海规则（页面可维护的完整形状）。 */
export interface AssignRule {
  /** 私海认领默认上限：销售画像未单独配置负载上限时的兜底值。1~500。 */
  defaultClaimCap: number;
  /** 新分配保护期（自然日）：分派/认领入私海后的锁定期，到期回收公海。1~90。 */
  protectionNewDays: number;
  /** 已沟通保护期（自然日）：产生有效触达后延长的保护期。1~365。 */
  protectionContactedDays: number;
  /** 有商机保护期（自然日）：进入商机阶段后延长的保护期。1~365。 */
  protectionOpportunityDays: number;
  /** 认领未首触释放窗口（自然小时）：认领后超时无任何触达 → 释放回公海。1~720。 */
  claimFirstTouchHours: number;
  /** 回收前提醒提前量（自然小时）：距回收时刻短于该时长先提醒归属人。1~168。 */
  recycleReminderHours: number;
}

/** 默认规则（= lifecycle.ts 历史硬编码常量的显式化）。 */
export const DEFAULT_ASSIGN_RULE: AssignRule = {
  defaultClaimCap: 50,
  protectionNewDays: 7,
  protectionContactedDays: 30,
  // eslint-disable-next-line icap/no-raw-time-constants -- 60 为公海保护期"自然日"阈值（D4③），非 SLA 秒/毫秒计时
  protectionOpportunityDays: 60,
  claimFirstTouchHours: 48,
  recycleReminderHours: 24,
};

function intIn(v: unknown, min: number, max: number, def: number, key: string, warnings: string[]): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isInteger(n) || n < min || n > max) {
    warnings.push(`${key} 越界/非法（应为 ${min}~${max} 的整数），回落默认 ${def}`);
    return def;
  }
  return n;
}

/** 归一化任意输入为生效规则（判定入口用）：非法项逐项回落默认，不产生告警（静默容错）。 */
export function normalizeAssignRule(src: unknown): AssignRule {
  return validateAssignRule(src).rule;
}

/** 校验并逐项回落分派与公私海规则；返回生效值 + 告警（页面保存与读兜底共用）。 */
export function validateAssignRule(src: unknown): { rule: AssignRule; warnings: string[] } {
  const warnings: string[] = [];
  const s = (typeof src === 'object' && src !== null ? src : {}) as Record<string, unknown>;
  const d = DEFAULT_ASSIGN_RULE;
  const defaultClaimCap = intIn(s.defaultClaimCap, 1, 500, d.defaultClaimCap, '私海认领默认上限', warnings);
  const protectionNewDays = intIn(s.protectionNewDays, 1, 90, d.protectionNewDays, '新分配保护期', warnings);
  const protectionContactedDays = intIn(s.protectionContactedDays, 1, 365, d.protectionContactedDays, '已沟通保护期', warnings);
  const protectionOpportunityDays = intIn(s.protectionOpportunityDays, 1, 365, d.protectionOpportunityDays, '有商机保护期', warnings);
  const claimFirstTouchHours = intIn(s.claimFirstTouchHours, 1, 720, d.claimFirstTouchHours, '认领未首触释放窗口', warnings);
  let recycleReminderHours = intIn(s.recycleReminderHours, 1, 168, d.recycleReminderHours, '回收前提醒提前量', warnings);
  if (recycleReminderHours >= claimFirstTouchHours) {
    // 回落值必须严格短于释放窗口，否则提醒永远来不及弹（取默认值与「窗口-1」的较小者）。
    const fallback = Math.max(1, Math.min(d.recycleReminderHours, claimFirstTouchHours - 1));
    warnings.push(`回收前提醒提前量（${recycleReminderHours} 小时）必须短于认领未首触释放窗口（${claimFirstTouchHours} 小时），回落为 ${fallback}`);
    recycleReminderHours = fallback;
  }
  if (protectionNewDays > protectionContactedDays) {
    warnings.push(`新分配保护期（${protectionNewDays} 天）不应长于已沟通保护期（${protectionContactedDays} 天），回落默认 ${d.protectionNewDays}`);
    return { rule: { defaultClaimCap, protectionNewDays: d.protectionNewDays, protectionContactedDays, protectionOpportunityDays, claimFirstTouchHours, recycleReminderHours }, warnings };
  }
  return { rule: { defaultClaimCap, protectionNewDays, protectionContactedDays, protectionOpportunityDays, claimFirstTouchHours, recycleReminderHours }, warnings };
}

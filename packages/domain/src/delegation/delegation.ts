// 事件委托（原事件委托页）纯逻辑：事项值域、登记校验、生效判定与派生状态。
// 唯一职责：把「委托人把某事项交给受托人代行」这条授权关系的判定口径收在一处（可 100% 单测）；
//   数据落库与联动写回在 apps/icap-api/src/delegation，发件门禁消费点在 followup.service。
// 一期两事项：send_auth（越归属发件授权，必须锚定客户）/ deal_confirm（成交确认受托，对该人全局生效）。
// 明确不纳入：规则变更审核会签（制衡链）、升级待办（单据流转）、改派（归属移交）、代重置密码（内置权限）。
// 业务域禁止裸自然时间常量（见 eslint no-raw-time-constants）：本模块只吃调用方传入的 now。

/** 委托事项值域（与迁移 0063 的 chk_ed_matter 同集合；新增须三处同步：DB CHECK、此处、前端 labels/optionLabels）。 */
export const DELEGATION_MATTERS = ['send_auth', 'deal_confirm'] as const;
export type DelegationMatter = (typeof DELEGATION_MATTERS)[number];

/** 适用范围类型值域（一期仅客户；deal_confirm 恒为不限范围）。 */
export const DELEGATION_REF_TYPES = ['customer'] as const;
export type DelegationRefType = (typeof DELEGATION_REF_TYPES)[number];

/** 委托状态：active 生效中 / revoked 已撤销；是否过期由 until_at 派生，不落第三态（列表展示用 derived 字段）。 */
export const DELEGATION_STATUSES = ['active', 'revoked'] as const;
export type DelegationStatus = (typeof DELEGATION_STATUSES)[number];

export function isDelegationMatter(v: unknown): v is DelegationMatter {
  return typeof v === 'string' && (DELEGATION_MATTERS as readonly string[]).includes(v);
}

export function isDelegationRefType(v: unknown): v is DelegationRefType {
  return typeof v === 'string' && (DELEGATION_REF_TYPES as readonly string[]).includes(v);
}

/** 登记入参（前端弹窗四要素 + 范围/有效期；id 一律为 icap_user(id)，范围编号为业务表主键）。 */
export interface DelegationInput {
  matter: string;
  delegatorId: unknown;
  delegateeId: unknown;
  refType?: string | null;
  refId?: unknown;
  reason: string;
  until?: string | null;
}

export interface ValidatedDelegation {
  matter: DelegationMatter;
  delegatorId: number;
  delegateeId: number;
  refType: DelegationRefType | null;
  refId: number | null;
  reason: string;
  until: Date | null;
}

/** 正整数编号解析（允许字符串数字，与表单回传一致）。 */
function posInt(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * 登记校验：返回可直接落库的规整值，或拒绝原因（前端 400 提示中文）。
 * 纪律：自委托一律拒绝（否则等于自己给自己开越权发件）；send_auth 必须绑客户；
 *       deal_confirm 不带范围（带了即忽略清空，避免「半吊子范围语义」）；有效期给出时必须是不早于当日的合法日期。
 */
export function validateDelegation(input: DelegationInput, now: Date = new Date()): { ok: true; value: ValidatedDelegation } | { ok: false; message: string } {
  if (!isDelegationMatter(input.matter)) return { ok: false, message: `未知委托事项：${String(input.matter ?? '（空）')}` };

  const delegatorId = posInt(input.delegatorId);
  if (delegatorId == null) return { ok: false, message: '委托人需为有效的系统账号编号' };
  const delegateeId = posInt(input.delegateeId);
  if (delegateeId == null) return { ok: false, message: '受托人需为有效的系统账号编号' };
  if (delegateeId === delegatorId) return { ok: false, message: '受托人不得为委托人本人（自委托会绕过门禁）' };

  const reason = (input.reason ?? '').trim();
  if (!reason) return { ok: false, message: '委托原因必填（协作代跟、休假交接、层级顶端无上级等，全程留痕）' };

  let refType: DelegationRefType | null = null;
  let refId: number | null = null;
  if (input.refType != null && input.refType !== '') {
    if (!isDelegationRefType(input.refType)) return { ok: false, message: `未知适用范围类型：${String(input.refType)}` };
    refType = input.refType;
    refId = posInt(input.refId);
    if (refId == null) return { ok: false, message: `${refType === 'customer' ? '客户' : '适用范围'}编号需为正整数` };
  }
  if (input.matter === 'send_auth' && refType !== 'customer') return { ok: false, message: '越归属发件授权必须指定客户编号（否则等于开放任意越权发件）' };
  if (input.matter === 'deal_confirm' && refType !== null) {
    refType = null;
    refId = null;
  }

  let until: Date | null = null;
  const rawUntil = (input.until ?? '').toString().trim();
  if (rawUntil) {
    const d = new Date(rawUntil);
    if (Number.isNaN(d.getTime())) return { ok: false, message: `有效期不是合法日期：${rawUntil}` };
    // 只比日期部分：填当天仍算有效（当日收工前可发）
    if (d.getFullYear() < now.getFullYear() || (d.getFullYear() === now.getFullYear() && d.getMonth() < now.getMonth()) || (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() < now.getDate())) {
      return { ok: false, message: '有效期早于今天：过期委托无法生效，请填当天或之后' };
    }
    until = d;
  }

  return { ok: true, value: { matter: input.matter, delegatorId, delegateeId, refType, refId, reason, until } };
}

/**
 * 生效判定：未撤销 + 已到起点 + 未过期（until_at 为 NULL 表示长期，慎用）。
 * 发件门禁与成交确认兜底共用同一判据，避免两处口径漂移。
 */
export function isDelegationEffective(d: { status?: string | null; startsAt?: Date | string | null; untilAt?: Date | string | null }, now: Date = new Date()): boolean {
  if ((d.status ?? 'active') !== 'active') return false;
  if (d.startsAt != null && new Date(d.startsAt).getTime() > now.getTime()) return false;
  if (d.untilAt != null && new Date(d.untilAt).getTime() <= now.getTime()) return false;
  return true;
}

/** 列表展示态：revoked 已撤销 / expired 已过期 / active 有效（含长期）。 */
export function delegationStatus(d: { status?: string | null; untilAt?: Date | string | null }, now: Date = new Date()): 'active' | 'expired' | 'revoked' {
  if ((d.status ?? 'active') !== 'active') return 'revoked';
  if (d.untilAt != null && new Date(d.untilAt).getTime() <= now.getTime()) return 'expired';
  return 'active';
}

// 审批与委托规则（M6-09）纯逻辑：事项台账的行类型值域、添加/登记校验、委托状态与「委托状态」列推导。
// 唯一职责：把「哪些事项要审批/会签、某事项谁委托给谁」这条定义层判定收在一处（可 100% 单测）；
//   数据落库与账号/事项存在性核对在 apps/icap-api/src/approval，列表展示组装（deleg_text/state）在服务层。
// 口径（2026-12-21 用户定）：所有审批、会签项人员均可委托，事项不写死；未设委托的审批行委托状态显示「—」。
// 业务域禁止裸自然时间常量（见 eslint no-raw-time-constants）：本模块只吃调用方传入的 now。

/** 行类型值域（与迁移 0070 的 chk_ai_kind 同集合；扩展须三处同步：DB CHECK、此处、前端 optionLabels）。 */
export const APPROVAL_KINDS = ['approval', 'countersign', 'delegation'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export function isApprovalKind(v: unknown): v is ApprovalKind {
  return typeof v === 'string' && (APPROVAL_KINDS as readonly string[]).includes(v);
}

/** 添加事项 / 登记委托入参（前端弹窗字段；id 一律为 icap_user(id) 或 approval_item(id)，允许字符串数字）。 */
export interface ApprovalItemInput {
  kind: string;
  name?: string | null;
  triggerDesc?: string | null;
  chainDesc?: string | null;
  execNote?: string | null;
  note?: string | null;
  enabled?: boolean | null;
  targetItemId?: unknown;
  delegatorId?: unknown;
  delegateeId?: unknown;
  reason?: string | null;
  until?: string | null;
}

export interface ValidatedApprovalItem {
  kind: ApprovalKind;
  /** 委托行留空串：事项名由服务层按锚定事项自动命名（用户不可手填，保证台账名与事项一致）。 */
  name: string;
  triggerDesc: string | null;
  chainDesc: string | null;
  execNote: string | null;
  note: string | null;
  enabled: boolean;
  targetItemId: number | null;
  delegatorId: number | null;
  delegateeId: number | null;
  reason: string | null;
  until: Date | null;
}

/** 正整数编号解析（允许字符串数字，与表单回传一致）。 */
function posInt(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function trimOrNull(v: unknown): string | null {
  const s = (v ?? '').toString().trim();
  return s === '' ? null : s;
}

/**
 * 有效期解析：只比日期部分，填当天仍算有效（与委托登记同口径）。
 * allowPast=true（修改场景）不做「早于今天」拦截——已过期行允许改回去，但保存时若仍过期则展示态即为已过期。
 */
export function parseUntilDate(raw: unknown, now: Date = new Date(), allowPast = false): { ok: true; value: Date | null } | { ok: false; message: string } {
  const s = (raw ?? '').toString().trim();
  if (!s) return { ok: true, value: null };
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return { ok: false, message: `有效期不是合法日期：${s}` };
  if (!allowPast) {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (d.getTime() < today.getTime()) return { ok: false, message: '有效期早于今天：过期委托无法生效，请填当天或之后' };
  }
  return { ok: true, value: d };
}

/**
 * 添加校验：返回可直接落库的规整值，或拒绝原因（前端 400 提示中文）。
 * 纪律：审批/会签行必填事项名（≤128 字符）且一律清空委托字段（DB chk_ai_plain 同口径）；
 *       委托行必须锚定事项 + 委托人 + 受托人 + 原因齐全，自委托一律拒绝，有效期按 parseUntilDate 严格档。
 */
export function validateApprovalItem(input: ApprovalItemInput, now: Date = new Date()): { ok: true; value: ValidatedApprovalItem } | { ok: false; message: string } {
  if (!isApprovalKind(input.kind)) return { ok: false, message: `未知事项类型：${String(input.kind ?? '（空）')}` };

  const enabled = input.enabled !== false;

  if (input.kind !== 'delegation') {
    const name = trimOrNull(input.name);
    if (!name) return { ok: false, message: '事项名称必填（同一类型内不可重名）' };
    if (name.length > 128) return { ok: false, message: '事项名称过长（≤128 字）' };
    return {
      ok: true,
      value: {
        kind: input.kind,
        name,
        triggerDesc: trimOrNull(input.triggerDesc),
        chainDesc: trimOrNull(input.chainDesc),
        execNote: trimOrNull(input.execNote),
        note: trimOrNull(input.note),
        enabled,
        targetItemId: null,
        delegatorId: null,
        delegateeId: null,
        reason: null,
        until: null,
      },
    };
  }

  const targetItemId = posInt(input.targetItemId);
  if (targetItemId == null) return { ok: false, message: '请选择被委托的审批 / 会签事项' };
  const delegatorId = posInt(input.delegatorId);
  if (delegatorId == null) return { ok: false, message: '委托人需为有效的系统账号编号' };
  const delegateeId = posInt(input.delegateeId);
  if (delegateeId == null) return { ok: false, message: '受托人需为有效的系统账号编号' };
  if (delegateeId === delegatorId) return { ok: false, message: '受托人不得为委托人本人（自委托会绕过分权制衡）' };
  const reason = trimOrNull(input.reason);
  if (!reason) return { ok: false, message: '委托原因必填（休假交接 / 协作代跟等，全程留痕）' };
  const until = parseUntilDate(input.until, now);
  if (!until.ok) return until;
  if (trimOrNull(input.name)) return { ok: false, message: '委托行名称由所锚定事项自动生成，无需填写' };

  return {
    ok: true,
    value: {
      kind: 'delegation',
      name: '',
      triggerDesc: null,
      chainDesc: null,
      execNote: null,
      note: trimOrNull(input.note),
      enabled,
      targetItemId,
      delegatorId,
      delegateeId,
      reason,
      until: until.value,
    },
  };
}

/** 委托行展示态：revoked 已撤销（enabled=false）/ expired 已过期 / active 生效中（含长期）。与 event_delegation 同三分法。 */
export function delegationState(row: { enabled?: boolean | null; untilAt?: Date | string | null }, now: Date = new Date()): 'active' | 'expired' | 'revoked' {
  if (row.enabled === false) return 'revoked';
  if (row.untilAt != null && new Date(row.untilAt).getTime() <= now.getTime()) return 'expired';
  return 'active';
}

/** 审批/会签行的「委托状态」列：生效中的受托人姓名并集，无委托显示「—」（用户 2026-12-21 定）。 */
export function approvalDelegText(activeDelegateeNames: string[]): string {
  const names = activeDelegateeNames.filter((n) => n !== '');
  return names.length === 0 ? '—' : `已委托：${[...new Set(names)].join('、')}`;
}

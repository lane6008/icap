// 职能会签标签 / 受托确认人 纯逻辑（WP-09 / M5、PRD 3.3 会签口径、M3-03-07）。
// duty_tag ∈ {finance, legal, tech}（可空）：仅节点属性，不授予数据可见范围；授予/撤销仅 system_admin。
// 缺职能会签人自动升级 sales_manager→gm（gm 即归属人时 owner），并留"缺职能会签人"告警。
export const DUTY_TAGS = ['finance', 'legal', 'tech'] as const;
export type DutyTag = (typeof DUTY_TAGS)[number];

export function isValidDutyTag(tag: unknown): tag is DutyTag {
  return typeof tag === 'string' && (DUTY_TAGS as readonly string[]).includes(tag);
}

/** duty_tag 授予/撤销仅 system_admin 可写（判定式能力之外的额外职能约束，纵深防御）。 */
export function canManageDutyTag(userRoles: string[]): boolean {
  return userRoles.includes('system_admin');
}

export interface DutyUser {
  personId: number;
  roles: string[];
  dutyTag: DutyTag | null;
}

export type NodeKind = 'supervisor' | 'countersign';

export interface CountersignResult {
  assigneePersonIds: number[];
  escalated: boolean;
  escalateTo?: 'sales_manager' | 'gm' | 'owner';
  reason: string;
}

/**
 * 按 duty_tag 为会签节点派单：命中同标签的候选人；无人则升级 sales_manager→gm→owner（标记 escalated + 告警理由）。
 * 仅"缺该 duty_tag 人"才升级；有候选人时不升级。
 */
export function assignCountersign(candidates: DutyUser[], tag: DutyTag, escalators: { salesManager?: DutyUser; gm?: DutyUser; owner?: DutyUser } = {}): CountersignResult {
  const matched = candidates.filter((c) => c.dutyTag === tag).map((c) => c.personId);
  if (matched.length > 0) {
    return { assigneePersonIds: matched, escalated: false, reason: `duty_tag=${tag} 命中 ${matched.length} 人` };
  }
  const esc: 'sales_manager' | 'gm' | 'owner' = escalators.owner ? 'owner' : escalators.gm ? 'gm' : 'sales_manager';
  const target = escalators.owner?.personId ?? escalators.gm?.personId ?? escalators.salesManager?.personId;
  return {
    assigneePersonIds: target ? [target] : [],
    escalated: true,
    escalateTo: esc,
    reason: `缺 ${tag} 职能会签人 → 升级 ${esc}（告警留痕）`,
  };
}

/**
 * 受托确认人有效性（owner 层级树根、无上级时的成交确认兜底）：
 * 须角色=owner、delegated_confirmer ≠ 本人、且受托人已登记。未登记 → 应用层拒绝相关确认。
 */
export function isDelegatedConfirmerValid(input: { role: string; selfPersonId: number; delegatedConfirmerId: number | null }): { ok: boolean; reason: string } {
  if (input.role !== 'owner') return { ok: false, reason: '仅 owner（无上级）需登记受托确认人' };
  if (input.delegatedConfirmerId == null) return { ok: false, reason: '未登记受托确认人，确认动作应被拒绝并告警' };
  if (input.delegatedConfirmerId === input.selfPersonId) return { ok: false, reason: '受托确认人不得为本人（避免自确认）' };
  return { ok: true, reason: '受托确认人已登记且非本人' };
}

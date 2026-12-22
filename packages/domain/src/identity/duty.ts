// 受托确认人 / 审批节点类型 纯逻辑（WP-09 / M5、M3-05）。
// 注：原「职能会签标签 duty_tag（finance/legal/tech）派单」已于报价审批模型重构中整体移除
//   （迁移 0059）；会签改为按产品类型驱动 + quotation_signer 指定账号，见 quotation/approval.ts。
export type NodeKind = 'supervisor' | 'countersign';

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

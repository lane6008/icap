// 数据快照 + 批量阈值审批 + 整轮回滚（WP-14 / M8-06 事后恢复第四道防线）。
// 高危批量动作：软删除（可恢复）+ 超过批量阈值须经审批方可执行 + 生成任务级快照支持整轮回滚。
// 纯确定性、可 100% 单测；实际快照行落 data_snapshot 表由 api guardrail 服务负责。

export type SnapshotStatus = 'pending_approval' | 'committed' | 'rolling_back' | 'rolled_back' | 'expired' | 'rejected';

export interface BatchEvalInput {
  count: number; // 受影响行数
  destructive: boolean; // 删除/覆盖类
  threshold: number; // 批量审批阈值（来自 riskgate.batchApprovalThreshold）
}

export interface BatchEvalResult {
  requiresApproval: boolean;
  softDelete: boolean;
  reason: string;
}

/** 批量门：破坏性且超阈值 → 需审批 + 强制软删除（整轮可回滚）。 */
export function evaluateBatchAction(input: BatchEvalInput): BatchEvalResult {
  const over = input.count > input.threshold;
  const requiresApproval = input.destructive && over;
  return {
    requiresApproval,
    softDelete: input.destructive, // 破坏性一律软删除（不物理删）
    reason: requiresApproval
      ? `批量 ${input.count} 行 > 阈值 ${input.threshold} → 需审批 + 快照整轮回滚`
      : input.destructive
        ? `破坏性 ${input.count} 行：软删除留快照（未超阈值免审批）`
        : '非破坏性批量操作',
  };
}

export interface SnapshotRecord {
  id: number;
  scope: string;
  actorId: number;
  affectedCount: number;
  status: SnapshotStatus;
}

const SNAPSHOT_TRANSITIONS: Record<SnapshotStatus, SnapshotStatus[]> = {
  pending_approval: ['committed', 'rejected'],
  committed: ['rolling_back', 'expired'],
  rolling_back: ['rolled_back'],
  rolled_back: [],
  rejected: [],
  expired: [],
};

export function canSnapshotTransition(from: SnapshotStatus, to: SnapshotStatus): boolean {
  return SNAPSHOT_TRANSITIONS[from].includes(to);
}

/** 回滚前置：仅 committed 快照可发起整轮回滚。 */
export function canRollback(status: SnapshotStatus): boolean {
  return status === 'committed';
}

/** 审批放行：pending_approval → committed（审批通过后批量写方可落地）。 */
export function approveSnapshot(status: SnapshotStatus): { ok: boolean; next: SnapshotStatus; reason: string } {
  if (status === 'committed') return { ok: true, next: 'committed', reason: '已生效（幂等）' };
  if (canSnapshotTransition(status, 'committed')) return { ok: true, next: 'committed', reason: '审批通过，批量动作落地' };
  return { ok: false, next: status, reason: `${status} 不可审批放行` };
}

-- ============================================================================
-- Migration 0029 — 归属操作人（M2-01 有效询盘「分派人」列 / WP-06）
-- 背景：ownership 只记 owner_source（assign/claim/manual/recycle/inherited），
--   人工改派/释放的执行者从未落库，导致列表无法区分「AI 分派」与「某位人员分派」。
-- 方案：新增可空列 actor_user_id（→icap_user.id，逻辑引用不加 FK，与全库口径一致）；
--   NULL = 由智能体/系统作业执行（自动分派、超期回收、离职移交）。
-- 运行身份：属主。幂等。向后兼容（仅加可空列，不改既有读写）。
-- ============================================================================

ALTER TABLE ownership ADD COLUMN IF NOT EXISTS actor_user_id bigint;

COMMENT ON COLUMN ownership.actor_user_id IS
  '执行本次归属变更的用户（→icap_user.id，逻辑引用）；NULL=智能体/系统自动（分派、回收、移交）';

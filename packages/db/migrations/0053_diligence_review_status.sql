-- ============================================================================
-- Migration 0053 — 背调审核状态机补全：新增「不通过 / 上级审核中」两态（M3-01-03）
-- 口径（2026-12-16 用户裁定）：
--   * 原三态（pending / approved / overridden）下，报告一旦 approved 唯一出口就是 overridden，
--     页面按钮只能叫「改判放行」——词不达意，且缺两个真实业务结论：判为不通过、自己拿不准提交上级。
--   * 现收口为统一「改判」动作，四种结论与落库状态一对一：
--       通过（确认可开发）→ approved    放行主动触达；红线报告不可选（fail-closed）
--       不通过（不可开发）→ rejected    拦主动触达；不改漏斗阶段（结果值落「S4背调未通过」）
--       提交上级审核      → escalated   落 review_queue 的 escalate_leader 待处理（≤4 工作小时）
--       人工放行（解除红线）→ overridden 仅红线报告：解除首响挂起、允许阶段推进，主动触达门仍拦
--   * 本迁移只放宽枚举 CHECK（expand-only，不动历史行、不删旧值），状态机迁移合法性由
--     @icap/domain 的 REVIEW_TRANSITIONS 判定（纯函数、可单测），DB 不做二次约束。
--   * 上级审核复用既有升级通道：review_queue.chk_rq_type 自 0039 起已含 escalate_leader /
--     escalate_admin，workbench.escalate() 可直接落单，故本迁移不涉及 review_queue。
-- 运行身份：属主（DATABASE_URL_OWNER）。幂等（DROP IF EXISTS + ADD，可重复执行）。
-- ============================================================================

-- 1) 审核状态枚举放宽：新增 rejected / escalated ---------------------------------
ALTER TABLE background_report DROP CONSTRAINT IF EXISTS chk_br_review;
ALTER TABLE background_report ADD CONSTRAINT chk_br_review CHECK (review_status IN
  ('pending', 'approved', 'rejected', 'escalated', 'overridden'));

-- 2) 待人工处理队列索引：escalated 与 pending 同属「等人判」，一并纳入部分索引 -------
--    （原 idx_br_pending 只覆盖 pending，背调页/上级队列按状态筛时走不到索引）
CREATE INDEX IF NOT EXISTS idx_br_open_review ON background_report (org_id, review_status, created_at)
  WHERE review_status IN ('pending', 'escalated');

-- 3) 注释同步（口径写在库内，避免只看 DB 的人误用旧三态）----------------------------
COMMENT ON COLUMN background_report.review_status IS
  '审核状态（DB CHECK 限枚举）：pending 待确认 / approved 通过·确认可开发 / rejected 不通过·不可开发 / escalated 提交上级审核待判定 / overridden 人工放行·解除红线。统一「改判」动作写入，迁移合法性由 @icap/domain REVIEW_TRANSITIONS 判定；红线报告不可判为 approved（须 overridden 放行或 rejected）';

COMMENT ON COLUMN background_report.review_reason IS
  '改判/放行/提交上级的理由留痕（所有人工结论必填，不写理由即视为未留痕）；原始判定与历史结论不被覆写，审计另落 agent_audit_event';

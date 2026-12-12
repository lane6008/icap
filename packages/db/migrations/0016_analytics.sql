-- ============================================================================
-- Migration 0016 — 基础 BI 看板（WP-15 / M4-01/02/03、PRD 9.1）
-- 纪律：不新增第二套"触达/活动"事实表——物化视图仅从既有事实源（inquiry/funnel_event）派生聚合，
--   销售类指标（首响达标/3 次跟进/成交周期/赢单率）由 api 层从 inquiry_draft + inquiry + quotation 实时派生。
-- mv_funnel_stage：S1–S8/lost 各阶段存量（含唯一索引支持 REFRESH ... CONCURRENTLY，看板延迟 ≤5 分钟）。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 漏斗阶段存量物化视图（派生聚合，非事实表）--------------------------------
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_funnel_stage AS
SELECT
  org_id,
  funnel_stage          AS stage,
  count(*)::int         AS stock,
  min(created_at)       AS first_at,
  max(stage_entered_at) AS last_entered_at
FROM inquiry
WHERE deleted_at IS NULL
GROUP BY org_id, funnel_stage;

-- CONCURRENTLY 刷新需唯一索引
CREATE UNIQUE INDEX IF NOT EXISTS uq_mv_funnel_stage ON mv_funnel_stage (org_id, stage);
CREATE INDEX IF NOT EXISTS idx_mv_funnel_stage_org ON mv_funnel_stage (org_id);

-- 2) 授权（只读；刷新由属主/调度任务执行）------------------------------------
DO $$
BEGIN
  EXECUTE 'GRANT SELECT ON mv_funnel_stage TO icap_app';
END $$;

-- 3) 能力种子：分析看板读取（销售管理层 + 治理层，按 scope）------------------
--   dashboard:view 已在 0002 授 sales_manager/gm/owner；此处补细粒度 analytics:view/refresh。
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'sales_supervisor', 'analytics:view',   'allow', 'team'),
  (1, 'sales_manager',    'analytics:view',   'allow', 'department'),
  (1, 'marketing_manager','analytics:view',   'allow', 'company'),
  (1, 'gm',               'analytics:view',   'allow', 'company'),
  (1, 'owner',            'analytics:view',   'allow', 'company'),
  (1, 'system_admin',     'analytics:refresh','allow', 'company'), -- 物化视图刷新为技术维护，不含业务内容读权
  (1, 'sales_rep',        'analytics:view',   'deny',  'self')     -- 护栏：销售专员不读全局看板（deny 优先）
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

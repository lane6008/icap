-- ============================================================================
-- Migration 0009 — 人员/客户主数据补齐（WP-09 / M5-01/02/03）
-- icap_user 增列：duty_tag（职能会签标签 finance/legal/tech）、delegated_confirmer_id（owner 受托确认人）。
--   （业务层级 super_id 已在 0002b 以 manager_user_id 落地，闭包 build_user_closure 依赖它。）
-- 能力种子：identity:* / customer:import / customer:merge。duty_tag/delegate 授予仅 system_admin（应用层守卫 + 本能力）。
-- 运行身份：属主。幂等。
-- ============================================================================

ALTER TABLE icap_user
  ADD COLUMN IF NOT EXISTS duty_tag varchar(16),
  ADD COLUMN IF NOT EXISTS delegated_confirmer_id bigint REFERENCES icap_user(id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_user_duty_tag') THEN
    ALTER TABLE icap_user ADD CONSTRAINT chk_user_duty_tag CHECK (duty_tag IS NULL OR duty_tag IN ('finance','legal','tech'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_user_duty_tag ON icap_user (org_id, duty_tag) WHERE duty_tag IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_user_manager_col ON icap_user (org_id, manager_user_id) WHERE deleted_at IS NULL;

-- 能力种子
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'system_admin',      'identity:user:manage',   'allow', 'company'),
  (1, 'system_admin',      'identity:duty_tag:manage','allow', 'company'),
  (1, 'system_admin',      'identity:delegate:manage','allow', 'company'),
  (1, 'marketing_manager', 'identity:stats:view',    'allow', 'company'),
  (1, 'sales_manager',     'identity:stats:view',    'allow', 'department'),
  (1, 'sales_supervisor',  'identity:stats:view',    'allow', 'team'),
  (1, 'system_admin',      'identity:stats:view',    'allow', 'company'),
  (1, 'ops_specialist',    'customer:import',        'allow', 'company'),
  (1, 'marketing_manager', 'customer:import',        'allow', 'company'),
  (1, 'sales_manager',     'customer:import',        'allow', 'department'),
  (1, 'system_admin',      'customer:merge',         'allow', 'company'),
  (1, 'marketing_manager', 'customer:merge',         'allow', 'company'),
  (1, 'ops_specialist',    'customer:merge',         'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

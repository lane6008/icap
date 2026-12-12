-- ============================================================================
-- Migration 0002 — 身份与权限族（M-01 / WP-02，PDP D3.1、PRD 3.3）
-- 9 表：icap_user / icap_role / icap_user_role / icap_role_permission /
--       icap_session / icap_password_reset / icap_password_history /
--       icap_setting / icap_user_closure
-- 运行身份：属主（postgres）。含 RLS、updated_at 触发器、角色与权限矩阵种子。
-- 说明：person/department 为人事只读源；icap_user.person_id 引用 person(id)。
--       口令哈希由应用层 Argon2id 生成，用户初始账号经 bootstrap 脚本创建，不在迁移内。
-- ============================================================================

-- 1) 用户 ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS icap_user (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id              int          NOT NULL DEFAULT 1,
  person_id           int,                              -- 人事只读关联（person 无 PK，逻辑引用不加 FK）
  username            varchar(64)  NOT NULL,
  display_name        varchar(64)  NOT NULL,
  email               varchar(120),
  phone               varchar(32),
  password_hash       text         NOT NULL,
  hash_algo           varchar(16)  NOT NULL DEFAULT 'argon2id', -- 版本化，便于平滑升级
  pwd_updated_at      timestamptz  NOT NULL DEFAULT now(),
  must_change_password boolean     NOT NULL DEFAULT true,        -- 首登强制改密不可跳过
  failed_attempts     int          NOT NULL DEFAULT 0,
  locked_until        timestamptz,
  last_login_at       timestamptz,
  status              varchar(16)  NOT NULL DEFAULT 'active',     -- active/disabled/resigned
  feishu_open_id      varchar(64),
  created_at          timestamptz  NOT NULL DEFAULT now(),
  updated_at          timestamptz  NOT NULL DEFAULT now(),
  deleted_at          timestamptz,
  CONSTRAINT uq_icap_user_username UNIQUE (org_id, username)
);
CREATE TRIGGER trg_icap_user_updated BEFORE UPDATE ON icap_user
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2) 角色 ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS icap_role (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id      int         NOT NULL DEFAULT 1,
  code        varchar(32) NOT NULL,
  name        varchar(64) NOT NULL,
  description text,
  is_system   boolean     NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_icap_role_code UNIQUE (org_id, code),
  CONSTRAINT uq_icap_role_code_only UNIQUE (code)  -- 供 role_code 单列 FK 引用（内部单组织）
);
CREATE TRIGGER trg_icap_role_updated BEFORE UPDATE ON icap_role
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3) 用户-角色 -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS icap_user_role (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id     int        NOT NULL DEFAULT 1,
  user_id    bigint     NOT NULL REFERENCES icap_user(id) ON DELETE CASCADE,
  role_code  varchar(32) NOT NULL REFERENCES icap_role(code),
  granted_by bigint      REFERENCES icap_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_user_role UNIQUE (org_id, user_id, role_code)
);

-- 4) 角色-权限（capability × effect × scope）---------------------------
CREATE TABLE IF NOT EXISTS icap_role_permission (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id     int         NOT NULL DEFAULT 1,
  role_code  varchar(32) NOT NULL REFERENCES icap_role(code),
  capability varchar(64) NOT NULL,          -- 如 inquiry:view / quotation:approve
  effect     varchar(8)  NOT NULL,          -- allow / deny（deny 优先）
  scope      varchar(16) NOT NULL,          -- self / team / department / company
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_role_perm UNIQUE (org_id, role_code, capability),
  CONSTRAINT chk_effect CHECK (effect IN ('allow','deny')),
  CONSTRAINT chk_scope  CHECK (scope IN ('self','team','department','company'))
);
CREATE TRIGGER trg_icap_role_perm_updated BEFORE UPDATE ON icap_role_permission
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 5) 会话（双超时：空闲 30min / 绝对 12h；单点踢旧）--------------------
CREATE TABLE IF NOT EXISTS icap_session (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id         int         NOT NULL DEFAULT 1,
  user_id        bigint      NOT NULL REFERENCES icap_user(id) ON DELETE CASCADE,
  token_hash     text        NOT NULL,       -- 会话令牌哈希，不落明文
  ip             inet,
  user_agent     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,       -- 绝对上限 12h
  revoked_at     timestamptz
);
CREATE INDEX IF NOT EXISTS idx_session_user ON icap_session (user_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_session_token ON icap_session (token_hash);

-- 6) 密码重置（临时密码 24h、一次性）------------------------------------
CREATE TABLE IF NOT EXISTS icap_password_reset (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id     int         NOT NULL DEFAULT 1,
  user_id    bigint      NOT NULL REFERENCES icap_user(id) ON DELETE CASCADE,
  token_hash text        NOT NULL,
  temp_hash  text,                           -- 管理员重置产生的临时密码哈希
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_reset_user ON icap_password_reset (user_id);

-- 7) 密码历史（不得复用最近 5 条）---------------------------------------
CREATE TABLE IF NOT EXISTS icap_password_history (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        int        NOT NULL DEFAULT 1,
  user_id       bigint     NOT NULL REFERENCES icap_user(id) ON DELETE CASCADE,
  password_hash text       NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pwdhist_user ON icap_password_history (user_id, created_at DESC);

-- 8) 系统设置（M8：弱口令字典版本、锁定阈值、SLA 默认等键值）------------
CREATE TABLE IF NOT EXISTS icap_setting (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id     int         NOT NULL DEFAULT 1,
  key        varchar(64) NOT NULL,
  value      jsonb       NOT NULL,
  updated_by bigint      REFERENCES icap_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_setting_key UNIQUE (org_id, key)
);
CREATE TRIGGER trg_icap_setting_updated BEFORE UPDATE ON icap_setting
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 9) 用户范围闭包（下级展开；环保护、深度≤16；变更后 5min 重建，WP-02A）
CREATE TABLE IF NOT EXISTS icap_user_closure (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id      int     NOT NULL DEFAULT 1,
  user_id     bigint  NOT NULL REFERENCES icap_user(id) ON DELETE CASCADE,
  ancestor_id bigint  NOT NULL REFERENCES icap_user(id) ON DELETE CASCADE,
  depth       int     NOT NULL CHECK (depth >= 0 AND depth <= 16),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_closure UNIQUE (org_id, user_id, ancestor_id)
);
CREATE INDEX IF NOT EXISTS idx_closure_ancestor ON icap_user_closure (ancestor_id);

-- ============================================================================
-- 角色种子（9 角色，owner/gm 分设 + system_admin）
-- ============================================================================
INSERT INTO icap_role (org_id, code, name, description) VALUES
  (1, 'owner',            '老板/股东',   '全局视角与授权，赢单代确认人来源'),
  (1, 'gm',               '总经理',      '全局经营视角、最高业务审批、敏感操作'),
  (1, 'system_admin',     '系统管理员',  '系统设置/角色权限/职责标签/Agent 策略，不含业务私海内容'),
  (1, 'ops_specialist',   '运营专员',    '知识维护/数据导入/渠道配置执行'),
  (1, 'ops_supervisor',   '运营主管',    '知识验证/规则校准/审核'),
  (1, 'marketing_manager','市场经理',    '询盘合格/分派/渠道与规则'),
  (1, 'sales_rep',        '销售专员',    '自私海跟进、首响、报价、赢单发起'),
  (1, 'sales_supervisor', '销售主管',    '团队范围、折扣审批、首响兜底'),
  (1, 'sales_manager',    '销售经理',    '部门范围审批与看板')
ON CONFLICT (org_id, code) DO NOTHING;

-- ============================================================================
-- 权限矩阵基线（初始默认，随 M8-04 校准；deny 优先由判定式保证）
-- ============================================================================
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  -- 销售专员
  (1,'sales_rep','inquiry:view','allow','self'),
  (1,'sales_rep','inquiry:edit','allow','self'),
  (1,'sales_rep','draft:create','allow','self'),
  (1,'sales_rep','draft:approve','allow','self'),
  (1,'sales_rep','message:send','allow','self'),
  (1,'sales_rep','quotation:view','allow','self'),
  (1,'sales_rep','quotation:create','allow','self'),
  (1,'sales_rep','background:view','allow','self'),
  (1,'sales_rep','won:confirm','deny','self'),          -- 赢单需严格上级验证，不得自确认
  -- 销售主管
  (1,'sales_supervisor','inquiry:view','allow','team'),
  (1,'sales_supervisor','quotation:approve','allow','team'),
  (1,'sales_supervisor','won:confirm','allow','team'),
  (1,'sales_supervisor','draft:approve','allow','team'),
  -- 销售经理
  (1,'sales_manager','inquiry:view','allow','department'),
  (1,'sales_manager','quotation:approve','allow','department'),
  (1,'sales_manager','dashboard:view','allow','department'),
  -- 市场经理
  (1,'marketing_manager','inquiry:qualify','allow','company'),
  (1,'marketing_manager','inquiry:assign','allow','company'),
  (1,'marketing_manager','inquiry:view','allow','company'),
  (1,'marketing_manager','channel:edit','allow','company'),
  (1,'marketing_manager','rule:edit','allow','company'),
  -- 运营
  (1,'ops_specialist','knowledge:view','allow','company'),
  (1,'ops_specialist','knowledge:edit','allow','company'),
  (1,'ops_specialist','data:import','allow','company'),
  (1,'ops_supervisor','knowledge:verify','allow','company'),
  (1,'ops_supervisor','review:approve','allow','company'),
  -- gm / owner 全局
  (1,'gm','dashboard:view','allow','company'),
  (1,'gm','inquiry:view','allow','company'),
  (1,'gm','quotation:approve','allow','company'),
  (1,'gm','won:confirm','allow','company'),
  (1,'owner','dashboard:view','allow','company'),
  (1,'owner','inquiry:view','allow','company'),
  (1,'owner','won:confirm','allow','company'),
  -- system_admin：系统域，业务私海内容默认不可见
  (1,'system_admin','user:edit','allow','company'),
  (1,'system_admin','role:edit','allow','company'),
  (1,'system_admin','duty_tag:edit','allow','company'),
  (1,'system_admin','agent_policy:edit','allow','company'),
  (1,'system_admin','audit:view','allow','company'),
  (1,'system_admin','setting:edit','allow','company'),
  (1,'system_admin','customer:view','allow','company'),
  (1,'system_admin','inquiry:view','allow','company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- ============================================================================
-- 系统设置默认值
-- ============================================================================
INSERT INTO icap_setting (org_id, key, value) VALUES
  (1, 'login.guard',      '{"maxFailedAttempts":5,"lockMinutes":15,"idleTimeoutMin":30,"absoluteTimeoutHours":12}'),
  (1, 'password.policy',  '{"minLength":10,"rejectDict":true,"rejectRecentHistory":5,"tempPasswordLength":12,"tempPasswordTtlHours":24}'),
  (1, 'org.default',      '{"orgId":1,"timezone":"Asia/Shanghai"}')
ON CONFLICT (org_id, key) DO NOTHING;

-- ============================================================================
-- 授权与 RLS（仅对 ICAP 自建表放开写；person/department 保持只读）
-- ============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'icap_user','icap_role','icap_user_role','icap_role_permission','icap_session',
    'icap_password_reset','icap_password_history','icap_setting','icap_user_closure'
  ] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO icap_app', t);
  END LOOP;
END $$;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO icap_app;

ALTER TABLE icap_user           ENABLE ROW LEVEL SECURITY;
ALTER TABLE icap_role           ENABLE ROW LEVEL SECURITY;
ALTER TABLE icap_user_role      ENABLE ROW LEVEL SECURITY;
ALTER TABLE icap_role_permission ENABLE ROW LEVEL SECURITY;
ALTER TABLE icap_session        ENABLE ROW LEVEL SECURITY;
ALTER TABLE icap_password_reset ENABLE ROW LEVEL SECURITY;
ALTER TABLE icap_password_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE icap_setting        ENABLE ROW LEVEL SECURITY;
ALTER TABLE icap_user_closure   ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'icap_user','icap_role','icap_user_role','icap_role_permission','icap_session',
    'icap_password_reset','icap_password_history','icap_setting','icap_user_closure'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY org_isolation ON %I USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id())',
      t
    );
  END LOOP;
END $$;

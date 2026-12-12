-- ============================================================================
-- Migration 0021 — 字段含义注释（身份与权限族）
-- 覆盖：icap_user / icap_role / icap_user_role / icap_role_permission /
--       icap_session / icap_password_reset / icap_password_history / icap_setting /
--       icap_user_closure / icap_verify_challenge / icap_schema_migrations
-- 纪律：只写 COMMENT ON，不改结构、不改数据；col 为空串表示表级注释；
--       列存在性经 pg_attribute 校验，缺失列跳过并 NOTICE，不会中断迁移。
-- 运行身份：属主（DATABASE_URL_OWNER）。幂等（重复执行仅覆盖同名注释）。
-- ============================================================================

DO $$
DECLARE
  r        record;
  n_table  int := 0;
  n_column int := 0;
  n_skip   int := 0;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      -- ---------------------------------------------------------------- icap_user
      ('icap_user', '', 'ICAP 自建用户主表：认证、状态、职责标签与汇报层级的唯一落点；人事信息经 person_id 只读引用 person，本表不由 HR 维护'),
      ('icap_user', 'id', '用户主键（自增 IDENTITY）；icap_user_role.user_id、icap_session.user_id、审计 actor_id 等均引用此值'),
      ('icap_user', 'org_id', '组织隔离键，内部单组织恒为 1；配合行级安全策略 org_isolation 过滤'),
      ('icap_user', 'person_id', '指向 person(id) 的逻辑引用（person 无主键故不加 FK 约束）；用于取姓名、部门、class 职级，可为 NULL（如通用演示号）'),
      ('icap_user', 'username', '登录账号；(org_id, username) 全表唯一，软删记录同样占位'),
      ('icap_user', 'display_name', '界面显示名，通常取 person.real_name'),
      ('icap_user', 'email', '邮箱，用于找回密码与通知投递；无唯一约束'),
      ('icap_user', 'phone', '电话/手机号'),
      ('icap_user', 'password_hash', 'Argon2id 口令哈希（应用层生成）；明文口令不落库、不进日志、不进审计、任何接口不回显'),
      ('icap_user', 'hash_algo', '哈希算法版本标识，默认 argon2id，便于后续平滑切换算法'),
      ('icap_user', 'pwd_updated_at', '口令最近一次变更时间；临时密码时效与改密策略判定基准'),
      ('icap_user', 'must_change_password', 'true 表示下次登录必须先改密（初始口令或管理员重置后置为 true，首登强制改密不可跳过）'),
      ('icap_user', 'failed_attempts', '连续登录失败次数，达到 login.guard.maxFailedAttempts（默认 5）即触发锁定'),
      ('icap_user', 'locked_until', '锁定至该时刻；NULL 或已过期表示未锁定'),
      ('icap_user', 'last_login_at', '最近一次登录成功时间'),
      ('icap_user', 'status', '账号状态：active 正常 / disabled 停用 / resigned 离职；停用与重置即时失效，历史归属保留'),
      ('icap_user', 'feishu_open_id', '飞书企业用户 open_id，与 ICAP 用户一一对应；用于机器人私聊直发临时密码与二次因子验证码'),
      ('icap_user', 'created_at', '账号创建时间'),
      ('icap_user', 'updated_at', '最近更新时间（触发器 trg_icap_user_updated 自动维护）'),
      ('icap_user', 'deleted_at', '软删时间；NULL 表示在册。查询惯例为 deleted_at IS NULL'),
      ('icap_user', 'manager_user_id', '指向 icap_user(id) 的业务汇报上级（自引用）；build_user_closure() 沿此列递归展开下级，支撑 team/department 数据范围'),
      ('icap_user', 'duty_tag', '职能会签标签：finance / legal / tech，报价审批的 countersign 节点按此派单；NULL 表示非职能人员（DB CHECK 限三值）'),
      ('icap_user', 'delegated_confirmer_id', '指向 icap_user(id) 的受托确认人；本人不在时由其代行赢单代确认，NULL 表示未委托'),

      -- ---------------------------------------------------------------- icap_role
      ('icap_role', '', 'RBAC 角色字典：固定 9 个系统内置角色（owner/gm 分设，含 system_admin），不开放自建'),
      ('icap_role', 'id', '角色主键（自增 IDENTITY）'),
      ('icap_role', 'org_id', '组织隔离键，恒为 1'),
      ('icap_role', 'code', '角色代码：owner / gm / system_admin / ops_specialist / ops_supervisor / marketing_manager / sales_rep / sales_supervisor / sales_manager；单列全库唯一以支撑 role_code 外键'),
      ('icap_role', 'name', '角色中文名'),
      ('icap_role', 'description', '角色职责说明（权限矩阵校准与前端展示的口径依据）'),
      ('icap_role', 'is_system', 'true 表示系统内置角色，不允许删除；当前 9 角色均为 true'),
      ('icap_role', 'created_at', '创建时间'),
      ('icap_role', 'updated_at', '最近更新时间（触发器自动维护）'),

      -- ------------------------------------------------------------ icap_user_role
      ('icap_user_role', '', '用户-角色绑定表：一个用户可挂多个角色，运行时权限取并集且 deny 优先'),
      ('icap_user_role', 'id', '绑定记录主键'),
      ('icap_user_role', 'org_id', '组织隔离键，恒为 1'),
      ('icap_user_role', 'user_id', '指向 icap_user(id)，用户删除时级联清理'),
      ('icap_user_role', 'role_code', '指向 icap_role(code) 的角色代码'),
      ('icap_user_role', 'granted_by', '授权操作人 icap_user(id)；NULL 表示初始化或系统授予'),
      ('icap_user_role', 'created_at', '授权时间'),

      ------------------------------------------------------------- icap_role_permission
      ('icap_role_permission', '', '角色权限矩阵：capability × effect × scope，决定能不能做与能做多大范围'),
      ('icap_role_permission', 'id', '矩阵行主键'),
      ('icap_role_permission', 'org_id', '组织隔离键，恒为 1'),
      ('icap_role_permission', 'role_code', '生效角色代码，指向 icap_role(code)'),
      ('icap_role_permission', 'capability', '能力点标识，形如 inquiry:view、quotation:approve、funnel:reconcile；接口经 RequireCapability 装饰器声明所需能力'),
      ('icap_role_permission', 'effect', 'allow 授予 / deny 禁止；deny 跨角色优先，任一角色 deny 即不可用'),
      ('icap_role_permission', 'scope', '数据范围：self 本人 / team 团队 / department 部门 / company 全公司；实际可及范围还会被 person.class 推导的职级范围进一步收紧'),
      ('icap_role_permission', 'created_at', '创建时间'),
      ('icap_role_permission', 'updated_at', '最近更新时间（触发器自动维护）'),

      -- ---------------------------------------------------------------- icap_session
      ('icap_session', '', '登录会话表：双超时（空闲 30 分钟、绝对 12 小时）+ 同账号单点登录踢旧会话'),
      ('icap_session', 'id', '会话主键'),
      ('icap_session', 'org_id', '组织隔离键，恒为 1'),
      ('icap_session', 'user_id', '所属用户 icap_user(id)，用户删除时级联清理'),
      ('icap_session', 'token_hash', '会话令牌哈希，不落明文；校验时以哈希比对'),
      ('icap_session', 'ip', '登录来源 IP（inet 类型）'),
      ('icap_session', 'user_agent', '客户端 UA 原文，用于异常登录排查'),
      ('icap_session', 'created_at', '会话创建时间'),
      ('icap_session', 'last_active_at', '最近活跃时间，空闲超时的计算基准'),
      ('icap_session', 'expires_at', '绝对过期时间（创建时刻 + 12 小时，不因活跃而续期）'),
      ('icap_session', 'revoked_at', '注销或被踢时间；NULL 表示当前有效（部分索引只覆盖有效会话）'),

      ----------------------------------------------------------- icap_password_reset
      ('icap_password_reset', '', '口令重置工单：管理员重置生成一次性临时密码，24 小时内有效'),
      ('icap_password_reset', 'id', '工单主键'),
      ('icap_password_reset', 'org_id', '组织隔离键，恒为 1'),
      ('icap_password_reset', 'user_id', '目标用户 icap_user(id)'),
      ('icap_password_reset', 'token_hash', '重置工单令牌哈希，不落明文'),
      ('icap_password_reset', 'temp_hash', '本次重置产生的临时密码哈希（明文仅经飞书私聊出现一次，绝不入库）'),
      ('icap_password_reset', 'expires_at', '工单失效时间（默认创建后 24 小时）'),
      ('icap_password_reset', 'used_at', '一次性消费时间；非 NULL 表示已使用即作废'),
      ('icap_password_reset', 'created_at', '工单创建时间'),

      ---------------------------------------------------------- icap_password_history
      ('icap_password_history', '', '历史口令哈希表：改密时禁止复用最近 5 条（password.policy.rejectRecentHistory）'),
      ('icap_password_history', 'id', '记录主键'),
      ('icap_password_history', 'org_id', '组织隔离键，恒为 1'),
      ('icap_password_history', 'user_id', '所属用户 icap_user(id)'),
      ('icap_password_history', 'password_hash', '被替换下来的旧口令哈希'),
      ('icap_password_history', 'created_at', '该口令被记录的时间（按 user_id + created_at DESC 取最近若干条比对）'),

      -- --------------------------------------------------------------- icap_setting
      ('icap_setting', '', '系统设置键值表（M8）：登录护栏、口令策略、组织默认时区等运行时配置'),
      ('icap_setting', 'id', '设置项主键'),
      ('icap_setting', 'org_id', '组织隔离键，恒为 1'),
      ('icap_setting', 'key', '设置项键：login.guard / password.policy / org.default 等；(org_id, key) 唯一'),
      ('icap_setting', 'value', 'JSON 配置体，由应用层解析校验；缺项回落代码内默认值'),
      ('icap_setting', 'updated_by', '最近变更人 icap_user(id)'),
      ('icap_setting', 'created_at', '创建时间'),
      ('icap_setting', 'updated_at', '最近更新时间（触发器自动维护）'),

      ----------------------------------------------------------- icap_user_closure
      ('icap_user_closure', '', '用户汇报闭包表：每人与其全部祖先（含自身 depth=0）的映射，team/department 范围展开依据，变更后重建'),
      ('icap_user_closure', 'id', '闭包行主键'),
      ('icap_user_closure', 'org_id', '组织隔离键，恒为 1'),
      ('icap_user_closure', 'user_id', '后代用户 icap_user(id)'),
      ('icap_user_closure', 'ancestor_id', '祖先用户 icap_user(id)，含本人自环'),
      ('icap_user_closure', 'depth', '到祖先的层级距离：0 为本人、1 为直属上级，上限 16 且带路径环保护（DB CHECK）'),
      ('icap_user_closure', 'updated_at', '重建时间'),

      ------------------------------------------------------ icap_verify_challenge
      ('icap_verify_challenge', '', '敏感操作一次性验证码表（M9-05 二次因子）：经飞书私聊下发，仅存哈希、短 TTL、单次消费、限尝试次数'),
      ('icap_verify_challenge', 'id', '挑战主键'),
      ('icap_verify_challenge', 'org_id', '组织隔离键，恒为 1'),
      ('icap_verify_challenge', 'user_id', '待验证用户 icap_user(id)'),
      ('icap_verify_challenge', 'purpose', '触发验证码的敏感操作标识，如 password_reset / role_grant / won_confirm'),
      ('icap_verify_challenge', 'code_hash', '验证码哈希，不落明文'),
      ('icap_verify_challenge', 'alg', '哈希算法，默认 argon2id'),
      ('icap_verify_challenge', 'attempts', '已尝试校验次数；超过 max_attempts 即失效（DB CHECK 限定区间）'),
      ('icap_verify_challenge', 'max_attempts', '允许的最大尝试次数，默认 5'),
      ('icap_verify_challenge', 'expires_at', '验证码失效时间'),
      ('icap_verify_challenge', 'consumed_at', '成功消费时间；NULL 表示未使用（部分索引只取未消费记录）'),
      ('icap_verify_challenge', 'created_at', '挑战创建时间'),

      ----------------------------------------------------- icap_schema_migrations
      ('icap_schema_migrations', '', '迁移执行记录表（由 packages/db/src/migrate.ts 自动建立与维护）'),
      ('icap_schema_migrations', 'version', '已应用的迁移版本号（迁移文件名去掉 .sql 后缀）'),
      ('icap_schema_migrations', 'applied_at', '该迁移提交成功的时间')
    ) AS t(tbl, col, txt)
  LOOP
    IF r.col = '' THEN
      IF to_regclass('public.' || r.tbl) IS NOT NULL THEN
        EXECUTE format('COMMENT ON TABLE %I IS %L', r.tbl, r.txt);
        n_table := n_table + 1;
      ELSE
        RAISE NOTICE '注释跳过（表不存在）: %', r.tbl;
        n_skip := n_skip + 1;
      END IF;
    ELSIF EXISTS (
      SELECT 1
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid
       WHERE n.nspname = 'public' AND c.relname = r.tbl
         AND a.attname = r.col AND a.attnum > 0 AND NOT a.attisdropped
    ) THEN
      EXECUTE format('COMMENT ON COLUMN %I.%I.%I IS %L', 'public', r.tbl, r.col, r.txt);
      n_column := n_column + 1;
    ELSE
      RAISE NOTICE '注释跳过（列不存在）: %.%', r.tbl, r.col;
      n_skip := n_skip + 1;
    END IF;
  END LOOP;
  RAISE NOTICE '0021 身份域注释完成：表 % 条、列 % 条、跳过 % 条', n_table, n_column, n_skip;
END $$;

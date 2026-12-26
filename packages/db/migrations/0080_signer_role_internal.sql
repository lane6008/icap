-- ============================================================================
-- 0080 会签人纳入系统内（新增 signer 角色 + M5-04 会签人管理 + M1-04 会签工作台）
-- 背景（用户 2026-12-24 确认）：
--   * 原「系统外部会签人」（财务主管 / 法务主管 / 产品经理）不再位于系统外：
--     登记入口由 M9-11 整体迁到 M5-04「会签人管理」，页面演示与内容原样保留；
--     会签人本人登录系统在 M1-04「会签工作台」直接处理本人待会签节点（放行/否决）。
--   * 由此 RBAC 由 9 角色扩为 10 角色，新增独立职能岗 signer（会签人）：
--     具体职能（finance/legal/product）仍由 M5-04 台账 function 字段决定，不拆成三个角色；
--     signer 既不被人兼、也不兼他人（见 @icap/domain STANDALONE_ROLES）。
--   * 「治理层依飞书回复代录结论」的兜底口径随之取消：飞书私信改为「你有待会签，请登录处理」提醒。
-- 本迁移只做四件事：角色种子 + 能力授予（双表同步）+ 存量外部登记转系统账号 + 注释/索引口径对齐。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 第 10 角色：signer（会签人） --------------------------------------------
INSERT INTO icap_role (org_id, code, name, description) VALUES
  (1, 'signer', '会签人', 'M5-04 登记的职能会签人（财务/法务/产品）系统账号，在 M1-04 会签工作台处理本人待会签节点，不参与业务线兼任')
ON CONFLICT (org_id, code) DO NOTHING;

-- 2) signer 能力授予（双表同步，否则 M9-03「恢复默认」会抹掉授予）-------------
-- 口径：只给自己被指节点的决定权（服务层逐单硬校验 assignee），可读报价单据详情用于会签判断，
--       可进工作台端点（M1-04 列表/决定复用 workbench 侧闸门）；不授任何业务线写权。
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'signer', 'countersign:decide', 'allow', 'self'),
  (1, 'signer', 'quotation:view',     'allow', 'self'),
  (1, 'signer', 'workbench:view',     'allow', 'self')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

INSERT INTO icap_role_permission_default (org_id, role_code, capability, effect, scope) VALUES
  (1, 'signer', 'countersign:decide', 'allow', 'self'),
  (1, 'signer', 'quotation:view',     'allow', 'self'),
  (1, 'signer', 'workbench:view',     'allow', 'self')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- 3) 存量「系统外」会签登记转系统账号 ----------------------------------------
-- 转换规则（逐行，失败仅记录不中断）：
--   a) 登记已关联 person，且该 person 已有启用中的 icap_user → 直接回填该 user_id（不重复开号）；
--   b) 否则新建 icap_user（临时口令 signer123，首登强制改密）并授 signer 角色，再回填 user_id。
-- 历史 approval_node.external_signee / pi_countersign_node.external_signee 保留原样，仅作只读留痕。
DO $$
DECLARE
  r        record;
  v_user   bigint;
  v_uname  text;
BEGIN
  FOR r IN
    SELECT s.id, s.org_id, s."function", s.person_id, s.feishu_account, s.signer_name
      FROM quotation_signer s
     WHERE s.signer_kind = 'external' AND s.deleted_at IS NULL AND s.user_id IS NULL
     ORDER BY s.id
  LOOP
    BEGIN
      -- 每行独立判定，先清空上轮残留（v_user 若跨轮不重置会把上一行的账号误配给无 person 的行）
      v_user := NULL;
      v_uname := NULL;
      -- a) 复用 person 既有启用账号
      IF r.person_id IS NOT NULL THEN
        SELECT u.id INTO v_user
          FROM icap_user u
         WHERE u.org_id = r.org_id AND u.person_id = r.person_id
           AND u.status = 'active' AND u.deleted_at IS NULL
         ORDER BY u.id
         LIMIT 1;
      END IF;

      IF v_user IS NOT NULL THEN
        UPDATE quotation_signer
           SET user_id = v_user, signer_kind = 'user', updated_at = now()
         WHERE id = r.id;
        RAISE NOTICE '0080: quotation_signer #% 复用账号 #%（person #%）', r.id, v_user, r.person_id;
      ELSE
        -- b) 新开会签人账号：用户名按 person_id 优先，无 person 时按飞书账号摘要，保证可重复执行
        v_uname := CASE
          WHEN r.person_id IS NOT NULL THEN 'signer_' || r.person_id::text
          ELSE 'signer_ext_' || substring(md5(coalesce(r.feishu_account, r.id::text)), 1, 8)
        END;

        IF NOT EXISTS (SELECT 1 FROM icap_user u WHERE u.org_id = r.org_id AND u.username = v_uname) THEN
          INSERT INTO icap_user (org_id, person_id, username, display_name, password_hash, hash_algo, must_change_password, status)
          VALUES (
            r.org_id, r.person_id, v_uname,
            coalesce(nullif(trim(r.signer_name), ''), v_uname),
            -- 离线生成的 bcrypt(cost 12) 临时口令哈希（明文 signer123，首登强制改密；与 demo 口令口径一致）
            '$2a$12$KKGZgS5.zIoAnPS5Z15jG.OJ7S4mKv0FORQoEPERuCd9cOSD.JUzi',
            'bcrypt', true, 'active'
          )
          RETURNING id INTO v_user;

          INSERT INTO icap_user_role (org_id, user_id, role_code)
          VALUES (r.org_id, v_user, 'signer')
          ON CONFLICT (org_id, user_id, role_code) DO NOTHING;

          UPDATE quotation_signer
             SET user_id = v_user, signer_kind = 'user', updated_at = now()
           WHERE id = r.id;

          RAISE NOTICE '0080: quotation_signer #% 已开系统账号 %（id #%）', r.id, v_uname, v_user;
        ELSE
          RAISE NOTICE '0080: quotation_signer #% 用户名 % 已占用，跳过建行', r.id, v_uname;
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE '0080: quotation_signer #% 转换失败（%），保持原行', r.id, SQLERRM;
    END;
  END LOOP;
END $$;

-- 4) M1-04 会签工作台读路径索引 ----------------------------------------------
-- 待会签/已会签两个列表都以「本人 + 节点类型 + 状态」为主入参，用部分索引贴合真实分布。
CREATE INDEX IF NOT EXISTS idx_an_countersign_assignee
  ON approval_node (org_id, assignee_user_id, status)
  WHERE node_kind = 'countersign';
CREATE INDEX IF NOT EXISTS idx_pi_cs_assignee
  ON pi_countersign_node (org_id, assignee_user_id, status);

-- 5) 口径注释对齐（M9-11 → M5-04，取消「系统外/代录」表述）--------------------
UPDATE icap_role
   SET name = '会签人',
       description = 'M5-04 登记的职能会签人（财务/法务/产品）系统账号，在 M1-04 会签工作台处理本人待会签节点，不参与业务线兼任',
       updated_at = now()
 WHERE org_id = 1 AND code = 'signer';

COMMENT ON TABLE quotation_signer IS
  '会签人管理（M5-04）：按系统中会签事项（approval_item_id）从 person 表选择人员（person_id）登记财务主管/法务/产品经理等会签人，记录部门/姓名/飞书账号；本页登记人员进入 M6-10 会签人候选池，并开通/关联系统账号（signer 角色）以便本人在 M1-04 会签工作台直接处理待会签节点';
COMMENT ON COLUMN quotation_signer.person_id IS '会签人员 person.id（M5-04 表单从 person 表选择，部门与姓名以其为准）';
COMMENT ON COLUMN quotation_signer.approval_item_id IS '会签事项 approval_item.id（kind=countersign 的系统中会签事项）';
COMMENT ON COLUMN quotation_signer.signer_kind IS '会签人账号形态：user 系统内账号（M5-04 登记后统一为此）；external 仅历史兼容位，新登记不再产生';
COMMENT ON COLUMN quotation_signer.feishu_account IS '飞书账号 / open_id（用于投递「你有待会签，请登录处理」提醒，选姓名后自动带出关联账号，可修改或手填）';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'approval_node') THEN
    COMMENT ON COLUMN approval_node.external_signee IS
      '历史系统外会签人快照（只读留痕）：会签人已纳入系统内（M5-04 登记 + M1-04 本人处理）后新节点不再写入，代录口径已取消';
    COMMENT ON COLUMN approval_node.signer_function IS
      '职能会签节点对应的职能（finance/legal/product），取自 M5-04 会签人管理台账';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'pi_countersign_node') THEN
    COMMENT ON COLUMN pi_countersign_node.external_signee IS
      '历史系统外会签人快照（只读留痕）：会签人已纳入系统内（M5-04 登记 + M1-04 本人处理）后新节点不再写入，代录口径已取消';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'approval_item') THEN
    COMMENT ON COLUMN approval_item.signer_person_ids IS
      'M6-10 会签事项指定的会签人员 person.id 数组（候选取自 M5-04 已登记启用人员池，M5-04 列表同步回显）';
  END IF;
END $$;

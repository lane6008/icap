-- ============================================================================
-- Migration 0063 — 事件委托（M6-06）：统一登记表 event_delegation
-- 背景（2026-12-21 用户定）：原先「把本应由某人执行/确认的动作交给他人」散落在两处
--   ① 受托确认人 icap_user.delegated_confirmer_id（行内入口 M5-01/02、M9-04、M11-01，仅 admin，无生效期与理由）
--   ② 发件白名单例外 send_exception（M6-06 发件权限页，含 客户/被授权人/审批人/有效期/理由）
--   现收编为一张「委托四要素」总表：委托事项 matter / 委托人 delegator / 受托人 delegatee / 委托原因 reason，
--   另带适用范围（ref_type/ref_id，发件授权必须绑客户）与有效期（until_at）；替换 M6-06 为「事件委托」页。
-- 一期事项值域（扩展须同步 domain/delegation.ts 与前端 labels）：
--   · send_auth    越归属发件授权：委托人（主管/归属上级）授权受托人越归属向 ref_id 指定客户发件；
--                  发送前硬拦的唯一读源改为本表（followup.service#loadExceptions），撤销即恢复拦截。
--   · deal_confirm 成交确认受托：委托人（层级顶端 owner，无上级）预先指定受托人兜底确认成交凭证；
--                  登记/撤销同步写回 icap_user.delegated_confirmer_id（该列退役为派生快照，不再由身份页维护）。
-- 不纳入本表（属审批制衡链 / 单据流转 / 归属移交，语义不同，见 M6-06 页面说明）：
--   rule_change_request（审核+会签不得自审）、review_queue 升级链、/assign/reassign 改派、password:reset 代重置。
-- 纪律：新表必须 GRANT icap_app + ENABLE RLS + org_isolation，否则 appPool 查询 500；
--       能力授予必须双表同步（icap_role_permission 生效 + icap_role_permission_default 默认基线），
--       否则 M8-04「恢复默认设置」会把本次授予抹掉；新增能力点须同时补授 system_admin，否则 admin 403。
--       退役的旧能力点（identity:delegate:manage / draft:exception）同样双表删除，避免残留授权面。
-- 运行身份：属主。幂等（IF NOT EXISTS / DROP+ADD CONSTRAINT / ON CONFLICT / NOT EXISTS 守卫）。
-- ============================================================================

-- 1) 新表 event_delegation ---------------------------------------------------
CREATE TABLE IF NOT EXISTS event_delegation (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        int          NOT NULL DEFAULT 1,
  matter        varchar(24)  NOT NULL,
  delegator_id  bigint       NOT NULL,
  delegatee_id  bigint       NOT NULL,
  ref_type      varchar(16),
  ref_id        bigint,
  reason        text         NOT NULL,
  starts_at     timestamptz  NOT NULL DEFAULT now(),
  until_at      timestamptz,
  status        varchar(12)  NOT NULL DEFAULT 'active',
  created_by    bigint,
  created_at    timestamptz  NOT NULL DEFAULT now(),
  updated_at    timestamptz  NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  CONSTRAINT chk_ed_matter CHECK (matter IN ('send_auth','deal_confirm')),
  CONSTRAINT chk_ed_status CHECK (status IN ('active','revoked')),
  CONSTRAINT chk_ed_not_self CHECK (delegatee_id <> delegator_id),
  -- 发件授权必须锚定到具体客户，否则等于开放越权发件；其余事项范围可空（对其人全局生效）
  CONSTRAINT chk_ed_ref CHECK (matter <> 'send_auth' OR (ref_type = 'customer' AND ref_id IS NOT NULL))
);

-- 同一「事项 + 委托人 + 受托人 + 范围」只允许一条生效中的委托（已撤销行不设唯一，可重登并留历史）
CREATE UNIQUE INDEX IF NOT EXISTS uq_ed
  ON event_delegation (org_id, matter, delegator_id, delegatee_id, COALESCE(ref_id, 0)) WHERE deleted_at IS NULL AND status = 'active';
-- 成交确认受托与 icap_user.delegated_confirmer_id 一列一对应：同一委托人只能有一条生效中的该事项委托
CREATE UNIQUE INDEX IF NOT EXISTS uq_ed_deal
  ON event_delegation (org_id, delegator_id) WHERE deleted_at IS NULL AND status = 'active' AND matter = 'deal_confirm';
CREATE INDEX IF NOT EXISTS idx_ed_list ON event_delegation (org_id, status, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_ed_send ON event_delegation (org_id, ref_type, ref_id) WHERE deleted_at IS NULL AND matter = 'send_auth';
CREATE INDEX IF NOT EXISTS idx_ed_deal ON event_delegation (org_id, delegator_id) WHERE deleted_at IS NULL AND matter = 'deal_confirm';
CREATE TRIGGER trg_ed_updated BEFORE UPDATE ON event_delegation
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DO $$
BEGIN
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON event_delegation TO icap_app';
  EXECUTE 'ALTER TABLE event_delegation ENABLE ROW LEVEL SECURITY';
  DROP POLICY IF EXISTS org_isolation ON event_delegation;
  CREATE POLICY org_isolation ON event_delegation USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id());
END $$;

-- 2) 表/列注释（与 domain/delegation.ts、前端 labels.ts 单一口径）--------------
COMMENT ON TABLE event_delegation IS
  '事件委托登记（M6-06）：一行＝某事项上「委托人 → 受托人」的一次授权，含原因与有效期；生效联动按事项落到发送门禁与成交确认兜底，撤销即恢复拦截';
COMMENT ON COLUMN event_delegation.matter IS '委托事项：send_auth 越归属发件授权 / deal_confirm 成交确认受托（DB CHECK 限定，扩展须同步 domain 与前端值域中文）';
COMMENT ON COLUMN event_delegation.delegator_id IS '委托人 icap_user(id)：把本应由自己执行/确认的动作交出去的人（发件授权里即审批主管）';
COMMENT ON COLUMN event_delegation.delegatee_id IS '受托人 icap_user(id)：被指定代行的人；DB CHECK 强制 ≠ 委托人（避免自委托绕过门禁）';
COMMENT ON COLUMN event_delegation.ref_type IS '适用范围类型：customer 客户（send_auth 必填，其余事项为 NULL）';
COMMENT ON COLUMN event_delegation.ref_id IS '适用范围编号：ref_type=customer 时存 customer(id)；NULL 表示对委托人全部单据生效';
COMMENT ON COLUMN event_delegation.reason IS '委托原因（协作代跟、原归属人休假、层级顶端无上级等），全程留痕必填';
COMMENT ON COLUMN event_delegation.starts_at IS '委托生效起点（登记即 now）';
COMMENT ON COLUMN event_delegation.until_at IS '有效期至；NULL＝长期有效（慎用），过期行不再放行但保留供对账';
COMMENT ON COLUMN event_delegation.status IS '状态：active 生效中 / revoked 已撤销（撤销只改本列，行仍可查可回溯）；是否过期由 until_at 派生，不落第三态';
COMMENT ON COLUMN event_delegation.created_by IS '登记人 icap_user(id)（审计用，可与委托人不同，如系统管理员代登）';
COMMENT ON COLUMN event_delegation.deleted_at IS '软删时间（列查询惯例 deleted_at IS NULL）；撤销登记走 status=''revoked''，不写本列';
COMMENT ON COLUMN event_delegation.id IS '主键（IDENTITY 自增）';
COMMENT ON COLUMN event_delegation.org_id IS '组织编号（RLS org_isolation 依据，一期固定为 1）';
COMMENT ON COLUMN event_delegation.created_at IS '登记时间（列表默认按此倒序）';
COMMENT ON COLUMN event_delegation.updated_at IS '最后修改时间（trg_ed_updated 自动维护）';

-- 3) 历史数据搬迁：发件白名单例外 → send_auth 委托 ----------------------------
-- send_exception.person_id 存 person(id)，新表统一存 icap_user(id)：经 icap_user.person_id 反解；
-- 反解不到在用账号的行不搬（该例外本就无人可命中），原表整表保留归档只读。
INSERT INTO event_delegation (org_id, matter, delegator_id, delegatee_id, ref_type, ref_id, reason, until_at, status, created_by, created_at, updated_at)
SELECT s.org_id, 'send_auth', s.approved_by, du.id, 'customer', s.customer_id,
       COALESCE(NULLIF(trim(s.reason), ''), '迁移自发件白名单例外（send_exception #' || s.id || '）'),
       s.until_at, 'active', s.approved_by, s.created_at, s.updated_at
  FROM send_exception s
  JOIN icap_user du ON du.org_id = s.org_id AND du.person_id = s.person_id AND du.deleted_at IS NULL
 WHERE s.deleted_at IS NULL
   AND s.approved_by IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM event_delegation e
      WHERE e.org_id = s.org_id AND e.matter = 'send_auth' AND e.delegatee_id = du.id AND e.ref_id = s.customer_id AND e.deleted_at IS NULL
   );

DO $$
BEGIN
  RAISE NOTICE '0063: send_exception 迁移 % 行 / 未迁（无对应启用账号或未审批）% 行',
    (SELECT count(*) FROM event_delegation WHERE matter = 'send_auth'),
    (SELECT count(*) FROM send_exception s
      WHERE s.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM icap_user du WHERE du.org_id = s.org_id AND du.person_id = s.person_id AND du.deleted_at IS NULL));
END $$;

-- 4) 历史数据搬迁：受托确认人列 → deal_confirm 委托 ---------------------------
INSERT INTO event_delegation (org_id, matter, delegator_id, delegatee_id, reason, status, created_at, updated_at)
SELECT u.org_id, 'deal_confirm', u.id, u.delegated_confirmer_id,
       '迁移自 icap_user.delegated_confirmer_id（原「登记受托确认人」行内入口）', 'active', u.updated_at, u.updated_at
  FROM icap_user u
 WHERE u.deleted_at IS NULL
   AND u.delegated_confirmer_id IS NOT NULL
   AND u.delegated_confirmer_id <> u.id
   AND NOT EXISTS (
     SELECT 1 FROM event_delegation e
      WHERE e.org_id = u.org_id AND e.matter = 'deal_confirm' AND e.delegator_id = u.id AND e.delegatee_id = u.delegated_confirmer_id AND e.deleted_at IS NULL
   );

-- 5) 旧入口收口：send_exception 退役为归档只读，delegated_confirmer_id 退役为派生快照
COMMENT ON TABLE send_exception IS
  '【已退役·归档只读】发件白名单例外（原 M6-06）：0063 起唯一事实源为 event_delegation（matter=''send_auth''），发送门禁改读新表，本表不再写入';
COMMENT ON COLUMN icap_user.delegated_confirmer_id IS
  '【派生快照】受托确认人（owner 无上级时的成交确认兜底）：0063 起由 event_delegation（matter=''deal_confirm''）登记时同步写回、撤销时清空，身份页不再直接维护；仍保留 CHECK 不得为本人';

-- 6) 能力种子：delegation:view / delegation:manage（双表同步 + 补授 system_admin）
-- 口径与 M6 其他页一致：两部门经理 + 治理层（gm/owner）+ system_admin，一线岗与主管无权。
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'marketing_manager', 'delegation:view',   'allow', 'company'),
  (1, 'sales_manager',     'delegation:view',   'allow', 'company'),
  (1, 'system_admin',      'delegation:view',   'allow', 'company'),
  (1, 'gm',                'delegation:view',   'allow', 'company'),
  (1, 'owner',             'delegation:view',   'allow', 'company'),
  (1, 'marketing_manager', 'delegation:manage', 'allow', 'company'),
  (1, 'sales_manager',     'delegation:manage', 'allow', 'company'),
  (1, 'system_admin',      'delegation:manage', 'allow', 'company'),
  (1, 'gm',                'delegation:manage', 'allow', 'company'),
  (1, 'owner',             'delegation:manage', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

DO $$
BEGIN
  IF to_regclass('public.icap_role_permission_default') IS NOT NULL THEN
    INSERT INTO icap_role_permission_default (org_id, role_code, capability, effect, scope)
    SELECT org_id, role_code, capability, effect, scope
      FROM icap_role_permission
     WHERE capability IN ('delegation:view','delegation:manage') AND effect = 'allow'
    ON CONFLICT (org_id, role_code, capability) DO NOTHING;
  END IF;
END $$;

-- 7) 撤下随旧入口退役的能力点（双表）：
--    · identity:delegate:manage —— 受托确认人改由委托表登记，身份页行内入口下线
--    · draft:exception          —— 发件白名单例外登记/改期/取消改由 /delegations（delegation:manage）承载
DELETE FROM icap_role_permission WHERE capability IN ('identity:delegate:manage','draft:exception');
DO $$
BEGIN
  IF to_regclass('public.icap_role_permission_default') IS NOT NULL THEN
    DELETE FROM icap_role_permission_default WHERE capability IN ('identity:delegate:manage','draft:exception');
  END IF;
END $$;

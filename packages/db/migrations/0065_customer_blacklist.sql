-- ============================================================================
-- Migration 0065 — 客户黑名单（M5-03 拉黑 / M6-01 采集过滤联动）
-- 口径（用户 2026-12-21 确认）：
--   * M5-03 客户列表增加「拉黑」行操作与「黑名单」列展示状态；拉黑与解除均须填原因（留痕可审计）；
--   * 已拉黑客户的新询盘在①过滤关硬拦 → inquiry.status='rejected'（废单，可申诉），不建客户、
--     不进有效询盘；inquiry_raw 仍照写（仅追加留痕），台账可回溯改判；
--   * 只拦新询盘：该客户存量 active 询盘、归属、报价、跟进一律不改写（影响范围最小化）；
--   * 权限：销售部经理 + 销售主管（+ 治理层/系统管理员全开），故新增能力点 customer:blacklist，
--     不复用 customer:merge（后者只授经理，会挡住主管）。
-- 本迁移只做三件事：给 customer 加黑名单列族 + 注释/索引 + 能力种子（双表同步）。不动既有数据。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) customer 黑名单列族 -----------------------------------------------------
ALTER TABLE customer ADD COLUMN IF NOT EXISTS blacklist_state  varchar(16);   -- NULL=从未拉黑 / blacklisted=拉黑中 / released=已解除
ALTER TABLE customer ADD COLUMN IF NOT EXISTS blacklisted_at   timestamptz;   -- 最近一次拉黑时刻
ALTER TABLE customer ADD COLUMN IF NOT EXISTS blacklisted_by   bigint;        -- 拉黑操作人（icap_user.id）
ALTER TABLE customer ADD COLUMN IF NOT EXISTS blacklist_reason text;          -- 拉黑原因（必填留痕）
ALTER TABLE customer ADD COLUMN IF NOT EXISTS released_at      timestamptz;   -- 最近一次解除时刻
ALTER TABLE customer ADD COLUMN IF NOT EXISTS released_by      bigint;        -- 解除操作人（icap_user.id）
ALTER TABLE customer ADD COLUMN IF NOT EXISTS release_reason   text;          -- 解除原因（必填留痕）

ALTER TABLE customer DROP CONSTRAINT IF EXISTS chk_cust_blacklist;
ALTER TABLE customer ADD CONSTRAINT chk_cust_blacklist CHECK (blacklist_state IS NULL OR blacklist_state IN ('blacklisted','released'));
-- 拉黑必带原因与操作人；解除必带原因（历史行不受影响：CHECK 只约束写了 state 的行）
ALTER TABLE customer DROP CONSTRAINT IF EXISTS chk_cust_blacklist_pair;
ALTER TABLE customer ADD CONSTRAINT chk_cust_blacklist_pair CHECK (
  blacklist_state IS NULL
  OR (blacklist_state = 'blacklisted' AND blacklist_reason IS NOT NULL AND blacklisted_at IS NOT NULL)
  OR (blacklist_state = 'released' AND release_reason IS NOT NULL AND released_at IS NOT NULL)
);

-- 列表筛选与①过滤关命中查询的主入口（拉黑客户是极少数，用部分索引）
CREATE INDEX IF NOT EXISTS idx_customer_blacklisted ON customer (org_id, blacklist_state) WHERE blacklist_state = 'blacklisted';

COMMENT ON COLUMN customer.blacklist_state IS
  '黑名单状态：NULL 从未拉黑 / blacklisted 拉黑中（新询盘在①过滤关拦截入废单，存量不动）/ released 已解除（恢复采集，保留历史留痕）；DB CHECK 限枚举';
COMMENT ON COLUMN customer.blacklisted_at IS '最近一次拉黑时刻（解除后仍保留，供审计回溯）';
COMMENT ON COLUMN customer.blacklisted_by IS '最近一次拉黑操作人（icap_user.id，非 person.id）';
COMMENT ON COLUMN customer.blacklist_reason IS '拉黑原因（拉黑时必填，如欺诈/竞对套价/不再合作；台账与询盘拦截理由同源）';
COMMENT ON COLUMN customer.released_at IS '最近一次解除拉黑时刻（blacklist_state=''released'' 时非空）';
COMMENT ON COLUMN customer.released_by IS '最近一次解除操作人（icap_user.id）';
COMMENT ON COLUMN customer.release_reason IS '解除拉黑原因（解除时必填，留痕）';

-- 2) 能力种子：customer:blacklist（双表同步，否则 M8-04 恢复默认会抹掉本次授予）
-- 口径：销售部经理 + 销售主管可拉黑/解除，一线岗与市场/运营无权；治理层与系统管理员按全开口径补授。
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope) VALUES
  (1, 'sales_manager',     'customer:blacklist', 'allow', 'company'),
  (1, 'sales_supervisor',  'customer:blacklist', 'allow', 'company'),
  (1, 'system_admin',      'customer:blacklist', 'allow', 'company'),
  (1, 'gm',                'customer:blacklist', 'allow', 'company'),
  (1, 'owner',             'customer:blacklist', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

INSERT INTO icap_role_permission_default (org_id, role_code, capability, effect, scope) VALUES
  (1, 'sales_manager',     'customer:blacklist', 'allow', 'company'),
  (1, 'sales_supervisor',  'customer:blacklist', 'allow', 'company'),
  (1, 'system_admin',      'customer:blacklist', 'allow', 'company'),
  (1, 'gm',                'customer:blacklist', 'allow', 'company'),
  (1, 'owner',             'customer:blacklist', 'allow', 'company')
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- 一线岗显式不设权（不写入即无权；此处仅清理历史可能残留的授予，幂等）
DELETE FROM icap_role_permission WHERE org_id = 1 AND capability = 'customer:blacklist'
  AND role_code IN ('sales_rep', 'marketing_manager', 'ops_specialist', 'ops_supervisor');
DELETE FROM icap_role_permission_default WHERE org_id = 1 AND capability = 'customer:blacklist'
  AND role_code IN ('sales_rep', 'marketing_manager', 'ops_specialist', 'ops_supervisor');

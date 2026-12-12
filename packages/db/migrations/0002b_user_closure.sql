-- ============================================================================
-- Migration 0002b — 用户汇报层级 + 范围闭包重建（WP-02A / M8-04）
-- icap_user.manager_user_id 自关联（人事同步/管理员维护填充）。
-- build_user_closure()：递归展开下级，环保护，深度≤16；重建 icap_user_closure。
-- 运行身份：属主。幂等。
-- ============================================================================

ALTER TABLE icap_user
  ADD COLUMN IF NOT EXISTS manager_user_id bigint REFERENCES icap_user(id);
CREATE INDEX IF NOT EXISTS idx_user_manager ON icap_user (manager_user_id);

-- 重建闭包：每个 user 到其所有祖先（含自身 depth=0）的映射，用于 team/department 范围。
CREATE OR REPLACE FUNCTION build_user_closure(p_org_id int DEFAULT 1) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM icap_user_closure WHERE org_id = p_org_id;
  -- 递归：自环 depth=0；沿 manager_user_id 向上累计祖先，深度≤16，路径环检测
  WITH RECURSIVE closure AS (
    SELECT id AS user_id, id AS ancestor_id, 0 AS depth, ARRAY[id] AS path
      FROM icap_user WHERE org_id = p_org_id AND deleted_at IS NULL
    UNION ALL
    SELECT c.user_id, u.manager_user_id AS ancestor_id, c.depth + 1, c.path || u.manager_user_id
      FROM closure c
      JOIN icap_user u ON u.id = c.ancestor_id AND u.org_id = p_org_id
      WHERE c.depth < 16
        AND u.manager_user_id IS NOT NULL
        AND NOT (u.manager_user_id = ANY(c.path))  -- 环保护
  )
  INSERT INTO icap_user_closure (org_id, user_id, ancestor_id, depth)
  SELECT p_org_id, user_id, ancestor_id, depth FROM closure
  ON CONFLICT (org_id, user_id, ancestor_id) DO NOTHING;
END $$;

GRANT SELECT ON icap_user TO icap_app;
GRANT EXECUTE ON FUNCTION build_user_closure(int) TO icap_app;

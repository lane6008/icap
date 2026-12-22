-- ============================================================================
-- Migration 0069 — 定向规则开放在线维护 + 资深组别门槛（M6-04-03）
-- 口径（用户 2026-12-21 要求）：
--   * M6-04 第 03 节「定向规则」由只读展示改为可在线维护（整份保存 assign_rule 行：
--     新增 / 修改 / 启停 / 删除＝软删 deleted_at）；
--   * 写权限只开放给销售部经理及其上级（sales_manager / gm / owner / system_admin）：
--     能力位仍沿用 rule:edit（应用层按角色守卫，见 apps/icap-api/src/rules/assign.service.ts
--     saveDirected），市场部经理可读本页并维护 01/02 节阈值，但第 03 节对其只读；
--   * 新增 min_seniority「资深组别」：规则命中后候选池再按 assign_profile.seniority >= 本值
--     过滤（1 初级 … 5 资深，NULL=不限），与「A 级优先资深销售」的排序加权互不冲突。
-- 只增列不改数据：历史行 min_seniority 恒为 NULL（不限），分派行为与改造前完全一致。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 资深组别门槛列 ----------------------------------------------------------
ALTER TABLE assign_rule ADD COLUMN IF NOT EXISTS min_seniority int;

ALTER TABLE assign_rule DROP CONSTRAINT IF EXISTS chk_ar_min_seniority;
ALTER TABLE assign_rule ADD CONSTRAINT chk_ar_min_seniority CHECK (min_seniority IS NULL OR min_seniority BETWEEN 1 AND 5);

COMMENT ON COLUMN assign_rule.min_seniority IS
  '资深组别门槛（M6-04-03）：命中本规则后候选池仅保留 assign_profile.seniority >= 本值者（1 初级…5 资深）；NULL=不限资深级。固定目标人同样受本门槛约束';

COMMENT ON TABLE assign_rule IS
  '定向分派规则（M6-04-03 在线维护，仅销售部经理及上级可写）：命中信号（区域/产品线/语言/渠道）直接锁定目标人或候选组，可叠加资深组别门槛，优先于通用负载匹配';

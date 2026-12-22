-- ============================================================================
-- Migration 0062 — 预警与建议：受众分层（M4-06 经营级重建 + 运营级迁入 M1）
-- 背景（2026-12-18 用户定）：M4-06 原为「针对询盘单」的预警，理解有误——
--   ① 询盘 / 人员级运营预警（首响超时 / 阶段超时 / 负载失衡）迁入 M1 三工作台面板；
--   ② M4-06 重建为面向公司管理层的经营问题预警（营收与赢单趋势 / 毛利与折扣健康度 /
--      渠道产出与 ROI / 客户集中度与流失）。
-- advisory.audience：'workbench'（工作台运营级） / 'management'（M4-06 经营级）。
--   kind 扩四类经营级；suggested_action 扩三类经营处置（仅确认留痕，不自动执行业务动作）。
-- 幂等（IF NOT EXISTS / DROP+ADD CONSTRAINT / ON CONFLICT）。运行身份：属主。
-- ============================================================================

-- 1) audience 列 + CHECK -----------------------------------------------------
ALTER TABLE advisory ADD COLUMN IF NOT EXISTS audience varchar(12) NOT NULL DEFAULT 'workbench';
ALTER TABLE advisory DROP CONSTRAINT IF EXISTS chk_adv_audience;
ALTER TABLE advisory ADD CONSTRAINT chk_adv_audience CHECK (audience IN ('workbench','management'));

-- 2) kind 扩展（保留历史枚举，新增四类经营级）--------------------------------
ALTER TABLE advisory DROP CONSTRAINT IF EXISTS chk_adv_kind;
ALTER TABLE advisory ADD CONSTRAINT chk_adv_kind CHECK (kind IN
  ('sla_breach','stage_stall','load_imbalance','win_rate_drop','channel_quality',
   'revenue_trend','margin_health','channel_roi','customer_concentration'));

-- 3) suggested_action 扩展（新增经营处置：定价/毛利评审保留 price_review）----
ALTER TABLE advisory DROP CONSTRAINT IF EXISTS chk_adv_action;
ALTER TABLE advisory ADD CONSTRAINT chk_adv_action CHECK (suggested_action IN
  ('reassign','recall','rule_review','price_review','followup_prompt',
   'margin_review','channel_review','customer_review'));

-- 4) 历史行回填受众：赢单率 / 渠道质量属经营视角→management；其余→workbench
UPDATE advisory SET audience='management'
  WHERE kind IN ('win_rate_drop','channel_quality','revenue_trend','margin_health','channel_roi','customer_concentration');
UPDATE advisory SET audience='workbench'
  WHERE kind IN ('sla_breach','stage_stall','load_imbalance');

-- 5) 列表索引（按受众 + 状态）
CREATE INDEX IF NOT EXISTS idx_adv_audience ON advisory (org_id, audience, status, created_at DESC);

-- 6) 注释
COMMENT ON COLUMN advisory.audience IS '受众：workbench 运营级（迁入 M1 工作台面板）/ management 经营级（M4-06 管理层预警）';
COMMENT ON COLUMN advisory.kind IS '预警类型：运营级 sla_breach/stage_stall/load_imbalance；经营级 revenue_trend 营收与赢单趋势/margin_health 毛利与折扣健康度/channel_roi 渠道产出与ROI/customer_concentration 客户集中度与流失（含历史 win_rate_drop/channel_quality）';
COMMENT ON COLUMN advisory.suggested_action IS '建议动作：运营级 reassign/recall/rule_review/price_review/followup_prompt；经营级 margin_review 毛利评审/channel_review 渠道评审/customer_review 客户经营评审';

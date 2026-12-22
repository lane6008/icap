-- ============================================================================
-- Migration 0066 — 移除 M6-01「采集频率上限」（compliance_rule.config.maxRateRps）
-- 判定（用户 2026-12-21 确认「重复就去掉这里的」）：
--   * 采集节奏的唯一权威口径在数据源侧 collection_source.config.pullIntervalMin
--     （每渠道独立设置，由 IngestScheduler / FerryScheduler 实际消费，M2-03 与 M9-01 均按此编辑）；
--   * M6-01 的全局 maxRateRps 无任何执行点（domain 仅做校验与回落，全仓无调用方读取它去限流），
--     且与逐渠道间隔口径重复冲突（全局 vs 每渠道、每秒请求数 vs 分钟间隔），属"两个入口一件事"；
--   * 故从规则契约中删除，M6-01 只保留四类特征阈值 + 销售地区（剔除/目标）+ 合规强制项只读清单。
-- 本迁移只做两件事：从 collection_filter 规则 jsonb 抹掉 maxRateRps 键、同步列注释说明。
--   不改 version（版本号语义是"业务保存递增"，本次属结构清理）；不动 collection_source.quota_rps
--   （历史列，后端仍可读写，前端已按既有决策不展示不编辑，退役与否另案处理）。
-- 运行身份：属主（DATABASE_URL_OWNER）。幂等。
-- ============================================================================

-- 1) 抹掉遗留键（老环境由 0018 种子写入、或曾被界面保存过） ------------------
UPDATE compliance_rule
   SET config = config - 'maxRateRps'
 WHERE org_id = 1
   AND code = 'collection_filter'
   AND config ? 'maxRateRps';

-- 2) 列注释同步：不再声明限流键，并指明采集节奏的真实落点 ----------------------
COMMENT ON COLUMN compliance_rule.config IS
  '规则内容 jsonb：collection_filter 为噪声/套价/货代/钓鱼四类阈值 + targetCountries 目标国家 + excludedCountries 剔除国家（采集节奏不在此，唯一口径见 collection_source.config.pullIntervalMin），diligence_channel 为渠道到快调/深调方案与数据源组合的映射';

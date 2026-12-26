-- ============================================================================
-- 0088 背调专用数据源：海关数据（customs_data）
-- -----------------------------------------------------------------------------
-- 背景：M9-01 数据源配置新增「海关数据」渠道，专用于 M3 背调取证（查询目标企业
--   提单/关单级进出口记录，参考 ImportYeti / 腾道等真实海关数据 API 参数规范）。
-- 口径：
--   ① scenarios 固定 ['background_check']：不进 M2 询盘采集列表、不参与定时自动采集，
--      只出现在 M9-01 数据源配置与 M3 发起背调选源（单次手动）。
--   ② region 默认 'cn'（境内本地直连，不产生摆渡任务；购买境外 API 节点时可改为 'sg'）。
--   ③ access_mode='api'；apiKey 为敏感项不在迁移内落明文，由 M9-01 专属弹窗录入（留空即不改）。
-- 策略：expand —— 四处渠道 CHECK 只加值 'customs_data'，保留 manual / social 等历史值不改数据。
-- 运行身份：属主。幂等（可重跑）。
-- ============================================================================

-- 1. 渠道枚举：四处 CHECK 放开后按实库 0037 基线 + customs_data 重建
ALTER TABLE collection_source DROP CONSTRAINT IF EXISTS chk_source_channel;
ALTER TABLE inquiry_raw       DROP CONSTRAINT IF EXISTS chk_raw_channel;
ALTER TABLE inquiry           DROP CONSTRAINT IF EXISTS chk_inq_channel;
ALTER TABLE inquiry_draft     DROP CONSTRAINT IF EXISTS chk_draft_channel;

ALTER TABLE collection_source ADD CONSTRAINT chk_source_channel CHECK (channel_type IN
  ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','card','feishu_forward','gemini_search','customs_data','social'));
ALTER TABLE inquiry_raw ADD CONSTRAINT chk_raw_channel CHECK (channel IN
  ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','card','manual','feishu_forward','gemini_search','customs_data','social'));
ALTER TABLE inquiry ADD CONSTRAINT chk_inq_channel CHECK (channel IN
  ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','card','manual','feishu_forward','gemini_search','customs_data','social'));
ALTER TABLE inquiry_draft ADD CONSTRAINT chk_draft_channel CHECK (channel IN
  ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','card','manual','feishu_forward','gemini_search','customs_data','social'));

COMMENT ON COLUMN collection_source.channel_type IS '渠道类型：alibaba / mic / globalsources / email / website / whatsapp / facebook / instagram / linkedin / card / feishu_forward / gemini_search / customs_data（DB CHECK，另含历史兼容值 social；manual 见询盘表）';

-- 2. 分渠道背调方案字典（compliance_rule 展示/兼容）：补 customs_data 深调方案
UPDATE compliance_rule
   SET config = config || jsonb_build_object(
         'customs_data', jsonb_build_object(
           'channel','customs_data',
           'plan','deep',
           'dataSources', JSONB'["customs_bol_search","customs_trade_history"]',
           'trigger','manual_on_demand',
           'redlineList','sanction_full')
       ),
       updated_at = now()
 WHERE org_id = 1 AND code = 'diligence_channel' AND NOT (config ? 'customs_data');

-- 3. 预置背调数据源：海关数据（默认 ImportYeti 官方接入预设；apiKey 留空由弹窗录入）
INSERT INTO collection_source
  (org_id, channel_type, label, region, access_mode, quota_rps, health, owner_user_id, enabled, terms_note, scenarios, config)
VALUES
  (1, 'customs_data', '海关数据', 'cn', 'api', NULL, 'ok',
   (SELECT id FROM icap_user WHERE username = 'admin'),
   true,
   '海关提单/关单数据 API（参考 ImportYeti Data API / 腾道海关数据 API 接入规范）；专用于背调取证，仅 M3 选源单次手动发起，不参与询盘采集与定时调度',
   ARRAY['background_check']::varchar(32)[],
   '{"provider":"importyeti","apiEndpoint":"https://data.importyeti.com","searchPath":"/v1.0/powerquery/us-import/bols","httpMethod":"GET","authMode":"header_key","apiKeyName":"IYApiKey","catalog":"","tradeDirection":"import","lookbackDays":365,"hsCodes":"","productKeyword":"","excludeForwarders":true,"pageSize":50,"minShipments":1,"timeoutSec":60,"pullIntervalMin":null,"buyerParam":"importer","sellerParam":"exporter","startParam":"startDate","endParam":"endDate","hsParam":""}'::jsonb)
ON CONFLICT (org_id, channel_type, label) DO NOTHING;

-- 幂等保证：既有 customs_data 行必须关联背调场景（不触碰已录入的 config 凭据）
UPDATE collection_source
   SET scenarios = ARRAY['background_check']::varchar(32)[]
 WHERE org_id = 1 AND channel_type = 'customs_data' AND deleted_at IS NULL
   AND scenarios <> ARRAY['background_check']::varchar(32)[];

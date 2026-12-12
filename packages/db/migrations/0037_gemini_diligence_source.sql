-- ============================================================================
-- 0037 背调新增数据源（Gemini 联网搜索）+ 业务场景维度 + 摆渡任务场景化
-- -----------------------------------------------------------------------------
-- 背景：摆渡/采集需要区分两个业务场景 —— ① 询盘数据采集（定时自动 + 单次手动）
--   ② 背调采集（仅单次手动）。同时新增背调数据源渠道 gemini_search
--   （Google Gemini + Google Search grounding 联网检索），供 M3 背调页选源发起。
-- 影响面：
--   collection_source  —— 四处渠道 CHECK 枚举 + 新增 scenarios 数组列（场景关联）
--   ferry_task         —— 新增 scenario / trigger_mode / source_id / target_count
--   background_report  —— 新增 sources（本次背调选用的数据源快照，可追溯）
--   compliance_rule('diligence_channel') —— 补 gemini_search 深调方案
-- 策略（expand-contract 的 expand 段）：DB CHECK 只加值不删旧值（inquiry_raw 为仅追加表，
--   被 inquiry.raw_id 外键引用，硬删历史值风险高）；新列一律带 DEFAULT，存量行零改写即合法。
-- 运行身份：属主。幂等（可重跑）。
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. 渠道枚举：四处 CHECK 放开后重建为「旧值 + gemini_search」
--    （gemini_search 仅用于背调取证，不产生询盘原始件；但枚举统一加值可避免
--      后续把 Gemini 结果落入 inquiry_raw 时被 DB 约束挡住。）
-- ----------------------------------------------------------------------------
ALTER TABLE collection_source DROP CONSTRAINT IF EXISTS chk_source_channel;
ALTER TABLE inquiry_raw       DROP CONSTRAINT IF EXISTS chk_raw_channel;
ALTER TABLE inquiry           DROP CONSTRAINT IF EXISTS chk_inq_channel;
ALTER TABLE inquiry_draft     DROP CONSTRAINT IF EXISTS chk_draft_channel;

ALTER TABLE collection_source ADD CONSTRAINT chk_source_channel CHECK (channel_type IN
  ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','card','feishu_forward','gemini_search','social'));
ALTER TABLE inquiry_raw ADD CONSTRAINT chk_raw_channel CHECK (channel IN
  ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','card','manual','feishu_forward','gemini_search','social'));
ALTER TABLE inquiry ADD CONSTRAINT chk_inq_channel CHECK (channel IN
  ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','card','manual','feishu_forward','gemini_search','social'));
ALTER TABLE inquiry_draft ADD CONSTRAINT chk_draft_channel CHECK (channel IN
  ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','card','manual','feishu_forward','gemini_search','social'));

-- ----------------------------------------------------------------------------
-- 2. collection_source.scenarios：数据源 ↔ 业务场景关联（多值）
--    inquiry_collect   询盘数据采集（可定时自动 + 可单次手动）
--    background_check  背调采集（仅单次手动，由 M3 选源发起）
--    单源可同时属于两个场景（如企业邮箱既采询盘也做背调取证）。
-- ----------------------------------------------------------------------------
ALTER TABLE collection_source ADD COLUMN IF NOT EXISTS scenarios varchar(32)[]
  NOT NULL DEFAULT ARRAY['inquiry_collect']::varchar(32)[];

ALTER TABLE collection_source DROP CONSTRAINT IF EXISTS chk_source_scenarios_present;
ALTER TABLE collection_source ADD CONSTRAINT chk_source_scenarios_present CHECK (cardinality(scenarios) > 0);
ALTER TABLE collection_source DROP CONSTRAINT IF EXISTS chk_source_scenarios_enum;
ALTER TABLE collection_source ADD CONSTRAINT chk_source_scenarios_enum CHECK (
  scenarios <@ ARRAY['inquiry_collect','background_check']::varchar(32)[]);

CREATE INDEX IF NOT EXISTS idx_source_scenarios ON collection_source USING gin (scenarios);

COMMENT ON COLUMN collection_source.scenarios IS '业务场景集合：inquiry_collect 询盘数据采集 / background_check 背调采集（数组，可同属两场景；DB CHECK 限枚举且不得为空）';
COMMENT ON COLUMN collection_source.channel_type IS '渠道类型：alibaba / mic / globalsources / email / website / whatsapp / facebook / instagram / linkedin / card / feishu_forward / gemini_search（DB CHECK）';

-- 存量数据源回填场景关联：已配置的采集源「不动其配置」，仅额外声明其可用于背调取证。
-- gemini_search 为背调专用，不回填 inquiry_collect（不参与询盘采集，也不参与定时自动摆渡）。
UPDATE collection_source
   SET scenarios = ARRAY['inquiry_collect','background_check']::varchar(32)[]
 WHERE deleted_at IS NULL
   AND channel_type IN ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','card','feishu_forward')
   AND NOT (scenarios @> ARRAY['background_check']::varchar(32)[]);

-- ----------------------------------------------------------------------------
-- 3. ferry_task 场景化：一条摆渡任务属于哪个业务场景、由谁触发、服务哪个数据源
--    trigger_mode=auto  由调度器按 pullIntervalMin 定时入队
--    trigger_mode=manual 人工在界面点击「立即摆渡采集」/ 背调发起时入队
-- ----------------------------------------------------------------------------
ALTER TABLE ferry_task ADD COLUMN IF NOT EXISTS scenario varchar(32) NOT NULL DEFAULT 'inquiry_collect';
ALTER TABLE ferry_task ADD COLUMN IF NOT EXISTS trigger_mode varchar(8) NOT NULL DEFAULT 'auto';
ALTER TABLE ferry_task ADD COLUMN IF NOT EXISTS source_id bigint;
ALTER TABLE ferry_task ADD COLUMN IF NOT EXISTS target_count int NOT NULL DEFAULT 0;

ALTER TABLE ferry_task DROP CONSTRAINT IF EXISTS chk_ferry_scenario;
ALTER TABLE ferry_task ADD CONSTRAINT chk_ferry_scenario CHECK (scenario IN ('inquiry_collect','background_check'));
ALTER TABLE ferry_task DROP CONSTRAINT IF EXISTS chk_ferry_trigger;
ALTER TABLE ferry_task ADD CONSTRAINT chk_ferry_trigger CHECK (trigger_mode IN ('auto','manual'));

CREATE INDEX IF NOT EXISTS idx_ferry_scenario ON ferry_task (org_id, scenario, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ferry_source ON ferry_task (org_id, source_id, created_at DESC) WHERE source_id IS NOT NULL;

COMMENT ON COLUMN ferry_task.scenario     IS '业务场景：inquiry_collect 询盘数据采集 / background_check 背调采集（决定去程清单口径与是否允许定时触发）';
COMMENT ON COLUMN ferry_task.trigger_mode IS '触发方式：auto 调度器按自动采集间隔入队 / manual 人工单次发起（背调场景只允许 manual）';
COMMENT ON COLUMN ferry_task.source_id    IS '关联数据源 collection_source.id（可空：批量/混合任务不落单源）';
COMMENT ON COLUMN ferry_task.target_count IS '本次出境的目标条数（背调=选定主体数，询盘=待采集目标数）';

-- ----------------------------------------------------------------------------
-- 4. background_report.sources：记录本次背调选用的数据源快照（名称/渠道/区域），
--    用于报告可追溯（"这条结论来自哪个源"）与后续复现。
-- ----------------------------------------------------------------------------
ALTER TABLE background_report ADD COLUMN IF NOT EXISTS sources jsonb NOT NULL DEFAULT '[]'::jsonb;
COMMENT ON COLUMN background_report.sources IS '本次背调选用的数据源快照 jsonb 数组：[{id,channel,label,region,accessMode}]（无源=沿用分渠道默认方案）';

-- ----------------------------------------------------------------------------
-- 5. 分渠道背调方案：补 gemini_search（深调 + 联网检索 + 全名单；仅按需手动触发）
-- ----------------------------------------------------------------------------
UPDATE compliance_rule
   SET config = config || jsonb_build_object(
         'gemini_search', jsonb_build_object(
           'channel','gemini_search',
           'plan','deep',
           'dataSources', JSONB'["gemini_web_search","public_profile_render","domain_registry"]',
           'trigger','manual_on_demand',
           'redlineList','sanction_full')
       ),
       updated_at = now()
 WHERE org_id = 1 AND code = 'diligence_channel' AND NOT (config ? 'gemini_search');

-- ----------------------------------------------------------------------------
-- 6. 预置背调数据源：Gemini 联网搜索（sg 侧 API 接入，仅背调场景，无自动采集间隔）
--    apiKey 为敏感项：不落明文，交由 M8 配置弹窗录入（留空即不改）；此处仅占位。
--    region='sg' —— 境外联网检索在新加坡前置区执行，结果经摆渡回程落广州。
-- ----------------------------------------------------------------------------
INSERT INTO collection_source
  (org_id, channel_type, label, region, access_mode, quota_rps, health, owner_user_id, enabled, terms_note, scenarios, config)
VALUES
  (1, 'gemini_search', 'Gemini 联网搜索', 'sg', 'api', 2, 'ok',
   (SELECT id FROM icap_user WHERE username = 'admin'),
   true,
   'Google Gemini generateContent + Google Search grounding 联网检索；背调按需单次调用，不参与定时自动采集',
   ARRAY['background_check']::varchar(32)[],
   '{"model":"gemini-2.5-pro","apiEndpoint":"https://generativelanguage.googleapis.com/v1beta/models","searchGrounding":true,"timeoutSec":60,"maxOutputTokens":2048,"language":"en"}'::jsonb)
ON CONFLICT (org_id, channel_type, label) DO NOTHING;

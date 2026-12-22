-- ============================================================================
-- Migration 0058 — 按业务 Agent 配置大模型选择（M9-10 系统设置可维护）
-- agent_model_config：一行一类业务 Agent（12 类），维护其「针对不同工作所用大模型」：
--   提供商 / 模型名 / 兼容端点 / 采样参数 / 降级备选 / 启停。敏感项 apiKey 落 config jsonb
--   （走 domain/src/config/mask.ts：接口不回显、留空=不改），留空则运行时回落全局 LLM_API_KEY。
--   本阶段 agent-core 为占位，配置面先就绪，运行时接入后按 agent_code 读取生效。
--   编号口径见 ICAP 思维导图 V2.0（一级 M1..M11 = 导航顺序；系统设置 = M9）。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 模型选择配置表 ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS agent_model_config (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id         int          NOT NULL DEFAULT 1,
  agent_code     varchar(48)  NOT NULL,                     -- 稳定编码（幂等锚，运行时按此读取）
  agent_name     varchar(64)  NOT NULL,                     -- 中文展示名
  provider       varchar(32)  NOT NULL,                     -- qwen / bailian / openai_compatible / gemini / custom
  model          varchar(96)  NOT NULL,                     -- 模型名
  base_url       varchar(255),                              -- OpenAI 兼容端点（可空）
  temperature    numeric(3,2) NOT NULL DEFAULT 0.30,        -- 采样温度 0.00–1.00
  max_tokens     int          NOT NULL DEFAULT 2048,        -- 单次输出上限
  timeout_sec    int          NOT NULL DEFAULT 60,          -- 调用超时（秒）
  fallback_model varchar(96),                               -- 降级备选模型（空=模板+人工兜底）
  config         jsonb        NOT NULL DEFAULT '{}'::jsonb, -- 仅敏感项：apiKey（掩码不回显、留空=不改）
  enabled        boolean      NOT NULL DEFAULT true,        -- 停用则该 Agent 回落全局默认模型
  note           text,
  created_at     timestamptz  NOT NULL DEFAULT now(),
  updated_at     timestamptz  NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  CONSTRAINT chk_amc_provider CHECK (provider IN ('qwen','bailian','openai_compatible','gemini','custom')),
  CONSTRAINT chk_amc_temp CHECK (temperature >= 0 AND temperature <= 2)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_amc_code ON agent_model_config (org_id, agent_code) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_amc_list ON agent_model_config (org_id, enabled, id) WHERE deleted_at IS NULL;
CREATE TRIGGER trg_amc_updated BEFORE UPDATE ON agent_model_config
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2) 授权 + RLS --------------------------------------------------------------
DO $$
BEGIN
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON agent_model_config TO icap_app';
  EXECUTE 'ALTER TABLE agent_model_config ENABLE ROW LEVEL SECURITY';
  DROP POLICY IF EXISTS org_isolation ON agent_model_config;
  CREATE POLICY org_isolation ON agent_model_config USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id());
END $$;

-- 3) 种子：12 类业务 Agent 各一行（默认值可维护，非硬编码口径来源）------------
INSERT INTO agent_model_config
  (org_id, agent_code, agent_name, provider, model, temperature, fallback_model, enabled, note)
VALUES
  (1, 'tripgate',        '三道关 Agent（过滤/识别/查重）', 'qwen', 'qwen-plus',  0.20, 'qwen-turbo', true, 'M2-01/M2-02：来件过滤、要素识别、查重与 ABCD 分级；判定类低温度'),
  (1, 'profile',         '画像 Agent',                     'qwen', 'qwen-plus',  0.20, 'qwen-turbo', true, 'M2/M5：客户与联系人结构化画像抽取'),
  (1, 'diligence',       '背调 Agent',                     'qwen', 'qwen-max',   0.20, 'qwen-plus',  true, 'M3-01/M3-03：背调取证与绿/黄/红分层判定；需较强推理'),
  (1, 'assign_match',    '分派匹配 Agent',                 'qwen', 'qwen-plus',  0.20, 'qwen-turbo', true, 'M3-02：按销售画像（区域/产品线/语言/资深级/负载）自动匹配分派'),
  (1, 'first_followup',  '首响/跟进草稿 Agent',            'qwen', 'qwen-max',   0.70, 'qwen-plus',  true, 'M3-04：首响与多轮跟进草稿生成；100% 人工审定后方可发送'),
  (1, 'quotation',       '报价辅助 Agent',                 'qwen', 'qwen-plus',  0.30, 'qwen-turbo', true, 'M3：结构化报价要素与说明辅助'),
  (1, 'pi_contract',     'PI/合同 Agent',                  'qwen', 'qwen-plus',  0.20, 'qwen-turbo', true, 'M3：形式发票 / 合同条款生成辅助（承诺类须主管审定）'),
  (1, 'negotiation',     '谈判助手 Agent',                 'qwen', 'qwen-max',   0.60, 'qwen-plus',  true, 'M3：议价与谈判话术建议'),
  (1, 'sample_followup', '寄样跟进 Agent',                 'qwen', 'qwen-plus',  0.30, 'qwen-turbo', true, 'M3：寄样节点跟进与提醒文案'),
  (1, 'market_insight',  '市场洞察 Agent',                 'qwen', 'qwen-max',   0.50, 'qwen-plus',  true, 'M4-05：市场洞察与自动报告（规划中）'),
  (1, 'advisory',        '预警建议 Agent',                 'qwen', 'qwen-plus',  0.30, 'qwen-turbo', true, 'M4-06：阶段超时预警与建议生成；采纳才执行'),
  (1, 'bi_report',       'BI 报告 Agent',                  'qwen', 'qwen-max',   0.40, 'qwen-plus',  true, 'M4：经营看板与 BI 报告自动生成')
ON CONFLICT (org_id, agent_code) WHERE deleted_at IS NULL DO NOTHING;

-- 4) 字段注释 ----------------------------------------------------------------
COMMENT ON TABLE agent_model_config IS
  '按业务 Agent 配置大模型选择（M9-10 系统设置可维护）：12 类 Agent 各一行，维护所用模型/参数/降级/启停；编号见思维导图 V2.0';
COMMENT ON COLUMN agent_model_config.agent_code IS '稳定编码（幂等锚，运行时按此为键读取所选模型）';
COMMENT ON COLUMN agent_model_config.agent_name IS '中文展示名（对应 PRD 第五章 12 类 Agent）';
COMMENT ON COLUMN agent_model_config.provider IS '大模型提供商：qwen/bailian/openai_compatible/gemini/custom（DB CHECK）';
COMMENT ON COLUMN agent_model_config.model IS '模型名（该 Agent 首选）';
COMMENT ON COLUMN agent_model_config.base_url IS 'OpenAI 兼容端点；留空回落全局 LLM_BASE_URL';
COMMENT ON COLUMN agent_model_config.temperature IS '采样温度 0.00–2.00；判定类低、文案类高';
COMMENT ON COLUMN agent_model_config.max_tokens IS '单次输出 token 上限';
COMMENT ON COLUMN agent_model_config.timeout_sec IS '调用超时（秒）';
COMMENT ON COLUMN agent_model_config.fallback_model IS '降级备选模型；为空则降级为「模板 + 人工兜底」';
COMMENT ON COLUMN agent_model_config.config IS '敏感项 JSONB（仅 apiKey）：接口不回显、留空=不改；为空回落全局 LLM_API_KEY';
COMMENT ON COLUMN agent_model_config.enabled IS '启用开关：停用则该 Agent 回落全局默认模型配置';

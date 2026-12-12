-- =============================================================================
-- 0034 采集渠道口径：取消「社媒 social」，细化为 facebook / instagram / linkedin
-- -----------------------------------------------------------------------------
-- 背景：渠道枚举原有一个笼统的 social（社媒私信）。按需求拆分为三个具体社媒平台。
-- 影响面：collection_source / inquiry_raw / inquiry / inquiry_draft 四处 DB CHECK 枚举；
--         compliance_rule('diligence_channel') 分渠道背调方案 JSON；相关列注释。
-- 策略（expand-contract 的 expand 段）：DB CHECK 采用向后兼容的“加值”方式——
--   新增 facebook/instagram/linkedin，同时暂时保留 social 以放行历史仅追加行
--   （inquiry_raw 有 append-only 触发器且被 inquiry.raw_id 外键引用，硬删需拆链，风险高）。
--   应用层枚举（domain CHANNELS / DILIGENCE_CHANNELS、前端 labels/CHANNELS 选项）已彻底移除 social，
--   故新数据不会再写入 social；重跑 demo_seed.sql 会重建全部演示数据，届时库内不再残留 social 行。
-- =============================================================================

-- 1. 四处 CHECK：放开后重建为「旧值 + 三平台」（保留 social 兼容历史仅追加行）
ALTER TABLE collection_source DROP CONSTRAINT IF EXISTS chk_source_channel;
ALTER TABLE inquiry_raw       DROP CONSTRAINT IF EXISTS chk_raw_channel;
ALTER TABLE inquiry           DROP CONSTRAINT IF EXISTS chk_inq_channel;
ALTER TABLE inquiry_draft     DROP CONSTRAINT IF EXISTS chk_draft_channel;

ALTER TABLE collection_source ADD CONSTRAINT chk_source_channel CHECK (channel_type IN
  ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','social','card','feishu_forward'));
ALTER TABLE inquiry_raw ADD CONSTRAINT chk_raw_channel CHECK (channel IN
  ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','social','card','manual','feishu_forward'));
ALTER TABLE inquiry ADD CONSTRAINT chk_inq_channel CHECK (channel IN
  ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','social','card','manual','feishu_forward'));
ALTER TABLE inquiry_draft ADD CONSTRAINT chk_draft_channel CHECK (channel IN
  ('alibaba','mic','globalsources','email','website','whatsapp','facebook','instagram','linkedin','social','card','manual','feishu_forward'));

-- 2. 分渠道背调方案：social 深调查询项替换为三个社媒平台（均为深调 + 全名单）
UPDATE compliance_rule
   SET config = (config - 'social')
       || jsonb_build_object(
            'facebook',  jsonb_build_object('channel','facebook', 'plan','deep','dataSources',JSONB'["public_profile_render","third_party_enrich"]','trigger','on_new_inquiry','redlineList','sanction_full'),
            'instagram', jsonb_build_object('channel','instagram','plan','deep','dataSources',JSONB'["public_profile_render","third_party_enrich"]','trigger','on_new_inquiry','redlineList','sanction_full'),
            'linkedin',  jsonb_build_object('channel','linkedin', 'plan','deep','dataSources',JSONB'["public_profile_render","third_party_enrich"]','trigger','on_new_inquiry','redlineList','sanction_full')
          ),
       updated_at = now()
 WHERE org_id = 1 AND code = 'diligence_channel' AND config ? 'social';

-- 3. 同步列注释（去除 social，补三平台）
COMMENT ON COLUMN inquiry.channel                IS '来源渠道：alibaba / mic / globalsources / email / website / whatsapp / facebook / instagram / linkedin / card / manual / feishu_forward（DB CHECK 限枚举）';
COMMENT ON COLUMN collection_source.channel_type IS '渠道类型：alibaba / mic / globalsources / email / website / whatsapp / facebook / instagram / linkedin / card / feishu_forward（DB CHECK）';
COMMENT ON COLUMN inquiry_draft.channel          IS '拟发送渠道：email / whatsapp / facebook / instagram / linkedin / alibaba 等（DB CHECK 枚举，含 manual 与 feishu_forward）';
COMMENT ON COLUMN consent_record.channel         IS '许可适用渠道（email / whatsapp / facebook / instagram / linkedin 等，逐渠道独立授权）';

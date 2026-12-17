-- ============================================================================
-- Migration 0048 — 8 级漏斗阶段更名 + S5 线索跟进拆三档子阶段
-- 口径（2026-12 用户定）：
--   * 主阶段更名（码值不变）：S1 询盘采集 / S2 询盘审核 / S3 线索分派 / S4 背调 /
--     S5 线索跟进 / S6 报价 / S7 寄样 / S8 赢单。
--   * S5 线索跟进内含三档子阶段：S5-1 首响 → S5-2 二次跟进 → S5-3 三次跟进（只允许相邻推进）。
--     主阶段仍为 S5（漏斗统计保持 8 档），子阶段单独落在事件流与只读投影上。
--   * 超时规则键扩为 10 档：S5 主阶段不再单独计时，由三档子阶段承接（应用层 domain 口径）。
--   * 存量：原 S5「已首响」= 首响已发出 → 归入 S5-2 二次跟进。
--     funnel_event 仅追加（不可改写历史），故以「追加补偿事件 + 投影同步回写」表达。
-- 运行身份：属主。幂等（ADD COLUMN IF NOT EXISTS / 条件 INSERT / 条件 UPDATE）。
-- ============================================================================

-- 1) 事件流：补子阶段列 -------------------------------------------------------
ALTER TABLE funnel_event ADD COLUMN IF NOT EXISTS from_sub_stage varchar(6);
ALTER TABLE funnel_event ADD COLUMN IF NOT EXISTS to_sub_stage   varchar(6);

ALTER TABLE funnel_event DROP CONSTRAINT IF EXISTS chk_fe_sub_stage;
ALTER TABLE funnel_event ADD CONSTRAINT chk_fe_sub_stage CHECK (
  (from_sub_stage IS NULL
    OR (from_stage IS NOT DISTINCT FROM 'S5' AND from_sub_stage IN ('S5-1','S5-2','S5-3')))
  AND (to_sub_stage IS NULL
    OR (to_stage = 'S5' AND to_sub_stage IN ('S5-1','S5-2','S5-3')))
);

-- 2) 投影列：inquiry.funnel_sub_stage（只读投影，仅 icap_projection 可写）------
ALTER TABLE inquiry ADD COLUMN IF NOT EXISTS funnel_sub_stage varchar(6);

ALTER TABLE inquiry DROP CONSTRAINT IF EXISTS chk_inq_sub_stage;
ALTER TABLE inquiry ADD CONSTRAINT chk_inq_sub_stage CHECK (
  funnel_sub_stage IS NULL
    OR (funnel_stage = 'S5' AND funnel_sub_stage IN ('S5-1','S5-2','S5-3'))
);

CREATE INDEX IF NOT EXISTS idx_inq_sub_stage
  ON inquiry (org_id, funnel_sub_stage)
  WHERE deleted_at IS NULL AND funnel_sub_stage IS NOT NULL;

-- 3) 投影写保护：列级授权 + 守卫触发器纳入新投影列 ---------------------------
--    icap_app 在 0008 已被整表 REVOKE UPDATE，新列默认无写权，无需额外收回。
GRANT UPDATE (funnel_stage, funnel_sub_stage, stage_entered_at, updated_at)
  ON inquiry TO icap_projection;

CREATE OR REPLACE FUNCTION trg_inquiry_projection_guard_fn() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  replica boolean := current_setting('session_replication_role', true) = 'replica';
BEGIN
  IF replica THEN
    RETURN NEW; -- 受信运维/测试清理放行
  END IF;
  IF (NEW.funnel_stage IS DISTINCT FROM OLD.funnel_stage
      OR NEW.funnel_sub_stage IS DISTINCT FROM OLD.funnel_sub_stage
      OR NEW.stage_entered_at IS DISTINCT FROM OLD.stage_entered_at)
     AND current_user NOT IN ('icap_projection', 'postgres') THEN
    RAISE EXCEPTION 'projection_guard: 仅 icap_projection 可改漏斗投影列 (current_user=%, inquiry.id=%)', current_user, OLD.id
      USING ERRCODE = '42501';
  END IF;
  IF (NEW.owner_person_id IS DISTINCT FROM OLD.owner_person_id)
     AND current_user NOT IN ('icap_ownership_sync', 'postgres') THEN
    RAISE EXCEPTION 'projection_guard: 仅 icap_ownership_sync 可改归属投影列 (current_user=%, inquiry.id=%)', current_user, OLD.id
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

-- 4) 存量迁移：原 S5「已首响」→ S5-2 二次跟进 --------------------------------
--    追加补偿事件（事件流仅追加，历史 to_stage='S5' 的旧事件原样保留）；
--    投影同步回写 funnel_sub_stage，并把 stage_entered_at 对齐补偿事件时刻
--    （视为刚进入 S5-2 二次跟进环节，超时重新起算；与末条事件保持一致，避免对账差异）。
INSERT INTO funnel_event (org_id, inquiry_id, from_stage, to_stage, from_sub_stage, to_sub_stage, event_type, actor_agent, reason)
SELECT i.org_id, i.id, 'S5', 'S5', NULL, 'S5-2', 'migrate', 'funnel_migration',
       '阶段体系调整：原「已首响」归入 S5-2 二次跟进（首响已发出）'
  FROM inquiry i
 WHERE i.funnel_stage = 'S5' AND i.deleted_at IS NULL AND i.funnel_sub_stage IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM funnel_event fe
      WHERE fe.inquiry_id = i.id AND fe.to_stage = 'S5' AND fe.to_sub_stage IS NOT NULL
   );

UPDATE inquiry
   SET funnel_sub_stage = 'S5-2', stage_entered_at = now()
 WHERE funnel_stage = 'S5' AND deleted_at IS NULL AND funnel_sub_stage IS NULL;

-- 5) 注释（与 0022/0028 注释纪律一致：新增列必须带注释）----------------------
COMMENT ON COLUMN inquiry.funnel_stage IS '漏斗阶段只读投影：S1 询盘采集 / S2 询盘审核 / S3 线索分派 / S4 背调 / S5 线索跟进 / S6 报价 / S7 寄样 / S8 赢单 / lost。唯一写来源是 funnel_event 事件重放（icap_projection 角色），业务账号无该列 UPDATE 权限且受 trg_inquiry_projection_guard 守卫；人工改阶段须走漏斗事件接口';
COMMENT ON COLUMN inquiry.funnel_sub_stage IS 'S5 线索跟进内的跟进环节只读投影：S5-1 首响 / S5-2 二次跟进 / S5-3 三次跟进；仅当 funnel_stage=''S5'' 时非空，其余阶段恒为 NULL。写保护同 funnel_stage（仅 icap_projection 可写）';
COMMENT ON COLUMN funnel_event.from_stage IS '变更前阶段；该询盘首条事件可为 NULL';
COMMENT ON COLUMN funnel_event.to_stage IS '变更后阶段 S1…S8 / lost（DB CHECK）；投影值取按 created_at 排序的最后一条事件的 to_stage';
COMMENT ON COLUMN funnel_event.from_sub_stage IS '变更前跟进环节：仅当 from_stage=''S5'' 时非空，取 S5-1 / S5-2 / S5-3；阶段体系调整（0048）之前的历史事件为 NULL';
COMMENT ON COLUMN funnel_event.to_sub_stage IS '变更后跟进环节：仅当 to_stage=''S5'' 时非空，取 S5-1 首响 / S5-2 二次跟进 / S5-3 三次跟进；S5 内部只允许相邻推进；投影 inquiry.funnel_sub_stage 取末条事件的本列';

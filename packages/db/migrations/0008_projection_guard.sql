-- ============================================================================
-- Migration 0008 — funnel_stage/stage_entered_at/owner_person_id 投影写保护（WP-07 / PRD 8.3、D3.4）
-- 双层：①列级 GRANT（icap_app 无投影列 UPDATE 权）②触发器 trg_inquiry_projection_guard
--   （拒非专用角色改投影列，session_replication_role=replica 受信运维放行）。
-- 专用角色：icap_projection 改漏斗投影列；icap_ownership_sync 改归属投影列。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) 列级授权（icap_app 仅可改业务列，投影列不可直写）----------------------
REVOKE UPDATE ON inquiry FROM icap_app;
GRANT UPDATE (customer_id, raw_id, elements, purchase_stage, score, level, triage,
              confidence, sla_due_at, source, status, embedding, updated_at, deleted_at)
  ON inquiry TO icap_app;

-- 2) 投影/归属专用角色授权 --------------------------------------------------
GRANT USAGE ON SCHEMA public TO icap_projection, icap_ownership_sync;
GRANT SELECT ON inquiry TO icap_projection, icap_ownership_sync;
GRANT UPDATE (funnel_stage, stage_entered_at, updated_at) ON inquiry TO icap_projection;
GRANT UPDATE (owner_person_id, updated_at) ON inquiry TO icap_ownership_sync;
-- 投影器需读取事件流重放
GRANT SELECT ON funnel_event TO icap_projection;

-- 3) 投影守卫触发器函数 -----------------------------------------------------
CREATE OR REPLACE FUNCTION trg_inquiry_projection_guard_fn() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  replica boolean := current_setting('session_replication_role', true) = 'replica';
BEGIN
  IF replica THEN
    RETURN NEW; -- 受信运维/测试清理放行
  END IF;
  IF (NEW.funnel_stage IS DISTINCT FROM OLD.funnel_stage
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

DROP TRIGGER IF EXISTS trg_inquiry_projection_guard ON inquiry;
CREATE TRIGGER trg_inquiry_projection_guard
  BEFORE UPDATE ON inquiry
  FOR EACH ROW EXECUTE FUNCTION trg_inquiry_projection_guard_fn();

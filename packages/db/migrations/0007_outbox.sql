-- ============================================================================
-- Migration 0007 — Outbox 事件表 outbox_event（WP-06 / 横切一致性，D3.22 M-06）
-- 与业务表同事务写入（禁止先写后发）；relay 投递 BullMQ，指数退避 + DLQ。
-- 保证"归属变更→inquiry.owner_person_id 投影同步""阶段事件→投影重放"最终一致。
-- 运行身份：属主。幂等。
-- ============================================================================

CREATE TABLE IF NOT EXISTS outbox_event (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id       int          NOT NULL DEFAULT 1,
  topic        varchar(64)  NOT NULL,                 -- ownership.changed / funnel.projected / ...
  payload      jsonb        NOT NULL DEFAULT '{}',
  dedup_key    varchar(160),                           -- 幂等键（如 ownership:<id>:<ts>）
  status       varchar(12)  NOT NULL DEFAULT 'pending',-- pending/dispatched/failed/dead
  attempts     int          NOT NULL DEFAULT 0,
  last_error   text,
  created_at   timestamptz  NOT NULL DEFAULT now(),
  dispatched_at timestamptz,
  CONSTRAINT chk_outbox_status CHECK (status IN ('pending','dispatched','failed','dead'))
);
CREATE INDEX IF NOT EXISTS idx_outbox_pending ON outbox_event (status, created_at) WHERE status IN ('pending','failed');
CREATE INDEX IF NOT EXISTS idx_outbox_topic ON outbox_event (org_id, topic, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_outbox_dedup ON outbox_event (dedup_key) WHERE dedup_key IS NOT NULL;

-- relay 需改状态，故授 UPDATE（非仅追加表）；RLS 隔离
GRANT SELECT, INSERT, UPDATE ON outbox_event TO icap_app;
ALTER TABLE outbox_event ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_isolation ON outbox_event;
CREATE POLICY org_isolation ON outbox_event
  USING (org_id = current_org_id()) WITH CHECK (org_id = current_org_id());

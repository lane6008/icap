-- ============================================================================
-- Migration 0040 — 升级事项可关联系统运行异常对象（M1-01-02 / M1-01-05 / M1-03）
-- 口径（用户 2026-12-12）：「采集、出站异常信息队列 —— 处理（提交系统管理员（弹框，说明））」
--   即一线岗可把「某条采集源异常 / 某条出站事件异常」直接提交给系统管理员。
--   0039 只扩了 queue_type，review_queue.ref_type 仍限 inquiry/customer/raw/draft/deal，
--   无法指向 collection_source / outbox_event，故本迁移把两类运维对象纳入合法取值。
-- 说明：先把 ref_type 放宽到 varchar(32)（原 varchar(16) 容不下 collection_source），再扩 CHECK 取值集合；
--       不改列语义 / 不加索引（沿用 0039 的 idx_rq_assigned_role 部分索引）；
--       不新增能力点，故无需双表回灌。运行身份：属主。幂等。
-- ============================================================================

ALTER TABLE review_queue ALTER COLUMN ref_type TYPE varchar(32);

ALTER TABLE review_queue DROP CONSTRAINT IF EXISTS chk_rq_ref;
ALTER TABLE review_queue ADD CONSTRAINT chk_rq_ref CHECK (ref_type IN
  ('inquiry','customer','raw','draft','deal','collection_source','outbox_event'));

COMMENT ON COLUMN review_queue.ref_type IS
  '关联对象类型：inquiry / customer / raw / draft / deal / collection_source / outbox_event（DB CHECK）；后两类为「提交系统管理员」的采集与出站异常对象';

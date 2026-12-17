-- 清理 followup_page_selfcheck 遗留的临时数据（上一轮数组参数报错导致未删净）
SET session_replication_role = replica;

CREATE TEMP TABLE t_inq AS
  SELECT id, customer_id, raw_id FROM inquiry WHERE org_id = 1 AND external_ref LIKE 'selftest-fup-%';
CREATE TEMP TABLE t_draft AS
  SELECT d.id FROM inquiry_draft d JOIN t_inq t ON d.inquiry_id = t.id;

DELETE FROM review_queue WHERE org_id = 1 AND ref_type = 'draft' AND ref_id IN (SELECT id FROM t_draft);
DELETE FROM agent_audit_event WHERE org_id = 1 AND tool_id = 'followup.agent';
DELETE FROM inquiry_draft WHERE id IN (SELECT id FROM t_draft);
DELETE FROM funnel_event WHERE org_id = 1 AND inquiry_id IN (SELECT id FROM t_inq);
DELETE FROM background_report WHERE org_id = 1 AND inquiry_id IN (SELECT id FROM t_inq);
DELETE FROM consent_record WHERE org_id = 1 AND customer_id IN (SELECT DISTINCT customer_id FROM t_inq WHERE customer_id IS NOT NULL);
DELETE FROM send_exception WHERE org_id = 1 AND customer_id IN (SELECT DISTINCT customer_id FROM t_inq WHERE customer_id IS NOT NULL);
DELETE FROM ownership WHERE org_id = 1 AND entity_type = 'customer' AND entity_id IN (SELECT DISTINCT customer_id FROM t_inq WHERE customer_id IS NOT NULL);
DELETE FROM contact WHERE org_id = 1 AND name = 'Mr Tester' AND customer_id IN (SELECT DISTINCT customer_id FROM t_inq WHERE customer_id IS NOT NULL);
DELETE FROM inquiry WHERE id IN (SELECT id FROM t_inq);
DELETE FROM inquiry_raw WHERE id IN (SELECT DISTINCT raw_id FROM t_inq WHERE raw_id IS NOT NULL);
DELETE FROM customer WHERE id IN (SELECT DISTINCT customer_id FROM t_inq WHERE customer_id IS NOT NULL);

RESET session_replication_role;
SELECT
  (SELECT count(*) FROM inquiry WHERE org_id = 1 AND external_ref LIKE 'selftest-fup-%') AS left_inq,
  (SELECT count(*) FROM customer WHERE org_id = 1 AND company_name LIKE 'Selfcheck Followup %') AS left_cust,
  (SELECT count(*) FROM inquiry_draft WHERE org_id = 1 AND subject IN ('Quotation and lead time', 'Quotation')) AS left_draft;

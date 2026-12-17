// 清理 sg_intake_selfcheck.mjs 产生的自测数据（仅按 run 前缀/公司名精确命中，不动真实业务数据）。
// 仅追加表（inquiry_raw / funnel_event / agent_audit_event）用 session_replication_role=replica 绕过触发器，
// 与 apps/icap-api 各 *.test.ts 的 purge() 同口径；agent_audit_event 属审计留痕，保留不删。
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

const c = await ownerPool.connect();
const out = [];
try {
  await c.query('BEGIN');
  await c.query('SET LOCAL session_replication_role = replica');

  const inq = await c.query(`SELECT id, customer_id FROM inquiry WHERE raw_id IN (SELECT id FROM inquiry_raw WHERE external_ref LIKE 'sgselfcheck-%')`);
  const inquiryIds = inq.rows.map((r) => Number(r.id));
  const cust = await c.query(`SELECT id FROM customer WHERE company_name LIKE 'SG Selfcheck%' OR dedup_key LIKE 'sgselfcheck-%'`);
  const customerIds = [...new Set([...inq.rows.map((r) => (r.customer_id != null ? Number(r.customer_id) : null)).filter(Boolean), ...cust.rows.map((r) => Number(r.id))])];

  const del = async (label, sql, params) => {
    const r = await c.query(sql, params);
    out.push(`${label}: ${r.rowCount}`);
  };

  if (inquiryIds.length > 0) {
    await del('funnel_event', `DELETE FROM funnel_event WHERE inquiry_id = ANY($1::bigint[])`, [inquiryIds]);
    await del('review_queue(inquiry)', `DELETE FROM review_queue WHERE ref_type='inquiry' AND ref_id = ANY($1::bigint[])`, [inquiryIds]);
    await del('ownership(inquiry)', `DELETE FROM ownership WHERE entity_type='inquiry' AND entity_id = ANY($1::bigint[])`, [inquiryIds]);
  }
  if (customerIds.length > 0) {
    await del('ownership(customer)', `DELETE FROM ownership WHERE entity_type='customer' AND entity_id = ANY($1::bigint[])`, [customerIds]);
    await del('outbox_event', `DELETE FROM outbox_event WHERE payload->>'entityId' = ANY($1::text[])`, [customerIds.map(String)]);
    await del('contact', `DELETE FROM contact WHERE customer_id = ANY($1::bigint[])`, [customerIds]);
    await del('review_queue(customer)', `DELETE FROM review_queue WHERE ref_type='customer' AND ref_id = ANY($1::bigint[])`, [customerIds]);
    await del('background_report', `DELETE FROM background_report WHERE customer_id = ANY($1::bigint[])`, [customerIds]);
  }
  await del('inquiry', `DELETE FROM inquiry WHERE raw_id IN (SELECT id FROM inquiry_raw WHERE external_ref LIKE 'sgselfcheck-%')`);
  await del('inquiry_raw', `DELETE FROM inquiry_raw WHERE external_ref LIKE 'sgselfcheck-%'`);
  if (customerIds.length > 0) {
    await del('customer', `DELETE FROM customer WHERE id = ANY($1::bigint[])`, [customerIds]);
  }
  await del('rule_change_request', `DELETE FROM rule_change_request WHERE reason LIKE '自测 sgselfcheck-%'`);

  await c.query('COMMIT');
} catch (e) {
  await c.query('ROLLBACK');
  console.error('cleanup failed:', e.message);
  process.exitCode = 1;
} finally {
  c.release();
  await ownerPool.end();
}
console.log(out.join('\n'));

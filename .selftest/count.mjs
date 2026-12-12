// 精确行数盘点（pg_stat 估算不可靠，逐表 count）
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const T = ['person', 'department', 'icap_user', 'icap_user_role', 'collection_source', 'inquiry_raw',
  'inquiry', 'funnel_event', 'review_queue', 'customer', 'contact', 'ownership', 'background_report',
  'quotation', 'approval_node', 'inquiry_draft', 'consent_record', 'send_exception', 'knowledge_entry',
  'knowledge_reference', 'knowledge_verification', 'work_calendar', 'assign_profile', 'assign_rule',
  'feishu_event', 'ferry_task', 'outbox_event', 'data_snapshot', 'risk_gate_config', 'compliance_gate',
  'compliance_rule', 'agent_policy', 'agent_audit_event', 'icap_setting', 'icap_verify_challenge',
  'icap_password_reset', 'mv_funnel_stage'];
for (const t of T) {
  const r = await ownerPool.query(`SELECT count(*)::int AS n FROM ${t}`);
  console.log(`${t}=${r.rows[0].n}`);
}
const link = await ownerPool.query(`SELECT count(*)::int AS total,
  count(*) FILTER (WHERE raw_id IS NULL)::int AS no_raw,
  count(*) FILTER (WHERE customer_id IS NULL)::int AS no_cust,
  count(*) FILTER (WHERE owner_person_id IS NULL)::int AS no_owner FROM inquiry`);
console.log('inquiry links', JSON.stringify(link.rows[0]));
const rawlink = await ownerPool.query(`SELECT count(*)::int AS n FROM inquiry_raw r
  WHERE EXISTS (SELECT 1 FROM inquiry i WHERE i.raw_id = r.id)`);
console.log('raw linked to inquiry', JSON.stringify(rawlink.rows[0]));
await ownerPool.end();

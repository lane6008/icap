// 列出各表 character 列的去重取值，用于补全中文枚举映射。
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const TABLES = ['inquiry','inquiry_raw','funnel_event','review_queue','quotation','approval_node','inquiry_draft',
  'background_report','knowledge_entry','knowledge_reference','knowledge_verification','customer','contact',
  'ownership','consent_record','send_exception','collection_source','assign_rule','assign_profile','feishu_event',
  'ferry_task','outbox_event','data_snapshot','risk_gate_config','agent_policy','agent_audit_event','compliance_rule',
  'compliance_gate','work_calendar','icap_user','icap_role_permission'];
const cols = await ownerPool.query(
  `SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema='public' AND data_type LIKE 'character%' AND table_name = ANY($1::text[])
    ORDER BY table_name, ordinal_position`, [TABLES]);
for (const c of cols.rows) {
  const r = await ownerPool.query(
    `SELECT DISTINCT ${c.column_name} AS v FROM ${c.table_name} LIMIT 14`);
  const vals = r.rows.map((x) => x.v).filter((x) => x != null);
  if (vals.length && vals.length <= 14) console.log(`${c.table_name}.${c.column_name} = ${vals.join(' | ')}`);
}
await ownerPool.end();

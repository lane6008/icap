// d5 实库核对：0080 迁移落地、signer 角色/授权、external 存量、历史留痕字段。
// 运行：$env:PGSQL_PASSWORD='1234'; node .selftest\signer_0080_dbcheck.mjs
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const c = ownerPool;
const q = async (label, sql) => {
  try {
    const r = await c.query(sql);
    console.log(label, JSON.stringify(r.rows));
  } catch (e) {
    console.log(label, 'ERR', e.message);
  }
};
await q('migrations:', `SELECT version FROM icap_schema_migrations WHERE version LIKE '0079%' OR version LIKE '0080%' ORDER BY version`);
await q('role:', `SELECT code, name FROM icap_role WHERE code='signer'`);
await q('signer_caps:', `SELECT capability, effect, scope FROM icap_role_permission WHERE role_code='signer' ORDER BY capability`);
await q('signer_caps_default:', `SELECT capability, effect, scope FROM icap_role_permission_default WHERE role_code='signer' ORDER BY capability`);
await q('external_rows:', `SELECT count(*)::int n FROM quotation_signer WHERE signer_kind='external'`);
await q('signer_users:', `SELECT u.id, u.username, array_agg(r.role_code) roles FROM icap_user u JOIN icap_user_role r ON r.user_id=u.id AND r.org_id=u.org_id WHERE r.role_code='signer' GROUP BY u.id, u.username ORDER BY u.id`);
await q('cs_kind_dist:', `SELECT signer_kind, count(*)::int n FROM quotation_signer WHERE deleted_at IS NULL GROUP BY signer_kind`);
await q('cs_rows:', `SELECT id, "function", signer_kind, user_id, person_id, approval_item_id, signer_name, enabled FROM quotation_signer WHERE deleted_at IS NULL ORDER BY id`);
await q('pending_cs_nodes:', `SELECT count(*)::int n FROM approval_node WHERE node_kind='countersign' AND status='pending'`);
await q('pending_pi_nodes:', `SELECT count(*)::int n FROM pi_countersign_node WHERE status='pending'`);
await q('signer_persons:', `SELECT p.id, p.username, p.real_name, p.dept_id FROM person p WHERE p.id IN (7,16)`);
await q('signer_acct_roles:', `SELECT u.id, u.username, COALESCE(array_agg(r.role_code) FILTER (WHERE r.role_code IS NOT NULL), '{}') roles FROM icap_user u LEFT JOIN icap_user_role r ON r.user_id=u.id AND r.org_id=u.org_id WHERE u.id IN (2964,2973) GROUP BY u.id, u.username`);
await q('pending_cs_assignees:', `SELECT assignee_user_id, count(*)::int n FROM approval_node WHERE node_kind='countersign' AND status='pending' GROUP BY assignee_user_id`);
await c.end();

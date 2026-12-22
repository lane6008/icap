// 检查 demo_seed 第 22 节改造后果：M6-10 台账委托行存在且字段完整，旧表不再新增行，派生快照列回填。
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

const deleg = await ownerPool.query(
  `SELECT d.id, t.enforcer_key, d.name, d.delegator_id, d.delegatee_id, d.ref_type, d.ref_id, d.enabled, (d.until_at IS NULL OR d.until_at >= now()) AS alive
     FROM approval_item d JOIN approval_item t ON t.id = d.target_item_id
    WHERE d.org_id = 1 AND d.kind = 'delegation' AND d.deleted_at IS NULL ORDER BY d.id`,
);
console.log('台账委托行:', JSON.stringify(deleg.rows, null, 1));

const legacy = await ownerPool.query(`SELECT count(*)::int AS n FROM event_delegation WHERE created_at > now() - interval '30 minutes'`);
console.log('旧表近30分钟新增行(应为0):', legacy.rows[0].n);

const snap = await ownerPool.query(
  `SELECT u.username, u.delegated_confirmer_id, du.username AS confirmer FROM icap_user u LEFT JOIN icap_user du ON du.id = u.delegated_confirmer_id WHERE u.org_id = 1 AND u.delegated_confirmer_id IS NOT NULL AND u.deleted_at IS NULL`,
);
console.log('派生快照回填:', JSON.stringify(snap.rows));

await ownerPool.end();

const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const r = await ownerPool.query(
  `SELECT username, left(password_hash, 24) AS hash_head, must_change_password, status
     FROM icap_user WHERE username IN ('admin','demo','ailing','boss') ORDER BY username`,
);
console.table(r.rows);
const p = await ownerPool.query(
  `SELECT count(*)::int AS n FROM icap_user WHERE password_hash LIKE '%qDPh6nyTX84Q97wekoe09Q%'`,
);
console.log('shared-hash users:', p.rows[0].n);
const total = await ownerPool.query('SELECT count(*)::int AS n FROM icap_user');
console.log('icap_user total:', total.rows[0].n);
await ownerPool.end();

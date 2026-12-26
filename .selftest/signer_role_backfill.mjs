// 0080 后演示数据对齐：为 quotation_signer 启用行指向的账号补授 signer 角色（与 demo_seed 1.1.1 / M5-04 开通同口径）。
// 运行：$env:PGSQL_PASSWORD='1234'; node .selftest\signer_role_backfill.mjs
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const ins = await ownerPool.query(
  `INSERT INTO icap_user_role (org_id, user_id, role_code)
   SELECT DISTINCT s.org_id, s.user_id, 'signer'
     FROM quotation_signer s
    WHERE s.org_id = 1 AND s.deleted_at IS NULL AND s.enabled AND s.user_id IS NOT NULL
   ON CONFLICT (org_id, user_id, role_code) DO NOTHING
   RETURNING user_id`,
);
console.log('granted:', JSON.stringify(ins.rows));
const chk = await ownerPool.query(
  `SELECT u.id, u.username, COALESCE(array_agg(r.role_code) FILTER (WHERE r.role_code IS NOT NULL),'{}') roles
     FROM icap_user u
     JOIN quotation_signer s ON s.user_id = u.id AND s.org_id = 1 AND s.deleted_at IS NULL AND s.enabled
     LEFT JOIN icap_user_role r ON r.user_id = u.id AND r.org_id = 1
    GROUP BY u.id, u.username ORDER BY u.id`,
);
console.log('signer_accounts:', JSON.stringify(chk.rows));
await ownerPool.end();

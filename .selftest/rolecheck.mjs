// 角色/部门核查：谁是市场部可用账号（用于演示样本的改判人/分派人）。
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const users = await ownerPool.query(
  `SELECT u.id AS user_id, u.username, u.display_name, u.person_id, p.real_name, p.dept_id, p.class
     FROM icap_user u LEFT JOIN person p ON p.id = u.person_id
    WHERE u.org_id=1 AND u.deleted_at IS NULL ORDER BY u.id`,
);
const roles = await ownerPool.query(
  `SELECT u.username, string_agg(ur.role_code, ',') AS role_codes
     FROM icap_user u
     JOIN icap_user_role ur ON ur.user_id = u.id
    GROUP BY u.username ORDER BY u.username`,
);
console.log(JSON.stringify(users.rows, null, 1));
console.log(JSON.stringify(roles.rows));
// 直接落盘，绕开 PowerShell 控制台转码（中文会变乱码）
const { writeFileSync } = await import('node:fs');
writeFileSync(
  'e:/0-Qoder/0-ICAP/.selftest/rolecheck.out.txt',
  '=== users ===\n' + users.rows.map((r) => `${r.user_id}\t${r.username}\t${r.display_name}\t${r.real_name}\tdept=${r.dept_id}\tclass=${r.class}`).join('\n') +
    '\n\n=== roles ===\n' + roles.rows.map((r) => `${r.username}: ${r.role_codes}`).join('\n') +
    '\n\n=== departments ===\n' + JSON.stringify((await ownerPool.query('SELECT id, name FROM department ORDER BY id')).rows),
  'utf8',
);
await ownerPool.end();

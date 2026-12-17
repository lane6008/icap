// 只读探针：分派/公海相关能力点在销售线三个角色上的现状授予（生效表 + 默认基线表）。
import { createRequire } from 'node:module';

const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
const pg = require('pg');

const owner = new pg.Client({
  connectionString: `postgresql://postgres:${process.env.PGSQL_PASSWORD ?? '1234'}@127.0.0.1:5432/ICAP_pg`,
});
await owner.connect();

const caps = [
  'assign:execute',
  'ownership:manage',
  'ownership:claim',
  'publicsea:manage',
  'inquiry:view',
  'funnel:advance',
];
const roles = ['sales_rep', 'sales_supervisor', 'sales_manager', 'system_admin', 'gm', 'owner'];

const { rows } = await owner.query(
  `SELECT role_code, capability, effect, scope FROM icap_role_permission
    WHERE org_id=1 AND capability = ANY($1) AND role_code = ANY($2) ORDER BY role_code, capability`,
  [caps, roles],
);
console.log('── icap_role_permission（生效）──');
for (const r of rows) console.log(`${r.role_code.padEnd(16)} ${r.capability.padEnd(18)} ${r.effect}/${r.scope}`);

const { rows: dflt } = await owner.query(
  `SELECT role_code, capability, effect, scope FROM icap_role_permission_default
    WHERE org_id=1 AND capability = ANY($1) AND role_code = ANY($2) ORDER BY role_code, capability`,
  [caps, roles],
);
console.log('── icap_role_permission_default（基线）──');
for (const r of dflt) console.log(`${r.role_code.padEnd(16)} ${r.capability.padEnd(18)} ${r.effect}/${r.scope}`);

// 销售线人员账号现状（便于自检验证）
const { rows: users } = await owner.query(
  `SELECT u.username, r.role_code, u.person_id FROM icap_user u JOIN icap_user_role r ON r.user_id=u.id
    WHERE u.org_id=1 AND r.role_code IN ('sales_rep','sales_supervisor','sales_manager') ORDER BY r.role_code, u.id`,
);
console.log('── 销售线账号 ──');
for (const u of users) console.log(`${String(u.username).padEnd(22)} ${String(u.role_code).padEnd(16)} person=${u.person_id ?? 'null'}`);

await owner.end();

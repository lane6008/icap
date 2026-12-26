// 只读巡检 2：signer 授权面所需能力（哪些 capability 是「全角色齐备」类）
import fs from 'node:fs';
for (const line of fs.readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const pg = await import('../packages/db/node_modules/pg/lib/index.js');
const url = `postgresql://${process.env.PGSQL_USER}:${process.env.PGSQL_PASSWORD}@${process.env.PGSQL_HOST}:${process.env.PGSQL_PORT}/${process.env.PGSQL_DATABASE}`;
const c = new pg.default.Client(url);
await c.connect();
const q = async (s, p) => (await c.query(s, p)).rows;

const caps = ['escalation:create', 'workbench:view', 'inquiry:view', 'countersign:decide', 'quotation:view', 'auth:self', 'notification:view'];
console.log('--- holders per capability (icap_role_permission, allow)');
for (const cap of caps) {
  const rows = await q(
    'select role_code, scope from icap_role_permission where capability=$1 and effect=\'allow\' order by role_code',
    [cap],
  );
  console.log(`${cap}: ${rows.map((r) => `${r.role_code}(${r.scope})`).join(', ') || '(none)'}`);
}

console.log('--- icap_user columns');
for (const r of await q(
  "select column_name, is_nullable, column_default from information_schema.columns where table_name='icap_user' order by ordinal_position",
)) {
  console.log(`${r.column_name} null=${r.is_nullable} def=${r.column_default}`);
}

console.log('--- icap_user_role columns/constraints');
for (const r of await q(
  "select column_name, data_type from information_schema.columns where table_name='icap_user_role' order by ordinal_position",
)) {
  console.log(`${r.column_name} | ${r.data_type}`);
}
for (const r of await q(
  "select conname, pg_get_constraintdef(oid) as d from pg_constraint where conrelid='icap_user_role'::regclass",
)) {
  console.log(`${r.conname} :: ${r.d}`);
}

console.log('--- sample users (id/username/person_id)');
for (const r of await q(
  'select id, username, display_name, person_id, status, hash_algo from icap_user where id in (2964,2973) order by id',
)) {
  console.log(JSON.stringify(r));
}
console.log('--- max user id');
console.log(JSON.stringify(await q('select max(id) as mx, count(*) as n from icap_user')));

console.log('--- users per role_code');
for (const r of await q(
  'select role_code, count(*) as n from icap_user_role group by role_code order by role_code',
)) {
  console.log(`${r.role_code} = ${r.n}`);
}

console.log('--- pi_countersign_node columns');
for (const r of await q(
  "select column_name, data_type from information_schema.columns where table_name='pi_countersign_node' order by ordinal_position",
)) {
  console.log(`${r.column_name} | ${r.data_type}`);
}
console.log('--- approval_node countersign columns');
for (const r of await q(
  "select column_name, data_type from information_schema.columns where table_name='approval_node' order by ordinal_position",
)) {
  console.log(`${r.column_name} | ${r.data_type}`);
}

await c.end();

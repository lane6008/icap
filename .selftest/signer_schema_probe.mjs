// 只读巡检：quotation_signer 结构与存量行（任务 D 迁移 0080 前置核查）
import fs from 'node:fs';
for (const line of fs.readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const pg = await import('../packages/db/node_modules/pg/lib/index.js');
const url = `postgresql://${process.env.PGSQL_USER}:${process.env.PGSQL_PASSWORD}@${process.env.PGSQL_HOST}:${process.env.PGSQL_PORT}/${process.env.PGSQL_DATABASE}`;
const c = new pg.default.Client(url);
await c.connect();
const q = async (s) => (await c.query(s)).rows;

console.log('--- quotation_signer columns');
for (const r of await q(
  "select column_name, data_type, is_nullable, column_default from information_schema.columns where table_name='quotation_signer' order by ordinal_position",
)) {
  console.log(`${r.column_name} | ${r.data_type} | null=${r.is_nullable} | def=${r.column_default}`);
}

console.log('--- quotation_signer constraints');
for (const r of await q(
  "select conname, pg_get_constraintdef(oid) as d from pg_constraint where conrelid='quotation_signer'::regclass",
)) {
  console.log(`${r.conname} :: ${r.d}`);
}

console.log('--- quotation_signer indexes');
for (const r of await q("select indexname from pg_indexes where tablename='quotation_signer'")) {
  console.log(r.indexname);
}

console.log('--- quotation_signer rows');
for (const r of await q('select * from quotation_signer order by id')) {
  console.log(JSON.stringify(r));
}

console.log('--- external leftovers');
console.log(
  JSON.stringify(
    await q(
      "select (select count(*) from quotation_signer where signer_kind='external') as qsig_external, (select count(*) from approval_node where external_signee is not null) as approval_external, (select count(*) from pi_countersign_node where external_signee is not null) as pi_external",
    ),
  ),
);

console.log('--- icap_role rows');
for (const r of await q('select id, org_id, code, name, is_system from icap_role order by id')) {
  console.log(`${r.id} | ${r.org_id} | ${r.code} | ${r.name} | system=${r.is_system}`);
}

console.log('--- countersign capabilities holders');
for (const r of await q(
  "select role_code, capability, effect, scope from icap_role_permission where capability in ('countersign:decide','quotation:view') order by capability, role_code",
)) {
  console.log(`${r.capability} <- ${r.role_code} (${r.effect}/${r.scope})`);
}
console.log('--- defaults table same');
for (const r of await q(
  "select role_code, capability, effect, scope from icap_role_permission_default where capability in ('countersign:decide','quotation:view') order by capability, role_code",
)) {
  console.log(`${r.capability} <- ${r.role_code} (${r.effect}/${r.scope})`);
}

console.log('--- persons of current signers');
for (const r of await q(
  'select p.id, p.real_name, p.status, d.name as dept from person p left join department d on d.id = p.dept_id where p.id in (7,16) order by p.id',
)) {
  console.log(JSON.stringify(r));
}
await c.end();


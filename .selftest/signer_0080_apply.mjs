// 迁移 0080 落库自检：查已应用版本 → 执行 0080 → 复核 signer 角色/授予/转换结果
import fs from 'node:fs';
import path from 'node:path';
for (const line of fs.readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Za-z_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const pg = await import('../packages/db/node_modules/pg/lib/index.js');
const url =
  process.env.DATABASE_URL_OWNER ||
  `postgresql://${process.env.PGSQL_USER}:${process.env.PGSQL_PASSWORD}@${process.env.PGSQL_HOST}:${process.env.PGSQL_PORT}/${process.env.PGSQL_DATABASE}`;
const c = new pg.default.Client({ connectionString: url });
await c.connect();
const q = async (s, p) => (await c.query(s, p)).rows;

console.log('applied tail:', (await q('select version from icap_schema_migrations order by version desc limit 4')).map((r) => r.version).join(', '));

const sql = fs.readFileSync(path.resolve('packages/db/migrations/0080_signer_role_internal.sql'), 'utf8');
console.log('file ok:', fs.existsSync(path.resolve('packages/db/migrations/0080_signer_role_internal.sql')));

if (process.argv[2] === 'apply' || process.argv[2] === 'again') {
  await c.query('BEGIN');
  try {
    await c.query(sql);
    await c.query('INSERT INTO icap_schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING', ['0080_signer_role_internal']);
    await c.query('COMMIT');
    console.log('apply 0080: OK');
  } catch (e) {
    await c.query('ROLLBACK');
    console.log('apply 0080: FAIL ->', e.message);
    process.exitCode = 1;
  }
}

console.log('--- icap_role');
for (const r of await q('select code, name from icap_role order by id')) console.log(`${r.code}=${r.name}`);
console.log('--- signer grants');
for (const r of await q(
  "select 'live' as src, capability, effect, scope from icap_role_permission where role_code='signer' union all select 'default', capability, effect, scope from icap_role_permission_default where role_code='signer' order by 1,2",
)) {
  console.log(`${r.src} ${r.capability} ${r.effect}/${r.scope}`);
}
console.log('--- quotation_signer after');
for (const r of await q('select id, function, signer_kind, user_id, person_id from quotation_signer order by id')) console.log(JSON.stringify(r));
console.log('--- indexes');
console.log((await q("select indexname from pg_indexes where indexname in ('idx_an_countersign_assignee','idx_pi_cs_assignee')")).map((r) => r.indexname).join(', '));
console.log('--- external rows seeded for idempotency check');
console.log(JSON.stringify(await q("select count(*) as n from quotation_signer where signer_kind='external'")));
for (const r of await q("select obj_description('quotation_signer'::regclass) as t")) console.log(r.t.slice(0, 60) + '...');

await c.end();

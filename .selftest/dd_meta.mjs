// 读取迁移账本与 person 表注释状态，供 DD V2.1 头部口径使用。
// 运行：node .selftest/dd_meta.mjs
import { readFileSync, writeFileSync } from 'node:fs';

for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const r = await ownerPool.query(`SELECT count(*)::int n, max(version) mx FROM icap_schema_migrations`);
const p = await ownerPool.query(`SELECT obj_description('public.person'::regclass) AS c`);
const t = await ownerPool.query(
  `SELECT count(*)::int n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='public' AND c.relkind='r' AND obj_description(c.oid) IS NULL`,
);
writeFileSync(
  new URL('./dd_meta.txt', import.meta.url),
  `applied=${r.rows[0].n} latest=${r.rows[0].mx}\nperson_comment=${JSON.stringify(p.rows[0].c)}\ntables_without_comment=${t.rows[0].n}\n`,
  'utf8',
);
console.log(`applied=${r.rows[0].n} latest=${r.rows[0].mx} tables_without_comment=${t.rows[0].n}`);
await ownerPool.end();

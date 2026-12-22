// 物化视图 / 归档注释复核（pg_views 查不到 matview）。
// 运行：node .selftest/matview_check.mjs
import { readFileSync, writeFileSync } from 'node:fs';

for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const q = async (sql) => (await ownerPool.query(sql)).rows;
const out = [];

out.push('== 物化视图 ==');
for (const r of await q(
  `SELECT c.relname AS name, obj_description(c.oid) AS comment,
          (SELECT count(*) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0) AS cols
     FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind='m' ORDER BY c.relname`,
)) {
  out.push(`${r.name} | cols=${r.cols} | ${r.comment ?? ''}`);
}

out.push('\n== 物化视图列明细 ==');
for (const r of await q(
  `SELECT c.relname AS mv, a.attname AS col, format_type(a.atttypid,a.atttypmod) AS ty,
          col_description(c.oid,a.attnum) AS comment
     FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    WHERE n.nspname='public' AND c.relkind='m' ORDER BY c.relname, a.attnum`,
)) {
  out.push(`${r.mv}.${r.col} ${r.ty} | ${r.comment ?? ''}`);
}

out.push('\n== 仍含旧编号语义的注释（复核） ==');
for (const r of await q(
  `SELECT 'table' AS kind, c.relname AS obj, obj_description(c.oid) AS txt
     FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind='r' AND obj_description(c.oid) IS NOT NULL
      AND obj_description(c.oid) ~ 'M(8|9|10|11)-\\d\\d'
    UNION ALL
    SELECT 'column', c.relname||'.'||a.attname, col_description(c.oid,a.attnum)
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
     WHERE n.nspname='public' AND c.relkind='r' AND col_description(c.oid,a.attnum) ~ 'M(8|9|10|11)-\\d\\d'
     ORDER BY 1,2`,
)) {
  out.push(`${r.kind} ${r.obj} :: ${r.txt}`);
}

writeFileSync(new URL('./matview_check.out.txt', import.meta.url), out.join('\n') + '\n', 'utf8');
console.log(out.slice(0, 1).join(''));
console.log(`lines=${out.length}`);
await ownerPool.end();

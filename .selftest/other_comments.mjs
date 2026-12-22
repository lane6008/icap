// 扫描 pg_description 中「非表/非列」对象（索引/视图/约束等）的功能号注释，供 0057 补全。
// 运行：node .selftest/other_comments.mjs
import { readFileSync, writeFileSync } from 'node:fs';

for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const rows = (
  await ownerPool.query(`
  SELECT c.relkind, c.relname AS name, d.objsubid, d.description AS txt
    FROM pg_description d
    JOIN pg_class c ON c.oid = d.objoid
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
   WHERE d.objsubid = 0 AND c.relkind <> 'r'
   ORDER BY c.relkind, c.relname`)
).rows.filter((r) => /M\d/.test(r.txt || ''));
const lines = rows.map((r) => `${r.relkind} ${r.name} :: ${r.txt}`);
writeFileSync(new URL('./other_comments.txt', import.meta.url), lines.join('\n') + '\n', 'utf8');
console.log(`count=${rows.length}`);
await ownerPool.end();

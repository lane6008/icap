// 查看编号口径相关设置行现值（迁移 0077 前后对账用）
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const { ownerPool } = await import(pathToFileURL('e:/0-Qoder/0-ICAP/packages/db/dist/index.js').href);
const r = await ownerPool.query(
  "SELECT key, value::text AS v, updated_at FROM icap_setting WHERE key IN ('permission.menu','module.numbering','home.route_by_role') ORDER BY key",
);
for (const row of r.rows) console.log(`[${row.key}] ${row.v.slice(0, 400)}`);
if (!r.rows.length) console.log('(no rows)');
// 菜单覆盖矩阵是否存在（存在则页面键需与 V2.1 键集对齐）
const pm = await ownerPool.query("SELECT value::text AS v FROM icap_setting WHERE key = 'permission.menu'");
console.log('permission.menu present=', pm.rows.length > 0);
await ownerPool.end();

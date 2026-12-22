// 重跑 0057（该迁移内全部语句幂等）：先删记账行，再由 migrate 重新应用。
// 运行：node .selftest/reapply_0057.mjs
import { readFileSync } from 'node:fs';

for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const r = await ownerPool.query(`DELETE FROM icap_schema_migrations WHERE version LIKE '0057%'`);
console.log(`ledger rows deleted = ${r.rowCount}`);
await ownerPool.end();

// 检查 permission.menu 覆盖行是否会遮蔽 M6 模块 / 新叶子 approval-delegation
import { createRequire } from 'node:module';
const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
const { Client } = require('pg');
const c = new Client({ connectionString: `postgres://${process.env.PGSQL_USER}:${process.env.PGSQL_PASSWORD}@${process.env.PGSQL_HOST}:${process.env.PGSQL_PORT}/${process.env.PGSQL_DATABASE}` });
await c.connect();
const { rows } = await c.query(`SELECT key, value::text v FROM icap_setting WHERE key LIKE 'permission%'`);
for (const r of rows) {
  const v = JSON.parse(r.v);
  const hits = [];
  for (const [role, cell] of Object.entries(v)) {
    if (cell && typeof cell === 'object' && ('M6' in cell || 'approval-delegation' in cell)) hits.push([role, cell.M6 ?? null, cell['approval-delegation'] ?? null]);
  }
  console.log(r.key, '| roles=', Object.keys(v).length, '| M6/approval-delegation 覆盖:', JSON.stringify(hits));
}
await c.end();

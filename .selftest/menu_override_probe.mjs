// 只读探针：菜单权限覆盖（icap_setting key='permission.menu'）是否已落库，落库则菜单 roles 改动不会生效。
import { createRequire } from 'node:module';

const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
const pg = require('pg');

const owner = new pg.Client({
  connectionString: `postgresql://postgres:${process.env.PGSQL_PASSWORD ?? '1234'}@127.0.0.1:5432/ICAP_pg`,
});
await owner.connect();

const { rows } = await owner.query(`SELECT key, updated_at, length(value::text) AS len FROM icap_setting WHERE org_id=1 AND key LIKE 'permission%'`);
console.log('permission setting rows:', JSON.stringify(rows));
if (rows.length) {
  const { rows: v } = await owner.query(`SELECT value FROM icap_setting WHERE org_id=1 AND key='permission.menu'`);
  const cell = v[0]?.value?.['sales_rep']?.['M3.assign-sea'];
  const sup = v[0]?.value?.['sales_supervisor']?.['M3.assign-sea'];
  console.log('override M3.assign-sea sales_rep=', JSON.stringify(cell), ' sales_supervisor=', JSON.stringify(sup));
}
await owner.end();

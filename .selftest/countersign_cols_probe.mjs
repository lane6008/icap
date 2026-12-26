// 只读：quotation / pi_record / inquiry 关键列（M1-04 聚合接口 SQL 取字段核对）
import fs from 'node:fs';
for (const line of fs.readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const pg = await import('../packages/db/node_modules/pg/lib/index.js');
const url = `postgresql://${process.env.PGSQL_USER}:${process.env.PGSQL_PASSWORD}@${process.env.PGSQL_HOST}:${process.env.PGSQL_PORT}/${process.env.PGSQL_DATABASE}`;
const c = new pg.default.Client({ connectionString: url });
await c.connect();
const q = async (s, p) => (await c.query(s, p)).rows;
for (const t of ['quotation', 'pi_record', 'inquiry']) {
  console.log(`--- ${t}`);
  const cols = await q("select column_name from information_schema.columns where table_name=$1 order by ordinal_position", [t]);
  console.log(cols.map((r) => r.column_name).join(', '));
}
// sample countersign nodes context
console.log('--- countersign nodes joined');
for (const r of await q(`SELECT n.id, n.node_kind, n.quotation_id, n.assignee_user_id, n.status, n.signer_function, q.quotation_no, q.inquiry_id FROM approval_node n LEFT JOIN quotation q ON q.id=n.quotation_id WHERE n.node_kind='countersign' ORDER BY n.id LIMIT 5`)) console.log(JSON.stringify(r));
console.log('--- pi nodes');
for (const r of await q(`SELECT n.id, n.pi_id, n.assignee_user_id, n.status, n.signer_function, p.inquiry_id FROM pi_countersign_node n LEFT JOIN pi_record p ON p.id=n.pi_id ORDER BY n.id LIMIT 5`)) console.log(JSON.stringify(r));
await c.end();

// 探针 2：workbench_task_config 存量路由 + 全库 M<模块>-<序号> 文本出现点（编号重排前基线）。
import { readFileSync } from 'node:fs';

for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

const cols = await ownerPool.query(
  `SELECT column_name, data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='workbench_task_config' ORDER BY ordinal_position`,
);
console.log('== workbench_task_config columns ==');
console.log(cols.rows.map((r) => `${r.column_name}:${r.data_type}`).join(' | '));

const rows = await ownerPool.query(`SELECT * FROM workbench_task_config ORDER BY id`);
console.log(`\n== rows(${rows.rows.length}) ==`);
for (const r of rows.rows) {
  console.log(JSON.stringify({ id: r.id, code: r.code ?? r.key, name: r.name ?? r.title, route: r.target_route, view: r.view, role: r.handler_role ?? r.assigned_role, on: r.enabled ?? r.active }));
}

await ownerPool.end();

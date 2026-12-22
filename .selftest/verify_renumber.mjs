// 0057 落库后自检：icap_setting 键、注释是否仍残留旧编号、target_route 是否越界。
// 运行：node .selftest/verify_renumber.mjs
import { readFileSync, writeFileSync } from 'node:fs';

for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const q = async (sql) => (await ownerPool.query(sql)).rows;
const out = [];
const log = (s) => out.push(s);

log('== icap_setting ==');
for (const r of await q('SELECT org_id, key, left(value::text, 200) v FROM icap_setting ORDER BY key')) {
  log(`  org${r.org_id} ${r.key} :: ${r.v}`);
}

log('');
log('== workbench_task_config.target_route ==');
for (const r of await q(
  'SELECT id, task_code, target_route, enabled FROM workbench_task_config ORDER BY id',
)) {
  log(`  ${r.id} ${r.task_code} -> ${r.target_route} (${r.enabled})`);
}

log('');
log('== 残留旧编号注释（应为空）==');
const stale = await q(`
  SELECT c.relname AS t, a.attname AS col, d.description AS txt
    FROM pg_description d
    JOIN pg_class c ON c.oid = d.objoid AND c.relnamespace = 'public'::regnamespace
    LEFT JOIN pg_attribute a ON a.attrelid = d.objoid AND a.attnum = d.objsubid
   WHERE (d.objsubid = 0 OR a.attname IS NOT NULL)
     AND (d.description LIKE '%M8-%' OR d.description LIKE '%M9-%'
          OR d.description LIKE '%M10-%' OR d.description LIKE '%M11-%'
          OR d.description ~ '\\mM(8|9|10|11)\\m')
  `);
const bad = stale.filter((r) => {
  const txt = r.txt || '';
  // 新口径里 M8-x 属外贸工具箱（合法），M9-x 属系统设置（合法），故只查语义可疑的旧归属关键词
  return /(M10-0[3-5]|M9-0[1-3]\s*(账户|安全)|M8\s*(系统设置|配置中心)|M11\s*(账户|系统设置))/.test(txt);
});
log(`  候选 ${stale.length} 条，其中语义可疑 ${bad.length} 条`);
for (const r of bad) log(`  ! ${r.t}.${r.col ?? ''} :: ${r.txt}`);

log('');
log('== 全量含功能号注释（复核）==');
for (const r of stale) log(`  ${r.t}${r.col ? '.' + r.col : ''} :: ${r.txt}`);

writeFileSync(new URL('./verify_renumber.out.txt', import.meta.url), out.join('\n') + '\n', 'utf8');
console.log(out.slice(0, 4).join('\n'));
console.log(`... 详细结果见 .selftest/verify_renumber.out.txt（${out.length} 行）`);
await ownerPool.end();

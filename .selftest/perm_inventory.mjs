// 角色 / 能力点 / 权限范围事实导出（供 SDD 与数据字典引用）。
// 运行：node .selftest/perm_inventory.mjs
import { readFileSync, writeFileSync } from 'node:fs';

for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const q = async (sql) => (await ownerPool.query(sql)).rows;
const out = [];

out.push('== 角色 ==');
for (const r of await q('SELECT id, code, name, is_system, left(description, 90) d FROM icap_role ORDER BY id')) {
  out.push(`${r.id} ${r.code} | ${r.name} | system=${r.is_system} | ${r.d ?? ''}`);
}

out.push('\n== 能力点（distinct from icap_role_permission）==');
const caps = await q(
  `SELECT capability, count(*) FILTER (WHERE effect='allow') AS allows,
          count(*) FILTER (WHERE effect='deny') AS denies,
          string_agg(DISTINCT scope, ',') AS scopes
     FROM icap_role_permission GROUP BY capability ORDER BY capability`,
);
for (const c of caps) out.push(`${c.capability} | allow=${c.allows} deny=${c.denies} scope=${c.scopes}`);
out.push(`能力点合计 ${caps.length}`);

out.push('\n== 角色 × 能力 计数 ==');
for (const r of await q(
  `SELECT role_code, count(*) FILTER (WHERE effect='allow') a, count(*) FILTER (WHERE effect='deny') d
     FROM icap_role_permission GROUP BY role_code ORDER BY role_code`,
)) {
  out.push(`${r.role_code}: allow=${r.a} deny=${r.d}`);
}

out.push('\n== inquiry 关键列取值分布 ==');
for (const r of await q(
  `SELECT 'funnel_stage' k, funnel_stage v, count(*) n FROM inquiry GROUP BY funnel_stage
     UNION ALL SELECT 'sub_stage', funnel_sub_stage::text, count(*) FROM inquiry GROUP BY funnel_sub_stage
     UNION ALL SELECT 'status', status, count(*) FROM inquiry GROUP BY status
     UNION ALL SELECT 'level', level, count(*) FROM inquiry GROUP BY level
     UNION ALL SELECT 'channel', channel, count(*) FROM inquiry GROUP BY channel
     ORDER BY 1, 2`,
)) {
  out.push(`${r.k}=${r.v} (${r.n})`);
}

out.push('\n== workbench_task_config 全量 ==');
for (const r of await q(
  `SELECT task_code, task_name, category, source_kind, handler_roles, target_route, action_key, enabled
     FROM workbench_task_config ORDER BY sort_order, id`,
)) {
  out.push(JSON.stringify(r));
}

writeFileSync(new URL('./perm_inventory.out.txt', import.meta.url), out.join('\n') + '\n', 'utf8');
console.log(`roles/caps written: ${out.length} lines`);
await ownerPool.end();

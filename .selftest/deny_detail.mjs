// 导出 deny 明细与角色职责摘要（供 SDD §8 使用）。
// 运行：node .selftest/deny_detail.mjs
import { readFileSync, writeFileSync } from 'node:fs';

for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const q = async (sql) => (await ownerPool.query(sql)).rows;
const out = [];

out.push('== deny 明细 ==');
for (const r of await q(
  `SELECT role_code, capability, scope, reason FROM icap_role_permission WHERE effect='deny'
     ORDER BY role_code, capability`,
).catch(async () => await q(`SELECT role_code, capability, scope, NULL::text reason FROM icap_role_permission WHERE effect='deny' ORDER BY role_code, capability`))) {
  out.push(`${r.role_code} ✕ ${r.capability} (scope=${r.scope})${r.reason ? ' | ' + r.reason : ''}`);
}

out.push('\n== icap_role_permission 列 ==');
for (const r of await q(
  `SELECT a.attname, format_type(a.atttypid,a.atttypmod) t, col_description(a.attrelid,a.attnum) c
     FROM pg_attribute a JOIN pg_class cl ON cl.oid=a.attrelid
    WHERE cl.relname='icap_role_permission' AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum`,
)) {
  out.push(`${r.attname} ${r.t} | ${r.c ?? ''}`);
}

out.push('\n== icap_setting 全键 ==');
for (const r of await q(`SELECT key, left(value::text, 120) v, updated_at FROM icap_setting ORDER BY key`)) {
  out.push(`${r.key} = ${r.v}`);
}

out.push('\n== 用户数 / 角色分布 ==');
for (const r of await q(
  `SELECT r.code, count(ur.user_id) n FROM icap_role r LEFT JOIN icap_user_role ur ON ur.role_code=r.code GROUP BY r.code ORDER BY r.code`,
)) {
  out.push(`${r.code}: ${r.n}`);
}

writeFileSync(new URL('./deny_detail.out.txt', import.meta.url), out.join('\n') + '\n', 'utf8');
console.log(`lines=${out.length}`);
await ownerPool.end();

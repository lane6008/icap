// 权限矩阵导出：以 live DB 的 icap_role_permission（PermissionGuard 实时读的表）为权威口径，
// 按能力聚合出 allow / deny 角色集合，供绘制「部门×角色×漏斗阶段」流程图取数。只读。
import { createRequire } from 'node:module';

const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
const pg = require('pg');

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:${process.env.PGSQL_PASSWORD ?? '1234'}@127.0.0.1:5432/ICAP_pg`,
  max: 2,
});

const out = [];
const say = (s = '') => { out.push(s); };

// 1) 角色中文名
const roles = await pool.query(`SELECT code, name FROM icap_role ORDER BY code`);
say('== ROLES ==');
for (const r of roles.rows) say(`${r.code}|${r.name}`);

// 2) 生效矩阵（deny 优先）
const perms = await pool.query(
  `SELECT capability, role_code, effect, scope FROM icap_role_permission ORDER BY capability, role_code`,
);
const byCap = new Map();
for (const p of perms.rows) {
  if (!byCap.has(p.capability)) byCap.set(p.capability, { allow: [], deny: [] });
  byCap.get(p.capability)[p.effect === 'deny' ? 'deny' : 'allow'].push(`${p.role_code}${p.scope === 'self' ? '(self)' : p.scope === 'team' ? '(team)' : p.scope === 'department' ? '(dept)' : ''}`);
}
say('');
say('== CAPABILITIES ==');
for (const [cap, v] of [...byCap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  say(`${cap}\t ALLOW: ${v.allow.join(',') || '-'}\t DENY: ${v.deny.join(',') || '-'}`);
}

// 3) 主流程相关端点的能力要求（源码静态）在别处取；这里补 Agent 清单
const agents = await pool.query(
  `SELECT agent_code, agent_name, enabled, note FROM agent_model_config WHERE deleted_at IS NULL ORDER BY agent_code`,
);
say('');
say('== AGENTS ==');
for (const a of agents.rows) say(`${a.agent_code}|${a.agent_name}|${a.enabled ? 'on' : 'off'}|${a.note}`);

// 4) 三道关 / 漏斗 / 报价 / 赢单相关表的存在性与关键字段（核对流程图口径）
const cols = await pool.query(
  `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema='public' AND table_name IN ('inquiry','quotation','sample_record','won_pi_record','advisory','review_queue','background_report')
     ORDER BY table_name, ordinal_position`,
);
const grouped = new Map();
for (const c of cols.rows) {
  if (!grouped.has(c.table_name)) grouped.set(c.table_name, []);
  grouped.get(c.table_name).push(c.column_name);
}
say('');
say('== KEY TABLE COLUMNS ==');
for (const [t, cs] of grouped) say(`${t}: ${cs.join(', ')}`);

console.log(out.join('\n'));
await pool.end();

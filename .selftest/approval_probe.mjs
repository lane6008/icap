// 临时探针：M6-10 审批与委托端点冒烟（登录后 GET 全员可读；sales_rep POST 应 403；zhangsan 添加/委托/修改应 200）。
import { createRequire } from 'node:module';
const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');

const BASE = 'http://127.0.0.1:3001/api';
const out = [];
const log = (...a) => out.push(a.join(' '));

async function login(u) {
  const r = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: u, password: 'Demo@2026' }),
  });
  if (r.status !== 200) throw new Error(`login ${u} -> ${r.status}`);
  return (await r.headers.getSetCookie().map((c) => c.split(';')[0])).join('; ');
}
async function call(cookie, method, path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { cookie, 'content-type': 'application/json', connection: 'close' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = null;
  try { j = await r.json(); } catch { /* empty */ }
  return { status: r.status, j };
}

const admin = await login('admin');
const rep = await login('mashier');
const mgr = await login('zhangsan');

// 预清理上次中断可能残留的探针行
 const { Pool } = require('pg');
const pool = new Pool({ connectionString: `postgres://${process.env.PGSQL_USER}:${process.env.PGSQL_PASSWORD}@${process.env.PGSQL_HOST}:${process.env.PGSQL_PORT}/${process.env.PGSQL_DATABASE}` });
await pool.query(`SET session_replication_role = replica`);
await pool.query(`DELETE FROM approval_item WHERE org_id=1 AND name LIKE '探针%'`);
await pool.query(`DELETE FROM agent_audit_event WHERE tool_id='approval.manage' AND payload->>'name' LIKE '探针%'`);
await pool.query(`RESET session_replication_role`);

let r = await call(admin, 'GET', '/approval');
log('GET /approval (admin):', r.status, 'rows=', Array.isArray(r.j) ? r.j.length : JSON.stringify(r.j).slice(0, 120));
const firstApproval = (r.j || []).find((x) => x.kind === 'approval');
if (firstApproval) log('  sample:', firstApproval.kind_cn, firstApproval.name, '| deleg_text=', firstApproval.deleg_text, '| state=', firstApproval.state_text);

r = await call(rep, 'GET', '/approval');
log('GET /approval (sales_rep):', r.status, Array.isArray(r.j) ? `rows=${r.j.length}` : '');
r = await call(rep, 'GET', '/approval/options');
log('GET /approval/options (sales_rep):', r.status, Array.isArray(r.j) ? `options=${r.j.length}` : '');

r = await call(rep, 'POST', '/approval', { kind: 'approval', name: '探针越权测试' });
log('POST /approval (sales_rep):', r.status, r.j?.message ?? '');

// 经理：添加事项 → 登记委托 → 修改 → 撤销（enabled=false），最后清理探针行
r = await call(mgr, 'POST', '/approval', { kind: 'approval', name: '探针·临时特批A', triggerDesc: '仅探针用', chainDesc: '主管→经理' });
log('POST /approval (sales_manager add):', r.status, r.j?.name ?? r.j?.message);
const itemId = r.j?.id;
if (itemId) {
  r = await call(mgr, 'GET', `/approval/${itemId}`);
  log('GET detail:', r.status, 'delegations=', JSON.stringify(r.j?.delegations ?? 'missing'));
  const opts = await call(mgr, 'GET', '/approval/options');
  const opt = (opts.j || []).find((o) => o.value === itemId);
  log('options contains new item:', !!opt, opt?.label ?? '');
  // 找两个账号 id 做委托（委托人=张三自己；受托人另找）
  const q = await pool.query(`SELECT id, username FROM icap_user WHERE org_id=1 AND deleted_at IS NULL AND status='active' AND username IN ('zhangsan','ailing') ORDER BY username`);
  const zs = q.rows.find((x) => x.username === 'zhangsan');
  const al = q.rows.find((x) => x.username === 'ailing');
  r = await call(mgr, 'POST', '/approval', { targetItemId: itemId, delegatorId: zs?.id, delegateeId: al?.id, reason: '探针委托测试' });
  log('POST delegation (kind缺省推断):', r.status, r.j?.name ?? r.j?.message, '| deleg_text=', r.j?.deleg_text ?? '');
  const delegId = r.j?.id;
  r = await call(mgr, 'GET', `/approval/${itemId}`);
  log('item detail after delegation:', r.status, 'deleg_text=', r.j?.deleg_text, 'delegations=', (r.j?.delegations || []).length);
  r = await call(mgr, 'PATCH', `/approval/${itemId}`, { chainDesc: '主管→经理→GM' });
  log('PATCH item:', r.status, r.j?.chain_desc ?? r.j?.message);
  if (delegId) {
    r = await call(mgr, 'PATCH', `/approval/${delegId}`, { enabled: false });
    log('PATCH delegation revoke:', r.status, r.j?.deleg_text ?? r.j?.message);
  }
  // 自委托应 400
  r = await call(mgr, 'POST', '/approval', { kind: 'delegation', targetItemId: itemId, delegatorId: zs?.id, delegateeId: zs?.id, reason: '自委托探针' });
  log('POST self-delegation:', r.status, r.j?.message ?? '');
  // 清理探针行（agent_audit_event 仅追加，需 session_replication_role=replica）
  await pool.query(`SET session_replication_role = replica`);
  await pool.query(`DELETE FROM approval_item WHERE org_id=1 AND name LIKE '探针%'`);
  await pool.query(`DELETE FROM agent_audit_event WHERE tool_id='approval.manage' AND payload->>'name' LIKE '探针%'`);
  await pool.query(`RESET session_replication_role`);
  log('cleanup done');
}

import { writeFileSync } from 'node:fs';
await pool.end();
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/approval_probe.out.txt', out.join('\n') + '\n');
console.log(out.join('\n'));

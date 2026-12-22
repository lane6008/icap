// M6-10「审批与委托规则」端到端自检（用户 2026-12-21 口径）：
//   ① 全部人员可读：sales_rep / ops_specialist / sales_supervisor GET /approval、/approval/options 均 200；
//   ② 部门经理及以上可写：sales_rep POST 403；sales_manager / marketing_manager 添加、委托、修改 2xx；
//   ③ 内置台账 15 行（审批 10 + 会签 5）；未设委托的行委托状态显示「—」；
//   ④ 所有事项均可委托（不写死）：对新添加的手工事项也能登记委托（kind 缺省推断）；
//   ⑤ 校验：自委托 400、重名 409、重复委托 409、过期有效期 400；
//   ⑥ 撤销委托（enabled=false）→ 委托状态回「—」；行保留可查；
//   ⑦ 每次写留 agent_audit_event（tool_id='approval.manage'）。
// 结果写 .selftest/approval_selfcheck.out.txt；结束前清理「自检·」前缀数据（含审计）。
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
const { Client } = require('pg');

const BASE = 'http://127.0.0.1:3001/api';
const out = [];
let fails = 0;
const ok = (cond, label, extra = '') => {
  out.push(`${cond ? 'PASS' : 'FAIL'} ${label}${extra ? ' | ' + extra : ''}`);
  if (!cond) fails += 1;
};

async function login(u) {
  const r = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'Demo@2026' }) });
  if (r.status !== 200) throw new Error(`login ${u} -> ${r.status}`);
  return (await r.headers.getSetCookie().map((c) => c.split(';')[0])).join('; ');
}
async function call(cookie, method, path, body) {
  const r = await fetch(`${BASE}${path}`, { method, headers: { cookie, 'content-type': 'application/json', connection: 'close' }, body: body ? JSON.stringify(body) : undefined });
  let j = null;
  try { j = await r.json(); } catch { /* empty */ }
  return { status: r.status, j };
}

const db = new Client({ connectionString: `postgres://${process.env.PGSQL_USER}:${process.env.PGSQL_PASSWORD}@${process.env.PGSQL_HOST}:${process.env.PGSQL_PORT}/${process.env.PGSQL_DATABASE}` });
await db.connect();
const wipe = async (extraIds = []) => {
  await db.query(`SET session_replication_role = replica`);
  await db.query(`DELETE FROM approval_item WHERE org_id=1 AND name LIKE '自检·%'`);
  await db.query(
    `DELETE FROM agent_audit_event WHERE tool_id='approval.manage'
      AND (payload->>'name' LIKE '自检·%' OR output_ref = ANY($1::text[]))`,
    [extraIds.map(String)],
  );
  await db.query(`RESET session_replication_role`);
};
await wipe(); // 预清理上次残留

const rep = await login('mashier'); // sales_rep
const sup = await login('liushi'); // sales_supervisor
const ops = await login('ajun'); // ops_supervisor
const mgr = await login('zhangsan'); // sales_manager
const mmgr = await login('ailing'); // marketing_manager
const admin = await login('admin');

// ① 全员可读
for (const [name, ck] of [['sales_rep', rep], ['sales_supervisor', sup], ['ops_supervisor', ops], ['marketing_manager', mmgr], ['system_admin', admin]]) {
  const a = await call(ck, 'GET', '/approval');
  const b = await call(ck, 'GET', '/approval/options');
  ok(a.status === 200 && Array.isArray(a.j) && a.j.length >= 15, `GET /approval 200（${name}）`, `rows=${Array.isArray(a.j) ? a.j.length : a.status}`);
  ok(b.status === 200 && Array.isArray(b.j), `GET /approval/options 200（${name}）`, `options=${Array.isArray(b.j) ? b.j.length : b.status}`);
}

// ③ 内置台账与「—」口径
const list = (await call(rep, 'GET', '/approval')).j;
const nA = list.filter((x) => x.kind === 'approval').length;
const nC = list.filter((x) => x.kind === 'countersign').length;
ok(nA >= 10 && nC >= 5, '内置事项 审批≥10 / 会签≥5', `approval=${nA} countersign=${nC}`);
const quote = list.find((x) => x.name === '报价分级审批');
ok(!!quote && quote.source_cn === '系统内置' && quote.deleg_text === '—', '未设委托的内置审批行委托状态「—」', quote?.deleg_text);

// ② 写权限分档
const denied = await call(rep, 'POST', '/approval', { kind: 'approval', name: '自检·越权行' });
ok(denied.status === 403, 'sales_rep POST 403', String(denied.j?.message ?? ''));
const deniedSup = await call(sup, 'PATCH', '/approval/1', { name: '自检·越权改' });
ok(deniedSup.status === 403, 'sales_supervisor PATCH 403', String(deniedSup.j?.message ?? ''));

// ④ 经理添加事项 → 委托 → 「—」变「已委托」
const add = await call(mgr, 'POST', '/approval', { kind: 'approval', name: '自检·临时特批A', triggerDesc: '自检触发场景', chainDesc: '主管→经理', execNote: '仅自检' });
ok(add.status === 201 && add.j?.deleg_text === '—', 'sales_manager 添加事项 201 且初始「—」', `${add.status} ${add.j?.deleg_text ?? add.j?.message ?? ''}`);
const itemId = add.j?.id;
const dup = await call(mmgr, 'POST', '/approval', { kind: 'approval', name: '自检·临时特批A' });
ok(dup.status === 409, '同类重名 409', String(dup.j?.message ?? ''));

const users = await db.query(`SELECT id, username FROM icap_user WHERE org_id=1 AND deleted_at IS NULL AND status='active' AND username IN ('zhangsan','ailing')`);
const zs = users.rows.find((x) => x.username === 'zhangsan');
const al = users.rows.find((x) => x.username === 'ailing');
const deleg = await call(mmgr, 'POST', '/approval', { targetItemId: itemId, delegatorId: zs?.id, delegateeId: al?.id, reason: '自检委托：休假交接', until: '2099-01-01' });
ok(deleg.status === 201 && deleg.j?.kind === 'delegation' && String(deleg.j?.name).includes('（委托）'), 'market_manager 登记委托 201（kind 缺省推断）', `${deleg.status} ${deleg.j?.name ?? deleg.j?.message ?? ''}`);
const delegId = deleg.j?.id;
const itemAfter = await call(rep, 'GET', `/approval/${itemId}`);
ok(itemAfter.j?.deleg_text === '已委托：艾琳' && (itemAfter.j?.delegations ?? []).length === 1, '事项详情委托状态刷新为「已委托：艾琳」+ 委托清单 1 条', `${itemAfter.j?.deleg_text} n=${(itemAfter.j?.delegations ?? []).length}`);

// ⑤ 校验分支
const self = await call(mgr, 'POST', '/approval', { kind: 'delegation', targetItemId: itemId, delegatorId: zs?.id, delegateeId: zs?.id, reason: '自检自委托' });
ok(self.status === 400, '自委托 400', String(self.j?.message ?? ''));
const past = await call(mgr, 'POST', '/approval', { kind: 'delegation', targetItemId: itemId, delegatorId: zs?.id, delegateeId: al?.id, reason: '自检过期', until: '2020-01-01' });
ok(past.status === 400, '有效期早于今天 400', String(past.j?.message ?? ''));
const again = await call(mgr, 'POST', '/approval', { kind: 'delegation', targetItemId: itemId, delegatorId: zs?.id, delegateeId: al?.id, reason: '自检重复' });
ok(again.status === 409, '同事项同人重复生效委托 409', String(again.j?.message ?? ''));

// 修改：事项描述 + 委托原因（驼峰字段名契约）
const patch1 = await call(mgr, 'PATCH', `/approval/${itemId}`, { chainDesc: '主管→经理→GM' });
ok(patch1.status === 200 && patch1.j?.chain_desc === '主管→经理→GM', 'PATCH 事项 chainDesc 驼峰生效', String(patch1.j?.chain_desc ?? patch1.j?.message ?? ''));
const patch2 = await call(mgr, 'PATCH', `/approval/${delegId}`, { reason: '自检委托：改为长期协作' });
ok(patch2.status === 200 && patch2.j?.reason === '自检委托：改为长期协作', 'PATCH 委托 reason 生效', String(patch2.j?.reason ?? ''));

// ⑥ 撤销 → 回「—」
const revoke = await call(mgr, 'PATCH', `/approval/${delegId}`, { enabled: false });
ok(revoke.status === 200 && revoke.j?.deleg_text === '已撤销', 'PATCH enabled=false 撤销委托', String(revoke.j?.deleg_text ?? ''));
const itemRevoked = await call(rep, 'GET', `/approval/${itemId}`);
ok(itemRevoked.j?.deleg_text === '—', '撤销后事项委托状态回「—」', String(itemRevoked.j?.deleg_text ?? ''));

// ⑦ 审计留痕
const audits = await db.query(`SELECT intent, COUNT(*)::int n FROM agent_audit_event WHERE tool_id='approval.manage' AND intent IN ('approval_item_create','approval_delegation_create','approval_item_update','approval_delegation_update') GROUP BY intent`);
const byIntent = Object.fromEntries(audits.rows.map((r) => [r.intent, r.n]));
ok(byIntent.approval_item_create >= 1 && byIntent.approval_delegation_create >= 1 && byIntent.approval_item_update >= 1 && byIntent.approval_delegation_update >= 1, '四类写审计均落 agent_audit_event', JSON.stringify(byIntent));

await wipe([itemId, delegId]);
const residue = await db.query(`SELECT COUNT(*)::int n FROM approval_item WHERE org_id=1 AND name LIKE '自检·%'`);
ok(residue.rows[0].n === 0, '自检数据已清理还原', `residue=${residue.rows[0].n}`);
await db.end();

out.push(fails === 0 ? 'ALL_PASS' : `FAILS=${fails}`);
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/approval_selfcheck.out.txt', out.join('\n') + '\n');
console.log(fails === 0 ? 'ALL_PASS' : `FAILS=${fails}`);

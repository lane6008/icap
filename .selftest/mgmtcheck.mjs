// 管理工作台自测：登录 demo(gm 单角色) 与 admin(system_admin)，校验
//  ① 视角可见性收口：admin 工作台仅 system_admin（gm 被拒），gm 可走销售视角；
//  ② /workbench/today?view= 按角色 + 配置聚合，事项带 target；
//  ③ /system/workbench-tasks CRUD（admin，setting:edit）。
const BASE = 'http://localhost:3001/api';

async function login(username) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  const data = await res.json();
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')];
  const session = (sc.find((c) => c && c.startsWith('icap_session=')) || '').split(';')[0];
  if (!data.user || !session) throw new Error(`login ${username} failed: ${JSON.stringify(data)} / cookie=${session}`);
  return { cookie: session, csrf: data.csrfToken || '', user: data.user };
}
const H = (s) => ({ 'Content-Type': 'application/json', Cookie: s.cookie, 'X-CSRF-Token': s.csrf });
const get = async (s, p) => { const r = await fetch(`${BASE}${p}`, { headers: H(s), credentials: 'include' }); return { status: r.status, body: await r.json().catch(() => null) }; };
const send = async (s, m, p, b) => { const r = await fetch(`${BASE}${p}`, { method: m, headers: H(s), body: b ? JSON.stringify(b) : undefined, credentials: 'include' }); return { status: r.status, body: await r.json().catch(() => null) }; };

const out = [];
const assert = (cond, msg) => out.push(`${cond ? 'PASS' : 'FAIL'} ${msg}`);

const demo = await login('demo');
const admin = await login('admin');
assert(demo.user.roles.some((r) => ['gm', 'sales_supervisor'].includes(r)), `demo roles=${demo.user.roles.join(',')}`);
assert(admin.user.roles.includes('system_admin'), `admin roles=${admin.user.roles.join(',')}`);

// ① 视角收口：admin 工作台仅 system_admin（与 menu.ts 的 sysOnly 同口径），gm 走销售视角
const wbAdminGm = await get(demo, '/workbench/today?view=admin');
assert(wbAdminGm.status === 403, `gm 查看 admin 工作台被拒 status=${wbAdminGm.status}`);
const wb = await get(demo, '/workbench/today?view=sales');
assert(wb.status === 200, `demo workbench(sales) status=${wb.status}`);
const q = wb.body?.zones?.pendingQueue ?? [];
const kinds = q.map((i) => i.kind);
assert(q.length > 0, `demo pendingQueue len=${q.length} kinds=[${[...new Set(kinds)].join(',')}]`);
const withTarget = q.filter((i) => i.target && i.target.to);
assert(withTarget.length === q.length, `all items carry target: ${withTarget.length}/${q.length}`);
const approvalItems = q.filter((i) => i.kind === 'quot_approval');
assert(approvalItems.length > 0, `gm sees quot_approval items=${approvalItems.length}`);
const titles = q.map((i) => i.title).slice(0, 6);
out.push(`INFO demo titles: ${JSON.stringify(titles, null, 0)}`);
out.push(`INFO demo alerts len=${(wb.body?.zones?.alerts ?? []).length}, anomalies len=${(wb.body?.zones?.anomalies ?? []).length}`);
const wbSys = await get(admin, '/workbench/today?view=admin');
assert(wbSys.status === 200 && wbSys.body?.zones?.ferry != null, `system_admin admin 工作台带摆渡运维区 status=${wbSys.status} ferry=${wbSys.body?.zones?.ferry ? 'yes' : 'no'}`);

// ② 配置列表：admin 放行、demo(gm 无 setting:edit) 应 403
const cfgAdmin = await get(admin, '/system/workbench-tasks');
assert(cfgAdmin.status === 200 && Array.isArray(cfgAdmin.body) && cfgAdmin.body.length >= 8, `admin list len=${Array.isArray(cfgAdmin.body) ? cfgAdmin.body.length : cfgAdmin.status}`);
const cfgDemo = await get(demo, '/system/workbench-tasks');
assert(cfgDemo.status === 403, `demo(config read) forbidden status=${cfgDemo.status}`);

// ③ CRUD 闭环（admin）
const created = await send(admin, 'POST', '/system/workbench-tasks', {
  taskCode: 'selftest_tmp', taskName: '自测临时业务', category: 'operation', sourceKind: 'review_queue', sourceRef: 'level_fix',
  handlerRoles: 'gm, owner', targetRoute: '/app/M2/ledger', actionKey: 'adjudicate', actionLabel: '去改判', sortOrder: 999, enabled: true, note: 'selftest',
});
assert(created.status >= 200 && created.status < 300 && created.body?.id, `create status=${created.status} id=${created.body?.id}`);
const id = created.body?.id;
const upd = await send(admin, 'PATCH', `/system/workbench-tasks/${id}`, {
  taskName: '自测临时业务改', category: 'operation', sourceKind: 'review_queue', sourceRef: 'level_fix',
  handlerRoles: 'gm', targetRoute: '/app/M2/ledger', actionKey: 'adjudicate', actionLabel: '去改判', sortOrder: 999, enabled: false,
});
assert(upd.status === 200 && upd.body?.enabled === false && upd.body?.task_name === '自测临时业务改', `update status=${upd.status} enabled=${upd.body?.enabled}`);
const del = await send(admin, 'DELETE', `/system/workbench-tasks/${id}`);
assert(del.status === 200 && del.body?.removed === true, `delete status=${del.status}`);

// 校验：停用/删除后不出现在管理工作台（level_fix 已因 disabled 临时项不受影响；主键已软删）
const after = await get(admin, '/system/workbench-tasks');
assert(!after.body.some((r) => r.task_code === 'selftest_tmp'), 'tmp task removed from list');

// 校验非法创建被拒（source_kind 非法）
const bad = await send(admin, 'POST', '/system/workbench-tasks', { taskCode: 'bad_x', taskName: 'x', category: 'operation', sourceKind: 'wrong', sourceRef: 'y' });
assert(bad.status === 400, `invalid source_kind rejected status=${bad.status}`);

console.log(out.join('\n'));
console.log(out.some((l) => l.startsWith('FAIL')) ? '\n== SELFTEST FAILED ==' : '\n== SELFTEST ALL PASS ==');

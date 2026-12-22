// M5-01/02 冒烟：全面取消角色兼任后，人员列表每账号应只有一个角色。
const BASE = 'http://localhost:3001/api';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };

async function login(user, pwd) {
  const r = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: user, password: pwd }) });
  const cookies = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, cookies };
}
const { status, cookies } = await login('admin', 'Demo@2026');
ok(status === 200, `登录 admin 200（got ${status}）`);
const H = { cookie: cookies };
const get = async (p) => { const r = await fetch(BASE + p, { headers: H }); return { s: r.status, j: await r.json().catch(() => null) }; };

for (const line of ['marketing', 'sales']) {
  const res = await get(`/identity/users?line=${line}`);
  const rows = Array.isArray(res.j) ? res.j : [];
  ok(res.s === 200 && rows.length > 0, `line=${line} 列表 200 且非空（${rows.length} 行）`);
  const multi = rows.filter((u) => !Array.isArray(u.roles) || u.roles.length !== 1);
  ok(multi.length === 0, `line=${line} 每账号仅 1 个角色（越界=${JSON.stringify(multi.map((u) => [u.username, u.roles]))}）`);
  const noPrimary = rows.filter((u) => u.primaryRole !== (u.roles?.[0] ?? null) || (u.concurrentRoles?.length ?? 0) !== 0);
  ok(noPrimary.length === 0, `line=${line} primaryRole=唯一角色且 concurrentRoles 为空`);
}

// ailing 归位单角色
const mk = await get('/identity/users?line=marketing');
const ailing = (mk.j ?? []).find((u) => u.username === 'ailing');
ok(ailing && JSON.stringify(ailing.roles) === '["marketing_manager"]', `ailing 仅 marketing_manager（got ${JSON.stringify(ailing?.roles)}）`);

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
if (fail === 0) process.exit(0);

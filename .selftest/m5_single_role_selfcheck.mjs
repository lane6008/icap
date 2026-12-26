// M5-01/02 冒烟：全面取消角色兼任后，人员列表每账号应只有一个「主/兼任」角色。
// V2.1k（migration 0080）例外：signer 为独立职能岗，M5-04 登记在册员工时直接补授且不删主角色（主角色保留），
//   该补授走 icap_user_role 直插、不经兼任校验，故不计入「兼任」口径（见 SDD §912、roles.ts STANDALONE_ROLES）。
//   待补录遗留：listUsers 按 ROLE_LEVEL 定序，signer(2) 会排在 ops_specialist(4) 前当主角色（身份页读模型口径待订正）。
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
  const core = (u) => (u.roles ?? []).filter((r) => r !== 'signer');
  const signerBound = rows.filter((u) => (u.roles ?? []).includes('signer'));
  const multi = rows.filter((u) => !Array.isArray(u.roles) || core(u).length !== 1);
  ok(multi.length === 0, `line=${line} 每账号仅 1 个主/兼任角色（signer 补授除外，越界=${JSON.stringify(multi.map((u) => [u.username, u.roles]))}）`);
  const noPrimary = rows.filter((u) => (u.roles ?? []).includes('signer') ? false : u.primaryRole !== (u.roles?.[0] ?? null) || (u.concurrentRoles?.length ?? 0) !== 0);
  ok(noPrimary.length === 0, `line=${line} 非会签账号 primaryRole=唯一角色且 concurrentRoles 为空`);
  // signer 补授行只能多出一个 signer（不得顺带其他兼任），否则违反一人一角色
  ok(signerBound.every((u) => u.roles.length === 2 && core(u).length === 1), `line=${line} signer 补授行仅 signer+1 个主角色（实际=${JSON.stringify(signerBound.map((u) => [u.username, u.roles]))}）`);
  if (signerBound.length) console.log(`  · line=${line} signer 补授账号（主角色保留）：${signerBound.map((u) => `${u.username}:${core(u)[0]}`).join(' ')}`);
}

// ailing 归位单角色
const mk = await get('/identity/users?line=marketing');
const ailing = (mk.j ?? []).find((u) => u.username === 'ailing');
ok(ailing && JSON.stringify(ailing.roles) === '["marketing_manager"]', `ailing 仅 marketing_manager（got ${JSON.stringify(ailing?.roles)}）`);

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
if (fail === 0) process.exit(0);

// M3-07 冒烟：验证 wonReady 过滤（仅可赢单集）+ 行内赢单门禁校验端点可用。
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
const rf = async (p, init) => { for (let i = 0; i < 3; i++) { try { return await fetch(BASE + p, init); } catch (e) { if (i === 2) throw e; await new Promise((r) => setTimeout(r, 300)); } } };
const get = async (p) => { const r = await rf(p, { headers: H }); return { s: r.status, j: await r.json().catch(() => null) }; };
const post = async (p, b) => { const r = await rf(p, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { s: r.status, j: await r.json().catch(() => null) }; };

const ALLOWED = new Set(['S6已报价', 'S7已寄样', 'S8已输单']);

// 1) wonReady=1 结果集
const won = await get('/triplegate/inquiries?wonReady=1&limit=200');
ok(won.s === 200, `wonReady 列表 200（got ${won.s}）`);
const wonRows = Array.isArray(won.j) ? won.j : [];
const wonStatus = [...new Set(wonRows.map((r) => r.current_status))];
console.log('  wonReady 状态分布:', JSON.stringify(wonStatus), 'count=', wonRows.length);
ok(wonRows.length > 0, 'wonReady 至少返回若干行（demo 有 S6/S7）');
ok(wonStatus.every((s) => ALLOWED.has(s)), `wonReady 仅含可赢单集（offenders=${JSON.stringify(wonStatus.filter((s) => !ALLOWED.has(s)))}）`);

// 2) 缺省列表应更宽（含 S6/S7 之外的状态），且含 S8已成交
const all = await get('/triplegate/inquiries?limit=200');
const allRows = Array.isArray(all.j) ? all.j : [];
const allStatus = new Set(allRows.map((r) => r.current_status));
ok(all.s === 200 && allRows.length > wonRows.length, `缺省列表更宽（all=${allRows.length} > wonReady=${wonRows.length}）`);
ok(allStatus.has('S8已成交') && !wonStatus.includes('S8已成交'), 'S8已成交 在缺省列表、被 wonReady 排除');

// 3) 行内赢单门禁校验端点：取一个 wonReady 行 POST /toolbox/won-checklist
const sample = wonRows[0];
if (sample) {
  const chk = await post('/toolbox/won-checklist', { inquiryId: sample.id });
  ok(chk.s === 200 || chk.s === 201, `won-checklist 可调用（inquiryId=${sample.id}, status=${chk.s}）`);
  ok(chk.j && Array.isArray(chk.j.items), 'won-checklist 返回 items 凭证清单');
} else {
  ok(false, 'wonReady 无样本行，无法测 won-checklist');
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
// 不用 process.exit：undici 的 keep-alive 句柄被强制销毁会在 Windows 上报
//   Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)（退出码 0xC0000409），改用 exitCode 让事件循环自行收尾。
process.exitCode = fail === 0 ? 0 : 1;

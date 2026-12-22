// M5-02 花名册接口冒烟：新增的 person 17 应出现在销售部花名册且 enrolled=false（页面显示「待添加」），
// 且 roleFromJob 预填为 sales_rep；不产生任何写操作（只读 GET）。
import { writeFileSync } from 'node:fs';
const BASE = 'http://127.0.0.1:3001/api';
const out = [];
const log = (s) => out.push(s);
let pass = 0;
let fail = 0;
const ok = (c, m, extra = '') => {
  if (c) pass++;
  else fail++;
  log(`  ${c ? 'PASS' : 'FAIL'} ${m}${extra ? ` | ${extra}` : ''}`);
};

async function login(username) {
  const r = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  return { status: r.status, cookie: (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ') };
}

for (const who of ['zhangsan', 'admin']) {
  const { status, cookie } = await login(who);
  ok(status === 200, `登录 ${who}`, `status=${status}`);
  if (status !== 200) continue;
  const r = await fetch(`${BASE}/identity/persons?line=sales`, { headers: { cookie, connection: 'close' } });
  const rows = await r.json().catch(() => null);
  ok(r.status === 200 && Array.isArray(rows), `GET /identity/persons?line=sales`, `status=${r.status} rows=${Array.isArray(rows) ? rows.length : 'N/A'}`);
  const p17 = (Array.isArray(rows) ? rows : []).find((x) => Number(x.personId) === 17);
  log(`   花名册：${(rows ?? []).map((x) => `${x.personId}${x.realName}/${x.enrolled ? '已入系统' : '待添加'}`).join('  ')}`);
  ok(!!p17, `${who}: 存在 person=17 行`);
  if (p17) {
    ok(p17.enrolled === false, `${who}: 17 号 enrolled=false（页面「待添加」）`, JSON.stringify({ enrolled: p17.enrolled, accountUserId: p17.accountUserId }));
    ok(p17.realName === '陈十四' && p17.username === 'chenshisi' && p17.deptName === '销售1组', `${who}: 姓名/账号/部门正确`, `${p17.realName}/${p17.username}/${p17.deptName}`);
    ok(p17.derivedRole === 'sales_rep', `${who}: 岗位「销售业务」推导预填角色 = sales_rep`, `derivedRole=${p17.derivedRole}`);
    ok(p17.superUserId != null, `${who}: 上级账号自动带出（person.super_id=13 刘十）`, `superUserId=${p17.superUserId}`);
  }
}

log(`\n结果：PASS ${pass} / FAIL ${fail}`);
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/m5_persons_pending_selfcheck.out.txt', out.join('\n'), 'utf8');
console.log(`done pass=${pass} fail=${fail}`);

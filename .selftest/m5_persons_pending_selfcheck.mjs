// M5-02 花名册接口冒烟：销售部花名册应含 person=17（陈十四），`enrolled` 为派生位（= 是否存在存活 icap_user 行），
// 且 roleFromJob 预填为 sales_rep、上级账号自动带出。
// 口径：demo_seed 会给全部 person 建账号（花名册全为「已入系统」），所以下面先用属主连接把 17 号账号
//   软删（deleted_at）造出「待添加」态读一次，再原位还原读一次，同时覆盖两个分支；净零写入（finally 必恢复）。
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = (m[2] ?? '').trim();
}
const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
const pg = require('pg');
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

const owner = new pg.Client({
  connectionString: `postgresql://postgres:${process.env.PGSQL_PASSWORD}@127.0.0.1:5432/${process.env.PGSQL_DATABASE ?? 'ICAP_pg'}`,
});
await owner.connect();

// 一次轮次：登录两个账号读花名册，按期望的 enrolled 态断言
async function round(expectEnrolled, tag) {
  for (const who of ['zhangsan', 'admin']) {
    const { status, cookie } = await login(who);
    ok(status === 200, `[${tag}] 登录 ${who}`, `status=${status}`);
    if (status !== 200) continue;
    const r = await fetch(`${BASE}/identity/persons?line=sales`, { headers: { cookie, connection: 'close' } });
    const rows = await r.json().catch(() => null);
    ok(r.status === 200 && Array.isArray(rows), `[${tag}] GET /identity/persons?line=sales`, `status=${r.status} rows=${Array.isArray(rows) ? rows.length : 'N/A'}`);
    const p17 = (Array.isArray(rows) ? rows : []).find((x) => Number(x.personId) === 17);
    log(`   花名册：${(rows ?? []).map((x) => `${x.personId}${x.realName}/${x.enrolled ? '已入系统' : '待添加'}`).join('  ')}`);
    ok(!!p17, `[${tag}] ${who}: 存在 person=17 行`);
    if (p17) {
      ok(p17.enrolled === expectEnrolled, `[${tag}] ${who}: 17 号 enrolled=${expectEnrolled}（页面「${expectEnrolled ? '已入系统' : '待添加'}」）`, JSON.stringify({ enrolled: p17.enrolled, accountUserId: p17.accountUserId }));
      ok(p17.realName === '陈十四' && p17.username === 'chenshisi' && p17.deptName === '销售1组', `[${tag}] ${who}: 姓名/账号/部门正确`, `${p17.realName}/${p17.username}/${p17.deptName}`);
      ok(p17.derivedRole === 'sales_rep', `[${tag}] ${who}: 岗位「销售业务」推导预填角色 = sales_rep`, `derivedRole=${p17.derivedRole}`);
      ok(p17.superUserId != null, `[${tag}] ${who}: 上级账号自动带出（person.super_id=13 刘十）`, `superUserId=${p17.superUserId}`);
      if (!expectEnrolled) ok(!p17.accountUserId, `[${tag}] ${who}: 待添加行不回带 accountUserId`, `accountUserId=${p17.accountUserId}`);
      else ok(p17.accountUserId != null, `[${tag}] ${who}: 已入系统行回带 accountUserId`, `accountUserId=${p17.accountUserId}`);
    }
  }
}

try {
  const acc = await owner.query(`SELECT id, deleted_at FROM icap_user WHERE person_id = 17 AND org_id = 1 ORDER BY id LIMIT 1`);
  if (!acc.rows[0]) {
    ok(false, '库内存在 person=17 的账号行（demo_seed 全量入册）');
  } else {
    log(`   锚定账号 id=${acc.rows[0].id}（deleted_at=${acc.rows[0].deleted_at ?? 'null'}）`);
    // ① 软删→「待添加」分支
    await owner.query(`UPDATE icap_user SET deleted_at = now() WHERE id = $1`, [acc.rows[0].id]);
    await round(false, '待添加');
    // ② 原位还原→「已入系统」分支
    await owner.query(`UPDATE icap_user SET deleted_at = $2 WHERE id = $1`, [acc.rows[0].id, acc.rows[0].deleted_at]);
    await round(true, '已入系统');
  }
} finally {
  // 兜底还原：异常路径下也不留下被软删的演示账号
  await owner.query(`UPDATE icap_user SET deleted_at = NULL WHERE person_id = 17 AND org_id = 1`).catch(() => {});
  await owner.end();
}

log(`\n结果：PASS ${pass} / FAIL ${fail}`);
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/m5_persons_pending_selfcheck.out.txt', out.join('\n'), 'utf8');
console.log(`done pass=${pass} fail=${fail}`);
process.exitCode = fail === 0 ? 0 : 1;

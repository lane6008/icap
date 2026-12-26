// 纯会签人最小访问面自检（M1-04）：静态口径 + 真实 HTTP + 真实 DB（临时改角色，finally 还原）。
// 口径（用户 2026-12-26）：财务 / 法务 / 产品类外部会签人登录后只访问 M1-04，不看也不操作其他页面。
// 运行：node --env-file=.env .selftest/signer_scope_selfcheck.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]+$/, '');
const BASE = 'http://localhost:3001/api';
const PWD = 'Demo@2026';
let pass = 0;
let fail = 0;
const log = (s) => console.log(s);
const ok = (c, m, extra) => {
  if (c) { pass++; log(`  \u2713 ${m}`); }
  else { fail++; log(`  \u2717 ${m}${extra ? ` :: ${typeof extra === 'string' ? extra : JSON.stringify(extra)}` : ''}`); }
};

// ── 1. 静态：menu.ts 黑名单标注 + permMatrix 实际应用 ──────────────────────────
const menuSrc = readFileSync(`${ROOT}/apps/web/src/nav/menu.ts`, 'utf8');
const matrixSrc = readFileSync(`${ROOT}/apps/web/src/nav/permMatrix.ts`, 'utf8');
log('== 1. 静态口径（menu.ts denyRoles / permMatrix 判定式）==');
ok(/denyRoles\?: string\[\]/.test(menuSrc), 'MenuModule/MenuLeaf 已声明 denyRoles 字段');
ok(/!m\.denyRoles\?\.includes\(role\)/.test(matrixSrc) && /!it\.denyRoles\?\.includes\(role\)/.test(matrixSrc), 'buildDefaultMenu 模块与叶子两层都应用 denyRoles');
// 按模块切片断言：从 `key: 'M5'` 到下一个 `key: 'M` 之间必须出现 denyRoles: ['signer']
const moduleSlice = (key) => {
  const s = menuSrc.indexOf(`key: '${key}',`);
  if (s < 0) return '';
  const rest = menuSrc.slice(s + 1);
  const next = rest.search(/\n {4}key: 'M\d+',/);
  return next < 0 ? rest : rest.slice(0, next);
};
for (const k of ['M5', 'M6', 'M7', 'M8', 'M11']) {
  ok(/denyRoles: \['signer'\]/.test(moduleSlice(k)), `${k} 模块已对 signer 收口（denyRoles）`);
}
for (const k of ['M1', 'M10']) {
  ok(!/denyRoles: \['signer'\]/.test(moduleSlice(k)), `${k} 模块未收口（M1-04 会签工作台 / M10 本人账号自助保留）`);
}

// ── 2. 复刻默认矩阵：signer 应只见 M1-04 与 M10 两页 ──────────────────────────
const { MENU } = await import(pathToFileURL(`${ROOT}/apps/web/src/nav/menu.ts`).href);
const FULL = ['system_admin', 'gm', 'owner'];
const visibleFor = (role) => {
  const full = FULL.includes(role);
  const out = [];
  for (const m of MENU) {
    const modVis = (full || !m.roles || m.roles.includes(role)) && !m.denyRoles?.includes(role);
    if (!modVis) continue;
    const leaves = m.items
      .filter((it) => (!it.sysOnly || role === 'system_admin') && (full || !it.roles || it.roles.includes(role)) && !it.denyRoles?.includes(role))
      .map((it) => it.key);
    if (leaves.length) out.push({ mod: m.key, leaves });
  }
  return out;
};
log('== 2. 默认菜单可见面（signer）==');
const signerVis = visibleFor('signer');
const signerMods = signerVis.map((x) => x.mod).join(',');
ok(signerMods === 'M1,M10', `signer 一级可见模块 = M1,M10（got ${signerMods}）`, signerVis);
const m1 = signerVis.find((x) => x.mod === 'M1');
ok(m1 && m1.leaves.join(',') === 'signer-workbench', `signer 在 M1 只见会签人工作台（got ${m1?.leaves?.join(',')}）`);
const m10 = signerVis.find((x) => x.mod === 'M10');
ok(m10 && m10.leaves.length === 2, `signer 保留 M10 账户与安全两页（got ${m10?.leaves?.join(',')}）`);
// 叠加角色的账号不受限（wangwu = ops_specialist + signer 仍应见运营侧模块）
const stacked = visibleFor('ops_specialist').length;
ok(stacked >= 3, `ops_specialist 视角不受影响（可见 ${stacked} 个模块）`);

// ── 3. 运行期：临时造一个纯 signer 账号，验接口收口 ───────────────────────────
const { appPool } = await import(pathToFileURL(`${ROOT}/packages/db/dist/index.js`).href);
const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const q = async (sql, params) => appPool.query(sql, params);

async function login(user, pwd) {
  const r = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username: user, password: pwd }),
  });
  const cookies = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, cookies };
}

let target = null;
let saved = [];
try {
  log('== 3. 运行期接口面（真实 HTTP）==');
  const { rows } = await q(
    `SELECT u.id, u.username FROM icap_user u
      WHERE u.username='wangwu' AND u.deleted_at IS NULL AND u.status='active' LIMIT 1`,
  );
  if (rows.length === 0) throw new Error('未找到演示账号 wangwu（请先跑 demo_seed.sql）');
  target = { id: Number(rows[0].id), username: String(rows[0].username) };

  const { rows: before } = await q(`SELECT role_code FROM icap_user_role WHERE org_id=$1 AND user_id=$2 ORDER BY role_code`, [ORG_ID, target.id]);
  saved = before.map((r) => r.role_code);
  log(`  取号 ${target.username} 原角色=${JSON.stringify(saved)}`);

  // 摘掉非 signer 角色 → 变成纯会签人（模拟 M5-04 新开的 signer_<personId> 账号）
  await q(`DELETE FROM icap_user_role WHERE org_id=$1 AND user_id=$2 AND role_code <> 'signer'`, [ORG_ID, target.id]);

  const lg = await login(target.username, PWD);
  ok(lg.status === 200, `${target.username} 登录 200（got ${lg.status}）`);
  const H = { cookie: lg.cookies, 'content-type': 'application/json', connection: 'close' };
  const get = async (p) => { const r = await fetch(BASE + p, { headers: H }); return { s: r.status, j: await r.json().catch(() => null) }; };
  const post = async (p, b) => { const r = await fetch(BASE + p, { method: 'POST', headers: H, body: JSON.stringify(b ?? {}) }); return { s: r.status, j: await r.json().catch(() => null) }; };

  const me = await get('/auth/me');
  ok(me.s === 200 && JSON.stringify(me.j?.user?.roles ?? me.j?.roles ?? []) === '["signer"]', 'GET /auth/me 200 且角色只剩 signer', me.j);
  const my1 = await get('/countersign/my?status=pending');
  ok(my1.s === 200, `GET /countersign/my 200（面内放行，got ${my1.s}）`, my1.j);
  const my2 = await get('/countersign/my?status=decided');
  ok(my2.s === 200, `GET /countersign/my?status=decided 200（got ${my2.s}）`);

  // 面外一律 403（这些正是收口前 signer 能过能力门的越界点）
  const leaks = [
    ['POST /toolbox/container', () => post('/toolbox/container', { cbm: 1, weight: 100 })],
    ['POST /toolbox/first-response', () => post('/toolbox/first-response', { receivedAt: '2026-12-01 09:00' })],
    ['POST /toolbox/quotation-diff', () => post('/toolbox/quotation-diff', { a: 1, b: 2 })],
    ['GET /workbench/today', () => get('/workbench/today')],
    ['GET /quotation/pending-inquiries', () => get('/quotation/pending-inquiries')],
    ['GET /knowledge/entries', () => get('/knowledge/entries')],
    ['GET /analytics/funnel', () => get('/analytics/funnel')],
    ['GET /approval', () => get('/approval')],
    ['GET /system/signers', () => get('/system/signers')],
    ['GET /identity/users', () => get('/identity/users?line=marketing')],
    ['GET /customer/list', () => get('/customer/list')],
  ];
  for (const [name, fn] of leaks) {
    const r = await fn();
    ok(r.s === 403, `${name} 越界被拦 403（got ${r.s}）`, r.s !== 403 ? r.j : undefined);
  }
  // 未登录仍应 401（本面判定不得把未认证请求变成 403）
  const anon = await fetch(`${BASE}/knowledge/entries`, { headers: { connection: 'close' } });
  ok(anon.status === 401, `未登录访问 /knowledge/entries 仍 401（got ${anon.status}）`);
} catch (e) {
  fail++;
  log(`  \u2717 运行期段异常：${e?.message ?? e}`);
} finally {
  // 还原角色授予
  if (target && saved.length) {
    for (const rc of saved) {
      await q(`INSERT INTO icap_user_role (org_id, user_id, role_code) VALUES ($1,$2,$3) ON CONFLICT (org_id, user_id, role_code) DO NOTHING`, [ORG_ID, target.id, rc]);
    }
    const { rows: after } = await q(`SELECT role_code FROM icap_user_role WHERE org_id=$1 AND user_id=$2 ORDER BY role_code`, [ORG_ID, target.id]);
    const restored = after.map((r) => r.role_code).join(',') === [...saved].sort().join(',');
    ok(restored, `已还原 ${target.username} 角色为 ${JSON.stringify(saved)}`, after.map((r) => r.role_code));
  }
  await appPool.end().catch(() => {});
}

log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exitCode = fail === 0 ? 0 : 1;

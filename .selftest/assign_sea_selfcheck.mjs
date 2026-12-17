// 0052「分派与公海」收口实测：销售主管可分派（assign:execute 补授），市场/运营岗已被撤销（403）。
// 临时询盘由本脚本自建、结束即清理（属主连接 + session_replication_role=replica 绕过投影/仅追加守卫）。
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
const pg = require('pg');

const BASE = 'http://localhost:3001/api';
const RUN = `selftest-sea-${Date.now()}`;
const lines = [];
const out = (s) => {
  console.log(s);
  lines.push(s);
};

const owner = new pg.Client({
  connectionString: `postgresql://postgres:${process.env.PGSQL_PASSWORD ?? '1234'}@127.0.0.1:5432/ICAP_pg`,
});
await owner.connect();

async function api(path, { method = 'GET', body, cookie } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', connection: 'close', ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 非 JSON 保留原文 */
  }
  return { status: res.status, json, text };
}

async function login(username) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  const me = cookie ? await api('/auth/me', { cookie }) : { json: null };
  return { cookie, roles: me.json?.roles ?? [], status: res.status };
}

const created = [];
async function seedInquiry(tag) {
  const r = await owner.query(
    `INSERT INTO inquiry (org_id, customer_id, channel, external_ref, level, status, funnel_stage, source, owner_person_id)
     VALUES (1, NULL, 'website', $1, 'B', 'active', 'S3', 'auto', NULL) RETURNING id`,
    [`${RUN}-${tag}`],
  );
  const id = Number(r.rows[0].id);
  created.push(id);
  return id;
}

let fail = 0;
const check = (name, ok, extra = '') => {
  if (!ok) fail++;
  out(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` | ${extra}` : ''}`);
};

try {
  // ── ① 销售主管（liushi）可执行分派 ────────────────────────────────────
  const sup = await login('liushi');
  out(`liushi login=${sup.status} roles=${JSON.stringify(sup.roles)}`);
  check('销售主管登录成功', sup.status === 201 || sup.status === 200);
  const inq1 = await seedInquiry('sup');
  const r1 = await api(`/assign/inquiry/${inq1}`, { method: 'POST', cookie: sup.cookie });
  out(`assign(sales_supervisor) status=${r1.status} body=${JSON.stringify(r1.json ?? r1.text).slice(0, 260)}`);
  check('销售主管分派不再 403（200/201/409 皆算放行）', [200, 201, 409].includes(r1.status), `status=${r1.status}`);

  // ── ② 市场部经理（ailing）已被撤销分派能力 → 403 ──────────────────────
  const mkt = await login('ailing');
  out(`ailing login=${mkt.status} roles=${JSON.stringify(mkt.roles)}`);
  const inq2 = await seedInquiry('mkt');
  const r2 = await api(`/assign/inquiry/${inq2}`, { method: 'POST', cookie: mkt.cookie });
  out(`assign(marketing_manager) status=${r2.status} body=${JSON.stringify(r2.json ?? r2.text).slice(0, 260)}`);
  check('市场部经理分派被拒 403', r2.status === 403, `status=${r2.status}`);

  // ── ③ 运营专员（hushisan）同样被拒 ───────────────────────────────────
  const ops = await login('hushisan');
  out(`hushisan login=${ops.status} roles=${JSON.stringify(ops.roles)}`);
  const inq3 = await seedInquiry('ops');
  const r3 = await api(`/assign/inquiry/${inq3}`, { method: 'POST', cookie: ops.cookie });
  check('运营专员分派被拒 403', r3.status === 403, `status=${r3.status}`);

  // ── ④ 销售专员仍无 ownership 管理类能力（退单应 403）──────────────────
  const rep = await login('mashier');
  out(`mashier login=${rep.status} roles=${JSON.stringify(rep.roles)}`);
  const r4 = await api(`/assign/return/${inq1}`, { method: 'POST', body: { reason: '自检：专员不应可退单' }, cookie: rep.cookie });
  check('销售专员退单被拒 403', r4.status === 403, `status=${r4.status}`);
} catch (e) {
  fail++;
  out(`EXCEPTION ${(e && e.message) || e}`);
} finally {
  try {
    await owner.query(`SET session_replication_role = replica`);
    await owner.query(`DELETE FROM funnel_event WHERE org_id=1 AND inquiry_id = ANY($1::bigint[])`, [created]);
    await owner.query(`DELETE FROM ownership WHERE org_id=1 AND entity_type='inquiry' AND entity_id = ANY($1::bigint[])`, [created]);
    await owner.query(`DELETE FROM outbox_event WHERE org_id=1 AND payload->>'entityId' = ANY($1::text[])`, [created.map(String)]);
    await owner.query(`DELETE FROM inquiry WHERE org_id=1 AND id = ANY($1::bigint[])`, [created]);
    await owner.query(`RESET session_replication_role`);
    out(`cleanup done (${created.length} 条临时询盘)`);
  } catch (e) {
    out(`CLEANUP-FAIL ${(e && e.message) || e}`);
  }
  await owner.end();
  out(`=== fail=${fail} ===`);
  writeFileSync('e:/0-Qoder/0-ICAP/.selftest/assign_sea_selfcheck.out.txt', lines.join('\n'));
}

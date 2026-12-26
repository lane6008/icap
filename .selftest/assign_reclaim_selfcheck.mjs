// M3-01/M3-02 改派与公海列表端到端只读冒烟（真实 API）：
//  1) GET /assign/public 行含 raw_id —— 支撑「公海列表」行内「询盘详情」深链 /ingest/raw/:raw_id；
//  2) GET /assign/candidates 含 person_id / real_name / current_load —— 支撑「按询盘编号改派」新归属人下拉；
//  3) /assign/reassign/:id、/assign/return/:id 路由可达（未登录 401/403，不触发写）。
import { readFileSync } from 'node:fs';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}
const BASE = 'http://localhost:3001/api';

let pass = 0;
let fail = 0;
const ok = (cond, label, extra = '') => {
  if (cond) {
    pass += 1;
    console.log(`  [OK] ${label}${extra ? ' :: ' + extra : ''}`);
  } else {
    fail += 1;
    console.log(`  [FAIL] ${label}${extra ? ' :: ' + extra : ''}`);
  }
};

let cookie = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, path, body) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(BASE + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* 非 JSON 保留 text */
      }
      return { status: res.status, json, text };
    } catch (e) {
      if (attempt === 3) throw e;
      await sleep(2000);
    }
  }
  return { status: 0, json: null, text: '' };
}
const login = async (username) => {
  const res = await fetch(BASE + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  if (!res.ok) throw new Error(`login ${username} failed: ${res.status}`);
  const setCookie = res.headers.getSetCookie?.() ?? [];
  cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  if (!cookie) throw new Error(`login ${username}: 未拿到会话 Cookie`);
};

// ── 1. 公海列表含 raw_id ──
console.log('\n[1] GET /assign/public：行含 raw_id（支撑公海列表「询盘详情」深链）');
await login('demo');
const pub = await api('GET', '/assign/public');
ok(pub.status === 200, 'GET /assign/public → 200', `status=${pub.status}`);
const pubRows = Array.isArray(pub.json) ? pub.json : (pub.json?.rows ?? pub.json?.items ?? []);
ok(pubRows.length > 0, '示例库存在公海询盘', `rows=${pubRows.length}`);
ok(
  pubRows.every((r) => r.raw_id != null),
  '每行都带 raw_id（询盘详情 /ingest/raw/:raw_id 可用）',
  pubRows.map((r) => `${r.id}:${r.raw_id}`).slice(0, 8).join(','),
);

// ── 2. 候选池字段齐全（支撑改派「选择新归属人」下拉）──
console.log('\n[2] GET /assign/candidates：含 person_id / real_name / current_load');
const cand = await api('GET', '/assign/candidates');
ok(cand.status === 200, 'GET /assign/candidates → 200', `status=${cand.status}`);
const candRows = Array.isArray(cand.json) ? cand.json : (cand.json?.rows ?? cand.json?.items ?? []);
ok(candRows.length > 0, '候选池非空', `rows=${candRows.length}`);
ok(
  candRows.every((r) => r.person_id != null),
  '每行都有 person_id（下拉 valueKey）',
);
ok(
  candRows.every((r) => r.real_name != null || r.person_id != null),
  '每行都能取到 real_name（下拉 label 回退 person_id）',
  candRows.map((r) => `${r.real_name ?? '?'}:${r.current_load ?? 0}`).slice(0, 6).join(','),
);
ok(
  candRows.every((r) => r.current_load === undefined || Number.isFinite(Number(r.current_load))),
  'current_load 为可显示数值（负载括号）',
);

// ── 3. 改派 / 退单路由可达（只验鉴权，不触发写）──
console.log('\n[3] /assign/reassign/:id、/assign/return/:id 路由存在（未登录 401/403，不误写）');
const noAuthRe = await fetch(BASE + '/assign/reassign/1', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
ok(noAuthRe.status === 401 || noAuthRe.status === 403, 'reassign 未登录被拒', `status=${noAuthRe.status}`);
const noAuthRet = await fetch(BASE + '/assign/return/1', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
ok(noAuthRet.status === 401 || noAuthRet.status === 403, 'return 未登录被拒', `status=${noAuthRet.status}`);

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
// 不用 process.exit（undici keep-alive 句柄被强制销毁会在 Windows 触发 0xC0000409），改用 exitCode 自行收尾。
process.exitCode = fail === 0 ? 0 : 1;

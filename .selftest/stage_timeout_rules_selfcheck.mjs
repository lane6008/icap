// M6 超时规则实测：S1 档已删除 → 列表 9 行，且对 S1 保存被拒（400）。
// 只读探测 + 一次必然被拒的写请求（不落库）。
const BASE = 'http://localhost:3001/api';
const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
console.log('login', login.status, cookie ? 'cookie-ok' : 'NO-COOKIE');

const res = await fetch(`${BASE}/rules/stage-timeout`, { headers: { cookie } });
console.log('list', res.status);
const rows = await res.json();
const list = Array.isArray(rows) ? rows : (rows.items ?? rows.data ?? []);
console.log('rows', list.length);
for (const r of list) console.log(' ', r.stage, '|', r.stage_label, '|', r.complete_text, '|', r.warn_text, '|', r.source_text);

const hasS1 = list.some((r) => r.stage === 'S1');
console.log(hasS1 ? 'BAD 列表仍含 S1' : 'OK 列表已无 S1');

const patch = await fetch(`${BASE}/rules/stage-timeout/S1`, {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json', cookie },
  body: JSON.stringify({ completeValue: 4, completeUnit: 'work_hours', warnValue: 1, warnUnit: 'work_hours' }),
});
console.log('PATCH S1 →', patch.status, (await patch.text()).slice(0, 200));

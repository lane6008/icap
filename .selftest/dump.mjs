// 转储指定接口的响应 JSON，便于人工核对页面会直出的英文键/值。
const BASE = 'http://localhost:3001/api';
const list = process.argv.slice(2);
const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
for (const p of list) {
  const res = await fetch(BASE + p, { headers: { cookie } });
  console.log(`\n===== ${p} -> ${res.status} =====`);
  if (!res.ok) continue;
  const json = await res.json();
  console.log(JSON.stringify(json, null, 1).slice(0, 3000));
}

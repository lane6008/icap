// 验证 /identity/users/:id/stats 的 owner_person_id↔icap_user.id 换算修复：zhangsan 等销售账号应有非 0 owned。
import { writeFileSync } from 'node:fs';
const BASE = `http://localhost:${process.env.P ?? '3001'}/api`;
const out = [`BASE=${BASE}`];

const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
if (!login.ok) {
  out.push(`admin login ${login.status} ${(await login.text()).slice(0, 200)}`);
} else {
  const users = await (await fetch(`${BASE}/identity/users`, { headers: { cookie } })).json();
  const list = Array.isArray(users) ? users : (users.items ?? []);
  out.push(`users=${list.length}`);
  for (const u of list.slice(0, 12)) {
    const res = await fetch(`${BASE}/identity/users/${u.userId}/stats`, { headers: { cookie } });
    const json = res.ok ? await res.json() : { error: res.status };
    out.push(`  #${u.userId} ${u.username} roles=${JSON.stringify(u.roles)} → ${JSON.stringify(json)}`);
  }
}
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/stats.out.txt', out.join('\n') + '\n', 'utf8');
console.log('DONE');

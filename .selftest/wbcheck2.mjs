// 找出哪个演示账号的销售工作台有队列（用于验证 stage_S* 跳转）。
import { writeFileSync } from 'node:fs';
const BASE = 'http://localhost:3001/api';
const users = ['admin', 'demo', 'ailing', 'zhangsan', 'lisi', 'wangwu', 'hushisan', 'xingran'];
const out = [];
for (const u of users) {
  const login = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: u, password: 'Demo@2026' }),
  });
  const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  if (!login.ok) { out.push(`${u}: login ${login.status}`); continue; }
  const me = await (await fetch(`${BASE}/auth/me`, { headers: { cookie } })).json();
  const res = await fetch(`${BASE}/workbench/today?view=sales`, { headers: { cookie } });
  const json = await res.json().catch(() => ({}));
  const q = json.zones?.pendingQueue ?? [];
  out.push(`${u}: roles=${JSON.stringify(me.roles ?? me)} sales队列=${q.length} ${q.slice(0, 8).map((x) => `${x.kind}#${x.refId}`).join(',')}`);
}
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/wbcheck2.out.txt', out.join('\n') + '\n', 'utf8');
console.log('DONE');

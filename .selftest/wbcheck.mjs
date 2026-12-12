// 核验工作台队列数据（登录 admin）并输出每类事项的 kind/refType/refId/opRef，供深链映射比对。
import { writeFileSync } from 'node:fs';
const BASE = 'http://localhost:3001/api';
const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
const out = [`login=${login.status}`];
for (const view of ['marketing', 'sales', 'admin']) {
  const res = await fetch(`${BASE}/workbench/today?view=${view}`, { headers: { cookie } });
  const json = await res.json();
  out.push(`\n=== ${view} (${res.status}) ===`);
  for (const zone of ['pendingQueue', 'alerts']) {
    out.push(`-- ${zone} --`);
    for (const it of json.zones?.[zone] ?? []) {
      out.push(`${it.kind} | ${it.refType}#${it.refId} | opRef=${it.opRef ?? '-'} | ${it.title}`);
    }
  }
  out.push('-- anomalies --');
  for (const a of json.zones?.anomalies ?? []) out.push(`${a.kind} | #${a.refId} | ${a.label} | ${a.status}`);
}
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/wbcheck.out.txt', out.join('\n') + '\n', 'utf8');
console.log('DONE');

// M10/M11 接口可达性探测（可指定端口）：逐条调用并在每次调用后复检健康状态，定位哪条请求会让 API 进程退出。
import { writeFileSync } from 'node:fs';
const BASE = `http://localhost:${process.env.PROBE_PORT ?? 3001}/api`;

async function health() {
  try {
    const r = await fetch(`${BASE}/health`);
    return r.status;
  } catch {
    return 'DOWN';
  }
}

const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
const out = [`base=${BASE} login=${login.status} cookie=${cookie ? 'ok' : 'NONE'} health=${await health()}`];

const users = await (await fetch(`${BASE}/identity/users`, { headers: { cookie } })).json();
const uid = Array.isArray(users) && users[0] ? users[0].userId : 1;
out.push(`identity/users rows=${Array.isArray(users) ? users.length : 'N/A'} firstUserId=${uid}`);

const CASES = [
  ['GET', '/auth/me'],
  ['POST', '/auth/change-password'],
  ['POST', '/identity/heartbeat'],
  ['POST', '/feishu/verify/issue'],
  ['POST', '/feishu/verify/verify'],
  ['POST', '/feishu/bind'],
  ['POST', '/feishu/notify/user'],
  ['POST', '/feishu/notify/group'],
  ['POST', '/feishu/events'],
  ['GET', '/feishu/events?limit=50'],
  ['GET', `/identity/users/${uid}/stats`],
  ['PATCH', `/identity/users/${uid}/status`],
  ['PATCH', `/identity/users/${uid}/duty-tag`],
  ['PATCH', `/identity/users/${uid}/delegated-confirmer`],
  ['POST', '/feishu/password/reset'],
];

for (const [method, p] of CASES) {
  const init = { method, headers: { cookie } };
  if (method !== 'GET') {
    init.headers['Content-Type'] = 'application/json';
    init.body = '{}';
  }
  let line;
  try {
    const res = await fetch(BASE + p, init);
    const text = (await res.text()).slice(0, 200).replace(/\s+/g, ' ');
    line = `${method} ${p} -> ${res.status} ${text}`;
  } catch (e) {
    line = `${method} ${p} !! ${e.message}`;
  }
  const h = await health();
  out.push(`${line}  [health-after=${h}]`);
  if (h === 'DOWN') {
    out.push('!! API 进程在上一条请求后退出，停止后续探测');
    break;
  }
}

writeFileSync('e:/0-Qoder/0-ICAP/.selftest/m910.out.txt', out.join('\n') + '\n', 'utf8');
console.log('written');

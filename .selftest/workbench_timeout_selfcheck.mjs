// 工作台「超时预警」事项实测：预警对象应为「还没执行的下一步环节」。
// 只读探测（GET /workbench/today），不写库。
const BASE = 'http://localhost:3001/api';
const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
console.log('login', login.status, cookie ? 'cookie-ok' : 'NO-COOKIE');

for (const view of ['marketing', 'sales']) {
  const res = await fetch(`${BASE}/workbench/today?view=${view}`, { headers: { cookie } });
  console.log(`--- view=${view} status=${res.status}`);
  if (!res.ok) {
    console.log('响应：', (await res.text()).slice(0, 400));
    continue;
  }
  const body = await res.json();
  const zones = body?.zones ?? {};
  const pools = ['alerts', 'pendingQueue', 'escalations'];
  let stageItems = 0;
  for (const key of pools) {
    const arr = Array.isArray(zones[key]) ? zones[key] : [];
    for (const it of arr) {
      if (typeof it?.kind === 'string' && it.kind.startsWith('stage_')) {
        stageItems++;
        console.log(' ', it.kind, '|', it.title, '|', it.timeoutText ?? '');
      }
    }
  }
  console.log(`  stage 超时事项 ${stageItems} 条`);
}

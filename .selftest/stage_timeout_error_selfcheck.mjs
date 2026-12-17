// M6 超时规则写接口错误码复核：非法入参须 400 且带业务错误码，且不得落库。
// 用法：node .selftest/stage_timeout_error_selfcheck.mjs
const base = 'http://127.0.0.1:3001/api';
const login = await fetch(`${base}/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'zhangsan', password: 'Demo@2026' }),
});
const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

const cases = [
  ['预警不短于完成', '/rules/stage-timeout/S1', { completeValue: 4, completeUnit: 'work_hours', warnValue: 6, warnUnit: 'work_hours' }],
  ['阶段不存在', '/rules/stage-timeout/S9', { completeValue: 4, completeUnit: 'work_hours', warnValue: 1, warnUnit: 'work_hours' }],
  ['未设完成却设预警', '/rules/stage-timeout/S1', { warnValue: 1, warnUnit: 'work_hours' }],
  ['单位非法', '/rules/stage-timeout/S2', { completeValue: 2, completeUnit: 'hours', warnValue: 1, warnUnit: 'work_hours' }],
  ['数值越界', '/rules/stage-timeout/S2', { completeValue: 9999, completeUnit: 'work_days', warnValue: 1, warnUnit: 'work_hours' }],
];
for (const [name, path, body] of cases) {
  const r = await fetch(`${base}${path}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie, connection: 'close' },
    body: JSON.stringify(body),
  });
  console.log(`${name} => ${r.status} ${await r.text()}`);
}

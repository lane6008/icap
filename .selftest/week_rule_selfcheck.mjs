// 工作日历「每周工作日 / 休息日」规则端到端自检：
// 读回显 → 非法入参 400（WEEK_RULE_INVALID，不落库）→ 保存生效 → SLA 截止试算随规则变化 → 恢复默认。
// 用法：node .selftest/week_rule_selfcheck.mjs
const base = 'http://127.0.0.1:3001/api';

async function login(username, password) {
  const r = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!r.ok) return null;
  return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}

const cookie = await login('zhangsan', 'Demo@2026'); // 销售部经理：持 calendar:view + calendar:edit
if (!cookie) throw new Error('登录失败');
const headers = { 'content-type': 'application/json', cookie, connection: 'close' };

const getRule = async () => {
  const r = await fetch(`${base}/calendar/week-rule`, { headers: { cookie } });
  return `${r.status} ${await r.text()}`;
};
const saveRule = async (body) => {
  const r = await fetch(`${base}/calendar/week-rule`, { method: 'PATCH', headers, body: JSON.stringify(body) });
  return `${r.status} ${await r.text()}`;
};
const deadline = async (anchor, workHours) => {
  const r = await fetch(`${base}/calendar/deadline`, { method: 'POST', headers, body: JSON.stringify({ anchor, workHours }) });
  return `${r.status} ${await r.text()}`;
};

console.log('--- 1) 读当前规则 ---');
console.log(await getRule());

console.log('--- 2) 非法入参（须 400 + WEEK_RULE_INVALID，且不落库）---');
const bad = [
  ['工作日为空', { workdays: [], workStart: '09:00', workEnd: '18:00' }],
  ['工作日非数组', { workdays: '1,2', workStart: '09:00', workEnd: '18:00' }],
  ['星期序号越界', { workdays: [7], workStart: '09:00', workEnd: '18:00' }],
  ['时间格式非法', { workdays: [1], workStart: '9点', workEnd: '18:00' }],
  ['结束不晚于开始', { workdays: [1], workStart: '18:00', workEnd: '09:00' }],
  ['时区非法', { workdays: [1], workStart: '09:00', workEnd: '18:00', tz: 'Mars/Olympus' }],
];
for (const [name, body] of bad) console.log(`${name} => ${await saveRule(body)}`);
console.log('非法入参后回显（应仍为原值） =>', await getRule());

// 2027-01 未逐日维护 → 走每周规则。2027-01-08 为周五。
const ANCHOR = '2027-01-08T17:00:00+08:00';
console.log('--- 3) 默认规则（周一至周五 09:00–18:00）试算：周五 17:00 +4 工作小时 ---');
console.log(await deadline(ANCHOR, 4)); // 期望 2027-01-11T04:00:00Z（周一 12:00）

console.log('--- 4) 保存：周六也上班（周一至周六）---');
console.log(await saveRule({ workdays: ['1', '2', '3', '4', '5', '6'], workStart: '09:00', workEnd: '18:00', tz: 'Asia/Shanghai' }));
console.log('试算 =>', await deadline(ANCHOR, 4)); // 期望 2027-01-09T04:00:00Z（周六 12:00）

console.log('--- 5) 保存：改工作时段 08:30–17:30（周一至周五）---');
console.log(await saveRule({ workdays: [1, 2, 3, 4, 5], workStart: '08:30', workEnd: '17:30', tz: 'Asia/Shanghai' }));
console.log('试算 =>', await deadline(ANCHOR, 4)); // 周五 17:00→17:30 0.5h + 周一 08:30 起 3.5h = 12:00 → 2027-01-11T04:00:00Z

console.log('--- 6) 恢复默认（周一至周五 09:00–18:00）---');
console.log(await saveRule({ workdays: [1, 2, 3, 4, 5], workStart: '09:00', workEnd: '18:00', tz: 'Asia/Shanghai' }));
console.log('试算 =>', await deadline(ANCHOR, 4));

console.log('--- 7) 无 calendar:edit 的角色（销售业务）保存须 403 ---');
const repCookie = await login('zhengshiyi', 'Demo@2026');
if (!repCookie) console.log('销售业务账号登录失败，跳过');
else {
  const r = await fetch(`${base}/calendar/week-rule`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie: repCookie, connection: 'close' },
    body: JSON.stringify({ workdays: [1, 2, 3, 4, 5], workStart: '09:00', workEnd: '18:00', tz: 'Asia/Shanghai' }),
  });
  console.log(`销售业务 PATCH => ${r.status} ${await r.text()}`);
  const v = await fetch(`${base}/calendar/week-rule`, { headers: { cookie: repCookie } });
  console.log(`销售业务 GET => ${v.status} ${await v.text()}`);
}

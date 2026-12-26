// M6-06 超时规则页「节假日标定 + 工作日历行内修改 / 删除」自检（migration 0087 配套）
// 静态段：ops 框架 date/readOnly 支持、规格挂接、menu.ts 页面与功能点编号
// 运行段：POST /calendar 标定 → 试算随标定顺延 → 行内修改全字段 → 非法入参 400 → 删除回落 → 无权限 403
// 前置：icap-api 已启动（:3001）、已灌演示数据；脚本自带清理，恢复测试前基线
// 用法：node .selftest/calendar_inline_selfcheck.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const base = 'http://127.0.0.1:3001/api';
let pass = 0;
let fail = 0;
const ok = (cond, msg, extra) => {
  if (cond) {
    pass++;
    console.log(`PASS ${msg}`);
  } else {
    fail++;
    console.log(`FAIL ${msg}${extra ? ` -> ${extra}` : ''}`);
  }
};

// ── 静态：ops 框架与规格挂接 ──────────────────────────────────────────────
const types = read('apps/web/src/pages/ops/types.ts');
ok(/FieldType = [^\n]*'date'/.test(types), "ops 框架 FieldType 含 'date'", types.match(/export type FieldType = .*/)?.[0]);
ok(/readOnly\?: boolean/.test(types), 'FieldDef 支持 readOnly（只读但仍提交）');

const modal = read('apps/web/src/pages/ops/ActionModal.tsx');
// 注释里会提到 DatePicker 说明理由，故只断言「未 import、未渲染」
const antdImport = modal.match(/^import \{[^}]*\} from 'antd';$/m)?.[0] ?? '';
ok(!/\bDatePicker\b/.test(antdImport) && !/<DatePicker/.test(modal), 'date 字段不引入 antd DatePicker（5.29 无 valueFormat，值须转 Dayjs）', antdImport);
ok(/<Input type="date"/.test(modal), 'date 字段用原生 <Input type="date"/>（值即 YYYY-MM-DD 字符串）');
ok(/f\.readOnly[\s\S]{0,80}cloneElement\(control, \{ disabled: true \}\)/.test(modal), 'readOnly 字段禁用控件但仍随表单提交');

const shared = read('apps/web/src/nav/specs/shared.ts');
const up = shared.slice(shared.indexOf('export const ACT_CALENDAR_UPSERT'), shared.indexOf('export const LIST_CALENDAR'));
const ed = shared.slice(shared.indexOf('export const ACT_CALENDAR_EDIT'), shared.indexOf('export const ACT_CALENDAR_UPSERT'));
const lst = shared.slice(shared.indexOf('export const LIST_CALENDAR'));
ok(/name: 'day', label: '日期', type: 'date', required: true, placeholder/.test(up), 'M6-06-01 节假日标定：日期为可选日期控件');
ok(up.split("{ name: '").length - 1 === 7, 'M6-06-01 表单含 7 字段（日期/日类型/时区/团队范围/起/止/备注）', String(up.split("{ name: '").length - 1));
ok(!/readOnly/.test(up), 'M6-06-01 新建标定不锁日期（可选任意日）');
ok(/name: 'day'[\s\S]{0,80}readOnly: true/.test(ed), 'M6-06-05 行内修改：日期只读（主键）', ed.match(/name: 'day'.*/)?.[0]);
ok(ed.split("{ name: '").length - 1 === 7, 'M6-06-05 行内修改：其余全字段可改（共 7 字段）', String(ed.split("{ name: '").length - 1));
ok(/rowActions: \[ACT_CALENDAR_EDIT, ACT_CALENDAR_REMOVE\]/.test(lst), '工作日历列表行内挂「修改 / 删除」');
ok(/label: '备注'/.test(lst), '工作日历列表含「备注」列');

const rules = read('apps/web/src/nav/specs/rules.ts');
ok(!/'M6\/calendar'/.test(rules), "规格表已无 'M6/calendar' 独立页");
const sla = rules.slice(rules.indexOf("'M6/sla-rule'"), rules.indexOf("'M6/risk'"));
ok(/actions: \[ACT_CALENDAR_UPSERT, ACT_WEEK_RULE, ACT_SLA_DEADLINE\]/.test(sla), 'M6-06 动作区顺序 = 标定节假日 / 每周工作日 / SLA 截止试算');
ok(/lists: \[LIST_STAGE_TIMEOUT, LIST_CALENDAR\]/.test(sla), 'M6-06 列表区顺序 = 超时阈值 / 工作日历');

const calSvc = read('apps/icap-api/src/sla/calendar.service.ts');
ok(/SELECT day::text AS date, day_type, tz, team_scope, work_start, work_end, note/.test(calSvc), 'load() 查询列含 note（行内修改可回显备注）');
ok(/note: \(r\.note as string \| null\) \?\? undefined/.test(calSvc), 'load() 映射回带 note（无备注时不输字段）');
ok(/CALENDAR_DAY_INVALID|CALENDAR_DAY_TYPE_INVALID/.test(calSvc), 'upsert 非法入参 400 不直达 DB CHECK');

const menu = read('apps/web/src/nav/menu.ts');
ok(!/title: '工作日历'/.test(menu), 'menu.ts 已无「工作日历」二级页面');
const m6 = menu.slice(menu.indexOf("key: 'M6',"), menu.indexOf("key: 'M7',"));
const pageCodes = [...m6.matchAll(/code: '(M6-\d\d)'/g)].map((x) => x[1]);
ok(pageCodes.join(',') === 'M6-01,M6-02,M6-03,M6-04,M6-05,M6-06,M6-07,M6-08,M6-09', 'M6 页面号连续 01..09（共 9 页）', pageCodes.join(','));
ok(/code: 'M6-07',\s*\n\s*title: '风控设置'/.test(m6) && /code: 'M6-08',\s*\n\s*title: '境外审核规则'/.test(m6) && /code: 'M6-09',\s*\n\s*title: '审批会签规则'/.test(m6), '下游顺位前移：M6-07 风控 / M6-08 境外审核 / M6-09 审批会签');
const f06 = [...m6.slice(m6.indexOf("code: 'M6-06'"), m6.indexOf("code: 'M6-07'")).matchAll(/\{ code: '(M6-06-\d\d)', title: '([^']*)'/g)].map((x) => `${x[1]} ${x[2]}`);
ok(
  f06.join(' | ') ===
    'M6-06-01 节假日标定（选日期标定日类型 / 单日时段） | M6-06-02 每周工作日与上下班时间设置 | M6-06-03 SLA 截止试算（按工作日历口径） | M6-06-04 漏斗阶段与跟进环节超时阈值（行内修改） | M6-06-05 工作日历列表（具体日期优先于每周规则 · 行内修改 / 删除）',
  'M6-06 五功能点编号与标题按页面区块顺序',
  f06.join(' | '),
);

// ── 运行段：需要 :3001 ────────────────────────────────────────────────────
async function login(username, password) {
  const r = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!r.ok) return null;
  return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}
const cookie = await login('zhangsan', 'Demo@2026'); // 销售部经理：calendar:view + calendar:edit
if (!cookie) {
  console.log('FAIL 登录（zhangsan）失败：icap-api 未启动或演示数据未灌');
  console.log(`合计 PASS=${pass} FAIL=${fail + 1}`);
  process.exit(1);
}
const H = { 'content-type': 'application/json', cookie, connection: 'close' };
const list = async () => {
  const r = await fetch(`${base}/calendar`, { headers: { cookie } });
  return { status: r.status, rows: r.ok ? await r.json() : null };
};
const post = async (body) => {
  const r = await fetch(`${base}/calendar`, { method: 'POST', headers: H, body: JSON.stringify(body) });
  return { status: r.status, text: await r.text() };
};
const dl = async (anchor, workHours) => {
  const r = await fetch(`${base}/calendar/deadline`, { method: 'POST', headers: H, body: JSON.stringify({ anchor, workHours }) });
  return r.ok ? (await r.json()).deadline : `HTTP ${r.status}`;
};
const weekRule = async () => {
  const r = await fetch(`${base}/calendar/week-rule`, { headers: { cookie } });
  return r.ok ? await r.json() : null;
};

const DAY = '2028-03-15'; // 周三：未逐日维护的年份，便于造「标定前后」对照
const ANCHOR = '2028-03-14T17:00:00+08:00'; // 周二下班前 1 小时
const rowOf = (rows) => rows.find((x) => x.date === DAY) ?? null;

const l0 = await list();
ok(l0.status === 200 && Array.isArray(l0.rows), `GET /calendar => ${l0.status}`);
const orig = rowOf(l0.rows ?? []);
if (orig) {
  console.log(`NOTE 测试日 ${DAY} 基线已存在（${orig.dayType}），自检结束将还原`);
  const del = await fetch(`${base}/calendar/${DAY}`, { method: 'DELETE', headers: H });
  ok(del.status < 300, '清理既有测试日以便对照', String(del.status));
}

const wr = await weekRule();
console.log(`NOTE 每周工作日规则 => ${wr?.rule_text ?? '?'}（source=${wr?.source_text ?? '?'}）`);

console.log('--- 1) 标定前试算（该日按每周规则计时）---');
const before = await dl(ANCHOR, 4);
console.log(`NOTE deadline(before) => ${before}`);

console.log('--- 2) M6-06-01 节假日标定：POST 该日为 holiday 并带备注 ---');
const p1 = await post({ day: DAY, dayType: 'holiday', tz: 'Asia/Shanghai', teamScope: 'all', note: 'selfcheck-标定' });
ok(p1.status < 300, `POST 标定 => ${p1.status}`, p1.text);
const l1 = await list();
const r1 = rowOf(l1.rows ?? []);
ok(r1?.dayType === 'holiday', '列表回显该日为 holiday', JSON.stringify(r1));
ok(r1?.note === 'selfcheck-标定', '备注落库并回带（load 含 note）', String(r1?.note));

console.log('--- 3) 标定后试算：SLA 截止须跳过该日 ---');
const after = await dl(ANCHOR, 4);
console.log(`NOTE deadline(after) => ${after}`);
ok(after !== before && Date.parse(after) > Date.parse(before), '标定节假日后截止时间顺延', `${before} => ${after}`);
if ((wr?.workdays ?? []).map(String).includes('3')) {
  ok(Date.parse(after) - Date.parse(before) === 24 * 3600 * 1000, '周三原为工作日 → 顺延整一日', `${before} => ${after}`);
}

console.log('--- 4) M6-06-05 行内修改：日期只读、其余全字段可改（同键 upsert 覆盖）---');
const p2 = await post({
  day: DAY,
  dayType: 'makeup',
  tz: 'Asia/Shanghai',
  teamScope: 'all',
  workStart: '08:00',
  workEnd: '17:00',
  note: 'selfcheck-行内修改',
});
ok(p2.status < 300, `POST 修改 => ${p2.status}`, p2.text);
const r2 = rowOf((await list()).rows ?? []);
ok(
  r2?.dayType === 'makeup' && r2?.workStart === '08:00' && r2?.workEnd === '17:00' && r2?.note === 'selfcheck-行内修改' && r2?.tz === 'Asia/Shanghai',
  '修改后 日类型/时段/时区/备注 全部生效',
  JSON.stringify(r2),
);
ok(r2?.date === DAY, '提交的只读日期字段仍随表单带上并命中同一行（未新增错日）', String(r2?.date));

console.log('--- 5) 非法入参须 400 且不落库 ---');
const bad = [
  ['缺日期', { dayType: 'holiday' }, 'CALENDAR_DAY_INVALID'],
  ['日期格式非法', { day: '15/03/2028', dayType: 'holiday' }, 'CALENDAR_DAY_INVALID'],
  ['日期不存在', { day: '2028-13-99', dayType: 'holiday' }, 'CALENDAR_DAY_INVALID'],
  ['日类型越界', { day: '2028-03-16', dayType: 'festival' }, 'CALENDAR_DAY_TYPE_INVALID'],
  ['时段格式非法', { day: DAY, dayType: 'holiday', workStart: '9点' }, 'CALENDAR_TIME_INVALID'],
  ['时区非法', { day: DAY, dayType: 'holiday', tz: 'Mars/Olympus' }, 'CALENDAR_TZ_INVALID'],
];
for (const [name, body, code] of bad) {
  const r = await post(body);
  ok(r.status === 400 && r.text.includes(code), `${name} => ${r.status} 含 ${code}`, r.text.slice(0, 120));
}
const r3 = rowOf((await list()).rows ?? []);
ok(r3?.dayType === 'makeup' && r3?.note === 'selfcheck-行内修改', '非法入参后该行未被改写', JSON.stringify(r3));
ok(!(await list()).rows.some((x) => x.date === '2028-03-16'), '日类型越界的日期未落库');

console.log('--- 6) 行内删除：回落每周工作日规则 ---');
const del = await fetch(`${base}/calendar/${DAY}`, { method: 'DELETE', headers: H });
ok(del.status === 200, `DELETE => ${del.status}`);
ok(!rowOf((await list()).rows ?? []), '删除后该日不再单独维护（按每周规则计时）');
ok((await dl(ANCHOR, 4)) === before, '删除后试算回到标定前结果（回落生效）', String(await dl(ANCHOR, 4)));

console.log('--- 7) 权限：无 calendar:edit 的岗位不得标定 ---');
const rep = await login('zhengshiyi', 'Demo@2026'); // 销售专员
if (!rep) console.log('NOTE 销售专员账号不可用，跳过权限段');
else {
  const r = await fetch(`${base}/calendar`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: rep, connection: 'close' },
    body: JSON.stringify({ day: DAY, dayType: 'holiday' }),
  });
  ok(r.status === 403, `销售专员 POST /calendar => ${r.status}（应 403）`, (await r.text()).slice(0, 120));
}

console.log('--- 8) 收尾：基线还原 ---');
if (orig) {
  await post({ day: DAY, dayType: orig.dayType, tz: orig.tz, teamScope: orig.teamScope, workStart: orig.workStart, workEnd: orig.workEnd, note: orig.note });
  console.log(`NOTE 已还原 ${DAY} 为 ${orig.dayType}`);
}
const lEnd = await list();
ok(lEnd.rows.length === (l0.rows ?? []).length, `日历行数回到基线（${(l0.rows ?? []).length} → ${lEnd.rows.length}）`);

console.log(`合计 PASS=${pass} FAIL=${fail}`);
if (fail) process.exit(1);

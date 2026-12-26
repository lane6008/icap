// 漏斗「阶段名 / 结果值」双口径实测：列表「当前状态」列（结果值）与「超时预警」列（阶段名）。
// 只读探测，不写库。
const BASE = 'http://localhost:3001/api';
const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
console.log('login', login.status, cookie ? 'cookie-ok' : 'NO-COOKIE');

const ALLOWED = new Set([
  'S1已采集',
  'S2已入库', 'S2待审核', 'S2审核未通过',
  'S3已分派', 'S3待分派',
  'S4已背调', 'S4待背调', 'S4背调未通过',
  'S5已首响', 'S5已二次跟进', 'S5已三次跟进', 'S5已输单',
  'S6已报价', 'S7已寄样',
  'S8已成交', 'S8已输单',
  '已输单', '—',
]);
const STAGE_NAMES = ['询盘采集', '询盘审核', '线索分派', '背调', '商机跟进', '报价', '寄样', '赢单'];

const res = await fetch(`${BASE}/triplegate/inquiries?limit=50&includeReview=1`, { headers: { cookie } });
console.log('list', res.status);
const rows = await res.json();
const list = Array.isArray(rows) ? rows : (rows.items ?? rows.data ?? []);
console.log('rows', list.length);
if (list.length === 0) {
  console.log('空列表，无法核对；原始响应：', JSON.stringify(rows).slice(0, 400));
  process.exit(0);
}
console.log('字段：', Object.keys(list[0]).join(', '));

const seen = new Map();
let bad = 0;
let emptyTimeout = 0;
let badTimeout = 0;
for (const r of list) {
  const cs = r.current_status;
  seen.set(cs, (seen.get(cs) ?? 0) + 1);
  if (!ALLOWED.has(cs)) {
    bad++;
    console.log('BAD current_status →', r.id, r.funnel_stage, r.funnel_sub_stage ?? '-', '=>', cs);
  }
  const t = r.stage_timeout;
  if (t == null || String(t).trim() === '') {
    emptyTimeout++;
    continue;
  }
  if (!STAGE_NAMES.some((n) => String(t).includes(n))) {
    badTimeout++;
    console.log('BAD stage_timeout →', r.id, t);
  }
}
console.log('=== current_status（结果值）取值分布 ===');
for (const [k, v] of [...seen].sort()) console.log(String(v).padStart(3), k);
console.log('=== 样例（id | 阶段码 | 环节 | 当前状态 | 超时预警） ===');
for (const r of list.slice(0, 12)) {
  console.log(r.id, '|', r.funnel_stage, '|', r.funnel_sub_stage ?? '-', '|', r.current_status, '|', r.stage_timeout ?? '');
}
console.log(`rows=${list.length} bad_status=${bad} empty_timeout=${emptyTimeout} bad_timeout=${badTimeout}`);

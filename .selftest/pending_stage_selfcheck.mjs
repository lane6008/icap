// 超时预警口径实测：预警对象必须是「还没执行的下一步环节」，不是当前已完成的那个环节。
// 例：当前状态 S5已二次跟进 → 超时预警只能写「三次跟进」，不得出现「二次跟进」。
// 只读探测，不写库。
const BASE = 'http://localhost:3001/api';
const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
console.log('login', login.status, cookie ? 'cookie-ok' : 'NO-COOKIE');

/** 与 packages/domain/src/funnel/status.ts 的 resolvePendingStageKey 同口径的期望值（展示名）。 */
function expectedPending(r) {
  const stage = String(r.funnel_stage ?? '');
  const sub = r.funnel_sub_stage == null ? null : String(r.funnel_sub_stage);
  const status = String(r.status ?? '');
  const assigned = r.owner_person_id != null;
  const review = r.diligence_review_status == null ? null : String(r.diligence_review_status);
  const redline = r.diligence_redline === true;
  switch (stage) {
    case 'S1':
      return 'S2 询盘审核';
    case 'S2':
      if (status === 'review') return 'S2 询盘审核';
      if (status === 'rejected') return null;
      return 'S3 线索分派';
    case 'S3':
      return assigned ? 'S4 背调' : 'S3 线索分派';
    case 'S4':
      if (review === null) return 'S4 背调';
      if (redline && review !== 'overridden') return null;
      if (review === 'approved' || review === 'overridden') return 'S5 商机跟进·首响';
      return 'S4 背调';
    case 'S5':
      if (sub === 'S5-2') return 'S5 商机跟进·三次跟进';
      if (sub === 'S5-3') return 'S6 报价';
      return 'S5 商机跟进·二次跟进';
    case 'S6':
      return 'S7 寄样';
    case 'S7':
      return 'S8 赢单';
    default:
      return null;
  }
}

const res = await fetch(`${BASE}/triplegate/inquiries?limit=50&includeReview=1`, { headers: { cookie } });
console.log('list', res.status);
const rows = await res.json();
const list = Array.isArray(rows) ? rows : (rows.items ?? rows.data ?? []);
console.log('rows', list.length);
if (list.length === 0) {
  console.log('空列表，无法核对；原始响应：', JSON.stringify(rows).slice(0, 400));
  process.exit(0);
}

let bad = 0;
let alerted = 0;
for (const r of list) {
  const want = expectedPending(r);
  const text = r.stage_timeout == null || String(r.stage_timeout).trim() === '' ? null : String(r.stage_timeout);
  if (want === null) {
    if (text !== null) {
      bad++;
      console.log('BAD 不该预警却有文案 →', r.id, r.funnel_stage, r.funnel_sub_stage ?? '-', r.current_status, '=>', text);
    }
    continue;
  }
  if (text === null) continue; // 正常态（未进预警窗口）本就无文案
  alerted++;
  if (!text.includes(want)) {
    bad++;
    console.log('BAD 预警环节不是下一步 →', r.id, r.funnel_stage, r.funnel_sub_stage ?? '-', r.current_status, '| 期望含', want, '| 实际', text);
  }
}

console.log('=== 样例（id | 阶段码 | 环节 | 当前状态 | 超时预警 | 期望下一步） ===');
for (const r of list.slice(0, 18)) {
  console.log(
    r.id, '|', r.funnel_stage, '|', r.funnel_sub_stage ?? '-', '|', r.current_status, '|',
    r.stage_timeout ?? '', '|', expectedPending(r) ?? '（不预警）',
  );
}
console.log(`rows=${list.length} alerted=${alerted} bad=${bad}`);

// 背调统一「改判」四结论自测（API 层）：
//   列表中文状态标签 / 证据链数组契约回显 / 改判校验（无因、非法结论、同态、红线不得判通过）
//   / 不通过拦触达不冻结 / 提交上级落 escalate_leader 待办 / 改判留痕 / 还原基线。
// 输出请落盘：node diligence_review_selfcheck.mjs > diligence_review_selfcheck.out.txt 2>&1
import { readFileSync } from 'node:fs';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}

const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

const BASE = 'http://127.0.0.1:3001/api';
async function signIn(username) {
  const r = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  if (!r.ok) throw new Error(`login ${username} failed: ${r.status}`);
  const body = await r.json();
  return { cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), user: body.user ?? body };
}
// admin（system_admin）只读回显；改判动作用 liushi（sales_supervisor，持 diligence:review 且 upperRole→sales_manager）
const admin = await signIn('admin');
const reviewer = await signIn('liushi');

const calls = [];
async function api(method, path, body, sess = admin) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: sess.cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* 非 JSON 原样返回 */
  }
  calls.push(`${method} ${path} -> ${r.status}`);
  return { status: r.status, json, text };
}
const msg = (j) => (typeof j?.message === 'string' ? j.message : JSON.stringify(j?.message ?? j));

// ---------- 0) 库里基线：四结论演示行 + evidence 契约 ----------
console.log('== 0) 库内基线（demo_seed §11） ==');
const dist = await ownerPool.query(
  `SELECT review_status, count(*)::int AS n,
          count(*) FILTER (WHERE jsonb_typeof(evidence)='array')::int AS arr,
          count(*) FILTER (WHERE jsonb_typeof(evidence)='object')::int AS obj
     FROM background_report WHERE org_id=1 GROUP BY review_status ORDER BY review_status`,
);
console.table(dist.rows);
const badObs = await ownerPool.query(
  `SELECT count(*)::int AS n FROM background_report WHERE org_id=1 AND evidence::text LIKE '%@T%'`,
);
console.log('   observedAt 占位符残留行数 =', badObs.rows[0].n, '（应为 0）');

// ---------- 1) 列表接口中文状态标签 ----------
console.log('\n== 1) GET /diligence/reports 状态中文标签 ==');
const list = await api('GET', '/diligence/reports');
if (list.status !== 200) throw new Error(`reviews list failed: ${list.status} ${list.text}`);
const rows = Array.isArray(list.json) ? list.json : (list.json?.items ?? list.json?.rows ?? []);
const labels = new Map();
for (const r of rows) labels.set(r.diligence_status ?? r.review_status, (labels.get(r.diligence_status ?? r.review_status) ?? 0) + 1);
console.log('   行 =', rows.length, ' 状态标签分布 =', JSON.stringify([...labels.entries()]));
for (const need of ['背调不通过', '上级审核中', '已背调', '待确认', '已改判']) {
  console.log(`   ${need}：${[...labels.keys()].some((k) => String(k).includes(need)) ? '出现' : '未出现'}`);
}
const enLeak = rows.filter((r) => /^(pending|approved|rejected|escalated|overridden)$/.test(String(r.diligence_status ?? '')));
console.log('   直出英文枚举的行 =', enLeak.length, '（应为 0）');

// ---------- 2) 详情接口证据链数组契约 ----------
console.log('\n== 2) GET /diligence/by-inquiry/:id 证据链回显 ==');
const refFor = async (ext) =>
  (
    await ownerPool.query(
      `SELECT i.id AS inquiry_id, b.id AS report_id, b.review_status, b.redline, b.light
         FROM inquiry i JOIN background_report b ON b.inquiry_id = i.id AND b.org_id = 1
        WHERE i.external_ref = $1 AND i.deleted_at IS NULL ORDER BY b.created_at DESC LIMIT 1`,
      [ext],
    )
  ).rows[0];
for (const ext of ['DEMO-4002', 'DEMO-4010']) {
  const rec = await refFor(ext);
  const d = await api('GET', `/diligence/by-inquiry/${rec.inquiry_id}`);
  const rep = d.json?.report;
  const ev = Array.isArray(rep?.evidence) ? rep.evidence : [];
  const shape = ev.every((e) => e.layer && e.conclusion && e.source && e.observedAt && typeof e.verified === 'boolean');
  console.log(`   ${ext} report=${rep?.id} status=${rep?.diligence_status ?? rep?.review_status} 证据条数=${ev.length} 数组=${Array.isArray(rep?.evidence)} 字段齐备=${shape}`);
  console.log('      首条 =', JSON.stringify(ev[0]));
}

// ---------- 3) 改判校验 ----------
console.log('\n== 3) POST /diligence/:id/review 校验 ==');
const redRec = (
  await ownerPool.query(
    `SELECT id FROM background_report WHERE org_id=1 AND redline=true AND review_status IN ('pending','overridden','rejected') ORDER BY id LIMIT 1`,
  )
).rows[0];
if (!redRec) console.log('   ！库内无红线报告，跳过红线用例');
if (redRec) {
  const v = await api('POST', `/diligence/${redRec.id}/review`, { to: 'approved', reason: '红线直接批准' }, reviewer);
  console.log(`   红线判「通过」-> ${v.status} ${msg(v.json)}（应 409）`);
}
const pickPending = async (exclude) =>
  (
    await ownerPool.query(
      `SELECT b.id, b.inquiry_id, b.customer_id, b.light, b.redline
         FROM background_report b JOIN inquiry i ON i.id = b.inquiry_id AND i.org_id = 1 AND i.deleted_at IS NULL
        WHERE b.org_id=1 AND b.review_status='pending' AND b.redline=false AND b.light='yellow'
          AND b.inquiry_id IS NOT NULL AND b.id <> $1
        ORDER BY b.id LIMIT 1`,
      [exclude ?? 0],
    )
  ).rows[0];
const p1 = await pickPending(redRec?.id);
if (!p1) {
  // 前置数据不足而非代码回归：本脚本 3–6 会把黄灯 pending 报告改判为终态（不自动回滚），
  //   演示基线需重跑 demo_seed.sql 恢复（种子只给少量挂询盘的黄灯 pending 行）。
  console.log('   ！SKIP 3–6：库内无「黄灯 + pending + 非红线 + 挂询盘」的背调报告（本脚本会消耗种子行，需重跑 demo_seed.sql 恢复基线）');
  console.log('\n接口调用序列：\n   ' + calls.join('\n   '));
  await ownerPool.end();
  process.exit(0);
}
console.log('   用例报告 =', p1.id, '灯色 =', p1.light, '红线 =', p1.redline);
const noReason = await api('POST', `/diligence/${p1.id}/review`, { to: 'rejected', reason: '  ' }, reviewer);
console.log('   无理由 ->', noReason.status, msg(noReason.json), '（应 400）');
const badTo = await api('POST', `/diligence/${p1.id}/review`, { to: 'pending', reason: '回到待确认' }, reviewer);
console.log('   结论=待确认 ->', badTo.status, msg(badTo.json), '（应 400，pending 不是人工结论）');

// ---------- 4) 不通过 ----------
console.log('\n== 4) 改判「不通过」：拦触达、不动阶段、不冻结 ==');
const rej = await api('POST', `/diligence/${p1.id}/review`, { to: 'rejected', reason: '同名涉诉未排除，暂不可开发' }, reviewer);
console.log('   ->', rej.status, JSON.stringify(rej.json));
const stageAfter = await ownerPool.query(`SELECT funnel_stage, funnel_sub_stage, status FROM inquiry WHERE id=$1`, [p1.inquiry_id]);
console.log('   询盘阶段不变 =', JSON.stringify(stageAfter.rows[0]));
const gate = await api('POST', '/diligence/gate', { inquiryId: Number(p1.inquiry_id) });
console.log('   触达门 =', JSON.stringify(gate.json), '（应 canOutreach=false freeze=false）');
const dup = await api('POST', `/diligence/${p1.id}/review`, { to: 'rejected', reason: '再提交一次' }, reviewer);
console.log('   同态重复提交 ->', dup.status, msg(dup.json), '（应 409）');
const audit = await ownerPool.query(
  `SELECT authz, payload FROM agent_audit_event WHERE org_id=1 AND tool_id='diligence.review' AND output_ref=$1 ORDER BY id DESC LIMIT 1`,
  [String(p1.id)],
);
console.log('   审计 =', JSON.stringify(audit.rows[0]));

// ---------- 5) 提交上级审核 ----------
console.log('\n== 5) 改判「提交上级审核」：落 escalate_leader 待办 ==');
console.log('   改判人 =', JSON.stringify(reviewer.user?.roles ?? reviewer.user ?? null));
const p2 = await pickPending(p1.id);
if (!p2) {
  console.log('   ！SKIP 5–6：黄灯 pending 行已被本轮消耗（同上，需重跑 demo_seed.sql 恢复基线）');
} else {
  const esc = await api('POST', `/diligence/${p2.id}/review`, { to: 'escalated', reason: '同名 PEP 无法排除，请上级判定' }, reviewer);
  console.log('   ->', esc.status, JSON.stringify(esc.json));
  const q = await ownerPool.query(
    `SELECT id, queue_type, assigned_role, assigned_user_id, submitted_by_user_id, closed_at, due_at
       FROM review_queue WHERE org_id=1 AND queue_type='escalate_leader' AND ref_id=$1 ORDER BY id DESC LIMIT 2`,
    [p2.inquiry_id],
  );
  console.table(q.rows.map((r) => ({ ...r, due_at: String(r.due_at) })));
  const gate2 = await api('POST', '/diligence/gate', { inquiryId: Number(p2.inquiry_id) });
  console.log('   上级审核中触达门 =', JSON.stringify(gate2.json), '（应 canOutreach=false，不冻结不挂起）');
  const repBack = await api('GET', `/diligence/${p2.id}`);
  console.log('   报告状态回显 =', repBack.json?.review_status, repBack.json?.diligence_status ?? '');

  // ---------- 6) 还原（还原后请重跑 demo_seed 恢复基线） ----------
  console.log('\n== 6) 还原改判 ==');
  await api('POST', `/diligence/${p1.id}/review`, { to: 'approved', reason: '自测还原：确认可开发' }, reviewer);
  await api('POST', `/diligence/${p2.id}/review`, { to: 'approved', reason: '自测还原：上级判定可开发' }, reviewer);
  const restore = await ownerPool.query(
    `UPDATE review_queue SET closed_at=NULL, outcome=NULL
      WHERE org_id=1 AND queue_type='escalate_leader' AND ref_id IN ($1,$2) AND created_at >= now() - interval '30 minutes'`,
    [p1.inquiry_id, p2.inquiry_id],
  );
  console.log('   自测新落上级待办清理', restore.rowCount, '条（种子 DEMO-4010 待办不受影响）');
}
const dist2 = await ownerPool.query(`SELECT review_status, count(*)::int AS n FROM background_report WHERE org_id=1 GROUP BY review_status ORDER BY review_status`);
console.table(dist2.rows);
console.log('\n接口调用序列：\n   ' + calls.join('\n   '));
await ownerPool.end();

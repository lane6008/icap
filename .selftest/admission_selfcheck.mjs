// 客户入册闸门端到端自检（M5-03 / 迁移 0068，API 层 + 真实库）：
//   1) M5-03 列表默认只列已入册（admitted_at 非空），待背调确认的线索需 admitted=pending 才可见；
//   2) admitted=all 给全量，且 = 已入册 + 未入册（闸门不漏行、不重复）；
//   3) 三道关锚点行（admitted_at IS NULL）在背调改判「通过」后自动入册：
//      review 返回 admittedCustomerId，列表口径同步变化，detail 显示 入册方式=diligence / 入册人=改判人；
//   4) 人工新增（POST /customer/create）落库即入册（admitted_source=manual），无需背调；
//   5) 结论未定的报告（pending / rejected / escalated）不得入册。
// 输出请落盘：node admission_selfcheck.mjs > admission_selfcheck.out.txt 2>&1
// 结束会重跑 demo_seed.sql 恢复演示基线（本脚本会真实改判一份报告并新增一行客户）。
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}

const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

const BASE = 'http://127.0.0.1:3001/api';
const out = [];
let pass = 0;
let fail = 0;
function chk(name, ok, detail) {
  if (ok) pass += 1;
  else fail += 1;
  out.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  —— ${detail}` : ''}`);
}

async function signIn(username) {
  const r = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  if (!r.ok) throw new Error(`login ${username} failed: ${r.status}`);
  const body = await r.json();
  return { cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), user: body.user ?? body };
}

async function api(method, path, body, sess) {
  for (let i = 0; i < 3; i += 1) {
    try {
      const r = await fetch(`${BASE}${path}`, {
        method,
        headers: { 'content-type': 'application/json', connection: 'close', ...(sess ? { cookie: sess.cookie } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await r.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = { raw: text };
      }
      return { status: r.status, json };
    } catch (e) {
      if (i === 2) throw e;
      await new Promise((res) => setTimeout(res, 300));
    }
  }
  return { status: 0, json: null };
}

const admin = await signIn('admin');
const reviewer = await signIn('liushi'); // sales_supervisor：持 diligence:review
out.push(`登录 OK：admin=${admin.user?.id ?? admin.user?.userId}，改判人 liushi=${reviewer.user?.id ?? reviewer.user?.userId}`);

// ── 1) 列表默认口径 ────────────────────────────────────────────────────────
const def = await api('GET', '/customer/list?limit=200', undefined, admin);
const defRows = def.json ?? [];
chk('默认列表 HTTP 200', def.status === 200, `status=${def.status}`);
chk('默认列表全部已入册', Array.isArray(defRows) && defRows.every((r) => r.admitted_at != null), `rows=${defRows.length}`);
const defAdmitted = defRows.filter((r) => r.admitted_at != null).length;

const pend = await api('GET', '/customer/list?limit=200&admitted=pending', undefined, admin);
const pendRows = pend.json ?? [];
chk('pending 列表全部未入册', Array.isArray(pendRows) && pendRows.every((r) => r.admitted_at == null), `rows=${pendRows.length}`);

const all = await api('GET', '/customer/list?limit=200&admitted=all', undefined, admin);
const allRows = all.json ?? [];
chk('all 列表 = 已入册 + 未入册', allRows.length === defAdmitted + pendRows.length, `all=${allRows.length} admitted=${defAdmitted} pending=${pendRows.length}`);
chk('演示基线确有未入册线索可演示闸门', pendRows.length > 0, `pending=${pendRows.length}`);
// 入册方式列已随列表下发（页面中文映射由 labels.ts 的 admitted_source 完成）
chk('列表下发 admitted_source 列', allRows.every((r) => 'admitted_source' in r));

// ── 2) 背调通过 → 入册 ─────────────────────────────────────────────────────
// 取一份「报告结论未定 + 客户未入册」的演示数据（pending 最贴近真实：刚跑完背调待人工改判）
const cand = await ownerPool.query(
  `SELECT b.id AS report_id, b.inquiry_id, b.customer_id, b.review_status, c.company_name
     FROM background_report b
     JOIN customer c ON c.id = b.customer_id AND c.deleted_at IS NULL
    WHERE b.org_id=1 AND c.admitted_at IS NULL AND b.review_status='pending'
      AND COALESCE(b.redline,false)=false  -- 红线报告不得判「通过」（fail-closed），本例只取可放行的黄/绿灯
    ORDER BY b.id DESC LIMIT 1`,
);
if (cand.rows.length === 0) {
  chk('找到未入册客户的待确认背调报告', false, 'demo_seed 未产出可改判样本');
} else {
  const c0 = cand.rows[0];
  const cid = Number(c0.customer_id);
  out.push(`样本：报告 ${c0.report_id} / 询盘 ${c0.inquiry_id} / 客户 ${cid}（${c0.company_name}）状态 ${c0.review_status}`);
  const before = await api('GET', '/customer/list?limit=200&admitted=pending', undefined, admin);
  chk('改判前该客户在待背调确认队列', (before.json ?? []).some((r) => Number(r.id) === cid));
  const rv = await api('POST', `/diligence/${c0.report_id}/review`, { to: 'approved', reason: '自检：背调通过触发客户入册' }, reviewer);
  chk('改判「通过」成功', rv.status === 201 || rv.status === 200, `status=${rv.status} ${JSON.stringify(rv.json).slice(0, 120)}`);
  chk('改判响应回传 admittedCustomerId', Number(rv.json?.admittedCustomerId) === cid, `admittedCustomerId=${rv.json?.admittedCustomerId}`);
  const afterPending = await api('GET', '/customer/list?limit=200&admitted=pending', undefined, admin);
  chk('入册后不再出现在待背调确认队列', !(afterPending.json ?? []).some((r) => Number(r.id) === cid));
  const afterDef = await api('GET', '/customer/list?limit=200', undefined, admin);
  chk('入册后进入 M5-03 默认台账', (afterDef.json ?? []).some((r) => Number(r.id) === cid));
  const detail = await api('GET', `/customer/${cid}/detail`, undefined, admin);
  const cust = detail.json?.['客户主数据'] ?? {};
  chk('详情显示入册方式=背调通过（diligence）', cust.admitted_source === 'diligence', `admitted_source=${cust.admitted_source}`);
  chk('详情入册人=改判操作人', cust.admitted_by != null && String(cust.admitted_by) === String(reviewer.user?.id ?? reviewer.user?.userId), `admitted_by=${cust.admitted_by}`);
  chk('详情入册时间已写入', cust.admitted_at != null);

  // ── 3) 结论未定不入册：撤回为不通过后，新样本仍应留在待确认队列 ─────────────
  const cand2 = await ownerPool.query(
    `SELECT b.id AS report_id, b.customer_id, c.company_name
       FROM background_report b
       JOIN customer c ON c.id = b.customer_id AND c.deleted_at IS NULL
      WHERE b.org_id=1 AND c.admitted_at IS NULL AND b.review_status IN ('pending','rejected','escalated')
        AND b.id <> $1
      ORDER BY b.id DESC LIMIT 1`,
    [c0.report_id],
  );
  if (cand2.rows.length > 0) {
    const c1 = cand2.rows[0];
    const rv2 = await api('POST', `/diligence/${c1.report_id}/review`, { to: 'rejected', reason: '自检：不可开发，验证不入册' }, reviewer);
    const stillOut = (await api('GET', '/customer/list?limit=200', undefined, admin)).json ?? [];
    chk('改判「不通过」不入册（默认台账仍无该行）', Number(rv2.json?.admittedCustomerId ?? null) !== Number(c1.customer_id) && !stillOut.some((r) => Number(r.id) === Number(c1.customer_id)), `customer=${c1.customer_id} ${c1.company_name}`);
  } else {
    out.push('（无第二份未入册样本可校「不通过不入册」，跳过）');
  }
}

// ── 4) 人工新增落库即入册 ──────────────────────────────────────────────────
const NEW = `自检入册-${Date.now()}`;
const cr = await api('POST', '/customer/create', { companyName: NEW, country: 'DE' }, admin);
chk('人工新增返回 customerId', cr.status === 201 || cr.status === 200, `status=${cr.status}`);
if (cr.json?.customerId != null) {
  const listed = (await api('GET', `/customer/list?q=${encodeURIComponent(NEW)}&limit=50`, undefined, admin)).json ?? [];
  chk('人工新增即出现在默认台账（manual 入册）', listed.some((r) => Number(r.id) === Number(cr.json.customerId) && r.admitted_at != null), `rows=${listed.length}`);
  const d = await api('GET', `/customer/${cr.json.customerId}/detail`, undefined, admin);
  const cust = d.json?.['客户主数据'] ?? {};
  chk('人工新增入册方式=manual 且记操作人', cust.admitted_source === 'manual' && cust.admitted_by != null, `source=${cust.admitted_source} by=${cust.admitted_by}`);
}

// ── 5) 恢复演示基线 ───────────────────────────────────────────────────────
try {
  execFileSync('node', ['packages/db/sql/run_psql.mjs', '-v', 'ON_ERROR_STOP=1', '-f', 'packages/db/sql/demo_seed.sql'], {
    cwd: 'e:/0-Qoder/0-ICAP', encoding: 'utf8', stdio: 'pipe',
  });
  // 重跑 seed 会重建 icap_user，旧会话失效，因此恢复校验走库内而不是再打 API
  const st = await ownerPool.query(
    `SELECT count(*)::int AS total, count(admitted_at)::int AS admitted,
            count(*) FILTER (WHERE company_name LIKE '自检入册-%')::int AS leftover
       FROM customer WHERE org_id=1 AND deleted_at IS NULL`,
  );
  const r0 = st.rows[0];
  chk('重跑 demo_seed 恢复基线（入册列族与自建行已回滚）', r0.total > 0 && r0.admitted > 0 && r0.leftover === 0,
    `total=${r0.total} admitted=${r0.admitted} leftover=${r0.leftover}`);
} catch (e) {
  chk('重跑 demo_seed 恢复基线', false, String(e).slice(0, 200));
}

out.push('');
out.push(`合计：PASS ${pass} / FAIL ${fail}`);
const text = out.join('\n');
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/admission_selfcheck.result.txt', text, 'utf8');
console.log(text);
await ownerPool.end();
process.exit(fail === 0 ? 0 : 1);

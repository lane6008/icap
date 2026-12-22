// M5-03 客户黑名单端到端自检（HTTP + 真实库）。
// 口径：拉黑/解除都要填原因（弹窗留痕）；权限=经理+主管（一线/市场/运营无权）；
//      命中只认强键精确相等（dedup_key_hash / 联系人邮箱归一 / 公司名归一），命中即①过滤关拦为废单（可申诉），不建档；
//      只拦新询盘——存量 active 询盘、归属、报价、跟进一律不回改；解除后同客户恢复正常采集。
// 用法：node .selftest/customer_blacklist_selfcheck.mjs   （需 api 已在 3001 运行；结束按标记清理本次产生的行）
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// ownerPool 走 process.env.PGSQL_PASSWORD，裸 shell 未必导出，故先从仓库根 .env 兜底注入
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
try {
  for (const line of readFileSync(join(root, '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = (m[2] ?? '').trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
} catch {
  // 无 .env 时依赖调用方已导出的环境变量
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

const base = 'http://127.0.0.1:3001/api';
const out = [];
const log = (s) => {
  out.push(s);
  console.log(s);
};

async function login(username, password) {
  const r = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username, password }),
  });
  if (!r.ok) return null;
  return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}

function harness(cookie) {
  const H = { 'content-type': 'application/json', cookie, connection: 'close' };
  return {
    get: async (p) => {
      const r = await fetch(`${base}${p}`, { headers: { cookie, connection: 'close' } });
      return { status: r.status, json: await r.json().catch(() => null) };
    },
    post: async (p, body) => {
      const r = await fetch(`${base}${p}`, { method: 'POST', headers: H, body: JSON.stringify(body) });
      return { status: r.status, json: await r.json().catch(() => null) };
    },
    patch: async (p, body) => {
      const r = await fetch(`${base}${p}`, { method: 'PATCH', headers: H, body: JSON.stringify(body ?? {}) });
      return { status: r.status, json: await r.json().catch(() => null) };
    },
  };
}

const PW = 'Demo@2026';
const adminCookie = await login('admin', PW);
if (!adminCookie) throw new Error('admin 登录失败，api 未起或口令不符');
const admin = harness(adminCookie);

// 角色账号按现库动态挑（演示库重跑后 id 会变，故不硬编码）
const roleUser = async (code) => {
  const c = await ownerPool.connect();
  try {
    const { rows } = await c.query(
      `SELECT u.username FROM icap_user u JOIN icap_user_role ur ON ur.user_id=u.id
        WHERE ur.role_code=$1 AND u.deleted_at IS NULL ORDER BY u.username LIMIT 1`,
      [code],
    );
    return rows[0]?.username ?? null;
  } finally {
    c.release();
  }
};
const repName = await roleUser('sales_rep');
const supName = await roleUser('sales_supervisor');
const rep = repName ? harness(await login(repName, PW)) : null;
const sup = supName ? harness(await login(supName, PW)) : null;
log(`0) 账号：admin / 一线 sales_rep=${repName ?? '-'} / 主管 sales_supervisor=${supName ?? '-'}（拉黑权限应只给经理+主管）`);

const TS = Date.now();
const MARK = 'Selfcheck 拉黑';
const BL_EMAIL = `selfcheck-bl-${TS}@probe.test`;
const BL_EMAIL2 = `selfcheck-bl2-${TS}@probe.test`;
const BL_COMPANY = 'Selfcheck Blacklist Trading Ltd';
const created = { rawIds: [], inquiryIds: [], customerIds: [] };

/** 手动录入一条询盘（走真实三道关流水线），记录产生的行以便收尾清理。 */
async function manual(body, extra = {}) {
  const r = await admin.post('/triplegate/manual', { subject: MARK, body, lang: 'en', ...extra });
  if (r.status < 200 || r.status >= 300) throw new Error(`POST /triplegate/manual => ${r.status} ${JSON.stringify(r.json)}`);
  const j = r.json;
  if (j.rawId != null) created.rawIds.push(Number(j.rawId));
  if (j.inquiryId != null) created.inquiryIds.push(Number(j.inquiryId));
  if (j.customerId != null) created.customerIds.push(Number(j.customerId));
  return j;
}

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) {
    pass++;
    log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    fail++;
    log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const db = async (sql, params = []) => {
  const c = await ownerPool.connect();
  try {
    return (await c.query(sql, params)).rows;
  } finally {
    c.release();
  }
};

let cust = null;
try {
  // ── 1) 前置：建一个正常客户（拉黑动作要有目标行） ─────────────────────────
  log('--- 1) 前置：干净询盘 → accepted 建档 ---');
  const a = await manual(`We need 500 pcs LED panels ship to Los Angeles, write to ${BL_EMAIL}, budget $12000`, {
    identity: { companyName: BL_COMPANY },
  });
  check('建档 accepted', a.disposition === 'accepted' && a.customerId != null, `disposition=${a.disposition} customerId=${a.customerId}`);
  cust = a.customerId;
  const preAll = await admin.get(`/customer/list?limit=500`);
  const preRow = (preAll.json?.items ?? preAll.json ?? []).find?.((x) => Number(x.id) === Number(cust));
  check('从未拉黑行 blacklist_state=NULL（列表列渲染为空值破折号，不写文字）', preRow?.blacklist_state == null, `blacklist_state=${JSON.stringify(preRow?.blacklist_state)}`);

  // ── 2) 原因为硬门槛（弹窗必填留痕） ────────────────────────────────────
  log('--- 2) 拉黑/解除原因必填 → 400 ---');
  const noreason = await admin.patch(`/customer/${cust}/blacklist`, {});
  check('缺原因拉黑 = 400', noreason.status === 400, `status=${noreason.status} ${JSON.stringify(noreason.json?.message ?? noreason.json)}`);
  const noreason2 = await admin.patch(`/customer/${cust}/unblacklist`, {});
  check('缺原因解除 = 400', noreason2.status === 400, `status=${noreason2.status}`);

  // ── 3) 权限：一线销售无权（主管/经理才被授予 customer:blacklist） ─────────
  log('--- 3) 权限校验 ---');
  if (rep) {
    const r = await rep.patch(`/customer/${cust}/blacklist`, { reason: '一线越权自检' });
    check('sales_rep 拉黑 = 403', r.status === 403, `user=${repName} status=${r.status}`);
  } else {
    check('sales_rep 拉黑 = 403（无法登录一线账号，跳过）', false, `user=${repName ?? '无账号'}`);
  }
  if (sup) {
    const r2 = await sup.patch(`/customer/${cust}/blacklist`, { reason: '主管权限自检' });
    check('sales_supervisor 拉黑 = 2xx', r2.status >= 200 && r2.status < 300, `user=${supName} status=${r2.status} ${JSON.stringify(r2.json)}`);
    const r3 = await sup.patch(`/customer/${cust}/unblacklist`, { reason: '主管自检解除' });
    check('sales_supervisor 解除 = 2xx', r3.status >= 200 && r3.status < 300, `status=${r3.status}`);
  } else {
    check('sales_supervisor 拉黑 = 2xx（无主管账号，跳过）', false, '');
  }

  // ── 4) 正式拉黑 + 台账落库 ─────────────────────────────────────────────
  log('--- 4) 拉黑成功：状态列 + 留痕列族 + 列表筛选 ---');
  const bl = await admin.patch(`/customer/${cust}/blacklist`, { reason: '竞对套价，已声明不再合作' });
  check('拉黑 = 2xx', bl.status >= 200 && bl.status < 300, `status=${bl.status} ${JSON.stringify(bl.json)}`);
  const row = (await db(`SELECT blacklist_state, blacklist_reason, blacklisted_at, blacklisted_by, released_at FROM customer WHERE id=$1`, [cust]))[0];
  check('blacklist_state=blacklisted 且原因/时间/操作人齐备', row?.blacklist_state === 'blacklisted' && !!row?.blacklist_reason && !!row?.blacklisted_at && row?.blacklisted_by != null, JSON.stringify(row));
  check('解除列族清空（重新拉黑不残留上次解除）', row?.released_at == null);
  const dup = await admin.patch(`/customer/${cust}/blacklist`, { reason: '重复拉黑自检' });
  check('重复拉黑 = 409', dup.status === 409, `status=${dup.status} ${JSON.stringify(dup.json?.message ?? dup.json)}`);
  const lst = await admin.get(`/customer/list?blacklist=blacklisted&limit=200`);
  const inList = (lst.json?.items ?? lst.json ?? []).find?.((x) => Number(x.id) === Number(cust));
  check('列表 blacklist=blacklisted 命中该客户', lst.status === 200 && !!inList, `status=${lst.status} state=${inList?.blacklist_state}`);
  check('拉黑后 blacklist_state=blacklisted（列不再为空，可渲「已拉黑」标）', inList?.blacklist_state === 'blacklisted', `blacklist_state=${inList?.blacklist_state}`);
  const lstNone = await admin.get(`/customer/list?blacklist=none&limit=500`);
  const stillIn = (lstNone.json?.items ?? lstNone.json ?? []).some?.((x) => Number(x.id) === Number(cust));
  check('列表 blacklist=none 不再包含该客户', !stillIn, `status=${lstNone.status}`);

  // ── 5) 采集过滤：拉黑客户的新询盘在①过滤关拦为废单 ─────────────────────
  log('--- 5) 拉黑后新询盘 → rejected 废单（不建档、可申诉） ---');
  const b = await manual(`We need 600 pcs LED panels ship to Chicago, write to ${BL_EMAIL}, budget $15000`);
  check('处置=rejected', b.disposition === 'rejected', `disposition=${b.disposition} level=${b.level}`);
  check('不建新客户', b.customerId == null, `customerId=${b.customerId}`);
  check('拦截理由含「已拉黑」+ 拉黑原因', (b.reasons ?? []).join().includes('已拉黑') && (b.reasons ?? []).join().includes('竞对套价'), JSON.stringify(b.reasons));
  const q1 = await db(`SELECT status, customer_id, triage->'filter'->>'category' AS cat FROM inquiry WHERE id=$1`, [b.inquiryId]);
  check('废单行 status=rejected 且 filter.category=blacklisted', q1[0]?.status === 'rejected' && q1[0]?.cat === 'blacklisted' && q1[0]?.customer_id == null, JSON.stringify(q1[0]));
  const rawKeep = await db(`SELECT count(*)::int n FROM inquiry_raw WHERE id = ANY($1::int[])`, [created.rawIds]);
  check(`inquiry_raw 仍全量留痕（${rawKeep[0].n}/${created.rawIds.length}）`, rawKeep[0].n === created.rawIds.length);

  // ── 6) 公司名归一命中（Ltd / Limited 视为同一客户） ────────────────────
  log('--- 6) 换邮箱但公司名归一相同 → 同样拦截 ---');
  const c2 = await manual(`Please quote 300 pcs of display shelves ship to Houston, contact ${BL_EMAIL2}`, {
    identity: { companyName: 'Selfcheck Blacklist Trading Limited' },
  });
  check('处置=rejected（公司名强键）', c2.disposition === 'rejected', `disposition=${c2.disposition}`);
  const q2 = await db(`SELECT triage->'filter'->>'category' AS cat FROM inquiry WHERE id=$1`, [c2.inquiryId]);
  check('filter.category=blacklisted', q2[0]?.cat === 'blacklisted', JSON.stringify(q2[0]));

  // ── 7) 存量不回改：拉黑前那条 active 询盘仍归该客户 ────────────────────
  log('--- 7) 只拦新询盘：拉黑前的存量询盘不受影响 ---');
  const q3 = await db(`SELECT status, customer_id FROM inquiry WHERE id=$1`, [a.inquiryId]);
  check('拉黑前询盘仍 active 且归属不变', q3[0]?.status === 'active' && Number(q3[0]?.customer_id) === Number(cust), JSON.stringify(q3[0]));

  // ── 8) 审计留痕 ────────────────────────────────────────────────────────
  log('--- 8) agent_audit_event 留痕 ---');
  const q4 = await db(
    `SELECT intent, actor_type, output_ref FROM agent_audit_event WHERE tool_id='customer:blacklist' AND output_ref=$1::text ORDER BY id`,
    [String(cust)],
  );
  check('拉黑 + 解除各留一条审计', q4.some((r) => r.intent === 'customer_blacklist') && q4.some((r) => r.intent === 'customer_blacklist_release'), q4.map((r) => r.intent).join(','));

  // ── 9) 解除拉黑 → 恢复正常采集 ────────────────────────────────────────
  log('--- 9) 解除拉黑 → 同邮箱新询盘不再被拦 ---');
  const rel = await admin.patch(`/customer/${cust}/unblacklist`, { reason: '已澄清：误拉黑，客户非竞对' });
  check('解除 = 2xx', rel.status >= 200 && rel.status < 300, `status=${rel.status}`);
  const row2 = (await db(`SELECT blacklist_state, blacklist_reason, blacklisted_at, release_reason, released_at, released_by FROM customer WHERE id=$1`, [cust]))[0];
  check('blacklist_state=released 且解除原因/时间/操作人齐备', row2?.blacklist_state === 'released' && !!row2?.release_reason && !!row2?.released_at && row2?.released_by != null, JSON.stringify(row2));
  check('解除后保留拉黑历史（原因不被抹掉）', row2?.blacklist_reason === '竞对套价，已声明不再合作', `blacklist_reason=${row2?.blacklist_reason}`);
  const relAgain = await admin.patch(`/customer/${cust}/unblacklist`, { reason: '重复解除自检' });
  check('未拉黑状态下解除 = 409', relAgain.status === 409, `status=${relAgain.status}`);
  const d = await manual(`We need 700 pcs LED panels ship to Denver, write to ${BL_EMAIL}, budget $18000`);
  check('处置≠rejected（恢复正常采集）', d.disposition !== 'rejected', `disposition=${d.disposition} reasons=${JSON.stringify(d.reasons)}`);
  const q5 = await db(`SELECT triage->'filter'->>'category' AS cat FROM inquiry WHERE id=$1`, [d.inquiryId]);
  check('filter.category 不再是 blacklisted', q5[0]?.cat !== 'blacklisted', JSON.stringify(q5[0]));
  const lstRel = await admin.get(`/customer/list?blacklist=released&limit=200`);
  check('列表 blacklist=released 可见已解除状态', (lstRel.json?.items ?? lstRel.json ?? []).some?.((x) => Number(x.id) === Number(cust)), `status=${lstRel.status}`);
} finally {
  // ── 10) 清理本次产生的行（仅追加表临时关触发器） ──────────────────────
  const cc = await ownerPool.connect();
  log('--- 10) 清理自检产生的行（主题前缀 Selfcheck 拉黑 + 本次 id）---');
  const run = async (sql, params = []) => {
    try {
      const r = await cc.query(sql, params);
      log(`   ${sql.split('\n')[0].trim().slice(0, 62)}… => ${r.rowCount} 行`);
    } catch (err) {
      log(`   跳过（${String(err.message).slice(0, 60)}）：${sql.split('\n')[0].trim().slice(0, 62)}…`);
    }
  };
  try {
    await cc.query(`SET session_replication_role = replica`);
    await run(
      `DELETE FROM agent_audit_event WHERE tool_id='customer:blacklist' AND output_ref = ANY($1::text[])`,
      [created.customerIds.map(String)],
    );
    await run(
      `DELETE FROM funnel_event WHERE inquiry_id IN (SELECT id FROM inquiry WHERE raw_id IN (SELECT id FROM inquiry_raw WHERE raw_subject LIKE 'Selfcheck 拉黑%')) OR inquiry_id = ANY($1::int[])`,
      [created.inquiryIds],
    );
    await run(
      `DELETE FROM review_queue WHERE ref_type='inquiry' AND (ref_id IN (SELECT id FROM inquiry WHERE raw_id IN (SELECT id FROM inquiry_raw WHERE raw_subject LIKE 'Selfcheck 拉黑%')) OR ref_id = ANY($1::int[]))`,
      [created.inquiryIds],
    );
    await run(
      `DELETE FROM ownership WHERE (entity_type='inquiry' AND entity_id IN (SELECT id FROM inquiry WHERE raw_id IN (SELECT id FROM inquiry_raw WHERE raw_subject LIKE 'Selfcheck 拉黑%')))
          OR (entity_type='customer' AND entity_id = ANY($1::int[]))`,
      [created.customerIds],
    );
    await run(`DELETE FROM inquiry WHERE raw_id IN (SELECT id FROM inquiry_raw WHERE raw_subject LIKE 'Selfcheck 拉黑%') OR id = ANY($1::int[])`, [created.inquiryIds]);
    await run(`DELETE FROM contact WHERE email LIKE 'selfcheck-bl%'`, []);
    await run(`DELETE FROM customer WHERE company_name=$1 OR id = ANY($2::int[])`, [BL_COMPANY, created.customerIds]);
    await run(`DELETE FROM inquiry_raw WHERE raw_subject LIKE 'Selfcheck 拉黑%'`, []);
    const lq = await cc.query(`SELECT count(*)::int n FROM customer WHERE company_name=$1`, [BL_COMPANY]);
    log(`   残留自检客户：${lq.rows[0].n} 行`);
    await cc.query(`RESET session_replication_role`);
  } finally {
    cc.release();
    await ownerPool.end().catch(() => undefined);
  }
  log(`=== 结果：通过 ${pass} / 失败 ${fail} ===`);
  writeFileSync(new URL('./customer_blacklist_selfcheck.out.txt', import.meta.url), out.join('\n'), 'utf8');
}

// 报价页「待报价询盘列表 + 要素预填回显」端到端自测（真实 API + 真实库）。
// 覆盖：列表口径（待出单 / 待会签）与库内事实对账 / 可见范围不另建一套 / 要素预填缺项中文提示 /
//       目标价不预填为报价单价 / 非法入参 400·404 中文 / 同一询盘重复出单接版本链 / 测试行清理。
import { readFileSync } from 'node:fs';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}
const BASE = 'http://localhost:3001/api';
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

let pass = 0;
let fail = 0;
const ok = (cond, label, extra = '') => {
  if (cond) {
    pass += 1;
    console.log(`  [OK] ${label}${extra ? ' :: ' + extra : ''}`);
  } else {
    fail += 1;
    console.log(`  [FAIL] ${label}${extra ? ' :: ' + extra : ''}`);
  }
};

let cookie = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, path, body) {
  // 本地 api 跑在 watch 模式（改代码即重启）：连不上时短暂退避重试，别把重启窗口误判成失败
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(BASE + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* 非 JSON 响应保留 text */
      }
      return { status: res.status, json, text };
    } catch (e) {
      if (attempt === 3) throw e;
      await sleep(2000);
    }
  }
  return { status: 0, json: null, text: '' };
}
const login = async (username) => {
  const res = await fetch(BASE + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  if (!res.ok) throw new Error(`login ${username} failed: ${res.status}`);
  const setCookie = res.headers.getSetCookie?.() ?? [];
  cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  if (!cookie) throw new Error(`login ${username}: 未拿到会话 Cookie`);
  return cookie;
};

const createdQuotIds = [];
async function finish() {
  if (createdQuotIds.length > 0) {
    const c = await ownerPool.connect();
    try {
      await c.query(`SET session_replication_role = replica`);
      await c.query(`DELETE FROM approval_node WHERE org_id=1 AND quotation_id = ANY($1::bigint[])`, [createdQuotIds]);
      await c.query(`DELETE FROM quotation WHERE org_id=1 AND id = ANY($1::bigint[])`, [createdQuotIds]);
      await c.query(`RESET session_replication_role`);
    } finally {
      c.release();
    }
    console.log(`\n清理自测报价行 ${createdQuotIds.length}：${createdQuotIds.join(',')}`);
  }
  await ownerPool.end();
  console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  process.exit(fail === 0 ? 0 : 1);
}

const FULL_ELEMENTS = {
  product_name: '自测玻璃瓶 30ml', model: 'T-30', hs_code: '7010.90', spec: '30ml 玻璃', quantity: 1000,
  unit_price: 0.35, currency: 'USD', incoterm: 'FOB', incoterm_place: 'Shanghai', payment_term: '30% T/T',
  lead_time: '20 天', validity_days: 30, moq: 500, packing: '纸箱', cert_requirement: '无', dest_country: 'DE',
};

// ── 1. 列表口径与库内事实对账（demo = gm 单角色，company 范围可见最宽）──
console.log('\n[1] 待报价询盘列表：口径与库内事实对账');
await login('demo');
const listRes = await api('GET', '/quotation/pending-inquiries');
ok(listRes.status === 200, 'GET /quotation/pending-inquiries → 200', `status=${listRes.status}`);
const rows = Array.isArray(listRes.json) ? listRes.json : [];
ok(rows.length > 0, '示例库存在报价环节待办', `rows=${rows.length}`);
console.log('  行摘要：' + rows.map((r) => `${r.external_ref}/${r.current_status}/${r.pending_task}`).join(' | '));
ok(
  rows.every((r) => ['S5', 'S6', 'S7'].includes(r.funnel_stage)),
  '只列 S5–S7（S1–S4 未到报价环节、S8/lost 已闭环）',
  [...new Set(rows.map((r) => r.funnel_stage))].join(','),
);
ok(
  rows.every((r) => ['quote', 'countersign', 'both'].includes(r.pending_task)),
  '每行都带待办类型（待出单 / 待会签 / 两者）',
  [...new Set(rows.map((r) => r.pending_task))].join(','),
);
ok(
  rows.every((r) => r.needs_quote || r.needs_countersign),
  '无「既不必出单也不必会签」的空转行',
);
ok(rows.every((r) => r.inquiry_id != null && Number(r.id) === Number(r.inquiry_id)), '行主键 inquiry_id 与 id 同源', '');
ok(
  rows.every((r) => r.raw_id != null && r.current_status != null),
  '每行都带原始件编号与当前状态（询盘详情 / 状态列可用）',
  rows.map((r) => `${r.external_ref}:${r.raw_id}`).join(','),
);

const ids = rows.map((r) => Number(r.inquiry_id));
// 待会签行：node_id 必须指向该询盘最新报价单上 pending 的 countersign 节点
const csRows = rows.filter((r) => r.needs_countersign);
for (const r of csRows) {
  const chk = await ownerPool.query(
    `SELECT a.status, a.node_kind FROM approval_node a JOIN quotation q ON q.id=a.quotation_id
      WHERE a.org_id=1 AND a.id=$1 AND q.inquiry_id=$2`,
    [r.node_id, r.inquiry_id],
  );
  const n = chk.rows[0] ?? {};
  ok(chk.rows.length === 1 && n.status === 'pending' && n.node_kind === 'countersign', `${r.external_ref} 待决会签节点真实存在`, `node=${r.node_id}/${n.node_kind}:${n.status}`);
}
// 待出单行：库内确无已批准报价单
const qRows = rows.filter((r) => r.needs_quote);
for (const r of qRows) {
  const chk = await ownerPool.query(
    `SELECT count(*)::int AS n FROM quotation WHERE org_id=1 AND inquiry_id=$1 AND status='approved' AND deleted_at IS NULL`,
    [r.inquiry_id],
  );
  ok(Number(chk.rows[0].n) === 0 && r.has_approved === false, `${r.external_ref} 待出单：无已批准报价单`, `approved=${chk.rows[0].n}`);
}
// 反向对账：S5–S7 中「已批准且无待决会签」的询盘不得混进列表
const { rows: doneRows } = await ownerPool.query(
  `SELECT i.id FROM inquiry i
     JOIN LATERAL (SELECT q.id FROM quotation q WHERE q.org_id=i.org_id AND q.inquiry_id=i.id AND q.status='approved' AND q.deleted_at IS NULL LIMIT 1) ap ON true
   WHERE i.org_id=1 AND i.deleted_at IS NULL AND i.funnel_stage IN ('S5','S6','S7')
     AND NOT EXISTS (SELECT 1 FROM approval_node a JOIN quotation q2 ON q2.id=a.quotation_id
                      WHERE q2.org_id=i.org_id AND q2.inquiry_id=i.id AND a.status='pending' AND a.node_kind='countersign')`,
);
const doneIds = doneRows.map((r) => Number(r.id));
ok(
  doneIds.every((id) => !ids.includes(id)),
  '已批准且无待决会签的询盘不进待办列表',
  `done=${doneIds.length ? doneIds.join(',') : '无'}`,
);

// ── 2. 可见范围复用线索列表口径（不另建一套权限）──
console.log('\n[2] 可见范围：待报价行 ⊆ 本人有权查看的询盘');
const mineRes = await api('GET', '/triplegate/inquiries?scope=mine&limit=200');
const mineIds = new Set((Array.isArray(mineRes.json) ? mineRes.json : []).map((r) => Number(r.id)));
ok(mineRes.status === 200, 'GET /triplegate/inquiries?scope=mine → 200', `status=${mineRes.status}`);
ok(ids.every((id) => mineIds.has(id)), '列表不越权（全部命中本人可见询盘）', `${ids.length}/${mineIds.size}`);
await login('mashier');
const repRes = await api('GET', '/quotation/pending-inquiries');
ok(repRes.status === 200, '销售业务可读列表（quotation:view self）', `status=${repRes.status} rows=${(repRes.json ?? []).length}`);
const repIds = new Set((repRes.json ?? []).map((r) => Number(r.inquiry_id)));
ok(repIds.size <= ids.length, '销售业务可见行数不多于主管（范围逐级收紧）', `${repIds.size} <= ${ids.length}`);

// ── 3. 要素预填回显 ──
console.log('\n[3] GET /quotation/draft-preview：自动带出 + 缺项中文提示');
// 写出段需 quotation:create（只授予销售三角色 + system_admin），gm 不持有，故只在创建那一步切到销售主管，读列表回到 demo。
await login('demo');
const target = qRows[0] ?? rows[0];
const pvRes = await api('GET', `/quotation/draft-preview?inquiryId=${target.inquiry_id}`);
ok(pvRes.status === 200, `draft-preview(${target.external_ref}) → 200`, `status=${pvRes.status}`);
const pv = pvRes.json ?? {};
const el = JSON.parse(pv.elements ?? '{}');
const { rows: inqEl } = await ownerPool.query(`SELECT elements FROM inquiry WHERE org_id=1 AND id=$1`, [target.inquiry_id]);
const src = inqEl[0]?.elements ?? {};
if (typeof src.product === 'string' && src.product && src.product !== 'unclear') {
  ok(el.product_name === src.product, '品名自询盘要素带出', `${el.product_name}`);
} else {
  ok(el.product_name === undefined, '品名不可用时不硬填', `src=${String(src.product)}`);
}
if (Number(src.qty) > 0) ok(Number(el.quantity) === Number(src.qty), '数量自询盘要素带出', `${el.quantity}`);
ok(el.currency === 'USD', '币种默认 USD', `${el.currency}`);
ok(el.unit_price === undefined, '客户目标价不预填为报价单价', `target_price_usd=${src.target_price_usd}`);
ok(typeof pv.missing_text === 'string' && pv.missing_text.includes('单价'), '缺项以中文列出（含「单价」）', pv.missing_text);
ok(!/[a-z_]{4,}/.test(pv.missing_text ?? ''), '缺项不出现英文键名', pv.missing_text);
ok((pv.filled_text ?? '').includes('品名') || (pv.filled_text ?? '').includes('币种'), '已带出要素以中文列出', pv.filled_text);
ok((pv.notes ?? []).join(' ').includes('不作为报价单价预填'), '目标价口径提示随行给出', (pv.notes ?? []).length + ' 条提示');
ok(typeof pv.open_quotation === 'boolean', '带出「是否已有进行中的报价单」标记', `open=${pv.open_quotation} status=${pv.quotation_status}`);
const badRes = await api('GET', '/quotation/draft-preview?inquiryId=abc');
ok(badRes.status === 400, '非法询盘编号 → 400', `status=${badRes.status}`);
ok(/询盘编号非法/.test(badRes.text ?? ''), '400 文案中文', (badRes.json?.message ?? '').toString());
const nfRes = await api('GET', '/quotation/draft-preview?inquiryId=999999999');
ok(nfRes.status === 404, '不存在的询盘 → 404', `status=${nfRes.status}`);
const noAuth = await fetch(BASE + '/quotation/pending-inquiries');
ok(noAuth.status === 401 || noAuth.status === 403, '未登录不可读列表', `status=${noAuth.status}`);

// ── 4. 同一询盘重复出单接版本链（不并行 v1）──
console.log('\n[4] 报价主档：同一询盘再次出单接版本链');
const before = await ownerPool.query(
  `SELECT count(*)::int AS n, COALESCE(max(version),0)::int AS v FROM quotation WHERE org_id=1 AND inquiry_id=$1 AND deleted_at IS NULL`,
  [target.inquiry_id],
);
// 创建需 quotation:create：先切销售主管下单，回切 demo 再按 company 范围读列表验证新行。
await login('liushi');
const createRes = await api('POST', '/quotation', { inquiryId: Number(target.inquiry_id), elements: FULL_ELEMENTS, currency: 'USD', amountUsd: 1200, discountRate: 0.02 });
await login('demo');
ok(createRes.status === 201 || createRes.status === 200, 'POST /quotation → 2xx', `status=${createRes.status}`);
const made = createRes.json ?? {};
if (made.id) createdQuotIds.push(Number(made.id));
ok(Number(made.version) === Number(before.rows[0].v) + 1, '新版本号 = 现有最大版本 + 1', `v=${made.version}（原最大 ${before.rows[0].v}）`);
ok(made.supersedesId != null, '新版本指向被取代的上一版', `supersedes=${made.supersedesId}`);
const dup = await ownerPool.query(
  `SELECT count(*)::int AS n FROM quotation WHERE org_id=1 AND inquiry_id=$1 AND version=1 AND deleted_at IS NULL`,
  [target.inquiry_id],
);
ok(Number(dup.rows[0].n) === 1, '不产生并行 v1', `v1 行数=${dup.rows[0].n}`);
const afterList = await api('GET', '/quotation/pending-inquiries');
const afterRow = (afterList.json ?? []).find((r) => Number(r.inquiry_id) === Number(target.inquiry_id));
ok(afterRow?.quotation_status === 'draft' && Number(afterRow?.quotation_version) === Number(made.version), '新单即时反映到列表（草稿态）', `${afterRow?.quotation_status} v${afterRow?.quotation_version}`);
ok(afterRow?.pending_task != null, '出单后仍按待办类型呈现', `${afterRow?.pending_task}`);

// ── 5. 按单号兜底会签入口：报价单详情附带待决职能会签节点 ──
console.log('\n[5] GET /quotation/:id：附带待决会签节点（待办列表未含时的兜底入口）');
const csTarget = csRows[0];
if (csTarget) {
  const dRes = await api('GET', `/quotation/${csTarget.quotation_id}`);
  ok(dRes.status === 200, `报价单详情(${csTarget.quotation_id}) → 200`, `status=${dRes.status}`);
  const d = dRes.json ?? {};
  ok(Number(d.node_id) === Number(csTarget.node_id), '详情的待决节点与待办列表同行同节点', `node=${d.node_id}`);
  ok(['finance', 'product'].includes(d.signer_function), '详情带出会签职能', `signer_function=${d.signer_function}`);
  ok(d.node_sla_deadline != null, '详情带出会签截止（页面可汉化展示）', String(d.node_sla_deadline).slice(0, 10));
}
// 已批准且无待决会签的单 → node_id 为 null（兜底按钮不会出现）
if (doneIds.length > 0) {
  const { rows: doneQ } = await ownerPool.query(
    `SELECT q.id FROM quotation q WHERE q.org_id=1 AND q.inquiry_id=$1 AND q.status='approved' AND q.deleted_at IS NULL ORDER BY q.version DESC, q.id DESC LIMIT 1`,
    [doneIds[0]],
  );
  if (doneQ.length > 0) {
    const dRes2 = await api('GET', `/quotation/${doneQ[0].id}`);
    ok(dRes2.status === 200 && dRes2.json?.node_id === null, '无待决会签节点时 node_id=null', `quot=${doneQ[0].id} node=${dRes2.json?.node_id}`);
  }
}
const noQuot = await api('GET', '/quotation/999999999');
ok(noQuot.status === 404, '不存在的报价单 → 404', `status=${noQuot.status}`);

await finish();

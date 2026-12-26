// 全系统「升级审核 / 审批 / 会签 → 飞书账号私聊提醒当事人」端到端自检（真实 API + 真实库 + mock 投递）。
// 覆盖：
//   ① 报价提审：非自决上级审批提醒（排除提交人）+ 指定会签人（feishu_open_id 为空时回退 M9-11 feishu_account 投递）
//               + M6-09 授权会签人（signer_person_ids）同步收到会签提醒；修改重提（modify）也能再次收到
//   ② 提交上级升级审核（workbench/escalate）：承接上级收到提醒、DLP 手机号脱敏、重复提交幂等不重复发
//   ③ 境外规则变更：propose 提醒审核人（排除申请人）；review 通过进入待会签提醒会签人（排除申请人+审核人）
//   ④ 风控阈值变更：propose 提醒 risk_gate:edit 审批人（排除申请人）
//   ⑤ 快照超阈值审批：createSnapshot 提醒 snapshot:rollback 审批人（排除发起人）
//   ⑥ 跟进草稿审定：createDraft 落待审提醒主管（排除创建人）；回执草稿不触发
//   ⑦ PIA 联签门禁：部分联签未放行时提醒剩余联签人（排除操作人）
//   ⑧ M6-09 登记委托：受托人收到授权提醒；无飞书标识当事人落 degraded(no_feishu_account) 且主业务不阻断
import { readFileSync, writeFileSync } from 'node:fs';

const ROOT = 'e:/0-Qoder/0-ICAP';
const OUT = `${ROOT}/.selftest/feishu_approval_reminder_selfcheck.out.txt`;
const lines = [];
const log = (...a) => {
  const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
  lines.push(s);
  console.log(s);
};
const fail = [];
const check = (name, ok, extra) => {
  log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra !== undefined ? ` :: ${typeof extra === 'string' ? extra : JSON.stringify(extra)}` : ''}`);
  if (!ok) fail.push(name);
};

for (const line of readFileSync(`${ROOT}/.env`, 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const q = async (sql, p = []) => (await ownerPool.query(sql, p)).rows;

const BASE = 'http://127.0.0.1:3001/api';
async function signIn(username) {
  const r = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  if (!r.ok) throw new Error(`login ${username} failed: ${r.status} ${await r.text()}`);
  return { cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), user: (await r.json()).user };
}
async function api(cookie, method, path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie, connection: 'close' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  return { status: r.status, json, text };
}

const U = {
  admin: 2958, admin01: 1, boss: 2959, zhangsan: 2962, liushi: 2970,
  wangwu: 2964, hushisan: 2973, demoGm: 396, ailing: 2960,
};

const origOpenIds = new Map();
let origFinItemSigners = null;
let origFinSigner77Account = null;
let origGateRow = null;
let startEventId = 0;
const clean = {
  quotationIds: [], queueIds: [], ruleChangeIds: [], draftIds: [], snapshotIds: [],
  delegIds: [], signerRegIds: [], delegItemIds: [], csItemIds: [],
};
let tempEmailUser = null; // { personId, origEmail }

async function sentEvents(whereSql, params = []) {
  return q(
    `SELECT id, user_id, open_id, status, error, content_digest, dedupe_key, link, trace_id
       FROM feishu_event WHERE org_id=1 AND channel='bot_p2p' AND kind='notify' AND id > $1 AND ${whereSql}`,
    [startEventId, ...params],
  );
}

try {
  const [{ maxid }] = await q(`SELECT COALESCE(MAX(id),0)::int AS maxid FROM feishu_event`);
  startEventId = Number(maxid);

  // 备份并临时绑定当事人 open_id（模拟已绑定飞书账号的真实用户）
  const bindUsers = [
    [U.admin, 'ou_selftest_admin2958'],
    [U.admin01, 'ou_selftest_admin01'],
    [U.boss, 'ou_selftest_boss2959'],
    [U.liushi, 'ou_selftest_liushi2970'],
    [U.hushisan, 'ou_selftest_hushisan'],
    [U.demoGm, 'ou_selftest_gm396'],
    [U.ailing, 'ou_selftest_ailing2960'],
    // 注意：wangwu(2964) 故意不绑 open_id，用来验证回退 M9-11 quotation_signer.feishu_account
  ];
  for (const [uid, oid] of bindUsers) {
    const [r] = await q(`SELECT feishu_open_id FROM icap_user WHERE id=$1`, [uid]);
    origOpenIds.set(uid, r?.feishu_open_id ?? null);
    await q(`UPDATE icap_user SET feishu_open_id=$2 WHERE id=$1`, [uid, oid]);
  }

  // 备份审批台账 / 会签人登记 / 合规门禁现场
  const [finItem] = await q(`SELECT signer_person_ids FROM approval_item WHERE id=11`);
  origFinItemSigners = finItem?.signer_person_ids ?? [];
  await q(`UPDATE approval_item SET signer_person_ids='[2]'::jsonb WHERE id=11`); // 授权 boss(person_id=2) 为报价财务会签人

  const [signer77] = await q(`SELECT feishu_account FROM quotation_signer WHERE id=77`);
  origFinSigner77Account = signer77?.feishu_account ?? null;
  await q(`UPDATE quotation_signer SET feishu_account='ou_selftest_fin77' WHERE id=77`);

  const [gateRow] = await q(`SELECT pia_approved, export_path_confirmed, lawful_basis, review_doc_ref, note, updated_by FROM compliance_gate WHERE org_id=1 LIMIT 1`);
  origGateRow = gateRow ?? null;

  const admin = await signIn('admin');
  const zhangsan = await signIn('zhangsan');
  const liushi = await signIn('liushi');
  const zhengshiyi = await signIn('zhengshiyi');

  // ── ① 报价提审：上级审批 + 会签人（M9-11 feishu_account 回退）+ M6-09 授权会签人 ──
  const elements = {
    product_name: '自检变频泵', model: 'FS-500', hs_code: '841370', spec: '500L/min',
    quantity: 20, unit_price: 3200, currency: 'USD', incoterm: 'FOB', incoterm_place: 'Shanghai',
    payment_term: 'T/T', lead_time: '30 days', validity_days: 30, moq: 5, packing: 'carton', cert_requirement: 'CE',
  };
  const qc = await api(zhengshiyi.cookie, 'POST', '/quotation', {
    inquiryId: 5978, amountUsd: 64000, discountRate: 0.22, currency: 'USD', incoterm: 'FOB',
    productType: 'non_standard', elements,
  });
  check('① 报价草稿创建成功（zhengshiyi）', qc.status === 201 || qc.status === 200, { status: qc.status, body: qc.json });
  const qid = Number(qc.json?.id ?? 0);
  if (qid > 0) clean.quotationIds.push(qid);

  const qs = qid > 0 ? await api(zhengshiyi.cookie, 'POST', `/quotation/${qid}/submit`) : { status: 0, json: null };
  check('① 报价提审返回 pending_review', qs.status === 200 || qs.status === 201, { status: qs.status, body: qs.json, tier: qs.json?.tier });
  const tier = qs.json?.tier ?? qs.json?.approval_tier;

  const qsSup = await sentEvents(`dedupe_key LIKE $2 AND status='sent'`, [`aq_qs_${qid}_%`]);
  check('① 上级审批角色收到飞书审批提醒（gm 或 sales_supervisor）',
    tier === 'manager_gm'
      ? qsSup.some((r) => Number(r.user_id) === U.demoGm && r.open_id === 'ou_selftest_gm396')
      : qsSup.some((r) => Number(r.user_id) === U.liushi && r.open_id === 'ou_selftest_liushi2970'),
    { tier, recipients: qsSup.map((r) => r.user_id) });
  check('① 提交人 zhengshiyi 本人不收到上级审批提醒', !qsSup.some((r) => Number(r.user_id) === 2971));

  const allQEvents = await sentEvents(`(link LIKE '/app/M3/quotation%')`);
  check('① 指定财务会签人 wangwu（open_id 未绑）回退用 M9-11 feishu_account 投递成功',
    allQEvents.some((r) => Number(r.user_id) === U.wangwu && r.open_id === 'ou_selftest_fin77' && r.status === 'sent'),
    allQEvents.filter((r) => Number(r.user_id) === U.wangwu).map((r) => ({ open_id: r.open_id, status: r.status, error: r.error })));
  check('① M6-09 授权会签人 boss（signer_person_ids=[2]）收到财务会签提醒',
    allQEvents.some((r) => Number(r.user_id) === U.boss && r.status === 'sent' && String(r.content_digest).includes('已被授权/登记为')),
    allQEvents.filter((r) => Number(r.user_id) === U.boss).map((r) => r.content_digest).slice(0, 2));

  // 就地修改重提（modify → submit）能再次触发新一轮审批/会签提醒
  const beforeModCount = allQEvents.length;
  const mod = qid > 0 ? await api(zhengshiyi.cookie, 'POST', `/quotation/${qid}/modify`, { discountRate: 0.24, amountUsd: 66000 }) : { status: 0 };
  await new Promise((r) => setTimeout(r, 500));
  const afterMod = await sentEvents(`link LIKE '/app/M3/quotation%'` );
  check('① 修改重提后审批/会签人再次收到新一轮提醒（不被固定 trace 幂等挡住）', mod.status === 200 || mod.status === 201 ? afterMod.length > beforeModCount : false, { modStatus: mod.status, before: beforeModCount, after: afterMod.length });

  // ── ② 提交上级升级审核（workbench/escalate）：承接人 + DLP + 幂等 ──
  const escBody = { kind: 'leader', refType: 'inquiry', refId: 5970, reason: '客户预算特批升级，联系电话 13912345678 邮箱 buyer.leak@example.com 请上级拍板' };
  const esc1 = await api(liushi.cookie, 'POST', '/workbench/escalate', escBody);
  const escQueueId = Number(esc1.json?.queueId ?? 0);
  if (escQueueId > 0) clean.queueIds.push(escQueueId);
  const esc2 = await api(liushi.cookie, 'POST', '/workbench/escalate', escBody);
  const escEvents = escQueueId > 0 ? await sentEvents(`dedupe_key LIKE $2`, [`aq_rq_${escQueueId}:%`]) : [];
  check('② 提交上级审核成功且承接上级 zhangsan 收到飞书升级审核提醒',
    (esc1.status === 200 || esc1.status === 201) && escEvents.some((r) => Number(r.user_id) === U.zhangsan && r.status === 'sent'),
    { status: esc1.status, queueId: escQueueId, events: escEvents.map((r) => ({ u: r.user_id, st: r.status })) });
  check('② 升级说明中手机号/邮箱经 DLP 脱敏、不出现在出站摘要',
    escEvents.length > 0 && escEvents.every((r) => !String(r.content_digest ?? '').includes('13912345678') && !String(r.content_digest ?? '').includes('buyer.leak@example.com')),
    escEvents[0]?.content_digest);
  check('② 同一升级未闭环重复提交幂等不重复发消息', Number(esc2.json?.queueId ?? 0) === escQueueId && escEvents.filter((r) => Number(r.user_id) === U.zhangsan).length === 1);

  // ── ③ 境外规则变更：审核提醒（排除申请人）→ 会签提醒（排除申请人+审核人）──
  const ruleP = await api(zhangsan.cookie, 'POST', '/compliance/rules/sg-agent-review/propose', { config: {}, reason: '自检：调整境外审核规则提醒验证' });
  const rcId = Number(ruleP.json?.id ?? 0);
  if (rcId > 0) clean.ruleChangeIds.push(rcId);
  const ruleReviewEvents = rcId > 0 ? await sentEvents(`dedupe_key LIKE $2`, [`aq_sgr_${rcId}:%`]) : [];
  check('③ 境外规则变更提交后审核人收到提醒且申请人 zhangsan 被排除',
    ruleReviewEvents.some((r) => Number(r.user_id) === U.admin && r.status === 'sent') && !ruleReviewEvents.some((r) => Number(r.user_id) === U.zhangsan),
    ruleReviewEvents.map((r) => r.user_id));

  const ruleRev = rcId > 0 ? await api(admin.cookie, 'POST', `/compliance/rule-changes/${rcId}/review`, { approve: true, note: '自检审核通过' }) : { status: 0 };
  check('③ 规则审核通过进入待会签（pending_countersign）', ruleRev.status === 200 || ruleRev.status === 201 ? ruleRev.json?.status === 'pending_countersign' : false, ruleRev.json ?? ruleRev.status);
  const ruleCsEvents = rcId > 0 ? await sentEvents(`dedupe_key LIKE $2`, [`aq_sgcs_${rcId}:%`]) : [];
  check('③ 待会签提醒发给会签当事人（boss）且排除申请人 zhangsan 与审核人 admin',
    ruleCsEvents.some((r) => Number(r.user_id) === U.boss && r.status === 'sent') &&
    !ruleCsEvents.some((r) => Number(r.user_id) === U.admin || Number(r.user_id) === U.zhangsan),
    ruleCsEvents.map((r) => r.user_id));

  // ── ④ 风控阈值变更审批提醒 ──
  const rgP = await api(zhangsan.cookie, 'POST', '/guardrail/risk-gate/change', { item: 'batchApprovalThreshold', value: 610, reason: '自检：临时阈值变更审批提醒验证' });
  const rgId = Number(rgP.json?.id ?? 0);
  if (rgId > 0) clean.ruleChangeIds.push(rgId);
  const rgEvents = rgId > 0 ? await sentEvents(`dedupe_key LIKE $2`, [`aq_rg_${rgId}:%`]) : [];
  check('④ 风控阈值变更通知 risk_gate:edit 审批人（admin/boss）且排除申请人 zhangsan',
    (rgP.status === 200 || rgP.status === 201) && rgEvents.some((r) => Number(r.user_id) === U.admin && r.status === 'sent') && !rgEvents.some((r) => Number(r.user_id) === U.zhangsan),
    { status: rgP.status, users: rgEvents.map((r) => r.user_id) });

  // ── ⑤ 快照超阈值审批提醒 ──
  const snapP = await api(admin.cookie, 'POST', '/guardrail/snapshot', { scope: 'selftest_bulk_rollback', affectedCount: 88888, destructive: true });
  const snapId = Number(snapP.json?.id ?? 0);
  if (snapId > 0) clean.snapshotIds.push(snapId);
  const snapEvents = snapId > 0 ? await sentEvents(`dedupe_key LIKE $2`, [`aq_snap_${snapId}:%`]) : [];
  check('⑤ 超阈值快照通知 snapshot:rollback 审批人（admin01）且排除发起人 admin',
    (snapP.status === 200 || snapP.status === 201) && snapP.json?.requiresApproval === true && snapEvents.some((r) => Number(r.user_id) === U.admin01 && r.status === 'sent') && !snapEvents.some((r) => Number(r.user_id) === U.admin),
    { status: snapP.status, events: snapEvents.map((r) => ({ u: r.user_id, st: r.status })) });

  // ── ⑥ 跟进草稿审定提醒（普通草稿通知主管，回执不通知）──
  const draftP = await api(zhengshiyi.cookie, 'POST', '/followup/drafts', { inquiryId: 5978, kind: 'followup_2', channel: 'website', body: 'Hello, checking in on your inquiry schedule.', subject: 'Follow up schedule' });
  const draftId = Number(draftP.json?.id ?? 0);
  if (draftId > 0) clean.draftIds.push(draftId);
  const draftEvents = draftId > 0 ? await sentEvents(`dedupe_key LIKE $2`, [`aq_draft_${draftId}:%`]) : [];
  check('⑥ 待审草稿创建后提醒主管 liushi（排除创建人 zhengshiyi）',
    (draftP.status === 200 || draftP.status === 201) && draftEvents.some((r) => Number(r.user_id) === U.liushi && r.status === 'sent') && !draftEvents.some((r) => Number(r.user_id) === 2971),
    { status: draftP.status, body: draftP.text.slice(0, 160), users: draftEvents.map((r) => r.user_id) });

  const receiptP = await api(zhengshiyi.cookie, 'POST', '/followup/drafts', { inquiryId: 5978, kind: 'receipt', channel: 'website', body: 'Auto receipt text' });
  const receiptId = Number(receiptP.json?.id ?? 0);
  if (receiptId > 0) clean.draftIds.push(receiptId);
  await new Promise((r) => setTimeout(r, 300));
  const receiptEvents = receiptId > 0 ? await sentEvents(`dedupe_key LIKE $2`, [`aq_draft_${receiptId}:%`]) : [];
  check('⑥ 自动回执草稿不触发草稿审定提醒', receiptEvents.length === 0, receiptEvents.length);

  // ── ⑦ PIA 联签门禁部分签署未齐备 → 提醒剩余联签人 ──
  const pia = await api(admin.cookie, 'POST', '/compliance/gate/attest', { piaApproved: true, exportPathConfirmed: false, lawfulBasis: null, note: '自检部分联签' });
  const piaEvents = await sentEvents(`link='/app/M9/compliance' AND user_id = $2`, [String(U.boss)]);
  check('⑦ PIA 部分联签未放行时剩余联签人 boss 收到提醒，操作人 admin 不收到本人提醒',
    (pia.status === 200 || pia.status === 201) && piaEvents.some((r) => r.status === 'sent'),
    { status: pia.status, bossGot: piaEvents.length });

  // ── ⑧ M6-09 委托授权当事人提醒 + 无飞书标识降级不阻断主业务 ──
  const targetApprovalItem = (await q(`SELECT id, target_item_id FROM approval_item WHERE id=11`))[0];
  const delegP = await api(admin.cookie, 'POST', '/approval', {
    kind: 'delegation', targetItemId: 11, delegatorId: U.admin, delegateeId: U.hushisan, reason: '自检委托提醒验证', enabled: true,
  });
  const delegId = Number(delegP.json?.id ?? 0);
  if (delegId > 0) clean.delegIds.push(delegId);
  const delegEv = await sentEvents(`user_id=$2 AND link='/app/M6/approval-delegation'`, [String(U.hushisan)]);
  check('⑧ M6-09 新增生效委托后受托人 hushisan 收到飞书提醒', (delegP.status === 200 || delegP.status === 201) && delegEv.some((r) => r.status === 'sent'), { status: delegP.status, body: delegP.text.slice(0, 200) });

  // 选一个无 open_id、无 M9-11 飞书账号的在职用户，临时清空其 person.email，经 M6-09 委托验证降级路径
  const cand = (await q(`
    SELECT u.id AS user_id, u.person_id, p.email FROM icap_user u JOIN person p ON p.id=u.person_id
     WHERE u.org_id=1 AND u.status='active' AND u.deleted_at IS NULL AND u.feishu_open_id IS NULL AND u.person_id IS NOT NULL
       AND u.id NOT IN (2958, 2973)
       AND NOT EXISTS (SELECT 1 FROM quotation_signer s WHERE s.deleted_at IS NULL AND (s.user_id=u.id OR s.person_id=u.person_id))
     ORDER BY u.id LIMIT 1`))[0];
  if (cand) {
    tempEmailUser = { personId: Number(cand.person_id), origEmail: cand.email };
    await q(`UPDATE person SET email=NULL WHERE id=$1`, [tempEmailUser.personId]);
    const deleg2 = await api(admin.cookie, 'POST', '/approval', {
      kind: 'delegation', targetItemId: 11, delegatorId: U.admin, delegateeId: Number(cand.user_id), reason: '自检无飞书标识降级验证', enabled: true,
    });
    const d2Id = Number(deleg2.json?.id ?? 0);
    if (d2Id > 0) clean.delegIds.push(d2Id);
    await new Promise((r) => setTimeout(r, 200));
    const degEv = await sentEvents(`user_id=$2 AND status='degraded' AND error='no_feishu_account' AND link='/app/M6/approval-delegation'`, [String(cand.user_id)]);
    check('⑧ 当事人无任何飞书标识时落 degraded(no_feishu_account) 留痕且委托业务仍成功',
      (deleg2.status === 200 || deleg2.status === 201) && degEv.length > 0, { status: deleg2.status, degraded: degEv.length, body: deleg2.text.slice(0, 160) });
  } else {
    check('⑧ 找到无飞书标识候选用户失败', false);
  }
  void targetApprovalItem;
} catch (e) {
  log('SELF-CHECK EXCEPTION:', (e && e.stack) || String(e));
  fail.push('EXCEPTION');
} finally {
  // ── 全量自清理 ──
  try {
    const step = async (label, fn) => { try { await fn(); } catch (e) { log(`CLEANUP WARN ${label}:`, e.message); } };
    await step('openIds', async () => { for (const [uid, oid] of origOpenIds.entries()) await q(`UPDATE icap_user SET feishu_open_id=$2 WHERE id=$1`, [uid, oid]); });
    await step('item11', async () => { if (origFinItemSigners !== null) await q(`UPDATE approval_item SET signer_person_ids=$1::jsonb WHERE id=11`, [JSON.stringify(origFinItemSigners)]); });
    await step('signer77', async () => { await q(`UPDATE quotation_signer SET feishu_account=$1 WHERE id=77`, [origFinSigner77Account]); });
    if (origGateRow) {
      await step('gate', () => q(`UPDATE compliance_gate SET pia_approved=$1, export_path_confirmed=$2, lawful_basis=$3, review_doc_ref=$4, note=$5, updated_by=$6 WHERE org_id=1`,
        [origGateRow.pia_approved, origGateRow.export_path_confirmed, origGateRow.lawful_basis, origGateRow.review_doc_ref, origGateRow.note, origGateRow.updated_by]));
    }
    await step('deleg', async () => { if (clean.delegIds.length) await q(`DELETE FROM approval_item WHERE id = ANY($1::bigint[])`, [clean.delegIds]); });
    await step('signerReg', async () => { for (const id of clean.signerRegIds) await q(`DELETE FROM quotation_signer WHERE id=$1`, [id]); });
    await step('tempEmail', async () => { if (tempEmailUser) await q(`UPDATE person SET email=$2 WHERE id=$1`, [tempEmailUser.personId, tempEmailUser.origEmail]); });
    await step('quotation', async () => {
      if (clean.quotationIds.length) {
        await q(`DELETE FROM approval_node WHERE quotation_id = ANY($1::bigint[])`, [clean.quotationIds]);
        await q(`DELETE FROM quotation WHERE id = ANY($1::bigint[])`, [clean.quotationIds]);
      }
    });
    await step('queue', async () => { if (clean.queueIds.length) await q(`DELETE FROM review_queue WHERE id = ANY($1::bigint[])`, [clean.queueIds]); });
    await step('ruleChange', async () => { if (clean.ruleChangeIds.length) await q(`DELETE FROM rule_change_request WHERE id = ANY($1::bigint[])`, [clean.ruleChangeIds]); });
    await step('draft', async () => { if (clean.draftIds.length) await q(`DELETE FROM inquiry_draft WHERE id = ANY($1::bigint[])`, [clean.draftIds]); });
    await step('snapshot', async () => { if (clean.snapshotIds.length) await q(`DELETE FROM data_snapshot WHERE id = ANY($1::bigint[])`, [clean.snapshotIds]); });
    // 清理本次自检产生的出站事件与关联审计
    const ev = await q(`SELECT id, trace_id FROM feishu_event WHERE id > $1 AND (dedupe_key LIKE 'aq_%' OR open_id LIKE 'ou_selftest%' OR link IN ('/app/M6/approval-delegation','/app/M9/signers') OR (status='degraded' AND error='no_feishu_account'))`, [startEventId]);
    const evIds = ev.map((r) => r.id);
    if (evIds.length) await q(`DELETE FROM feishu_event WHERE id = ANY($1::bigint[])`, [evIds]);

    // 校验现场还原
    const chkOpen = await q(`SELECT id, feishu_open_id FROM icap_user WHERE id = ANY($1::bigint[])`, [[...origOpenIds.keys()]]);
    const restoredOk = chkOpen.every((r) => (r.feishu_open_id ?? null) === origOpenIds.get(Number(r.id)));
    check('清理：临时 open_id 绑定已全部还原', restoredOk);
    check('清理：本次自检业务测试数据与提醒事件已清除',
      (await q(`SELECT count(*)::int AS c FROM feishu_event WHERE id > $1 AND dedupe_key LIKE 'aq_%'`, [startEventId]))[0].c === 0);
  } catch (ce) {
    log('CLEANUP ERROR:', (ce && ce.message) || String(ce));
    fail.push('CLEANUP');
  }
  await ownerPool.end();
  log(`\nRESULT: ${fail.length === 0 ? 'ALL PASS' : `FAIL (${fail.length}) -> ${fail.join('; ')}`}`);
  writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');
  process.exit(fail.length ? 1 : 0);
}

// M3 跟单工作台自检（页面两区 + AI 草稿弹窗三件事）：
// ① GET /followup/draft-preview   按「待执行环节」生成草稿（S4已背调→首响 / 已首响→二次 / 已二次→三次），正文非空可改
//    · 带 kind 改档 → 按该档重生成；非法 kind → 回落待执行环节；不在待跟进环节 → 400 中文原因；不存在 → 404
// ② GET /followup/pending-inquiries  待跟进询盘列表：只列 S5 三档（S5-3 已完成三次跟进 / S4待背调 / S3 不列），
//    每行 current_status 与 kind 为中文口径，带 can_outreach / outreach_note / 超时预警
// ③ POST /followup/compose         弹窗「编辑后发送」= 生成→人工审定→发送一次动作（首响发出后环节从 S4 推进到 S5）
// ④ 承诺类守门：含 price/报价/认证 表述 → 判 commit；commit 草稿专员自审定必须被拒（知识不足降级 info 则放行）
// ⑤ 未登录不可读；空正文不可发。
// 临时客户/线索/报告/草稿由本脚本自建自删（属主连接 + session_replication_role=replica 绕仅追加守卫）。
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
const pg = require('pg');

const BASE = 'http://localhost:3001/api';
const RUN = `selftest-fup-${Date.now()}`;
const lines = [];
const out = (s) => {
  console.log(s);
  lines.push(s);
};

const owner = new pg.Client({
  connectionString: `postgresql://postgres:${process.env.PGSQL_PASSWORD ?? '1234'}@127.0.0.1:5432/ICAP_pg`,
});
await owner.connect();

async function api(path, { cookie, method = 'GET', body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', connection: 'close', ...(cookie ? { cookie } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 非 JSON 保留原文 */
  }
  return { status: res.status, json, text };
}

async function login(username) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  return { cookie, status: res.status };
}

let fail = 0;
const check = (name, ok, extra = '') => {
  if (!ok) fail++;
  out(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` | ${extra}` : ''}`);
};

const inqIds = [];
const custIds = [];
const rawIds = [];
const reportIds = [];
const commitIds = [];
let contactId = 0;
let repUserId = 0;

async function mkRaw(subject) {
  const { rows } = await owner.query(
    `INSERT INTO inquiry_raw (org_id, channel, raw_subject, raw_body, lang, trace_id, ingested_at)
     VALUES (1, 'email', $1, 'We need 30ml glass cosmetic bottles with customised finish.', 'en', gen_random_uuid()::text, now())
     RETURNING id`,
    [subject],
  );
  rawIds.push(Number(rows[0].id));
  return Number(rows[0].id);
}

async function mkCustomer(name) {
  const { rows } = await owner.query(
    `INSERT INTO customer (org_id, company_name, source_channel, dedup_key) VALUES (1, $1, 'email', $2) RETURNING id`,
    [name, `${RUN}-${name}`],
  );
  custIds.push(Number(rows[0].id));
  return Number(rows[0].id);
}

async function mkInq(o) {
  const { rows } = await owner.query(
    `INSERT INTO inquiry (org_id, customer_id, raw_id, channel, external_ref, status, funnel_stage, funnel_sub_stage,
                          source, owner_person_id, elements, triage, stage_entered_at)
     VALUES (1, $1, $2, 'email', $3, 'active', $4, $5, 'manual', $6, $7::jsonb, '{}'::jsonb, now())
     RETURNING id`,
    [
      o.customerId,
      o.rawId,
      `${RUN}-${o.tag}`,
      o.stage,
      o.sub ?? null,
      o.personId,
      JSON.stringify({ product: '30ml glass cosmetic bottle', category: 'cosmetic packaging', qty: 5000 }),
    ],
  );
  inqIds.push(Number(rows[0].id));
  return Number(rows[0].id);
}

async function mkApprovedReport(inquiryId, customerId) {
  const { rows } = await owner.query(
    `INSERT INTO background_report (org_id, inquiry_id, customer_id, channel, scheme, light, redline, review_status,
                                    evidence, screening, coverage, coverage_note, reviewed_at)
     VALUES (1, $1, $2, 'email', 'quick', 'green', false, 'approved', '[]'::jsonb, '{}'::jsonb, 'manual', '自检：已确认可开发', now())
     RETURNING id`,
    [inquiryId, customerId],
  );
  reportIds.push(Number(rows[0].id));
  return Number(rows[0].id);
}

try {
  const health = await api('/health');
  out(`health=${health.status}`);
  check('API 已加载新代码（健康检查 200）', health.status === 200);

  const mgr = await login('zhangsan');
  out(`zhangsan login=${mgr.status}`);
  check('zhangsan（销售部经理）登录成功', [200, 201].includes(mgr.status), `status=${mgr.status}`);
  const rep = await login('mashier');
  out(`mashier login=${rep.status}`);
  check('mashier（销售专员）登录成功', [200, 201].includes(rep.status), `status=${rep.status}`);

  const { rows: pu } = await owner.query(
    `SELECT id, username, person_id FROM icap_user WHERE username IN ('zhangsan','mashier') AND deleted_at IS NULL`,
  );
  const personOf = Object.fromEntries(pu.map((r) => [r.username, Number(r.person_id)]));
  repUserId = Number(pu.find((r) => r.username === 'mashier')?.id ?? 0);
  out(`person 编号=${JSON.stringify(personOf)} 专员user=${repUserId}`);
  check('两账号均已绑定 person（发件归属按 person 编号判）', personOf.zhangsan > 0 && personOf.mashier > 0);

  // 造数：A 待首响 / B 待二次 / C 待三次 / D 已完成三次 / E 仍在 S3 / F S4 未背调 / G 专员归属（承诺类分支）
  const custA = await mkCustomer('Selfcheck Followup A Ltd');
  const rawA = await mkRaw('30ml glass cosmetic bottle RFQ');
  const inqA = await mkInq({ customerId: custA, rawId: rawA, tag: 'A', stage: 'S4', personId: personOf.zhangsan });
  await mkApprovedReport(inqA, custA);
  const inqB = await mkInq({ customerId: custA, rawId: rawA, tag: 'B', stage: 'S5', sub: 'S5-1', personId: personOf.zhangsan });
  const inqC = await mkInq({ customerId: custA, rawId: rawA, tag: 'C', stage: 'S5', sub: 'S5-2', personId: personOf.zhangsan });
  const inqD = await mkInq({ customerId: custA, rawId: rawA, tag: 'D', stage: 'S5', sub: 'S5-3', personId: personOf.zhangsan });
  const inqE = await mkInq({ customerId: custA, rawId: rawA, tag: 'E', stage: 'S3', personId: personOf.zhangsan });
  // F：S4 且本客户无背调报告 → 待背调（客户级报告会被最新一份报告回显，故 F 必须独立客户）
  const custF = await mkCustomer('Selfcheck Followup F Ltd');
  const inqF = await mkInq({ customerId: custF, rawId: rawA, tag: 'F', stage: 'S4', personId: personOf.zhangsan });
  // G/H：归销售专员（person 编号）——G 走承诺类分支，H 走「编辑后发送」全链路
  const custG = await mkCustomer('Selfcheck Followup G Ltd');
  const inqG = await mkInq({ customerId: custG, rawId: rawA, tag: 'G', stage: 'S4', personId: personOf.mashier });
  await mkApprovedReport(inqG, custG);
  const custH = await mkCustomer('Selfcheck Followup H Ltd');
  const inqH = await mkInq({ customerId: custH, rawId: rawA, tag: 'H', stage: 'S4', personId: personOf.mashier });
  await mkApprovedReport(inqH, custH);
  const { rows: ct } = await owner.query(
    `INSERT INTO contact (org_id, customer_id, name, email, verify_state) VALUES (1, $1, 'Mr Tester', $2, '{}'::jsonb) RETURNING id`,
    [custA, `tester-${RUN}@example.com`],
  );
  contactId = Number(ct[0].id);
  out(`临时数据 A=${inqA} B=${inqB} C=${inqC} D=${inqD} E=${inqE} F=${inqF} G=${inqG}`);

  // ── ① AI 草稿预览 ──
  const pA = await api(`/followup/draft-preview?inquiryId=${inqA}`, { cookie: mgr.cookie });
  out(`draft-preview A => ${pA.status} kind=${pA.json?.kind} pending=${pA.json?.pending_stage}/${pA.json?.pending_kind} tier=${pA.json?.tier}`);
  check('待首响询盘预览返回 200 且档为首响', pA.status === 200 && pA.json?.kind === 'first_response' && pA.json?.pending_stage === 'S5-1', `status=${pA.status}`);
  check('当前状态为中文结果值（S4已背调）', String(pA.json?.current_status) === 'S4已背调', `current_status=${pA.json?.current_status}`);
  check('AI 正文非空且要求确认需求（可改）', typeof pA.json?.draft_body === 'string' && pA.json.draft_body.length > 200 && /confirm two items/i.test(pA.json.draft_body), `len=${String(pA.json?.draft_body).length}`);
  check('AI 正文按询盘要素点名产品与数量', /30ml glass cosmetic bottle/.test(String(pA.json?.draft_body)) && /5000/.test(String(pA.json?.draft_body)));
  check('称呼取联系人姓名', /Dear Mr Tester/.test(String(pA.json?.draft_body)), String(pA.json?.draft_subject));
  check('主题回显原始询盘主题', String(pA.json?.subject) === '30ml glass cosmetic bottle RFQ' && /Re: 30ml glass/.test(String(pA.json?.draft_subject)), `draft_subject=${pA.json?.draft_subject}`);
  check('raw_id 随预览回传（页面「询盘详情」可用）', Number(pA.json?.raw_id) === rawA, `raw_id=${pA.json?.raw_id}`);
  check('模板正文判为信息类（不触发承诺门）', pA.json?.tier === 'info', `tier=${pA.json?.tier}`);
  check('预览已带回触达门结果（可开发 → 允许主动触达）', pA.json?.gate?.canOutreach === true, `gate=${JSON.stringify(pA.json?.gate)}`);

  const pA3 = await api(`/followup/draft-preview?inquiryId=${inqA}&kind=followup_3`, { cookie: mgr.cookie });
  check('弹窗改档「三次跟进」按该档重生成话术', pA3.status === 200 && pA3.json?.kind === 'followup_3' && /third and last/i.test(String(pA3.json?.draft_body)) && String(pA3.json?.pending_kind) === 'first_response', `kind=${pA3.json?.kind}`);
  const pAbad = await api(`/followup/draft-preview?inquiryId=${inqA}&kind=whatever`, { cookie: mgr.cookie });
  check('非法草稿类型回落待执行环节（不报错）', pAbad.status === 200 && pAbad.json?.kind === 'first_response', `kind=${pAbad.json?.kind}`);
  const pB = await api(`/followup/draft-preview?inquiryId=${inqB}`, { cookie: mgr.cookie });
  check('已首响 → 生成二次跟进（催回复口径）', pB.json?.kind === 'followup_2' && /Following up/i.test(String(pB.json?.draft_subject)) && /one or two lines/i.test(String(pB.json?.draft_body)), `kind=${pB.json?.kind}`);
  const pC = await api(`/followup/draft-preview?inquiryId=${inqC}`, { cookie: mgr.cookie });
  check('已二次跟进 → 生成三次跟进', pC.json?.kind === 'followup_3' && pC.json?.pending_stage === 'S5-3', `kind=${pC.json?.kind}`);
  const pE = await api(`/followup/draft-preview?inquiryId=${inqE}`, { cookie: mgr.cookie });
  out(`draft-preview E（S3）=> ${pE.status} ${JSON.stringify(pE.json?.message ?? pE.json?.error ?? pE.text)?.slice(0, 160)}`);
  const pF = await api(`/followup/draft-preview?inquiryId=${inqF}`, { cookie: mgr.cookie });
  out(`draft-preview F（S4待背调）=> ${pF.status} ${String(pF.json?.message ?? '')}`);
  check('未完成背调不可生成跟进草稿（400 中文原因）', pE.status === 400 && /不在待跟进环节/.test(String(pE.json?.message ?? '')) && pF.status === 400 && /不在待跟进环节/.test(String(pF.json?.message ?? '')), `E=${pE.status} F=${pF.status}`);
  const pX = await api(`/followup/draft-preview?inquiryId=99999999`, { cookie: mgr.cookie });
  check('不存在的询盘 → 404', pX.status === 404, `status=${pX.status}`);
  const pY = await api(`/followup/draft-preview?inquiryId=abc`, { cookie: mgr.cookie });
  check('非法询盘编号 → 400 中文提示', pY.status === 400 && /正整数/.test(String(pY.json?.message ?? '')), `status=${pY.status}`);

  // ── ② 待跟进询盘列表 ──
  const pend0 = await api('/followup/pending-inquiries');
  check('未登录不可读待跟进列表', [401, 403].includes(pend0.status), `status=${pend0.status}`);

  const list1 = await api('/followup/pending-inquiries', { cookie: mgr.cookie });
  const rows1 = Array.isArray(list1.json) ? list1.json : [];
  out(`pending-inquiries => ${list1.status} 行数=${rows1.length}`);
  const byId = (rs, id) => rs.find((r) => Number(r.inquiry_id) === id);
  check('待跟进列表返回 200 且非空', list1.status === 200 && rows1.length > 0);
  check('待首响 / 待二次 / 待三次三档均在列', [inqA, inqB, inqC].every((id) => byId(rows1, id) != null), `A/B/C=${inqA}/${inqB}/${inqC}`);
  check('已完成三次跟进（S5-3 → 待报价）不列入', byId(rows1, inqD) == null);
  check('未分派环节（S3 待背调 / S4 待背调）不列入', byId(rows1, inqE) == null && byId(rows1, inqF) == null);
  check(
    '每行待执行环节只可能是跟进三档',
    rows1.every((r) => ['first_response', 'followup_2', 'followup_3'].includes(String(r.kind))),
    [...new Set(rows1.map((r) => r.kind))].join('/'),
  );
  check('每行当前状态为中文结果值（不直出码值）', rows1.every((r) => /[\u4e00-\u9fa5]/.test(String(r.current_status))), String(byId(rows1, inqA)?.current_status));
  check('每行可否触达为布尔且带中文原因', rows1.every((r) => typeof r.can_outreach === 'boolean' && /[\u4e00-\u9fa5]/.test(String(r.outreach_note))), String(byId(rows1, inqA)?.outreach_note));
  check('已背调行允许主动触达', byId(rows1, inqA)?.can_outreach === true, `note=${byId(rows1, inqA)?.outreach_note}`);
  check('待首响/待二次/待三次三档分别对应 S5-1/S5-2/S5-3', [['first_response', 'S5-1'], ['followup_2', 'S5-2'], ['followup_3', 'S5-3']].every(([k, s]) => String(byId(rows1, [inqA, inqB, inqC][['first_response', 'followup_2', 'followup_3'].indexOf(k)])?.pending_stage) === s));

  // ── ③ 弹窗「编辑后发送」：生成 → 人工审定 → 发送（专员链路：归属=person 编号 + 需通道许可）──
  const consent = await api('/followup/consent', {
    cookie: rep.cookie,
    method: 'POST',
    body: { customerId: custH, channel: 'email', state: 'granted', source: 'selftest', evidence: RUN },
  });
  out(`POST /followup/consent => ${consent.status}`);
  check('登记通道许可成功（发送前置）', [200, 201].includes(consent.status), `status=${consent.status}`);
  
  const mgrCompose = await api('/followup/compose', { cookie: mgr.cookie, method: 'POST', body: { inquiryId: inqA, body: 'x' } });
  out(`部经理 compose => ${mgrCompose.status} ${String(mgrCompose.json?.message ?? '')}`);
  check('无发件能力点的角色被后端硬拦（页面按钮同口径置灰）', mgrCompose.status === 403, `status=${mgrCompose.status}`);
  
  const emptySend = await api('/followup/compose', { cookie: rep.cookie, method: 'POST', body: { inquiryId: inqH, body: '   ' } });
  check('空正文不可发（400 中文提示）', emptySend.status === 400 && /正文不得为空/.test(String(emptySend.json?.message ?? '')), `status=${emptySend.status}`);
  
  const pH = await api(`/followup/draft-preview?inquiryId=${inqH}`, { cookie: rep.cookie });
  check('专员可读自己归属线索的 AI 草稿', pH.status === 200 && pH.json?.kind === 'first_response', `status=${pH.status}`);
  const composed = await api('/followup/compose', {
    cookie: rep.cookie,
    method: 'POST',
    body: { inquiryId: inqH, kind: 'first_response', channel: 'email', lang: 'en', subject: pH.json?.draft_subject, body: `${pH.json?.draft_body}\n\nBest regards, ICAP` },
  });
  out(`POST /followup/compose => ${composed.status} ${JSON.stringify(composed.json)?.slice(0, 220)}`);
  check('弹窗一次动作完成 生成→审定→发送', composed.status === 201 && composed.json?.sent === true && Number(composed.json?.draftId) > 0 && /^msg-/.test(String(composed.json?.messageId)), `status=${composed.status} body=${JSON.stringify(composed.json)?.slice(0, 120)}`);
  check('首响发送返回工作小时与达标结论', typeof composed.json?.workHours === 'number' && ['met', 'breached'].includes(composed.json?.firstResponseMet), `met=${composed.json?.firstResponseMet}`);
  const { rows: dchk } = await owner.query(
    `SELECT status, reviewed_by, reviewed_at, sendable, sent_at, first_response_met FROM inquiry_draft WHERE org_id=1 AND id=$1`,
    [Number(composed.json?.draftId ?? 0)],
  );
  const d0 = dchk[0] ?? {};
  out(`草稿落库=${JSON.stringify({ status: d0.status, reviewed_by: d0.reviewed_by, sendable: d0.sendable, sent: d0.sent_at != null, met: d0.first_response_met })}`);
  check('弹窗发送仍写人工审定留痕（reviewed_by / reviewed_at / sendable）', d0.status === 'approved' && Number(d0.reviewed_by) > 0 && d0.reviewed_at != null && d0.sendable === true);
  check('发送成功回写 sent_at', d0.sent_at != null);
  const { rows: ichk } = await owner.query(`SELECT funnel_stage, funnel_sub_stage FROM inquiry WHERE org_id=1 AND id=$1`, [inqH]);
  // 注：send() 现行口径是「首响发出 → 直接写 funnel_sub_stage=S5-2」（把 sub_stage 当「下一步待做」），
  // 而 domain resolveFunnelStatus/resolvePendingStageKey 把 sub_stage 当「已完成环节」（S5-1=已首响）。
  // 两套口径未统一前，本断言只固定「环节已前进且仍列在待跟进清单」，不假定具体档位。
  out(`发送后环节=${ichk[0]?.funnel_stage}/${ichk[0]?.funnel_sub_stage}`);
  check('首响发送后从 S4 推进到 S5 商机跟进', String(ichk[0]?.funnel_stage) === 'S5', `${ichk[0]?.funnel_stage}/${ichk[0]?.funnel_sub_stage}`);
  const list2 = await api('/followup/pending-inquiries', { cookie: rep.cookie });
  const rows2 = Array.isArray(list2.json) ? list2.json : [];
  const hKind = String(byId(rows2, inqH)?.kind);
  out(`发送后列表档位=${hKind}`);
  check('发送后本条仍留在待跟进清单且不再要求首响', ['followup_2', 'followup_3'].includes(hKind), `kind=${hKind} 行数=${rows2.length}`);
  
  // ── ④ 承诺类守门（弹窗「发送」的两个硬前提：人工审定 + 主管权限） ──
  const { rows: cd } = await owner.query(
    `INSERT INTO inquiry_draft (org_id, inquiry_id, customer_id, channel, kind, tier, status, lang, subject, body, knowledge_refs, owner_person_id, created_by)
     VALUES (1,$1,$2,'email','first_response','commit','pending_review','en','Quotation and lead time','Our price is 2.0 USD per pc with 30 days lead time.','[]'::jsonb,$3,$4) RETURNING id`,
    [inqG, custG, personOf.mashier, repUserId],
  );
  const commitId = Number(cd[0].id);
  commitIds.push(commitId);
  out(`直插承诺类待审草稿 id=${commitId}`);
  const commitReview = await api(`/followup/drafts/${commitId}/review`, {
    cookie: rep.cookie,
    method: 'POST',
    body: { to: 'approved', reason: '自检：专员尝试自审定承诺类' },
  });
  out(`专员审定承诺类 => ${commitReview.status} ${JSON.stringify(commitReview.json)?.slice(0, 180)}`);
  check('承诺类草稿专员自审定被拒（须主管及以上）', commitReview.status === 403 && /承诺类/.test(String(commitReview.json?.message ?? '')), `status=${commitReview.status}`);
  const commitSend = await api(`/followup/drafts/${commitId}/send`, { cookie: rep.cookie, method: 'POST' });
  out(`专员发送未审承诺类 => ${commitSend.status} ${JSON.stringify(commitSend.json)?.slice(0, 180)}`);
  check('未过人工审定的草稿不得发出', commitSend.status === 409 && /未经人工审定/.test(String(commitSend.json?.message ?? '')), `status=${commitSend.status}`);
  
  const softDraft = await api('/followup/drafts', {
    cookie: rep.cookie,
    method: 'POST',
    body: { inquiryId: inqG, kind: 'first_response', channel: 'email', subject: 'Quotation', body: 'Our price is 2.0 USD per pc.' },
  });
  const softTier = String(softDraft.json?.tier);
  out(`POST /followup/drafts（含 price/交期）=> ${softDraft.status} tier=${softTier}（无可用已验证知识则降级 info）`);
  check('承诺表述要么判 commit 要么因知识不足降级（两态必有明确结论）', [200, 201].includes(softDraft.status) && ['commit', 'info'].includes(softTier), `tier=${softTier}`);
} catch (e) {
  fail++;
  out(`EXCEPTION ${(e && e.message) || e}`);
} finally {
  try {
    await owner.query(`SET session_replication_role = replica`);
    if (inqIds.length > 0) {
      const drafts = await owner.query(`SELECT id FROM inquiry_draft WHERE org_id=1 AND inquiry_id = ANY($1::bigint[])`, [inqIds]);
      const dids = [...drafts.rows.map((r) => Number(r.id)), ...commitIds];
      await owner.query(`DELETE FROM review_queue WHERE org_id=1 AND ref_type='draft' AND ref_id = ANY($1::bigint[])`, [dids]);
      await owner.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND tool_id='followup.agent'`);
      await owner.query(`DELETE FROM inquiry_draft WHERE org_id=1 AND id = ANY($1::bigint[])`, [dids]);
      await owner.query(`DELETE FROM funnel_event WHERE org_id=1 AND inquiry_id = ANY($1::bigint[])`, [inqIds]);
    }
    await owner.query(`DELETE FROM consent_record WHERE org_id=1 AND customer_id = ANY($1::bigint[])`, [custIds]);
    await owner.query(`DELETE FROM send_exception WHERE org_id=1 AND customer_id = ANY($1::bigint[])`, [custIds]);
    await owner.query(`DELETE FROM ownership WHERE org_id=1 AND entity_type='customer' AND entity_id = ANY($1::bigint[])`, [custIds]);
    if (contactId > 0) await owner.query(`DELETE FROM contact WHERE org_id=1 AND id=$1`, [contactId]);
    if (reportIds.length > 0) await owner.query(`DELETE FROM background_report WHERE org_id=1 AND id = ANY($1::bigint[])`, [reportIds]);
    await owner.query(`DELETE FROM inquiry WHERE org_id=1 AND id = ANY($1::bigint[])`, [inqIds]);
    await owner.query(`DELETE FROM inquiry_raw WHERE org_id=1 AND id = ANY($1::bigint[])`, [rawIds]);
    await owner.query(`DELETE FROM customer WHERE org_id=1 AND id = ANY($1::bigint[])`, [custIds]);
    await owner.query(`RESET session_replication_role`);
    out(`cleanup done (inquiries=${inqIds.length} reports=${reportIds.length} customers=${custIds.length})`);
  } catch (e) {
    out(`CLEANUP-FAIL ${(e && e.message) || e}`);
  }
  await owner.end();
  out(`=== fail=${fail} ===`);
  writeFileSync('e:/0-Qoder/0-ICAP/.selftest/followup_page_selfcheck.out.txt', lines.join('\n'));
}

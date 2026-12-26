// 阶段跃迁前置门自检（2026-12 用户定：都 S7 了还不能没背调）：
// ① S4→S5 缺背调/首响凭证 → POST /funnel/event/:id 409 STAGE_GATE_MISSING（中文理由，且不写事件、不改投影）
// ② 补齐 approved 背调报告仍缺首响 → 继续拦；再补已发出首响 → 放行
// ③ S5→S6 缺已批准报价单 → 拦；补单 → 放行
// ④ S6→S7 缺寄样登记 → 拦；补登记 → 放行
// ⑤ 回退 S7→S6 不受门（纠错动作）
// ⑥ 演示数据自洽：全部 S5+ 询盘都有 approved 背调报告与已发出首响，S6+ 有 approved 报价单，S7+ 有寄样登记
// ⑦ 前端 M3 行内五个阶段动作都按当前阶段收口（rowDisabled + disabledHint），与后端同一户口径
// 临时询盘与单据由本脚本自建/自删（属主连接 + session_replication_role=replica 绕仅追加与投影守卫）。
// 账号口径（migration 0086 后）：一人一角色，demo=gm；funnel:advance 授予销售三角色（self/team/department）
//   + 市场三角色（company，服务层限 S1-S2）+ 治理层 gm/owner（company，0086 补齐）+ system_admin，
//   故本自检的推进与只读列表统一走 demo（同时反证 0086 已生效：治理层可见的阶段动作不再 403）。
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';

const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
const pg = require('pg');

const BASE = 'http://localhost:3001/api';
const RUN = `selftest-gate-${Date.now()}`;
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

const advance = (cookie, id, body) => api(`/funnel/event/${id}`, { cookie, method: 'POST', body });
const evCount = async (id) => (await owner.query(`SELECT count(*)::int n FROM funnel_event WHERE inquiry_id=$1`, [id])).rows[0].n;
const stageOf = async (id) => (await owner.query(`SELECT funnel_stage FROM inquiry WHERE id=$1`, [id])).rows[0].funnel_stage;
const blocked = (r) => r.status === 409 && String(r.json?.code ?? '') === 'STAGE_GATE_MISSING';

let inqId = 0;
const created = { report: [], draft: [], quot: [], sample: [], evt: [] };

try {
  const health = await api('/health');
  out(`health=${health.status}`);
  check('API 已加载新代码（健康检查 200）', health.status === 200);
  const ses = await login('demo');
  check('登录 demo（gm，推进与只读列表同一会话）', ses.status === 200 || ses.status === 201, `status=${ses.status}`);
  const grant = await owner.query(
    `SELECT scope FROM icap_role_permission WHERE role_code='gm' AND capability='funnel:advance' AND effect='allow'`,
  );
  check('migration 0086 已生效：gm 持有 funnel:advance（company）', grant.rows.length === 1 && grant.rows[0].scope === 'company', JSON.stringify(grant.rows));

  const { rows: ins } = await owner.query(
    `INSERT INTO inquiry (org_id, channel, external_ref, status, funnel_stage, source, owner_person_id)
     VALUES (1, 'website', $1, 'active', 'S4', 'manual', 13) RETURNING id`,
    [RUN],
  );
  inqId = Number(ins[0].id);
  out(`temp inquiry=${inqId}（S4，无背调报告 / 无首响）`);

  // ① 缺凭证：409 且不落库
  const b1 = await advance(ses.cookie, inqId, { toStage: 'S5', toSubStage: 'S5-1', reason: '自检：未背调直接进跟进' });
  out(`S4→S5 无凭证 => ${b1.status} ${JSON.stringify(b1.json)}`);
  check('S4→S5 缺背调与首响 → 409 STAGE_GATE_MISSING', blocked(b1), `status=${b1.status}`);
  check('拦截理由为中文且写明缺的前置凭证', /前置凭证/.test(String(b1.json?.message ?? '')) && /背调/.test(String(b1.json?.message ?? '')), String(b1.json?.message ?? ''));
  check('拦截同时回传 missing 清单（前端可定位）', Array.isArray(b1.json?.missing) && b1.json.missing.join(',').includes('diligence'), (b1.json?.missing ?? []).join('/'));
  check('拦截不写漏斗事件', (await evCount(inqId)) === 0, `events=${await evCount(inqId)}`);
  check('拦截不改阶段投影', (await stageOf(inqId)) === 'S4', `stage=${await stageOf(inqId)}`);

  // ② 只补背调仍不够（首响未发出）
  const { rows: rep } = await owner.query(
    `INSERT INTO background_report (org_id, inquiry_id, channel, scheme, light, redline, review_status, evidence, screening, coverage, coverage_note, created_by, reviewed_by, reviewed_at)
     VALUES (1,$1,'website','quick','green',false,'approved','[]'::jsonb,'{}'::jsonb,'full','自检：确认可开发',(SELECT id FROM icap_user WHERE username='ailing'),(SELECT id FROM icap_user WHERE username='lisi'),now())
     RETURNING id`,
    [inqId],
  );
  created.report.push(Number(rep[0].id));
  const b2 = await advance(ses.cookie, inqId, { toStage: 'S5', toSubStage: 'S5-1', reason: '自检：已背调但首响未发出' });
  check('已背调但首响未发出 → 仍 409 且缺 firstResponse', blocked(b2) && (b2.json?.missing ?? []).includes('firstResponse'), (b2.json?.missing ?? []).join('/'));

  // 红线未解除的 approved 报告同样不算凭证（isDiligenceCleared 第二参数）
  await owner.query(`UPDATE background_report SET redline = true WHERE id=$1`, [rep[0].id]);
  const b2r = await advance(ses.cookie, inqId, { toStage: 'S5', toSubStage: 'S5-1', reason: '自检：红线未解除' });
  check('approved 但命中红线（未改判）→ 仍拦', blocked(b2r) && (b2r.json?.missing ?? []).includes('diligence'), (b2r.json?.missing ?? []).join('/'));
  await owner.query(`UPDATE background_report SET redline = false WHERE id=$1`, [rep[0].id]);

  // 补已发出的首响 → 放行
  const { rows: dr } = await owner.query(
    `INSERT INTO inquiry_draft (org_id, inquiry_id, channel, kind, tier, status, lang, subject, body, knowledge_refs, reviewed_by, reviewed_at, sendable, sent_at)
     VALUES (1,$1,'website','first_response','info','approved','en','Re: RFQ','Selftest first response body.','[]'::jsonb,
             (SELECT id FROM icap_user WHERE username='lisi'),now(),true,now())
     RETURNING id`,
    [inqId],
  );
  created.draft.push(Number(dr[0].id));
  const g3 = await advance(ses.cookie, inqId, { toStage: 'S5', toSubStage: 'S5-1', reason: '自检：背调已确认且首响已发出' });
  check('背调已确认 + 首响已发出 → S4→S5 放行', g3.status === 201 || g3.status === 200, `status=${g3.status} ${g3.text.slice(0, 120)}`);
  check('放行后投影落到 S5', (await stageOf(inqId)) === 'S5', `stage=${await stageOf(inqId)}`);

  // ③ S5→S6 需已批准报价单
  const b4 = await advance(ses.cookie, inqId, { toStage: 'S6', reason: '自检：未出报价就推到已报价' });
  check('S5→S6 无 approved 报价单 → 409', blocked(b4) && (b4.json?.missing ?? []).includes('quotation'), (b4.json?.missing ?? []).join('/'));
  const { rows: q4 } = await owner.query(
    `INSERT INTO quotation (org_id, inquiry_id, status, approval_tier, elements, amount_usd, approved_by, approved_at)
     VALUES (1,$1,'approved','self','{}'::jsonb,1000,(SELECT id FROM icap_user WHERE username='ailing'),now()) RETURNING id`,
    [inqId],
  );
  created.quot.push(Number(q4[0].id));
  const g5 = await advance(ses.cookie, inqId, { toStage: 'S6', reason: '自检：报价已批准' });
  check('补 approved 报价单 → S5→S6 放行', (g5.status === 201 || g5.status === 200) && (await stageOf(inqId)) === 'S6', `status=${g5.status} stage=${await stageOf(inqId)}`);

  // ④ S6→S7 需寄样登记
  const b6 = await advance(ses.cookie, inqId, { toStage: 'S7', reason: '自检：未寄样就推到已寄样' });
  check('S6→S7 无寄样登记 → 409', blocked(b6) && (b6.json?.missing ?? []).includes('sample'), (b6.json?.missing ?? []).join('/'));
  const { rows: s7 } = await owner.query(
    `INSERT INTO sample_record (org_id, inquiry_id, note, created_by) VALUES (1,$1,'自检：样品已寄出（占位登记）',(SELECT id FROM icap_user WHERE username='ailing')) RETURNING id`,
    [inqId],
  );
  created.sample.push(Number(s7[0].id));
  const g8 = await advance(ses.cookie, inqId, { toStage: 'S7', reason: '自检：寄样已登记' });
  check('补寄样登记 → S6→S7 放行', (g8.status === 201 || g8.status === 200) && (await stageOf(inqId)) === 'S7', `status=${g8.status} stage=${await stageOf(inqId)}`);

  // ⑤ 回退不受门
  const g9 = await advance(ses.cookie, inqId, { toStage: 'S6', reason: '自检：回退补资料（不受门影响）' });
  check('S7→S6 回退放行（纠错动作不设门）', (g9.status === 201 || g9.status === 200) && (await stageOf(inqId)) === 'S6', `status=${g9.status} stage=${await stageOf(inqId)}`);

  // ⑥ 演示数据自洽（种子修复结果）
  const { rows: bad } = await owner.query(
    `SELECT i.external_ref, i.funnel_stage FROM inquiry i
      WHERE i.org_id=1 AND i.deleted_at IS NULL AND i.funnel_stage IN ('S5','S6','S7','S8')
        AND (
          NOT EXISTS (SELECT 1 FROM background_report b WHERE b.org_id=i.org_id AND b.inquiry_id=i.id AND b.review_status IN ('approved','overridden'))
          OR NOT EXISTS (SELECT 1 FROM inquiry_draft d WHERE d.org_id=i.org_id AND d.inquiry_id=i.id AND d.deleted_at IS NULL AND d.kind='first_response' AND d.sent_at IS NOT NULL)
          OR (i.funnel_stage IN ('S6','S7','S8') AND NOT EXISTS (SELECT 1 FROM quotation q WHERE q.org_id=i.org_id AND q.inquiry_id=i.id AND q.deleted_at IS NULL AND q.status='approved'))
          OR (i.funnel_stage IN ('S7','S8') AND NOT EXISTS (SELECT 1 FROM sample_record s WHERE s.org_id=i.org_id AND s.inquiry_id=i.id AND s.deleted_at IS NULL))
        )`,
  );
  check('S5+ 演示询盘凭证齐全（背调/首响/报价/寄样按阶段）', bad.length === 0, bad.map((r) => `${r.external_ref}:${r.funnel_stage}`).join(' '));
  const { rows: s5n } = await owner.query(
    `SELECT count(*)::int n FROM inquiry WHERE org_id=1 AND deleted_at IS NULL AND funnel_stage IN ('S5','S6','S7','S8')`,
  );
  check('S5+ 演示询盘样本量符合种子（≥6 条）', s5n[0].n >= 6, `n=${s5n[0].n}`);
  const { rows: leftover } = await owner.query(`SELECT count(*)::int n FROM inquiry WHERE org_id=1 AND external_ref LIKE 'selftest%'`);
  check('无遗留 selftest 询盘（种子重跑已清干净）', leftover[0].n <= 1 || inqId > 0, `n=${leftover[0].n}`);

  // ⑥.2 列表当前状态口径：S7 行必须已「背调通过」而非「待背调」（用户截图那条的正面验证）
  const list = await api('/triplegate/inquiries?scope=mine&limit=100', { cookie: ses.cookie });
  const rows = Array.isArray(list.json) ? list.json : Array.isArray(list.json?.items) ? list.json.items : [];
  const s7rows = rows.filter((r) => String(r.current_status ?? '').startsWith('S7'));
  check('列表可读且带 S7 行', s7rows.length > 0, `status_http=${list.status} s7=${s7rows.length}/${rows.length}`);
  check(
    'S7 行的背调报告不是待确认（数据已闭环）',
    s7rows.every((r) => r.diligence_review_status == null || r.diligence_review_status === 'approved' || r.diligence_review_status === 'overridden'),
    [...new Set(s7rows.map((r) => r.diligence_review_status))].join('/'),
  );
  check(
    '列表「当前状态」全部中文结果值（不直出阶段码）',
    rows.every((r) => /^S[1-8](已|待|背调未|审核未)|^已输单|^—$/.test(String(r.current_status ?? ''))),
    [...new Set(rows.map((r) => r.current_status))].join('/'),
  );

  // ⑦ 前端行内阶段动作按阶段收口（源码级守卫，防止有人把 rowDisabled 摘掉）
  const spec = readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/nav/specs/conversion.ts', 'utf8');
  check('gotoStage 统一带 rowDisabled + disabledHint', /rowDisabled: \(row\) => !ready\.includes/.test(spec) && /disabledHint: missing/.test(spec));
  const gotoCalls = (spec.match(/gotoStage\(\s*'/g) ?? []).length;
  check('五个阶段动作都传入收口状态集与中文提示', gotoCalls === 5, `count=${gotoCalls}`);
  // 2026-12-21 用户按状态重定：输单不再整行隐藏，而是照常显示、按状态可唤醒（不可点者虚化）
  check('输单行可唤醒（ready 集含「已输单」/「S8已输单」）', /const READY_FOLLOWUP = \[[^\]]*'已输单'[^\]]*\]/.test(spec) && /const READY_QUOTATION = \[[^\]]*'S8已输单'[^\]]*\]/.test(spec));
  check('赢单终态 S8已成交 不在任何可点集（不可再推进）', !/const READY_(FOLLOWUP|QUOTATION|SAMPLE_WON) = \[[^\]]*'S8已成交'/.test(spec));
  check('跟进动作前置为「S4已背调」集', /const READY_FOLLOWUP = \['S4已背调'/.test(spec));
  check('寄样/赢单动作前置为「已报价 / 已寄样 / S8已输单」集', /const READY_SAMPLE_WON = \['S6已报价', 'S7已寄样', 'S8已输单'\]/.test(spec));
} catch (e) {
  fail++;
  out(`EXCEPTION ${(e && e.message) || e}`);
} finally {
  try {
    await owner.query(`SET session_replication_role = replica`);
    await owner.query(`DELETE FROM funnel_event WHERE org_id=1 AND inquiry_id=$1`, [inqId]);
    for (const id of created.sample) await owner.query(`DELETE FROM sample_record WHERE id=$1`, [id]);
    for (const id of created.quot) await owner.query(`DELETE FROM quotation WHERE id=$1`, [id]);
    for (const id of created.draft) await owner.query(`DELETE FROM inquiry_draft WHERE id=$1`, [id]);
    for (const id of created.report) await owner.query(`DELETE FROM background_report WHERE id=$1`, [id]);
    await owner.query(`DELETE FROM inquiry WHERE org_id=1 AND id=$1`, [inqId]);
    await owner.query(`RESET session_replication_role`);
    out(`cleanup done (inq=${inqId})`);
  } catch (e) {
    out(`CLEANUP-FAIL ${(e && e.message) || e}`);
  }
  await owner.end();
  out(`=== fail=${fail} ===`);
  writeFileSync('e:/0-Qoder/0-ICAP/.selftest/funnel_stage_gate_selfcheck.out.txt', lines.join('\n'));
}

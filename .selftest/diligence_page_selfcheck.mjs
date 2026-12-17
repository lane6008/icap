// M3 背调工作台新读接口自检（页面两区所需数据 + 渠道失败回传）：
// ① GET /diligence/by-inquiry/:id  未背调 → { report: null }；已背调 → 最新一份报告（含证据链/数据源快照）
// ② GET /diligence/reports         已背调询盘列表，每行带中文 diligence_status（待确认 / 已背调 / 已改判 / 红线待处理）
// ③ POST /diligence/run            回传 sourceSkips（选定但未能采用的数据源）→ 页面据此列「失败渠道」并可单独重试
// ④ POST /diligence/:id/review     确认通过后 diligence_status 转「已背调」
// ⑤ POST /diligence/gate           端点仍在（入口已迁到「跟单」页，接口不动）
// 临时询盘与报告由本脚本自建/自删（属主连接 + session_replication_role=replica 绕仅追加守卫）。
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
const pg = require('pg');

const BASE = 'http://localhost:3001/api';
const RUN = `selftest-dpage-${Date.now()}`;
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

let inqId = 0;
let reportId = 0;

try {
  const health = await api('/health');
  out(`health=${health.status}`);
  check('API 已加载新代码（健康检查 200）', health.status === 200);

  const { rows: ir } = await owner.query(
    `INSERT INTO inquiry (org_id, channel, external_ref, status, funnel_stage, source)
     VALUES (1, 'website', $1, 'active', 'S4', 'manual') RETURNING id`,
    [RUN],
  );
  inqId = Number(ir[0].id);
  out(`临时询盘 id=${inqId}`);

  const ses = await login('zhangsan');
  out(`zhangsan login=${ses.status}`);
  check('zhangsan 登录成功', ses.status === 200 || ses.status === 201, `status=${ses.status}`);

  // ① 未背调 → report: null
  const before = await api(`/diligence/by-inquiry/${inqId}`, { cookie: ses.cookie });
  out(`GET /diligence/by-inquiry/${inqId}（未背调）=> ${before.status} ${JSON.stringify(before.json)}`);
  check('未背调返回 200 且 report=null（不报错）', before.status === 200 && before.json && before.json.report === null);

  // ③ 发起背调：混入一个不存在的源，验证失败渠道回传
  const sources = await api('/ingest/sources/scenario/background_check', { cookie: ses.cookie });
  const list = Array.isArray(sources.json) ? sources.json : [];
  const firstId = list.length > 0 ? Number(list[0].id) : null;
  out(`可用背调数据源 ${list.length} 个，首个=${firstId ?? '无'}`);
  const sourceIds = firstId ? [firstId, 999999] : [999999];
  const run = await api('/diligence/run', {
    cookie: ses.cookie,
    method: 'POST',
    body: { inquiryId: inqId, channel: 'website', isNewCustomer: true, sourceIds },
  });
  out(`POST /diligence/run => ${run.status}`);
  check('发起背调成功并返回报告编号', run.status === 201 && Number(run.json?.id) > 0, `status=${run.status} id=${run.json?.id}`);
  reportId = Number(run.json?.id ?? 0);
  const skips = Array.isArray(run.json?.sourceSkips) ? run.json.sourceSkips : [];
  out(`sourceSkips=${JSON.stringify(skips)}`);
  check('失败渠道随报告回传（不存在的源）', skips.some((s) => Number(s.id) === 999999 && /不存在/.test(String(s.reason))), `skips=${JSON.stringify(skips)}`);
  if (firstId) {
    check('成功渠道仍写入报告快照', Array.isArray(run.json?.sources) && run.json.sources.some((s) => Number(s.id) === firstId), `sources=${(run.json?.sources ?? []).map((s) => s.id).join('/')}`);
  }
  check('新报告初始状态为待确认（pending）', run.json?.reviewStatus === 'pending', `reviewStatus=${run.json?.reviewStatus}`);

  // ① 已背调 → 回显报告
  const after = await api(`/diligence/by-inquiry/${inqId}`, { cookie: ses.cookie });
  const rep = after.json?.report;
  out(`GET /diligence/by-inquiry/${inqId}（已背调）=> ${after.status} light=${rep?.light} review_status=${rep?.review_status}`);
  check('已背调回显最新报告', after.status === 200 && rep != null && Number(rep.id) === reportId);
  check('报告含证据链与数据源快照', Array.isArray(rep?.evidence) && rep.evidence.length === 8 && Array.isArray(rep?.sources), `evidence=${(rep?.evidence ?? []).length}`);

  // ② 已背调列表含该行，且背调状态为中文
  const rlist = await api('/diligence/reports', { cookie: ses.cookie });
  const rows = Array.isArray(rlist.json) ? rlist.json : [];
  out(`GET /diligence/reports => ${rlist.status} 行数=${rows.length}`);
  check('已背调列表返回 200 且非空', rlist.status === 200 && rows.length > 0);
  const mine = rows.find((r) => Number(r.inquiry_id) === inqId);
  out(`本条行=${JSON.stringify(mine)}`);
  check('列表含本条临时询盘', mine != null, `inquiry_id=${inqId}`);
  check('未确认时背调状态为「待确认」或「红线待处理」', ['待确认', '红线待处理'].includes(String(mine?.diligence_status)), `diligence_status=${mine?.diligence_status}`);
  check('列表行带报告编号与灯色', Number(mine?.report_id) === reportId && typeof mine?.light === 'string', `light=${mine?.light}`);
  check(
    '全表背调状态均为中文（不直出码值）',
    rows.every((r) => ['待确认', '已背调', '已改判', '红线待处理'].includes(String(r.diligence_status))),
    [...new Set(rows.map((r) => r.diligence_status))].join('/'),
  );
  check('列表只含有背调报告的询盘', rows.every((r) => Number(r.report_id) > 0), `rows=${rows.length}`);

  // ④ 审核：红线须改判，非红线可直接确认通过 → 背调状态转「已背调」
  const redline = rep?.redline === true;
  const review = await api(`/diligence/${reportId}/review`, {
    cookie: ses.cookie,
    method: 'POST',
    body: redline ? { to: 'overridden', reason: '自检：人工核对为同名误命中' } : { to: 'approved', reason: '自检：证据齐备，确认可开发' },
  });
  out(`POST /diligence/${reportId}/review（${redline ? 'overridden' : 'approved'}）=> ${review.status}`);
  check('审核提交成功', review.status === 201 || review.status === 200, `status=${review.status}`);
  const rlist2 = await api('/diligence/reports', { cookie: ses.cookie });
  const rows2 = Array.isArray(rlist2.json) ? rlist2.json : [];
  const mine2 = rows2.find((r) => Number(r.inquiry_id) === inqId);
  const expectStatus = redline ? '已改判' : '已背调';
  check(`审核后背调状态转「${expectStatus}」`, String(mine2?.diligence_status) === expectStatus, `diligence_status=${mine2?.diligence_status}`);
  const focus2 = await api(`/diligence/by-inquiry/${inqId}`, { cookie: ses.cookie });
  check('上区回显同步到最新状态', String(focus2.json?.report?.review_status) === (redline ? 'overridden' : 'approved'), `review_status=${focus2.json?.report?.review_status}`);

  // ⑤ 触达门端点仍可用（入口迁到「跟单」页，接口不变）
  const gate = await api('/diligence/gate', { cookie: ses.cookie, method: 'POST', body: { inquiryId: inqId } });
  out(`POST /diligence/gate => ${gate.status} ${JSON.stringify(gate.json)}`);
  check('触达门端点仍可用', [200, 201].includes(gate.status) && typeof gate.json?.canOutreach === 'boolean', `canOutreach=${gate.json?.canOutreach}`);
} catch (e) {
  fail++;
  out(`EXCEPTION ${(e && e.message) || e}`);
} finally {
  try {
    await owner.query(`SET session_replication_role = replica`);
    if (reportId > 0) {
      await owner.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND tool_id='diligence.agent' AND output_ref=$1`, [String(reportId)]);
      await owner.query(`DELETE FROM review_queue WHERE org_id=1 AND queue_type='diligence_review' AND ref_id=$1`, [inqId]);
      await owner.query(`DELETE FROM background_report WHERE org_id=1 AND id=$1`, [reportId]);
    }
    await owner.query(`DELETE FROM inquiry WHERE org_id=1 AND id=$1`, [inqId]);
    await owner.query(`RESET session_replication_role`);
    out(`cleanup done (inq=${inqId} report=${reportId})`);
  } catch (e) {
    out(`CLEANUP-FAIL ${(e && e.message) || e}`);
  }
  await owner.end();
  out(`=== fail=${fail} ===`);
  writeFileSync('e:/0-Qoder/0-ICAP/.selftest/diligence_page_selfcheck.out.txt', lines.join('\n'));
}

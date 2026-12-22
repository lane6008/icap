// M6-04-01 取消 → 背调方案/数据源/红线清单迁入 M3 发起背调表单，并真正接入执行链 —— 端到端自检。
// 断言：
//   1) POST /diligence/run 带 plan/dataSources/redlineList → 报告 scheme 采用 plan、三项回显、并落库；
//   2) redlineList 决定名单筛查范围：同一目的国 nowhere（FATF_BLACK=high_risk_country）
//      sanction_full 命中（触发深调），sanction_basic 排除（回落快调）；
//   3) 三项缺省 → 向后兼容（plan=null、dataSources=[]、redlineList=null）；
//   4) M6-04-01 后端下线：GET /compliance/rules 不再返回 diligence 段；POST /compliance/rules/diligence → 404。
// 自清理：删除本次新建的 background_report / agent_audit_event / review_queue，恢复演示基线（无需重跑 seed）。
// 输出落盘：node diligence_plan_selfcheck.mjs > diligence_plan_selfcheck.out.txt 2>&1
import { readFileSync, writeFileSync } from 'node:fs';

const OUT = 'e:/0-Qoder/0-ICAP/.selftest/diligence_plan_selfcheck.out.txt';
const lines = [];
const log = (...a) => {
  const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
  lines.push(s);
  console.log(s);
};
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
    headers: { 'content-type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  if (!r.ok) throw new Error(`login ${username} failed: ${r.status}`);
  return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}
const cookie = await signIn('admin');
const calls = [];
async function api(method, path, body) {
  let lastErr;
  for (let i = 0; i < 3; i += 1) {
    try {
      const r = await fetch(`${BASE}${path}`, {
        method,
        headers: { 'content-type': 'application/json', cookie, connection: 'close' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await r.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        /* ignore */
      }
      calls.push(`${method} ${path} -> ${r.status}`);
      return { status: r.status, json, text };
    } catch (e) {
      lastErr = e;
      await new Promise((res) => setTimeout(res, 400));
    }
  }
  throw lastErr;
}
const fail = [];
const check = (name, ok, detail) => {
  if (!ok) fail.push(name);
  log(`   [${ok ? 'OK' : 'XX'}] ${name}${detail ? ` :: ${detail}` : ''}`);
};
const madeReports = [];

// 目标线索：取一条既有背调报告的 inquiry/customer 复用（仅读，不改基线）
const target = (
  await ownerPool.query(
    `SELECT b.inquiry_id, b.customer_id, c.company_name
       FROM background_report b JOIN customer c ON c.id=b.customer_id AND c.org_id=1
      WHERE b.org_id=1 AND b.customer_id IS NOT NULL ORDER BY b.id DESC LIMIT 1`,
  )
).rows[0];
if (!target) throw new Error('无可用目标线索（请先载入演示数据）');
log('== 目标 ==', 'inquiry=', target.inquiry_id, 'customer=', target.customer_id, 'company=', target.company_name);

// ---------- 1) plan=deep 覆盖 scheme + 三项回显 + 落库 ----------
log('\n== 1) POST /diligence/run（plan=deep, dataSources=[域名注册,工商注册], redlineList=sanction_full） ==');
const run1 = await api('POST', '/diligence/run', {
  inquiryId: Number(target.inquiry_id),
  customerId: Number(target.customer_id),
  company: { name: target.company_name, domain: 'plan-selfcheck-a.example.com' },
  isNewCustomer: false,
  sourceIds: [],
  plan: 'deep',
  dataSources: ['domain_registry', 'business_registration'],
  redlineList: 'sanction_full',
});
log('   ->', run1.status);
if (run1.status >= 400) throw new Error(`run1 failed: ${run1.status} ${run1.text}`);
const r1 = run1.json;
madeReports.push(r1.id);
log('   scheme=', r1.scheme, ' plan=', r1.plan, ' dataSources=', r1.dataSources, ' redlineList=', r1.redlineList);
check('plan=deep 使 scheme=deep', r1.scheme === 'deep', r1.scheme);
check('回显 plan=deep', r1.plan === 'deep');
check('回显 dataSources 原样', JSON.stringify(r1.dataSources) === JSON.stringify(['domain_registry', 'business_registration']), JSON.stringify(r1.dataSources));
check('回显 redlineList=sanction_full', r1.redlineList === 'sanction_full');
const db1 = (await ownerPool.query(`SELECT scheme FROM background_report WHERE id=$1`, [r1.id])).rows[0];
check('落库 scheme=deep（持久生效）', db1.scheme === 'deep', db1.scheme);

// ---------- 2) redlineList 决定筛查范围 ----------
log('\n== 2) 同一目的国 nowhere：sanction_full 命中高风险国家 vs sanction_basic 排除 ==');
const base = {
  customerId: Number(target.customer_id),
  company: { name: 'Nowhere Selfcheck Co', domain: 'nowhere-selfcheck.example.com', destinationCountry: 'nowhere' },
  isNewCustomer: true,
  sourceIds: [],
  plan: 'quick',
};
const runFull = await api('POST', '/diligence/run', { ...base, redlineList: 'sanction_full' });
const runBasic = await api('POST', '/diligence/run', { ...base, redlineList: 'sanction_basic' });
madeReports.push(runFull.json.id, runBasic.json.id);
const rf = runFull.json;
const rb = runBasic.json;
log('   full: scheme=', rf.scheme, ' hits=', (rf.screening?.hits ?? []).map((h) => h.kind));
log('   basic: scheme=', rb.scheme, ' hits=', (rb.screening?.hits ?? []).map((h) => h.kind));
check('sanction_full 命中 high_risk_country', (rf.screening?.hits ?? []).some((h) => h.kind === 'high_risk_country'));
check('sanction_full + 高风险国家 → deepRequired 上探 scheme=deep（plan=quick 不下探）', rf.scheme === 'deep', rf.scheme);
check('sanction_basic 排除 high_risk_country', !(rb.screening?.hits ?? []).some((h) => h.kind === 'high_risk_country'), JSON.stringify((rb.screening?.hits ?? []).map((h) => h.kind)));
check('sanction_basic 无高风险国家 → scheme=quick', rb.scheme === 'quick', rb.scheme);

// ---------- 3) 三项缺省向后兼容 ----------
log('\n== 3) 不带 plan/dataSources/redlineList → 回显 null/[]/null ==');
const run3 = await api('POST', '/diligence/run', {
  customerId: Number(target.customer_id),
  company: { name: 'Legacy Selfcheck Co', domain: 'legacy-selfcheck.example.com' },
  isNewCustomer: true,
  sourceIds: [],
});
madeReports.push(run3.json.id);
log('   plan=', run3.json.plan, ' dataSources=', run3.json.dataSources, ' redlineList=', run3.json.redlineList);
check('缺省 plan=null', run3.json.plan === null, String(run3.json.plan));
check('缺省 dataSources=[]', Array.isArray(run3.json.dataSources) && run3.json.dataSources.length === 0);
check('缺省 redlineList=null', run3.json.redlineList === null, String(run3.json.redlineList));

// ---------- 4) M6-04-01 后端下线 ----------
log('\n== 4) M6-04-01 分渠道方案后端下线 ==');
const rules = await api('GET', '/compliance/rules');
check('GET /compliance/rules 200', rules.status === 200, String(rules.status));
check('响应不再含 diligence 段', rules.json && !('diligence' in rules.json), JSON.stringify(Object.keys(rules.json ?? {})));
check('仍含 collectionFilter（M6-01 未受影响）', rules.json && 'collectionFilter' in rules.json);
const postDilig = await api('POST', '/compliance/rules/diligence', { alibaba: { plan: 'quick', dataSources: ['domain_registry'], redlineList: 'sanction_basic' } });
check('POST /compliance/rules/diligence → 404（端点已移除）', postDilig.status === 404, String(postDilig.status));

// ---------- 5) 清理本次新建报告与留痕，恢复基线 ----------
log('\n== 5) 清理自测数据 ==');
const c = await ownerPool.connect();
try {
  await c.query(`SET session_replication_role = replica`);
  await c.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND tool_id='diligence.agent' AND output_ref = ANY($1::text[])`, [madeReports.map(String)]);
  await c.query(`DELETE FROM review_queue WHERE org_id=1 AND queue_type='diligence_review' AND ref_id=$1 AND created_at >= now() - interval '10 minutes'`, [Number(target.customer_id)]);
  await c.query(`DELETE FROM background_report WHERE org_id=1 AND id = ANY($1::int[])`, [madeReports]);
  await c.query(`RESET session_replication_role`);
  log('   已删除报告 =', madeReports.join(', '));
} finally {
  c.release();
}
log('\n接口调用序列：');
log('   ' + calls.join('\n   '));
log('\n失败项 =', fail.length, fail.join(' | '));
await ownerPool.end();
// 若外层用 `> OUT` 重定向，此文件已被占用，写盘会 EBUSY；输出已通过 console.log 落盘，故容错忽略。
try {
  writeFileSync(OUT, lines.join('\n'), 'utf8');
} catch {
  /* 与重定向目标同名时跳过，不影响结论 */
}
process.exit(fail.length > 0 ? 1 : 0);

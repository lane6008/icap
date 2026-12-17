// 背调「通过与不通过判定规则」（M6-03）自测（API + DB 端到端）：
//   回显形状 / 保存生效 / 非法回落 / 落库与审计 / 判定规则被背调执行链路真实消费（含覆盖不全强制拦绿灯）。
// 输出请落盘：node diligence_verdict_selfcheck.mjs > diligence_verdict_selfcheck.out.txt 2>&1
// 自建数据全部清理（compliance_rule 还原基线、删除本次 background_report / review_queue / agent_audit_event 行）。
import { readFileSync, writeFileSync } from 'node:fs';

const OUT = 'e:/0-Qoder/0-ICAP/.selftest/diligence_verdict_selfcheck.out.txt';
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
process.env.PGSQL_PASSWORD = process.env.PGSQL_PASSWORD ?? '1234';

const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

const BASE = 'http://127.0.0.1:3001/api';
async function signIn(username) {
  const r = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  if (!r.ok) throw new Error(`login ${username} failed: ${r.status}`);
  return { cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), user: (await r.json()).user };
}
const runner = await signIn('admin');

async function api(method, path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: runner.cookie, connection: 'close' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* 非 JSON 原样保留 */
  }
  return { status: r.status, json, text };
}

const fail = [];
const check = (name, ok, detail) => {
  if (!ok) fail.push(name);
  log(`   [${ok ? 'OK' : 'XX'}] ${name}${detail ? ` :: ${detail}` : ''}`);
};

const DEFAULTS = { passMinVerifiedLayers: 8, passMaxPendingItems: 0, blockHighPaymentRisk: true, blockHighRiskCountry: true };

// ---------- 0) 基线快照（跑完还原） ----------
log('== 0) 基线 ==');
// 前置归位：上一轮异常中断可能遗留自定义值，先把规则行回到迁移种子默认（否则“当前为默认”断言不成立）。
await ownerPool.query(
  `UPDATE compliance_rule SET config=$1::jsonb, active=true WHERE org_id=1 AND code='diligence_verdict' AND config IS DISTINCT FROM $1::jsonb`,
  [JSON.stringify(DEFAULTS)],
);
const baseRule = (
  await ownerPool.query(`SELECT config, active, version, updated_by FROM compliance_rule WHERE org_id=1 AND code='diligence_verdict' LIMIT 1`)
).rows[0];
log('   种子行 =', baseRule ? JSON.stringify(baseRule.config) : '（不存在）', 'version=', baseRule?.version);
const brMax = (await ownerPool.query(`SELECT coalesce(max(id),0)::bigint AS n FROM background_report WHERE org_id=1`)).rows[0].n;
const rqMax = (await ownerPool.query(`SELECT coalesce(max(id),0)::bigint AS n FROM review_queue WHERE org_id=1`)).rows[0].n;
const aeMax = (await ownerPool.query(`SELECT coalesce(max(id),0)::bigint AS n FROM agent_audit_event`)).rows[0].n;
const target = (
  await ownerPool.query(
    `SELECT i.id AS inquiry_id, i.customer_id, c.company_name
       FROM inquiry i JOIN customer c ON c.id = i.customer_id AND c.org_id = 1
      WHERE i.org_id=1 AND i.deleted_at IS NULL AND i.customer_id IS NOT NULL
      ORDER BY i.id DESC LIMIT 1`,
  )
).rows[0];
log('   背调目标询盘 =', target.inquiry_id, 'customer=', target.customer_id, target.company_name);
const adminId = (await ownerPool.query(`SELECT id FROM icap_user WHERE username='admin' LIMIT 1`)).rows[0].id;
log('   admin 用户 id =', adminId);

try {
  // ---------- 1) GET 回显 ----------
  log('\n== 1) GET /compliance/rules/diligence-verdict ==');
  const g0 = await api('GET', '/compliance/rules/diligence-verdict');
  check('GET 200', g0.status === 200, String(g0.status));
  const v0 = g0.json ?? {};
  check('回显四项判定参数', ['passMinVerifiedLayers', 'passMaxPendingItems', 'blockHighPaymentRisk', 'blockHighRiskCountry'].every((k) => k in (v0.rule ?? {})), JSON.stringify(v0.rule));
  check('默认值口径 = 8 层 / 0 项 / 双拦', JSON.stringify(v0.defaults) === JSON.stringify(DEFAULTS), JSON.stringify(v0.defaults));
  check('当前为系统默认（种子未改）', v0.is_default === true, `is_default=${v0.is_default} rule=${JSON.stringify(v0.rule)}`);
  check('规则处于启用态', v0.active === true);
  check('未自定义时无告警', Array.isArray(v0.warnings) && v0.warnings.length === 0, JSON.stringify(v0.warnings));
  check('版本号可读', Number(v0.version) >= 1, String(v0.version));

  // ---------- 2) 保存自定义 ----------
  log('\n== 2) POST 自定义 {6,2,false,true} ==');
  const p1 = await api('POST', '/compliance/rules/diligence-verdict', { passMinVerifiedLayers: 6, passMaxPendingItems: 2, blockHighPaymentRisk: false, blockHighRiskCountry: true });
  check('POST 成功（200/201）', p1.status === 200 || p1.status === 201, `${p1.status} ${p1.text.slice(0, 120)}`);
  check('返回生效值即自定义值', JSON.stringify(p1.json?.rule) === JSON.stringify({ ...DEFAULTS, passMinVerifiedLayers: 6, passMaxPendingItems: 2, blockHighPaymentRisk: false }), JSON.stringify(p1.json?.rule));
  check('无告警', (p1.json?.warnings ?? []).length === 0, JSON.stringify(p1.json?.warnings));
  const g1 = await api('GET', '/compliance/rules/diligence-verdict');
  check('重读回显自定义', JSON.stringify(g1.json.rule) === JSON.stringify({ ...DEFAULTS, passMinVerifiedLayers: 6, passMaxPendingItems: 2, blockHighPaymentRisk: false }), JSON.stringify(g1.json.rule));
  check('标记为已自定义 + 有保存时间', g1.json.is_default === false && !!g1.json.updated_at, `updated_at=${g1.json.updated_at}`);
  check('版本 +1', Number(g1.json.version) === Number(baseRule?.version ?? 1) + 1, `${baseRule?.version} -> ${g1.json.version}`);
  const db1 = (await ownerPool.query(`SELECT config, active, version, updated_by FROM compliance_rule WHERE org_id=1 AND code='diligence_verdict' LIMIT 1`)).rows[0];
  check('落库一致（config 四项）', db1.config.passMinVerifiedLayers === 6 && db1.config.passMaxPendingItems === 2 && db1.config.blockHighPaymentRisk === false && db1.config.blockHighRiskCountry === true, JSON.stringify(db1.config));
  check('落库记录操作人（当前登录用户）', Number(db1.updated_by) === Number(adminId), `${db1.updated_by} vs ${adminId}`);
  const audit1 = (
    await ownerPool.query(`SELECT count(*)::int AS n FROM agent_audit_event WHERE tool_id='compliance_rule_diligence_verdict' AND id > $1`, [aeMax])
  ).rows[0].n;
  check('保存留审计（≥1 条）', audit1 >= 1, String(audit1));

  // ---------- 3) 非法回落 ----------
  log('\n== 3) POST 非法 {99,-1,"x",null} ==');
  const p2 = await api('POST', '/compliance/rules/diligence-verdict', { passMinVerifiedLayers: 99, passMaxPendingItems: -1, blockHighPaymentRisk: 'x', blockHighRiskCountry: null });
  check('非法入参不报错而是回落', p2.status === 200 || p2.status === 201, String(p2.status));
  check('四项全部回落默认', JSON.stringify(p2.json?.rule) === JSON.stringify(DEFAULTS), JSON.stringify(p2.json?.rule));
  check('四项各出一条中文告警', (p2.json?.warnings ?? []).length === 4, JSON.stringify(p2.json?.warnings));

  // ---------- 4) 规则被背调执行链路消费 ----------
  log('\n== 4) 判定规则生效验证（POST /diligence/run） ==');
  const strict = await api('POST', '/diligence/run', { inquiryId: Number(target.inquiry_id), customerId: Number(target.customer_id), company: { name: target.company_name, domain: 'verdict-selfcheck-strict.example.com' }, isNewCustomer: false });
  check('严格口径背调 200/201', strict.status === 200 || strict.status === 201, `${strict.status} ${strict.text.slice(0, 160)}`);
  const sa = strict.json?.assessment ?? {};
  check('严格口径下记录规则快照为默认', JSON.stringify(sa.verdictRule) === JSON.stringify(DEFAULTS), JSON.stringify(sa.verdictRule));
  check('严格口径：黄灯（覆盖不全强制）', sa.light === 'yellow', String(sa.light));
  check('严格口径：理由写明未达门槛', (sa.reasons ?? []).some((r) => r.includes('未达判「通过」门槛')), JSON.stringify(sa.reasons));

  const relaxedSave = await api('POST', '/compliance/rules/diligence-verdict', { passMinVerifiedLayers: 2, passMaxPendingItems: 6, blockHighPaymentRisk: false, blockHighRiskCountry: false });
  check('保存放宽口径 {2,6,false,false}', relaxedSave.status === 200 || relaxedSave.status === 201, String(relaxedSave.status));
  const relaxed = await api('POST', '/diligence/run', { inquiryId: Number(target.inquiry_id), customerId: Number(target.customer_id), company: { name: target.company_name, domain: 'verdict-selfcheck-relaxed.example.com' }, isNewCustomer: false });
  const ra = relaxed.json?.assessment ?? {};
  check('放宽口径：报告快照带已验证层数', Number(ra.verifiedLayers) === 2, JSON.stringify({ verifiedLayers: ra.verifiedLayers, pending: (ra.pendingVerify ?? []).length }));
  check('放宽口径：快照等于放宽值', JSON.stringify(ra.verdictRule) === JSON.stringify({ passMinVerifiedLayers: 2, passMaxPendingItems: 6, blockHighPaymentRisk: false, blockHighRiskCountry: false }), JSON.stringify(ra.verdictRule));
  check('放宽口径：不再报「未达门槛」', !(ra.reasons ?? []).some((r) => r.includes('未达判「通过」门槛')), JSON.stringify(ra.reasons));
  check('放宽口径：仍为黄灯（名单覆盖不全是强制项，不可配）', ra.light === 'yellow', String(ra.light));

  log('\n== 5) 全放宽也不给绿灯（强制纪律） ==');
  await api('POST', '/compliance/rules/diligence-verdict', { passMinVerifiedLayers: 1, passMaxPendingItems: 20, blockHighPaymentRisk: false, blockHighRiskCountry: false });
  const anyRelaxed = await api('POST', '/diligence/run', { inquiryId: Number(target.inquiry_id), customerId: Number(target.customer_id), company: { name: target.company_name, domain: 'verdict-selfcheck-max.example.com' }, isNewCustomer: false });
  const aa = anyRelaxed.json?.assessment ?? {};
  check('全放宽仍拦黄灯', aa.light === 'yellow', String(aa.light));
  check('全放宽仍需人工复核', aa.requiresManualReview === true);
  check('快照记录全放宽口径', aa.verdictRule?.passMinVerifiedLayers === 1 && aa.verdictRule?.blockHighRiskCountry === false, JSON.stringify(aa.verdictRule));

  log('\n== 6) 其他规则端点未受影响 ==');
  const rules = await api('GET', '/compliance/rules');
  check('GET /compliance/rules 200 且含渠道表', rules.status === 200 && !!rules.json?.diligence?.alibaba, String(rules.status));
} finally {
  // ---------- 清理：还原规则行 + 删除本次新增业务/审计行 ----------
  log('\n== 清理 ==');
  if (baseRule) {
    await ownerPool.query(
      `UPDATE compliance_rule SET config=$1::jsonb, active=$2, version=$3, updated_by=$4, updated_at=now() WHERE org_id=1 AND code='diligence_verdict'`,
      [JSON.stringify(baseRule.config), baseRule.active, baseRule.version, baseRule.updated_by],
    );
  } else {
    await ownerPool.query(`DELETE FROM compliance_rule WHERE org_id=1 AND code='diligence_verdict'`);
  }
  await ownerPool.query(`DELETE FROM review_queue WHERE org_id=1 AND id > $1`, [rqMax]);
  await ownerPool.query(`DELETE FROM background_report WHERE org_id=1 AND id > $1`, [brMax]);
  await ownerPool.query(`SET session_replication_role = replica`);
  await ownerPool.query(`DELETE FROM agent_audit_event WHERE id > $1`, [aeMax]);
  await ownerPool.query(`RESET session_replication_role`);
  const left = await ownerPool.query(
    `SELECT
       (SELECT count(*)::int FROM compliance_rule WHERE org_id=1 AND code='diligence_verdict' AND config->>'passMinVerifiedLayers' <> '8') AS dirty_rule,
       (SELECT count(*)::int FROM background_report WHERE org_id=1 AND id > $1) AS reports,
       (SELECT count(*)::int FROM review_queue WHERE org_id=1 AND id > $2) AS queues,
       (SELECT count(*)::int FROM agent_audit_event WHERE id > $3) AS audits`,
    [brMax, rqMax, aeMax],
  );
  log('   残留 =', JSON.stringify(left.rows[0]));
  const after = (await ownerPool.query(`SELECT config FROM compliance_rule WHERE org_id=1 AND code='diligence_verdict'`)).rows[0]?.config;
  check('规则已还原基线', JSON.stringify(after) === JSON.stringify(baseRule?.config ?? DEFAULTS), JSON.stringify(after));
  check('无业务/审计残留', Object.values(left.rows[0]).every((n) => Number(n) === 0), JSON.stringify(left.rows[0]));
  await ownerPool.end();
  writeFileSync(OUT, `${lines.join('\n')}\n\nfail=${fail.length}${fail.length ? `\n${fail.join('\n')}` : ''}\n`, 'utf8');
  log(`\nRESULT fail=${fail.length}`);
  process.exit(fail.length ? 1 : 0);
}

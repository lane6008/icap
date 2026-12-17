// 自测：境外（新加坡）Agent 审核回传链路 + M6 规则变更「审核 + 会签」生效。
// 覆盖（用户定稿 2026-12-14）：
//  A 询盘：/sg-intake/inquiry → inquiry_raw → 三道关（accepted/review/rejected）
//  B 背调：/sg-intake/diligence → 写入既有背调报告（报告保存），原始数据不落广州
//  硬拦：纯个人身份字段 / 未登记字段 / 签名不符 / 超窗 / 缺公司名
//  M6：申请 → 审核（禁自审）→ 会签（禁同人/禁申请人）→ 写回 compliance_rule 生效
// 运行前：先起 icap-api（dist/main.js），并导出 PGSQL_* 与 ICAP_SG_INTAKE_SECRET。
import { createHmac, randomUUID } from 'node:crypto';

const API = process.env.SG_API_BASE ?? 'http://127.0.0.1:3011/api';
const SECRET = process.env.ICAP_SG_INTAKE_SECRET ?? '';
const RUN = `sgselfcheck-${Date.now().toString(36)}`;
const now = new Date().toISOString();

const { ownerPool, appPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

let failed = 0;
const ok = (cond, msg, extra = '') => {
  if (cond) console.log(`  ✓ ${msg}`);
  else {
    failed += 1;
    console.log(`  ✗ ${msg} ${extra}`);
  }
};

function sign(raw, ts) {
  return createHmac('sha256', SECRET).update(`${ts}.${raw}`).digest('hex');
}

async function post(path, payload, { ts = String(Date.now()), sig } = {}) {
  const raw = JSON.stringify(payload);
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-sg-timestamp': ts,
      'x-sg-signature': sig ?? sign(raw, ts),
    },
    body: raw,
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

const baseInquiry = {
  kind: 'inquiry',
  sourceId: null,
  channel: 'website',
  externalRef: `${RUN}-inq`,
  rawSubject: 'RFQ: 500ml PET bottle with pump',
  body: 'We need 20000 pcs 500ml PET bottles with pump, please quote FOB Shanghai. Our purchasing team will confirm the order.',
  lang: 'en',
  receivedAt: now,
  identities: [
    { field: 'companyName', value: 'SG Selfcheck Packaging Ltd' },
    { field: 'domain', value: 'sgselfcheck.example.com' },
    { field: 'companyEmail', value: 'purchasing@sgselfcheck.example.com' },
  ],
  agentConfidence: 0.9,
  agentModel: 'heuristic',
  agentPromptVersion: 'v1',
  traceId: randomUUID(),
};

console.log(`\n[1] A 境外询盘：合格载荷入站（run=${RUN}）`);
{
  const r = await post('/sg-intake/inquiry', baseInquiry);
  ok(r.status === 200 || r.status === 201, `入站返回 2xx（实际 ${r.status}）`, JSON.stringify(r.body));
  const { rows } = await ownerPool.query(`SELECT id, channel, external_ref FROM inquiry_raw WHERE org_id=1 AND external_ref=$1`, [baseInquiry.externalRef]);
  ok(rows.length === 1, 'inquiry_raw 落库一条（仅追加）');
  const inq = await ownerPool.query(
    `SELECT i.id, i.status, i.level, i.funnel_stage FROM inquiry i JOIN inquiry_raw r ON r.id=i.raw_id WHERE r.external_ref=$1`,
    [baseInquiry.externalRef],
  );
  ok(inq.rows.length === 1, '已过三道关并落 inquiry', JSON.stringify(inq.rows[0] ?? {}));
  console.log(`    三道关结论：status=${inq.rows[0]?.status} level=${inq.rows[0]?.level} stage=${inq.rows[0]?.funnel_stage}`);
  // 幂等：同 external_ref 再推一次不产生第二条事实
  const again = await post('/sg-intake/inquiry', baseInquiry);
  ok(again.status < 300, '重复推送仍 2xx（幂等）', JSON.stringify(again.body));
  const cnt = await ownerPool.query(`SELECT count(*)::int n FROM inquiry_raw WHERE org_id=1 AND external_ref=$1`, [baseInquiry.externalRef]);
  ok(cnt.rows[0].n === 1, `原始件未重复（n=${cnt.rows[0].n}）`);
}

console.log('\n[2] 硬拦：纯个人身份 / 未登记字段 / 缺公司名');
{
  const personal = { ...baseInquiry, externalRef: `${RUN}-personal`, identities: [...baseInquiry.identities, { field: 'personalEmail', value: 'john.doe@gmail.com' }] };
  const r1 = await post('/sg-intake/inquiry', personal);
  ok(r1.status === 400, `含纯个人身份字段 → 400（实际 ${r1.status}）`, JSON.stringify(r1.body));

  const unknown = { ...baseInquiry, externalRef: `${RUN}-unknown`, identities: [{ field: 'companyName', value: 'X Ltd' }, { field: 'wechat', value: 'wx_abc' }] };
  const r2 = await post('/sg-intake/inquiry', unknown);
  ok(r2.status === 400, `未登记身份字段 → 400（实际 ${r2.status}）`, JSON.stringify(r2.body));

  const noCompany = { ...baseInquiry, externalRef: `${RUN}-nocompany`, identities: [{ field: 'domain', value: 'x.example.com' }] };
  const r3 = await post('/sg-intake/inquiry', noCompany);
  ok(r3.status === 400, `缺公司名 → 400（实际 ${r3.status}）`, JSON.stringify(r3.body));
}

console.log('\n[3] 鉴权：签名不符 / 超窗重放');
{
  const bad = await post('/sg-intake/inquiry', { ...baseInquiry, externalRef: `${RUN}-badsig` }, { sig: 'deadbeef'.repeat(8) });
  ok(bad.status === 403, `签名不符 → 403（实际 ${bad.status}）`, JSON.stringify(bad.body));
  const stale = await post('/sg-intake/inquiry', { ...baseInquiry, externalRef: `${RUN}-stale` }, { ts: String(Date.now() - 900_000) });
  ok(stale.status === 403, `超窗（15 分钟前）→ 403（实际 ${stale.status}）`, JSON.stringify(stale.body));
}

console.log('\n[4] B 境外背调：写入既有报告（报告保存）+ 原始数据不落广州');
let reportId = 0;
{
  const cust = await ownerPool.query(
    `INSERT INTO customer (org_id, company_name, source_channel, dedup_key) VALUES (1,$1,'website',$2) RETURNING id`,
    [`SG Selfcheck Diligence Ltd`, `${RUN}-cust`],
  );
  const customerId = Number(cust.rows[0].id);
  const rep = await ownerPool.query(
    `INSERT INTO background_report (org_id, customer_id, scheme, light, review_status, evidence, screening, coverage)
     VALUES (1,$1,'quick','yellow','pending','[]'::jsonb,'{}'::jsonb,'manual') RETURNING id`,
    [customerId],
  );
  reportId = Number(rep.rows[0].id);

  const rawBefore = await ownerPool.query(`SELECT count(*)::int n FROM inquiry_raw WHERE org_id=1 AND external_ref LIKE $1`, [`${RUN}%`]);

  const payload = {
    kind: 'diligence',
    sourceId: 12,
    channel: 'gemini_search',
    reportRef: `12.r${reportId}`,
    companyName: 'SG Selfcheck Diligence Ltd',
    domain: 'sgselfcheck-diligence.example.com',
    website: 'https://sgselfcheck-diligence.example.com',
    identities: [{ field: 'companyName', value: 'SG Selfcheck Diligence Ltd' }],
    findings: [
      { layer: 'entity', conclusion: '公开渠道已核：SG Selfcheck Diligence Ltd 注册于新加坡', source: 'gemini_web_search', observedAt: now },
      { layer: 'trade', conclusion: '未查到', source: 'gemini_web_search', observedAt: now },
    ],
    agentConfidence: 0.88,
    agentModel: 'heuristic',
    agentPromptVersion: 'v1',
    traceId: randomUUID(),
  };
  const r = await post('/sg-intake/diligence', payload);
  ok(r.status === 200 || r.status === 201, `背调回传入站 2xx（实际 ${r.status}）`, JSON.stringify(r.body));

  const after = await ownerPool.query(
    `SELECT light, redline, review_status, evidence, pending_verify, coverage FROM background_report WHERE org_id=1 AND id=$1`,
    [reportId],
  );
  const row = after.rows[0];
  const evidence = Array.isArray(row.evidence) ? row.evidence : JSON.parse(row.evidence ?? '[]');
  ok(evidence.length === 8, `报告证据补齐 8 层（实际 ${evidence.length}）`);
  ok(evidence.every((e) => String(e.source).startsWith('sg:')), '证据来源全部带 sg: 前缀（可溯源）');
  ok(evidence.every((e) => e.verified === false), '境外结论一律标未验证（不静默放行）');
  const pending = Array.isArray(row.pending_verify) ? row.pending_verify : JSON.parse(row.pending_verify ?? '[]');
  ok(pending.length > 0, `待核实清单非空（${pending.length} 项）`);
  ok(row.review_status === 'pending', `报告仍待人工确认可开发（${row.review_status}）`);

  const queue = await ownerPool.query(
    `SELECT count(*)::int n FROM review_queue WHERE org_id=1 AND queue_type='diligence_review' AND ref_type='customer' AND ref_id=$1 AND closed_at IS NULL`,
    [customerId],
  );
  ok(queue.rows[0].n >= 1, '已入人工复核队列（diligence_review）');

  const rawAfter = await ownerPool.query(`SELECT count(*)::int n FROM inquiry_raw WHERE org_id=1 AND external_ref LIKE $1`, [`${RUN}%`]);
  ok(rawAfter.rows[0].n === rawBefore.rows[0].n, '背调原始数据未落广州（inquiry_raw 无新增）');

  const badRef = await post('/sg-intake/diligence', { ...payload, reportRef: 'not-a-report' });
  ok(badRef.status === 400, `reportRef 非法 → 400（实际 ${badRef.status}）`, JSON.stringify(badRef.body));
}

console.log('\n[5] M6：sg_agent_review 规则变更「审核 + 会签」生效');
{
  const { ComplianceService } = await import('file:///e:/0-Qoder/0-ICAP/apps/icap-api/dist/compliance/compliance.service.js');
  const svc = new ComplianceService();
  const before = await svc.getAgentReviewRule();
  console.log(`    当前生效：minConfidence=${before.rule.minConfidence} version=${before.version}`);

  const p = await svc.proposeAgentRuleChange(9001, { minConfidence: 0.75 }, `自测 ${RUN}：上调置信阈值`);
  ok(p.status === 'pending_review', `申请已提交（id=${p.id} status=${p.status}）`);

  const notYet = await ownerPool.query(`SELECT config->>'minConfidence' AS mc FROM compliance_rule WHERE org_id=1 AND code='sg_agent_review'`);
  ok(Number(notYet.rows[0].mc) === Number(before.rule.minConfidence), '未审核会签前规则未生效');

  let selfReviewBlocked = false;
  try {
    await svc.reviewRuleChange(9001, p.id, true);
  } catch {
    selfReviewBlocked = true;
  }
  ok(selfReviewBlocked, '禁止自审（申请人审核被拒）');

  const rv = await svc.reviewRuleChange(9002, p.id, true, '审核通过');
  ok(rv.status === 'pending_countersign', `审核通过 → 待会签（${rv.status}）`);

  let sameReviewerBlocked = false;
  try {
    await svc.countersignRuleChange(9002, p.id);
  } catch {
    sameReviewerBlocked = true;
  }
  ok(sameReviewerBlocked, '会签人不得与审核人同人');

  let requesterBlocked = false;
  try {
    await svc.countersignRuleChange(9001, p.id);
  } catch {
    requesterBlocked = true;
  }
  ok(requesterBlocked, '会签人不得为申请人（三方分离）');

  const cs = await svc.countersignRuleChange(9003, p.id, '会签通过');
  ok(cs.status === 'approved' && cs.version > before.version, `会签通过 → 生效（version=${cs.version}）`);

  const applied = await ownerPool.query(`SELECT config->>'minConfidence' AS mc, version FROM compliance_rule WHERE org_id=1 AND code='sg_agent_review'`);
  ok(Number(applied.rows[0].mc) === 0.75, `规则已写回（minConfidence=${applied.rows[0].mc}）`);

  // 强制项不可被配置关闭：申请把 requireCompany 关掉 → 校验强制置真并告警
  const force = await svc.proposeAgentRuleChange(9001, { requireCompany: false, minConfidence: 0.1 }, `自测 ${RUN}：尝试关闭强制项`);
  ok(force.warnings.length > 0, `关闭强制项/调低阈值被拦并告警（${force.warnings.length} 条）`);
  await svc.reviewRuleChange(9002, force.id, false, '自测驳回');
  const rejected = await ownerPool.query(`SELECT status FROM rule_change_request WHERE org_id=1 AND id=$1`, [force.id]);
  ok(rejected.rows[0].status === 'rejected', '驳回后不生效');

  // 复原：把生效规则写回自测前口径（版本继续 +1，留痕不删）
  await ownerPool.query(
    `UPDATE compliance_rule SET config = config || $1::jsonb, version = version + 1, updated_at = now()
      WHERE org_id=1 AND code='sg_agent_review'`,
    [JSON.stringify({ minConfidence: before.rule.minConfidence })],
  );
  const restored = await svc.getAgentReviewRule();
  ok(Number(restored.rule.minConfidence) === Number(before.rule.minConfidence), `已复原 minConfidence=${restored.rule.minConfidence}`);
}

await ownerPool.end();
await appPool.end();
console.log(`\n${failed === 0 ? '✅ 全部通过' : `❌ 失败 ${failed} 项`}（run=${RUN}）`);
process.exit(failed === 0 ? 0 : 1);

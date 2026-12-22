// 自测：M9-06 数据库自检 + M9-07 跨境合规门禁「列表 + 操作」。
// 覆盖（用户口径 2026-12-14）：
//  1) 自检逐项列表：项目（中文，不直出检查码）/ 结论 / 明细 / 指标 + 顶部统计 + 「仅问题项」过滤
//  2) 门禁三要素列表：三行逐项可见、每行带齐联签预填字段、行内联签后结论转「已联签放行」
//  3) 出境字段最小化清单：逐行中文名（不直出字段码），与 domain 白名单同源
//  4) 境外 Agent 审核规则逐项列表：合规强制项标「不可调」、值一律中文
//  5) 规则变更：申请 → 审核（禁自审）→ 会签（三方分离）→ 生效版本 +1；未审核不可会签
//  6) 页面规格 / 菜单 / 字段字典：四个列表 + 行内操作，无原始 JSON 面板，无英文码外泄
// 运行：pnpm exec node --env-file=.env .selftest/compliance_dbcheck_selfcheck.mjs（需 icap-api 已 build）
import { readFileSync } from 'node:fs';

const RUN = `cgselfcheck-${Date.now().toString(36)}`;
const RUN_START = new Date();
const { ownerPool, appPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const domain = await import('file:///e:/0-Qoder/0-ICAP/packages/domain/dist/index.js');
const { ComplianceService } = await import('file:///e:/0-Qoder/0-ICAP/apps/icap-api/dist/compliance/compliance.service.js');
const { DbcheckService } = await import('file:///e:/0-Qoder/0-ICAP/apps/icap-api/dist/dbcheck/dbcheck.service.js');

const svc = new ComplianceService();
const dbcheck = new DbcheckService();
const A = 9101; // 申请人
const B = 9102; // 审核人
const C = 9103; // 会签人

let failed = 0;
const ok = (cond, msg, extra = '') => {
  if (cond) console.log(`  ✓ ${msg}`);
  else {
    failed += 1;
    console.log(`  ✗ ${msg} ${extra}`);
  }
};
const statusOf = (e) => (typeof e?.getStatus === 'function' ? e.getStatus() : 0);
const expectThrow = async (fn, want) => {
  try {
    await fn();
    return { hit: false, status: 0, body: null };
  } catch (e) {
    return { hit: statusOf(e) === want, status: statusOf(e), body: e?.getResponse?.() ?? null };
  }
};
const hasZh = (s) => /[\u4e00-\u9fa5]/.test(String(s ?? ''));
const CODE_RE = /^[a-z][a-z0-9_]*$/i; // 形如 personalEmail / discard_record 的原始码
const src = (p) => readFileSync(`e:/0-Qoder/0-ICAP/${p}`, 'utf8');

const gateBefore = (await ownerPool.query(`SELECT pia_approved, export_path_confirmed, lawful_basis, review_doc_ref, note FROM compliance_gate WHERE org_id=1`)).rows[0] ?? null;
const ruleBefore = (await ownerPool.query(`SELECT config, active, version, updated_by FROM compliance_rule WHERE org_id=1 AND code='sg_agent_review'`)).rows[0] ?? null;

console.log(`\n[0] 权限事实（run=${RUN}）`);
{
  const { rows: dbRows } = await ownerPool.query(`SELECT role_code FROM icap_role_permission WHERE org_id=1 AND capability='dbcheck:view' AND effect='allow' ORDER BY role_code`);
  const dbRoles = dbRows.map((r) => r.role_code);
  ok(dbRoles.includes('system_admin') && dbRoles.every((r) => r === 'system_admin'), `dbcheck:view 仅授 system_admin（实际 ${dbRoles.join(',') || '无'}）`);

  const { rows: cgAllow } = await ownerPool.query(`SELECT role_code FROM icap_role_permission WHERE org_id=1 AND capability='compliance:manage' AND effect='allow' ORDER BY role_code`);
  const { rows: cgDeny } = await ownerPool.query(`SELECT role_code FROM icap_role_permission WHERE org_id=1 AND capability='compliance:manage' AND effect='deny' ORDER BY role_code`);
  const allow = cgAllow.map((r) => r.role_code);
  const deny = cgDeny.map((r) => r.role_code);
  ok(['system_admin', 'gm', 'owner'].every((r) => allow.includes(r)), `compliance:manage 授 system_admin/gm/owner（实际 ${allow.join(',')}）`);
  ok(['sales_rep', 'sales_manager', 'sales_supervisor'].every((r) => deny.includes(r)), `销售链显式 deny（实际 ${deny.join(',')}）`);
}

console.log('\n[1] 数据库自检：逐项列表（中文项目 / 结论 / 明细 / 指标）+ 统计 + 仅问题项');
{
  const rows = await dbcheck.listChecks();
  ok(Array.isArray(rows) && rows.length >= 9, `列表返回数组且覆盖全部自检项（${rows.length} 行）`);
  ok(rows.every((r) => hasZh(r.item) && r.item !== r.id), '每行项目名为中文（不直出 connection / identity_tables 一类检查码）');
  ok(rows.every((r) => ['ok', 'warn', 'fail'].includes(String(r.status))), '结论为受控码值（页面有中文映射）');
  ok(rows.every((r) => typeof r.detail === 'string' && r.detail.length > 0), '每行都有明细文案');
  ok(rows.every((r) => 'metric' in r), '每行都带指标字段（无指标时为空）');

  const issues = await dbcheck.listChecks(true);
  ok(issues.every((r) => r.status !== 'ok') && issues.length <= rows.length, `仅问题项过滤生效（${issues.length} 行）`);
  ok(issues.every((r) => rows.some((x) => x.id === r.id)), '仅问题项是全量列表的子集');

  const s = await dbcheck.stats();
  ok(s.total === rows.length && s.ok + s.warn + s.fail === s.total, `统计自洽（总数 ${s.total} = 通过 ${s.ok} + 告警 ${s.warn} + 失败 ${s.fail}）`);
  ok(s.ok === rows.filter((r) => r.status === 'ok').length, '统计与逐项列表一致');
  console.log(`    示例：${rows.slice(0, 3).map((r) => `${r.item}=${r.status}`).join(' | ')}`);
}

console.log('\n[2] 门禁三要素列表 + 行内联签');
{
  // 先复位为未联签（默认关闭）
  await ownerPool.query(`UPDATE compliance_gate SET pia_approved=false, export_path_confirmed=false, lawful_basis=NULL, review_doc_ref=NULL, note=NULL WHERE org_id=1`);
  const closed = await svc.gateItems();
  ok(closed.length === 3, `门禁三要素逐行返回（${closed.length} 行）`);
  ok(closed.map((r) => r.id).join(',') === 'pia,export_path,lawful_basis', '三行分别为 PIA / 出境路径 / 法定路径');
  ok(closed.every((r) => hasZh(r.item) && hasZh(r.requirement) && hasZh(r.current_value)), '要素 / 要求 / 当前值一律中文');
  ok(closed.every((r) => r.satisfied === false && r.gate_mode === 'sample_only'), '未联签：三行均未满足、结论为仅脱敏样本');
  ok(
    closed.every((r) => ['pia_approved', 'export_path_confirmed', 'lawful_basis', 'review_doc_ref', 'note'].every((k) => k in r)),
    '每行都带齐联签预填字段（行内「联签回写」无需手填）',
  );

  const partial = await svc.recordAttestation(A, { piaApproved: true, exportPathConfirmed: false, lawfulBasis: null });
  ok(partial.allowed === false && partial.mode === 'sample_only', '部分联签仍不放行');
  const noBasis = await expectThrow(() => svc.recordAttestation(A, { piaApproved: true, exportPathConfirmed: true, lawfulBasis: null }), 400);
  ok(noBasis.hit, '确认出境路径但未指定法定路径 → 400', JSON.stringify(noBasis.body));
  const badBasis = await expectThrow(() => svc.recordAttestation(A, { piaApproved: true, exportPathConfirmed: true, lawfulBasis: 'self_declaration' }), 400);
  ok(badBasis.hit, '非法法定路径 → 400', JSON.stringify(badBasis.body));

  const live = await svc.recordAttestation(A, { piaApproved: true, exportPathConfirmed: true, lawfulBasis: 'standard_contract', reviewDocRef: `docs/compliance/${RUN}.md`, note: `自测 ${RUN}` });
  ok(live.allowed === true && live.mode === 'live', '三项齐备 → 放行真实数据出境');
  const opened = await svc.gateItems();
  ok(opened.every((r) => r.satisfied === true && r.gate_mode === 'live'), '联签后三行均满足、结论转「已联签放行」');
  const basisRow = opened.find((r) => r.id === 'lawful_basis');
  ok(basisRow?.current_value === domain.LAWFUL_BASIS_LABEL.standard_contract && hasZh(basisRow?.current_value), `法定路径行给中文（${basisRow?.current_value}）`);
  ok(opened.every((r) => r.lawful_basis === 'standard_contract' && String(r.review_doc_ref ?? '').includes(RUN)), '联签预填字段同步为最新值');
  console.log(`    示例：${opened.map((r) => `${r.item}=${r.current_value}`).join(' | ')}`);
}

console.log('\n[3] 出境字段最小化清单：逐行中文名（不直出字段码）');
{
  const rows = svc.exportManifestRows();
  ok(rows.length === domain.EXPORTABLE_FIELDS.length, `清单行数与白名单一致（${rows.length} 行）`);
  ok(rows.every((r) => hasZh(r.field_label) && r.field_label !== r.field), '每行字段名为中文（不直出 domain / publicCompanyName 一类字段码）');
  ok(rows.every((r) => r.exportable === true && hasZh(r.note)), '每行标明可出境并附中文说明');
  ok(!rows.some((r) => /email|phone|idNumber|homeAddress/i.test(String(r.field))), '纯个人身份字段不在出境清单内');
  console.log(`    示例：${rows.map((r) => r.field_label).join('、')}`);
}

console.log('\n[4] 境外 Agent 审核规则逐项列表：强制项不可调 + 值一律中文');
{
  const rows = await svc.agentRuleItems();
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  ok(rows.length >= 13, `规则逐项返回（${rows.length} 行）`);
  const forced = ['requireProductInquiry', 'requireCompany', 'dropPersonalIdentity', 'redactFreeText', 'uncertainPolicyInquiry', 'uncertainPolicyDiligence', 'active', 'version'];
  ok(forced.every((id) => byId.get(id)?.adjustable === false), '合规强制项一律标「不可调」');
  const tunable = ['minConfidence', 'minRedactionConfidence', 'freeEmailDomains', 'companyFields', 'personalFields'];
  ok(tunable.every((id) => byId.get(id)?.adjustable === true), '置信度下限 / 邮箱域 / 身份字段清单标「可调」');
  const isQty = (s) => /^\d+(\.\d+)?$/.test(String(s ?? '').trim()); // 置信度 / 版本号属量值，保持原样
  ok(rows.every((r) => hasZh(r.item) && (hasZh(r.current_value) || isQty(r.current_value))), '规则项为中文、当前值为中文或纯数值（不直出码值 / 字段码）');
  ok(!rows.some((r) => CODE_RE.test(String(r.current_value))), '当前值不直出 discard_record / personalEmail 一类原始码');
  ok(['整条舍弃', '仅剔除该字段'].includes(String(byId.get('uncertainPolicyInquiry')?.current_value)), `不确定处置口径给中文（${byId.get('uncertainPolicyInquiry')?.current_value}）`);
  ok(String(byId.get('companyFields')?.current_value).includes('公司名称') && String(byId.get('personalFields')?.current_value).includes('个人邮箱'), '身份字段清单给中文名');
  ok(String(byId.get('minConfidence')?.current_value) === (await svc.getAgentReviewRule()).rule.minConfidence.toFixed(2), '置信度下限与生效规则一致');
}

console.log('\n[5] 规则变更：申请 → 审核（禁自审）→ 会签（三方分离）→ 生效版本 +1');
{
  const before = await svc.getAgentReviewRule();
  const p = await svc.proposeAgentRuleChange(A, { minConfidence: 0.3 }, `自测 ${RUN} 调低置信下限`);
  ok(p.status === 'pending_review' && p.warnings.length > 0, `提交后待审核且越界值被强制抬升（告警 ${p.warnings.length} 条）`);
  ok((await svc.getAgentReviewRule()).version === before.version, '未完成审核 + 会签前不生效');

  const list = await svc.listRuleChanges();
  const row = list.find((r) => Number(r.id) === p.id);
  ok(Boolean(row), '申请在列表可见（无需手填编号）');
  ok(row?.rule_label === '境外 Agent 审核规则' && hasZh(row?.change_summary), `规则名与变更内容给中文（${String(row?.change_summary).slice(0, 40)}…）`);
  ok(!/minConfidence|minRedactionConfidence|freeEmailDomains/.test(String(row?.change_summary)), '变更内容不直出字段码 / 配置 JSON');
  ok(row?.status === 'pending_review' && Number(row?.requested_by) === A && String(row?.reason ?? '').includes(RUN), '状态 / 申请人 / 理由齐备');

  const selfReview = await expectThrow(() => svc.reviewRuleChange(A, p.id, true), 409);
  ok(selfReview.hit, '申请人自审 → 409', JSON.stringify(selfReview.body));
  const earlySign = await expectThrow(() => svc.countersignRuleChange(C, p.id), 409);
  ok(earlySign.hit, '未审核直接会签 → 409', JSON.stringify(earlySign.body));

  const rev = await svc.reviewRuleChange(B, p.id, true, `自测 ${RUN} 审核通过`);
  ok(rev.status === 'pending_countersign', '审核通过 → 待会签');
  const sameReviewer = await expectThrow(() => svc.countersignRuleChange(B, p.id), 409);
  ok(sameReviewer.hit, '会签人与审核人同一人 → 409', JSON.stringify(sameReviewer.body));
  const requesterSign = await expectThrow(() => svc.countersignRuleChange(A, p.id), 409);
  ok(requesterSign.hit, '会签人与申请人同一人 → 409', JSON.stringify(requesterSign.body));

  const cs = await svc.countersignRuleChange(C, p.id, `自测 ${RUN} 会签`);
  ok(cs.status === 'approved' && cs.version === before.version + 1, `会签通过即生效，版本 +1（${before.version} → ${cs.version}）`);
  const after = await svc.getAgentReviewRule();
  ok(after.rule.minConfidence >= 0.5, `生效口径仍守合规下限（minConfidence=${after.rule.minConfidence}）`);
  ok(after.rule.requireProductInquiry === true && after.rule.requireCompany === true && after.rule.dropPersonalIdentity === true, '合规强制项不可被变更关闭');
  const rowAfter = (await svc.listRuleChanges()).find((r) => Number(r.id) === p.id);
  ok(rowAfter?.status === 'approved' && Number(rowAfter?.applied_version) === cs.version, '列表同步为已生效并记录生效版本');
  ok(Number(rowAfter?.reviewed_by) === B && Number(rowAfter?.countersigned_by) === C, '审核人 / 会签人留痕可见');

  const rejected = await svc.proposeAgentRuleChange(A, { minRedactionConfidence: 0.9 }, `自测 ${RUN} 驳回分支`);
  const rej = await svc.reviewRuleChange(B, rejected.id, false, `自测 ${RUN} 驳回`);
  ok(rej.status === 'rejected', '审核驳回 → 已驳回（不生效）');
  const signRejected = await expectThrow(() => svc.countersignRuleChange(C, rejected.id), 409);
  ok(signRejected.hit, '已驳回不可会签 → 409', JSON.stringify(signRejected.body));
  ok((await svc.getAgentReviewRule()).version === cs.version, '驳回不产生版本变化');
}

console.log('\n[6] 页面规格 / 菜单 / 字段字典');
{
  const spec = src('apps/web/src/nav/specs/system.ts');
  const menu = src('apps/web/src/nav/menu.ts');
  const labels = src('apps/web/src/pages/ops/labels.ts');
  const cells = src('apps/web/src/pages/ops/cells.tsx');

  const dbBlock = spec.slice(spec.indexOf("'M9/dbcheck': {"), spec.indexOf("'M9/compliance': {"));
  ok(/path: '\/dbcheck\/stats'/.test(dbBlock) && /lists: \[LIST_DBCHECK_ALL, LIST_DBCHECK_ISSUES\]/.test(dbBlock), '自检页：顶部统计 + 两个列表');
  ok(!/\braw:/.test(dbBlock), '自检页不再挂原始 JSON 面板');
  ok(/key: 'item', label: '检查项目'/.test(spec) && /key: 'status', label: '结论'/.test(spec) && /key: 'metric', label: '指标值'/.test(spec), '自检列名为中文');
  ok(/query: \{ onlyIssues: 'true' \}/.test(spec), '「仅失败 / 告警项」列表按参数过滤');

  const cgBlock = spec.slice(spec.indexOf("'M9/compliance': {"));
  ok(/actions: \[ACT_PROPOSE_AGENT_RULE\]/.test(cgBlock) && /lists: \[LIST_GATE_ITEMS, LIST_EXPORT_MANIFEST, LIST_AGENT_RULE, LIST_RULE_CHANGES\]/.test(cgBlock), '合规页：一个页面级操作 + 四个列表');
  ok(!/\braw:/.test(cgBlock), '合规页不再挂原始 JSON 面板');
  ok(/path: '\/compliance\/gate\/items'/.test(spec) && /path: '\/compliance\/export-manifest\/rows'/.test(spec) && /path: '\/compliance\/rules\/sg-agent-review\/items'/.test(spec) && /path: '\/compliance\/rule-changes'/.test(spec), '四个列表各自走逐行接口');
  ok(/rowActions: \[ACT_ATTEST_ROW\]/.test(spec) && /rowActions: \[ACT_RULE_REVIEW, ACT_RULE_COUNTERSIGN\]/.test(spec), '行内联签 / 审核 / 会签');
  ok(/rowDefaults: \{[\s\S]*piaApproved: 'pia_approved'[\s\S]*lawfulBasis: 'lawful_basis'/.test(spec), '联签弹窗按行预填三要素（不必手填）');
  ok(/rowVisible: \(r\) => r\.status === 'pending_review'/.test(spec) && /rowVisible: \(r\) => r\.status === 'pending_countersign'/.test(spec), '审核 / 会签按钮按状态显示');
  ok(/type: 'switch', defaultValue: true/.test(spec), '审核结论用开关（关闭即驳回），不用字符串布尔');
  ok(/key: 'field_label', label: '字段'/.test(spec) && /key: 'change_summary', label: '变更内容'/.test(spec) && /key: 'rule_label', label: '规则'/.test(spec), '列表列取中文标签字段（不直出字段码 / 规则码 / 配置 JSON）');

  const dbMenu = menu.slice(menu.indexOf("key: 'dbcheck'"), menu.indexOf("key: 'compliance'"));
  ok(/sysOnly: true/.test(dbMenu), '数据库自检菜单仅系统管理员可见（dbcheck:view 只授 system_admin）');
  const cgMenu = menu.slice(menu.indexOf("key: 'compliance'"), menu.indexOf("key: 'compliance'") + 600);
  ok(/roles: \['system_admin', 'gm', 'owner'\]/.test(cgMenu), '合规门禁菜单按 compliance:manage 持有者可见');
  ok(/code: 'M9-07'/.test(cgMenu) && !/code: 'M6-01'/.test(cgMenu), '合规门禁功能号改为 M9-07（M9-04 留给工作台任务定义）');

  const need = ['requirement', 'current_value', 'satisfied', 'gate_mode', 'gate_allowed', 'gate_reasons', 'field_label', 'exportable', 'adjustable', 'rule_label', 'change_summary', 'requested_by', 'requested_at', 'reviewed_by', 'reviewed_at', 'review_note', 'countersigned_by', 'countersigned_at', 'countersign_note', 'applied_version', 'review_doc_ref', 'pia_approved', 'export_path_confirmed'];
  const missing = need.filter((k) => !new RegExp(`\\n  ${k}: '`).test(labels));
  ok(missing.length === 0, `字段字典已补中文列名（缺 ${missing.join(',') || '无'}）`);
  ok(/pending_countersign: '待会签'/.test(labels) && /gate_mode: \{/.test(labels) && /fail: '失败'/.test(labels), '状态码 / 门禁结论 / 自检结论均有中文映射');
  ok(/'down', 'dead', 'failed', 'fail'/.test(cells), '自检「失败」结论渲染为红色');

  // 工作台「去联签」深链：attest 是行操作，必须带行定位才能命中门禁三要素行（否则只弹「未包含该编号」）
  const qt = src('apps/web/src/workbench/queueTargets.ts');
  const gateList = spec.slice(spec.indexOf('const LIST_GATE_ITEMS'), spec.indexOf('const LIST_EXPORT_MANIFEST'));
  ok(/case 'pia_task':[\s\S]*?act: 'attest', label: '去联签', focus: 'pia'/.test(qt), '「去联签」内置深链带行定位（focus=pia）');
  ok(/const inherit = act !== undefined && act === builtin\?\.act/.test(qt), '配置驱动入口缺 focus 时沿用内置行定位（DB 无 focus 字段）');
  ok(!/idKey:/.test(gateList), '门禁列表未改主键名（行定位按 id 匹配）');
  ok((await svc.gateItems()).some((r) => String(r.id) === 'pia'), '门禁三要素列表确有 id=pia 行（深链可命中）');
}

console.log('\n[7] 复原自测改动');
{
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    await c.query(`DELETE FROM rule_change_request WHERE org_id=1 AND reason LIKE $1`, [`%${RUN}%`]);
    await c.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND intent='compliance' AND created_at >= $1`, [RUN_START]);
    if (gateBefore) {
      await c.query(`UPDATE compliance_gate SET pia_approved=$1, export_path_confirmed=$2, lawful_basis=$3, review_doc_ref=$4, note=$5 WHERE org_id=1`, [
        gateBefore.pia_approved,
        gateBefore.export_path_confirmed,
        gateBefore.lawful_basis,
        gateBefore.review_doc_ref,
        gateBefore.note,
      ]);
    }
    if (ruleBefore) {
      await c.query(`UPDATE compliance_rule SET config=$1::jsonb, active=$2, version=$3, updated_by=$4 WHERE org_id=1 AND code='sg_agent_review'`, [
        JSON.stringify(ruleBefore.config),
        ruleBefore.active,
        ruleBefore.version,
        ruleBefore.updated_by,
      ]);
    }
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }

  const leftReq = await ownerPool.query(`SELECT count(*)::int n FROM rule_change_request WHERE org_id=1 AND reason LIKE $1`, [`%${RUN}%`]);
  ok(leftReq.rows[0].n === 0, '自测规则变更申请已清理');
  const restored = await svc.getAgentReviewRule();
  ok(restored.version === Number(ruleBefore?.version ?? 1), `境外 Agent 审核规则已复原（version=${restored.version}）`);
  const gateNow = await svc.gateStatus();
  ok(gateNow.allowed === Boolean(gateBefore?.pia_approved && gateBefore?.export_path_confirmed && gateBefore?.lawful_basis), '门禁状态已复原为自测前的联签口径');
  ok((await svc.listRuleChanges()).every((r) => !String(r.reason ?? '').includes(RUN)), '变更列表无自测残留');
}

await ownerPool.end();
await appPool.end();
console.log(`\n${failed === 0 ? '✅ 全部通过' : `❌ 失败 ${failed} 项`}（run=${RUN}）`);
process.exit(failed === 0 ? 0 : 1);

// 自测：M8-05 风控闸门「列表 + 操作」——项目 / 闸门阈值 / 状态 / 操作（修改=审批、动作授权试算）。
// 覆盖（用户口径 2026-12-14）：
//  1) GET items：9 个闸门项目逐行给出 项目 / 阈值 / 状态（不堆原始 JSON）
//  2) 修改 = 审批操作：申请 → 不得自审 → 他人审批 → 自动跑测试集全通过才生效（version+1）
//  3) 驳回不生效；同项目重复申请被拒；非法值/未知项目/空原因被拒
//  4) 测试集未全通过 → 仅落库不生效（active=false）
//  5) 整包直存接口 POST /guardrail/risk-gate 已从控制器撤下（阈值无法绕过审批）
//  6) 动作授权试算仍可用；红线硬规则不可降级
//  7) 迁移 0042：risk_gate:edit 授 gm/owner（含默认基线快照）+ 变更申请索引
// 运行：node --env-file=.env .selftest/risk_gate_selfcheck.mjs（需 icap-api 已 build）
import { readFileSync } from 'node:fs';

const RUN = `rgselfcheck-${Date.now().toString(36)}`;
const { ownerPool, appPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const domain = await import('file:///e:/0-Qoder/0-ICAP/packages/domain/dist/index.js');
const { GuardrailService } = await import('file:///e:/0-Qoder/0-ICAP/apps/icap-api/dist/guardrail/guardrail.service.js');

const svc = new GuardrailService();
const REQUESTER = 9001;
const APPROVER = 9002;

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
const readGate = async () => {
  const { rows } = await ownerPool.query(
    `SELECT config, suite_result, active, version FROM risk_gate_config WHERE org_id=1 AND code='default' AND deleted_at IS NULL`,
  );
  return rows[0] ?? null;
};
const effectiveOf = (row) => domain.validateRiskGateConfig(row?.config ?? {}).effective;
const valueOf = (cfg, key) => JSON.stringify(domain.readRiskGateItemValue(cfg, key));

const before = await readGate();
const beforeCfg = effectiveOf(before);
/** 页面不得直出的内部码（关键词码 + 付款风险档位码）。 */
const CODE_RE = /(sanctioned|embargo|denied_party|open_account|consignment|100%_credit|low_medium|medium|extreme|\bhigh\b|\blow\b)/i;
console.log(`\n[0] 迁移 0042：能力授予 + 索引（run=${RUN}）`);
{
  const perm = await ownerPool.query(`SELECT role_code, effect FROM icap_role_permission WHERE org_id=1 AND capability='risk_gate:edit' ORDER BY role_code`);
  const allowed = perm.rows.filter((r) => r.effect === 'allow').map((r) => r.role_code);
  ok(['system_admin', 'gm', 'owner'].every((r) => allowed.includes(r)), `risk_gate:edit 已授 system_admin/gm/owner（实际 ${allowed.join(',')}）`);
  const snap = await ownerPool.query(`SELECT role_code FROM icap_role_permission_default WHERE org_id=1 AND capability='risk_gate:edit' AND effect='allow'`);
  const snapRoles = snap.rows.map((r) => r.role_code);
  ok(['gm', 'owner'].every((r) => snapRoles.includes(r)), `默认基线快照已同步（${snapRoles.join(',')}）`);
  const idx = await ownerPool.query(`SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='idx_rcr_rule_status'`);
  ok(idx.rows.length === 1, '变更申请索引 idx_rcr_rule_status 已建');
}

console.log('\n[1] 列表：项目 / 闸门阈值 / 状态（展示一律中文，不露字段码）');
{
  const items = await svc.listRiskGateItems();
  ok(items.length === domain.RISK_GATE_ITEMS.length, `逐项列出全部闸门项目（${items.length} 行）`);
  ok(
    items.every((r) => typeof r.item === 'string' && r.item.length > 0 && typeof r.threshold === 'string' && r.threshold.length > 0 && ['active', 'pending_review', 'inactive'].includes(String(r.status))),
    '每行均含 项目 / 闸门阈值 / 状态 三要素',
  );
  ok(items.filter((r) => r.hard_rule === true).length === 2, '硬规则项标注 2 条（付款拒绝档、红线关键词）');
  const levels = items.find((r) => r.id === 'paymentRiskAsk');
  ok(Array.isArray(levels?.options) && levels.options.length === domain.PAYMENT_RISK_LEVELS.length, '档位型项目带可选项（供修改弹窗渲染）');
  ok(items.every((r) => typeof r.hint === 'string' && r.hint.length > 0), '每行带一句填写约束（弹窗内不堆说明）');
  // 页面纪律：阈值列、弹窗初值、下拉文本一律中文，不得直出字段码 / 英文件位。
  ok(items.every((r) => !CODE_RE.test(String(r.threshold))), '阈值列不露英文码 / 英文件位');
  ok(
    items.every((r) =>
      r.value_type === 'levels' || r.value_type === 'keywords'
        ? Array.isArray(r.value) && r.value.every((x) => !CODE_RE.test(String(x)))
        : typeof r.value === 'number',
    ),
    '弹窗初值：数组项全中文、数值项保留数字（不丢初值）',
  );
  ok(
    Array.isArray(levels?.options) && levels.options.every((o) => typeof o?.label === 'string' && o.label !== '' && !CODE_RE.test(o.label)),
    '档位候选文本为中文（提交仍为码）',
  );
  console.log(`    示例：${items.slice(0, 3).map((r) => `${r.item}=${r.threshold}[${r.status}]`).join(' | ')}`);
}

console.log('\n[2] 修改 = 审批操作：申请 → 不得自审 → 他人审批 → 测试集全通过才生效');
const passCandidates = [
  { item: 'largeAmountUsd', value: 45000 },
  { item: 'batchApprovalThreshold', value: 600 },
  { item: 'veryLargeAmountUsd', value: 250000 },
  { item: 'discount.supervisorMax', value: 0.12 },
];
const suiteOf = (c) => domain.runGateTestSuite(domain.validateRiskGateConfig(domain.applyRiskGateItem(beforeCfg, c.item, c.value)).effective);
const passList = passCandidates.filter((c) => suiteOf(c).allPassed && valueOf(beforeCfg, c.item) !== JSON.stringify(c.value));
ok(passList.length >= 2, `找到可用于正向验证的阈值变更（${passList.map((c) => c.item).join(',')}）`);
const passCand = passList[0];
const rejectCand = passList[1];
let appliedVersion = 0;
{
  const p = await svc.proposeRiskGateChange({ item: passCand.item, value: passCand.value, reason: `自测 ${RUN}：正向审批` }, REQUESTER);
  ok(p.status === 'pending_review', `申请已提交待审批（id=${p.id}）`);

  const mid = await readGate();
  ok(valueOf(effectiveOf(mid), passCand.item) === valueOf(beforeCfg, passCand.item), '未审批前阈值未变（申请不等于生效）');

  const row = (await svc.listRiskGateItems()).find((r) => r.id === passCand.item);
  ok(row?.status === 'pending_review' && Number(row?.pending_id) === p.id, '该行状态转为「变更待审批」并带在途申请号');
  ok(String(row?.threshold).includes('→') && String(row?.threshold).includes('待审批'), `阈值列显示 现值 → 申请值（${row?.threshold}）`);

  const dup = await expectThrow(() => svc.proposeRiskGateChange({ item: passCand.item, value: passCand.value, reason: `自测 ${RUN}：重复申请` }, APPROVER), 409);
  ok(dup.hit, '同项目已有在途申请 → 409', JSON.stringify(dup.body));

  const self = await expectThrow(() => svc.approveRiskGateChange(p.id, REQUESTER), 409);
  ok(self.hit, '不得自审 → 409', JSON.stringify(self.body));

  const ap = await svc.approveRiskGateChange(p.id, APPROVER);
  appliedVersion = ap.version;
  ok(ap.status === 'approved' && ap.activated === true && ap.suite.allPassed === true, `他人审批通过 → 生效（测试集 ${ap.suite.passed}/${ap.suite.total}）`);
  const after = await readGate();
  ok(valueOf(effectiveOf(after), passCand.item) === JSON.stringify(passCand.value), `阈值已写回（${passCand.item}=${passCand.value}）`);
  ok(Number(after.version) === Number(before?.version ?? 0) + 1 && after.active === true, `配置版本 +1 且生效（version=${after.version}）`);
  const reqRow = await ownerPool.query(`SELECT status, requested_by, reviewed_by, applied_version FROM rule_change_request WHERE org_id=1 AND id=$1`, [p.id]);
  ok(
    reqRow.rows[0]?.status === 'approved' && Number(reqRow.rows[0].requested_by) === REQUESTER && Number(reqRow.rows[0].reviewed_by) === APPROVER && Number(reqRow.rows[0].applied_version) === ap.version,
    '申请单留痕：申请人 / 审批人分离 + 生效版本',
  );

  const again = await expectThrow(() => svc.approveRiskGateChange(p.id, APPROVER), 409);
  ok(again.hit, '已审批的申请不可重复审批 → 409', JSON.stringify(again.body));
}

console.log('\n[3] 驳回：变更不生效');
{
  const p = await svc.proposeRiskGateChange({ item: rejectCand.item, value: rejectCand.value, reason: `自测 ${RUN}：驳回路径` }, REQUESTER);
  const rj = await svc.rejectRiskGateChange(p.id, APPROVER);
  ok(rj.status === 'rejected', '驳回成功');
  const now = await readGate();
  ok(valueOf(effectiveOf(now), rejectCand.item) === valueOf(beforeCfg, rejectCand.item), '驳回后阈值保持原值');
  const row = (await svc.listRiskGateItems()).find((r) => r.id === rejectCand.item);
  ok(row?.status !== 'pending_review' && row?.pending_id == null, '该行恢复无在途申请');
}

console.log('\n[4] 非法输入硬拦');
{
  const unknown = await expectThrow(() => svc.proposeRiskGateChange({ item: 'not.a.gate', value: 1, reason: `自测 ${RUN}` }, REQUESTER), 400);
  ok(unknown.hit, '未知闸门项目 → 400', JSON.stringify(unknown.body));
  const noReason = await expectThrow(() => svc.proposeRiskGateChange({ item: 'largeAmountUsd', value: 45000, reason: '   ' }, REQUESTER), 400);
  ok(noReason.hit, '修改原因为空 → 400', JSON.stringify(noReason.body));
  const badValue = await expectThrow(() => svc.proposeRiskGateChange({ item: 'largeAmountUsd', value: 'abc', reason: `自测 ${RUN}` }, REQUESTER), 400);
  ok(badValue.hit, '阈值非法 → 400', JSON.stringify(badValue.body));
  const badLevel = await expectThrow(() => svc.proposeRiskGateChange({ item: 'paymentRiskAsk', value: ['nope'], reason: `自测 ${RUN}` }, REQUESTER), 400);
  ok(badLevel.hit, '非法付款风险档位 → 400', JSON.stringify(badLevel.body));
  const emptyKeywords = await expectThrow(() => svc.proposeRiskGateChange({ item: 'redlines', value: [], reason: `自测 ${RUN}` }, REQUESTER), 400);
  ok(emptyKeywords.hit, '红线关键词清空 → 400（硬规则不可掏空）', JSON.stringify(emptyKeywords.body));
}

console.log('\n[4b] 页面提交中文名 → 落库仍为整组关键词 / 权威档位码');
{
  const p1 = await svc.proposeRiskGateChange({ item: 'highRiskClauses', value: '赊销（O/A）、寄售', reason: `自测 ${RUN}：中文名提交` }, REQUESTER);
  const r1 = await ownerPool.query(`SELECT proposed_config FROM rule_change_request WHERE org_id=1 AND id=$1`, [p1.id]);
  const v1 = r1.rows[0]?.proposed_config?.value;
  ok(
    Array.isArray(v1) && v1.includes('O/A') && v1.includes('open_account') && v1.includes('consignment'),
    `中文名展开为整组关键词（${JSON.stringify(v1)}）`,
  );
  await svc.rejectRiskGateChange(p1.id, APPROVER);

  const p2 = await svc.proposeRiskGateChange({ item: 'paymentRiskAsk', value: ['中', '高'], reason: `自测 ${RUN}：中文档位` }, REQUESTER);
  const r2 = await ownerPool.query(`SELECT proposed_config FROM rule_change_request WHERE org_id=1 AND id=$1`, [p2.id]);
  const v2 = r2.rows[0]?.proposed_config?.value;
  ok(JSON.stringify(v2) === JSON.stringify(['medium', 'high']), `中文档位名归一回存储码（${JSON.stringify(v2)}）`);
  await svc.rejectRiskGateChange(p2.id, APPROVER);

  const now = await readGate();
  ok(
    valueOf(effectiveOf(now), 'highRiskClauses') === valueOf(beforeCfg, 'highRiskClauses') && valueOf(effectiveOf(now), 'paymentRiskAsk') === valueOf(beforeCfg, 'paymentRiskAsk'),
    '未审批的申请不改动生效阈值',
  );
}

console.log('\n[5] 测试集未全通过 → 仅落库不生效');
{
  const failCandidates = [
    { item: 'largeAmountUsd', value: 60000 },
    { item: 'paymentRiskAsk', value: ['low'] },
    { item: 'discount.supervisorMax', value: 0.5 },
  ];
  const failCand = failCandidates.find((c) => !suiteOf(c).allPassed);
  if (!failCand) {
    console.log('    （未找到可致测试集失败的候选，跳过）');
  } else {
    // 本步会把生效配置置为 inactive，必须自带复原（即使中途抛错也不留痕在线上）。
    try {
      const p = await svc.proposeRiskGateChange({ item: failCand.item, value: failCand.value, reason: `自测 ${RUN}：测试集失败路径` }, REQUESTER);
      const ap = await svc.approveRiskGateChange(p.id, APPROVER);
      ok(ap.activated === false && ap.suite.allPassed === false, `测试集未全通过（${ap.suite.passed}/${ap.suite.total}）→ 未生效`);
      const now = await readGate();
      ok(now.active === false, '配置落库但 active=false（不参与线上判定）');
    } finally {
      if (before) {
        await ownerPool.query(
          `UPDATE risk_gate_config SET config=$1::jsonb, suite_result=$2::jsonb, active=$3, version=version+1, updated_at=now()
            WHERE org_id=1 AND code='default'`,
          [JSON.stringify(before.config), JSON.stringify(before.suite_result ?? null), before.active],
        );
      } else {
        await ownerPool.query(`DELETE FROM risk_gate_config WHERE org_id=1 AND code='default'`);
      }
    }
  }
}

console.log('\n[6] 整包直存接口已撤下（阈值无法绕过审批）');
{
  const src = readFileSync('e:/0-Qoder/0-ICAP/apps/icap-api/src/guardrail/guardrail.controller.ts', 'utf8');
  ok(!/@Post\('risk-gate'\)/.test(src), '控制器已无 POST /guardrail/risk-gate（整包直存）');
  ok(/@Get\('risk-gate\/items'\)/.test(src) && /@Post\('risk-gate\/change'\)/.test(src), '已提供 items 列表 + 变更申请端点');
}

console.log('\n[7] 动作授权试算仍可用（硬规则不可降级）');
{
  const allow = await svc.evaluateAction({ tool: 'quotation.approve', tier: 'commit', discountRate: 0.02, amountUsd: 1200, paymentRisk: 'low' }, REQUESTER);
  ok(['allow', 'ask', 'deny'].includes(allow.decision), `试算返回三态判定（${allow.decision}）`);
  const redline = await svc.evaluateAction({ tool: 'quotation.approve', tier: 'commit', text: 'this counterparty is sanctioned', amountUsd: 1200, paymentRisk: 'low' }, REQUESTER);
  ok(redline.decision === 'deny', `命中红线直接拒绝（${redline.decision}）`);
}

console.log('\n[8] 复原自测改动');
{
  if (before) {
    await ownerPool.query(
      `UPDATE risk_gate_config SET config=$1::jsonb, suite_result=$2::jsonb, active=$3, version=version+1, updated_at=now()
        WHERE org_id=1 AND code='default'`,
      [JSON.stringify(before.config), JSON.stringify(before.suite_result ?? null), before.active],
    );
  } else {
    await ownerPool.query(`DELETE FROM risk_gate_config WHERE org_id=1 AND code='default'`);
  }
  await ownerPool.query(`DELETE FROM rule_change_request WHERE org_id=1 AND rule_code='risk_gate' AND reason LIKE $1`, [`%${RUN}%`]);
  const restored = await readGate();
  const restoredCfg = effectiveOf(restored);
  ok(
    domain.RISK_GATE_ITEMS.every((d) => valueOf(restoredCfg, d.key) === valueOf(beforeCfg, d.key)) && restored?.active === (before?.active ?? undefined),
    '全部闸门阈值已复原为自测前口径',
  );
  const leftover = await ownerPool.query(`SELECT count(*)::int n FROM rule_change_request WHERE org_id=1 AND rule_code='risk_gate' AND status='pending_review'`);
  ok(leftover.rows[0].n === 0, '无残留待审批申请');
  console.log(`    复原后版本 version=${restored?.version}（原 ${before?.version ?? '无行'}，审批生效版本 ${appliedVersion}）`);
}

await ownerPool.end();
await appPool.end();
console.log(`\n${failed === 0 ? '✅ 全部通过' : `❌ 失败 ${failed} 项`}（run=${RUN}）`);
process.exit(failed === 0 ? 0 : 1);

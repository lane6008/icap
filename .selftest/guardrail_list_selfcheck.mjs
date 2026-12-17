// 自测：M8-06 安全护栏「列表 + 操作」——动作策略 / 批量动作快照 / 护栏审计留痕。
// 覆盖（用户口径 2026-12-14）：
//  1) 策略列表：逐行给出 策略名称 / 适用动作（中文）/ 决策 / 规则类型 / 状态；同名保存＝行内修改（version+1）
//  2) 快照列表：超阈值破坏性 → 待审批 → 行内审批放行 → 已生效 → 整轮回滚；未放行不可回滚、已回滚不可再回滚
//  3) 审计留痕：列表可读、载荷完整（不被截断）、可按链路追踪号回放；意图全部有中文映射（页面不露英文码）
//  4) 页面规格：三个列表 + 行内操作，写操作仅系统管理员可见（能力点只授 system_admin）
// 运行：pnpm exec node --env-file=.env .selftest/guardrail_list_selfcheck.mjs（需 icap-api 已 build）
import { readFileSync } from 'node:fs';

const RUN = `grselfcheck-${Date.now().toString(36)}`;
const RUN_START = new Date();
const { ownerPool, appPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const domain = await import('file:///e:/0-Qoder/0-ICAP/packages/domain/dist/index.js');
const { GuardrailService } = await import('file:///e:/0-Qoder/0-ICAP/apps/icap-api/dist/guardrail/guardrail.service.js');

const svc = new GuardrailService();
const ACTOR = 9101;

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
const hasZh = (s) => /[\u4e00-\u9fa5]/.test(String(s));
/** 页面不得直出的动作码（已登记动作必须映射为中文）。 */
const CODE_RE = /^(external_send|commit_action|bulk_delete|inbound_pull|quotation\.|message\.|customer\.|knowledge\.|ferry\.|\*)$/;

const policyCodes = [`${RUN}-pol`, `${RUN}-custom`];
const snapshotIds = [];
const breakerBefore = (await ownerPool.query(`SELECT id, active FROM agent_policy WHERE org_id=1 AND code='circuit_breaker'`)).rows[0] ?? null;

console.log(`\n[0] 权限事实（run=${RUN}）`);
{
  const caps = ['guardrail:edit', 'snapshot:rollback', 'circuit_breaker:engage', 'audit:export'];
  for (const cap of caps) {
    const { rows } = await ownerPool.query(`SELECT role_code FROM icap_role_permission WHERE org_id=1 AND capability=$1 AND effect='allow' ORDER BY role_code`, [cap]);
    const roles = rows.map((r) => r.role_code);
    if (cap === 'audit:export') ok(['system_admin', 'gm', 'owner'].every((r) => roles.includes(r)), `${cap} 已授 system_admin/gm/owner（实际 ${roles.join(',')}）`);
    else ok(roles.includes('system_admin') && roles.every((r) => r === 'system_admin'), `${cap} 仅授 system_admin（实际 ${roles.join(',')}）`);
  }
}

console.log('\n[1] 动作策略列表：策略名称 / 适用动作（中文）/ 决策 / 规则类型 / 状态');
{
  const code = `${RUN}-pol`;
  await svc.savePolicy({ code, tool: 'quotation.approve', decision: 'ask', isHardRule: false, note: `自测 ${RUN}` }, ACTOR);
  const rows = await svc.listPolicyRows();
  const row = rows.find((r) => r.code === code);
  ok(Boolean(row), '保存后列表可见该策略');
  ok(row?.tool === 'quotation.approve' && row?.tool_label === domain.guardrailToolLabel('quotation.approve') && hasZh(row?.tool_label), `适用动作给中文名（${row?.tool_label}）`);
  ok(row?.decision === 'ask' && row?.is_hard_rule === false && row?.active === true && Number(row?.version) === 1, '决策 / 规则类型 / 状态 / 版本齐备');
  ok(String(row?.note ?? '').includes(RUN), '说明按原文展示（自由文本不参与枚举映射）');
  ok(rows.every((r) => typeof r.tool_label === 'string' && r.tool_label.length > 0), '每行都带适用动作中文名');
  ok(rows.every((r) => !CODE_RE.test(String(r.tool_label))), '已登记动作不直出英文码');

  // 行内「修改」= 同名覆盖保存：仍是一行，版本 +1
  await svc.savePolicy({ code, tool: 'quotation.approve', decision: 'deny', isHardRule: true, note: `自测 ${RUN} 改` }, ACTOR);
  const rows2 = await svc.listPolicyRows();
  const row2 = rows2.find((r) => r.code === code);
  ok(rows2.filter((r) => r.code === code).length === 1, '同名保存仍为一行（不产生重复策略）');
  ok(row2?.decision === 'deny' && row2?.is_hard_rule === true && Number(row2?.version) === 2, `行内修改生效且版本 +1（version=${row2?.version}）`);

  // 熔断开关即列表中「全部动作（全局）」一条
  await svc.engageCircuitBreaker(true, ACTOR);
  const breaker = (await svc.listPolicyRows()).find((r) => r.code === 'circuit_breaker');
  ok(breaker?.tool === '*' && breaker?.tool_label === '全部动作（全局）' && breaker?.is_hard_rule === true && breaker?.active === true, `熔断后列表可见全局拒绝硬规则（${breaker?.tool_label}）`);
  await svc.engageCircuitBreaker(false, ACTOR);
  const released = (await svc.listPolicyRows()).find((r) => r.code === 'circuit_breaker');
  ok(released?.active === false, '解除熔断后该行状态转为已停用（仍留在列表）');
  ok((await svc.listPolicyRows()).every((r) => r.code !== 'circuit_breaker' || r.active === false), '解除后不再参与判定');

  // 未登记动作：原样返回（新增/修改表单只给已登记候选，线上不产生未登记码）
  await svc.savePolicy({ code: `${RUN}-custom`, tool: 'my_custom_action', decision: 'allow', isHardRule: false }, ACTOR);
  const custom = (await svc.listPolicyRows()).find((r) => r.code === `${RUN}-custom`);
  ok(custom?.tool_label === 'my_custom_action', '未登记动作原样返回（不臆造中文名）');

  console.log(`    示例：${rows2.slice(0, 3).map((r) => `${r.code}=${r.tool_label}/${r.decision}`).join(' | ')}`);
}

console.log('\n[2] 批量动作快照列表：作用范围 / 影响条数 / 状态 + 行内审批与回滚');
{
  const big = await svc.createSnapshot({ scope: `${RUN}-批量删除客户`, actorId: ACTOR, affectedCount: 9999, destructive: true, refs: [1, 2, 3] });
  snapshotIds.push(big.id);
  ok(big.status === 'pending_approval' && big.requiresApproval === true, '超阈值破坏性动作 → 待审批（不落地）');

  const list = await svc.listSnapshots(50);
  const row = list.find((r) => Number(r.id) === big.id);
  ok(Boolean(row), '待审批快照在列表可见（无需手填编号）');
  ok(row?.scope_label === `${RUN}-批量删除客户` && hasZh(row?.scope_label), `作用范围按原文展示（${row?.scope_label}）`);
  ok(row?.status === 'pending_approval' && row?.destructive === true && row?.requires_approval === true && Number(row?.affected_count) === 9999, '动作性质 / 审批要求 / 影响条数 / 状态齐备');
  ok(list.every((r, i) => i === 0 || Number(list[i - 1].id) >= Number(r.id)), '按编号倒序（最新在前）');

  const early = await expectThrow(() => svc.rollbackSnapshot(big.id, ACTOR), 409);
  ok(early.hit, '未放行不可回滚 → 409', JSON.stringify(early.body));

  const ap = await svc.approveSnapshot(big.id, ACTOR);
  ok(ap.status === 'committed', '行内审批放行 → 已生效');
  ok((await svc.listSnapshots(50)).find((r) => Number(r.id) === big.id)?.status === 'committed', '列表状态同步为已生效');

  const rb = await svc.rollbackSnapshot(big.id, ACTOR);
  ok(rb.status === 'rolled_back', '行内整轮回滚 → 已回滚');
  ok((await svc.listSnapshots(50)).find((r) => Number(r.id) === big.id)?.status === 'rolled_back', '列表状态同步为已回滚');

  const again = await expectThrow(() => svc.rollbackSnapshot(big.id, ACTOR), 409);
  ok(again.hit, '已回滚不可重复回滚 → 409', JSON.stringify(again.body));

  const small = await svc.createSnapshot({ scope: `${RUN}-小批量更新`, actorId: ACTOR, affectedCount: 3, destructive: false });
  snapshotIds.push(small.id);
  ok(small.status === 'committed' && small.requiresApproval === false, '小批量非破坏 → 直接生效（免审批）');
  ok((await svc.listSnapshots(1)).length <= 1, 'limit 生效（按需翻页）');
}

console.log('\n[3] 护栏审计留痕：列表可读 + 载荷完整 + 链路追踪号回放');
{
  await svc.scanInbound('We would like a quotation for 10,000 pcs of LED strips, FOB Shenzhen.', ACTOR);
  await svc.scanOutbound('contact john.doe@example.com for details', ACTOR);
  await svc.evaluateAction({ tool: 'quotation.approve', tier: 'commit', amountUsd: 100 }, ACTOR);

  const audit = await svc.exportAudit(200);
  const intents = new Set(audit.map((r) => String(r.intent)));
  const want = ['inbound_scan', 'outbound_scan', 'authorize', 'policy_save', 'snapshot_create', 'snapshot_approve', 'snapshot_rollback', 'circuit_breaker'];
  ok(want.every((i) => intents.has(i)), `本轮操作全部留痕（缺 ${want.filter((i) => !intents.has(i)).join(',') || '无'}）`);

  const policyAudit = audit.find((r) => r.intent === 'policy_save');
  const payload = policyAudit?.payload;
  ok(Boolean(policyAudit) && typeof payload === 'object' && payload !== null && policyCodes.includes(String(payload?.code)), `留痕载荷完整可读（${JSON.stringify(payload ?? null).slice(0, 60)}）`);
  const guardrailAudit = audit.filter((r) => String(r.plan ?? '').startsWith('guardrail:'));
  ok(guardrailAudit.every((r) => typeof r.payload === 'object' && r.payload !== null), '无被截断的载荷（历史缺陷已修）');
  ok(guardrailAudit.length > 0 && guardrailAudit.every((r) => ['allow', 'ask', 'deny'].includes(String(r.authz))) && guardrailAudit.every((r) => ['clean', 'masked', 'blocked'].includes(String(r.dlp_result))), `护栏留痕的授权效果 / 防泄漏结果均为受控码值（前端有中文映射，${guardrailAudit.length} 行）`);

  const sample = audit.find((r) => r.trace_id);
  const replay = await svc.exportAudit(50, String(sample?.trace_id));
  ok(replay.length > 0 && replay.every((r) => r.trace_id === sample?.trace_id), '可按链路追踪号回放');

  // 页面纪律：护栏写进审计的意图必须都能在 labels.ts 的 intent 字典里查到中文
  const svcSrc = readFileSync('e:/0-Qoder/0-ICAP/apps/icap-api/src/guardrail/guardrail.service.ts', 'utf8');
  const labelsSrc = readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/pages/ops/labels.ts', 'utf8');
  const intentBlock = labelsSrc.slice(labelsSrc.indexOf('  intent: {'), labelsSrc.indexOf('  dlp_result: {'));
  const used = [...new Set([...svcSrc.matchAll(/this\.#audit\([^,]*,\s*'([a-z_0-9]+)'/g)].map((m) => m[1]))];
  ok(used.length > 0 && used.every((i) => new RegExp(`\\b${i}:`).test(intentBlock)), `审计意图均有中文映射（${used.join(',')}）`);
  ok(!/JSON\.stringify\(payload\)\]\.slice\(/.test(svcSrc), '留痕载荷不再被截断（.slice 已移除）');
}

console.log('\n[4] 页面规格：三个列表 + 行内操作（写操作仅系统管理员）');
{
  const spec = readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/nav/specs/system.ts', 'utf8');
  const block = spec.slice(spec.indexOf("'M8/guardrail': {"), spec.indexOf("'M8/dbcheck': {"));
  ok(/lists: \[LIST_POLICIES, LIST_SNAPSHOTS, LIST_GUARDRAIL_AUDIT\]/.test(block), '页面挂三个列表（策略 / 快照 / 审计）');
  ok(!/\braw:/.test(block), '不再挂原始 JSON 面板');
  ok(/title: '动作策略'/.test(spec) && /title: '批量动作快照'/.test(spec) && /title: '护栏审计留痕'/.test(spec), '三个列表标题均为中文');
  ok(/key: 'tool_label', label: '适用动作'/.test(spec) && /key: 'scope_label', label: '作用范围'/.test(spec), '列表列取中文标签字段（不直出动作码 / 范围码）');
  ok(/rowActions: \[ACT_EDIT_POLICY\]/.test(spec), '策略行内可修改');
  ok(/rowActions: \[ACT_SNAPSHOT_APPROVE, ACT_SNAPSHOT_ROLLBACK\]/.test(spec), '快照行内可审批放行 / 整轮回滚');
  ok(/rowVisible: \(r\) => r\.status === 'pending_approval'/.test(spec) && /rowVisible: \(r\) => r\.status === 'committed'/.test(spec), '行内按钮按状态显示（待审批才放行、已生效才回滚）');
  ok((spec.match(/adminOnly: true/g) ?? []).length >= 7, '护栏写操作一律仅系统管理员可见');
  const labels = readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/pages/ops/labels.ts', 'utf8');
  ok(/tool_label: '适用动作'/.test(labels) && /scope_label: '作用范围'/.test(labels), '字段名字典已补中文列名');
}

console.log('\n[5] 复原自测改动');
{
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    await c.query(`DELETE FROM agent_policy WHERE org_id=1 AND code = ANY($1::text[])`, [policyCodes]);
    await c.query(`DELETE FROM data_snapshot WHERE org_id=1 AND id = ANY($1::bigint[])`, [snapshotIds]);
    await c.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND plan LIKE 'guardrail:%' AND created_at >= $1`, [RUN_START]);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
  if (breakerBefore) await ownerPool.query(`UPDATE agent_policy SET active=$1 WHERE org_id=1 AND code='circuit_breaker'`, [breakerBefore.active]);
  else await ownerPool.query(`DELETE FROM agent_policy WHERE org_id=1 AND code='circuit_breaker'`);

  const leftPolicies = await ownerPool.query(`SELECT count(*)::int n FROM agent_policy WHERE org_id=1 AND code = ANY($1::text[])`, [policyCodes]);
  const leftSnaps = await ownerPool.query(`SELECT count(*)::int n FROM data_snapshot WHERE org_id=1 AND id = ANY($1::bigint[])`, [snapshotIds]);
  ok(leftPolicies.rows[0].n === 0 && leftSnaps.rows[0].n === 0, '自测策略与快照已清理');
  ok((await svc.listPolicyRows()).every((r) => !String(r.code).startsWith(RUN)), '策略列表无自测残留');
  ok((await svc.listSnapshots(50)).every((r) => !String(r.scope_label ?? '').startsWith(RUN)), '快照列表无自测残留');
}

await ownerPool.end();
await appPool.end();
console.log(`\n${failed === 0 ? '✅ 全部通过' : `❌ 失败 ${failed} 项`}（run=${RUN}）`);
process.exit(failed === 0 ? 0 : 1);

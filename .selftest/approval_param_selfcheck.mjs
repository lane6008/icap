// 自测：M6-09「唯一执行规则定义」（迁移 0072）——台账结构化 {when, then} 编辑闭环 + 执行侧实时读改行为。
// 直连 ApprovalService / ApprovalRegistryService（不经 HTTP），跑完复原。
// 运行：pnpm exec node --env-file=.env .selftest/approval_param_selfcheck.mjs（需 @icap/domain 与 icap-api 已 build）
const { appPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const { ApprovalService } = await import('file:///e:/0-Qoder/0-ICAP/apps/icap-api/dist/approval/approval.service.js');
const { ApprovalRegistryService } = await import('file:///e:/0-Qoder/0-ICAP/apps/icap-api/dist/approval/approval-registry.service.js');

const svc = new ApprovalService();
const reg = new ApprovalRegistryService();
const ACTOR = Number((await appPool.query(`SELECT id FROM icap_user WHERE username='admin' AND deleted_at IS NULL`)).rows[0]?.id ?? 1);

let failed = 0;
const ok = (cond, msg, extra = '') => {
  if (cond) console.log(`  OK ${msg}`);
  else {
    failed += 1;
    console.log(`  BAD ${msg} ${extra}`);
  }
};
const statusOf = (e) => (typeof e?.getStatus === 'function' ? e.getStatus() : 0);
const expectThrow = async (fn, want) => {
  try {
    await fn();
    return { hit: false, status: 0 };
  } catch (e) {
    return { hit: statusOf(e) === want, status: statusOf(e), msg: e?.getResponse?.() ?? e?.message };
  }
};

console.log(`\n[M6-09 0072] 结构化执行定义 {when,then} / 动作枚举 / 执行侧实时读（actor=${ACTOR}）`);

const list = await svc.list({ limit: 500 });

// 1) 内置行随行下发结构化词表视图 enforcer_spec（触发字段 + 动作枚举 + 锁定标记）
const tier = list.find((r) => r.enforcer_key === 'quotation.tier');
ok(!!tier, '列表含 quotation.tier 内置行');
ok(tier?.rules && tier.rules.then === 'require_approval', `quotation.tier rules 为 {when,then}（then=${tier?.rules?.then}）`);
ok(tier?.rules && typeof tier.rules.when === 'object' && !Array.isArray(tier.rules.when), `quotation.tier rules.when 为对象（${JSON.stringify(tier?.rules?.when)?.slice(0, 40)}）`);
ok(tier?.enforcer_spec && Array.isArray(tier.enforcer_spec.when) && tier.enforcer_spec.when.length === 5, `quotation.tier enforcer_spec.when 5 个触发字段（实际 ${tier?.enforcer_spec?.when?.length}）`);
ok(tier?.enforcer_spec?.locked_then === true, `quotation.tier 动作锁定（locked_then=${tier?.enforcer_spec?.locked_then}）`);
ok(tier?.action_text && tier.action_text !== '—', `列表执行动作列中文（${tier?.action_text}）`);
const draft = list.find((r) => r.enforcer_key === 'draft.review');
ok(draft?.mandatory === true, `draft.review mandatory=true（实际 ${draft?.mandatory}）`);
ok(draft?.enforcer_spec?.locked_then === true, `draft.review 动作锁定 require_manual_review`);

// 2) 结构化编辑闭环：改 quotation.tier 触发阈值（when）→ 回读 → 复原
const origRules = JSON.stringify(tier.rules);
{
  const r = await svc.update(Number(tier.id), { rulesJson: JSON.stringify({ when: { amountGmMinUsd: 25000 }, then: 'require_approval' }) }, ACTOR);
  ok(r?.rules?.when?.amountGmMinUsd === 25000, `改触发阈值落 rules.when（实际 ${r?.rules?.when?.amountGmMinUsd}）`);
  const back = await svc.detail(Number(tier.id));
  ok(back?.rules?.then === 'require_approval', `回读 then 一致（${back?.rules?.then}）`);
}
// 2a) 旧扁平形状兼容（0071）：整包视作 when，then 回退缺省
{
  const r = await svc.update(Number(tier.id), { rulesJson: JSON.stringify({ amountGmMinUsd: 33000 }) }, ACTOR);
  ok(r?.rules?.when?.amountGmMinUsd === 33000 && r?.rules?.then === 'require_approval', `旧扁平兼容为 {when,then}（${JSON.stringify(r?.rules)?.slice(0, 50)}）`);
}
// 2b) 未知触发键拒绝 400
{
  const t = await expectThrow(() => svc.update(Number(tier.id), { rulesJson: JSON.stringify({ when: { notAKey: 1 }, then: 'require_approval' }) }, ACTOR), 400);
  ok(t.hit, `未知触发键拒绝 400（status=${t.status}）`, t.msg ? String(t.msg).slice(0, 50) : '');
}
// 2c) 锁定动作被拒（quotation.tier then 只能 require_approval）
{
  const t = await expectThrow(() => svc.update(Number(tier.id), { rulesJson: JSON.stringify({ when: {}, then: 'auto_apply' }) }, ACTOR), 400);
  ok(t.hit, `铁律行动作锁定：改 then 拒绝 400（status=${t.status}）`, t.msg ? String(t.msg).slice(0, 50) : '');
}
// 复原原始 rules
{
  const r = await svc.update(Number(tier.id), { rulesJson: origRules }, ACTOR);
  ok(r?.rules?.when?.amountGmMinUsd === JSON.parse(origRules).when.amountGmMinUsd, `复原 quotation.tier rules（现 ${JSON.stringify(r?.rules?.when)?.slice(0, 40)}）`);
}

// 3) 合规强制行停用锁死：draft.review（mandatory=true）置 enabled=false → 400
{
  const t = await expectThrow(() => svc.update(Number(draft.id), { enabled: false }, ACTOR), 400);
  ok(t.hit, `强制行停用拒绝 400（status=${t.status}）`, t.msg ? String(t.msg).slice(0, 40) : '');
}

// 4) 执行侧实时读台账（改这里=改行为）
{
  // 4a quotation.tier 触发阈值：写 42000 → reg.quotTier() 实时读到 42000 → 复原
  await svc.update(Number(tier.id), { rulesJson: JSON.stringify({ when: { amountGmMinUsd: 42000 }, then: 'require_approval' }) }, ACTOR);
  const qt = await reg.quotTier();
  ok(qt.action === 'enforce' && qt.rules?.amountGmMinUsd === 42000, `执行器实时读到新触发阈值（amountGmMinUsd=${qt.rules?.amountGmMinUsd}）`);
  await svc.update(Number(tier.id), { rulesJson: origRules }, ACTOR);
  const qt2 = await reg.quotTier();
  ok(qt2.rules?.amountGmMinUsd === JSON.parse(origRules).when.amountGmMinUsd, `复原后执行器回原值（amountGmMinUsd=${qt2.rules?.amountGmMinUsd}）`);

  // 4b 改执行动作（then=skip，非停用）→ reg.actionFor 实时翻为 skip；改回 escalate → enforce（核心：改动作=改行为）
  const esc = list.find((r) => r.enforcer_key === 'escalation.chain');
  ok(!!esc, '列表含 escalation.chain 内置行');
  const origEsc = JSON.stringify(esc.rules);
  const before = await reg.actionFor('escalation.chain');
  ok(before === 'enforce', `改动作前 actionFor=enforce（then=${esc.rules?.then}，实际 ${before}）`);
  await svc.update(Number(esc.id), { rulesJson: JSON.stringify({ when: {}, then: 'skip' }) }, ACTOR);
  const afterSkip = await reg.actionFor('escalation.chain');
  ok(afterSkip === 'skip', `改动作 then=skip 后 actionFor 实时翻为 skip（实际 ${afterSkip}）`);
  // 停用路径仍生效（enabled=false）
  await svc.update(Number(esc.id), { rulesJson: origEsc, enabled: false }, ACTOR);
  const afterStop = await reg.actionFor('escalation.chain');
  ok(afterStop === 'skip', `停用后 actionFor=skip（实际 ${afterStop}）`);
  // 复原：启用 + 原动作
  await svc.update(Number(esc.id), { rulesJson: origEsc, enabled: true }, ACTOR);
  const restored = await reg.actionFor('escalation.chain');
  ok(restored === 'enforce', `复原后回 enforce（实际 ${restored}）`);
}

// 5) 新建必须绑执行点：无 enforcerKey 的非委托新建 → 400（纯说明行已退役）
{
  const t = await expectThrow(() => svc.create({ kind: 'approval', name: `__自测无执行点_${Date.now()}`, enabled: true }, ACTOR), 400);
  ok(t.hit, `新建未绑执行点拒绝 400（status=${t.status}）`, t.msg ? String(t.msg).slice(0, 50) : '');
}
// 5a) 绑定已占用执行点 → 409（内置 15 行均已占用）
{
  const t = await expectThrow(() => svc.create({ kind: 'approval', enforcerKey: 'quotation.tier', name: `__自测重复绑_${Date.now()}`, enabled: true }, ACTOR), 409);
  ok(t.hit, `绑定已占用执行点拒绝 409（status=${t.status}）`, t.msg ? String(t.msg).slice(0, 50) : '');
}

console.log(`RESULT_FAILED=${failed}`);
await appPool.end?.();
process.exit(failed === 0 ? 0 : 1);

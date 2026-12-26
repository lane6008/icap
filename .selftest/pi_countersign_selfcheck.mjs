// PI 制作与会签端到端自检（真实 HTTP + 真实 DB 对账 + 自清理）。
// 覆盖：
//  1. M6-09「PI会签」内置行可见、中文名 enforcer_text='PI会签'、结构化词表 enforcer_spec 随行下发；
//  2. M3-07「PI修改」preview：Agent 初稿拼装（优先报价、绝不把客户目标价 target_price_usd 当单价）；
//  3. 归属人硬门（person_id 口径）：非归属人保存草稿 403、非被指人做会签决定 403；未登录 401；
//  4. 草稿保存不触发会签、绝不写 won_pi_record（赢单门禁「合同/PI 已归档」不被提前点亮）；
//  5. 提交会签缺项中文 400；要素齐 → 生成四方并行节点（财务/法务/产品/总经理；前三职能经 M5-04 台账解析、gm 直派总经理角色账号）→ 会签中禁改/禁重提 409 → 否决须理由且整单 rejected + 其余待决节点自动取消 → 重提 → 四方全部放行 approved（被指人真实账号无 Demo@2026 口令，脚本以治理层 admin 兜底处置）；
//  6. M6-09 实时驱动行为：停用 enabled=false / 动作 self_decide / when.minAmountUsd 门槛免签 + 告警审计；旧参数 when.signerFunction 兼容忽略（仍四方）；
//  7. 自清理：恢复 approval_item 原 enabled/rules，删除自测 pi_record / pi_countersign_node / 审计行，复核基线恢复。
import { readFileSync, writeFileSync } from 'node:fs';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}
const BASE = 'http://127.0.0.1:3001/api';
const ORG_ID = 1;
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

const RUN_START = new Date();
let pass = 0;
let fail = 0;
const lines = [];
const log = (s) => {
  lines.push(s);
  console.log(s);
};
const ok = (cond, label, extra = '') => {
  if (cond) {
    pass += 1;
    log(`  [OK] ${label}${extra ? ' :: ' + extra : ''}`);
  } else {
    fail += 1;
    log(`  [FAIL] ${label}${extra ? ' :: ' + extra : ''}`);
  }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cookies = {};
async function reqAs(who, method, path, body) {
  const cookie = who ? cookies[who] || '' : '';
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(BASE + path, {
        method,
        headers: { 'Content-Type': 'application/json', Connection: 'close', ...(cookie ? { Cookie: cookie } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* keep text */
      }
      return { status: res.status, json, text };
    } catch {
      if (attempt === 3) return { status: 0, json: null, text: 'network error' };
      await sleep(1500);
    }
  }
  return { status: 0, json: null, text: 'network error' };
}
async function login(username) {
  for (let i = 0; i < 4; i += 1) {
    try {
      const res = await fetch(BASE + '/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Connection: 'close' },
        body: JSON.stringify({ username, password: 'Demo@2026' }),
      });
      if (!res.ok) throw new Error(`login ${username} -> ${res.status}`);
      cookies[username] = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
      return;
    } catch (e) {
      if (i === 3) throw e;
      await sleep(1500);
    }
  }
}

const q = (sql, params = []) => ownerPool.query(sql, params);
let targetInquiryId = null;
let origGate = null;
let origGateId = null;

async function cleanup() {
  log('\n—— 自清理 ——');
  try {
    if (origGate && origGateId != null) {
      await q(`UPDATE approval_item SET enabled=$3, rules=$4::jsonb WHERE org_id=$1 AND id=$2`, [ORG_ID, origGateId, origGate.enabled === true, JSON.stringify(origGate.rules)]);
      log('  已恢复 M6-09「PI会签」行原始 enabled / rules');
    }
    if (targetInquiryId != null) {
      const c = await ownerPool.connect();
      try {
        await c.query(`SET session_replication_role = replica`);
        const { rows: pis } = await c.query(`SELECT id FROM pi_record WHERE org_id=$1 AND inquiry_id=$2`, [ORG_ID, targetInquiryId]);
        const piIds = pis.map((r) => Number(r.id));
        if (piIds.length > 0) {
          await c.query(`DELETE FROM pi_countersign_node WHERE org_id=$1 AND pi_id = ANY($2::bigint[])`, [ORG_ID, piIds]);
        }
        await c.query(`DELETE FROM pi_record WHERE org_id=$1 AND inquiry_id=$2`, [ORG_ID, targetInquiryId]);
        await c.query(`RESET session_replication_role`);
      } finally {
        c.release();
      }
      const { rows: left } = await q(`SELECT count(*)::int AS c FROM pi_record WHERE org_id=$1 AND inquiry_id=$2`, [ORG_ID, targetInquiryId]);
      log(`  自测 PI 清理后剩余行数：${left[0].c}（目标 0）`);
    }
    const c2 = await ownerPool.connect();
    try {
      await c2.query(`SET session_replication_role = replica`);
      await c2.query(`DELETE FROM agent_audit_event WHERE org_id=$1 AND tool_id='pi.agent' AND created_at >= $2`, [ORG_ID, RUN_START]).catch(() => {});
      await c2.query(`DELETE FROM agent_audit_event WHERE org_id=$1 AND tool_id='approval.manage' AND intent='approval_item_update' AND created_at >= $2`, [ORG_ID, RUN_START]).catch(() => {});
      await c2.query(`RESET session_replication_role`);
    } finally {
      c2.release();
    }
    const { rows: g } = await q(`SELECT id, enabled, mandatory, rules FROM approval_item WHERE org_id=$1 AND enforcer_key='pi.countersign' AND deleted_at IS NULL`, [ORG_ID]);
    log(`  M6-09 终态核对：${JSON.stringify(g)}`);
  } catch (e) {
    fail += 1;
    log(`  [FAIL] 清理异常：${e.message}`);
  }
}

try {
  log('== 0. 选目标询盘（归属人 zhangsan / person_id=5，且无既有 PI） ==');
  const { rows: cand } = await q(
    `SELECT i.id FROM inquiry i
      WHERE i.org_id=$1 AND i.deleted_at IS NULL AND i.owner_person_id=5
        AND NOT EXISTS (SELECT 1 FROM pi_record p WHERE p.inquiry_id=i.id AND p.deleted_at IS NULL)
      ORDER BY (i.id=5979) DESC, i.id DESC LIMIT 1`,
    [ORG_ID],
  );
  targetInquiryId = Number(cand[0].id);
  const { rows: preWon } = await q(`SELECT count(*)::int AS c FROM won_pi_record WHERE org_id=$1 AND inquiry_id=$2`, [ORG_ID, targetInquiryId]);
  const wonPiBaseline = Number(preWon[0].c);
  log(`  目标询盘 id=${targetInquiryId}，won_pi_record 基线 ${wonPiBaseline} 行`);

  log('== 1. 登录与 M6-09「PI会签」项可见性 ==');
  await login('admin');
  await login('zhangsan');
  await login('lisi');
  await login('wangwu');

  const unauth = await reqAs('', 'GET', `/won/pi-form/preview?inquiryId=${targetInquiryId}`);
  ok(unauth.status === 401 || unauth.status === 403, '未登录访问 PI preview 被拒', `status=${unauth.status}`);

  const listRes = await reqAs('zhangsan', 'GET', '/approval?limit=100');
  ok(listRes.status === 200 && Array.isArray(listRes.json), 'GET /approval 台账列表可读', `status=${listRes.status}`);
  const items = Array.isArray(listRes.json) ? listRes.json : [];
  const piItem = items.find((x) => x.enforcer_key === 'pi.countersign');
  ok(Boolean(piItem), 'M6-09 列表含 enforcer_key=pi.countersign 行');
  if (piItem) {
    origGateId = Number(piItem.id);
    const detail = await q(`SELECT enabled, rules FROM approval_item WHERE id=$1`, [origGateId]);
    origGate = detail.rows[0];
    // 0083 后合并名为「PI/合同会签」（覆盖 PI 与合同会签两种触发），执行点关联中文仍为「PI会签」
    ok(piItem.name === 'PI/合同会签' && piItem.kind === 'countersign' && piItem.enforcer_text === 'PI会签', 'PI会签名称/类型/执行点关联全中文', `${piItem.name} / ${piItem.kind} / ${piItem.enforcer_text}`);
    ok(piItem.builtin === true && piItem.mandatory === false, 'PI会签为可停用非强制内置行', `builtin=${piItem.builtin} mandatory=${piItem.mandatory}`);
    const specKeys = (piItem.enforcer_spec?.when ?? []).map((w) => w.key);
    ok(specKeys.includes('minAmountUsd') && !specKeys.includes('signerFunction'), 'enforcer_spec 仅下发 minAmountUsd 触发字段（会签职能固定财务/法务/产品/总经理四方）', specKeys.join(','));
    const candRes = await reqAs('admin', 'GET', '/approval/enforcer-candidates');
    ok(Array.isArray(candRes.json) && candRes.json.some((x) => x.value === 'pi.countersign' && String(x.label).includes('PI会签')), '添加审批事项的会签候选含「PI会签」');
  }
  if (!piItem || origGateId == null) throw new Error('缺少 pi.countersign 台账行，无法继续端到端自检');

  log('== 2. Agent 初稿 preview（不把客户目标价当单价） ==');
  const prev = await reqAs('zhangsan', 'GET', `/won/pi-form/preview?inquiryId=${targetInquiryId}`);
  ok(prev.status === 200 && prev.json?.source === 'agent', 'preview 返回 Agent 初稿', `status=${prev.status} source=${prev.json?.source}`);
  ok(prev.json?.unitPrice !== 0.68, '客户目标价 target_price_usd=0.68 未被当作 PI 单价', `unitPrice=${prev.json?.unitPrice}`);
  ok(typeof prev.json?.agentNote === 'string' && prev.json.agentNote.length > 0, 'agentNote 提供中文初稿/缺项提示');
  ok(/^PI-\d{8}-\d{4}$/.test(String(prev.json?.piNo ?? '')), 'PI 编号自动生成规范', prev.json?.piNo);

  log('== 3. 归属人硬门与非归属人拦截 ==');
  const lisiDraft = await reqAs('lisi', 'POST', '/won/pi-form/draft', { ...prev.json, inquiryId: targetInquiryId });
  ok(lisiDraft.status === 403 && JSON.stringify(lisiDraft.json).includes('归属人'), '非归属人 lisi 保存草稿 403 中文提示', `status=${lisiDraft.status}`);
  const wangwuDraft = await reqAs('wangwu', 'POST', '/won/pi-form/draft', { ...prev.json, inquiryId: targetInquiryId });
  ok(wangwuDraft.status === 403, '非归属运营岗 wangwu 保存草稿 403', `status=${wangwuDraft.status}`);

  log('== 4. 归属人保存草稿：不触发会签、不点亮赢单归档门禁 ==');
  const draftSave = await reqAs('zhangsan', 'POST', '/won/pi-form/draft', {
    inquiryId: targetInquiryId,
    piNo: prev.json.piNo,
    sellerName: '自测卖方包装有限公司',
    buyerName: '自测买方株式会社',
    quantity: 100,
  });
  ok(draftSave.status === 201 || draftSave.status === 200, '归属人 zhangsan 保存草稿成功（HTTP ' + draftSave.status + '）');
  const { rows: afterDraftPi } = await q(`SELECT status, total_amount FROM pi_record WHERE org_id=$1 AND inquiry_id=$2`, [ORG_ID, targetInquiryId]);
  const { rows: afterDraftNodes } = await q(
    `SELECT count(*)::int AS c FROM pi_countersign_node n JOIN pi_record p ON p.id=n.pi_id WHERE n.org_id=$1 AND p.inquiry_id=$2`,
    [ORG_ID, targetInquiryId],
  );
  const { rows: afterDraftWon } = await q(`SELECT count(*)::int AS c FROM won_pi_record WHERE org_id=$1 AND inquiry_id=$2`, [ORG_ID, targetInquiryId]);
  ok(afterDraftPi[0]?.status === 'draft' && Number(afterDraftNodes[0].c) === 0, '库内 PI 状态 draft 且会签节点 0 条');
  ok(Number(afterDraftWon[0].c) === wonPiBaseline, 'won_pi_record 未新增（合同/PI 归档门禁不被误点亮）');

  log('== 5. 提交会签：缺项 400 → 财务会签 → 否决/重提/放行闭环 ==');
  const baseFull = {
    inquiryId: targetInquiryId,
    piNo: prev.json.piNo,
    sellerName: '自测卖方包装有限公司',
    buyerName: '自测买方株式会社',
    productName: '玻璃化妆品瓶 100ml',
    quantity: 100,
    unit: 'pcs',
    unitPrice: 12.5,
    currency: 'USD',
    incoterm: 'FOB',
    paymentTerm: '30% T/T',
  };
  const missSubmit = await reqAs('zhangsan', 'POST', '/won/pi-form/submit', { ...baseFull, unitPrice: null });
  ok(missSubmit.status === 400 && String(missSubmit.json?.message ?? '').includes('单价'), '缺单价提交会签 400 中文缺项提示', JSON.stringify(missSubmit.json?.message));

  const sub1 = await reqAs('zhangsan', 'POST', '/won/pi-form/submit', baseFull);
  ok(sub1.status === 200 || sub1.status === 201, '提交会签成功', `status=${sub1.status} body=${JSON.stringify(sub1.json)}`);
  const nodeIds1 = Array.isArray(sub1.json?.nodeIds) ? sub1.json.nodeIds.map(Number) : [];
  ok(sub1.json?.status === 'pending_countersign' && nodeIds1.length === 4, 'PI 进入待会签并返回四方并行节点 nodeIds', `nodeIds=${JSON.stringify(nodeIds1)}`);
  const { rows: n1 } = await q(
    `SELECT id, seq, signer_function, assignee_user_id::int AS uid, status FROM pi_countersign_node WHERE org_id=$1 AND pi_id=$2 AND status='pending' ORDER BY seq`,
    [ORG_ID, Number(sub1.json?.id)],
  );
  ok(n1.length === 4 && n1.map((r) => r.signer_function).join(',') === 'finance,legal,product,gm', '按 财务→法务→产品→总经理 生成四方节点', n1.map((r) => r.signer_function).join(','));
  const finNode1 = n1.find((r) => r.signer_function === 'finance');
  ok(Number(finNode1?.uid) > 0, '财务节点解析出系统内会签人', `uid=${finNode1?.uid}`);
  let nodeId1 = Number(finNode1?.id ?? sub1.json?.nodeId);

  const dupSub = await reqAs('zhangsan', 'POST', '/won/pi-form/submit', baseFull);
  ok(dupSub.status === 409, '会签中重复提交被 409 拦截', `status=${dupSub.status}`);

  const listForGov = await reqAs('admin', 'GET', `/won/pi-form/list?inquiryId=${targetInquiryId}`);
  const rowForWang = Array.isArray(listForGov.json) ? listForGov.json.find((r) => r.id != null) : null;
  ok(rowForWang?.status_label === '待会签' && rowForWang?.can_decide === true && Number(rowForWang?.node_id) === nodeId1, 'PI 列表对会签人回显中文状态与 can_decide=true', JSON.stringify(rowForWang?.status_label));
  ok(String(rowForWang?.assignee_text ?? '').includes('总经理') && String(rowForWang?.signer_function_cn ?? '').includes('法务'), 'PI 列表会签人列聚合四方待决节点', rowForWang?.assignee_text);

  const lisiDecide = await reqAs('lisi', 'POST', `/won/pi-form/nodes/${nodeId1}/decide`, { to: 'approved' });
  ok(lisiDecide.status === 403, '非被指人 lisi 处理会签 403', `status=${lisiDecide.status}`);

  const noReason = await reqAs('admin', 'POST', `/won/pi-form/nodes/${nodeId1}/decide`, { to: 'rejected', reason: '  ' });
  ok(noReason.status === 400, '会签否决无理由被 400 拦截', `status=${noReason.status}`);

  const rej = await reqAs('admin', 'POST', `/won/pi-form/nodes/${nodeId1}/decide`, { to: 'rejected', reason: '自测：单价需复核' });
  ok((rej.status === 200 || rej.status === 201) && rej.json?.piStatus === 'rejected', '治理层 admin 兜底否决成功且 PI rejected', `status=${rej.status} piStatus=${rej.json?.piStatus}`);
  const { rows: sib1 } = await q(`SELECT status FROM pi_countersign_node WHERE org_id=$1 AND pi_id=$2 AND id <> $3`, [ORG_ID, Number(sub1.json?.id), nodeId1]);
  ok(sib1.length === 3 && sib1.every((r) => r.status === 'cancelled'), '任一否决整单退回，其余三方待决节点自动取消', sib1.map((r) => r.status).join(','));

  const sub2 = await reqAs('zhangsan', 'POST', '/won/pi-form/submit', { ...baseFull, unitPrice: 13 });
  ok((sub2.status === 200 || sub2.status === 201) && sub2.json?.status === 'pending_countersign', '否决后归属人修改重新提交会签成功');
  const nodeIds2 = Array.isArray(sub2.json?.nodeIds) ? sub2.json.nodeIds.map(Number) : [];
  const nodeId2 = Number(sub2.json?.nodeId);
  const app1 = await reqAs('admin', 'POST', `/won/pi-form/nodes/${nodeId2}/decide`, { to: 'approved', reason: '自测同意' });
  ok((app1.status === 200 || app1.status === 201) && app1.json?.piStatus === 'pending_countersign', '财务放行后仍待其余三方节点（整单未生效）', `piStatus=${app1.json?.piStatus}`);
  let appLast = app1;
  for (const nid of nodeIds2.filter((x) => x !== nodeId2)) {
    appLast = await reqAs('admin', 'POST', `/won/pi-form/nodes/${nid}/decide`, { to: 'approved', reason: '自测治理层兜底放行' });
  }
  ok((appLast.status === 200 || appLast.status === 201) && appLast.json?.piStatus === 'approved', '四方全部放行后 PI approved', `piStatus=${appLast.json?.piStatus}`);
  const again = await reqAs('admin', 'POST', `/won/pi-form/nodes/${nodeId2}/decide`, { to: 'approved' });
  ok(again.status === 409, '已处理会签节点重复决定被 409 拦截', `status=${again.status}`);

  log('== 6. M6-09「PI会签」实时驱动行为（改配置＝改行为） ==');
  const patchGate = async (body) => reqAs('admin', 'PATCH', `/approval/${origGateId}`, body);

  // 6a. 停用行 → 跳过会签直接 approved + 告警审计
  const dis = await patchGate({ enabled: false });
  ok(dis.status === 200, 'M6-09 PATCH 停用 PI会签 行成功（非强制可停）', `status=${dis.status}`);
  const subDis = await reqAs('zhangsan', 'POST', '/won/pi-form/submit', baseFull);
  const { rows: piDis } = await q(`SELECT status, cs_skipped_reason FROM pi_record WHERE org_id=$1 AND inquiry_id=$2`, [ORG_ID, targetInquiryId]);
  ok((subDis.status === 200 || subDis.status === 201) && subDis.json?.skipped === true && piDis[0]?.cs_skipped_reason != null, '停用后提交跳过会签直接生效且落 cs_skipped_reason', piDis[0]?.cs_skipped_reason);

  // 6b. 启用 + then=self_decide → 同样免签
  await patchGate({ enabled: true, rulesJson: { when: { minAmountUsd: 0 }, then: 'self_decide' } });
  const subSelf = await reqAs('zhangsan', 'POST', '/won/pi-form/submit', baseFull);
  ok(subSelf.json?.skipped === true && subSelf.json?.status === 'approved', 'then=self_decide 时免签直接生效', subSelf.json?.statusLabel);

  // 6c. 旧参数兼容：when.signerFunction 接受但忽略，仍生成四方并行节点
  await patchGate({ enabled: true, rulesJson: { when: { signerFunction: 'product', minAmountUsd: 0 }, then: 'require_countersign' } });
  const subProd = await reqAs('zhangsan', 'POST', '/won/pi-form/submit', baseFull);
  const prodNodeIds = Array.isArray(subProd.json?.nodeIds) ? subProd.json.nodeIds.map(Number) : [];
  const { rows: pn } = await q(`SELECT signer_function FROM pi_countersign_node WHERE org_id=$1 AND pi_id=$2 AND status='pending' ORDER BY seq`, [ORG_ID, Number(subProd.json?.id)]);
  ok(subProd.json?.status === 'pending_countersign' && prodNodeIds.length === 4 && pn.map((r) => r.signer_function).join(',') === 'finance,legal,product,gm', '旧参数 when.signerFunction 兼容忽略，仍生成四方节点', pn.map((r) => r.signer_function).join(','));

  // 当前 pending 四方节点先由治理层 admin 兜底放行结清，再测 minAmountUsd
  let closeOk = true;
  for (const nid of prodNodeIds) {
    const closeProd = await reqAs('admin', 'POST', `/won/pi-form/nodes/${nid}/decide`, { to: 'approved', reason: '自测治理层兜底结清四方节点' });
    if (!(closeProd.status === 200 || closeProd.status === 201)) closeOk = false;
  }
  ok(closeOk && prodNodeIds.length === 4, '治理层 admin 兜底处理全部四方会签节点成功');

  // 6d. minAmountUsd 高额门槛 → USD 单据未达门槛免会签直接生效
  await patchGate({ enabled: true, rulesJson: { when: { minAmountUsd: 999999999 }, then: 'require_countersign' } });
  const subMin = await reqAs('zhangsan', 'POST', '/won/pi-form/submit', baseFull);
  ok(subMin.json?.skipped === true && subMin.json?.status === 'approved' && String(subMin.json?.statusLabel ?? '').includes('门槛'), 'when.minAmountUsd 高额门槛未达时自动免签', subMin.json?.statusLabel);

  const { rows: aud } = await q(`SELECT count(*)::int AS c FROM agent_audit_event WHERE org_id=$1 AND tool_id='pi.agent' AND intent IN ('pi_countersign_skip','pi_countersign_auto_pass') AND created_at >= $2`, [ORG_ID, RUN_START]);
  ok(Number(aud[0].c) >= 3, '跳过会签均写审计留痕（pi_countersign_skip / auto_pass）', `count=${aud[0].c}`);
  const { rows: finWon } = await q(`SELECT count(*)::int AS c FROM won_pi_record WHERE org_id=$1 AND inquiry_id=$2`, [ORG_ID, targetInquiryId]);
  ok(Number(finWon[0].c) === wonPiBaseline, '全流程结束后 won_pi_record 仍未被 PI 制作/会签改动');
} catch (e) {
  fail += 1;
  log(`[FATAL] ${e?.stack ?? e}`);
} finally {
  await cleanup();
  log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  try {
    writeFileSync('e:/0-Qoder/0-ICAP/.selftest/pi_countersign_selfcheck.out.txt', lines.join('\n') + '\n', 'utf8');
  } catch (e) {
    console.log('写 out.txt 失败：', e.message);
  }
  await ownerPool.end();
  process.exit(fail === 0 ? 0 : 1);
}

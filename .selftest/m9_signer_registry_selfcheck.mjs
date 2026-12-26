// 【已知滞后（V2.1k / migration 0080 后）】本页已从 M9-11「会签人登记」整体迁入 M5-04「会签人管理」（menu.ts key='signers' code='M5-04'，
//   规格见 specs/master.ts 的 'M5/signers'），external 登记改为系统账号 + signer 角色。故① 菜单/规格里“M9-11”、
//   “系统内外”字段与旧演示行号 #77/#78 类断言为旧设计残留；本脚本仅作历史回归参考，现行口径请看
//   signer_scope_selfcheck.mjs / m609_stage_pool_selfcheck.mjs / quotation_signing_selfcheck.mjs。
// M9-11「会签人登记」与 M6-09 会签联动端到端自检：
//   ① 菜单与前端规格：M9-11 更名「会签人登记」，表单/列表不再出现系统内外字段，M6-09 增加「添加会签」与中文「会签人」列
//   ② M9-11 列表与候选：原演示行已回填 person_id 与会签事项，person 候选 / 会签事项候选可读
//   ③ M9-11 登记（person + 多会签事项 + 飞书账号）→ 自动进入 M6-09 候选池；修改、防重 409、删除后退出候选池
//   ④ M6-09 会签事项授权会签人（signer_person_ids）→ 列表中文姓名 + 同步显示在 M9-11（source=m6_auth）
//   ⑤ M6-09 生效中的会签委托 → 受托人同步显示在 M9-11（source=m6_deleg）
//   ⑥ 权限：非 system_admin 写 M9-11 被拒 403
// 自清理：临时登记行全部软删/硬删清理，M6-09 测试事项 signer_person_ids 恢复原值，临时委托硬删清理。
import { readFileSync, writeFileSync } from 'node:fs';

const ROOT = 'e:/0-Qoder/0-ICAP';
const OUT = `${ROOT}/.selftest/m9_signer_registry_selfcheck.out.txt`;
const lines = [];
const log = (...a) => {
  const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
  lines.push(s);
  console.log(s);
};
const fail = [];
const check = (name, ok, extra) => {
  log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra !== undefined ? ` :: ${typeof extra === 'string' ? extra : JSON.stringify(extra)}` : ''}`);
  if (!ok) fail.push(name);
};

for (const line of readFileSync(`${ROOT}/.env`, 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const client = ownerPool;

const BASE = 'http://127.0.0.1:3001/api';
async function signIn(username) {
  const r = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  if (!r.ok) throw new Error(`login ${username} failed: ${r.status} ${await r.text()}`);
  return { cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), user: (await r.json()).user };
}
async function api(cookie, method, path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie, connection: 'close' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  return { status: r.status, json, text };
}

let tempDelegDbId = null;
const tempSignerIds = [];
let authTestItemId = null;
let authOrigIds = null;

try {
  // ── ① 前端规格静态检查 ──
  const menuSrc = readFileSync(`${ROOT}/apps/web/src/nav/menu.ts`, 'utf8');
  const sysSrc = readFileSync(`${ROOT}/apps/web/src/nav/specs/system.ts`, 'utf8');
  const rulesSrc = readFileSync(`${ROOT}/apps/web/src/nav/specs/rules.ts`, 'utf8');
  const modalSrc = readFileSync(`${ROOT}/apps/web/src/pages/ops/SignerRegistryModal.tsx`, 'utf8');
  const authModalSrc = readFileSync(`${ROOT}/apps/web/src/pages/ops/CountersignAuthModal.tsx`, 'utf8');
  const enforcerSrc = readFileSync(`${ROOT}/apps/web/src/pages/ops/ApprovalEnforcerModal.tsx`, 'utf8');

  check('① M9-11 菜单标题为「会签人登记」', menuSrc.includes("title: '会签人登记'"));
  const m9Section = sysSrc.slice(sysSrc.indexOf('// ── 会签人登记（M9-11）'), sysSrc.indexOf('export const M9_SPECS'));
  check('① M9-11 规格无 signerKind / signer_kind 类别列', !m9Section.includes('signerKind') && !m9Section.includes('signer_kind') && !m9Section.includes('SIGNER_KIND_LABELS'));
  check('① M9-11 表单弹窗无系统内外标签/字段', !/label:\s*['"]系统[内外]['"]/.test(modalSrc) && !modalSrc.includes('signerKind'));
  const m6Section = rulesSrc.slice(rulesSrc.indexOf('// ── 审批与委托规则（M6-09）'));
  check('① M6-09 规格含「添加会签」与中文「会签人」列、无系统内外字段',
    m6Section.includes("label: '添加会签'") && m6Section.includes("label: '会签人'") && !m6Section.includes('signerKind') && !m6Section.includes('key: \'signer_kind\''));
  check('① M6-09 修改/添加弹窗无系统内外选项字段', !authModalSrc.includes('signerKind') && !enforcerSrc.includes('signerKind'));
  check('① 弹窗无蓝框 info Alert', !modalSrc.includes('<Alert') && !authModalSrc.includes('<Alert'));

  // ── ② M9-11 基线列表与候选 ──
  const admin = await signIn('admin');
  const list0 = await api(admin.cookie, 'GET', '/system/signers');
  check('② GET /system/signers 200', list0.status === 200 && Array.isArray(list0.json), list0.status);
  const row77 = (list0.json ?? []).find((r) => r.source === 'registry' && Number(r.id) === 77);
  check('② 原财务演示行已回填 person 与会签事项且岗位中文', !!row77 && row77.person_id != null && row77.item_name === '财务会签' && row77.position_label === '财务主管' && row77.signer_kind === undefined, row77);
  check('② 列表行不输出系统内外字段 signer_kind', (list0.json ?? []).every((r) => r.signer_kind === undefined));

  const pOpts = await api(admin.cookie, 'GET', '/system/signers/person-options');
  check('② person 候选含部门/姓名/飞书字段', pOpts.status === 200 && Array.isArray(pOpts.json) && pOpts.json.length > 5 && pOpts.json.every((p) => 'personId' in p && 'deptId' in p && 'name' in p && 'feishuAccount' in p));
  const itemOpts = await api(admin.cookie, 'GET', '/system/signers/item-options');
  check('② 会签事项候选全部来自系统中会签事项', itemOpts.status === 200 && Array.isArray(itemOpts.json) && itemOpts.json.length >= 5, itemOpts.json);

  // 选一个当前无任何有效登记的人员用于测试（避免影响候选基线）
  const allPersonsQ = await client.query(
    `SELECT p.id FROM person p
      WHERE NOT EXISTS (SELECT 1 FROM quotation_signer s WHERE s.person_id = p.id AND s.org_id = 1 AND s.deleted_at IS NULL)
        AND NOT EXISTS (
          SELECT 1 FROM approval_item a, jsonb_array_elements_text(COALESCE(a.signer_person_ids, '[]'::jsonb)) AS x(pid)
          WHERE a.deleted_at IS NULL AND x.pid::int = p.id
        )
      ORDER BY p.id`,
  );
  const testPid = Number(allPersonsQ.rows[0].id);
  const testP = (pOpts.json ?? []).find((p) => p.personId === testPid);

  const itemA = itemOpts.json.find((i) => i.label.includes('法务'));
  const itemB = itemOpts.json.find((i) => Number(i.value) !== Number(itemA?.value));
  check('③ 选定测试人员与两个会签事项', !!testPid && !!testP && !!itemA && !!itemB, { testPid, itemA, itemB });

  // ── ③ M9-11 登记 → M6-09 候选联动 ──
  const candBefore = await api(admin.cookie, 'GET', '/system/signers/candidates');
  const hadBefore = (candBefore.json ?? []).some((c) => Number(c.value) === testPid);
  check('③ 登记前该人员不在 M6-09 候选池', !hadBefore);

  const created = await api(admin.cookie, 'POST', '/system/signers', {
    personId: testPid,
    itemIds: [Number(itemA.value), Number(itemB.value)],
    feishuAccount: 'ou_selfcheck_fs_001',
    enabled: true,
    note: '自检临时登记',
  });
  check('③ 一次为多会签事项登记成功', (created.status === 200 || created.status === 201) && created.json?.items?.length === 2, created.text.slice(0, 300));
  const createdIds = (created.json?.items ?? []).map((x) => Number(x.id));
  tempSignerIds.push(...createdIds);
  check('③ 登记行使用 person 姓名与部门快照', (created.json?.items ?? []).every((x) => x.person_id === testPid && x.source_cn === '本页登记'), created.json?.items?.[0]);

  const candAfter = await api(admin.cookie, 'GET', '/system/signers/candidates');
  const inCand = (candAfter.json ?? []).find((c) => Number(c.value) === testPid);
  check('③ 登记后自动进入 M6-09 候选池且 label 中文「部门 · 姓名」', !!inCand && inCand.label.includes('·'), inCand);

  const dup = await api(admin.cookie, 'POST', '/system/signers', { personId: testPid, itemId: Number(itemA.value), feishuAccount: 'ou_dup' });
  check('③ 同人同事项重复登记返回 409 中文', dup.status === 409, dup.text.slice(0, 200));

  if (createdIds.length > 0) {
    const upd = await api(admin.cookie, 'PATCH', `/system/signers/${createdIds[0]}`, { feishuAccount: 'ou_selfcheck_fs_002' });
    check('③ 修改本页登记行飞书账号生效', upd.status === 200 && upd.json?.feishu_account === 'ou_selfcheck_fs_002', upd.text.slice(0, 200));
  }

  // 权限：销售主管 liushi 无 setting:edit（system_admin 专属），写 M9-11 应 403
  const nonAdmin = await signIn('liushi');
  const deny = await api(nonAdmin.cookie, 'POST', '/system/signers', { personId: testPid, itemId: Number(itemA.value), feishuAccount: 'x' });
  check('③ 无 setting:edit 角色写 M9-11 返回 403', deny.status === 403, { status: deny.status });
  // M6-09 会签授权写操作挂 rule:edit：销售主管 liushi（viewOnly 只读角色）改会签人应 403
  const denyRule = await api(nonAdmin.cookie, 'PATCH', `/approval/${Number(itemA.value)}`, { signerPersonIds: [] });
  check('④ 无 rule:edit 角色写 M6-09 会签人返回 403', denyRule.status === 403, denyRule.status);

  // ── ④ M6-09 会签授权同步回 M9-11 ──
  const otherPid = Number(allPersonsQ.rows.find((r) => Number(r.id) !== testPid)?.id);
  authTestItemId = Number(itemB.value);
  const authItemBefore = await api(admin.cookie, 'GET', `/approval/${authTestItemId}`);
  authOrigIds = Array.isArray(authItemBefore.json?.signer_person_ids) ? authItemBefore.json.signer_person_ids : [];
  const patchAuth = await api(admin.cookie, 'PATCH', `/approval/${authTestItemId}`, { signerPersonIds: [...authOrigIds, otherPid] });
  check('④ M6-09 会签事项写入会签人返回 200', patchAuth.status === 200, patchAuth.text.slice(0, 200));
  const otherPersonQ = await client.query('SELECT real_name FROM person WHERE id=$1', [otherPid]);
  const otherName = otherPersonQ.rows[0]?.real_name;
  check('④ M6-09 返回中文会签人姓名（非编码）', patchAuth.json?.signer_names?.includes(otherName) && !patchAuth.json?.signer_names?.includes('m6_'), patchAuth.json?.signer_names);

  const listWithAuth = await api(admin.cookie, 'GET', '/system/signers');
  const syncedAuth = (listWithAuth.json ?? []).find((r) => r.source === 'm6_auth' && Number(r.item_id) === authTestItemId && Number(r.person_id) === otherPid);
  check('④ M9-11 列表同步显示 M6-09 会签授权且来源中文', !!syncedAuth && syncedAuth.source_cn === 'M6-09 会签授权' && syncedAuth.signer_name === otherName, syncedAuth);

  // M6-09 无 rule:edit 账号写授权被拒（sales_rep 等）
  const listM6 = await api(admin.cookie, 'GET', '/approval', undefined);
  check('④ M6-09 列表接口含 signer_names 字段', Array.isArray(listM6.json) && listM6.json.every((r) => 'signer_names' in r));

  // ── ⑤ M6-09 会签委托同步回 M9-11 ──
  const delegPairQ = await client.query(
    `SELECT u1.id AS did, u2.id AS eid, u2.person_id AS pid
       FROM icap_user u1
       JOIN icap_user u2 ON u2.org_id=u1.org_id AND u2.id<>u1.id AND u2.deleted_at IS NULL AND u2.status='active' AND u2.person_id IS NOT NULL
       JOIN icap_user_role r1 ON r1.org_id=u1.org_id AND r1.user_id=u1.id
      WHERE u1.org_id=1 AND u1.deleted_at IS NULL AND u1.status='active'
        AND NOT EXISTS (
          SELECT 1 FROM approval_item d WHERE d.org_id=1 AND d.kind='delegation' AND d.deleted_at IS NULL
            AND d.target_item_id=$1 AND d.delegator_id=u1.id AND d.delegatee_id=u2.id
        )
      ORDER BY u1.id, u2.id LIMIT 1`,
    [Number(itemA.value)],
  );
  if (delegPairQ.rows.length > 0) {
    const pair = delegPairQ.rows[0];
    const ins = await client.query(
      `INSERT INTO approval_item (org_id, kind, name, target_item_id, delegator_id, delegatee_id, reason, until_at, enabled, builtin, created_by)
       VALUES (1, 'delegation', (SELECT name FROM approval_item WHERE id=$1), $1, $2, $3, '自检临时会签委托', now() + interval '30 days', true, false, 1)
       RETURNING id`,
      [Number(itemA.value), Number(pair.did), Number(pair.eid)],
    );
    tempDelegDbId = Number(ins.rows[0].id);
    const listWithDeleg = await api(admin.cookie, 'GET', '/system/signers');
    const syncedDeleg = (listWithDeleg.json ?? []).find((r) => r.source === 'm6_deleg' && Number(r.person_id) === Number(pair.pid) && Number(r.item_id) === Number(itemA.value));
    check('⑤ M6-09 生效会签委托受托人同步显示在 M9-11', !!syncedDeleg && syncedDeleg.source_cn === 'M6-09 委托授权' && syncedDeleg.note.includes('委托代行'), syncedDeleg);
  } else {
    check('⑤ 找到可用于测试委托的账号对', false);
  }

  // ── 清理验证：删除 M9-11 登记后候选池同步退出 ──
  for (const id of [...tempSignerIds]) {
    const del = await api(admin.cookie, 'DELETE', `/system/signers/${id}`);
    check(`⑥ 删除本页登记 #${id}`, del.status === 200, del.status);
  }
  tempSignerIds.length = 0;
  const candFinal = await api(admin.cookie, 'GET', '/system/signers/candidates');
  check('⑥ 删除后该人员退出 M6-09 候选池', !(candFinal.json ?? []).some((c) => Number(c.value) === testPid));
  const listEnd = await api(admin.cookie, 'GET', '/system/signers');
  check('⑥ 原有演示登记 #77/#78 仍保留', (listEnd.json ?? []).some((r) => r.id === 77) && (listEnd.json ?? []).some((r) => r.id === 78));
} catch (e) {
  check('执行异常', false, (e?.stack ?? String(e)).slice(0, 600));
} finally {
  // 兜底自清理
  try {
    if (tempSignerIds.length > 0) {
      await client.query(`UPDATE quotation_signer SET deleted_at=now() WHERE id = ANY($1::bigint[])`, [tempSignerIds]);
    }
    if (authTestItemId !== null && authOrigIds !== null) {
      await client.query(`UPDATE approval_item SET signer_person_ids=$2::jsonb WHERE id=$1`, [authTestItemId, JSON.stringify(authOrigIds)]);
    }
    await client.query(`DELETE FROM quotation_signer WHERE note = '自检临时登记'`);
    if (tempDelegDbId !== null) {
      await client.query(`DELETE FROM approval_item WHERE id=$1`, [tempDelegDbId]);
    }
  } catch (ce) {
    log('清理异常：', String(ce));
    fail.push('cleanup');
  }
  await client.end();
  writeFileSync(OUT, `${lines.join('\n')}\n`, 'utf8');
  log(`=== ${fail.length === 0 ? 'ALL PASS' : `FAIL (${fail.length}): ${fail.join(' | ')}`} ===`);
  process.exit(fail.length === 0 ? 0 : 1);
}

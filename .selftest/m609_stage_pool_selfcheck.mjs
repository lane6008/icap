// M6-09（取消添加审批/会签 + S1-S8 分组 + 人员指定）与 M5-04（纯人员池）接口级自检
// 运行：node --env-file=.env .selftest/m609_stage_pool_selfcheck.mjs
import { writeFileSync } from 'node:fs';
import { ownerPool } from 'file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js';

const BASE = 'http://127.0.0.1:3001/api';
const lines = [];
let pass = 0;
let fail = 0;
function check(name, cond, extra = '') {
  if (cond) pass += 1;
  else fail += 1;
  const s = `${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ` -> ${extra}` : ''}`;
  lines.push(s);
  console.log(s);
}

async function req(cookie, method, path, body) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const r = await fetch(`${BASE}${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          connection: 'close',
          ...(cookie ? { cookie } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await r.text();
      let j = null;
      try { j = text ? JSON.parse(text) : null; } catch { j = text; }
      return { status: r.status, headers: r.headers, j };
    } catch (e) {
      if (attempt === 2) throw e;
      await new Promise((res) => setTimeout(res, 300));
    }
  }
  return { status: 0, j: null };
}

try {
  const health = await req(null, 'GET', '/health');
  check('健康检查', health.status === 200 && health.j?.status === 'ok', JSON.stringify(health.j));

  const login = await req(null, 'POST', '/auth/login', { username: 'admin', password: 'Demo@2026' });
  const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  check('admin 登录取得会话', login.status === 200 || login.status === 201, `status=${login.status}`);

  const list = await req(cookie, 'GET', '/approval?limit=300');
  const rows = Array.isArray(list.j) ? list.j : [];
  const items = rows.filter((r) => r.kind !== 'delegation');
  // 0083 起 S8「PI会签」+「销售合同与框架协议会签」合并为「PI/合同会签」，原合同行软删除不再单列，故非委托内置事项 23 → 22
  check('GET /approval 下发 stage/approver 字段', list.status === 200 && items.length === 22 && items.every((r) => !!r.stage && Array.isArray(r.approver_person_ids)), `非委托=${items.length}`);

  const stageSet = new Set(items.map((r) => r.stage));
  check('阶段覆盖 S2..S8 + GOV（S1 当前无内置项）', ['S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'GOV'].every((s) => stageSet.has(s)), [...stageSet].sort().join(','));

  const rawKeyLeak = items.filter((r) => r.enforcer_key && r.enforcer_text === r.enforcer_key);
  check('执行点关联中文显示不直出英文码', rawKeyLeak.length === 0, rawKeyLeak.map((r) => r.enforcer_key).join(','));

  // 0082 补齐的六项仍在列；0083 将「销售合同与框架协议会签」并入「PI/合同会签」，前者不再单列
  const newNames = ['受限对象例外放行审批', '汇率与贸易条款变更会签', '报价延期与退款折让特批', '样品费用与运费审批', '样品失败回退重报价确认', '客户信用额度与授信审批'];
  check('补齐的内置事项全部在列表中（0082 六项 + 0083 合并名）', newNames.every((n) => items.some((r) => r.name === n)) && items.some((r) => r.name === 'PI/合同会签') && !items.some((r) => r.name === '销售合同与框架协议会签'));

  const addApproval = await req(cookie, 'POST', '/approval', { kind: 'approval', name: '自检·禁止新增审批' });
  const addCs = await req(cookie, 'POST', '/approval', { kind: 'countersign', name: '自检·禁止新增会签' });
  check('POST 新增审批/会签被后端 400 硬拦', addApproval.status === 400 && addCs.status === 400, `${addApproval.status} ${addApproval.j?.message}`);

  const cand = await req(cookie, 'GET', '/system/signers/candidates');
  const candIds = Array.isArray(cand.j) ? cand.j.map((c) => Number(c.value)).filter((n) => Number.isInteger(n) && n > 0) : [];
  let pIds = candIds.slice(0, 2);
  if (pIds.length < 2) {
    const { rows: pRows } = await ownerPool.query(`SELECT id FROM person WHERE id NOT IN (${pIds.length ? pIds.join(',') : '0'}) ORDER BY id LIMIT ${2 - pIds.length}`);
    pIds = [...pIds, ...pRows.map((r) => Number(r.id))];
  }
  check('M5-04 候选池可用', Array.isArray(cand.j) && pIds.length >= 1, `候选数=${candIds.length}`);

  const apprItem = items.find((r) => r.enforcer_key === 'restricted.release.approval');
  const origAppr = apprItem.approver_person_ids;
  const setAppr = await req(cookie, 'PATCH', `/approval/${apprItem.id}`, { approverPersonIds: pIds });
  check('审批行指定审批人多选 PATCH 生效', setAppr.status === 200 && pIds.every((id) => setAppr.j.approver_person_ids.includes(id)) && !!setAppr.j.approver_names, `${setAppr.status} ${setAppr.j?.approver_names}`);
  const csOnAppr = await req(cookie, 'PATCH', `/approval/${apprItem.id}`, { signerPersonIds: [pIds[0]] });
  check('审批行写会签人被拦截 400', csOnAppr.status === 400, String(csOnAppr.j?.message ?? ''));
  const restoreAppr = await req(cookie, 'PATCH', `/approval/${apprItem.id}`, { approverPersonIds: origAppr });
  check('审批人恢复原值（无残留）', restoreAppr.status === 200 && JSON.stringify(restoreAppr.j.approver_person_ids) === JSON.stringify(origAppr));

  const csItem = items.find((r) => r.enforcer_key === 'price.term.countersign');
  const origCs = csItem.signer_person_ids;
  const setCs = await req(cookie, 'PATCH', `/approval/${csItem.id}`, { signerPersonIds: pIds.slice(0, 1) });
  check('会签行指定会签人 PATCH 生效', setCs.status === 200 && setCs.j.signer_person_ids.length === 1 && setCs.j.signer_names !== '—', `${setCs.status} ${setCs.j?.signer_names}`);
  const restoreCs = await req(cookie, 'PATCH', `/approval/${csItem.id}`, { signerPersonIds: origCs });
  check('会签人恢复原值（无残留）', restoreCs.status === 200 && JSON.stringify(restoreCs.j.signer_person_ids) === JSON.stringify(origCs));

  const m5List = await req(cookie, 'GET', '/system/signers');
  const m5Rows = Array.isArray(m5List.j) ? m5List.j : [];
  check('M5-04 列表全部为人员池登记行（不再混入 M6 同步行）', m5List.status === 200 && m5Rows.every((r) => r.source === 'registry'), `总数=${m5Rows.length}`);

  // M5-04 纯池新增（不带 itemIds）→ 验证 → 删除清理
  const { rows: freeP } = await ownerPool.query(
    `SELECT p.id FROM person p WHERE NOT EXISTS (SELECT 1 FROM quotation_signer s WHERE s.org_id=1 AND s.person_id=p.id AND s.deleted_at IS NULL) ORDER BY p.id LIMIT 1`,
  );
  if (freeP.length > 0) {
    const fpid = Number(freeP[0].id);
    const created = await req(cookie, 'POST', '/system/signers', { personId: fpid, feishuAccount: 'ou_selftest_m5pool', enabled: true, note: 'M5-04 纯池自检' });
    const first = created.j?.items?.[0];
    check('M5-04 纯池添加不绑事项成功', created.status === 201 && created.j.items.length === 1 && first.item_id == null, `${created.status} ${first?.item_name ?? JSON.stringify(created.j)}`);
    if (first?.id) {
      const candAfter = await req(cookie, 'GET', '/system/signers/candidates');
      check('新增池成员立即进入 M6-09 候选', (candAfter.j ?? []).some((c) => Number(c.value) === fpid));
      const del = await req(cookie, 'DELETE', `/system/signers/${Number(first.id)}`);
      check('自检池行删除清理成功', del.status === 200 || del.status === 204, `status=${del.status}`);
    }
  } else {
    check('M5-04 纯池添加（跳过：person 已全部在池内）', true, 'skip');
  }

  const { rows: dbLeft } = await ownerPool.query(`SELECT count(*)::int AS n FROM approval_item WHERE kind='approval' AND name='自检·禁止新增审批'`);
  check('数据库无自检残留审批行', dbLeft[0].n === 0);
} catch (e) {
  check('自检执行未抛异常', false, e instanceof Error ? e.message : String(e));
}

writeFileSync('.selftest/m609_stage_pool_selfcheck.out.txt', lines.join('\n') + `\n合计 PASS=${pass} FAIL=${fail}\n`);
console.log(`合计 PASS=${pass} FAIL=${fail}`);
await ownerPool.end();
process.exit(fail > 0 ? 1 : 0);

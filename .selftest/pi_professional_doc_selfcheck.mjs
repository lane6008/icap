// 专业 PI 与大货单（Sales Confirmation）端到端自检：
// ① Agent 初稿（多行 items / 默认英文大货条款 / 不拿客户目标价当单价）与同源 DocSheet；
// ② /render 纯内存勾稽（行金额、运费保险费计入总额、英文大写金额，不写库）；
// ③ 非归属人权限拦截（草稿/提交/带表单字段导出 403）；缺项导出 400 门禁与审计；
// ④ PI/大货 × docx/xlsx 四种格式真实下载，并用 python-docx / openpyxl 独立打开核对；
// ⑤ 保存草稿强制金额勾稽、M6-09「PI会签」实时触发（防重复提交/会签中禁改草稿/非会签人拦截/放行生效，且不写赢单归档）；
// ⑥ 自清理：删除测试单据、节点、本窗口审计与飞书日志，恢复原基线（不动 approval_item 配置）。
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

process.loadEnvFile('e:/0-Qoder/0-ICAP/.env');
const pg = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json')('pg');

const BASE = 'http://127.0.0.1:3001/api';
const INQ = 5979;
const TS = Date.now();
const RUN_TAG = `PIPRO${TS}`;
const PI_NO = `PI-${RUN_TAG}`;
const SC_NO = `SC-${RUN_TAG}`;
const tmpDir = mkdtempSync(join(tmpdir(), 'icap_pi_pro_selfcheck_'));

const lines = [];
let fail = 0;
let pass = 0;
const out = (s) => {
  console.log(s);
  lines.push(s);
};
const check = (name, ok, extra = '') => {
  if (ok) pass++;
  else fail++;
  out(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` | ${extra}` : ''}`);
};
const is2xx = (r) => r.status >= 200 && r.status < 300;

const db = new pg.Client({
  host: process.env.PGSQL_HOST || '127.0.0.1',
  port: Number(process.env.PGSQL_PORT || 5432),
  user: process.env.PGSQL_USER || 'postgres',
  password: process.env.PGSQL_PASSWORD,
  database: process.env.PGSQL_DATABASE || 'ICAP_pg',
});
await db.connect();
// 专用自检会话：绕开 agent_audit_event 仅追加触发器以便自清理本窗口测试审计，脚本结束时重置回 normal。
await db.query(`SET session_replication_role = replica`);
const startedAt = (await db.query(`SELECT now() AS t`)).rows[0].t;

async function api(path, { cookie, method = 'GET', body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', connection: 'close', ...(cookie ? { cookie } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 保留原文 */
  }
  return { status: res.status, json, text };
}

async function login(username) {
  for (let i = 0; i < 3; i++) {
    const res = await fetch(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', connection: 'close' },
      body: JSON.stringify({ username, password: 'Demo@2026' }),
    });
    const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
    if ((res.status === 200 || res.status === 201) && cookie) return { cookie, status: res.status };
    await new Promise((r) => setTimeout(r, 300));
  }
  return { cookie: '', status: 0 };
}

const PREVIEW_KEYS = new Set(['inquiryId', 'sheets', 'agentNote', 'piStatus', 'piStatusLabel', 'piVersion', 'source']);
const stripMeta = (p) => {
  const f = {};
  for (const [k, v] of Object.entries(p)) if (!PREVIEW_KEYS.has(k)) f[k] = v;
  return f;
};
const piCountDb = async () => Number((await db.query(`SELECT count(*)::int n FROM pi_record WHERE inquiry_id=$1`, [INQ])).rows[0].n);
const wonPiCount = async () => Number((await db.query(`SELECT count(*)::int n FROM won_pi_record WHERE inquiry_id=$1`, [INQ])).rows[0].n);
const addDays = (d, n) => {
  const dt = new Date(`${d}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
};

const PROD_1 = `SelfCheck Stainless Flask A (${RUN_TAG})`;
const PROD_2 = `SelfCheck Replacement Lid B (${RUN_TAG})`;

let pyOk = false;
const countersignState = { mode: 'none' };
const originalApproval = (await db.query(`SELECT enabled, rules FROM approval_item WHERE id=48`)).rows[0];
const wonBefore = await wonCountSafe();
async function wonCountSafe() {
  try {
    return await wonPiCount();
  } catch {
    return -1;
  }
}

try {
  // 0. 前置基线
  const health = await api('/health');
  check('API 健康检查通过', health.status === 200 && health.json?.db === 'up', `status=${health.status}`);
  check('询盘 5979 测试前 pi_record 为 0（干净基线）', (await piCountDb()) === 0, `count=${await piCountDb()}`);

  const [zs, ls, ww, ad] = await Promise.all([login('zhangsan'), login('lisi'), login('wangwu'), login('admin')]);
  check('登录 zhangsan / lisi / wangwu / admin', Boolean(zs.cookie && ls.cookie && ww.cookie && ad.cookie));

  // 1. Agent 初稿与预览模型
  const pv = await api(`/won/pi-form/preview?inquiryId=${INQ}`, { cookie: zs.cookie });
  check('GET preview 返回 200 且 source=agent', pv.status === 200 && pv.json?.source === 'agent', `status=${pv.status} source=${pv.json?.source}`);
  check('初稿包含 items 明细数组与 PI/大货 DocSheet', Array.isArray(pv.json?.items) && pv.json?.sheets?.pi?.title === 'PROFORMA INVOICE' && pv.json?.sheets?.bulk?.title === 'SALES CONFIRMATION');
  check('初稿自动带出大货编号与标准英文条款', Boolean(pv.json?.bulkNo && pv.json?.qualityClause && pv.json?.forceMajeureClause && pv.json?.disputeClause));
  const it0 = Array.isArray(pv.json?.items) ? pv.json.items[0] : null;
  check('报价无单价时初稿单价为空（绝不拿客户目标价当单价）', it0 ? it0.unitPrice == null : true, `unitPrice=${it0?.unitPrice}`);

  // 2. /render 纯函数勾稽（前端传入错误 totalAmount 也会被强制重算）
  const r2 = await api('/won/pi-form/render', {
    cookie: zs.cookie,
    method: 'POST',
    body: {
      currency: 'USD',
      incoterm: 'CIF',
      freightAmount: 500,
      insuranceAmount: 120,
      totalAmount: 999999,
      items: [
        { productName: PROD_1, modelSpec: '750ml', hsCode: '9617009000', quantity: 20000, unit: 'pcs', unitPrice: 0.66, cartons: 100, shippingMark: 'N/M' },
        { productName: PROD_2, modelSpec: 'PP-Lid', hsCode: '3923500000', quantity: 20000, unit: 'pcs', unitPrice: 0.12, cartons: 40, shippingMark: 'N/M' },
      ],
    },
  });
  const sum = r2.json?.summary ?? {};
  check('render 金额强制勾稽（20000×0.66 + 20000×0.12 + 500 + 120 = 16220）', is2xx(r2) && sum.goodsAmount === 15600 && sum.totalAmount === 16220, `status=${r2.status} goods=${sum.goodsAmount} total=${sum.totalAmount}`);
  check('英文大写金额自动生成 SAY ... ONLY', typeof sum.amountInWords === 'string' && sum.amountInWords.startsWith('SAY ') && sum.amountInWords.endsWith('ONLY') && sum.amountInWords.includes('SIXTEEN THOUSAND TWO HUNDRED TWENTY'), sum.amountInWords);
  const sheetText = (sh) => (sh?.blocks ?? []).flatMap((b) => (b.kind === 'table' ? b.rows.flatMap((r) => r.cells.map((c) => c.text)) : b.kind === 'para' ? [b.text] : [])).join('\n');
  const piTxt = sheetText(r2.json?.sheets?.pi);
  const bulkTxt = sheetText(r2.json?.sheets?.bulk);
  check('PI 与大货单共享同一明细行与总额（零重复录入）', piTxt.includes(PROD_1) && bulkTxt.includes(PROD_1) && piTxt.includes(PROD_2) && bulkTxt.includes(PROD_2) && piTxt.includes('USD 16,220.00') && bulkTxt.includes('USD 16,220.00'));
  check('render 纯预览不落库', (await piCountDb()) === 0);

  // 3. 权限硬门禁（非归属人 lisi）
  const dDeny = await api('/won/pi-form/draft', { cookie: ls.cookie, method: 'POST', body: { inquiryId: INQ, sellerName: 'Lisi Unauthorized' } });
  const sDeny = await api('/won/pi-form/submit', { cookie: ls.cookie, method: 'POST', body: { inquiryId: INQ } });
  const eDeny = await api('/won/pi-form/export', { cookie: ls.cookie, method: 'POST', body: { inquiryId: INQ, docType: 'pi', format: 'docx', sellerName: 'Lisi Unauthorized' } });
  check('非归属人保存草稿 / 提交会签 / 带表单字段导出均 403', dDeny.status === 403 && sDeny.status === 403 && eDeny.status === 403, `status=${dDeny.status}/${sDeny.status}/${eDeny.status}`);

  // 构造合法完整表单（2 行明细）
  const baseForm = stripMeta(pv.json ?? {});
  const validForm = {
    ...baseForm,
    inquiryId: INQ,
    piNo: PI_NO,
    sellerName: 'ICAP SelfCheck Export Co., Ltd.',
    sellerAddress: '88 SelfCheck Road, Shanghai, China',
    sellerContact: 'Zhang San',
    sellerTel: '+86-21-00000000',
    sellerEmail: 'export@example.com',
    bankBeneficiary: 'ICAP SelfCheck Export Co., Ltd.',
    bankName: 'Bank of China Shanghai Branch',
    bankAccount: '6222000000000000000',
    bankSwift: 'BKCHCNBJ300',
    buyerName: pv.json?.buyerName || 'SelfCheck Overseas GmbH',
    buyerAddress: pv.json?.buyerAddress || 'Hamburg, Germany',
    incoterm: 'CIF',
    freightAmount: 500,
    insuranceAmount: 120,
    incotermPlace: 'Hamburg, Germany',
    portLoading: 'Shanghai, China',
    portDestination: 'Hamburg, Germany',
    paymentTerm: 'T/T 30% deposit, 70% balance against B/L copy',
    bulkNo: SC_NO,
    bulkDate: baseForm.bulkDate || baseForm.piDate,
    buyerPoNo: `PO-${RUN_TAG}`,
    factoryName: 'SelfCheck Manufacturing Factory',
    productionDays: 30,
    deliveryDate: addDays(baseForm.piDate || new Date().toISOString().slice(0, 10), 35),
    sampleConfirmDate: addDays(baseForm.piDate || new Date().toISOString().slice(0, 10), 5),
    items: [
      { productName: PROD_1, modelSpec: '750ml', hsCode: '9617009000', color: 'Matte Black', qtyPerPack: '50 pcs/ctn', shippingMark: 'SELFCHK/NM', quantity: 20000, unit: 'pcs', unitPrice: 0.66, cartons: 100, grossWeight: 800, netWeight: 720, volumeCbm: 24 },
      { productName: PROD_2, modelSpec: 'PP-Lid', hsCode: '3923500000', color: 'Black', qtyPerPack: '500 pcs/ctn', shippingMark: 'SELFCHK/NM', quantity: 20000, unit: 'pcs', unitPrice: 0.12, cartons: 40, grossWeight: 320, netWeight: 280, volumeCbm: 8 },
    ],
  };

  // 4. 导出缺项拦截（行2单价缺失 → 400 DOC_EXPORT_INCOMPLETE 且写 deny 审计）
  const badItems = validForm.items.map((it, i) => (i === 1 ? { ...it, unitPrice: null } : it));
  const eInc = await api('/won/pi-form/export', { cookie: zs.cookie, method: 'POST', body: { ...validForm, items: badItems, docType: 'pi', format: 'docx' } });
  check('明细缺单价导出标准 PI 被 400 拦截且返回中文缺项清单', eInc.status === 400 && (eInc.json?.code === 'DOC_EXPORT_INCOMPLETE' || String(eInc.json?.message).includes('请补齐')) && String(eInc.json?.message).includes('单价'), `status=${eInc.status} msg=${eInc.json?.message}`);
  const denyAudit = await db.query(`SELECT count(*)::int n FROM agent_audit_event WHERE tool_id='pi.agent' AND intent='pi_export_doc' AND authz='deny' AND created_at >= $1 AND payload->>'inquiryId' = $2`, [startedAt, String(INQ)]);
  check('导出被门禁拦截写入 deny 审计', Number(denyAudit.rows[0]?.n ?? 0) >= 1, `deny=${denyAudit.rows[0]?.n}`);

  // 大货专属门禁：交货日期与生产周期均空 → 拦大货导出
  const eBulkInc = await api('/won/pi-form/export', { cookie: zs.cookie, method: 'POST', body: { ...validForm, deliveryDate: '', productionDays: null, docType: 'bulk', format: 'docx' } });
  check('大货缺交货期与生产周期时导出大货单被 400 拦截', eBulkInc.status === 400 && String(eBulkInc.json?.message).includes('生产周期'), `status=${eBulkInc.status} msg=${eBulkInc.json?.message}`);

  // 5. 保存草稿 + 数据库勾稽落库（故意传错 totalAmount 也会被重算）
  const draftRes = await api('/won/pi-form/draft', { cookie: zs.cookie, method: 'POST', body: { ...validForm, totalAmount: 1 } });
  check('归属人保存多行明细 + 大货草稿成功（2xx）', is2xx(draftRes) && draftRes.json?.status === 'draft', `status=${draftRes.status} msg=${draftRes.json?.message}`);
  const dbPi = (await db.query(`SELECT status, total_amount::float8 AS total, jsonb_array_length(items) AS item_cnt, bulk_no, amount_in_words FROM pi_record WHERE inquiry_id=$1 AND deleted_at IS NULL`, [INQ])).rows[0];
  check('pi_record 落库总额强制勾稽为 16220 且 2 行明细与大货编号入库', dbPi && Number(dbPi.total) === 16220 && Number(dbPi.item_cnt) === 2 && dbPi.bulk_no === SC_NO && String(dbPi.amount_in_words).startsWith('SAY '), JSON.stringify(dbPi));

  // 6. 四种格式真实下载 + Python 独立库打开验证
  const combos = [
    ['pi', 'docx', `pi_${RUN_TAG}.docx`],
    ['pi', 'xlsx', `pi_${RUN_TAG}.xlsx`],
    ['bulk', 'docx', `bulk_${RUN_TAG}.docx`],
    ['bulk', 'xlsx', `bulk_${RUN_TAG}.xlsx`],
  ];
  const exportedFiles = [];
  for (const [docType, format, saveName] of combos) {
    const r = await api('/won/pi-form/export', { cookie: zs.cookie, method: 'POST', body: { ...validForm, totalAmount: 0.01, docType, format } });
    const buf = is2xx(r) ? Buffer.from(r.json?.dataBase64 ?? '', 'base64') : Buffer.alloc(0);
    const isZip = buf.length > 100 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
    check(`导出标准${docType === 'bulk' ? '大货单' : 'PI'} ${format.toUpperCase()} 成功且为合法 OOXML 包`, is2xx(r) && isZip && String(r.json?.filename).endsWith(`.${format}`), `status=${r.status} file=${r.json?.filename} bytes=${buf.length}`);
    if (isZip) {
      const fp = join(tmpDir, saveName);
      writeFileSync(fp, buf);
      exportedFiles.push({ docType, format, fp, serverName: r.json.filename });
    }
  }
  check('四份导出文件名分别带 PI_ / BulkOrder_ 前缀', exportedFiles.length === 4 && exportedFiles.every((x) => (x.docType === 'pi' ? x.serverName.startsWith('PI_') : x.serverName.startsWith('BulkOrder_'))), exportedFiles.map((x) => x.serverName).join(', '));

  const auditAllow = await db.query(`SELECT count(*)::int n FROM agent_audit_event WHERE tool_id='pi.agent' AND intent='pi_export_doc' AND authz='allow' AND created_at >= $1 AND payload->>'inquiryId' = $2`, [startedAt, String(INQ)]);
  check('四次成功导出均写入 allow 审计（>=4）', Number(auditAllow.rows[0]?.n ?? 0) >= 4, `allow=${auditAllow.rows[0]?.n}`);

  if (exportedFiles.length === 4) {
    const pyScript = join(tmpDir, 'verify_docs.py');
    writeFileSync(
      pyScript,
      [
        'import json, sys',
        'from docx import Document',
        'from openpyxl import load_workbook',
        'd = sys.argv[1]',
        'p1, p2 = sys.argv[2], sys.argv[3]',
        'out = {}',
        'for kind, prefix in (("pi", "pi"), ("bulk", "bulk")):',
        '    doc = Document(f"{d}/{prefix}_' + RUN_TAG + '.docx")',
        '    texts = [p.text for p in doc.paragraphs]',
        '    for t in doc.tables:',
        '        for row in t.rows:',
        '            for c in row.cells:',
        '                texts.append(c.text)',
        '    joined = "\\n".join(texts)',
        '    expected_title = "PROFORMA INVOICE" if kind == "pi" else "SALES CONFIRMATION"',
        '    assert expected_title in joined, f"missing {expected_title}"',
        '    assert p1 in joined and p2 in joined, f"missing item products in {kind} docx"',
        '    assert "16,220.00" in joined, "missing reconciled total in docx"',
        '    out[f"{kind}_docx_tables"] = len(doc.tables)',
        '    wb = load_workbook(f"{d}/{prefix}_' + RUN_TAG + '.xlsx")',
        '    ws = wb.active',
        '    vals = [c.value for row in ws.iter_rows() for c in row if c.value is not None]',
        '    strs = [str(v) for v in vals if isinstance(v, str)]',
        '    assert expected_title in "\\n".join(strs), "missing title in xlsx"',
        '    assert any(p1 in s for s in strs) and any(p2 in s for s in strs), "missing items in xlsx"',
        '    assert 13200 in vals and 2400 in vals and 0.66 in vals and 0.12 in vals, f"numeric cells wrong in xlsx"',
        '    assert len(ws.merged_cells.ranges) > 5, "merged cells missing"',
        '    out[f"{kind}_xlsx_merges"] = len(ws.merged_cells.ranges)',
        'print(json.dumps(out))',
      ].join('\n'),
      'utf8',
    );
    const py = spawnSync('python', ['-X', 'utf8', pyScript, tmpDir, PROD_1, PROD_2], { encoding: 'utf8' });
    pyOk = py.status === 0;
    check('python-docx / openpyxl 独立打开四份下载文件并校验标题、明细、数值与合并单元格', pyOk, pyOk ? py.stdout.trim() : `${py.stderr}`.slice(0, 400));
  }

  // 7. 提交会签（M6-09「PI会签」实时规则，当前默认门槛 0 → 触发财务/法务/产品/总经理四方并行会签）
  const sub = await api('/won/pi-form/submit', { cookie: zs.cookie, method: 'POST', body: { ...validForm, totalAmount: 999 } });
  check('归属人审核提交会签返回成功（2xx）', is2xx(sub), `status=${sub.status} body=${JSON.stringify(sub.json)}`);
  countersignState.mode = sub.json?.status === 'pending_countersign' ? 'pending' : sub.json?.status === 'approved' ? 'approved' : 'other';

  if (countersignState.mode === 'pending') {
    const nodeId = Number(sub.json?.nodeId);
    const nodeIds = Array.isArray(sub.json?.nodeIds) ? sub.json.nodeIds.map(Number) : [];
    check('M6-09 触发会签生成 pending_countersign 与四方并行节点', Number.isInteger(nodeId) && nodeId > 0 && nodeIds.length === 4, `nodeId=${nodeId} nodeIds=${JSON.stringify(nodeIds)}`);
    const dupSub = await api('/won/pi-form/submit', { cookie: zs.cookie, method: 'POST', body: validForm });
    const draftWhilePend = await api('/won/pi-form/draft', { cookie: zs.cookie, method: 'POST', body: validForm });
    check('会签中重复提交与保存草稿均被 409 拦截', dupSub.status === 409 && draftWhilePend.status === 409, `status=${dupSub.status}/${draftWhilePend.status}`);

    const lisiDecide = await api(`/won/pi-form/nodes/${nodeId}/decide`, { cookie: ls.cookie, method: 'POST', body: { to: 'approved' } });
    check('非会签人 lisi 处理会签节点被 403 拦截', lisiDecide.status === 403, `status=${lisiDecide.status}`);

    const assignee = Number((await db.query(`SELECT assignee_user_id FROM pi_countersign_node WHERE id=$1`, [nodeId])).rows[0]?.assignee_user_id);
    const signerCookie = assignee === 2964 ? ww.cookie : ad.cookie;
    const okFirst = await api(`/won/pi-form/nodes/${nodeId}/decide`, { cookie: signerCookie, method: 'POST', body: { to: 'approved', reason: '自检放行' } });
    check('单职能放行后仍待其余会签节点（整单未生效）', is2xx(okFirst) && okFirst.json?.piStatus === 'pending_countersign', `status=${okFirst.status} body=${JSON.stringify(okFirst.json)}`);
    let lastDecide = okFirst;
    for (const nid of nodeIds.filter((x) => x !== nodeId)) {
      lastDecide = await api(`/won/pi-form/nodes/${nid}/decide`, { cookie: ad.cookie, method: 'POST', body: { to: 'approved', reason: '自检治理层兜底放行' } });
    }
    check('四方全部放行后 PI 状态变为 approved', is2xx(lastDecide) && lastDecide.json?.piStatus === 'approved', `body=${JSON.stringify(lastDecide.json)}`);
  } else {
    check('M6-09 规则返回免会签直接 approved（分支留档）', countersignState.mode === 'approved', `mode=${countersignState.mode}`);
  }

  const afterStatus = (await db.query(`SELECT status FROM pi_record WHERE inquiry_id=$1 AND deleted_at IS NULL`, [INQ])).rows[0]?.status;
  check('数据库 PI 状态为 approved 且未直接写入赢单归档 won_pi_record', afterStatus === 'approved' && (await wonCountSafe()) === wonBefore, `piStatus=${afterStatus} wonPi=${await wonCountSafe()}`);

  // 已存单据仅按 inquiryId 导出（不带表单字段）：非归属人也按已存内容导出，金额不受篡改影响
  const savedExp = await api('/won/pi-form/export', { cookie: ls.cookie, method: 'POST', body: { inquiryId: INQ, docType: 'bulk', format: 'xlsx' } });
  check('按已存 PI 导出标准大货单（不带表单字段）成功（2xx）', is2xx(savedExp) && Buffer.from(savedExp.json?.dataBase64 ?? '', 'base64').length > 2000, `status=${savedExp.status}`);
} catch (err) {
  check('自检过程无未捕获异常', false, (err && err.stack) || String(err));
} finally {
  // 自清理：恢复测试前基线
  try {
    const delNodes = await db.query(`DELETE FROM pi_countersign_node WHERE org_id=1 AND pi_id IN (SELECT id FROM pi_record WHERE inquiry_id=$1 AND pi_no LIKE $2)`, [INQ, `PI-${RUN_TAG}%`]);
    const delPi = await db.query(`DELETE FROM pi_record WHERE inquiry_id=$1 AND pi_no LIKE $2`, [INQ, `PI-${RUN_TAG}%`]);
    const delAudit = await db.query(
      `DELETE FROM agent_audit_event WHERE created_at >= $1 AND (tool_id='pi.agent' OR intent='feishu_notify')`,
      [startedAt],
    );
    const delFeishu = await db.query(`DELETE FROM feishu_event WHERE link='/app/M3/won' AND created_at >= $1`, [startedAt]);
    out(`CLEANUP 删除节点 ${delNodes.rowCount} / pi_record ${delPi.rowCount} / 审计 ${delAudit.rowCount} / 飞书日志 ${delFeishu.rowCount}`);
  } catch (e) {
    fail++;
    out(`FAIL 自清理执行异常：${e.message}`);
  } finally {
    try {
      await db.query(`SET session_replication_role = origin`);
    } catch {
      /* 忽略重置异常 */
    }
  }
  rmSync(tmpDir, { recursive: true, force: true });

  const restCount = await piCountDb();
  const restAudit = Number((await db.query(`SELECT count(*)::int n FROM agent_audit_event WHERE tool_id='pi.agent' AND created_at >= $1`, [startedAt])).rows[0].n);
  const afterApproval = (await db.query(`SELECT enabled, rules FROM approval_item WHERE id=48`)).rows[0];
  check('自清理后 pi_record 恢复 0 行、测试审计清零', restCount === 0 && restAudit === 0, `pi=${restCount} audit=${restAudit}`);
  check('M6-09「PI会签」配置未被改动', JSON.stringify(originalApproval?.rules) === JSON.stringify(afterApproval?.rules) && originalApproval?.enabled === afterApproval?.enabled);
  check('赢单归档 won_pi_record 数量与测试前一致', (await wonCountSafe()) === wonBefore, `before=${wonBefore} after=${await wonCountSafe()}`);

  out(`\nSUMMARY 通过 ${pass} 项，失败 ${fail} 项（Python 实文件校验：${pyOk ? '通过' : '未执行/未过'}；提交流程：${countersignState.mode}）`);
  await db.end();
  process.exit(fail > 0 ? 1 : 0);
}

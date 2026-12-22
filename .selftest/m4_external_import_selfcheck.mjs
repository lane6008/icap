// M4-07 资料导入（外部资料导入，仅供 BI 模块调用、不纳入知识库）端到端自检：
// 覆盖：表结构/20列中文注释/RLS/权限基线 → CSV 与 DEFLATE XLSX 表格解析、PDF 文档归档 → 列表/筛选/详情/BI汇总/原件下载逐字节一致
//       → 软删与越权 403/401/参数 400 中文提示 → 知识库各表计数前后零变化 → 测试数据与审计彻底清理。
import fs from 'node:fs';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

process.loadEnvFile('e:/0-Qoder/0-ICAP/.env');
const { Client } = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json')('pg');

const BASE = process.env.ICAP_API_BASE || 'http://127.0.0.1:3001/api';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` | ${detail}` : ''}`);
};
const is2xx = (r) => r.status >= 200 && r.status < 300;

async function req(path, { method = 'GET', body, cookie } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      connection: 'close',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text, headers: res.headers };
}

async function login(username, password = 'Demo@2026') {
  const r = await req('/auth/login', { method: 'POST', body: { username, password } });
  if (!is2xx(r)) throw new Error(`登录失败 ${username}: ${r.status} ${r.text}`);
  return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}

// 构造带 DEFLATE 压缩的真实 zip/xlsx（含 sharedStrings、内联字符串、数值、跨列引用）
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function buildZip(files, method = 8) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.from(content, 'utf8');
    const comp = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const crc = crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    const local = Buffer.concat([lh, nameBuf, comp]);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([ch, nameBuf]));
    locals.push(local);
    offset += local.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(centrals.length, 8);
  eocd.writeUInt16LE(centrals.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

const db = new Client({
  host: process.env.PGSQL_HOST || '127.0.0.1',
  port: Number(process.env.PGSQL_PORT || 5432),
  user: process.env.PGSQL_USER,
  password: process.env.PGSQL_PASSWORD,
  database: process.env.PGSQL_DATABASE,
});
await db.connect();

const marker = `自检M4外部资料${Date.now()}`;
const testStart = new Date();
let adminCookie = '';
const createdIds = [];
let kbTables = [];
let kbBefore = {};

async function kbCounts() {
  const out = {};
  for (const t of kbTables) {
    const { rows } = await db.query(`SELECT count(*)::int AS c FROM "${t}"`);
    out[t] = rows[0].c;
  }
  return out;
}

try {
  // 1. 表结构、注释、RLS、权限基线
  const { rows: cols } = await db.query(
    `SELECT a.attname AS name, d.description AS comment
       FROM pg_attribute a
       LEFT JOIN pg_description d ON d.objoid = a.attrelid AND d.objsubid = a.attnum
      WHERE a.attrelid = 'external_bi_dataset'::regclass AND a.attnum > 0 AND NOT a.attisdropped`,
  );
  const { rows: tcomm } = await db.query(
    `SELECT obj_description('external_bi_dataset'::regclass) AS c`,
  );
  check('表注释与 20 列中文注释齐全', Boolean(tcomm[0]?.c) && cols.length === 20 && cols.every((c) => c.comment && c.comment.trim().length > 0), `列数=${cols.length}`);

  const { rows: rls } = await db.query(
    `SELECT c.relrowsecurity AS enabled,
            has_table_privilege('icap_app', 'external_bi_dataset', 'SELECT,INSERT,UPDATE,DELETE') AS app_grant
       FROM pg_class c WHERE c.relname = 'external_bi_dataset'`,
  );
  check('RLS 开启且 icap_app 权限已授权', rls[0]?.enabled === true && rls[0]?.app_grant === true);

  const { rows: permRows } = await db.query(
    `SELECT count(*)::int AS live,
            (SELECT count(*)::int FROM icap_role_permission_default WHERE capability LIKE 'external_data:%') AS def
       FROM icap_role_permission WHERE capability LIKE 'external_data:%' AND effect='allow'`,
  );
  check('external_data 能力已写入现行授权与默认基线表', permRows[0].live >= 10 && permRows[0].def >= 10, JSON.stringify(permRows[0]));

  const kbList = await db.query(`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'knowledge%' ORDER BY tablename`);
  kbTables = kbList.rows.map((r) => r.tablename);
  kbBefore = await kbCounts();

  // 2. 登录与菜单可见性
  adminCookie = await login('admin');
  const { rows: rolesOfLisi } = await db.query(
    `SELECT r.role_code FROM icap_user u JOIN icap_user_role r ON r.user_id=u.id WHERE u.username='lisi'`,
  );
  const lisiRoles = rolesOfLisi.map((r) => r.role_code);
  const lisiCookie = await login('lisi');

  // 无权限访问检查（lisi 若恰有权限则另找一个无权限角色账号）
  let noPermCookie = lisiCookie;
  let noPermLabel = `lisi(${lisiRoles.join(',')})`;
  const lisiProbe = await req('/analytics/external-datasets', { cookie: lisiCookie });
  if (lisiProbe.status !== 403) {
    const { rows: cand } = await db.query(
      `SELECT DISTINCT u.username FROM icap_user u
        JOIN icap_user_role ur ON ur.user_id=u.id
        JOIN icap_role_permission rp ON rp.role_code=ur.role_code AND rp.org_id=1
       WHERE u.username NOT IN ('admin','lisi')
         AND ur.role_code NOT IN ('system_admin','gm','owner','marketing_manager','sales_manager')
         AND NOT EXISTS (SELECT 1 FROM icap_role_permission x WHERE x.role_code=ur.role_code AND x.capability='external_data:view' AND x.effect='allow' AND x.org_id=1)
       LIMIT 3`,
    );
    if (cand[0]) {
      noPermCookie = await login(cand[0].username);
      noPermLabel = cand[0].username;
    }
  }
  check('未登录访问外部资料接口返回 401/403', [401, 403].includes((await req('/analytics/external-datasets')).status));

  // 3. CSV 导入（BOM + 引号转义 + 前导零保护）
  const csvText = '\uFEFF月份,区域,进口额,备注,邮编\n2026-11,欧盟,12500,"含""重点""市场",01234\n2026-11,东盟,8600,常规,04567\n';
  const csvBody = {
    name: `${marker}-海关CSV`,
    category: 'trade_customs',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    sourceDesc: '海关总署测试口径',
    remark: '自检导入',
    file: { name: `${marker}.csv`, mime: 'text/csv', data: Buffer.from(csvText, 'utf8').toString('base64') },
  };
  const csvRes = await req('/analytics/external-datasets', { method: 'POST', body: csvBody, cookie: adminCookie });
  if (is2xx(csvRes)) createdIds.push(csvRes.json.id);
  check('导入 CSV 成功且解析为表格数据', is2xx(csvRes) && csvRes.json.dataKind === 'table' && csvRes.json.rowCount === 2, `${csvRes.status} ${csvRes.text.slice(0, 160)}`);
  check('中文标签随行返回（无英文枚举直出）',
    csvRes.json?.categoryLabel === '海关与贸易数据' && csvRes.json?.dataKindLabel === '表格数据' && csvRes.json?.periodText === '2026-11-01 至 2026-11-30');
  check('CSV 表头与数值/引号/前导零解析正确',
    Array.isArray(csvRes.json?.headers) && csvRes.json.headers.join('|') === '月份|区域|进口额|备注|邮编'
    && csvRes.json.rows[0]['进口额'] === 12500 && csvRes.json.rows[0]['备注'] === '含"重点"市场' && csvRes.json.rows[0]['邮编'] === '01234');

  // 4. XLSX（DEFLATE + sharedStrings + inlineStr + 跨列引用 B2）导入
  const xlsxBuf = buildZip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types/>',
    'xl/workbook.xml': '<?xml version="1.0"?><workbook><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0"?><Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<?xml version="1.0"?><sst><si><t>竞品</t></si><si><t>价格</t></si><si><t>竞品A</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<?xml version="1.0"?><worksheet><sheetData>'
      + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>币种</t></is></c></row>'
      + '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>99.5</v></c><c r="D2" t="str"><v>USD</v></c></row>'
      + '</sheetData></worksheet>',
  }, 8);
  const xlsxBody = {
    name: `${marker}-竞品XLSX`,
    category: 'competitor',
    periodStart: '2026-10-01',
    periodEnd: '2026-10-31',
    file: { name: `${marker}.xlsx`, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: xlsxBuf.toString('base64') },
  };
  const xlsxRes = await req('/analytics/external-datasets', { method: 'POST', body: xlsxBody, cookie: adminCookie });
  if (is2xx(xlsxRes)) createdIds.push(xlsxRes.json.id);
  check('导入 DEFLATE 压缩 XLSX 成功（sharedStrings/inlineStr/跨列/小数）',
    is2xx(xlsxRes) && xlsxRes.json.dataKind === 'table' && xlsxRes.json.headers.join(',') === '竞品,价格,第C列,币种'
    && xlsxRes.json.rows[0]['竞品'] === '竞品A' && xlsxRes.json.rows[0]['价格'] === 99.5 && xlsxRes.json.rows[0]['币种'] === 'USD',
    `${xlsxRes.status} ${JSON.stringify(xlsxRes.json?.rows ?? xlsxRes.text).slice(0, 160)}`);

  // 5. PDF 文档归档
  const pdfBuf = Buffer.from('%PDF-1.4\n%自检外部行业白皮书\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF', 'utf8');
  const pdfRes = await req('/analytics/external-datasets', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      name: `${marker}-行业PDF`,
      category: 'industry_market',
      file: { name: `${marker}.pdf`, mime: 'application/pdf', data: pdfBuf.toString('base64') },
    },
  });
  if (is2xx(pdfRes)) createdIds.push(pdfRes.json.id);
  check('导入 PDF 按文档资料归档且行数为 0', is2xx(pdfRes) && pdfRes.json.dataKind === 'document' && pdfRes.json.rowCount === 0 && pdfRes.json.dataKindLabel === '文档资料', `${pdfRes.status}`);

  // 6. 列表 / 筛选 / 详情 / BI 汇总 / 原件下载
  const listRes = await req(`/analytics/external-datasets?keyword=${encodeURIComponent(marker)}&limit=50`, { cookie: adminCookie });
  check('列表按关键词筛选命中 3 条且返回总体汇总', is2xx(listRes) && listRes.json.items.length === 3 && typeof listRes.json.summary.totalCount === 'number' && listRes.json.items.every((i) => !('rows' in i) && !('file_data' in i)));
  const catRes = await req(`/analytics/external-datasets?category=competitor&keyword=${encodeURIComponent(marker)}`, { cookie: adminCookie });
  check('按分类筛选仅返回竞品分类', is2xx(catRes) && catRes.json.items.length === 1 && catRes.json.items[0].category === 'competitor');

  const detailRes = await req(`/analytics/external-datasets/${csvRes.json.id}`, { cookie: adminCookie });
  check('详情接口返回完整 headers/rows 供 BI 读取', is2xx(detailRes) && detailRes.json.rows.length === 2 && detailRes.json.rows[1]['进口额'] === 8600);

  const summaryRes = await req('/analytics/external-datasets/summary', { cookie: adminCookie });
  const cs = summaryRes.json?.categories?.find((c) => c.category === 'trade_customs');
  check('BI 专用 /summary 汇总接口可用（返回中文分类名与行数）', is2xx(summaryRes) && Array.isArray(summaryRes.json.categories) && summaryRes.json.categories.every((c) => c.categoryLabel && typeof c.datasetCount === 'number') && cs && cs.totalRows >= 2);

  const fileRes = await req(`/analytics/external-datasets/${pdfRes.json.id}/file`, { cookie: adminCookie });
  check('原件下载 base64 与原文件逐字节一致', is2xx(fileRes) && fileRes.json.name.endsWith('.pdf') && Buffer.from(fileRes.json.data, 'base64').equals(pdfBuf));

  // 7. 权限与错误输入校验
  check('无权限角色访问列表/导入/删除均被拒绝 403', noPermCookie && (await req('/analytics/external-datasets', { cookie: noPermCookie })).status === 403
    && (await req('/analytics/external-datasets', { method: 'POST', body: csvBody, cookie: noPermCookie })).status === 403
    && (await req(`/analytics/external-datasets/${csvRes.json.id}`, { method: 'DELETE', cookie: noPermCookie })).status === 403, noPermLabel);

  const bad1 = await req('/analytics/external-datasets', { method: 'POST', body: { ...csvBody, name: '  ' }, cookie: adminCookie });
  const bad2 = await req('/analytics/external-datasets', { method: 'POST', body: { ...csvBody, category: 'bad_cat' }, cookie: adminCookie });
  const bad3 = await req('/analytics/external-datasets', { method: 'POST', body: { ...csvBody, periodStart: '2026-12-01', periodEnd: '2026-11-01' }, cookie: adminCookie });
  const bad4 = await req('/analytics/external-datasets', { method: 'POST', body: { ...csvBody, file: { name: 'old.xls', mime: 'application/vnd.ms-excel', data: csvBody.file.data } }, cookie: adminCookie });
  const bad5 = await req('/analytics/external-datasets', { method: 'POST', body: { ...csvBody, file: { name: 'empty.csv', data: Buffer.from('a,b\n').toString('base64') } }, cookie: adminCookie });
  check('非法输入全部返回 400 中文错误（名称/分类/周期倒置/.xls/空表格）',
    [bad1, bad2, bad3, bad4, bad5].every((r) => r.status === 400 && /[一-龥]/.test(r.json?.message || '')),
    [bad1, bad2, bad3, bad4, bad5].map((r) => r.json?.message).join(' | '));

  // 8. 软删验证
  const delRes = await req(`/analytics/external-datasets/${pdfRes.json.id}`, { method: 'DELETE', cookie: adminCookie });
  const afterDelList = await req(`/analytics/external-datasets?keyword=${encodeURIComponent(marker)}&limit=50`, { cookie: adminCookie });
  const afterDelDetail = await req(`/analytics/external-datasets/${pdfRes.json.id}`, { cookie: adminCookie });
  check('删除后列表不再出现且详情返回 404', delRes.status === 200 && delRes.json?.deleted === true && afterDelList.json.items.length === 2 && afterDelDetail.status === 404);

  // 9. 知识库零写入断言
  const kbAfter = await kbCounts();
  check('知识库所有 knowledge_* 表计数完全未变（不纳入知识库）',
    JSON.stringify(kbBefore) === JSON.stringify(kbAfter),
    `${kbTables.length} 张表 ${JSON.stringify(kbAfter)}`);

  // 10. 前端静态断言
  const menuTs = fs.readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/nav/menu.ts', 'utf8');
  const featureTs = fs.readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/pages/FeaturePage.tsx', 'utf8');
  const pageTsx = fs.readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/pages/bi/ExternalImportPage.tsx', 'utf8');
  const m4Idx = menuTs.indexOf("key: 'M4'");
  const m5Idx = menuTs.indexOf("key: 'M5'");
  const m4Slice = m4Idx >= 0 ? menuTs.slice(m4Idx, m5Idx > m4Idx ? m5Idx : undefined) : '';
  check('M4 二级菜单含「资料导入」M4-07 并绑定 external-import 渲染', m4Slice.includes("key: 'external-import'") && m4Slice.includes("code: 'M4-07'") && m4Slice.includes("title: '资料导入'"));
  check('FeaturePage 挂载 ExternalImportPage 且复用 readOnly 只读控制', featureTs.includes("item.render === 'external-import'") && featureTs.includes('<ExternalImportPage readOnly={readOnly} />'));
  check('页面文案全中文纪律：无蓝框 info Alert、弹窗居中且内部滚动、明确不纳入知识库说明',
    !pageTsx.includes('type="info"') && pageTsx.includes('centered') && pageTsx.includes("maxHeight: '72vh'") && pageTsx.includes('不纳入知识库') && pageTsx.includes('导入的外部资料列表'));
} finally {
  // 清理测试产生的业务行（含软删行，物理删除）与审计事件
  await db.query('SET session_replication_role = replica');
  try {
    const byIds = createdIds.length > 0 ? await db.query('DELETE FROM external_bi_dataset WHERE id = ANY($1::bigint[])', [createdIds]) : { rowCount: 0 };
    const byName = await db.query('DELETE FROM external_bi_dataset WHERE name LIKE $1', [`${marker}%`]);
    const auditDel = await db.query(
      `DELETE FROM agent_audit_event WHERE tool_id IN ('external_data_import','external_data_delete') AND created_at >= $1`,
      [testStart],
    );
    const { rows: leftRows } = await db.query('SELECT count(*)::int AS c FROM external_bi_dataset WHERE name LIKE $1', [`${marker}%`]);
    console.log(`CLEANUP external_bi_dataset byIds=${byIds.rowCount} byName=${byName.rowCount} audit=${auditDel.rowCount} remain=${leftRows[0].c}`);
  } finally {
    await db.query('SET session_replication_role = origin');
  }
  await db.end();
}

const failed = results.filter((r) => !r.ok);
console.log(`\nSUMMARY ${results.length - failed.length}/${results.length} PASS`);
process.exit(failed.length ? 1 : 0);

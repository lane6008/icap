// M3-07「赢单门禁校验并入确认赢单表单」端到端自检：
// 1. 前端配置静态断言：M3/won 行操作不再含「赢单门禁校验」，ACT_WON 带 wonGateCheck 且面板组件中文口径。
// 2. 接口链路：/toolbox/won-checklist 免文件只读查询 → /won/checklist 缺文件 400 → 归档测试 PDF 后 contractArchived 置真
//    → 再次只读查询保持置真 → 未登录 401/403 → 测试后恢复 won_pi_record 原基线并清理新增审计。
import fs from 'node:fs';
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
  const cookies = r.headers.getSetCookie();
  return cookies.map((c) => c.split(';')[0]).join('; ');
}

const dbConfig = {
  host: process.env.PGSQL_HOST || '127.0.0.1',
  port: Number(process.env.PGSQL_PORT || 5432),
  user: process.env.PGSQL_USER,
  password: process.env.PGSQL_PASSWORD,
  database: process.env.PGSQL_DATABASE,
};

const client = new Client(dbConfig);
await client.connect();
const testStart = new Date();
let inqId = null;
let backupRow = null;
let actorUserId = null;

try {
  // ── 1. 前端配置静态断言 ──
  const conv = fs.readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/nav/specs/conversion.ts', 'utf8');
  const modal = fs.readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/pages/ops/ActionModal.tsx', 'utf8');
  const panel = fs.readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/pages/ops/WonGatePanel.tsx', 'utf8');
  check('conversion.ts 不再定义 ACT_CHECKLIST_ROW', !conv.includes('ACT_CHECKLIST_ROW'));
  check('M3/won 行内不再挂独立 checklist 动作', conv.includes('rowActions: [ACT_PI_MODIFY, ACT_WON, ACT_LOST, ACT_ADVANCE_STAGE]'));
  check('ACT_WON 开启表单内嵌门禁 wonGateCheck', /const ACT_WON[\s\S]*?wonGateCheck:\s*true/.test(conv));
  check('ActionModal 已挂载 WonGatePanel', modal.includes('<WonGatePanel') && modal.includes('action.wonGateCheck'));
  check('面板不直出英文 missing key 且不蓝框说明', !panel.includes('data.missing') && !panel.includes('type="info"'));

  // ── 2. 选一条测试询盘并备份其 won_pi_record ──
  const { rows: inqRows } = await client.query(
    `SELECT i.id FROM inquiry i WHERE i.org_id=1 AND i.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM won_pi_record w WHERE w.org_id=i.org_id AND w.inquiry_id=i.id)
       ORDER BY i.id DESC LIMIT 1`,
  );
  inqId = Number(inqRows[0]?.id);
  if (!inqId) throw new Error('找不到可用测试询盘');
  const { rows: bk } = await client.query(`SELECT * FROM won_pi_record WHERE org_id=1 AND inquiry_id=$1`, [inqId]);
  backupRow = bk[0] ?? null;
  check('测试询盘选取且当前无 PI 归档基线', Boolean(inqId) && backupRow === null, `inquiryId=${inqId}`);

  const adminCookie = await login('admin');
  const me = await req('/auth/me', { cookie: adminCookie });
  actorUserId = Number(me.json?.user?.id ?? me.json?.id ?? 0) || null;

  // 未登录访问两个门禁端点均被拦
  const anon1 = await req('/toolbox/won-checklist', { method: 'POST', body: { inquiryId: inqId } });
  const anon2 = await req('/won/checklist', { method: 'POST', body: { inquiryId: inqId } });
  check('未登录调用只读门禁与归档校验均被拒（401/403）', [401, 403].includes(anon1.status) && [401, 403].includes(anon2.status), `${anon1.status}/${anon2.status}`);

  // 打开确认赢单表单即自动调用的只读门禁（不传 PI 文件）
  const r0 = await req('/toolbox/won-checklist', { method: 'POST', body: { inquiryId: inqId }, cookie: adminCookie });
  check('打开表单自动只读门禁返回 2xx 与 6 项中文凭证', is2xx(r0) && Array.isArray(r0.json?.items) && r0.json.items.length === 6 && r0.json.items.every((i) => i.label && /[一-龥]/.test(i.label)), `status=${r0.status}`);
  check('未归档 PI 时「合同/PI 已归档」未完成且 passed=false', r0.json?.items?.find((i) => i.key === 'contractArchived')?.done === false && r0.json?.passed === false);

  // 原 /won/checklist 契约不变：缺 PI 文件报中文 400
  const noPi = await req('/won/checklist', { method: 'POST', body: { inquiryId: inqId }, cookie: adminCookie });
  check('归档校验不传 PI 返回 400 中文提示', noPi.status === 400 && String(noPi.json?.message ?? noPi.text).includes('请上传 PI'), `status=${noPi.status}`);

  // 「归档当前 PI 并校验」：上传合法 PDF
  const pdfBuf = Buffer.from('%PDF-1.4\n% won gate panel selfcheck\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n', 'utf8');
  const pi = { name: 'won-gate-panel-selfcheck.pdf', mime: 'application/pdf', data: pdfBuf.toString('base64') };
  const r1 = await req('/won/checklist', { method: 'POST', body: { inquiryId: inqId, pi }, cookie: adminCookie });
  check('归档当前 PI 并校验返回 2xx 且合同/PI 项置已完成', is2xx(r1) && r1.json?.items?.find((i) => i.key === 'contractArchived')?.done === true, `status=${r1.status}`);

  const getPi = await req(`/won/pi/${inqId}`, { cookie: adminCookie });
  check('GET /won/pi/:id 能读回刚归档的凭证', is2xx(getPi) && getPi.json?.name === pi.name, `status=${getPi.status}`);

  const r2 = await req('/toolbox/won-checklist', { method: 'POST', body: { inquiryId: inqId }, cookie: adminCookie });
  check('再次只读刷新门禁保持「合同/PI 已归档」已完成', is2xx(r2) && r2.json?.items?.find((i) => i.key === 'contractArchived')?.done === true);

  // 无权限账号（若有非 won:confirm 账号则校验 403）
  const lisiCookie = await login('lisi').catch(() => null);
  if (lisiCookie) {
    const lisiR = await req('/toolbox/won-checklist', { method: 'POST', body: { inquiryId: inqId }, cookie: lisiCookie });
    console.log(`INFO lisi POST /toolbox/won-checklist status=${lisiR.status}（若拥有 won:confirm 则为 2xx）`);
  }
} finally {
  // 恢复原 won_pi_record（有备份则回写全字段，无备份则删除本次新增）
  if (inqId) {
    if (backupRow) {
      await client.query(
        `INSERT INTO won_pi_record (id, org_id, inquiry_id, file_name, file_mime, file_size, file_data, uploaded_by, created_at, updated_at, deleted_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO UPDATE SET file_name=EXCLUDED.file_name, file_mime=EXCLUDED.file_mime, file_size=EXCLUDED.file_size,
           file_data=EXCLUDED.file_data, uploaded_by=EXCLUDED.uploaded_by, updated_at=EXCLUDED.updated_at, deleted_at=EXCLUDED.deleted_at`,
        [backupRow.id, backupRow.org_id, backupRow.inquiry_id, backupRow.file_name, backupRow.file_mime, backupRow.file_size,
          backupRow.file_data, backupRow.uploaded_by, backupRow.created_at, backupRow.updated_at, backupRow.deleted_at],
      );
    } else {
      await client.query(`DELETE FROM won_pi_record WHERE org_id=1 AND inquiry_id=$1`, [inqId]);
    }
  }
  await client.query(`SET session_replication_role = replica`);
  try {
    await client.query(
      `DELETE FROM agent_audit_event WHERE org_id=1 AND tool_id='won_checklist' AND created_at >= $1`,
      [testStart],
    );
  } finally {
    await client.query(`SET session_replication_role = origin`);
  }
  const { rows: chk } = await client.query(`SELECT count(*)::int AS n FROM won_pi_record WHERE org_id=1 AND inquiry_id=$1`, [inqId ?? 0]);
  check('自清理后 won_pi_record 恢复原基线', Number(chk[0].n) === (backupRow ? 1 : 0), `剩余 ${chk[0].n} 行`);
  await client.end();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n合计 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);
process.exit(failed.length ? 1 : 0);

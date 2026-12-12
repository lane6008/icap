// 需求④验证：市场部经理 ailing 登录 → 有效询盘列表新列 / 台账详情新字段 / 真实改判写路径。
// 结果统一落盘（PowerShell 控制台会把中文转码成乱码，不作为判读依据）。
import { writeFileSync } from 'node:fs';
const BASE = process.env.API_BASE ?? 'http://localhost:3001/api';
const out = [];
const log = (s) => out.push(s);

const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'ailing', password: 'Demo@2026' }),
});
const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
log(`login ailing: ${login.status} ${cookie ? 'cookie-ok' : 'NO-COOKIE'}`);
const get = async (p) => {
  const r = await fetch(`${BASE}${p}`, { headers: { Cookie: cookie } });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const post = async (p, body) => {
  const r = await fetch(`${BASE}${p}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body ?? {}),
  });
  return { status: r.status, data: await r.json().catch(() => null) };
};

// 1) 有效询盘列表：审核方式 / 审核人 / 分派人 / 归属人
const list = await get('/triplegate/inquiries?limit=50');
const rows = Array.isArray(list.data) ? list.data : [];
log(`\n=== GET /triplegate/inquiries ${list.status} · ${rows.length} 行 ===`);
log(
  'id | review_mode | reviewer | assigner | owner_name | owner_source | is_adjudicated\n' +
    rows.map((r) => `${r.id} | ${r.review_mode} | ${r.reviewer} | ${r.assigner} | ${r.owner_name} | ${r.owner_source} | ${r.is_adjudicated}`).join('\n'),
);
log('AI/人工计数：' + JSON.stringify({
  ai: rows.filter((r) => r.review_mode === 'ai').length,
  manual: rows.filter((r) => r.review_mode === 'manual').length,
  assigner_ai: rows.filter((r) => r.assigner === 'AI').length,
  assigner_human: rows.filter((r) => r.assigner !== 'AI').length,
}));

// 2) 台账详情：owner_name / adjudication / adjudicated_by
const rawOne = await get('/ingest/raw/403');
const inq = rawOne.data?.inquiry ?? null;
log(`\n=== GET /ingest/raw/403 ${rawOne.status} ===`);
log('inquiry keys: ' + Object.keys(inq ?? {}).join(', '));
log('owner_name=' + inq?.owner_name + ' adjudication=' + JSON.stringify(inq?.adjudication) + ' adjudicated_by=' + JSON.stringify(inq?.adjudicated_by));

// 3) 真实改判写路径：取 DEMO-4012（status=review）对应原始件，改判放行
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const cand = await ownerPool.query(
  `SELECT i.id AS inquiry_id, i.raw_id, i.status, i.external_ref
     FROM inquiry i WHERE i.org_id=1 AND i.external_ref='DEMO-4012' AND i.deleted_at IS NULL`,
);
log('\n=== 改判候选 ===\n' + JSON.stringify(cand.rows));
const c = cand.rows[0];
if (c?.raw_id) {
  const adj = await post(`/triplegate/raw/${c.raw_id}/adjudicate`, {
    to: 'active',
    reason: '人工复核：埃及连锁买家有明确品类与目的港，①过滤因要素不全判低置信，予以放行入有效询盘',
  });
  log(`POST /triplegate/raw/${c.raw_id}/adjudicate → ${adj.status} ${JSON.stringify(adj.data)}`);
  const after = await get('/triplegate/inquiries?limit=50');
  const mine = (after.data ?? []).find((r) => r.id === String(c.inquiry_id) || r.id === c.inquiry_id);
  log('改判后该行：' + JSON.stringify(mine));
  const back = await get(`/ingest/raw/${c.raw_id}`);
  log('详情回读 adjudication=' + JSON.stringify(back.data?.inquiry?.adjudication) + ' by=' + JSON.stringify(back.data?.inquiry?.adjudicated_by));
}
await ownerPool.end();

writeFileSync('e:/0-Qoder/0-ICAP/.selftest/inquirycheck.out.txt', out.join('\n\n') + '\n', 'utf8');
console.log('written', out.length);

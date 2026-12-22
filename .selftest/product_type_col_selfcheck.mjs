// 只读冒烟：M2-01 / M3-01 列表（/triplegate/inquiries）新增「标品/非标」列所需字段
//  GET /triplegate/inquiries 行应带 quotation_product_type（standard / non_standard / null）。
import { readFileSync } from 'node:fs';
for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}
const BASE = 'http://localhost:3001/api';
let pass = 0;
let fail = 0;
const ok = (c, l, e = '') => {
  c ? (pass++, console.log(`  [OK] ${l}${e ? ' :: ' + e : ''}`)) : (fail++, console.log(`  [FAIL] ${l}${e ? ' :: ' + e : ''}`));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let cookie = '';
async function api(path) {
  for (let a = 0; a < 4; a += 1) {
    try {
      const res = await fetch(BASE + path, { headers: cookie ? { Cookie: cookie } : {} });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch { /* ignore */ }
      return { status: res.status, json };
    } catch (e) {
      if (a === 3) throw e;
      await sleep(2000);
    }
  }
  return { status: 0, json: null };
}
const login = async (u) => {
  const res = await fetch(BASE + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'Demo@2026' }) });
  if (!res.ok) throw new Error(`login ${u}: ${res.status}`);
  cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};

await login('demo');
// M2-01 口径（全量 + includeReview）
const m2 = await api('/triplegate/inquiries?limit=200&includeReview=1');
ok(m2.status === 200, 'GET /triplegate/inquiries → 200', `status=${m2.status}`);
const rows = Array.isArray(m2.json) ? m2.json : [];
ok(rows.length > 0, '示例库存在有效询盘', `rows=${rows.length}`);
ok(rows.every((r) => 'quotation_product_type' in r), '每行都带 quotation_product_type 键', `${rows.filter((r) => r.quotation_product_type != null).length}/${rows.length} 有值`);
ok(rows.every((r) => r.quotation_product_type == null || ['standard', 'non_standard'].includes(r.quotation_product_type)), '取值仅 standard / non_standard / null', [...new Set(rows.map((r) => r.quotation_product_type))].join(','));
// 与库内最新报价单 product_type 对账（取一条有报价单的）
const withQ = rows.find((r) => r.quotation_product_type != null);
if (withQ) {
  const { createRequire } = await import('node:module');
  const req = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
  const pg = req('pg');
  const cli = new pg.Client({ connectionString: `postgresql://postgres:${process.env.PGSQL_PASSWORD ?? '1234'}@127.0.0.1:5432/ICAP_pg` });
  await cli.connect();
  const { rows: chk } = await cli.query(
    `SELECT product_type FROM quotation WHERE org_id=1 AND inquiry_id=$1 AND deleted_at IS NULL ORDER BY version DESC, id DESC LIMIT 1`,
    [withQ.id],
  );
  ok(chk[0]?.product_type === withQ.quotation_product_type, `${withQ.external_ref} 列值=库内最新报价单 product_type`, `${withQ.quotation_product_type} vs ${chk[0]?.product_type}`);
  await cli.end();
} else {
  console.log('  [SKIP] 库内暂无带报价单的可见询盘，未做 DB 对账');
}
// M3-01 口径（scope=mine）
const m3 = await api('/triplegate/inquiries?scope=mine&limit=200');
const m3rows = Array.isArray(m3.json) ? m3.json : [];
ok(m3.status === 200 && m3rows.every((r) => 'quotation_product_type' in r), 'M3-01 scope=mine 行亦带 quotation_product_type', `rows=${m3rows.length}`);
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);

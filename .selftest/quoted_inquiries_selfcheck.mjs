// M3-05 已报价商机列表 + 报价深链 端到端冒烟（真实 API + 真实库）。
// 校验：GET /quotation/quoted-inquiries 返回行含 quotation_id / quotation_product_type / inquiry_id；
//       深链 create 端点（draft-preview）可用；只读报价单详情可用。运行后不写库。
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
const ok = (cond, label, extra = '') => {
  if (cond) { pass += 1; console.log(`  [OK] ${label}${extra ? ' :: ' + extra : ''}`); }
  else { fail += 1; console.log(`  [FAIL] ${label}${extra ? ' :: ' + extra : ''}`); }
};
let cookie = '';
async function api(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* text */ }
  return { status: res.status, json, text };
}
const login = async (username) => {
  const res = await fetch(BASE + '/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  if (!res.ok) throw new Error(`login ${username} failed: ${res.status}`);
  cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};

// 用有报价数据的账号尝试多个，取到第一个能列出已报价商机的
const candidates = ['zhangsan', 'wangwu', 'sales01', 'owner', 'gm', 'li四'];
let rows = [];
for (const u of ['zhangsan', 'wangwu', 'owner']) {
  try {
    await login(u);
  } catch (e) { console.log(`login ${u} skip: ${e.message}`); continue; }
  const r = await api('GET', '/quotation/quoted-inquiries');
  ok(r.status === 200, `GET /quotation/quoted-inquiries (${u}) → 200`, `status=${r.status}`);
  if (r.status === 200 && Array.isArray(r.json) && r.json.length > 0) { rows = r.json; break; }
}

if (rows.length > 0) {
  const first = rows[0];
  ok(first.inquiry_id != null, '行含 inquiry_id', `inquiry_id=${first.inquiry_id}`);
  ok(first.quotation_id != null, '行含 quotation_id', `quotation_id=${first.quotation_id}`);
  ok(first.quotation_product_type != null, '行含 quotation_product_type（标品/非标）', `product_type=${first.quotation_product_type}`);
  // 深链只读入口：draft-preview 应返回字符串 elements（供 json textarea 预填）
  const dp = await api('GET', `/quotation/draft-preview?inquiryId=${first.inquiry_id}`);
  ok(dp.status === 200, '深链 draft-preview → 200', `status=${dp.status}`);
  ok(typeof dp.json?.elements === 'string', 'draft-preview.elements 为字符串（json textarea 兼容）');
  // 报价单只读详情
  const qd = await api('GET', `/quotation/${first.quotation_id}`);
  ok(qd.status === 200, '报价单只读详情 → 200', `status=${qd.status}`);
  ok(qd.json?.product_type != null, '报价单详情含 product_type');
  console.log(`\n样例首行：inquiry=${first.inquiry_id} quot=${first.quotation_id} type=${first.quotation_product_type} status=${first.quotation_status} v=${first.quotation_version}`);
} else {
  ok(false, '至少一条已报价商机', '未取到 rows（可能账号无可见已出单询盘）');
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
// 不用 process.exit（undici keep-alive 句柄被强制销毁会在 Windows 触发 0xC0000409），改用 exitCode 自行收尾。
process.exitCode = fail === 0 ? 0 : 1;

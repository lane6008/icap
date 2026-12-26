// M3-05「待报价询盘」行内 修改/取消 只读冒烟（真实 API + 真实库；不写库）。
// 覆盖：pending 行带 quotation_id/quotation_status；GET /quotation/:id/edit-preview 形状（elements 为 JSON 文本 + 表单同名字段）；
//       POST /quotation/:id/modify、/cancel 路由已挂到处理器（用不存在的单号触发 404「报价单…不存在」而非「Cannot POST」）。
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
  if (cond) {
    pass += 1;
    console.log(`  [OK] ${label}${extra ? ' :: ' + extra : ''}`);
  } else {
    fail += 1;
    console.log(`  [FAIL] ${label}${extra ? ' :: ' + extra : ''}`);
  }
};

let cookie = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, path, body) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(BASE + path, {
        method,
        headers: { 'Content-Type': 'application/json', connection: 'close', ...(cookie ? { Cookie: cookie } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* 保留 text */
      }
      return { status: res.status, json, text };
    } catch (e) {
      if (attempt === 3) throw e;
      await sleep(2000);
    }
  }
  return { status: 0, json: null, text: '' };
}
const login = async (username) => {
  const res = await fetch(BASE + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  if (!res.ok) throw new Error(`login ${username} failed: ${res.status}`);
  const setCookie = res.headers.getSetCookie?.() ?? [];
  cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  if (!cookie) throw new Error(`login ${username}: 未拿到会话 Cookie`);
};

console.log('\n[1] 登录 + 待报价询盘列表带报价单标识');
await login('demo');
const listRes = await api('GET', '/quotation/pending-inquiries');
ok(listRes.status === 200, 'GET /quotation/pending-inquiries → 200', `status=${listRes.status}`);
const rows = Array.isArray(listRes.json) ? listRes.json : [];
const withQuot = rows.filter((r) => r.quotation_id != null);
ok(rows.length > 0, '示例库存在报价环节待办', `rows=${rows.length}`);
ok(
  rows.every((r) => 'quotation_id' in r && 'quotation_status' in r),
  '每行都带 quotation_id / quotation_status 键（行操作可据此显隐）',
);
console.log('  已出单行：' + withQuot.map((r) => `q#${r.quotation_id}=${r.quotation_status}`).join(' | '));

console.log('\n[2] GET /quotation/:id/edit-preview 形状（真实已出单，只读）');
if (withQuot.length > 0) {
  const qid = Number(withQuot[0].quotation_id);
  const ep = await api('GET', `/quotation/${qid}/edit-preview`);
  ok(ep.status === 200, `edit-preview q#${qid} → 200`, `status=${ep.status}`);
  const d = ep.json ?? {};
  ok(typeof d.elements === 'string', 'elements 为 JSON 文本（进 json 框）', `typeof=${typeof d.elements}`);
  let parsed = null;
  try {
    parsed = JSON.parse(d.elements);
  } catch {
    /* ignore */
  }
  ok(parsed && typeof parsed === 'object', 'elements 可被 JSON.parse 回对象');
  ok('amountUsd' in d && 'discountRate' in d && 'productType' in d && 'currency' in d, '含表单同名字段 amountUsd/discountRate/productType/currency');
  ok(d.quotation_id === qid && d.inquiry_id != null, '回带 quotation_id / inquiry_id');
} else {
  console.log('  （示例库当前无已出单待办行，跳过 edit-preview 实例校验）');
}

console.log('\n[3] 新端点路由已挂到处理器（不存在单号 → 404「报价单…不存在」，非「Cannot POST」）');
// modify/cancel 需 quotation:submit / quotation:create（只授予销售三角色 + system_admin），
// gm 会被 PermissionGuard 先拦成 403，看不到处理器的 404，故切销售主管账号探测。
await login('liushi');
const NOID = 999999999;
const mod = await api('POST', `/quotation/${NOID}/modify`, { elements: {} });
const modMsg = String(mod.json?.message ?? mod.text ?? '');
ok(mod.status === 404 && /报价单|不存在/.test(modMsg), 'POST /quotation/:id/modify 命中处理器', `status=${mod.status} msg=${modMsg}`);
const can = await api('POST', `/quotation/${NOID}/cancel`, { reason: '冒烟：路由探测' });
const canMsg = String(can.json?.message ?? can.text ?? '');
ok(can.status === 404 && /报价单|不存在/.test(canMsg), 'POST /quotation/:id/cancel 命中处理器', `status=${can.status} msg=${canMsg}`);
const ep404 = await api('GET', `/quotation/${NOID}/edit-preview`);
const ep404Msg = String(ep404.json?.message ?? ep404.text ?? '');
ok(ep404.status === 404 && /报价单|不存在/.test(ep404Msg), 'GET /quotation/:id/edit-preview 命中处理器', `status=${ep404.status} msg=${ep404Msg}`);

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
// 不用 process.exit：undici 的 keep-alive 句柄被强制销毁会在 Windows 上报
//   Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)（退出码 0xC0000409），改用 exitCode 让事件循环自行收尾。
process.exitCode = fail === 0 ? 0 : 1;

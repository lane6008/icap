// 「发送自动回执」发件账号端到端自测（真实 API + 真实库）。
// 覆盖：候选接口只回非敏感标识 / 未选按清单首个落库 / 指定账号按所选落库 / 脏账号 400 / 无账号概念通道留空 / 测试行清理。
// 口径：与草稿主流程同源（@icap/domain collection/accounts.ts + inquiry_draft.sender_account，迁移 0054）。
import { readFileSync } from 'node:fs';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}
const BASE = 'http://localhost:3001/api';
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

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
  // 本地 api 跑在 watch 模式下（改代码即重启）：连不上时短暂退避重试，避免把重启窗口误判成失败
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(BASE + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* 非 JSON 响应保留 text */
      }
      return { status: res.status, json, text };
    } catch (e) {
      if (attempt === 3) throw e;
      await sleep(2000);
    }
  }
  return { status: 0, json: null, text: '' };
}

const created = [];
async function finish() {
  if (created.length > 0) {
    await ownerPool.query(`DELETE FROM inquiry_draft WHERE id = ANY($1::int[])`, [created]);
    console.log(`\n清理回执测试草稿 ${created.length} 行：${created.join(',')}`);
  }
  await ownerPool.end();
  console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  process.exit(fail === 0 ? 0 : 1);
}

// ── 0. 登录 ──
// 幂等准备：先清掉历史遗留的自测回执行（上一次跑断在服务重启窗口可能没走到清理）
const stale = await ownerPool.query(`DELETE FROM inquiry_draft WHERE body LIKE 'selftest receipt%' RETURNING id`);
if (stale.rows.length > 0) console.log(`预备清理遗留自测行 ${stale.rows.length}：${stale.rows.map((r) => r.id).join(',')}`);

const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
console.log('0) 登录 admin:', login.status, cookie ? 'cookie-ok' : 'NO-COOKIE');
if (login.status >= 400) {
  console.log('登录失败，终止');
  process.exit(1);
}

// ── 1. 候选接口 ──
console.log('\n1) GET /followup/channel-accounts');
const accts = await api('GET', '/followup/channel-accounts');
ok(accts.status === 200, '接口 200（挂 draft:view）', `status=${accts.status}`);
const list = Array.isArray(accts.json) ? accts.json : [];
ok(list.length > 0, '返回一行一账号的扁平列表', `rows=${list.length}`);
const email = list.filter((r) => r.channel === 'email');
ok(email.length === 3, 'email 通道 3 个已启用邮箱', email.map((r) => r.account).join(' / '));
const wa = list.filter((r) => r.channel === 'whatsapp');
ok(wa.length === 2, 'whatsapp 通道 2 个号码', wa.map((r) => r.account).join(' / '));
const shape = list.every((r) => typeof r.channel === 'string' && typeof r.account === 'string' && 'label' in r && 'detail' in r);
ok(shape, '每行含 channel/account/label/detail 四键');
const leaked = JSON.stringify(list).match(/password|accessToken|appSecret|verifyToken|pageAccessToken/i);
ok(!leaked, '不含任何凭据字段（敏感项不外泄）', leaked ? leaked[0] : '');

// ── 2. 备料：取一个 email 渠道询盘 ──
const inq = await ownerPool.query(
  `SELECT id, channel FROM inquiry WHERE org_id=1 AND channel='email' AND deleted_at IS NULL ORDER BY id LIMIT 1`,
);
const inquiryId = Number(inq.rows[0]?.id ?? 0);
ok(inquiryId > 0, '取到 email 渠道测试询盘', `inquiry=${inquiryId}`);
if (!inquiryId) await finish();

const firstEmail = email[0]?.account;
const lastEmail = email[email.length - 1]?.account;

// ── 3. 未选账号 → 按清单首个落库 ──
console.log('\n3) POST /followup/receipts（不传 senderAccount）');
const r1 = await api('POST', '/followup/receipts', { inquiryId, channel: 'email', body: 'selftest receipt (default sender)' });
ok(r1.status === 201 || r1.status === 200, '回执发送成功', `status=${r1.status}`);
ok(r1.json?.counted === false, '回执不计首响（counted=false）');
ok(r1.json?.senderAccount === firstEmail, '未选时按清单首个账号发出', String(r1.json?.senderAccount));
if (r1.json?.id) created.push(Number(r1.json.id));
const d1 = await ownerPool.query(`SELECT kind, status, sender_account FROM inquiry_draft WHERE id=$1`, [r1.json?.id ?? -1]);
ok(d1.rows[0]?.kind === 'receipt' && d1.rows[0]?.status === 'approved', '落库为已审定的回执行');
ok(d1.rows[0]?.sender_account === firstEmail, 'sender_account 已留痕', String(d1.rows[0]?.sender_account));

// ── 4. 指定账号 → 按所选落库 ──
console.log('\n4) POST /followup/receipts（指定清单内账号）');
const r2 = await api('POST', '/followup/receipts', {
  inquiryId,
  channel: 'email',
  senderAccount: lastEmail,
  body: 'selftest receipt (chosen sender)',
});
ok(r2.json?.senderAccount === lastEmail, '按所选账号发出（不是永远取首个）', String(r2.json?.senderAccount));
if (r2.json?.id) created.push(Number(r2.json.id));
const d2 = await ownerPool.query(`SELECT sender_account FROM inquiry_draft WHERE id=$1`, [r2.json?.id ?? -1]);
ok(d2.rows[0]?.sender_account === lastEmail, '落库值与所选一致', String(d2.rows[0]?.sender_account));

// ── 5. 脏账号 → 400 中文原因 ──
console.log('\n5) POST /followup/receipts（账号不在该通道清单）');
const r3 = await api('POST', '/followup/receipts', { inquiryId, channel: 'email', senderAccount: 'ghost@no-such-account.test' });
ok(r3.status === 400, '脏账号被拒（400）', `status=${r3.status}`);
ok(/发件账号|不在|未配置/.test(String(r3.json?.message ?? '')), '拒绝原因为中文口径', JSON.stringify(r3.json?.message));
const orphan = await ownerPool.query(
  `SELECT COUNT(*)::int AS n FROM inquiry_draft WHERE body LIKE 'selftest%' AND sender_account='ghost@no-such-account.test'`,
);
ok(orphan.rows[0].n === 0, '被拒不产生留痕行（无脏数据）');

// ── 6. 无账号概念的通道 → 身份留空 ──
console.log('\n6) POST /followup/receipts（website 通道：无发件账号概念）');
const r4 = await api('POST', '/followup/receipts', { inquiryId, channel: 'website', body: 'selftest receipt (no account channel)' });
ok(r4.status === 201 || r4.status === 200, '无账号概念的通道仍可回执', `status=${r4.status}`);
ok(r4.json?.senderAccount === null, 'senderAccount 返回 null', String(r4.json?.senderAccount));
if (r4.json?.id) created.push(Number(r4.json.id));
const d4 = await ownerPool.query(`SELECT sender_account FROM inquiry_draft WHERE id=$1`, [r4.json?.id ?? -1]);
ok(d4.rows[0]?.sender_account === null, '该列留空（不写伪身份）');

await finish();

// 跟单「通道 + 发件账号」自测（API 层）：
//   ① 草稿预览回全各渠道可选发件账号（多企业邮箱 / 多 WhatsApp 号 / 多主页 / 阿里单账号）
//   ② 敏感凭据不外泄（响应体不含任何 password / token 字串）
//   ③ 销售侧账号可取到清单（不依赖运维口的数据源查看权限）
//   ④ 选中账号落库 inquiry_draft.sender_account；未选按清单首个兜底；清单外账号拒绝落库（中文原因）
//   ⑤ 无账号概念的通道不落账号；待审定草稿列表带出「发件账号」
// 输出请落盘：node followup_sender_account_selfcheck.mjs > followup_sender_account_selfcheck.out.txt 2>&1
// 本脚本只新增 inquiry_draft 行并在结尾自行删除，不动演示基线其他数据（跑完仍建议重跑 demo_seed 复核）。
import { readFileSync, writeFileSync } from 'node:fs';

const OUT = 'e:/0-Qoder/0-ICAP/.selftest/followup_sender_account_selfcheck.out.txt';
const lines = [];
const log = (...a) => {
  const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
  lines.push(s);
  console.log(s);
};

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}

const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const client = ownerPool;

const BASE = 'http://127.0.0.1:3001/api';
const fail = [];
const check = (name, ok, extra) => {
  log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ` :: ${typeof extra === 'string' ? extra : JSON.stringify(extra)}` : ''}`);
  if (!ok) fail.push(name);
};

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
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* 非 JSON 原样保留 */
  }
  return { status: r.status, json, text };
}

// ── 1. 基线：数据源侧的账号配置长什么样（库内原值含敏感项，接口侧必须剥掉）────────
log('=== 1. 基线（collection_source 账号配置）===');
const srcQ = await client.query(
  `SELECT channel_type, label, config FROM collection_source
    WHERE org_id=1 AND deleted_at IS NULL AND enabled = true ORDER BY channel_type, label`,
);
const byChannel = {};
for (const r of srcQ.rows) byChannel[String(r.channel_type)] = r.config;
const emailBoxes = Array.isArray(byChannel.email?.mailboxes) ? byChannel.email.mailboxes : [];
log(`启用数据源 ${srcQ.rows.length} 行；企业邮箱 mailboxes=${emailBoxes.map((m) => `${m.label ?? ''}<${m.account}>`).join(' / ')}`);
check('企业邮箱配了多个邮箱（≥2，才需要选）', emailBoxes.length >= 2, emailBoxes.length);
const waNumbers = Array.isArray(byChannel.whatsapp?.numbers) ? byChannel.whatsapp.numbers : [];
const fbPages = Array.isArray(byChannel.facebook?.pages) ? byChannel.facebook.pages : [];
const igAccounts = Array.isArray(byChannel.instagram?.accounts) ? byChannel.instagram.accounts : [];
log(`WhatsApp numbers=${waNumbers.length}、Facebook pages=${fbPages.length}、Instagram accounts=${igAccounts.length}、阿里 sellerAccount=${byChannel.alibaba?.sellerAccount ?? '—'}`);

// ── 2. 登录一个销售侧账号（验证不需要运维口 source:health 权限）─────────────────
log('\n=== 2. 销售侧取草稿预览 ===');
const salesQ = await client.query(
  `SELECT u.username FROM icap_user u
     JOIN icap_user_role ur ON ur.user_id = u.id
    WHERE u.deleted_at IS NULL AND ur.role_code IN ('sales_rep','sales_supervisor')
    ORDER BY ur.role_code, u.id LIMIT 1`,
);
const salesName = String(salesQ.rows[0]?.username ?? 'admin');
const sess = await signIn(salesName);
log(`使用账号 ${salesName}（角色见 icap_user_role）；该账号无 source:health 权限也能拿到账号清单`);
const permQ = await client.query(
  `SELECT COUNT(*)::int AS n FROM icap_role_permission rp
     JOIN icap_user_role ur ON ur.role_code = rp.role_code
    WHERE ur.user_id = (SELECT id FROM icap_user WHERE username=$1)
      AND rp.capability = 'source:health' AND rp.effect = 'allow'`,
  [salesName],
);
log(`该账号是否持有 source:health（运维口数据源查看）= ${permQ.rows[0].n > 0 ? '是' : '否'}`);

// 找一个确实处于待跟进环节的询盘（逐个试，取首个 200）
const candQ = await client.query(
  `SELECT i.id, i.external_ref, i.channel, i.funnel_stage, i.funnel_sub_stage
     FROM inquiry i
    WHERE i.deleted_at IS NULL AND i.owner_person_id IS NOT NULL AND i.funnel_stage IN ('S4','S5')
    ORDER BY i.id`,
);
let preview = null;
let previewText = '';
let previewInquiry = null;
for (const c of candQ.rows.slice(0, 40)) {
  const r = await api(sess.cookie, 'GET', `/followup/draft-preview?inquiryId=${String(c.id)}`);
  if (r.status === 200 && r.json) {
    preview = r.json;
    previewText = r.text;
    previewInquiry = c;
    break;
  }
}
check('草稿预览可取到（存在处于待跟进环节的询盘）', preview != null, previewInquiry?.external_ref ?? 'none');
if (preview == null) {
  await finish();
}

// ── 3. 账号清单：全渠道、fail-closed、无敏感外泄 ────────────────────────────────
log('\n=== 3. 草稿预览回传的 channel_accounts ===');
const acc = preview.channel_accounts ?? {};
log(`渠道键：${Object.keys(acc).sort().join(', ')}`);
for (const k of Object.keys(acc).sort()) log(`  ${k}: ${JSON.stringify(acc[k])}`);
const emailAcc = acc.email ?? [];
check('email 清单数量 = 已启用邮箱数', emailAcc.length === emailBoxes.filter((m) => m.enabled !== false).length, { api: emailAcc.length, db: emailBoxes.length });
check('email 清单带出中文备注名（销售/售后/OEM）', emailAcc.map((a) => a.label).includes('销售'), emailAcc.map((a) => a.label));
check('email 清单顺序即下拉顺序（首个=销售邮箱）', emailAcc[0]?.value === emailBoxes[0]?.account, `${emailAcc[0]?.value} vs ${emailBoxes[0]?.account}`);
check('email 清单带中文前缀的发件服务器说明', (emailAcc[0]?.detail ?? '').startsWith('发件服务器 '), emailAcc[0]?.detail);
check('whatsapp 清单取号码池（展示名用名称、补充用手机号）', (acc.whatsapp ?? []).length === waNumbers.length && (acc.whatsapp ?? [])[0]?.detail.startsWith('号码 '), acc.whatsapp);
check('facebook 清单取主页、instagram 取账号', (acc.facebook ?? []).length === fbPages.length && (acc.instagram ?? []).length === igAccounts.length, { fb: (acc.facebook ?? []).length, ig: (acc.instagram ?? []).length });
check('alibaba 取顶层单账号（站点作补充）', (acc.alibaba ?? []).length === 1 && (acc.alibaba ?? [])[0]?.detail.startsWith('站点 '), acc.alibaba);
check('无账号概念的渠道不进清单（website/card/manual）', !('website' in acc) && !('card' in acc) && !('manual' in acc), Object.keys(acc));
check('默认发件账号 = 该询盘渠道清单首个', preview.sender_account === (acc[String(previewInquiry.channel)] ?? [])[0]?.value || (acc[String(previewInquiry.channel)] ?? []).length === 0, `${previewInquiry.channel} -> ${preview.sender_account}`);
const leaked = ['password', 'authcode', 'accessToken', 'appSecret', 'pageAccessToken', 'verifyToken', 'demo-imap', 'demo-m365', 'demo-ali', 'demo-wa-number', 'demo-page-token', 'demo-ig-token', 'demo-system-user'];
const hits = leaked.filter((w) => previewText.includes(w));
check('草稿预览响应不含任何敏感凭据字串', hits.length === 0, hits);

// ── 4. 选号落库：指定 / 未选 / 清单外 / 无账号概念通道 ────────────────────────────
log('\n=== 4. 发件账号落库留痕 ===');
const inqId = Number(preview.inquiry_id);
const body = preview.draft_body;
const subject = preview.draft_subject;
const created = [];

const pickSecond = emailAcc[1]?.value ?? emailAcc[0]?.value;
const r1 = await api(sess.cookie, 'POST', '/followup/drafts', { inquiryId: inqId, kind: preview.kind, channel: 'email', senderAccount: pickSecond, subject, body });
log(`POST 指定第 2 个邮箱(${pickSecond}) -> ${r1.status} ${JSON.stringify(r1.json)}`);
if (r1.json?.id) created.push(r1.json.id);
const row1 = r1.json?.id ? (await client.query('SELECT sender_account, channel FROM inquiry_draft WHERE id=$1', [r1.json.id])).rows[0] : null;
check('指定账号原样落库', row1?.sender_account === pickSecond, row1);

const r2 = await api(sess.cookie, 'POST', '/followup/drafts', { inquiryId: inqId, kind: preview.kind, channel: 'email', subject, body });
log(`POST 不带 senderAccount -> ${r2.status} ${JSON.stringify(r2.json)}`);
if (r2.json?.id) created.push(r2.json.id);
const row2 = r2.json?.id ? (await client.query('SELECT sender_account FROM inquiry_draft WHERE id=$1', [r2.json.id])).rows[0] : null;
check('未选账号按清单首个兜底落库', row2?.sender_account === emailAcc[0]?.value, row2);

const r3 = await api(sess.cookie, 'POST', '/followup/drafts', { inquiryId: inqId, kind: preview.kind, channel: 'email', senderAccount: 'ghost@nowhere.demo', subject, body });
log(`POST 清单外账号 -> ${r3.status} ${r3.text.slice(0, 160)}`);
if (r3.json?.id) created.push(r3.json.id);
check('清单外账号被拒绝（400）', r3.status === 400, r3.status);
check('拒绝理由是中文且说清怎么办', /不在该渠道已启用的账号清单中/.test(r3.text), r3.text.slice(0, 120));

const r4 = await api(sess.cookie, 'POST', '/followup/drafts', { inquiryId: inqId, kind: preview.kind, channel: 'manual', senderAccount: pickSecond, subject, body });
log(`POST 通道=人工录入（无账号概念）却传了账号 -> ${r4.status} ${JSON.stringify(r4.json)}`);
if (r4.json?.id) created.push(r4.json.id);
const row4 = r4.json?.id ? (await client.query('SELECT sender_account FROM inquiry_draft WHERE id=$1', [r4.json.id])).rows[0] : null;
check('无账号概念的通道不落账号（忽略传入值）', row4 && row4.sender_account == null, row4);

const r5 = await api(sess.cookie, 'POST', '/followup/drafts', { inquiryId: inqId, kind: preview.kind, channel: 'whatsapp', senderAccount: (acc.whatsapp ?? [])[1]?.value, subject, body });
log(`POST 通道=WhatsApp 选第 2 个号 -> ${r5.status} ${JSON.stringify(r5.json)}`);
if (r5.json?.id) created.push(r5.json.id);
const row5 = r5.json?.id ? (await client.query('SELECT sender_account FROM inquiry_draft WHERE id=$1', [r5.json.id])).rows[0] : null;
check('WhatsApp 也能落所选号码账号', row5?.sender_account === (acc.whatsapp ?? [])[1]?.value, row5);

// ── 5. 待审定草稿列表带出发件账号列 ─────────────────────────────────────────────
log('\n=== 5. 待审定草稿列表 ===');
const pend = await api(sess.cookie, 'GET', '/followup/drafts/pending');
const rowsP = Array.isArray(pend.json) ? pend.json : [];
log(`待审草稿 ${rowsP.length} 行；样例 ${JSON.stringify(rowsP.slice(0, 2))}`);
const mine = rowsP.filter((r) => created.includes(Number(r.id)));
check('列表行含 sender_account 字段', rowsP.length === 0 || rowsP.every((r) => 'sender_account' in r), rowsP[0] && Object.keys(rowsP[0]));
check('本次造的草稿均在待审列表，且账号按预期可见（人工录入通道应为空）', mine.length === created.length && mine.every((r) => (r.channel === 'manual' ? r.sender_account == null : r.sender_account != null)), mine.map((r) => `${r.id}:${r.channel}:${r.sender_account}`));

// ── 6. 清理（只删本脚本新增的草稿行）──────────────────────────────────────────
log('\n=== 6. 清理 ===');
if (created.length > 0) {
  const del = await client.query('DELETE FROM inquiry_draft WHERE id = ANY($1::bigint[])', [created]);
  log(`删除本脚本新增草稿 ${del.rowCount ?? created.length} 行：${created.join(',')}`);
}
const left = await client.query("SELECT COUNT(*)::int AS n FROM inquiry_draft WHERE sender_account IS NOT NULL AND created_at > now() - interval '10 minutes'");
log(`近 10 分钟内带发件账号的残留草稿行 = ${left.rows[0].n}`);

await finish();

async function finish() {
  log('\n=== 结果 ===');
  log(`失败项 ${fail.length} 个${fail.length ? '：' + fail.join(' | ') : ''}`);
  writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');
  await client.end().catch(() => undefined);
  process.exit(fail.length > 0 ? 1 : 0);
}

// 企业邮箱源「渠道识别规则 / 其他数据源通知邮箱汇总」自测（方案 B：LinkedIn 不单设数据源）。
// 只验配置读写与纯函数命中，不做真实入库（inquiry_raw 为仅追加表，避免污染台账）。
import { readFileSync } from 'node:fs';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}

const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const { applyChannelRules } = await import('file:///e:/0-Qoder/0-ICAP/packages/domain/dist/index.js');

const BASE = 'http://127.0.0.1:3001/api';
const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
if (!login.ok) throw new Error(`login failed: ${login.status}`);
const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const H = { 'content-type': 'application/json', cookie };

const dbRow = async () =>
  (await ownerPool.query(`SELECT id, config FROM collection_source WHERE channel_type='email' AND deleted_at IS NULL`)).rows[0];
const listRows = async () => (await (await fetch(`${BASE}/ingest/sources`, { headers: H })).json());
const listRow = async () => (await listRows()).find((r) => r.channel_type === 'email');

const patch = async (id, body) => {
  let lastErr;
  for (let i = 0; i < 3; i += 1) {
    try {
      const r = await fetch(`${BASE}/ingest/sources/${id}`, { method: 'PATCH', headers: H, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(`patch failed: ${r.status} ${await r.text()}`);
      return;
    } catch (e) {
      lastErr = e;
      await new Promise((res) => setTimeout(res, 400));
    }
  }
  throw lastErr;
};

const before = await dbRow();
const id = Number(before.id);
let fail = 0;
const check = (name, ok, extra = '') => {
  if (!ok) fail += 1;
  console.log(`   ${ok ? 'OK ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
};

// 1) 列表口径：LinkedIn 不再是数据源；邮箱源带规则与汇总；敏感项不泄漏
console.log('1) 列表与掩码');
const all = await listRows();
check('linkedin 源已不在列表（软删）', !all.some((r) => r.channel_type === 'linkedin'));
const em = await listRow();
const rules = em.config.channelRules ?? [];
const summary = em.config.channelMailboxes ?? [];
check('channelRules 回显', rules.length === 1 && rules[0].channel === 'linkedin', JSON.stringify(rules));
check('channelMailboxes 回显 9 行且含官网', summary.length === 9 && summary.some((s) => s.channel === 'website'));
check('汇总逐条带通知邮箱', summary.every((s) => typeof s.mailbox === 'string' && s.mailbox.includes('@')));
check('仅 linkedin 标记为本源采集', summary.filter((s) => s.collected).map((s) => s.channel).join(',') === 'linkedin');
check('邮箱密码未泄漏', !JSON.stringify(em.config).match(/demo-(imap|ali-imap|m365-imap)-authcode/g));
check('secretFlags.mailboxes 全为已配置', JSON.stringify(em.secretFlags?.mailboxes) === '[true,true,true]');

// 2) 用库里真实规则跑纯函数（与 ingest.service 同一入口）
console.log('2) 规则命中（domain 纯函数 + 库中真实规则）');
const mail = (over) => ({ channel: 'email', rawSubject: 'John sent you a message', rawBody: 'hi', from: 'notifications@linkedin.com', account: 'sales@icap.demo', ...over });
const hit = applyChannelRules(before.config.channelRules, mail());
check('LinkedIn 通知邮件 → linkedin', hit.msg.channel === 'linkedin', `rule=${hit.rule?.name}`);
check('命中留痕写附件', Array.isArray(hit.msg.attachments) && hit.msg.attachments.some((a) => a.kind === 'channel_rule'));
const miss1 = applyChannelRules(before.config.channelRules, mail({ from: 'buyer@gmail.com' }));
check('普通客户邮件 → 保持 email', miss1.msg.channel === 'email' && miss1.rule === null);
const miss2 = applyChannelRules(before.config.channelRules, mail({ account: 'support@icap.demo' }));
check('非 sales 邮箱收到的 LinkedIn 邮件 → 保持 email', miss2.msg.channel === 'email');
const noCond = applyChannelRules([{ channel: 'linkedin' }], mail());
check('无条件规则不命中（防全量误判）', noCond.msg.channel === 'email');

// 3) PATCH：加一条停用规则 + 改汇总备注；邮箱密码留空应保持原值
console.log('3) PATCH 写入与敏感项留空');
const nextRules = [...rules, { name: '官网表单通知', fromContains: 'form@icap-demo.com', channel: 'website', enabled: false }];
const nextSummary = summary.map((s) => (s.channel === 'website' ? { ...s, note: '临时改备注' } : s));
await patch(id, {
  config: {
    mailboxes: em.config.mailboxes.map((m) => ({ ...m, password: '' })),
    channelRules: nextRules,
    channelMailboxes: nextSummary,
  },
});
const after = await dbRow();
check('规则整体替换为 2 条', (after.config.channelRules ?? []).length === 2);
check('新增规则已落库', after.config.channelRules[1]?.channel === 'website' && after.config.channelRules[1]?.enabled === false);
check('汇总备注已更新', after.config.channelMailboxes.find((s) => s.channel === 'website')?.note === '临时改备注');
check('邮箱密码保持原值', JSON.stringify(after.config.mailboxes.map((m) => m.password)) === JSON.stringify(before.config.mailboxes.map((m) => m.password)));
const em2 = await listRow();
check('列表仍不泄漏密码', !JSON.stringify(em2.config).match(/authcode/g));

// 4) 直接按 demo 基线重置（清掉临时规则与备注），再校验
console.log('4) 回到 demo 基线');
await ownerPool.query(`UPDATE collection_source SET config=$1::jsonb WHERE channel_type='email' AND deleted_at IS NULL`, [JSON.stringify(before.config)]);
const final = await dbRow();
const emFinal = await listRow();
check('规则数回到 1', (final.config.channelRules ?? []).length === 1);
check('汇总备注已还原', final.config.channelMailboxes.find((s) => s.channel === 'website')?.note !== '临时改备注');
check('邮箱密码未变', JSON.stringify(final.config.mailboxes) === JSON.stringify(before.config.mailboxes));
check('linkedin 仍不在列表', !(await listRows()).some((r) => r.channel_type === 'linkedin'));
check('列表 rules/summary 与库一致', (emFinal.config.channelRules ?? []).length === 1 && (emFinal.config.channelMailboxes ?? []).length === 9);

// 5) 构建产物已带规则接线（ingest.service 命中日志）
console.log('5) 构建产物接线');
const dist = readFileSync('e:/0-Qoder/0-ICAP/apps/icap-api/dist/ingest/ingest.service.js', 'utf8');
check('dist 含 channelRules 读取与命中留痕', dist.includes('channelRules') && dist.includes('ingest_channel_rule'));

console.log(fail === 0 ? '\n全部通过' : `\n有 ${fail} 项失败`);
await ownerPool.end();
process.exitCode = fail === 0 ? 0 : 1;

// 「LinkedIn 单列数据源 + 企业邮箱统一只读列表」端到端自测。
// 只验配置读取、规则派生与入库前渠道改写，不做真实 inquiry_raw 写入（仅追加表，避免污染台账）。
import { readFileSync } from 'node:fs';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}

const { appPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const { applyChannelRules, buildSourceChannelRules, channelSortRank, isMailboxForwardSource, isPullDue, SOURCE_CHANNEL_ORDER } = await import(
  'file:///e:/0-Qoder/0-ICAP/packages/domain/dist/index.js'
);
const { IngestService } = await import('file:///e:/0-Qoder/0-ICAP/apps/icap-api/dist/ingest/ingest.service.js');

const BASE = 'http://127.0.0.1:3001/api';
const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'Demo@2026' }),
});
if (!login.ok) throw new Error(`login failed: ${login.status}`);
const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const H = { 'content-type': 'application/json', cookie };

let fail = 0;
const check = (name, ok, extra = '') => {
  if (!ok) fail += 1;
  console.log(`   ${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
};
const mail = (over = {}) => ({
  channel: 'email',
  rawSubject: 'John sent you a message',
  rawBody: 'Hi, please send me your bottle price list',
  from: 'notifications@linkedin.com',
  account: 'sales@icap.demo',
  attachments: [],
  ...over,
});

// —— A) 列表口径：LinkedIn 与其他渠道一样单列可见
console.log('A) 数据源列表口径');
const list = await (await fetch(`${BASE}/ingest/sources`, { headers: H })).json();
const li = list.find((r) => r.channel_type === 'linkedin');
const em = list.find((r) => r.channel_type === 'email');
check('linkedin 出现在列表（共 ' + list.length + ' 行）', !!li);
check('linkedin 启用且 access_mode=imap', li?.enabled === true && li?.access_mode === 'imap');
check('linkedin config.mode=email_forward', li?.config?.mode === 'email_forward', JSON.stringify(li?.config?.mode));
check('linkedin 登记了通知邮箱', (li?.config?.mailboxes ?? []).some((m) => m.account === 'sales@icap.demo'));
check('linkedin 未配 pullIntervalMin（不被定时调度）', li?.config?.pullIntervalMin == null);
check('email 源已无 channelRules 键', em?.config?.channelRules === undefined, JSON.stringify(Object.keys(em?.config ?? {})));
check('email 源已无 channelMailboxes 键', em?.config?.channelMailboxes === undefined);
check('email 源邮箱与密码掩码仍在', (em?.config?.mailboxes ?? []).length === 3 && JSON.stringify(em?.secretFlags?.mailboxes) === '[true,true,true]');
const order = list.map((r) => r.channel_type);
const expectOrder = SOURCE_CHANNEL_ORDER.filter((c) => order.includes(c));
check('列表按业务主线返回', JSON.stringify(order) === JSON.stringify(expectOrder), JSON.stringify(order));
check('排序权重单调不降', order.every((c, i) => i === 0 || channelSortRank(c) >= channelSortRank(order[i - 1])));

// —— B) 规则派生（domain 纯函数吃真实库行）
console.log('B) 从各渠道数据源派生识别规则');
const rules = buildSourceChannelRules(list.map((r) => ({ channel: r.channel_type, enabled: r.enabled, config: r.config })));
check('派生出 1 条 linkedin 规则', rules.length === 1 && rules[0].channel === 'linkedin', JSON.stringify(rules));
check('规则限定收件邮箱 sales@icap.demo', rules[0]?.account === 'sales@icap.demo');
check('规则带发件人与主题条件', rules[0]?.fromContains === 'linkedin.com' && (rules[0]?.subjectKeywords ?? []).length === 2);
check('isMailboxForwardSource 判定登记型源', isMailboxForwardSource(li?.config) === true && isMailboxForwardSource(em?.config) === false);
check('linkedin 源到期判定为 false（不参与定时拉取）', isPullDue({ intervalMin: li?.config?.pullIntervalMin ?? null, lastPullAt: li?.last_pull_at }) === false);
check('LinkedIn 通知邮件命中 → linkedin 且留痕', applyChannelRules(rules, mail()).msg.channel === 'linkedin');
check('命中留痕写入 attachments', JSON.stringify(applyChannelRules(rules, mail()).msg.attachments).includes('channel_rule'));
check('普通客户邮件保持 email', applyChannelRules(rules, mail({ from: 'buyer@abc.com', rawSubject: 'price list' })).msg.channel === 'email');
check('非登记邮箱收到的 LinkedIn 邮件保持 email', applyChannelRules(rules, mail({ account: 'support@icap.demo' })).msg.channel === 'email');

// —— C) 后端真实入库前改写（走 IngestService 的规则装载 + 缓存路径，不写库）
console.log('C) 后端 resolveChannelByRules（读真实库）');
const svc = new IngestService();
const hit = await svc.resolveChannelByRules(mail(), Number(em.id));
check('后端按 linkedin 源派生规则改写渠道', hit.msg.channel === 'linkedin', JSON.stringify({ ch: hit.msg.channel, rule: hit.rule?.name }));
const miss = await svc.resolveChannelByRules(mail({ from: 'buyer@abc.com', rawSubject: 'RFQ for 500ml bottles' }), Number(em.id));
check('后端对普通邮件保持 email', miss.msg.channel === 'email' && miss.rule === null);
const other = await svc.resolveChannelByRules({ ...mail(), channel: 'whatsapp' }, Number(em.id));
check('非邮箱消息不被规则改写', other.msg.channel === 'whatsapp');

// —— D) 在 LinkedIn 行改识别条件 → 立即影响后端判定（统一入口生效）
console.log('D) 改 LinkedIn 行配置即生效');
const patched = {
  ...li.config,
  fromContains: 'linkedin.cn',
  subjectKeywords: ['inmail'],
  bodyContains: '',
  mailboxes: [{ label: '销售', account: 'sales@icap.demo', imapHost: '', imapPort: 993, enabled: true, password: '' }],
};
const pr = await fetch(`${BASE}/ingest/sources/${li.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ config: patched }) });
check('PATCH linkedin 配置成功', pr.ok, `${pr.status} ${(await pr.text()).slice(0, 120)}`);
const svc2 = new IngestService();
const after = await svc2.resolveChannelByRules(mail(), Number(em.id));
check('改条件后原主题不再命中（仍归 email）', after.msg.channel === 'email', JSON.stringify(after.rule));
// 派生规则为 AND 语义：patched 后 fromContains=linkedin.cn，故发件人也要换成 linkedin.cn 才应命中
const after2 = await svc2.resolveChannelByRules(
  mail({ from: 'notifications@linkedin.cn', rawSubject: 'New InMail from Mark' }),
  Number(em.id),
);
check('新条件命中 InMail 主题 → linkedin', after2.msg.channel === 'linkedin', JSON.stringify(after2.rule));
const after3 = await svc2.resolveChannelByRules(
  mail({ from: 'notifications@linkedin.com', rawSubject: 'New InMail from Mark' }),
  Number(em.id),
);
check('旧发件域不再命中（AND 语义） — 仍归 email', after3.msg.channel === 'email');
const liBack = await (await fetch(`${BASE}/ingest/sources`, { headers: H })).json();
const liNow = liBack.find((r) => r.channel_type === 'linkedin');
check('邮箱密码留空未泄漏/未清空敏感位', liNow?.config?.mailboxes?.[0]?.password === undefined);

// —— E) 恢复演示基线
console.log('E) 恢复基线');
const rb = await fetch(`${BASE}/ingest/sources/${li.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ config: li.config }) });
check('恢复 LinkedIn 原配置', rb.ok);
const svc3 = new IngestService();
const restored = await svc3.resolveChannelByRules(mail(), Number(em.id));
check('恢复后重新命中 linkedin', restored.msg.channel === 'linkedin', JSON.stringify(restored.rule));

console.log(fail === 0 ? '\n全部通过' : `\n失败 ${fail} 项`);
await appPool.end();
process.exitCode = fail === 0 ? 0 : 1;

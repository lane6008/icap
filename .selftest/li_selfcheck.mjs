// LinkedIn 站内沟通「修改配置」自测：掩码不回显 / 敏感项留空不改 / 新值覆盖 / 采集方式切换联动 access_mode / 还原。
// 先把 .env 注入 process.env，再动态 import @icap/db（client.ts 在模块加载时按 env 建连接池）。
import { readFileSync } from 'node:fs';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}

const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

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
  (await ownerPool.query(`SELECT id, access_mode, config FROM collection_source WHERE channel_type='linkedin' AND deleted_at IS NULL`)).rows[0];
const listRow = async () => (await (await fetch(`${BASE}/ingest/sources`, { headers: H })).json()).find((r) => r.channel_type === 'linkedin');

const patch = async (id, body) => {
  // node --watch 重载或连接被服务端回收时会瞬时 ECONNRESET，重试即可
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

// 1) GET 列表：敏感项掩码不回显
const li = await listRow();
console.log('1) GET 掩码检查');
console.log('   config =', JSON.stringify(li.config));
console.log('   secretsSet =', JSON.stringify(li.secretsSet));
console.log('   secretFlags =', JSON.stringify(li.secretFlags));
console.log('   pull_interval_min =', li.pull_interval_min, ' access_mode =', li.access_mode);
const leaked = JSON.stringify(li.config).match(/demo-linkedin-imap-authcode/g);
console.log('   邮箱密码是否泄漏 =', leaked ? `泄漏: ${leaked.join(',')}` : '否');

// 2) 敏感项留空提交 → 库中原值不变；非敏感项正常更新
await patch(id, {
  accessMode: 'imap',
  config: {
    ...li.config,
    pageSize: 40,
    mailboxes: li.config.mailboxes.map((m) => ({ ...m, password: '' })),
  },
});
const after = await dbRow();
console.log('2) 留空敏感项后');
console.log('   mailboxes[0].password 保留 =', after.config.mailboxes[0].password === before.config.mailboxes[0].password);
console.log('   pageSize =', after.config.pageSize, ' access_mode =', after.access_mode, ' mode =', after.config.mode);

// 3) 切到官方 Lead Sync：新 clientSecret + owners[].accessToken；access_mode 应联动为 webhook
const leadCfg = {
  mode: 'lead_sync',
  clientId: 'demo-li-client-id',
  clientSecret: 'tmp-li-client-secret',
  redirectUri: 'https://icap-demo.example.com/api/linkedin/callback',
  scopes: ['r_ads', 'r_marketing_leadgen_automation'],
  apiBaseUrl: 'https://api.linkedin.com/rest',
  apiVersion: '202604',
  restliVersion: '2.0.0',
  leadTypes: ['SPONSORED'],
  webhookEnabled: true,
  webhookCallbackUrl: 'https://icap-demo.example.com/api/ingest/webhook/linkedin',
  verifyChallenge: true,
  verifySignature: true,
  pollEnabled: true,
  pullIntervalMin: 30,
  pageSize: 40,
  timeoutSec: 30,
  owners: [
    { id: 'urn:li:sponsoredAccount:520866471', name: 'ICAP 广告账号', accessToken: 'tmp-li-owner-token', refreshToken: '', tokenExpireAt: '', enabled: true },
  ],
};
await patch(id, { accessMode: 'webhook', config: leadCfg });
const after2 = await dbRow();
const li2 = await listRow();
console.log('3) 切 lead_sync 后');
console.log('   access_mode =', after2.access_mode, ' mode =', after2.config.mode);
console.log('   clientSecret 已写入 =', after2.config.clientSecret === 'tmp-li-client-secret');
console.log('   owners[0].accessToken 已写入 =', after2.config.owners[0].accessToken === 'tmp-li-owner-token');
console.log('   列表 secretsSet =', JSON.stringify(li2.secretsSet), ' secretFlags =', JSON.stringify(li2.secretFlags));
console.log('   列表是否泄漏 clientSecret/owner token =', JSON.stringify(li2.config).match(/tmp-li-(client-secret|owner-token)/g) ? '泄漏' : '否');

// 4) owners[].accessToken 留空 → 按 id 回填原值（留空不改）
await patch(id, {
  accessMode: 'webhook',
  config: { ...leadCfg, clientSecret: '', owners: [{ ...leadCfg.owners[0], accessToken: '', refreshToken: '' }] },
});
const after3 = await dbRow();
console.log('4) 留空令牌后');
console.log('   clientSecret 保留 =', after3.config.clientSecret === 'tmp-li-client-secret');
console.log('   owners[0].accessToken 保留 =', after3.config.owners[0].accessToken === 'tmp-li-owner-token');

// 5) 切到第三方消息 API：新 apiKey；access_mode 应联动为 api
await patch(id, {
  accessMode: 'api',
  config: {
    mode: 'third_party',
    provider: 'unipile',
    baseUrl: 'https://api.unipile.com/api/v1',
    apiKey: 'tmp-li-api-key',
    pollEnabled: true,
    pullIntervalMin: 30,
    pageSize: 40,
    timeoutSec: 30,
    accounts: [{ id: 'unipile-acc-1', name: 'ICAP 销售 A', accessToken: '', enabled: true }],
  },
});
const after4 = await dbRow();
const li4 = await listRow();
console.log('5) 切 third_party 后');
console.log('   access_mode =', after4.access_mode, ' mode =', after4.config.mode, ' apiKey 已写入 =', after4.config.apiKey === 'tmp-li-api-key');
console.log('   列表 secretsSet =', JSON.stringify(li4.secretsSet), ' 是否泄漏 apiKey =', JSON.stringify(li4.config).includes('tmp-li-api-key') ? '泄漏' : '否');

// 6) 经接口还原 email_forward 全部键（切换方式留下的其他键由第 7 步直接清库）
await patch(id, { accessMode: 'imap', config: before.config });
const restored = await dbRow();
console.log('6) 还原 email_forward');
console.log('   mailboxes 密码还原 =', restored.config.mailboxes[0].password === before.config.mailboxes[0].password);
console.log('   mode =', restored.config.mode, ' access_mode =', restored.access_mode);

// 7) 直接按 demo 基线重置（清掉切换方式遗留的 clientSecret/apiKey/owners/accounts），再校验列表
const seedConfig = {
  mode: 'email_forward',
  pollEnabled: true,
  pullIntervalMin: 30,
  pageSize: 50,
  sinceCursor: '2026-12-01T00:00:00Z',
  timeoutSec: 30,
  fromContains: 'linkedin.com',
  subjectKeywords: ['sent you a message', 'new message'],
  markRead: false,
  mailboxes: [
    {
      label: '销售 LinkedIn 账号',
      account: 'sales@icap.demo',
      password: 'demo-linkedin-imap-authcode-rotate',
      imapHost: 'imap.exmail.qq.com',
      imapPort: 993,
      enabled: true,
    },
  ],
};
await ownerPool.query(
  `UPDATE collection_source SET config=$1::jsonb, access_mode='imap', terms_note='消息通知邮件转发（IMAP），无需 LinkedIn API 审批'
     WHERE channel_type='linkedin' AND deleted_at IS NULL`,
  [JSON.stringify(seedConfig)],
);
const final = await dbRow();
const liFinal = await listRow();
console.log('7) 回到 demo 基线');
console.log('   access_mode =', final.access_mode, ' pageSize =', final.config.pageSize, ' mode =', final.config.mode);
console.log('   遗留键已清除 =', !('clientSecret' in final.config) && !('apiKey' in final.config) && !('owners' in final.config) && !('accounts' in final.config));
console.log('   列表 secretsSet =', JSON.stringify(liFinal.secretsSet), ' secretFlags =', JSON.stringify(liFinal.secretFlags));
console.log('   列表 config =', JSON.stringify(liFinal.config));

await ownerPool.end();

// Instagram 私信「修改配置」自测：掩码不回显 / 敏感项留空不改 / 新值覆盖 / 多账号互不影响 / 还原。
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
  (await ownerPool.query(`SELECT id, config FROM collection_source WHERE channel_type='instagram' AND deleted_at IS NULL`)).rows[0];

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
const list = await (await fetch(`${BASE}/ingest/sources`, { headers: H })).json();
const ig = list.find((r) => r.channel_type === 'instagram');
console.log('1) GET 掩码检查');
console.log('   config =', JSON.stringify(ig.config));
console.log('   secretsSet =', JSON.stringify(ig.secretsSet));
console.log('   secretFlags =', JSON.stringify(ig.secretFlags));
console.log('   pull_interval_min =', ig.pull_interval_min, ' access_mode =', ig.access_mode);
const leaked = JSON.stringify(ig.config).match(/demo-(meta-app-secret|verify-token|ig-token)/g);
console.log('   敏感值是否泄漏 =', leaked ? `泄漏: ${leaked.join(',')}` : '否');

// 2) 敏感项留空提交 → 库中原值不变；非敏感项正常更新
const baseCfg = {
  appId: ig.config.appId,
  authMode: ig.config.authMode,
  graphVersion: ig.config.graphVersion,
  graphBaseUrl: ig.config.graphBaseUrl,
  webhookEnabled: true,
  webhookCallbackUrl: ig.config.webhookCallbackUrl,
  subscribeFields: ig.config.subscribeFields,
  verifySignature: true,
  skipEcho: true,
  pollEnabled: true,
  pullIntervalMin: 30,
  sinceCursor: ig.config.sinceCursor,
  timeoutSec: 30,
};
await patch(id, {
  config: {
    ...baseCfg,
    appSecret: '',
    verifyToken: '',
    pageSize: 40,
    accounts: ig.config.accounts.map((a) => ({ id: a.id, pageId: a.pageId, name: a.name, accessToken: '', enabled: a.enabled })),
  },
});
const after = await dbRow();
console.log('2) 留空敏感项后');
console.log('   appSecret 保留 =', after.config.appSecret === before.config.appSecret);
console.log('   verifyToken 保留 =', after.config.verifyToken === before.config.verifyToken);
console.log('   accounts[0].accessToken 保留 =', after.config.accounts[0].accessToken === before.config.accounts[0].accessToken);
console.log('   accounts 数量 =', after.config.accounts.length, ' pageSize =', after.config.pageSize);

// 3) 提交新敏感值 → 仅该账号覆盖
await patch(id, {
  config: {
    ...baseCfg,
    pageSize: 40,
    accounts: ig.config.accounts.map((a, i) => ({
      id: a.id,
      pageId: a.pageId,
      name: a.name,
      accessToken: i === 0 ? 'tmp-ig-token-xyz' : '',
      enabled: a.enabled,
    })),
  },
});
const after2 = await dbRow();
console.log('3) 新令牌覆盖 =', after2.config.accounts[0].accessToken === 'tmp-ig-token-xyz', ' 另一账号令牌保留 =', after2.config.accounts[1].accessToken === before.config.accounts[1].accessToken);

// 4) 还原为原始 config（含原敏感值）
await patch(id, { config: before.config });
const restored = await dbRow();
console.log('4) 还原一致 =', JSON.stringify(restored.config) === JSON.stringify(before.config));

// 5) 回到 demo 基线（pageSize=50），确认敏感值仍为演示值
await patch(id, { config: { ...before.config, pageSize: 50 } });
const final = await dbRow();
console.log(
  '5) 最终 pageSize =',
  final.config.pageSize,
  ' 敏感值未丢 =',
  final.config.appSecret === before.config.appSecret &&
    final.config.verifyToken === before.config.verifyToken &&
    final.config.accounts[0].accessToken === before.config.accounts[0].accessToken,
);

await ownerPool.end();

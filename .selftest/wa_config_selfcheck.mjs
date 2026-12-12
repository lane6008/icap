// WhatsApp 商务号（Cloud API）真实字段配置端到端自测。
// 验：列表回显 + 敏感项掩码（顶层 secretsSet / 数组 secretFlags.numbers）、弹窗提交口径（留空即不改）、
//     numbers[] 按 id 匹配回填（含顺序调整与新增项）、webhook 入站路由未授权即拒。
// 不写入 inquiry_raw（仅追加表），故只测 webhook 的 401/503 分支。
import { readFileSync } from 'node:fs';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}

const { appPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const { isChannel, SOURCE_CHANNEL_ORDER } = await import('file:///e:/0-Qoder/0-ICAP/packages/domain/dist/index.js');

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
const readRaw = async () => {
  const r = await appPool.query(`SELECT id, access_mode, terms_note, config FROM collection_source WHERE channel_type='whatsapp' AND deleted_at IS NULL`);
  return r.rows[0];
};
const listWa = async () => {
  const list = await (await fetch(`${BASE}/ingest/sources`, { headers: H })).json();
  return { list, wa: list.find((r) => r.channel_type === 'whatsapp') };
};
const patch = async (body) => {
  const res = await fetch(`${BASE}/ingest/sources/${WA_ID}`, { method: 'PATCH', headers: H, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`PATCH failed: ${res.status} ${await res.text()}`);
  return res;
};

const SECRETS = ['appSecret', 'accessToken', 'verifyToken'];
const N1 = '10293847561029301';
const N2 = '10293847561029302';
const N3 = '10293847561029303';
const T1 = 'demo-wa-number-token-please-rotate';
const T2 = 'demo-wa-number-token-2-please-rotate';
const num = (id, name, accessToken = '') => ({ id, name, phoneNumber: '', verifiedName: '', accessToken, enabled: true });

const raw0 = await readRaw();
const WA_ID = Number(raw0.id);
const cfg0 = raw0.config;

// —— A) 列表回显与掩码
console.log(`A) 数据源列表回显（whatsapp id=${WA_ID}）`);
const { list, wa } = await listWa();
check('whatsapp 在列表中且渠道合法', !!wa && isChannel(wa.channel_type));
check('whatsapp 排在 linkedin 之后、card 之前', (() => {
  const o = list.map((r) => r.channel_type);
  return o.indexOf('whatsapp') === o.indexOf('linkedin') + 1 && o.indexOf('card') === o.indexOf('whatsapp') + 1;
})(), JSON.stringify(list.map((r) => r.channel_type)));
check('access_mode=webhook（来信以推送入站）', wa?.access_mode === 'webhook', String(wa?.access_mode));
check('config 非空（不再是 {}）', Object.keys(wa?.config ?? {}).length >= 20, `keys=${Object.keys(wa?.config ?? {}).length}`);
check('敏感项不回显', SECRETS.every((k) => !(k in (wa?.config ?? {}))), JSON.stringify(Object.keys(wa?.config ?? {}).filter((k) => SECRETS.includes(k))));
check('secretsSet 记录三项敏感已配置', SECRETS.every((k) => (wa?.secretsSet ?? []).includes(k)), JSON.stringify(wa?.secretsSet));
check('secretFlags.numbers 逐项为 true', JSON.stringify(wa?.secretFlags?.numbers) === '[true,true]', JSON.stringify(wa?.secretFlags?.numbers));
check('numbers 项内剥令牌但保留非敏感字段', (() => {
  const rows = wa?.config?.numbers ?? [];
  return rows.length === 2 && rows.every((n) => !('accessToken' in n)) && rows[0].id === N1 && rows[0].name === '新加坡主号' && rows[0].phoneNumber === '+6581234567' && rows[0].verifiedName === 'ICAP Official';
})(), JSON.stringify(wa?.config?.numbers));
check('Meta 凭据标识回显（appId / WABA ID）', wa?.config?.appId === '100000000000001' && wa?.config?.businessAccountId === '102938475610293000');
check('Graph 版本与网关回显', wa?.config?.graphVersion === 'v21.0' && wa?.config?.graphBaseUrl === 'https://graph.facebook.com');
check('Webhook 回调地址含 /ingest/webhook/whatsapp', String(wa?.config?.webhookCallbackUrl).endsWith('/api/ingest/webhook/whatsapp'), String(wa?.config?.webhookCallbackUrl));
check('订阅字段含 messages', Array.isArray(wa?.config?.subscribeFields) && wa?.config?.subscribeFields.includes('messages'), JSON.stringify(wa?.config?.subscribeFields));
check('客服窗口/媒体上限/模板口径回显', wa?.config?.csWindowHours === 24 && wa?.config?.mediaMaxMb === 5 && wa?.config?.templateNamespace === 'icap_demo' && wa?.config?.templateLanguage === 'en_US');
check('幂等与签名开关回显', wa?.config?.verifySignature === true && wa?.config?.dedupByWamid === true && wa?.config?.onlyCustomerMessage === true && wa?.config?.receiveStatuses === true);
check('pollEnabled=false（不参与定时补拉）', wa?.config?.pollEnabled === false);
check('列表间隔列为空（未配 pullIntervalMin）', wa?.pull_interval_min == null && cfg0.pullIntervalMin === undefined, String(wa?.pull_interval_min));

// —— B) 弹窗提交口径：敏感项留空即不改，非敏感项直接覆盖
console.log('B) 保存（敏感项留空 = 不改）');
await patch({
  label: 'WhatsApp 商务号',
  enabled: true,
  config: {
    appId: '100000000000001',
    appSecret: '',
    businessAccountId: '102938475610293000',
    accessToken: '',
    tokenExpireAt: cfg0.tokenExpireAt,
    graphVersion: 'v21.0',
    graphBaseUrl: 'https://graph.facebook.com',
    webhookEnabled: true,
    webhookCallbackUrl: cfg0.webhookCallbackUrl,
    verifyToken: '',
    subscribeFields: cfg0.subscribeFields,
    verifySignature: true,
    dedupByWamid: true,
    receiveStatuses: true,
    onlyCustomerMessage: true,
    csWindowHours: 72,
    downloadMedia: true,
    mediaMaxMb: 5,
    templateNamespace: 'wa-selftest-ns',
    templateLanguage: 'zh_CN',
    pollEnabled: false,
    pageSize: 100,
    sinceCursor: cfg0.sinceCursor,
    timeoutSec: 30,
    numbers: [num(N1, '新加坡主号'), num(N2, '多语言备用号')],
  },
});
const raw1 = await readRaw();
check('顶层 appSecret 保持原值', raw1.config.appSecret === cfg0.appSecret, String(raw1.config.appSecret));
check('顶层 accessToken 保持原值', raw1.config.accessToken === cfg0.accessToken);
check('顶层 verifyToken 保持原值', raw1.config.verifyToken === cfg0.verifyToken);
check('号级 accessToken 按 id 回填原值', raw1.config.numbers[0].accessToken === T1 && raw1.config.numbers[1].accessToken === T2, JSON.stringify(raw1.config.numbers.map((n) => n.accessToken)));
check('非敏感项已覆盖（模板命名空间/语言/客服窗口）', raw1.config.templateNamespace === 'wa-selftest-ns' && raw1.config.templateLanguage === 'zh_CN' && raw1.config.csWindowHours === 72);

// —— C) 号码池顺序调整与新增号码
console.log('C) 号码池（numbers 数组）');
await patch({
  config: {
    numbers: [num(N2, '多语言备用号'), num(N1, '新加坡主号'), num(N3, '临时测试号')],
  },
});
const raw2 = await readRaw();
check('顺序调整后仍按 id 匹配到各自令牌', (() => {
  const a = raw2.config.numbers;
  return a[0].id === N2 && a[0].accessToken === T2 && a[1].id === N1 && a[1].accessToken === T1;
})(), JSON.stringify(raw2.config.numbers.map((n) => [n.id, n.accessToken])));
check('新增号码无历史令牌 → 留空（运行时回落顶层 accessToken）', raw2.config.numbers[2].id === N3 && raw2.config.numbers[2].accessToken === '');
check('只提交 numbers 不动其他键（merge 语义）', raw2.config.templateNamespace === 'wa-selftest-ns' && raw2.config.appId === '100000000000001');

// —— D) 敏感项传非空即覆盖
console.log('D) 敏感项显式覆盖');
await patch({ config: { accessToken: 'wa-selftest-rotated-token' } });
const raw3 = await readRaw();
check('显式新令牌写入', raw3.config.accessToken === 'wa-selftest-rotated-token', String(raw3.config.accessToken));

// —— E) Webhook 入站路由门控（不写入台账）
console.log('E) Webhook 入站门控');
const noToken = await fetch(`${BASE}/ingest/webhook/whatsapp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entry: [] }) });
const badToken = await fetch(`${BASE}/ingest/webhook/whatsapp`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ingest-token': 'wrong' }, body: JSON.stringify({ entry: [] }) });
check('缺令牌即被拒（401/503，绝不静默接收）', noToken.status === 401 || noToken.status === 503, `status=${noToken.status}`);
check('错令牌即被拒', badToken.status === 401 || badToken.status === 503, `status=${badToken.status}`);
check('排序权威未被破坏', SOURCE_CHANNEL_ORDER.indexOf('whatsapp') === 6 && SOURCE_CHANNEL_ORDER.indexOf('card') === 7);

// —— 还原基线
await patch({
  config: {
    csWindowHours: 24,
    templateNamespace: 'icap_demo',
    templateLanguage: 'en_US',
    accessToken: cfg0.accessToken,
    numbers: [
      { ...num(N1, '新加坡主号', T1), phoneNumber: '+6581234567', verifiedName: 'ICAP Official' },
      { ...num(N2, '多语言备用号', T2), phoneNumber: '+6581234568', verifiedName: 'ICAP Support' },
    ],
  },
});
const raw4 = await readRaw();
const { wa: wa4 } = await listWa();
check('已还原 seed 基线', (() => {
  const c = raw4.config;
  return (
    c.accessToken === cfg0.accessToken &&
    c.appSecret === cfg0.appSecret &&
    c.verifyToken === cfg0.verifyToken &&
    c.csWindowHours === 24 &&
    c.templateNamespace === 'icap_demo' &&
    c.numbers.length === 2 &&
    c.numbers[0].id === N1 &&
    c.numbers[0].phoneNumber === '+6581234567' &&
    c.numbers[0].accessToken === T1 &&
    c.numbers[1].accessToken === T2 &&
    JSON.stringify(Object.keys(c).sort()) === JSON.stringify(Object.keys(cfg0).sort())
  );
})(), JSON.stringify(raw4.config.numbers));
check('还原后列表仍掩码且 flags 完整', SECRETS.every((k) => !(k in wa4.config)) && JSON.stringify(wa4.secretFlags?.numbers) === '[true,true]');

console.log(fail === 0 ? '\n全部通过' : `\n失败 ${fail} 项`);
// 先释放连接池、用 exitCode 而非 process.exit()：后者会在 Windows/Node 上触发 libuv handle 断言噪声。
await appPool.end();
process.exitCode = fail === 0 ? 0 : 1;

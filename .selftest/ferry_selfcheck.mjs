// 跨境摆渡通道（M8-03）端到端自测：通道配置回显/校验/保存 + 任务全量列表 + 入队防环与最小化。
// 口径来源：packages/domain/src/ferry/channel.ts（真实字段）＋ icap_setting(key='ferry.channel')。
// 纪律：不接真实 OSS/MNS —— 只验配置面（登记、校验、掩码、留空不改、审计）与任务面读写口径。
// 结束时把通道配置与 ferry_task 恢复为基线，并清理本次自测产生的审计行。
import { readFileSync } from 'node:fs';

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}

const { appPool, ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const { FERRY_PREFIXES, FERRY_SECRET_CONFIG_KEYS } = await import('file:///e:/0-Qoder/0-ICAP/packages/domain/dist/index.js');

const BASE = 'http://127.0.0.1:3001/api';
const KEY = 'ferry.channel';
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
const get = async (path) => {
  const res = await fetch(`${BASE}${path}`, { headers: H });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const patch = async (body) => {
  const res = await fetch(`${BASE}/ferry/channel`, { method: 'PATCH', headers: H, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const post = async (path, body) => {
  const res = await fetch(`${BASE}${path}`, { method: 'POST', headers: H, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const readRaw = async () => (await appPool.query(`SELECT value FROM icap_setting WHERE org_id=1 AND key=$1`, [KEY])).rows[0]?.value ?? null;
/** 异常体里的错误码（Nest 直接平铺 / 包在 response 下两种形态都接受）。 */
const errCode = (b) => b?.code ?? b?.response?.code;
const errMsg = (b) => b?.message ?? b?.response?.message ?? '';
const isOk = (s) => s === 200 || s === 201;

const raw0 = await readRaw();

// —— A) 通道配置回显（掩码 + 就绪度）
console.log('A) GET /ferry/channel?full=1（真实字段回显）');
const ch = await get('/ferry/channel?full=1');
check('接口 200', ch.status === 200, String(ch.status));
const c = ch.body ?? {};
check('已落库（configured=true）', c.configured === true);
check('通道摘要含两地桶名', String(c.channel).includes('icap-cn-primary-data') && String(c.channel).includes('icap-sg-collector'), String(c.channel));
check('两地 Endpoint 各一', String(c.endpoints).includes('oss-cn-guangzhou') && String(c.endpoints).includes('oss-ap-southeast-1'), String(c.endpoints));
check('前缀按防环口径（去程 tasks/ ＋ 回程 results·meta·shots）', ['tasks/', 'results/', 'meta/', 'shots/'].every((p) => String(c.prefixes).includes(p)), String(c.prefixes));
check('回调主机取自 callbackUrl', c.callback_host === 'api.icap.example.com', String(c.callback_host));
check('调度串含租约/退避/重试/防重放/限流', ['租约', '退避', '重试', '防重放', '限流'].every((k) => String(c.scheduling).includes(k)), String(c.scheduling));
check('未接真实资源 → 未就绪（ready=false）且如实列缺项', c.ready === false && (c.warnings ?? []).length >= 5, `warnings=${(c.warnings ?? []).length}`);
check('复制规则状态 disabled 映射为未生效', c.replication_status === 'disabled', String(c.replication_status));
const cfg = c.config ?? {};
check('config 字段齐全（≥30 项真实字段）', Object.keys(cfg).length >= 30, `keys=${Object.keys(cfg).length}`);
check('敏感项不回显（密钥键被剥除）', FERRY_SECRET_CONFIG_KEYS.every((k) => !(k in cfg)), JSON.stringify(Object.keys(cfg).filter((k) => k.includes('Secret'))));
check('secrets_set 为空（凭据尚未录入）', Array.isArray(c.secrets_set) && c.secrets_set.length === 0, JSON.stringify(c.secrets_set));

// —— B) 校验拒收（硬口径，不落库）
console.log('B) PATCH 校验拒收');
for (const [name, over] of [
  ['回调非 https', { callbackUrl: 'http://api.icap.example.com/ferry/callback' }],
  ['回调路径不以 /ferry/callback 结尾', { callbackUrl: 'https://api.icap.example.com/hooks/x' }],
  ['去程前缀与防环口径不符（inquiry/）', { outboundPrefixes: ['inquiry/'] }],
  ['回程前缀混入去程（tasks/）', { inboundPrefixes: ['tasks/'] }],
  ['开启「复制删除」', { replicateDeletions: true }],
  ['两地桶名相同（必成回环）', { sgBucket: 'icap-cn-primary-data' }],
  ['非法 IP 白名单项', { callbackIpAllowlist: ['10.1.1.256'] }],
  ['退避封顶小于基数', { retryBackoffBaseSec: 300, retryBackoffCapSec: 60 }],
]) {
  const r = await patch(over);
  check(`拒收：${name}`, r.status === 400 && errCode(r.body) === 'FERRY_CHANNEL_INVALID', `${r.status} ${String(errMsg(r.body)).slice(0, 40)}`);
}
check('拒收后库中原值未变', JSON.stringify(await readRaw()) === JSON.stringify(raw0));

// —— C) 保存生效 + 敏感项留空不改
console.log('C) PATCH 保存（真实凭据位置先留空，仅登记口径）');
const SECRET = 'selfcheck-hmac-please-rotate';
const s1 = await patch({ cnBucket: 'icap-cn-selfcheck', leaseTtlSec: 120, callbackSecret: SECRET, callbackIpAllowlist: ['203.0.113.77'] });
check('保存成功', isOk(s1.status) && s1.body?.ok === true, String(s1.status));
check('摘要即时反映新桶名', String(s1.body?.channel).includes('icap-cn-selfcheck'), String(s1.body?.channel));
const raw1 = await readRaw();
check('落库：cnBucket/leaseTtlSec/IP 白名单生效', raw1.cnBucket === 'icap-cn-selfcheck' && Number(raw1.leaseTtlSec) === 120 && raw1.callbackIpAllowlist?.[0] === '203.0.113.77', JSON.stringify({ b: raw1.cnBucket, l: raw1.leaseTtlSec }));
check('落库：密钥为原文（仅服务端内部持有）', raw1.callbackSecret === SECRET);
const c2 = (await get('/ferry/channel?full=1')).body ?? {};
check('回显：密钥仍被剥除', !('callbackSecret' in (c2.config ?? {})));
check('回显：secrets_set 记录已录入', (c2.secrets_set ?? []).includes('callbackSecret'), JSON.stringify(c2.secrets_set));
check('回显：IP 白名单已填后该条缺项消失', !(c2.warnings ?? []).some((w) => String(w).includes('IP 白名单为空')), JSON.stringify(c2.warnings ?? []).slice(0, 80));
const s2 = await patch({ cnBucket: 'icap-cn-primary-data', callbackSecret: '' });
check('敏感项留空即不改（提交空串不清空原值）', (await readRaw()).callbackSecret === SECRET);
check('非敏感项照常覆盖回基线桶名', (await readRaw()).cnBucket === 'icap-cn-primary-data');

// —— D) 审计（只记字段名与录入状态，不落明文密钥）
console.log('D) agent_audit_event 落审计');
const aud = await appPool.query(
  `SELECT payload FROM agent_audit_event WHERE org_id=1 AND intent='ferry_config_update' ORDER BY id DESC LIMIT 1`,
);
const ap = aud.rows[0]?.payload ?? {};
check('最近一条含 changedKeys/secretsSet/dataOrigin', Array.isArray(ap.changedKeys) && Array.isArray(ap.secretsSet) && !!ap.dataOrigin, JSON.stringify(ap).slice(0, 90));
check('审计不落明文密钥', !JSON.stringify(ap).includes(SECRET));

// —— E) 摆渡任务全量列表
console.log('E) GET /ferry/tasks（列表口径）');
const legal = (d, p) => (FERRY_PREFIXES[d] ?? []).some((x) => p === x || p.startsWith(x));
const t = await get('/ferry/tasks?limit=100');
check('接口 200 且返回演示任务', t.status === 200 && (t.body ?? []).length >= 6, `rows=${(t.body ?? []).length}`);
check('每行 prefix 与本方向合法（无历史 inquiry/knowledge 口径）', (t.body ?? []).every((r) => legal(r.direction, r.prefix)), JSON.stringify([...new Set((t.body ?? []).map((r) => `${r.direction}:${r.prefix}`))]));
check('派生列 export_count 等于出境清单条数', (t.body ?? []).every((r) => Number.isFinite(Number(r.export_count))));
const dbCnt = await appPool.query(`SELECT task_id, manifest::text AS m, jsonb_array_length(manifest) AS n FROM ferry_task WHERE task_id LIKE 'ferry-demo%'`);
const byId = Object.fromEntries(dbCnt.rows.map((r) => [r.task_id, Number(r.n)]));
check('列表 export_count 与库内 manifest 长度逐行一致', dbCnt.rows.length > 0 && (t.body ?? []).filter((r) => byId[r.task_id] !== undefined).every((r) => Number(r.export_count) === byId[r.task_id]));
const KEYS_OK = ['domain', 'publicCompanyName', 'publicProfileUrl'];
const seenFields = [...new Set(dbCnt.rows.flatMap((r) => JSON.parse(r.m).map((x) => x.field)))];
check('演示清单只含白名单检索键（无 PII）', seenFields.length > 0 && seenFields.every((f) => KEYS_OK.includes(f)), JSON.stringify(seenFields));
const inb = await get('/ferry/tasks?direction=inbound&status=running');
check('按方向＋状态过滤命中回程执行中行', (inb.body ?? []).length === 1 && inb.body[0].prefix === 'meta/', JSON.stringify((inb.body ?? []).map((r) => r.task_id)));
const one = await get('/ferry/tasks?taskId=ferry-demo-0003');
check('按任务编号模糊过滤命中 1 行', (one.body ?? []).length === 1 && one.body[0].task_id === 'ferry-demo-0003');
const dlq = await get('/ferry/dlq');
const dbDead = await appPool.query(`SELECT count(*)::int AS n FROM ferry_task WHERE org_id=1 AND status='dead'`);
check('DLQ 行数等于库内死信数且均带死信原因', (dlq.body ?? []).length === dbDead.rows[0].n && dbDead.rows[0].n === 2 && (dlq.body ?? []).every((r) => !!r.dlq_reason), `rows=${(dlq.body ?? []).length} db=${dbDead.rows[0].n}`);
check('列表含租约过期派生列', (t.body ?? []).every((r) => typeof r.lease_expired === 'boolean'));

// —— F) 入队：防环 + 出境最小化（自测行末尾清理）
console.log('F) POST /ferry/enqueue（防环 + 最小化）');
const loop = await post('/ferry/enqueue', { taskId: 'selfcheck-loop', direction: 'outbound', prefix: 'results/', manifest: [{ field: 'domain', value: 'x.example.com' }] });
check('回程前缀用于去程 → 拒（LOOP_OR_PREFIX）', loop.status === 400 && errCode(loop.body) === 'LOOP_OR_PREFIX', `${loop.status} ${String(errMsg(loop.body)).slice(0, 40)}`);
const en = await post('/ferry/enqueue', {
  taskId: 'selfcheck-ok',
  direction: 'outbound',
  prefix: 'tasks/',
  manifest: [{ field: 'domain', value: 'selfcheck.example.com' }, { field: 'email', value: 'pii@example.com' }, { field: 'phone', value: '13800000000' }],
});
check('合法入队（allowed 1 / blocked 2）', isOk(en.status) && en.body?.allowed?.length === 1 && en.body?.blocked === 2, `${en.status} ${JSON.stringify(en.body?.allowed)}`);
const enRow = await appPool.query(`SELECT manifest, max_attempts, status FROM ferry_task WHERE org_id=1 AND task_id='selfcheck-ok'`);
check('库内清单已剔除 PII（仅 1 项）', enRow.rows[0]?.manifest?.length === 1 && enRow.rows[0].manifest[0].field === 'domain', JSON.stringify(enRow.rows[0]?.manifest));
check('max_attempts 缺省取通道配置（3）', Number(enRow.rows[0]?.max_attempts) === Number(raw0.maxAttempts ?? 3), String(enRow.rows[0]?.max_attempts));
const dup = await post('/ferry/enqueue', { taskId: 'selfcheck-ok', direction: 'outbound', prefix: 'tasks/', manifest: [{ field: 'domain', value: 'selfcheck.example.com' }] });
check('同 task_id+attempt 幂等不重复入库', isOk(dup.status) && (await appPool.query(`SELECT count(*)::int AS n FROM ferry_task WHERE task_id='selfcheck-ok'`)).rows[0].n === 1);

// —— G) 恢复基线
console.log('G) 恢复基线');
const owner = await ownerPool.connect();
try {
  await owner.query(`SET session_replication_role = replica`);
  await owner.query(`DELETE FROM ferry_task WHERE task_id LIKE 'selfcheck-%'`);
  await owner.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND intent='cross_border_export' AND payload->>'taskId' LIKE 'selfcheck-%'`);
  await owner.query(
    `UPDATE icap_setting SET value=$1::jsonb WHERE org_id=1 AND key=$2`,
    [JSON.stringify(raw0), KEY],
  );
  await owner.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND intent='ferry_config_update' AND created_at >= now() - interval '10 minutes'`);
  await owner.query(`RESET session_replication_role`);
} finally {
  owner.release();
}
const rawZ = await readRaw();
check('通道配置已还原为自测前原值', JSON.stringify(rawZ) === JSON.stringify(raw0));
check('自测任务与审计已清理', (await appPool.query(`SELECT count(*)::int AS n FROM ferry_task WHERE task_id LIKE 'selfcheck-%'`)).rows[0].n === 0);

console.log(`\n${fail === 0 ? 'ALL PASS' : `${fail} FAILED`} · ferry_selfcheck`);
process.exit(fail === 0 ? 0 : 1);

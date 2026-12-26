// 海关数据（customs_data）背调专用源 HTTP 接口实测（M9-01 配置面 + M3 背调选源面）。
// 只操作预置行 id（org_id=1, channel_type='customs_data', label='海关数据'），结束后在 finally 中恢复原 config/scenarios。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ownerPool } from '../packages/db/dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.ICAP_API_BASE ?? 'http://127.0.0.1:3001/api';
let pass = 0;
let fail = 0;
const lines = [];
const check = (cond, msg, extra = '') => {
  if (cond) pass += 1;
  else fail += 1;
  const line = `  ${cond ? 'PASS' : 'FAIL'} ${msg}${extra ? ` | ${extra}` : ''}`;
  lines.push(line);
  console.log(line);
};

async function req(cookie, method, p, body) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(`${BASE}${p}`, {
        method,
        headers: {
          'content-type': 'application/json',
          connection: 'close',
          ...(cookie ? { cookie } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* keep text */
      }
      return { status: res.status, json, text, headers: res.headers };
    } catch (e) {
      if (attempt === 2) throw e;
      await new Promise((r) => setTimeout(r, 600));
    }
  }
  return { status: 0, json: null, text: '', headers: null };
}

let orig = null;
let presetId = null;
try {
  const health = await req(null, 'GET', '/health');
  check(health.status === 200, '健康检查 200', `status=${health.status}`);

  const login = await req(null, 'POST', '/auth/login', { username: 'admin', password: 'Demo@2026' });
  const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  check(login.status === 200 || login.status === 201, 'admin 登录取会话 cookie', `status=${login.status}`);

  const origRes = await ownerPool.query(
    `SELECT id, config, scenarios FROM collection_source WHERE org_id=1 AND channel_type='customs_data' AND label='海关数据' AND deleted_at IS NULL LIMIT 1`,
  );
  orig = origRes.rows[0] ?? null;
  presetId = orig ? Number(orig.id) : null;
  check(presetId != null, '实库已预置「海关数据」源（0088）', `id=${presetId}`);
  if (!presetId) throw new Error('预置源缺失，中止');

  const all1 = (await req(cookie, 'GET', '/ingest/sources')).json;
  const row1 = all1.find((r) => Number(r.id) === presetId);
  check(row1 != null && row1.channel_type === 'customs_data' && row1.label === '海关数据', 'M9-01 列表含海关数据源');
  check(
    Array.isArray(row1.scenarios) && row1.scenarios.length === 1 && row1.scenarios[0] === 'background_check' && row1.scenario_labels === '背调采集',
    '业务场景固定为背调采集',
    JSON.stringify(row1.scenarios),
  );
  check(row1.config.apiKey === undefined && !row1.secretsSet.includes('apiKey'), '初始未录入 apiKey 且列表无明文', JSON.stringify(row1.secretsSet));

  const inqList = (await req(cookie, 'GET', '/ingest/sources?scenario=inquiry_collect')).json;
  check(!inqList.some((r) => r.channel_type === 'customs_data'), 'M2 询盘采集场景列表不含海关数据');

  const bgSources = (await req(cookie, 'GET', '/ingest/sources/scenario/background_check')).json;
  const bgRow = bgSources.find((r) => Number(r.id) === presetId);
  check(bgRow != null && bgRow.channel_type === 'customs_data', 'M3 背调选源接口含海关数据');
  check(bgRow != null && bgRow.config === undefined, '背调选源接口不下发 config/凭据字段');

  // PATCH 保存腾道预设 + 密钥 + 尝试改询盘场景（被强制纠正）
  const patch1 = await req(cookie, 'PATCH', `/ingest/sources/${presetId}`, {
    scenarios: ['inquiry_collect'],
    config: {
      provider: 'tendata',
      apiEndpoint: 'https://api.example-tendata.test',
      searchPath: '/openapi/trade',
      httpMethod: 'POST',
      authMode: 'bearer',
      apiKeyName: 'Authorization',
      apiKey: 'SELFTEST-CUSTOMS-TOKEN',
      catalog: 'us',
      tradeDirection: 'both',
      lookbackDays: 180,
      hsCodes: '9403,8501',
      productKeyword: 'furniture',
      excludeForwarders: true,
      pageSize: 100,
      minShipments: 5,
      timeoutSec: 45,
    },
  });
  check(patch1.status === 200, 'PATCH 保存合法腾道配置返回 200', JSON.stringify(patch1.json));

  const all2 = (await req(cookie, 'GET', '/ingest/sources')).json;
  const row2 = all2.find((r) => Number(r.id) === presetId);
  check(row2.secretsSet.includes('apiKey') && row2.config.apiKey === undefined, '录入 apiKey 后 secretsSet 含 apiKey 且 config 无明文');
  check(row2.scenarios.length === 1 && row2.scenarios[0] === 'background_check', 'PATCH 传 inquiry_collect 被后端纠正回背调专用');
  check(row2.config.provider === 'tendata' && row2.config.catalog === 'us' && row2.config.pageSize === 100, '非敏感配置项已落库返回', JSON.stringify(row2.config));
  check(row2.config.apiKeyName === 'Authorization' && row2.config.httpMethod === 'POST', 'bearer 鉴权头固定 Authorization、POST 保留');

  // 留空 apiKey 不改密钥（直接查库核对）
  const patch2 = await req(cookie, 'PATCH', `/ingest/sources/${presetId}`, { config: { apiKey: '', pageSize: 120 } });
  const dbCfg1 = (await ownerPool.query(`SELECT config FROM collection_source WHERE id=$1`, [presetId])).rows[0].config;
  check(patch2.status === 200 && dbCfg1.apiKey === 'SELFTEST-CUSTOMS-TOKEN' && dbCfg1.pageSize === 120, 'apiKey 留空沿用库中原值、非敏感字段正常更新');

  // 非法配置拒存
  const badHttp = await req(cookie, 'PATCH', `/ingest/sources/${presetId}`, { config: { apiEndpoint: 'http://insecure.test' } });
  check(badHttp.status === 400, 'http:// 非加密端点返回 400 拒存', badHttp.text.slice(0, 160));
  const badCatalog = await req(cookie, 'PATCH', `/ingest/sources/${presetId}`, { config: { catalog: '' } });
  check(badCatalog.status === 400 && badCatalog.text.includes('catalog'), '腾道缺 catalog 返回 400 拒存', badCatalog.text.slice(0, 160));

  // 重复登记（同名 upsert）不抹已录密钥
  const reg = await req(cookie, 'POST', '/ingest/sources', {
    channelType: 'customs_data',
    label: '海关数据',
    region: 'cn',
    accessMode: 'imap',
    scenarios: ['inquiry_collect'],
  });
  const dbRow2 = (await ownerPool.query(`SELECT id, scenarios, access_mode, config FROM collection_source WHERE org_id=1 AND channel_type='customs_data' AND label='海关数据' AND deleted_at IS NULL`)).rows[0];
  check(reg.status < 300 && Number(reg.json?.id) === presetId, '同名重复登记走 upsert 返回同一 id', JSON.stringify(reg.json));
  check(dbRow2.config.apiKey === 'SELFTEST-CUSTOMS-TOKEN' && dbRow2.scenarios[0] === 'background_check' && dbRow2.access_mode === 'api', '重复登记后密钥保留、场景与 access_mode 强制安全值');
} catch (e) {
  check(false, '脚本执行异常', String(e?.stack ?? e));
} finally {
  if (orig && presetId != null) {
    await ownerPool.query(`UPDATE collection_source SET config=$2::jsonb, scenarios=$3::varchar(32)[] WHERE id=$1`, [
      presetId,
      JSON.stringify(orig.config),
      orig.scenarios,
    ]);
    const restored = (await ownerPool.query(`SELECT config FROM collection_source WHERE id=$1`, [presetId])).rows[0].config;
    check(restored.apiKey === orig.config.apiKey, '已恢复预置行原始配置（测试密钥未残留）');
  }
  await ownerPool.end().catch(() => {});
  fs.writeFileSync(path.join(__dirname, 'customs_data_selfcheck.out.txt'), lines.join('\n') + `\nTOTAL pass=${pass} fail=${fail}\n`, 'utf8');
  console.log(`TOTAL pass=${pass} fail=${fail}`);
  process.exit(fail > 0 ? 1 : 0);
}

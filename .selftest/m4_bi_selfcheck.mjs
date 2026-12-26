// M4 经营看板图表化自检（S5）：
// ① 6 个只读聚合端点全部 200（overview / funnel / channels / people / sales / recon）
// ② sinceDays 边界（7 / 30 / 3650）
// ③ 比率一致：凡 {numerator,denominator,rate} 结构，rate 与 num/den 对齐；空集（den=0）→ rate===null
// ④ 图表就绪键存在（stockBuckets / channels / rows / metrics / dealCycleWeekly …）
// ⑤ 维度值中文可命中（labels.ts 的 DIMENSION_LABELS/VALUE_LABELS 覆盖关键枚举，零漏英文）
// ⑥ 权限护栏：sales_rep 登录打 /analytics/* 一律 403（deny 优先，不回退）
// 结果落盘 m4_bi_selfcheck.out.txt（避免 PowerShell GBK 乱码）。
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';

const require = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json');
const pg = require('pg');

const BASE = 'http://localhost:3001/api';
const labels = readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/pages/ops/labels.ts', 'utf8');
const lines = [];
const out = (s) => {
  console.log(s);
  lines.push(s);
};

const owner = new pg.Client({
  connectionString: `postgresql://postgres:${process.env.PGSQL_PASSWORD ?? '1234'}@127.0.0.1:5432/ICAP_pg`,
});
await owner.connect();

async function api(path, { cookie, method = 'GET' } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', connection: 'close', ...(cookie ? { cookie } : {}) },
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 非 JSON */
  }
  return { status: res.status, json, text };
}

async function login(username) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  return { cookie, status: res.status };
}

let fail = 0;
const check = (name, ok, extra = '') => {
  if (!ok) fail++;
  out(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` | ${extra}` : ''}`);
};

const r4 = (v) => Math.round(v * 10000) / 10000;
// 递归收集所有 {numerator,denominator,rate} 与 {rate} 形状并断言一致性
function walkRates(node, path, acc) {
  if (node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((v, i) => walkRates(v, `${path}[${i}]`, acc));
    return;
  }
  const o = node;
  if ('rate' in o && 'denominator' in o && 'numerator' in o) {
    acc.push({ path, denominator: o.denominator, numerator: o.numerator, rate: o.rate });
  }
  for (const k of Object.keys(o)) walkRates(o[k], `${path}.${k}`, acc);
}

const ENDPOINTS = ['/analytics/overview', '/analytics/funnel', '/analytics/channels', '/analytics/people', '/analytics/sales', '/analytics/recon'];

try {
  const health = await api('/health');
  check('API 已加载新代码（/health 200）', health.status === 200, `status=${health.status}`);

  const ses = await login('demo');
  check('登录 demo（gm 旁路，analytics:view company）', ses.status === 200 || ses.status === 201, `status=${ses.status}`);

  // ①②：六端点 × 三档 sinceDays 全 200
  for (const since of [7, 30, 3650]) {
    for (const ep of ENDPOINTS) {
      const r = await api(`${ep}?sinceDays=${since}`, { cookie: ses.cookie });
      check(`${ep} sinceDays=${since} → 200`, r.status === 200, `status=${r.status}`);
    }
  }

  // ③④：取默认窗口返回体做形状与比率断言
  const ov = (await api('/analytics/overview?sinceDays=30', { cookie: ses.cookie })).json ?? {};
  const fn = (await api('/analytics/funnel?sinceDays=90', { cookie: ses.cookie })).json ?? {};
  const ch = (await api('/analytics/channels?sinceDays=90', { cookie: ses.cookie })).json ?? {};
  const pp = (await api('/analytics/people?sinceDays=90', { cookie: ses.cookie })).json ?? {};
  const sl = (await api('/analytics/sales?sinceDays=90', { cookie: ses.cookie })).json ?? {};

  check('overview.kpi 十字段齐备', ['validInquiry', 'enteredS4plus', 'quotationCount', 'quoteAmount', 'wonCount', 'winRate', 'firstResponseRate', 'touchRate', 'reviewPending', 'advisoryPending'].every((k) => k in (ov.kpi ?? {})));
  check('overview.metrics 环比表 10 行', Array.isArray(ov.metrics) && ov.metrics.length === 10, `n=${ov.metrics?.length}`);
  check('overview 分布桶存在（stock/level/channel/destination）', Array.isArray(ov.stockBuckets) && Array.isArray(ov.levelBuckets) && Array.isArray(ov.channelBuckets) && Array.isArray(ov.destinationBuckets));
  check('overview.rfm 为数组（散点源）', Array.isArray(ov.rfm));
  check('funnel 扩展键齐备（stockBuckets/inflowBuckets/conversionSeries/reach/daily/dailyByStage/lostReasons）', ['stockBuckets', 'inflowBuckets', 'conversionSeries', 'reach', 'daily', 'dailyByStage', 'lostReasons'].every((k) => k in fn));
  check('channels 扩展键齐备（channels/gates/dedup/ownership/sourceHealth/queueTypes/totals）', ['channels', 'gates', 'dedup', 'ownership', 'sourceHealth', 'queueTypes', 'totals'].every((k) => k in ch));
  check('people.rows 为数组且字段完整', Array.isArray(pp.rows) && (pp.rows.length === 0 || ['personId', 'name', 'owned', 'winRate', 'loadCap', 'loadRate', 'overloaded'].every((k) => k in pp.rows[0])));
  check('sales 扩展键齐备（firstResponseHistogram/amountHistogram/quotationStatus/approvalLatency/dealCycleWeekly）', ['firstResponseHistogram', 'amountHistogram', 'quotationStatus', 'approvalTier', 'incoterm', 'backgroundLight', 'redlineCount', 'approvalLatency', 'dealCycleWeekly'].every((k) => k in sl));

  // 比率一致性（den>0 → rate=num/den；den=0 → rate=null）
  const all = { overview: ov, funnel: fn, channels: ch, people: pp, sales: sl };
  const rateNodes = [];
  for (const [k, v] of Object.entries(all)) walkRates(v, k, rateNodes);
  let rateBad = 0;
  for (const n of rateNodes) {
    if (n.denominator > 0) {
      const expect = r4(n.numerator / n.denominator);
      if (!(typeof n.rate === 'number' && Math.abs(n.rate - expect) < 1e-6)) rateBad++;
    } else if (n.rate !== null) {
      rateBad++;
    }
  }
  check('所有 {numerator,denominator,rate} 比率自洽（含空集→null）', rateBad === 0, `checked=${rateNodes.length} bad=${rateBad}`);

  // 分母非负 + numerator<=denominator（渠道有效件截断）
  const chBad = (ch.channels ?? []).filter((c) => c.valid > c.leads || c.leads < 0 || (c.validRate !== null && (c.validRate < 0 || c.validRate > 1)));
  check('渠道有效率截断合法（valid≤leads 且 0≤validRate≤1）', chBad.length === 0, `bad=${chBad.length}`);

  // ⑤：关键维度枚举中文命中（labels.ts 已收录）
  const dimKeys = ['alibaba', 'website', 'email', 'whatsapp', 'valid_inquiry', 'low_confidence', 'spam_price_fishing', 'new', 'merge', 'other', 'unassigned', 'assign', 'claim', 'recycle', 'manual', 'inherited', 'private', 'public', 'strategic', 'key', 'normal', 'watch', 'TH', 'US', 'DE', 'FOB', 'CIF', 'EXW', 'DDP', 'supervisor', 'manager_gm', 'self', 'green', 'yellow', 'red', 'quick', 'deep'];
  const missingKeys = dimKeys.filter((k) => !new RegExp(`['"]?${k}['"]?\\s*:`, 'g').test(labels));
  check('维度中文标签覆盖关键枚举（零漏英文）', missingKeys.length === 0, `missing=${missingKeys.join(',')}`);

  // 目的国码全命中（种子 15 国）
  const destCodes = [...new Set((ov.destinationBuckets ?? []).map((b) => b.key))].filter((k) => k !== 'other');
  const destMissing = destCodes.filter((k) => !new RegExp(`['"]?${k}['"]?\\s*:`, 'g').test(labels));
  check('返回目的国码全部有中文映射', destMissing.length === 0, `returned=${destCodes.join(',')} missing=${destMissing.join(',')}`);

  // ⑥：sales_rep 一律 403
  // 取号口径：只取 demo_seed 重建的 person 派生账号（口令统一 Demo@2026），并按 id 排序取首个，
  //   避免无 ORDER BY 时抓到自检脚本经注册接口留下的临时号（person_id 为空、口令随机）而登录 401。
  const { rows: repRows } = await owner.query(
    `SELECT u.username FROM icap_user u JOIN icap_user_role ur ON ur.user_id = u.id
      WHERE ur.role_code = 'sales_rep' AND u.person_id IS NOT NULL
        AND u.deleted_at IS NULL AND u.status = 'active' ORDER BY u.id LIMIT 1`,
  );
  if (repRows.length) {
    const repSes = await login(repRows[0].username);
    check(`登录 sales_rep（${repRows[0].username}）`, repSes.status === 200 || repSes.status === 201, `status=${repSes.status}`);
    let denied = 0;
    for (const ep of ENDPOINTS) {
      const r = await api(`${ep}?sinceDays=30`, { cookie: repSes.cookie });
      if (r.status === 403) denied++;
      else out(`  ${repRows[0].username} ${ep} => ${r.status}（应 403）`);
    }
    check('sales_rep 打 6 端点全 403（deny 优先不回退）', denied === ENDPOINTS.length, `denied=${denied}/${ENDPOINTS.length}`);
  } else {
    check('存在 sales_rep 种子账号（护栏用例前提）', false, '未找到 sales_rep 用户');
  }
} catch (e) {
  fail++;
  out(`EXCEPTION ${(e && e.message) || e}`);
} finally {
  await owner.end();
  out(`=== fail=${fail} ===`);
  writeFileSync('e:/0-Qoder/0-ICAP/.selftest/m4_bi_selfcheck.out.txt', lines.join('\n'));
}

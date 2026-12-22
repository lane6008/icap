// 渠道媒体投放表 + M4-01/M4-03 市场 ROI 分析端到端自检（只读验证，不产生业务脏数据）
import fs from 'node:fs';
import { createRequire } from 'node:module';

process.loadEnvFile('e:/0-Qoder/0-ICAP/.env');
const { Client } = createRequire('e:/0-Qoder/0-ICAP/packages/db/package.json')('pg');
const BASE = process.env.ICAP_API_BASE || 'http://127.0.0.1:3001/api';
const lines = [];
const out = (s) => { lines.push(s); };
let pass = 0, fail = 0;
const check = (cond, name, detail = '') => {
  if (cond) { pass++; out(`PASS | ${name}${detail ? ' | ' + detail : ''}`); }
  else { fail++; out(`FAIL | ${name}${detail ? ' | ' + detail : ''}`); }
};
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));

async function login(username) {
  const r = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  if (!r.ok) return null;
  return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}
async function get(cookie, path) {
  const r = await fetch(`${BASE}${path}`, { headers: cookie ? { cookie } : {} });
  return { status: r.status, body: await r.json().catch(() => null) };
}

const adminCookie = await login('admin');
if (!adminCookie) throw new Error('admin 登录失败');

const db = new Client({ host: process.env.PGSQL_HOST || '127.0.0.1', port: Number(process.env.PGSQL_PORT || 5432), user: process.env.PGSQL_USER, password: process.env.PGSQL_PASSWORD, database: process.env.PGSQL_DATABASE });
await db.connect();
const repUser = (await db.query(
  `SELECT u.username FROM icap_user u JOIN icap_user_role r ON r.user_id=u.id AND r.role_code='sales_rep'
    WHERE u.deleted_at IS NULL AND u.status='active' ORDER BY u.id LIMIT 1`,
)).rows[0]?.username;
const kbCountBefore = Number((await db.query('SELECT count(*) c FROM knowledge_entry')).rows[0].c);
await db.end();

// 1. 外部资料表与原件
const list = await get(adminCookie, '/analytics/external-datasets?category=channel_cost');
const item = list.body?.items?.find((x) => x.name === '渠道媒体投放明细表（B2B 外贸 ROI 模板）');
check(list.status === 200 && Boolean(item), '外部资料列表存在渠道媒体投放明细表（渠道投放与费用分类）', `id=${item?.id} rowCount=${item?.rowCount}`);
if (item) {
  check(item.dataKind === 'table' && item.rowCount === 132 && item.fileSize > 0, '表格行列解析完整且原件已落库', `dataKind=${item.dataKind} rows=${item.rowCount} fileSize=${item.fileSize} period=${item.periodStart}~${item.periodEnd}`);
  const detail = await get(adminCookie, `/analytics/external-datasets/${item.id}`);
  const d = detail.body;
  check(detail.status === 200 && Array.isArray(d.headers) && d.headers.length === 12 && d.headers.includes('媒体平台') && d.headers.includes('投放费用(USD)') && d.headers.includes('成交金额(USD)'), '详情表头为 12 个中文列（含媒体平台/投放费用/成交金额）', (d.headers || []).join('/'));
  const platforms = new Set((d.rows || []).map((r) => r['媒体平台']));
  check(platforms.has('Meta') && platforms.has('Google') && platforms.has('阿里国际站') && platforms.has('LinkedIn'), '覆盖 Meta、Google、阿里国际站、LinkedIn 四大投流平台', [...platforms].join(','));
  const fileRes = await get(adminCookie, `/analytics/external-datasets/${item.id}/file`);
  const buf = Buffer.from(fileRes.body?.data || '', 'base64');
  check(fileRes.status === 200 && buf.length > 1000 && buf[0] === 0x50 && buf[1] === 0x4b, '可下载标准 xlsx 原件（PK zip 头）', `bytes=${buf.length}`);
}

// 2. ROI 聚合接口口径
const unauth = await get(null, '/analytics/marketing-roi');
check(unauth.status === 401 || unauth.status === 403, '未登录访问 ROI 接口被拒', `status=${unauth.status}`);

for (const days of [7, 30, 90, 365]) {
  const r = await get(adminCookie, `/analytics/marketing-roi?sinceDays=${days}`);
  const b = r.body;
  const k = b?.kpi;
  const okBasic = r.status === 200 && k?.spend > 0 && k?.revenue > 0
    && near(k.roas, k.revenue / k.spend, 1e-4) && Math.abs(k.roi - (k.roas - 1)) < 0.001
    && Math.abs(k.cpl - k.spend / k.leads) <= 0.01 && Math.abs(k.cpql - k.spend / k.validLeads) <= 0.01 && Math.abs(k.cac - k.spend / k.won) <= 0.01
    && near(b.benchmark.breakEvenRoas, 4, 1e-9);
  check(okBasic, `sinceDays=${days} KPI 与公式自洽（ROAS/ROI/CPL/有效询盘成本/CAC）`, k ? `spend=${Math.round(k.spend)} rev=${Math.round(k.revenue)} roas=${k.roas?.toFixed(2)} cpl=${k.cpl?.toFixed(1)}` : `status=${r.status}`);
  check(Array.isArray(b?.byMonth) && b.byMonth.length === 12, `sinceDays=${days} 月度趋势覆盖近 12 个自然月不受窗口截断`, `months=${b?.byMonth?.map((m) => m.month).join(',')}`);
  check(Array.isArray(b?.funnel) && b.funnel.length === 6 && b.funnel.every((s, i, arr) => i === 0 || s.value <= arr[i - 1].value), `sinceDays=${days} 6 阶段漏斗单调不增`);
  if (days === 365) {
    const plats = (b.byPlatform || []).map((p) => p.platform);
    const shareSum = (b.byPlatform || []).reduce((s, p) => s + (p.spendShare || 0), 0);
    check(['Meta', 'Google', '阿里国际站', 'LinkedIn'].every((p) => plats.includes(p)) && near(shareSum, 1, 1e-6), '全年四大平台齐全且预算份额合计为 100%', plats.join(',') + ` shareSum=${shareSum.toFixed(4)}`);
    check(b.byProduct.length === 11 && b.byProduct.every((p) => typeof p.platformLabel === 'string' && p.platformLabel.length > 0), '11 条广告产品线均带中文平台名 platformLabel');
    const roasList = b.byProduct.map((p) => p.roas);
    check(Math.min(...roasList) < 3.5 && Math.max(...roasList) > 6, '产品线 ROAS 高低分化明显（满足四象限展示区分度）', `min=${Math.min(...roasList).toFixed(2)} max=${Math.max(...roasList).toFixed(2)}`);
  }
}

const metaOnly = await get(adminCookie, '/analytics/marketing-roi?sinceDays=365&platform=Meta');
check(metaOnly.status === 200 && metaOnly.body.byPlatform.length === 1 && metaOnly.body.byPlatform[0].platform === 'Meta' && metaOnly.body.byProduct.every((p) => p.platform === 'Meta'), '平台筛选 platform=Meta 只聚合 Meta 数据', `byProduct=${metaOnly.body?.byProduct?.length}`);

// 3. 角色权限负向断言
if (repUser) {
  const repCookie = await login(repUser);
  const r = await get(repCookie, '/analytics/marketing-roi');
  check(r.status === 403, `一线角色 sales_rep（${repUser}）无 analytics:view 权限访问被拒 403`, `status=${r.status}`);
} else {
  check(false, '未找到 sales_rep 测试账号');
}

// 4. 前端静态断言
const roiSrc = fs.readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/pages/bi/MarketingRoiSection.tsx', 'utf8');
const ovSrc = fs.readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/pages/bi/BiOverviewPage.tsx', 'utf8');
const opSrc = fs.readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/pages/bi/BiOperationsPage.tsx', 'utf8');
check(ovSrc.includes('<MarketingRoiSection />') && opSrc.includes('<MarketingRoiSection />'), 'M4-01 经营总览与 M4-03 运营统计均已挂载 ROI 分析区');
check(!roiSrc.includes('type="info"') && roiSrc.includes('市场媒体投放 ROI 分析') && roiSrc.includes('广告产品效益四象限矩阵') && roiSrc.includes('广告投放全链路转化漏斗'), 'ROI 组件无蓝框 Alert type="info" 且图表标题全中文');

const dbAfter = new Client({ host: process.env.PGSQL_HOST || '127.0.0.1', port: Number(process.env.PGSQL_PORT || 5432), user: process.env.PGSQL_USER, password: process.env.PGSQL_PASSWORD, database: process.env.PGSQL_DATABASE });
await dbAfter.connect();
const kbCountAfter = Number((await dbAfter.query('SELECT count(*) c FROM knowledge_entry')).rows[0].c);
await dbAfter.end();
check(kbCountBefore === kbCountAfter, '知识库条目数前后不变（外部投放数据不纳入知识库）', `${kbCountBefore} -> ${kbCountAfter}`);

out(`SUMMARY | pass=${pass} fail=${fail}`);
fs.writeFileSync('e:/0-Qoder/0-ICAP/.selftest/m4_marketing_roi_selfcheck.out.txt', lines.join('\n'), 'utf8');
console.log(lines.join('\n'));
process.exit(fail ? 1 : 0);

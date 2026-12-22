// 自检（0067 客户画像 + 三道关放行建档）：走 HTTP 打运行中的 API，验页面能拿到的画像列与筛选。
// 用法：node .selftest/profile_0067_selfcheck.mjs [端口]   （默认 3001，临时实例可传 3999）
import { writeFileSync } from 'node:fs';

const PORT = Number(process.argv[2] ?? process.env.ICAP_PROBE_PORT ?? 3001);
const BASE = `http://127.0.0.1:${PORT}/api`;
const out = [];
const say = (s) => {
  out.push(s);
  console.log(s);
};

async function login(user, pass) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username: user, password: pass }),
  });
  const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  if (!res.ok) throw new Error(`login ${user} → ${res.status}`);
  return cookie;
}

async function get(path, cookie) {
  const res = await fetch(`${BASE}${path}`, { headers: { cookie, connection: 'close' }, redirect: 'manual' });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 非 JSON 保留原文前 200 字 */
  }
  return { status: res.status, json, text };
}

const PROFILE_KEYS = [
  'industry', 'employee_scale', 'founded_year', 'annual_revenue', 'address', 'city', 'main_products',
  'target_markets', 'social_links', 'purchase_cycle', 'payment_terms', 'incoterm_pref',
  'lifecycle_stage', 'source_detail', 'tags', 'remark', 'profile_filled_at', 'profile_updated_by',
];

let fail = 0;
try {
  const cookie = await login('admin', 'Demo@2026');

  // 0) 卫生：先收摊上一次自检遗留的软删/未删行（名称前缀固定，不碰演示数据）
  const sweep = await get('/customer/list?limit=500', cookie);
  const sweepRows = Array.isArray(sweep.json) ? sweep.json : [];
  for (const r of sweepRows.filter((x) => String(x.company_name).startsWith('自检画像-'))) {
    await fetch(`${BASE}/customer/${r.id}`, { method: 'DELETE', headers: { cookie, connection: 'close' } });
    say(`0) 清理自检遗留客户 #${r.id} ${r.company_name}`);
  }

  // 1) 列表返回画像列
  const list = await get('/customer/list?limit=200', cookie);
  const rows = Array.isArray(list.json) ? list.json : list.json?.rows ?? list.json?.items ?? [];
  say(`1) /customer/list status=${list.status} rows=${rows.length}`);
  if (rows.length === 0) {
    say('   ✗ 列表为空（检查 org/demo 数据）');
    fail++;
  } else {
    const keys = Object.keys(rows[0]);
    const missing = PROFILE_KEYS.filter((k) => !keys.includes(k) && !['industry'].includes(k));
    const listedMissing = ['industry', 'employee_scale', 'annual_revenue', 'lifecycle_stage', 'main_products', 'tags', 'remark'].filter((k) => !keys.includes(k));
    say(`   列表列含画像：${listedMissing.length === 0 ? 'OK' : `✗ 缺 ${listedMissing.join(',')}`}`);
    if (listedMissing.length) fail++;
    if (missing.length) say(`   （360 才回的列：${missing.join(',')}）`);
  }

  // 2) 画像演示值已种（demo_seed 4.1 段）
  const nordic = rows.find((r) => r.company_name === 'Nordic Display AB');
  say(`2) Nordic Display AB 画像：lifecycle=${nordic?.lifecycle_stage} scale=${nordic?.employee_scale} revenue=${nordic?.annual_revenue} terms=${nordic?.payment_terms ?? '-'}`);
  if (!nordic || nordic.lifecycle_stage !== 'repeat' || nordic.employee_scale !== '51-200') {
    say('   ✗ 演示画像未生效（确认 demo_seed 4.1 段 UPDATE 已跑）');
    fail++;
  }

  // 3) 生命周期 / 贸易角色筛选
  const f1 = await get('/customer/list?limit=200&lifecycle=repeat', cookie);
  const r1 = Array.isArray(f1.json) ? f1.json : f1.json?.rows ?? [];
  const bad1 = r1.filter((r) => r.lifecycle_stage !== 'repeat').length;
  say(`3) lifecycle=repeat → ${r1.length} 行，越界 ${bad1} 行 ${bad1 === 0 ? 'OK' : '✗'}`);
  if (bad1) fail++;
  const f2 = await get('/customer/list?limit=200&tradeRole=retail', cookie);
  const r2 = Array.isArray(f2.json) ? f2.json : f2.json?.rows ?? [];
  const bad2 = r2.filter((r) => r.type !== 'retail').length;
  say(`   tradeRole=retail → ${r2.length} 行，越界 ${bad2} 行 ${bad2 === 0 ? 'OK' : '✗'}`);
  if (bad2) fail++;
  const f3 = await get('/customer/list?limit=20&lifecycle=not-a-stage&tradeRole=not-a-role', cookie);
  say(`   非法枚举入参 → status=${f3.status}（应 200 且忽略条件）${f3.status === 200 ? 'OK' : '✗'}`);
  if (f3.status !== 200) fail++;

  // 4) 新增带画像 + 360 回显 + 修改留空不改 + 枚举越界 400
  const stamp = Date.now();
  const name = `自检画像-${stamp}`;
  const create = await fetch(`${BASE}/customer/create`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json', connection: 'close' },
    body: JSON.stringify({
      companyName: name, country: 'DE', type: 'distributor', industry: '展陈器材', employeeScale: '11-50',
      foundedYear: 2001, annualRevenue: '500k-1m', city: '慕尼黑', mainProducts: '展台、桁架',
      targetMarkets: 'DE,FR', paymentTerms: 'lc', incotermPref: 'cif', purchaseCycle: 'project',
      tags: ['自检', '欧洲'], remark: '自检：新增即带画像',
    }),
  });
  const created = await create.json().catch(() => null);
  say(`4) POST /customer/create status=${create.status} id=${created?.customerId ?? JSON.stringify(created)}`);
  if (!create.ok || !created?.customerId) {
    say('   ✗ 新增失败');
    fail++;
  } else {
    const id = Number(created.customerId);
    const detail = await get(`/customer/${id}/detail`, cookie);
    const d = detail.json?.['客户主数据'] ?? detail.json?.customer ?? detail.json ?? {};
    const okDetail = PROFILE_KEYS.every((k) => k in d);
    say(`   GET /customer/${id}/detail status=${detail.status} 画像列齐备=${okDetail ? 'OK' : '✗ 缺 ' + PROFILE_KEYS.filter((k) => !(k in d)).join(',')}`);
    if (!okDetail) fail++;
    say(`   值回显：lifecycle=${d.lifecycle_stage} markets=${JSON.stringify(d.target_markets)} tags=${JSON.stringify(d.tags)}`);

    const upd = await fetch(`${BASE}/customer/${id}`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json', connection: 'close' },
      body: JSON.stringify({ paymentTerms: 'oa' }),
    });
    say(`   PATCH 只改付款方式 status=${upd.status} ${upd.ok ? 'OK' : '✗'}`);
    if (!upd.ok) fail++;
    const after = await get(`/customer/${id}/detail`, cookie);
    const a = after.json?.['客户主数据'] ?? after.json?.customer ?? after.json ?? {};
    const kept = a.industry === '展陈器材' && a.payment_terms === 'oa' && Number(a.founded_year) === 2001;
    say(`   留空不改写：industry=${a.industry} terms=${a.payment_terms} ${kept ? 'OK' : '✗'}`);
    if (!kept) fail++;

    const bad = await fetch(`${BASE}/customer/${id}`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json', connection: 'close' },
      body: JSON.stringify({ paymentTerms: 'western union' }),
    });
    const badBody = await bad.json().catch(() => ({}));
    const badMsg = String(badBody?.message ?? '');
    say(`   枚举越界 → status=${bad.status} message=${badMsg}`);
    if (bad.status !== 400 || !/非法付款方式/.test(badMsg)) {
      say('   ✗ 期望 400 且中文提示「非法付款方式」');
      fail++;
    }
    const del = await fetch(`${BASE}/customer/${id}`, { method: 'DELETE', headers: { cookie, connection: 'close' } });
    say(`   清理软删 status=${del.status} ${del.ok ? 'OK' : '✗'}`);
    if (!del.ok) fail++;
  }

  say(`\n结论：${fail === 0 ? '全部通过' : `${fail} 项未通过`}`);
} catch (e) {
  say(`异常：${e?.message ?? e}`);
  say('（API 未起或口令不对：pnpm --filter @icap/api dev / 参考 restart_icap.ps1）');
  fail++;
}
writeFileSync('.selftest/profile_0067_selfcheck.out.txt', out.join('\n'), 'utf8');
process.exit(fail === 0 ? 0 : 1);

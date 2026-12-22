// 背调「其他数据源 · 补充取证网址」自测（API 层）：
//   归一（去重/非法中文原因/条数上限）/ 报告快照留痕（channel=supplement、id=0）/ 不新增 M9 数据源
//   / 证据链来源追加 / 出境分流（境外随已勾选境外源下发、境内仅登记）/ 无境外源时只登记不下发。
// 输出请落盘：node diligence_supplement_selfcheck.mjs > diligence_supplement_selfcheck.out.txt 2>&1
// 跑完请重跑 demo_seed 恢复演示基线（本脚本会新增 background_report / ferry_task 行）。
import { readFileSync, writeFileSync } from 'node:fs';

const OUT = 'e:/0-Qoder/0-ICAP/.selftest/diligence_supplement_selfcheck.out.txt';
const lines = [];
const log = (...a) => {
  const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
  lines.push(s);
  console.log(s);
};

for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}

const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

const BASE = 'http://127.0.0.1:3001/api';
async function signIn(username) {
  const r = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username, password: 'Demo@2026' }),
  });
  if (!r.ok) throw new Error(`login ${username} failed: ${r.status}`);
  return { cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), user: (await r.json()).user };
}
const runner = await signIn('admin');

const calls = [];
async function api(method, path, body) {
  let lastErr;
  for (let i = 0; i < 3; i += 1) {
    try {
      const r = await fetch(`${BASE}${path}`, {
        method,
        headers: { 'content-type': 'application/json', cookie: runner.cookie, connection: 'close' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await r.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        /* 非 JSON 原样保留 */
      }
      calls.push(`${method} ${path} -> ${r.status}`);
      return { status: r.status, json, text };
    } catch (e) {
      lastErr = e;
      await new Promise((res) => setTimeout(res, 400));
    }
  }
  throw lastErr;
}
const fail = [];
const check = (name, ok, detail) => {
  if (!ok) fail.push(name);
  log(`   [${ok ? 'OK' : 'XX'}] ${name}${detail ? ` :: ${detail}` : ''}`);
};

// ---------- 0) 基线：M9 数据源行数 + 可用境外背调源 + 目标询盘 ----------
log('== 0) 基线 ==');
const srcCountBefore = (await ownerPool.query(`SELECT count(*)::int AS n FROM collection_source WHERE org_id=1`)).rows[0].n;
log('   collection_source 行数 =', srcCountBefore);
const sgSources = (
  await ownerPool.query(
    `SELECT id, channel_type, label, region FROM collection_source
      WHERE org_id=1 AND deleted_at IS NULL AND enabled AND region='sg' AND scenarios::text LIKE '%background_check%'
      ORDER BY id LIMIT 3`,
  )
).rows;
log('   可勾选的境外背调数据源 =', sgSources.length, sgSources.map((s) => `${s.id}:${s.label}`).join(', '));
const target = (
  await ownerPool.query(
    `SELECT b.inquiry_id, b.customer_id, i.external_ref, c.company_name
       FROM background_report b JOIN inquiry i ON i.id=b.inquiry_id AND i.org_id=1 AND i.deleted_at IS NULL
       JOIN customer c ON c.id=b.customer_id
      WHERE b.org_id=1 AND b.inquiry_id IS NOT NULL ORDER BY b.id DESC LIMIT 1`,
  )
).rows[0];
log('   本次背调目标 =', target.external_ref, 'inquiry=', target.inquiry_id, 'customer=', target.customer_id);

const SUP_SG = 'https://registry.example.gov/entity/supplement-sg-co';
const SUP_CN = 'https://beian.example.cn/org/supplement-cn';

// ---------- 1) 带境外源 + 混合补充网址 ----------
log('\n== 1) POST /diligence/run（已勾选境外源 + 2 条补充网址，其中同址重复 1 条 + 非法 1 条） ==');
const run1 = await api('POST', '/diligence/run', {
  inquiryId: Number(target.inquiry_id),
  customerId: Number(target.customer_id),
  company: { name: target.company_name, domain: 'supplement-selfcheck.example.com' },
  isNewCustomer: false,
  sourceIds: sgSources.map((s) => Number(s.id)),
  supplements: [
    { url: SUP_SG, layer: 'trade' },
    { url: ` ${SUP_SG} `, layer: 'trade' },
    { url: SUP_CN, layer: 'entity', region: 'cn' },
    { url: 'notaurl' },
    { url: 'ftp://files.example.com/list' },
  ],
});
log('   ->', run1.status);
if (run1.status !== 201 && run1.status !== 200) throw new Error(`run failed: ${run1.status} ${run1.text}`);
const r1 = run1.json;
const sup1 = (r1.sources ?? []).filter((s) => s.channel === 'supplement');
log('   快照条数 =', (r1.sources ?? []).length, ' 其中补充网址 =', sup1.length);
log('   补充网址快照 =', sup1);
log('   supplementRejections =', r1.supplementRejections);
log('   supplementNotes =', r1.supplementNotes);
check('同址去重后剩 2 条', sup1.length === 2, `实际 ${sup1.length}`);
check('补充快照 id=0（不占真实数据源主键）', sup1.every((s) => Number(s.id) === 0));
check('快照带 hostname 作标签', sup1[0]?.label === 'registry.example.gov', sup1[0]?.label);
check('accessMode=manual_url', sup1.every((s) => s.accessMode === 'manual_url'));
check('非法网址回传中文原因（不以 http/https 开头）', (r1.supplementRejections ?? []).some((x) => x.url === 'notaurl' && String(x.reason).includes('http')), JSON.stringify(r1.supplementRejections));
check('非 http 协议被拒并说明当前协议', (r1.supplementRejections ?? []).some((x) => x.url === 'ftp://files.example.com/list' && String(x.reason).includes('ftp')));
check('境内网址 TLD 启发式判为 cn', sup1.some((s) => s.region === 'cn' && s.url === SUP_CN));
check('境内网址只登记不下境', (r1.supplementNotes ?? []).some((n) => n.includes('境内') && n.includes('本地直连')), JSON.stringify(r1.supplementNotes));


// 出境清单：境外补充网址应以 publicProfileUrl 进入 ferry_task.manifest
const tasks1 = Array.isArray(r1.ferryTasks) ? r1.ferryTasks : [];
log('   run1.ferryTasks =', tasks1, ' ferryErrors =', r1.ferryErrors);
const ferryRows = (
  await ownerPool.query(
    `SELECT id, task_id, scenario, source_id, status, manifest, target_count
       FROM ferry_task WHERE org_id=1 AND direction='outbound' AND created_at >= now() - interval '5 minutes'
      ORDER BY id DESC LIMIT 6`,
  )
).rows;
const withSup = ferryRows.filter((f) => JSON.stringify(f.manifest).includes(SUP_SG));
log('   近 5 分钟去程摆渡任务 =', ferryRows.length, ' 含补充网址的 =', withSup.length);
if (withSup.length > 0) log('      manifest =', withSup[0].manifest);
check('境外补充网址以 publicProfileUrl 入出境清单', withSup.length > 0 && JSON.stringify(withSup[0].manifest).includes('"field":"publicProfileUrl"'));
check('境内补充网址不入出境清单', ferryRows.every((f) => !JSON.stringify(f.manifest).includes(SUP_CN)));
if (tasks1.length > 0) {
  check('已勾选境外源全部入队', tasks1.length === sgSources.length, `${tasks1.length}/${sgSources.length}`);
  check('出境目标字段只用白名单（domain/publicCompanyName/publicProfileUrl）', tasks1.every((t) => t.allowed > 0));
} else {
  log('   ！本次境外源入队未成功，看 ferryErrors 口径', r1.ferryErrors);
  check('入队未成功时 notes 如实说明仅登记', (r1.supplementNotes ?? []).some((n) => n.includes('登记')));
}

// ---------- 2) 报告详情回显（落库快照） ----------
log('\n== 2) GET /diligence/:id 报告回显 ==');
const detail = await api('GET', `/diligence/${r1.id}`);
const dSup = JSON.stringify(detail.json?.sources ?? []).includes('supplement');
check('详情接口 sources 含 supplement 快照', dSup);
const dbSnap = (await ownerPool.query(`SELECT sources FROM background_report WHERE id=$1`, [r1.id])).rows[0].sources;
check('库内 sources 落库含补充网址 url/layer', JSON.stringify(dbSnap).includes(SUP_SG) && JSON.stringify(dbSnap).includes('"layer"'));
// 证据链（报告行 evidence）：命中层的 source 追加补充网址，未提及层不受污染
const evTrade = (detail.json?.evidence ?? []).find((e) => e.layer === 'trade');
const evJudicial = (detail.json?.evidence ?? []).find((e) => e.layer === 'judicial');
log('   trade 层 =', evTrade);
log('   judicial 层 source =', evJudicial?.source);
check('证据链 trade 层来源含补充网址', String(evTrade?.source ?? '').includes(SUP_SG), String(evTrade?.source ?? '(无 trade 层)'));
check('补充网址不篡改已核事实（verified 仍为布尔）', typeof evTrade?.verified === 'boolean', String(evTrade?.verified));
check('未提及层不被污染', !String(evJudicial?.source ?? '').includes('https://'));

// ---------- 3) 越界检查：不新增数据源 ----------
const srcCountAfter = (await ownerPool.query(`SELECT count(*)::int AS n FROM collection_source WHERE org_id=1`)).rows[0].n;
log('\n== 3) M9 数据源行数 =', srcCountAfter, '（前值', srcCountBefore, '） ==');
check('补充网址不登记为 M9 数据源', srcCountAfter === srcCountBefore);

// ---------- 4) 无境外源：境外补充网址只登记不下发 ----------
log('\n== 4) POST /diligence/run（不勾选任何数据源 + 1 条境外补充网址） ==');
const run2 = await api('POST', '/diligence/run', {
  inquiryId: Number(target.inquiry_id),
  customerId: Number(target.customer_id),
  company: { name: target.company_name, domain: 'supplement-selfcheck2.example.com' },
  isNewCustomer: false,
  sourceIds: [],
  supplements: [{ url: SUP_SG, layer: null }],
});
log('   ->', run2.status);
const r2 = run2.json;
log('   supplementNotes =', r2.supplementNotes);
log('   ferryTasks =', r2.ferryTasks ?? null);
check('无境外源时说明「仅登记未下发取证」', (r2.supplementNotes ?? []).some((n) => n.includes('仅登记未下发取证')), JSON.stringify(r2.supplementNotes));
check('无境外源时不产生摆渡任务', (r2.ferryTasks ?? []).length === 0, JSON.stringify(r2.ferryTasks));
check('layer 缺省 → 不限层（null）', (r2.sources ?? []).find((s) => s.channel === 'supplement')?.layer === null);

// ---------- 5) 条数上限 ----------
log('\n== 5) 单次最多 10 条 ==');
const many = Array.from({ length: 13 }, (_, i) => ({ url: `https://over.example.com/${String(i)}`, region: 'cn' }));
const run3 = await api('POST', '/diligence/run', {
  inquiryId: Number(target.inquiry_id),
  customerId: Number(target.customer_id),
  company: { name: target.company_name, domain: 'supplement-selfcheck3.example.com' },
  isNewCustomer: false,
  supplements: many,
});
const r3 = run3.json;
const sup3 = (r3.sources ?? []).filter((s) => s.channel === 'supplement');
log('   采纳 =', sup3.length, ' 拒绝 =', (r3.supplementRejections ?? []).length);
log('   拒绝原因样例 =', (r3.supplementRejections ?? [])[0]);
check('采纳上限 10 条', sup3.length === 10, `实际 ${sup3.length}`);
check('超出部分带中文原因不静默丢弃', (r3.supplementRejections ?? []).length === 3 && String((r3.supplementRejections ?? [])[0]?.reason ?? '').includes('10'));

// ---------- 6) 收尾 ----------
log('\n== 6) 自测新增报告 =', [r1.id, r2.id, r3.id].join(', '), '==');
log('   请重跑 seed 恢复基线：node sql/run_psql.mjs -f sql/demo_seed.sql');
log('\n接口调用序列：');
log('   ' + calls.join('\n   '));
log('\n失败项 =', fail.length, fail.join(' | '));
await ownerPool.end();
writeFileSync(OUT, lines.join('\n'), 'utf8');
process.exit(fail.length > 0 ? 1 : 0);

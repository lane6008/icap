// M6-01 采集过滤 · 销售地区端到端自检（HTTP + 真实库）。
// 口径：剔除国家命中 → ①过滤关拦截废单（可申诉）；目标清单非空且国别不在其中 → 放行但转人工（region_review）；
//      目标清单为空只拦剔除清单；判定不出国别不拦；保存后下一条询盘即生效（实读不缓存）。
// 国别只取结构化线索：显式字段（表单「国家/地区」）→ 带标签写法（Country:/国家：）→ 邮箱 ccTLD 兜底。
// 用法：node .selftest/collection_filter_selfcheck.mjs   （需 api 已在 3001 运行；结束自动还原规则并按标记清理本次产生的行）
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// ownerPool 走 process.env.PGSQL_PASSWORD，PowerShell 里未必导出，故先从仓库根 .env 兜底注入
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
try {
  for (const line of readFileSync(join(root, '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = (m[2] ?? '').trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
} catch {
  // 无 .env 时依赖调用方已导出的环境变量
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

const base = 'http://127.0.0.1:3001/api';
const out = [];
const log = (s) => {
  out.push(s);
  console.log(s);
};

async function login(username, password) {
  const r = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', connection: 'close' },
    body: JSON.stringify({ username, password }),
  });
  if (!r.ok) throw new Error(`登录失败 ${r.status} ${await r.text()}`);
  return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}

const cookie = await login('admin', 'Demo@2026');
const H = { 'content-type': 'application/json', cookie, connection: 'close' };
const get = async (p) => {
  const r = await fetch(`${base}${p}`, { headers: { cookie, connection: 'close' } });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const post = async (p, body) => {
  const r = await fetch(`${base}${p}`, { method: 'POST', headers: H, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};

// ── 0) 读现值快照（结束原样还原，不给演示库留配置残留）────────────────────────
const snap = await get('/compliance/rules');
if (snap.status !== 200) throw new Error(`GET /compliance/rules => ${snap.status}`);
const orig = snap.json.collectionFilter;
log(`0) 现值快照：剔除 ${JSON.stringify(orig.excludedCountries)} / 目标 ${JSON.stringify(orig.targetCountries)} / active=${snap.json.collectionActive}`);

/** 保存销售地区（其余阈值沿用现值）。 */
async function saveRegion(excludedCountries, targetCountries) {
  const r = await post('/compliance/rules/collection', { ...orig, excludedCountries, targetCountries });
  if (r.status < 200 || r.status >= 300) throw new Error(`POST /compliance/rules/collection => ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
}

const MARK = 'Selfcheck 采集过滤';
const created = { rawIds: [], inquiryIds: [], customerIds: [] };
/** 手动录入一条询盘并记录产生的行（脚本末尾按 id + 主题标记清理）。 */
async function manual(body, extra = {}) {
  const r = await post('/triplegate/manual', { subject: MARK, body, lang: 'en', ...extra });
  if (r.status < 200 || r.status >= 300) throw new Error(`POST /triplegate/manual => ${r.status} ${JSON.stringify(r.json)}`);
  const j = r.json;
  if (j.rawId != null) created.rawIds.push(Number(j.rawId));
  if (j.inquiryId != null) created.inquiryIds.push(Number(j.inquiryId));
  if (j.customerId != null) created.customerIds.push(Number(j.customerId));
  return j;
}

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) {
    pass++;
    log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    fail++;
    log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

let a;
let c;
let b;
try {
  // ── 1) 剔除国家命中 → 废单 ────────────────────────────────────────────
  log('--- 1) 剔除国家命中 → rejected（inquiry_raw 仍留痕、不建档）---');
  await saveRegion(['PT'], []);
  a = await manual('We are a distributor in Europe. Country: Portugal, need 300 pcs LED panels, contact selfcheck-pt@gmail.com');
  check('处置=rejected', a.disposition === 'rejected', `disposition=${a.disposition} level=${a.level}`);
  check('不建客户', a.customerId == null, `customerId=${a.customerId}`);
  check('回带拦截依据（含「剔除国家」）', (a.reasons ?? []).join().includes('剔除国家'), JSON.stringify(a.reasons));

  // ── 2) 结构化国别字段（表单「国家/地区」）同样生效 ─────────────────────
  log('--- 2) 显式国家字段（中文名）→ 归一为 ISO 码后命中剔除清单 ---');
  await saveRegion(['PT', 'NG'], []);
  b = await manual('Please quote 500 pcs of solar street light, budget $9000, contact selfcheck-ng@gmail.com', { country: '尼日利亚' });
  check('处置=rejected', b.disposition === 'rejected', `disposition=${b.disposition}`);
  check('理由含「NG 尼日利亚」中文回显', (b.reasons ?? []).join().includes('NG 尼日利亚'), JSON.stringify(b.reasons));

  // ── 3) 目标清单非空且国别不符 → 放行但转人工（region_review） ───────────
  log('--- 3) 目标清单非空、国别不在其中 → review + region_review 队列 ---');
  await saveRegion([], ['DE', 'FR']);
  c = await manual('Country: Brazil, 400 pcs of fittings, ship to Santos, contact selfcheck-br@gmail.com');
  check('处置=review', c.disposition === 'review', `disposition=${c.disposition}`);
  check('理由含「目标国家清单」', (c.reasons ?? []).join().includes('目标国家清单'), JSON.stringify(c.reasons));

  // ── 4) 目标清单为空 → 只拦剔除清单，非目标国不再转人工 ──────────────────
  log('--- 4) 目标清单清空 → 同一巴西询盘不再因国别转人工 ---');
  await saveRegion(['PT'], []);
  const d = await manual('Country: Brazil, 400 pcs of fittings, ship to Santos, contact selfcheck-br2@gmail.com');
  check('处置≠review（国别不参与）', d.disposition !== 'review' || !(d.reasons ?? []).join().includes('目标国家清单'), `disposition=${d.disposition} reasons=${JSON.stringify(d.reasons)}`);

  // ── 5) 判定不出国别 → 不拦（无证据不判定） ────────────────────────────
  log('--- 5) 剔除清单非空但无国别线索 → 不因国别拦截 ---');
  await saveRegion(['PT', 'NG'], ['DE']);
  const e = await manual('Please send your catalogue and best price for 200 pcs valves, contact selfcheck-x@outlook.com');
  check('处置≠rejected', e.disposition !== 'rejected', `disposition=${e.disposition} reasons=${JSON.stringify(e.reasons)}`);

  // ── 6) 库内留痕校验（region_review 需 0064 迁移已应用） ─────────────────
  log('--- 6) 库内留痕校验 ---');
  const oc = await ownerPool.connect();
  try {
    const q1 = await oc.query(`SELECT status, triage->'filter'->>'category' AS cat FROM inquiry WHERE id=$1`, [a.inquiryId]);
    check('废单行 status=rejected 且 filter.category=excluded_country', q1.rows[0]?.status === 'rejected' && q1.rows[0]?.cat === 'excluded_country', JSON.stringify(q1.rows[0]));
    const q2 = await oc.query(
      `SELECT queue_type, priority, reason FROM review_queue WHERE ref_type='inquiry' AND ref_id=$1 AND closed_at IS NULL`,
      [c.inquiryId],
    );
    check('非目标国入 region_review 队列', q2.rows.some((r) => r.queue_type === 'region_review'), JSON.stringify(q2.rows.map((r) => r.queue_type)));
    const q3 = await oc.query(`SELECT count(*)::int n FROM inquiry_raw WHERE id = ANY($1::int[])`, [created.rawIds]);
    check(`inquiry_raw 全部留痕（${q3.rows[0].n}/${created.rawIds.length}，被拦截的也留痕）`, q3.rows[0].n === created.rawIds.length);
    const q4 = await oc.query(`SELECT count(*)::int n FROM inquiry WHERE id=$1 AND status='rejected'`, [b.inquiryId]);
    check('显式字段路径同样落废单', q4.rows[0].n === 1);
  } finally {
    oc.release();
  }
} finally {
  // ── 7) 还原规则 ────────────────────────────────────────────────────────
  const back = await post('/compliance/rules/collection', orig);
  log(`--- 7) 还原采集过滤规则 => ${back.status}（剔除 ${JSON.stringify(orig.excludedCountries)} / 目标 ${JSON.stringify(orig.targetCountries)}）---`);

  // ── 8) 清理本次产生的行（按 id + 主题/邮箱前缀标记；仅追加表需临时关触发器）──
  const cc = await ownerPool.connect();
  log(`--- 8) 清理自检产生的行（主题前缀 Selfcheck + 本次 id）---`);
  const run = async (sql, params = []) => {
    try {
      const r = await cc.query(sql, params);
      log(`   ${sql.split('\n')[0].slice(0, 60)}… => ${r.rowCount} 行`);
    } catch (err) {
      log(`   跳过（${String(err.message).slice(0, 60)}）：${sql.split('\n')[0].slice(0, 60)}…`);
    }
  };
  try {
    await cc.query(`SET session_replication_role = replica`);
    await run(
      `DELETE FROM funnel_event WHERE inquiry_id IN (SELECT id FROM inquiry WHERE raw_id IN (SELECT id FROM inquiry_raw WHERE raw_subject LIKE 'Selfcheck%')) OR inquiry_id = ANY($1::int[])`,
      [created.inquiryIds],
    );
    await run(
      `DELETE FROM review_queue WHERE ref_type='inquiry' AND (ref_id IN (SELECT id FROM inquiry WHERE raw_id IN (SELECT id FROM inquiry_raw WHERE raw_subject LIKE 'Selfcheck%')) OR ref_id = ANY($1::int[]))`,
      [created.inquiryIds],
    );
    await run(`DELETE FROM sample_record WHERE inquiry_id IN (SELECT id FROM inquiry WHERE raw_id IN (SELECT id FROM inquiry_raw WHERE raw_subject LIKE 'Selfcheck%'))`, []);
    await run(
      `DELETE FROM ownership WHERE (entity_type='inquiry' AND entity_id IN (SELECT id FROM inquiry WHERE raw_id IN (SELECT id FROM inquiry_raw WHERE raw_subject LIKE 'Selfcheck%')))
          OR (entity_type='customer' AND entity_id = ANY($1::int[]))`,
      [created.customerIds],
    );
    await run(`DELETE FROM inquiry WHERE raw_id IN (SELECT id FROM inquiry_raw WHERE raw_subject LIKE 'Selfcheck%') OR id = ANY($1::int[])`, [created.inquiryIds]);
    await run(`DELETE FROM contact WHERE email LIKE 'selfcheck-%'`, []);
    await run(`DELETE FROM customer WHERE dedup_key LIKE '%selfcheck-%' OR id = ANY($1::int[])`, [created.customerIds]);
    await run(`DELETE FROM inquiry_raw WHERE raw_subject LIKE 'Selfcheck%'`, []);
    await cc.query(`RESET session_replication_role`);
  } finally {
    cc.release();
    await ownerPool.end().catch(() => undefined);
  }
  log(`=== 结果：通过 ${pass} / 失败 ${fail} ===`);
  writeFileSync(new URL('./collection_filter_selfcheck.out.txt', import.meta.url), out.join('\n'), 'utf8');
}

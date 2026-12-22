// V2.1 编号落库体检：扫描实库「库内注释（pg_description）」与「所有表的文本/JSON 列值」中残留的功能模块编号，
// 供迁移 0077 精确改写（改号不改语义：只把旧编号换成 V2.1 新编号或中文页面名）。
// 运行：node .selftest/db_code_scan.mjs   →  .selftest/db_code_scan.txt
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// 读 .env 里的 DATABASE_URL_OWNER（简单解析，不引 dotenv）
for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const { ownerPool } = await import(pathToFileURL('e:/0-Qoder/0-ICAP/packages/db/dist/index.js').href);
const q = async (sql, p = []) => (await ownerPool.query(sql, p)).rows;
const RE = /\bM\d{1,2}-\d{2}(?:-\d{2})?\b/;
const out = [];

// 1) 库内注释
const com = await q(`
  SELECT c.relname AS obj, a.attname AS col, d.description AS txt
    FROM pg_description d
    JOIN pg_class c ON c.oid = d.objoid
    LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.objsubid
   WHERE d.description ~ '(^|[^A-Za-z0-9])M[0-9]{1,2}-[0-9]{2}'
   ORDER BY c.relname, a.attname NULLS FIRST`);
out.push(`── 注释含编号：${com.length} 条 ──`);
for (const r of com) out.push(`${r.obj}${r.col ? `.${r.col}` : ' (table)'} :: ${r.txt}`);

// 2) 数据值（逐表逐列，跳过审计留痕类大表以控制体量）
const SKIP_TABLES = new Set(['agent_audit_event', 'funnel_event', 'outbox', 'feishu_event', 'event_delegation']);
const cols = await q(`
  SELECT t.table_name AS tab, c.column_name AS col
    FROM information_schema.tables t
    JOIN information_schema.columns c ON c.table_name = t.table_name
   WHERE t.table_schema = 'public' AND c.data_type IN ('text','character varying','json','jsonb')
   ORDER BY t.table_name, c.column_name`);
out.push('', '── 数据值含编号 ──');
const seen = new Set();
for (const { tab, col } of cols) {
  if (SKIP_TABLES.has(tab) || seen.has(`${tab}.${col}`)) continue;
  seen.add(`${tab}.${col}`);
  let rows;
  try {
    rows = await q(
      `SELECT ${col}::text AS v, count(*)::int AS n FROM "${tab}" WHERE ${col}::text ~ '(^|[^A-Za-z0-9])M[0-9]{1,2}-[0-9]{2}' GROUP BY 1 ORDER BY 2 DESC LIMIT 20`,
    );
  } catch {
    continue;
  }
  for (const r of rows) {
    if (!RE.test(r.v)) continue;
    out.push(`[${tab}.${col}] x${r.n} :: ${r.v.slice(0, 260)}`);
  }
}
out.unshift(`TOTAL comments=${com.length}`);
const { writeFileSync } = await import('node:fs');
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/db_code_scan.txt', out.join('\n') + '\n', 'utf8');
console.log('comments=', com.length, 'lines=', out.length, '-> .selftest/db_code_scan.txt');
await ownerPool.end();

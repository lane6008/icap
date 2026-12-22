// DD_V2.1.xlsx 真值导出：只从 PostgreSQL 实库 + nav/menu.ts 取数，不复用 schema_dump.json / dd_aux.json，
// 以保证 verify_dd_align.py 是「文档 ↔ 现实」的独立第三方法校验。
// 运行：node .selftest/dd_truth.mjs   →  .selftest/dd_truth.json
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// 仓根目录按脚本位置推导（可跨机器/跨系统），.env 仅在存在时加载（CI 由作业级 env 提供凭证）
const ROOT = process.env.ICAP_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = join(ROOT, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
// 不依赖 packages/db/dist（CI 无需先 build）：从 @icap/db 自身的 node_modules 解析 pg
const pool = new (createRequire(join(ROOT, 'packages/db/package.json'))('pg').Pool)({
  connectionString:
    process.env.DATABASE_URL_OWNER ||
    `postgresql://postgres:${process.env.PGSQL_PASSWORD ?? ''}@${process.env.PGSQL_HOST ?? '127.0.0.1'}:${
      process.env.PGSQL_PORT ?? '5432'
    }/${process.env.PGSQL_DATABASE ?? 'ICAP_pg'}`,
});
const q = async (sql) => (await pool.query(sql)).rows;
const tables = await q(`
  SELECT c.relname AS name, obj_description(c.oid) AS comment,
         pg_size_pretty(pg_total_relation_size(c.oid)) AS size, n.n_live_tup AS est_rows
    FROM pg_class c
    JOIN pg_namespace nsp ON nsp.oid = c.relnamespace AND nsp.nspname = 'public'
    LEFT JOIN pg_stat_user_tables n ON n.relid = c.oid
   WHERE c.relkind = 'r' ORDER BY c.relname`);

const columns = await q(`
  SELECT c.relname AS table_name, a.attnum AS ord, a.attname AS name,
         format_type(a.atttypid, a.atttypmod) AS type,
         NOT a.attnotnull AS nullable,
         COALESCE(pg_get_expr(d.adbin, d.adrelid), '') AS default_expr,
         COALESCE(col_description(a.attrelid, a.attnum), '') AS comment,
         (a.attidentity <> '') AS is_identity,
         EXISTS (SELECT 1 FROM pg_index i
                  WHERE i.indrelid = a.attrelid AND i.indisprimary
                    AND (i.indkey)::text ~ ('(^| )' || a.attnum || '($| )')) AS is_pk
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid AND c.relkind = 'r'
    JOIN pg_namespace nsp ON nsp.oid = c.relnamespace AND nsp.nspname = 'public'
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE a.attnum > 0 AND NOT a.attisdropped
   ORDER BY c.relname, a.attnum`);

const cons = async (t) =>
  q(`SELECT conrelid::regclass::text AS table_name, conname AS name, pg_get_constraintdef(oid) AS definition
       FROM pg_constraint WHERE contype = '${t}' AND connamespace = 'public'::regnamespace
      ORDER BY conrelid::regclass::text, conname`);

const fks = await cons('f');
const checks = await cons('c');
const pkUq = await cons('p');
const uniqs = (await cons('u')).filter((u) => !u.definition.startsWith('PRIMARY KEY'));
const pks = pkUq.filter((u) => u.definition.startsWith('PRIMARY KEY'));

const indexes = await q(`SELECT tablename AS table_name, indexname AS name, indexdef AS definition
    FROM pg_indexes WHERE schemaname = 'public' ORDER BY tablename, indexname`);

const triggers = await q(`
  SELECT tgrelid::regclass::text AS table_name, tgname AS name,
         CASE split_part(pg_get_triggerdef(oid), ' ', 3) WHEN 'INSERT' THEN 'INSERT'
              WHEN 'UPDATE' THEN 'UPDATE' WHEN 'DELETE' THEN 'DELETE' ELSE 'OTHER' END AS event,
         pg_get_triggerdef(oid) AS definition
    FROM pg_trigger WHERE NOT tgisinternal AND tgconstrrelid = 0 AND tgconstraint = 0
   ORDER BY tgrelid::regclass::text, tgname`);

const mviews = await q(`SELECT c.oid AS oid, c.relname AS name, obj_description(c.oid) AS comment
    FROM pg_class c JOIN pg_namespace nsp ON nsp.oid = c.relnamespace AND nsp.nspname = 'public'
   WHERE c.relkind = 'm' ORDER BY c.relname`);
for (const mv of mviews) {
  mv.cols = await q(`SELECT a.attnum AS ord, a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
                            COALESCE(col_description(a.attrelid, a.attnum), '') AS comment
                       FROM pg_attribute a WHERE a.attrelid = ${mv.oid} AND a.attnum > 0 AND NOT a.attisdropped
                     ORDER BY a.attnum`);
  delete mv.oid;
}

const roles = await q(`SELECT r.code, r.name, r.is_system, COALESCE(r.description,'') AS description,
    (SELECT count(*) FROM icap_user_role ur WHERE ur.role_code = r.code)::int AS users
    FROM icap_role r ORDER BY r.id`);
const grants = (await q(`SELECT role_code, capability, effect, scope FROM icap_role_permission`))
  .map((g) => ({ role: g.role_code, cap: g.capability, effect: g.effect, scope: g.scope }));

// ---- menu.ts 权威编号 ----
const msrc = readFileSync(new URL('../apps/web/src/nav/menu.ts', import.meta.url), 'utf8');
const modules = [];
let curMod = null;
let curLeaf = null;
let pendingKey = null;
for (const l of msrc.split(/\r?\n/)) {
  let m = /^ {4}key: '(M\d+)',/.exec(l);
  if (m) {
    curMod = { key: m[1], title: '', items: [] };
    modules.push(curMod);
    curLeaf = null;
    pendingKey = null;
    continue;
  }
  if (curMod && !curLeaf && /^ {4}title: '/.test(l) && !curMod.title) {
    curMod.title = /title: '([^']*)'/.exec(l)[1];
    continue;
  }
  m = /^ {8}key: '([^']+)',/.exec(l);
  if (m && curMod) {
    pendingKey = m[1];
    continue;
  }
  m = /^ {8}code: '(M\d+-\d+)',/.exec(l);
  if (m && curMod) {
    curLeaf = { code: m[1], key: pendingKey, title: '', status: '', features: [] };
    curMod.items.push(curLeaf);
    pendingKey = null;
    continue;
  }
  if (curLeaf && /^ {8}title: '/.test(l) && !curLeaf.title) {
    curLeaf.title = /title: '([^']*)'/.exec(l)[1];
    continue;
  }
  if (curLeaf && /^ {8}status: '/.test(l) && !curLeaf.status) {
    curLeaf.status = /status: '([^']*)'/.exec(l)[1];
    continue;
  }
  m = /\{ code: '(M\d+-\d+-\d+)', title: '([^']*)', status: '(\w+)' \}/.exec(l);
  if (m && curLeaf) {
    curLeaf.features.push({ code: m[1], title: m[2], status: m[3] });
    continue;
  }
  if (/^ {6}\},?$/.test(l)) curLeaf = null;
}

const out = {
  generatedAt: new Date().toISOString(),
  db: (await q(`SELECT current_database() AS name`))[0].name,
  tables,
  columns,
  fks,
  checks,
  uniqs,
  pks,
  indexes,
  triggers,
  matviews: mviews,
  roles,
  grants,
  modules,
};
writeFileSync(new URL('./dd_truth.json', import.meta.url), JSON.stringify(out), 'utf8');
console.log(
  `tables=${tables.length} columns=${columns.length} comments=${columns.filter((c) => c.comment).length} ` +
    `fks=${fks.length} checks=${checks.length} uniqs=${uniqs.length} pks=${pks.length} indexes=${indexes.length} ` +
    `triggers=${triggers.length} matviews=${mviews.length} roles=${roles.length} grants=${grants.length} ` +
    `caps=${new Set(grants.map((g) => g.cap)).size} modules=${modules.length} pages=${modules.reduce((a, m) => a + m.items.length, 0)} ` +
    `features=${modules.reduce((a, m) => a + m.items.reduce((b, l) => b + l.features.length, 0), 0)}`,
);
await pool.end();

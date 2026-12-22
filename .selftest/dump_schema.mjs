// 导出实库完整 schema 元数据（表/列/注释/外键/索引/触发器/枚举/约束）到 .selftest/schema_dump.json
// 附带：列出所有含功能号（M<n> / M<n>-<p> / M<n>-<p>-<f>）的注释，供编号重排后人工复核。
// 运行：node .selftest/dump_schema.mjs
import { readFileSync, writeFileSync } from 'node:fs';

for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const q = async (sql) => (await ownerPool.query(sql)).rows;

const tables = await q(`
  SELECT c.oid AS oid, c.relname AS name, obj_description(c.oid) AS comment,
         pg_size_pretty(pg_total_relation_size(c.oid)) AS size,
         n.n_live_tup AS est_rows
    FROM pg_class c
    JOIN pg_namespace nsp ON nsp.oid = c.relnamespace AND nsp.nspname = 'public'
    LEFT JOIN pg_stat_user_tables n ON n.relid = c.oid
   WHERE c.relkind = 'r'
   ORDER BY c.relname`);

const columns = await q(`
  SELECT c.relname AS table_name, a.attnum AS ord, a.attname AS name,
         format_type(a.atttypid, a.atttypmod) AS type,
         NOT a.attnotnull AS nullable,
         COALESCE(pg_get_expr(d.adbin, d.adrelid), NULL) AS default_expr,
         col_description(a.attrelid, a.attnum) AS comment,
         (a.attidentity <> '') AS is_identity,
         a.attidentity,
         (i.indisprimary AND (i.indkey)::text ~ ('(^| )' || a.attnum || '($| )')) AS is_pk
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid AND c.relkind = 'r'
    JOIN pg_namespace nsp ON nsp.oid = c.relnamespace AND nsp.nspname = 'public'
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    LEFT JOIN pg_index i ON i.indrelid = a.attrelid AND i.indisprimary
   WHERE a.attnum > 0 AND NOT a.attisdropped
   ORDER BY c.relname, a.attnum`);

const dbinfo = await q(`SELECT current_database() AS db, version() AS ver, current_setting('server_version') AS pgver`);

const fks = await q(`
  SELECT conrelid::regclass::text AS table_name, conname AS name,
         pg_get_constraintdef(oid) AS definition
    FROM pg_constraint WHERE contype = 'f'
      AND connamespace = 'public'::regnamespace
   ORDER BY conrelid::regclass::text, conname`);

const checks = await q(`
  SELECT conrelid::regclass::text AS table_name, conname AS name,
         pg_get_constraintdef(oid) AS definition
    FROM pg_constraint WHERE contype = 'c'
      AND connamespace = 'public'::regnamespace
   ORDER BY conrelid::regclass::text, conname`);

const uniqs = await q(`
  SELECT conrelid::regclass::text AS table_name, conname AS name,
         pg_get_constraintdef(oid) AS definition
    FROM pg_constraint WHERE contype IN ('u', 'p')
      AND connamespace = 'public'::regnamespace
   ORDER BY conrelid::regclass::text, contype, conname`);

const indexes = await q(`
  SELECT tablename AS table_name, indexname AS name, indexdef AS definition
    FROM pg_indexes WHERE schemaname = 'public'
   ORDER BY tablename, indexname`);

const triggers = await q(`
  SELECT tgrelid::regclass::text AS table_name, tgname AS name,
         pg_get_triggerdef(oid) AS definition
    FROM pg_trigger WHERE NOT tgisinternal AND tgconstrrelid = 0 AND tgconstraint = 0
   ORDER BY tgrelid::regclass::text, tgname`);

const enums = await q(`
  SELECT t.typname AS name,
         string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) AS labels,
         obj_description(t.oid) AS comment
    FROM pg_type t
    JOIN pg_enum e ON e.enumtypid = t.oid
    JOIN pg_namespace n ON n.oid = t.typnamespace AND n.nspname = 'public'
   GROUP BY t.typname, t.oid
   ORDER BY t.typname`);

const domains = await q(`
  SELECT d.typname AS name, format_type(d.typbasetype, d.typtypmod) AS base_type,
         obj_description(d.oid) AS comment,
         string_agg(con.conname || ' ' || pg_get_constraintdef(con.oid), ' AND ') AS constraints
    FROM pg_type d
    JOIN pg_namespace n ON n.oid = d.typnamespace AND n.nspname = 'public'
    LEFT JOIN pg_constraint con ON con.contypid = d.oid
   WHERE d.typtype = 'd'
   GROUP BY d.typname, d.oid, d.typbasetype, d.typtypmod
   ORDER BY d.typname`);

const views = await q(`
  SELECT viewname AS name, definition
    FROM pg_views WHERE schemaname = 'public' ORDER BY viewname`);

// 含功能号的注释清单（复核用）
const codeRe = /M\d{1,2}(-\d{1,2}(-\d{1,2})?)?/;
const flagged = [
  ...tables.filter((r) => r.comment && codeRe.test(r.comment)).map((r) => `TABLE ${r.name}: ${r.comment}`),
  ...columns.filter((r) => r.comment && codeRe.test(r.comment)).map((r) => `COLUMN ${r.table_name}.${r.name}: ${r.comment}`),
];

writeFileSync(
  new URL('./schema_dump.json', import.meta.url),
  JSON.stringify({ dbinfo, generatedAt: new Date().toISOString(), tables, columns, fks, checks, uniqs, indexes, triggers, enums, domains, views }, null, 2),
  'utf8',
);
writeFileSync(new URL('./comments_with_codes.txt', import.meta.url), flagged.join('\n') + '\n', 'utf8');
console.log(
  `tables=${tables.length} columns=${columns.length} fks=${fks.length} checks=${checks.length} ` +
    `uniq_pk=${uniqs.length} indexes=${indexes.length} triggers=${triggers.length} enums=${enums.length} ` +
    `domains=${domains.length} views=${views.length} flagged_comments=${flagged.length} ` +
    `identity_cols=${columns.filter((c) => c.is_identity).length} pk_cols=${columns.filter((c) => c.is_pk).length} db=${dbinfo[0]?.db}`,
);
await ownerPool.end();

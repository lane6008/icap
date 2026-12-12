// 字段注释落库自查（纯 Node + pg，不依赖 psql）。
// 用途：迁移 0021–0028 跑完后，直接看每张表的列注释覆盖率与合计；有缺口就 exit(1)。
// 运行：node packages/db/sql/check_comments.mjs   （或在仓库根双击 apply_comments.cmd）
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import pg from 'pg';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..', '..');

for (const p of [join(root, '.env'), join(process.cwd(), '.env')]) {
  let raw;
  try {
    raw = readFileSync(p, 'utf8');
  } catch {
    continue;
  }
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1] ?? '';
    let val = (m[2] ?? '').trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
  break;
}

const connStr =
  process.env.DATABASE_URL_OWNER ??
  `postgresql://${process.env.PGSQL_USER ?? 'postgres'}:${process.env.PGSQL_PASSWORD ?? ''}@${
    process.env.PGSQL_HOST ?? '127.0.0.1'
  }:${process.env.PGSQL_PORT ?? '5432'}/${process.env.PGSQL_DATABASE ?? 'ICAP_pg'}`);

const PER_TABLE = `
SELECT c.relname AS tbl,
       (SELECT count(*) FROM pg_attribute a
         WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS cols,
       (SELECT count(*) FROM pg_description d
         WHERE d.objoid = c.oid AND d.classoid = 'pg_class'::regclass AND d.objsubid > 0) AS commented,
       (obj_description(c.oid, 'pg_class') IS NOT NULL) AS tbl_comment
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m')
 ORDER BY 1`;

const MISSING = `
SELECT c.relname AS tbl, a.attname AS col
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  LEFT JOIN pg_description d
         ON d.objoid = c.oid AND d.classoid = 'pg_class'::regclass AND d.objsubid = a.attnum
 WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m')
   AND d.description IS NULL AND c.relname NOT IN ('person','department')
 ORDER BY 1, 2`;

const APPLIED = `SELECT version FROM icap_schema_migrations ORDER BY version`;

const client = new pg.Client({ connectionString: connStr });
try {
  await client.connect();
} catch (e) {
  console.error('连库失败：', e.message);
  console.error('确认 .env 的 PGSQL_* 指向 ICAP_pg，且 PostgreSQL 服务在跑。');
  process.exit(2);
}

let gaps = 0;
try {
  const mig = await client.query(APPLIED);
  const versions = mig.rows.map((r) => r.version);
  const commentMigrations = versions.filter((v) => /^002[1-8]_comments/.test(v));
  console.log(`迁移记账：共 ${versions.length} 条，最新 ${versions.at(-1) ?? '(无)'}`);
  console.log(`注释迁移 0021–0028 已应用：${commentMigrations.length} / 8`);
  if (commentMigrations.length < 8) {
    console.log('  → 缺：' + ['0021','0022','0023','0024','0025','0026','0027','0028']
      .filter((p) => !commentMigrations.some((v) => v.startsWith(p))).join(', '));
  }
  console.log();

  const { rows } = await client.query(PER_TABLE);
  console.log('表名'.padEnd(24) + '列数'.padStart(6) + '已注释'.padStart(8) + '表注释'.padStart(9));
  for (const r of rows) {
    const flag = r.tbl_comment ? '有' : '缺';
    const short = Number(r.commented) < Number(r.cols) ? `  ← 缺 ${Number(r.cols) - Number(r.commented)} 列` : '';
    console.log(String(r.tbl).padEnd(24) + String(r.cols).padStart(6) + String(r.commented).padStart(8) + flag.padStart(9) + short);
    if (!r.tbl_comment) gaps++;
    gaps += Math.max(0, Number(r.cols) - Number(r.commented));
  }
  console.log();

  const miss = await client.query(MISSING);
  if (miss.rows.length === 0) {
    console.log('缺注释明细：无（person / department 为外部 HR 主数据，按约定排除）');
  } else {
    console.log(`缺注释明细（${miss.rows.length} 列，前 60 条）：`);
    console.log('  ' + miss.rows.slice(0, 60).map((r) => `${r.tbl}.${r.col}`).join('\n  '));
  }
  const total = rows.reduce((s, r) => s + Number(r.commented), 0);
  console.log();
  console.log(`合计：列注释 ${total} 条，缺口 ${gaps} 处`);
  console.log(gaps === 0 ? '结论：字段注释已全部落库。' : '结论：仍有缺口，见上方明细。');
  process.exitCode = gaps === 0 ? 0 : 1;
} finally {
  await client.end();
}

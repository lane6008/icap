// 迁移执行器：按文件名顺序应用 migrations/*.sql，记录版本，事务内执行，失败回滚。
// 运行身份应为属主（DATABASE_URL_OWNER）。expand-contract：迁移须向后兼容。
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import pg from 'pg';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, '..', 'migrations');

// 仓库根 .env 里没有 dotenv 依赖，这里做最小加载：只补缺失的键，不覆盖命令行已有的环境变量，
// 因此 CI/生产显式注入的 DATABASE_URL_OWNER 优先生效。
function loadDotEnv(candidates: string[]): void {
  for (const p of candidates) {
    let raw: string;
    try {
      raw = readFileSync(p, 'utf8');
    } catch {
      continue;
    }
    for (const line of raw.split(/\r?\n/)) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      const key = m?.[1];
      const first = m?.[2];
      if (key === undefined || first === undefined) continue;
      let val = first.trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = val;
    }
    return;
  }
}
loadDotEnv([join(__dirname, '..', '..', '..', '.env'), join(process.cwd(), '.env')]);

const connStr =
  process.env.DATABASE_URL_OWNER ??
  `postgresql://${process.env.PGSQL_USER ?? 'postgres'}:${process.env.PGSQL_PASSWORD ?? ''}@${
    process.env.PGSQL_HOST ?? '127.0.0.1'
  }:${process.env.PGSQL_PORT ?? '5432'}/${process.env.PGSQL_DATABASE ?? 'ICAP_pg'}`;

async function main() {
  const client = new pg.Client({ connectionString: connStr });
  await client.connect();
  try {
    await client.query(
      `CREATE TABLE IF NOT EXISTS icap_schema_migrations (
         version text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );
    const { rows } = await client.query('SELECT version FROM icap_schema_migrations');
    const applied = new Set(rows.map((r) => r.version as string));

    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    // 可选 --only=0021,0022 ：只应用版本号前缀匹配的文件（用于补跑某一段迁移）。
    const onlyArg = process.argv.find((a) => a.startsWith('--only='));
    const prefixes = onlyArg
      ? onlyArg.slice('--only='.length).split(',').map((s) => s.trim()).filter(Boolean)
      : [];

    for (const f of files) {
      const version = f.replace(/\.sql$/, '');
      if (prefixes.length > 0 && !prefixes.some((pre) => version.startsWith(pre))) continue;
      if (applied.has(version)) {
        console.log(`= skip  ${version} (已应用)`);
        continue;
      }
      const sql = readFileSync(join(MIGRATIONS_DIR, f), 'utf8');
      console.log(`> apply ${version} ...`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO icap_schema_migrations (version) VALUES ($1)', [version]);
        await client.query('COMMIT');
        console.log(`  done  ${version}`);
      } catch (err) {
        await client.query('ROLLBACK');
        console.error(`  FAIL  ${version}: ${(err as Error).message}`);
        throw err;
      }
    }
    console.log('迁移完成。');
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

#!/usr/bin/env node
// psql 包装器：从仓库根 .env 读取 PGSQL_* 注入 PG* 环境变量，并以短参数调用 psql。
// 存在意义：本机 PowerShell 把长命令行拆行后会触发 psql 的
// "Free space above the ring buffer" 错误（见 log/tasklog.md 第 18 条），
// 因此校验统一走本包装器，不在文档里手写一长串 psql 参数。
// 用法：node packages/db/sql/run_psql.mjs -f sql/verify.sql
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..', '..');

const env = { ...process.env };
try {
  for (const line of readFileSync(join(root, '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1];
    let val = (m[2] ?? '').trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (env[key] === undefined) env[key] = val;
  }
} catch {
  // .env 缺失时完全依赖调用方已导出的环境变量
}

env.PGPASSWORD = env.PGSQL_PASSWORD ?? '';
env.PGHOST = env.PGSQL_HOST ?? '127.0.0.1';
env.PGPORT = env.PGSQL_PORT ?? '5432';
env.PGUSER = env.PGSQL_USER ?? 'postgres';
env.PGDATABASE = env.PGSQL_DATABASE ?? 'ICAP_pg';
env.PGCLIENTENCODING = 'UTF8';
env.PGPAGER = 'off';

const extra = process.argv.slice(2);
const run = (prefix) => spawnSync('psql', [...prefix, ...extra], { stdio: 'inherit', env });

let res = run(['-X', '-P', 'pager=off']);
if (res.error || res.status !== 0) {
  res = run(['-X']); // 老版本 psql 不认 -P 时的回退
}
process.exit(res.status ?? 1);

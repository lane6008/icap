// 加载 .env 后运行 @icap/api 的 vitest（turbo 的非交互 shell 不带 DB 凭据，会误报 SASL 失败）。
// 运行：node .selftest/run_api_tests.mjs
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const r = spawnSync('pnpm', ['exec', 'vitest', 'run', '--reporter=dot'], {
  cwd: 'e:/0-Qoder/0-ICAP/apps/icap-api',
  env: process.env,
  stdio: 'inherit',
  shell: true,
});
process.exit(r.status ?? 1);

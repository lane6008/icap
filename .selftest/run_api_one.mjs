// 加载 .env 后跑 @icap/api 的 vitest（裸 shell/turbo 不带 DB 凭据会报 SASL: client password must be a string）。
// 全量：node .selftest/run_api_one.mjs
// 单文件：node .selftest/run_api_one.mjs src/triplegate/triplegate.service.test.ts
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const args = process.argv.slice(2);
const r = spawnSync('pnpm', ['exec', 'vitest', 'run', '--no-file-parallelism', ...args], {
  cwd: 'e:/0-Qoder/0-ICAP/apps/icap-api',
  env: process.env,
  stdio: 'inherit',
  shell: true,
});
process.exit(r.status ?? 1);

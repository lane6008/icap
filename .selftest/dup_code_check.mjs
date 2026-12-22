// 找出重编号后可能出现的「同一编号自重复」残句（如 M9-01 / M9-01）。
// 运行：node .selftest/dup_code_check.mjs
import { readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = 'e:/0-Qoder/0-ICAP';
function walk(dir, acc = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.turbo'].includes(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (/\.(ts|tsx|js|mjs|sql)$/.test(e.name)) acc.push(p);
  }
  return acc;
}
const dirs = [
  `${ROOT}/apps/web/src`,
  `${ROOT}/apps/icap-api/src`,
  `${ROOT}/apps/agent-core/src`,
  `${ROOT}/apps/crawler-worker/src`,
  `${ROOT}/packages/domain/src`,
  `${ROOT}/packages/contracts/src`,
];
// (?!-) 防止把 M3-04-01 的页前缀 M3-04 当作独立编号，与同页另一功能点 M3-04-05 误判为自重复。
const re = /\b(M\d{1,2}(?:-\d{1,2}){1,2})(?!-)\b([^M\n]{0,8})\b\1\b/g;
const out = [];
for (const d of dirs) {
  for (const f of walk(d)) {
    const t = readFileSync(f, 'utf8');
    t.split(/\r?\n/).forEach((line, i) => {
      for (const m of line.matchAll(re)) {
        out.push(`${f.replace(`${ROOT}/`, '')}:${i + 1}: ${line.trim().slice(0, 160)}`);
        break;
      }
    });
  }
}
writeFileSync(`${ROOT}/.selftest/dup_code_check.out.txt`, out.join('\n') + '\n', 'utf8');
console.log(`dups=${out.length} -> .selftest/dup_code_check.out.txt`);

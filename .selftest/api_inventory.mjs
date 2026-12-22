// 汇总后端真实 API 面与权限事实，供 SDD 撰写（以控制器源码为唯一事实来源）。
// 运行：node .selftest/api_inventory.mjs
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = 'e:/0-Qoder/0-ICAP';
const API = `${ROOT}/apps/icap-api/src`;

function walk(dir, acc = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) walk(join(dir, e.name), acc);
    else if (e.name.endsWith('.controller.ts')) acc.push(join(dir, e.name));
  }
  return acc;
}

const lines = [];
const controllers = [];
for (const f of walk(API).sort()) {
  const t = readFileSync(f, 'utf8');
  const prefix = /@Controller\(\s*(?:'([^']*)')?\s*\)/.exec(t)?.[1] ?? '';
  const cls = /export class (\w+)/.exec(t)?.[1] ?? '';
  const routes = [];
  // 逐个装饰器块：向上找最近的 @Get/@Post/... 与 @RequireCapability / @UseGuards
  const re = /@(Get|Post|Patch|Delete|Put)\(\s*(?:'([^']*)')?\s*\)([\s\S]{0,400}?)\n\s*(?:async\s+)?(\w+)\s*\(/g;
  for (const m of t.matchAll(re)) {
    const between = m[3];
    const caps = [
      ...new Set(
        [...between.matchAll(/capability:\s*'([^']+)'|RequireCapability\(\s*'([^']+)'/g)].map((c) => c[1] || c[2]),
      ),
    ];
    routes.push({
      method: m[1].toUpperCase(),
      path: `/${[prefix, m[2] ?? ''].filter(Boolean).join('/')}`,
      fn: m[4],
      cap: caps,
    });
  }
  controllers.push({ file: f.replace(`${ROOT}/`, ''), cls, prefix, routes });
  lines.push(`\n### ${cls}  (文件 ${f.replace(`${ROOT}/`, '')}，前缀 /${prefix})`);
  for (const r of routes) lines.push(`- ${r.method} ${r.path}  → ${r.fn}${r.cap.length ? `  [cap: ${r.cap.join(', ')}]` : ''}`);
}

const allRoutes = controllers.flatMap((c) => c.routes);
writeFileSync(`${ROOT}/.selftest/api_inventory.out.txt`, lines.join('\n') + '\n', 'utf8');
console.log(`controllers=${controllers.length} routes=${allRoutes.length} -> .selftest/api_inventory.out.txt`);

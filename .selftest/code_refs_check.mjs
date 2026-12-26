// 校验源码/文档中出现的 M<n>[-<p>[-<f>]] 编号是否都在 menu.ts 的现行合法集合内（11 模块/64 页/228 功能点）。
// 运行：node .selftest/code_refs_check.mjs [--docs]
// 口径：编号事实源 = apps/web/src/nav/menu.ts（一级 modules 顺序 / 二级 items 顺序 / 三级 features 顺序）。
//       文档侧 PDP V1.1 依用户决定保留历史编号列入 LEGACY_DOCS；PRD V3.0 / SDD V3.0 正文已全量换算现行编号（跳过修订记录/编号口径对照小节）。
import { readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = 'e:/0-Qoder/0-ICAP';
const withDocs = process.argv.includes('--docs');
const mt = readFileSync(`${ROOT}/apps/web/src/nav/menu.ts`, 'utf8');

// 合法集合：一级模块号 + 二级页面号 + 三级功能点号
const modKeys = [...mt.matchAll(/^\s{4}key:\s*'(M\d+)'/gm)].map((m) => m[1]);
const leafCodes = [...mt.matchAll(/code:\s*'(M\d+-\d+)'/g)].map((m) => m[1]);
const featCodes = [...mt.matchAll(/code:\s*'(M\d+-\d+-\d+)'/g)].map((m) => m[1]);
const valid = new Set([...modKeys, ...leafCodes, ...featCodes]);

function walk(dir, acc = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name === '.turbo' || e.name === '归档文件') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (/\.(ts|tsx|js|mjs|sql|md)$/.test(e.name)) acc.push(p);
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
  `${ROOT}/packages/db/sql`,
];
// 历史迁移里的旧编号故意不回改（演进证据）：只校当前对齐迁移 0087（取消 M6-07 并入 M6-06）起。
// 上一轮对齐迁移 0077~0086 仍含 M6-10 / M9-11 等当时合法、现有无效的旧编号，属历史事实，不入合法性判定。
const migFiles = readdirSync(`${ROOT}/packages/db/migrations`)
  .filter((f) => /^00(8[7-9]|9\d)/u.test(f))
  .map((f) => `${ROOT}/packages/db/migrations/${f}`);
// 保留历史编号的文档（PDP V1.1 正文原样保留历史编号，归档文件已在 walk 中跳过）→ 不判合法性
const LEGACY_DOCS =
  /(ICAP_PRD_V1\.5|ICAP_PRD_V2\.1|ICAP_PDP_V1\.0|ICAP_PDP_V1\.1|ICAP_SDD_V2\.0|ICAP_UTM_V2\.0|新加坡采集审核与跨境摆渡详解_V1\.0)\.md$/;
if (withDocs) dirs.push(`${ROOT}/docs`);

const hits = new Map();
const allFiles = [...dirs.filter((d) => statSync(d).isDirectory()).flatMap((d) => walk(d)), ...migFiles];
for (const f of allFiles) {
  if (!statSync(f).isFile()) continue;
  if (!/\.(ts|tsx|js|mjs|sql|md)$/.test(f)) continue;
  if (f.replace(/\\/g, '/').endsWith('nav/menu.ts')) continue; // 编号事实源本身不判
  if (LEGACY_DOCS.test(f)) continue;
  const raw = readFileSync(f, 'utf8');
  // 行内标记 `code-refs:allow-legacy`：该行按旧串精确匹配改写数据（WHERE LIKE '%旧号%'），旧号必须原样写出，不参与合法性判定。
  let inHistSection = false;
  // 退役编号溯源说明行（如「原 M9-11 迁入」「曾在 M6-06…并入 M6-10 台账」）属历史事实留痕，非现行编号错配
  const HIST_REF = /(原\s*`?M9-11|曾在\s*M\d+-\d+.*并入\s*M\d+-\d+|migration 0087 编号换算)/;
  const t = raw.split('\n').filter((l) => {
    if (l.includes('code-refs:allow-legacy') || HIST_REF.test(l)) return false;
    if (/^#{1,4}\s+/.test(l)) inHistSection = /^#{2,4}\s+.*(修订记录|版本记录|编号口径对照)/.test(l);
    return !inHistSection;
  }).join('\n');
  for (const m of t.matchAll(/\bM(\d{1,2})(?:-(\d{1,2})(?:-(\d{1,2}))?)?\b/g)) {
    const tok = m[0];
    if (!valid.has(tok)) {
      if (!hits.has(tok)) hits.set(tok, []);
      hits.get(tok).push(`${f.replace(`${ROOT}/`, '')}`);
    }
  }
}
const lines = [
  `合法编号 ${valid.size} 个：一级 ${modKeys.length}（${modKeys.join(',')}）二级 ${leafCodes.length} 三级 ${featCodes.length}`,
  `扫描文件 ${allFiles.length} 个（docs=${withDocs ? 'on' : 'off'}，留档文档 ${LEGACY_DOCS.source} 除外）`,
  '',
  `非法/越界编号 ${hits.size} 种：`,
];
for (const [tok, files] of [...hits].sort((a, b) => b[1].length - a[1].length)) {
  lines.push(`! ${tok}  出现 ${files.length} 处  例：${[...new Set(files)].slice(0, 4).join(' | ')}`);
}
writeFileSync(`${ROOT}/.selftest/code_refs_check.out.txt`, lines.join('\n') + '\n', 'utf8');
console.log(`valid=${valid.size} illegal=${hits.size} -> .selftest/code_refs_check.out.txt`);

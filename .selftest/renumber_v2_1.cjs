// M6 二级/三级编号顺延换算器（V2.0 → V2.1）
// 背景：V2.0 的 M6 编号与菜单数组顺序不一致（线索等级占 M6-06 却排第 3）。V2.1 一律按数组序连续：
//   M6-06 线索等级 → M6-03 / M6-03 背调规则 → M6-04 / M6-04 分派规则 → M6-05 / M6-05 超时规则 → M6-06
// 用法：
//   node .selftest/renumber_v2_1.cjs --scope=code   [--apply]   源码与库脚本
//   node .selftest/renumber_v2_1.cjs --scope=docs   [--apply]   仅 SDD / UTM（PRD/PDP 保留 V1.4 旧编号，见 SDD §3.3）
//   报告恒写 .selftest/renumber_v2_1_report.txt
const fs = require('node:fs');
const path = require('node:path');

const ROOT = 'e:/0-Qoder/0-ICAP';
const APPLY = process.argv.includes('--apply');
const scopeArg = process.argv.find((a) => a.startsWith('--scope='));
const SCOPE = scopeArg ? scopeArg.split('=')[1] : 'code';

// 置换表（一次性同时映射，避免链式串号）
const LEAF = { 'M6-06': 'M6-03', 'M6-03': 'M6-04', 'M6-04': 'M6-05', 'M6-05': 'M6-06' };

// 不参与换算的文件：
//  - menu.ts：编号事实源，已手工按数组序改好
//  - 本脚本、0057 时代的编号映射工具与其产物：内含 V1.4→V2.0 映射表，改写即破坏历史口径
const EXCLUDE_FILES = new Set([
  'apps/web/src/nav/menu.ts',
  '.selftest/renumber_v2_1.cjs',
  '.selftest/gen_comment_renumber.mjs',
  '.selftest/comment_renumber.sql',
  '.selftest/code_strip_ui.mjs',
].map((p) => path.join(ROOT, p)));
// 历史迁移不回改（含 0057 自身的 V2.0 编号定义），编号变更由新迁移承载
const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', '.git', 'migrations', '归档文件', '参考资源']);
const EXT = /\.(ts|tsx|js|mjs|cjs|sql|md)$/;

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(p, acc);
    } else if (EXT.test(e.name) && !EXCLUDE_FILES.has(p)) acc.push(p);
  }
  return acc;
}

const CODE_ROOTS = ['apps', 'packages', 'scripts', '.selftest'];
const DOC_FILES = ['docs/ICAP_SDD_V2.0.md', 'docs/ICAP_UTM_V2.0.md'];
const files =
  SCOPE === 'docs'
    ? DOC_FILES.map((p) => path.join(ROOT, p)).filter((p) => fs.existsSync(p))
    : CODE_ROOTS.map((d) => path.join(ROOT, d)).filter((d) => fs.existsSync(d)).flatMap((d) => walk(d));

const report = [`SCOPE=${SCOPE}`, `FILES_SCANNED=${files.length}`];
const ambiguous = [];
// M6-06 历史上还兼指已退役的「事件委托」页（0071 并入 M6-10 台账），这些句于中的 M6-06 不能换算为 M6-03
const DELEG_RE = /事件委托|委托|受托|发件权限|send_auth|delegat/i;
let refs = 0;
let touched = 0;
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  if (!/\bM6-0[3-6]\b/.test(src)) continue;
  const lines = src.split(/\r?\n/);
  const changed = [];
  const next = lines.map((line, i) => {
    // 历史事实句（原 M6-06「事件委托」已并入 M6-10 等）不动：该编号在历史上另有所指
    if (/事件委托|已并入|已退役|原\s*M6-06/.test(line)) return line;
    if (/\bM6-06\b/.test(line) && DELEG_RE.test(line)) {
      ambiguous.push(`${path.relative(ROOT, f).replace(/\\/g, '/')}:${i + 1}  ${line.trim().slice(0, 170)}`);
      return line;
    }
    // 「M6-04/05 合并页」是 V1.4 时代的「分派 + 公私海」两页并指，不是 V2.0 的 分派/超时 两页，需人工改写
    if (/M6-04\s*[+/]\s*M6-0[45]/.test(line)) {
      ambiguous.push(`${path.relative(ROOT, f).replace(/\\/g, '/')}:${i + 1}  ${line.trim().slice(0, 170)}`);
      return line;
    }
    const out = line.replace(/\bM6-(0[3-6])(-\d{2})?\b/g, (m, leaf, feat) => {
      const np = LEAF['M6-' + leaf];
      if (!np) return m;
      refs++;
      return np + (feat ?? '');
    });
    if (out !== line) changed.push({ n: i + 1, before: line.trim().slice(0, 170), after: out.trim().slice(0, 170) });
    return out;
  });
  if (changed.length) {
    touched++;
    report.push('', `### ${path.relative(ROOT, f).replace(/\\/g, '/')}  (${changed.length} 行)`);
    for (const c of changed) report.push(`  L${c.n}\n    - ${c.before}\n    + ${c.after}`);
    if (APPLY) fs.writeFileSync(f, next.join('\n'), 'utf8');
  }
}
report.unshift(`MODE=${APPLY ? 'APPLY' : 'DRY-RUN'}  files=${touched}  refs=${refs}`);
report.push('', `── 存疑未换算（需人工判读） ${ambiguous.length} 行 ──`, ...ambiguous);
fs.writeFileSync(path.join(ROOT, '.selftest/renumber_v2_1_report.txt'), report.join('\n'), 'utf8');
console.log(APPLY ? 'applied' : 'dry-run', SCOPE, 'files=', touched, 'refs=', refs);

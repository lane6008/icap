// 路由静态核对：把前端 specs 声明的每个（method, path）与后端 Nest 控制器实际注册的路由做一一比对，
// 报出「前端声明了、后端没有」的真实 404（零副作用，不发任何写请求）。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const SPEC_DIR = 'e:/0-Qoder/0-ICAP/apps/web/src/nav/specs';
const API_DIR = 'e:/0-Qoder/0-ICAP/apps/icap-api/src';
const OUT = 'e:/0-Qoder/0-ICAP/.selftest/routecheck.out.txt';

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(p, out);
    else if (/\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

/** 标出「代码字符」掩码：字符串与注释内的字符不计（hint 里常有花括号，会破坏括号配对）。 */
function codeMask(t) {
  const m = new Uint8Array(t.length);
  let i = 0;
  let quote = null;
  let line = false;
  let block = false;
  while (i < t.length) {
    const c = t[i];
    const n = t[i + 1];
    if (quote) {
      if (c === '\\') { i += 2; continue; }
      if (c === quote) quote = null;
      i++;
      continue;
    }
    if (line) {
      if (c === '\n') line = false;
      i++;
      continue;
    }
    if (block) {
      if (c === '*' && n === '/') { block = false; i += 2; continue; }
      i++;
      continue;
    }
    if (c === '/' && n === '/') { line = true; i += 2; continue; }
    if (c === '/' && n === '*') { block = true; i += 2; continue; }
    if (c === "'" || c === '"' || c === '`') { quote = c; i++; continue; }
    m[i] = 1;
    i++;
  }
  return m;
}

/** 取 path 所在对象字面量的文本（path 之前最近的代码 { 起，括号平衡到收尾 }）。 */
function objectText(t, m, idx) {
  let open = -1;
  for (let i = idx; i >= 0; i--) {
    if (m[i] && t[i] === '{') { open = i; break; }
  }
  let depth = 0;
  for (let i = open; i < t.length; i++) {
    if (!m[i]) continue;
    if (t[i] === '{') depth++;
    else if (t[i] === '}') {
      depth--;
      if (depth === 0) return { open, text: t.slice(open, i + 1) };
    }
  }
  return { open, text: t.slice(open) };
}

/**
 * spec 侧 method 判定：
 *   1. path 之前显式写了 method → 采用；
 *   2. 对象是列表 / 只读面板（含 columns / rowActions / needsId / idLabel）→ GET，忽略其行操作里的 method；
 *   3. 其余为操作型对象 → 对象内显式 method（可能写在 path 之后）→ 采用，否则 POST。
 *      写动作标志含 direct 家族（OpsPage runDirect 里 method 默认 'POST'）。
 */
function methodOf(objText, before) {
  const bm = /method:\s*'(POST|PATCH|DELETE|PUT)'/.exec(before);
  if (bm) return bm[1];
  if (/\bcolumns\s*:|\browActions\s*:|\bneedsId\s*:|\bidLabel\s*:/.test(objText)) return 'GET';
  const m = /method:\s*'(POST|PATCH|DELETE|PUT)'/.exec(objText);
  if (m) return m[1];
  return /submitText|fields:|confirm:|danger:|\bdirect\w*\s*:|rowIdKey|bodyField/.test(objText) ? 'POST' : 'GET';
}

const specs = [];
for (const f of walk(SPEC_DIR)) {
  const t = readFileSync(f, 'utf8');
  const m = codeMask(t);
  for (const mm of t.matchAll(/path:\s*'([^']+)'/g)) {
    const { open, text } = objectText(t, m, mm.index);
    // path 之前若还有代码 { ，说明最近的 { 不是本对象（字符串内的花括号不计）
    let nested = false;
    for (let i = open + 1; i < mm.index; i++) if (m[i] && t[i] === '{') { nested = true; break; }
    specs.push({
      file: f.split('/').pop(),
      path: mm[1],
      method: methodOf(text, t.slice(open, mm.index)),
      suspicious: nested,
    });
  }
}

const routes = [];
for (const f of walk(API_DIR).filter((p) => p.endsWith('.controller.ts'))) {
  const t = readFileSync(f, 'utf8');
  const cm = /@Controller\(\s*(?:'([^']*)')?\s*\)/.exec(t);
  if (!cm) continue;
  const prefix = cm[1] ?? '';
  for (const m of t.matchAll(/@(Get|Post|Patch|Delete|Put)\(\s*(?:'([^']*)')?\s*\)/g)) {
    const sub = m[2] ?? '';
    routes.push({
      file: f.split('/').pop(),
      method: m[1].toUpperCase(),
      path: `/${[prefix, sub].filter(Boolean).join('/')}`,
    });
  }
}

const seg = (p) => p.split('/').filter(Boolean);
function hit(s, r) {
  if (s.method !== r.method) return false;
  const a = seg(s.path);
  const b = seg(r.path);
  if (a.length !== b.length) return false;
  return a.every((x, i) => x.startsWith(':') || b[i].startsWith(':') || x === b[i]);
}

const missing = specs.filter((s) => !routes.some((r) => hit(s, r)));
const suspicious = specs.filter((s) => s.suspicious);
const used = new Set(specs.map((s) => `${s.method} ${s.path}`));
const unused = routes.filter((r) => ![...used].some((u) => hit({ method: u.split(' ')[0], path: u.slice(u.indexOf(' ') + 1) }, r)));

const lines = [];
lines.push(`spec 声明接口 ${specs.length} 条；后端注册路由 ${routes.length} 条`);
lines.push(`\n=== 前端声明但后端无对应路由（真实 404）：${missing.length} ===`);
for (const s of missing) lines.push(`${s.method} ${s.path}   ← ${s.file}`);
lines.push(`\n=== method 判定存疑（path 前有嵌套对象）：${suspicious.length} ===`);
for (const s of suspicious) lines.push(`${s.method} ${s.path}   ← ${s.file}`);
lines.push(`\n=== 后端有、前端未使用（仅参考，非 404）：${unused.length} ===`);
for (const r of unused) lines.push(`${r.method} ${r.path}   ← ${r.file}`);
// M10/M11 专项：account.ts 全部声明逐条列出命中情况
const m910 = specs.filter((s) => s.file === 'account.ts');
lines.push(`\n=== M10/M11（account.ts）逐条核对：${m910.length} 条 ===`);
for (const s of m910) {
  const ok = routes.some((r) => hit(s, r));
  lines.push(`${ok ? 'OK  ' : 'MISS'} ${s.method} ${s.path}`);
}
writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');
console.log(`DONE specs=${specs.length} routes=${routes.length} missing=${missing.length} suspicious=${suspicious.length}`);

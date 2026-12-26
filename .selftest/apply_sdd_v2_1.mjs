// 由 apps/web/src/nav/menu.ts 导出「三级功能点全清单」markdown，替换文档中的 @@L3LIST@@ 占位符。
// 与页头功能点编号条、思维导图末级、数据字典「三级功能点」sheet 同源（编号事实源唯一）。
// 运行：node .selftest/apply_sdd_v2_1.mjs [目标md路径]
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.ICAP_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
const target = process.argv[2] ?? `${ROOT}/docs/ICAP_SDD_V3.0.md`;
const mt = readFileSync(`${ROOT}/apps/web/src/nav/menu.ts`, 'utf8');

// 解析：一级 key+title → 二级 code+title → 三级 code+title+status
const modStarts = [...mt.matchAll(/^\s{4}key:\s*'(M\d+)',\s*\n\s*title:\s*'([^']+)',/gm)].map((m) => ({
  key: m[1],
  title: m[2],
  idx: m.index,
}));
const modules = modStarts.map((p, i) => {
  const body = mt.slice(p.idx, i + 1 < modStarts.length ? modStarts[i + 1].idx : mt.length);
  const leafStarts = [...body.matchAll(/\bcode:\s*'(M\d+-\d+)',\s*title:\s*'([^']+)'/g)].map((m) => ({
    code: m[1],
    title: m[2],
    idx: m.index,
  }));
  const items = leafStarts.map((s, k) => {
    const seg = body.slice(s.idx, k + 1 < leafStarts.length ? leafStarts[k + 1].idx : body.length);
    const features = [...seg.matchAll(/\{\s*code:\s*'(M\d+-\d+-\d+)',\s*title:\s*'([^']+)',\s*status:\s*'(\w+)'\s*\}/g)].map(
      (f) => ({ code: f[1], title: f[2], status: f[3] }),
    );
    return { ...s, features };
  });
  return { ...p, items };
});

const pageCount = modules.reduce((s, m) => s + m.items.length, 0);
const featCount = modules.reduce((s, m) => s + m.items.reduce((x, i) => x + i.features.length, 0), 0);

const lines = [`> 统计：一级模块 ${modules.length} / 二级页面 ${pageCount} / 三级功能点 ${featCount}。\n`];
for (const m of modules) {
  lines.push(`#### ${m.key} ${m.title}\n`);
  for (const it of m.items) {
    if (!it.features.length) {
      lines.push(`- **${it.code} ${it.title}**：纯操作型页面，功能点收在页内弹窗与行内动作，不单列三级号。`);
      continue;
    }
    const feats = it.features
      .map((f) => `${f.code} ${f.title}${f.status === 'ready' ? '' : '（规划中）'}`)
      .join(' · ');
    lines.push(`- **${it.code} ${it.title}**（${it.features.length} 项）：${feats}`);
  }
  lines.push('');
}

let doc = readFileSync(target, 'utf8');
if (!doc.includes('@@L3LIST@@')) {
  console.error('@@L3LIST@@ 占位符不存在，未改动：', target);
  process.exit(1);
}
doc = doc.replace('@@L3LIST@@', lines.join('\n').trimEnd());
writeFileSync(target, doc, 'utf8');
console.log(`-> ${target}  注入 ${pageCount} 页 / ${featCount} 功能点`);

// 编号体检：按 MENU 数组实际顺序校验二级/三级编号是否连续，输出错位清单
// 运行：node .selftest/numbering_audit.mjs   →  .selftest/numbering_audit.txt
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const ROOT = 'e:/0-Qoder/0-ICAP';
const mt = readFileSync(`${ROOT}/apps/web/src/nav/menu.ts`, 'utf8');

// PAGE_SPECS 注册的叶子
const specKeys = new Set();
for (const f of readdirSync(`${ROOT}/apps/web/src/nav/specs`)) {
  const t = readFileSync(`${ROOT}/apps/web/src/nav/specs/${f}`, 'utf8');
  for (const m of t.matchAll(/^\s*'?(M\d+\/[a-z0-9-]+)'?\s*:/gm)) specKeys.add(m[1]);
}

const modPos = [];
for (const m of mt.matchAll(/^\s{4}key:\s*'(M\d+)',\s*\n\s*title:\s*'([^']+)',/gm)) {
  modPos.push({ key: m[1], title: m[2], idx: m.index });
}
const modules = modPos.map((p, i) => {
  const body = mt.slice(p.idx, i + 1 < modPos.length ? modPos[i + 1].idx : mt.length);
  const starts = [...body.matchAll(/code:\s*'(M\d+-\d+)'/g)].map((m) => ({ code: m[1], idx: m.index }));
  const items = starts.map((s, k) => {
    const seg = body.slice(s.idx, k + 1 < starts.length ? starts[k + 1].idx : body.length);
    const key = new RegExp("key:\\s*'([A-Za-z0-9_-]+)',\\s*code:\\s*'" + s.code + "'").exec(body)?.[1] ?? '';
    const title = /code:\s*'M\d+-\d+',\s*title:\s*'([^']+)'/.exec(seg)?.[1] ?? '';
    const render = /render:\s*'([a-z-]+)'/.exec(seg)?.[1] ?? '';
    const features = [...seg.matchAll(/code:\s*'(M\d+-\d+-\d+)'/g)].map((f) => f[1]);
    return { key, code: s.code, title, render, features };
  });
  return { ...p, items };
});

const out = [];
const hiddenCards = [];
let bad = 0;
modules.forEach((mod, mi) => {
  const want = mi + 1;
  const got = Number(mod.key.slice(1));
  out.push(`${mod.key} ${mod.title}${got !== want ? `  <== 一级错位 应为 M${want}` : ''}`);
  if (got !== want) bad++;
  mod.items.forEach((it, ii) => {
    const n = Number(it.code.split('-')[1]);
    const ok = n === ii + 1;
    if (!ok) bad++;
    const featNums = it.features.map((f) => Number(f.split('-')[2]));
    let featOk = featNums.every((v, k) => v === k + 1);
    if (!featOk) bad++;
    const mode = it.render ? 'render:' + it.render : specKeys.has(`${mod.key}/${it.key}`) ? 'spec' : 'cards';
    out.push(
      `  ${it.code} ${it.key} ${it.title} [pos=${ii + 1}${ok ? '' : ' <== 二级错位'}] mode=${mode} features=${it.features.length}${featOk ? '' : ' <== 三级错位 ' + featNums.join(',')}`,
    );
    if (mode !== 'cards') hiddenCards.push(`${it.code} (${mode}) features=${it.features.length}`);
  });
});
out.push('', `TOTAL 错位项 = ${bad}`, `TOTAL 二级页面 = ${modules.reduce((a, m) => a + m.items.length, 0)}`, `TOTAL 三级功能点 = ${modules.reduce((a, m) => a + m.items.reduce((b, i) => b + i.features.length, 0), 0)}`);
out.push('', '── 功能卡不渲染（三级编号当前不可见）的页面 ──', ...hiddenCards);
writeFileSync(`${ROOT}/.selftest/numbering_audit.txt`, out.join('\n'), 'utf8');
console.log('written', bad);

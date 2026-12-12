// 扫描导航/specs 中「会显示给用户」的文案串，列出含 ASCII 词的条目，供中文化核对。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = 'e:/0-Qoder/0-ICAP/apps/web/src/nav';
const KEYS = ['eyebrow', 'title', 'desc', 'label', 'note', 'hint', 'when', 'submitText', 'idLabel', 'optionLabels', 'text', 'placeholder', 'message', 'emptyText', 'resultTitle', 'confirm', 'okText', 'cancelText', 'content', 'tooltip', 'extra'];

const files = [];
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.ts')) files.push(p);
  }
};
walk(ROOT);

const re = new RegExp(`(?:^|[,{(\\s])(${KEYS.join('|')})\\s*:\\s*'((?:[^'\\\\]|\\\\.)*)'`, 'g');
const hits = [];
for (const f of files) {
  const lines = readFileSync(f, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    if (line.trimStart().startsWith('//')) return;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(line))) {
      const val = m[2];
      // 提取串内 ASCII 词
      const words = [...new Set((val.match(/[A-Za-z][A-Za-z0-9°%&/._+-]{1,}/g) ?? []))];
      if (words.length) hits.push({ file: path.basename(f), line: i + 1, key: m[1], val, words });
      // key 为 optionLabels 时还需看值
    }
  });
}
const out = hits.map((h) => `${h.file}:${h.line} [${h.key}] ${h.val}`);
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/txtcheck.out.txt', out.join('\n') + `\nTOTAL ${out.length}\n`, 'utf8');
console.log('written', out.length);

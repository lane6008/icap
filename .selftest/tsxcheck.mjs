// 扫描 tsx：含中文的展示文案里残留的非外贸英文词，供中文化核对。
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = 'e:/0-Qoder/0-ICAP/apps/web/src';
const files = [];
const walk = (d) => {
  for (const e of readdirSync(d)) {
    const p = path.join(d, e);
    if (statSync(p).isDirectory()) walk(p);
    else if (e.endsWith('.tsx')) files.push(p);
  }
};
walk(ROOT);

// 业务/外贸/单位/产品名白名单（大小写敏感）
const KEEP = new Set([
  'SLA', 'CBM', 'MOQ', 'FOB', 'CIF', 'CFR', 'EXW', 'FCA', 'PI', 'CI', 'BL', 'ETA', 'ETD', 'USD', 'EUR', 'RMB',
  'SKU', 'ICAP', 'WhatsApp', 'LCL', 'FCL', 'PDF', 'Excel', 'CSV', 'vCard', 'JSON', 'AI', 'OK', 'URL', 'P90',
  'O/A', 'D/A', 'T/T', 'L/C', 'SPF', 'DKIM', 'DMARC', 'RMA', 'PIA', 'P1', 'P2', 'P3', 'P4', 'M1', 'M2', 'M3',
  'M4', 'M5', 'M6', 'M7', 'M9', 'M10', 'M11', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'kg', 'cm', 'ml',
  'en', 'zh', 'm3',
]);
const CJK = /[\u4e00-\u9fff]/;
const WORD = /[A-Za-z][A-Za-z0-9/&'._-]*/g;

const hits = [];
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const lines = src.split(/\r?\n/);
  lines.forEach((line, i) => {
    const t = line.trim();
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('import')) return;
    // 只看待引号串与 JSX 文本
    const strs = [...line.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`\n]*)`/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    for (const s of strs) {
      if (!s || !CJK.test(s)) continue;
      const bad = [...new Set((s.match(WORD) ?? []))].filter((w) => !KEEP.has(w) && !/^M\d+$/.test(w) && !/^\d+$/.test(w));
      if (bad.length) hits.push(`${path.relative(ROOT, f)}:${i + 1}  ${bad.join(',')}  ⟵ ${s.slice(0, 90)}`);
    }
  });
}
const report = hits.join('\n') + `\nTOTAL ${hits.length}\n`;
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/tsxcheck.out.txt', report, 'utf8');
console.log('written', hits.length);

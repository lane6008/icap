// 扫描 tsx 的 JSX 文本节点（>中文 English<）里的非外贸英文。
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

const KEEP = new Set([
  'SLA', 'CBM', 'MOQ', 'FOB', 'CIF', 'CFR', 'EXW', 'PI', 'CI', 'BL', 'ETA', 'ETD', 'USD', 'SKU', 'ICAP',
  'WhatsApp', 'LCL', 'FCL', 'PDF', 'Excel', 'CSV', 'vCard', 'JSON', 'AI', 'OK', 'P90', 'O/A', 'D/A', 'T/T',
  'L/C', 'SPF', 'DKIM', 'DMARC', 'RMA', 'PIA', 'kg', 'cm', 'ml', 'en', 'zh',
]);
const CJK = /[\u4e00-\u9fff]/;
const WORD = /[A-Za-z][A-Za-z0-9/-]*/g;
const hits = [];
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  [...src.matchAll(/>([^<>{}\n]+)</g)].forEach((m, k) => {
    const s = m[1].trim();
    if (!s || !CJK.test(s)) return;
    const bad = [...new Set((s.match(WORD) ?? []))].filter((w) => !KEEP.has(w) && !/^M\d+$/.test(w) && !/^\d+$/.test(w));
    if (bad.length) {
      const line = src.slice(0, m.index).split(/\r?\n/).length;
      hits.push(`${path.relative(ROOT, f)}:${line}  ${bad.join(',')}  <= ${s.slice(0, 80)}`);
    }
    void k;
  });
}
const report = hits.join('\n') + `\nTOTAL ${hits.length}\n`;
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/jsxcheck.out.txt', report, 'utf8');
process.stdout.write(`written ${hits.length}\n`);

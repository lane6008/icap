// 扫描 labels.ts 里映射出的中文标签值本身是否还含非外贸英文词。
import { readFileSync, writeFileSync } from 'node:fs';
const F = 'e:/0-Qoder/0-ICAP/apps/web/src/pages/ops/labels.ts';
const src = readFileSync(F, 'utf8');
const KEEP = new Set([
  'SLA', 'CBM', 'MOQ', 'FOB', 'CIF', 'CFR', 'EXW', 'PI', 'CI', 'BL', 'ETA', 'ETD', 'USD', 'SKU', 'ICAP',
  'WhatsApp', 'LCL', 'FCL', 'PDF', 'Excel', 'CSV', 'vCard', 'AI', 'P90', 'O/A', 'D/A', 'T/T', 'L/C', 'SPF',
  'DKIM', 'DMARC', 'RMA', 'PIA', 'MIC', 'DLQ', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'M1', 'M2',
  'M3', 'M4', 'M5', 'M6', 'M7', 'M9', 'M10', 'M11', 'PSE', 'KRW', 'INR', 'BRL', 'RMB', 'pp', 'ml', 'kg', 'PII',
]);
const CJK = /[\u4e00-\u9fff]/;
const hits = [];
src.split(/\r?\n/).forEach((line, i) => {
  const t = line.trim();
  if (t.startsWith('//') || t.startsWith('*')) return;
  const m = t.match(/:\s*'([^']*)'/);
  if (!m) return;
  const v = m[1];
  if (!CJK.test(v)) return;
  const bad = [...new Set((v.match(/[A-Za-z][A-Za-z0-9/&.+-]*/g) ?? []))].filter((w) => !KEEP.has(w));
  if (bad.length) hits.push(`${i + 1}  ${bad.join(',')}  <= ${t.slice(0, 90)}`);
});
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/labelvals.out.txt', hits.join('\n') + `\nTOTAL ${hits.length}\n`, 'utf8');
console.log('written', hits.length);

// 找出 labels.ts 中对象字面量的重复键
import { readFileSync } from 'node:fs';
const lines = readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/pages/ops/labels.ts', 'utf8').split(/\r?\n/);
let objName = '';
const seen = new Map();
for (let i = 0; i < lines.length; i++) {
  const raw = lines[i];
  const top = /^export const (\w+)/.exec(raw);
  if (top) { objName = top[1]; seen.clear(); continue; }
  if (/^\};/.test(raw)) { objName = ''; seen.clear(); continue; }
  if (!objName) continue;
  let keys = [];
  if (objName === 'FIELD_VALUE_LABELS') {
    const m = /^  (?:'([^']+)'|([A-Za-z_$][\w$]*))\s*:/.exec(raw);
    if (m) keys = [m[1] ?? m[2]];
  } else if (objName === 'FIELD_LABELS' || objName === 'VALUE_LABELS') {
    keys = [...raw.matchAll(/(?:^|[\s{,])(?:'([^']+)'|([A-Za-z_$][\w$]*))\s*:/g)].map((h) => h[1] ?? h[2]);
  }
  for (const k of keys) {
    if (!k) continue;
    if (seen.has(k)) console.log(`${objName} 重复键 "${k}" 行${i + 1}（首次 ${seen.get(k)}）: ${raw.trim()}`);
    else seen.set(k, i + 1);
  }
}

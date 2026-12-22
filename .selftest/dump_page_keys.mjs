// 打印每个二级页面的 code / key / title（用于 SDD 页面表补行）
const fs = await import('node:fs').then((m) => m);
const ROOT = 'e:/0-Qoder/0-ICAP';
const lines = fs.readFileSync(`${ROOT}/apps/web/src/nav/menu.ts`, 'utf8').split(/\r?\n/);
const out = [];
let mod = '';
for (let i = 0; i < lines.length; i++) {
  const m1 = lines[i].match(/^\s{4}key:\s*'(M\d+)',/u);
  if (m1) mod = m1[1];
  const m2 = lines[i].match(/^\s{6}key:\s*'([^']+)',/u);
  if (m2) {
    let code = '';
    let title = '';
    for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) {
      if (!code) {
        const c = lines[j].match(/code:\s*'(M\d+-\d+)'/u);
        if (c) code = c[1];
      }
      if (!title) {
        const t = lines[j].match(/title:\s*'([^']+)'/u);
        if (t) title = t[1];
      }
      if (code && title) break;
    }
    out.push(`${code} | ${mod}/${m2[1]} | ${title}`);
  }
}
fs.writeFileSync(`${ROOT}/.selftest/page_keys.txt`, out.join('\n') + '\n', 'utf8');
console.log('pages=', out.length);

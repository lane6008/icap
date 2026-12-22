// 打印 V2.1 menu.ts 的编号骨架：一级模块 / 二级页面 / 三级功能点数量
const fs = require('node:fs');
const src = fs.readFileSync('e:/0-Qoder/0-ICAP/apps/web/src/nav/menu.ts', 'utf8');
const lines = src.split(/\r?\n/);
let leaf = null;
let n = 0;
const close = () => {
  if (leaf) console.log(`        ${leaf} features=${n}`);
  leaf = null;
  n = 0;
};
for (let i = 0; i < lines.length; i++) {
  const l = lines[i];
  let m = l.match(/^\s{4}key: '(M\d+)',/);
  if (m) {
    close();
    console.log(`== ${m[1]} ${(lines[i + 1].match(/title: '([^']*)'/) || [])[1] || ''}`);
    continue;
  }
  m = l.match(/^\s{8}code: '(M\d+-\d+)',/);
  if (m) {
    close();
    leaf = m[1];
    console.log(`    ${leaf} ${(lines[i + 1].match(/title: '([^']*)'/) || [])[1] || ''}`);
    continue;
  }
  if (l.match(/^\s{10}\{ code: 'M\d+-\d+-\d+',/)) n++;
}
close();

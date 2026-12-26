// 列出辅助文档中所有模块编号出现处（含行号与整行），供人工裁定换算范围
import { readFileSync, writeFileSync } from 'node:fs';
const ROOT = 'e:/0-Qoder/0-ICAP';
const FILES = [
  'docs/新加坡采集审核与跨境摆渡详解_V1.0.md',
  'docs/归档文件/工作台任务定义说明.md',
  'docs/询盘转化主流程8漏斗.md',
  'docs/compliance/PIA个人信息保护影响评估报告.md',
  'docs/compliance/出境字段最小化清单与法定路径结论.md',
  'docs/compliance/员工个人信息处理告知与同意.md',
  'docs/compliance/等保自评基线.md',
  'docs/compliance/README.md',
];
const O = [];
for (const f of FILES) {
  O.push(`\n########## ${f}`);
  const lines = readFileSync(`${ROOT}/${f}`, 'utf8').split(/\r?\n/);
  lines.forEach((l, i) => {
    if (/\bM\d+(?:-\d+){0,2}\b/.test(l)) O.push(`L${i + 1}  ${l.trim()}`);
  });
}
writeFileSync(`${ROOT}/.selftest/aux_codes.txt`, O.join('\n') + '\n', 'utf8');
console.log('lines=' + O.length);

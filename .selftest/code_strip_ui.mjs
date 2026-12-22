// 一次性改造脚本：清理页面可见文案里散落的模块编号（编号只保留在二级菜单顶部说明与三级页面说明两处开头）。
// 目标：BI 四张页的图表 note/hint 中的「PRD Mx-yy」引用、采集台账 disabledHint、分派页 note 中的「M6-04」。
import fs from 'node:fs';

const files = [
  'apps/web/src/pages/bi/BiFunnelPage.tsx',
  'apps/web/src/pages/bi/BiOperationsPage.tsx',
  'apps/web/src/pages/bi/BiOverviewPage.tsx',
  'apps/web/src/pages/bi/BiSalesPage.tsx',
  'apps/web/src/nav/specs/conversion.ts',
  'apps/web/src/nav/specs/shared.ts',
];

let total = 0;
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  let s = src;
  // 只处理带 PRD 前缀的引用（不会误伤文件头注释），括号内「，PRD Mx-yy」直接去掉
  s = s.replace(/，PRD M\d{1,2}(?:-\d{1,2})*/g, () => (total++, ''));
  s = s.replace(/（PRD M\d{1,2}(?:-\d{1,2})*）/g, () => (total++, ''));
  s = s.replace(/（PRD M\d{1,2}(?:-\d{1,2})*，/g, () => (total++, '（'));
  // 显式文案改写（跨页指引一律用中文名）
  const pairs = [
    ['见「规则设置 → 分派规则」（M6-04 已合并为一页）', '见「规则设置 → 分派规则」（两类规则已合并为一页）'],
    ['如需更正结论请到 M2-01 有效询盘列表', '如需更正结论请到「市场询盘 → 有效询盘列表」'],
    ['导出审批与水印（M4-03 二期项）', '导出审批与水印（二期项）'],
  ];
  for (const [a, b] of pairs) {
    if (s.includes(a)) {
      s = s.replace(a, b);
      total++;
    }
  }
  if (s !== src) fs.writeFileSync(f, s);
}
console.log(`replacements=${total}`);

// 复查：apps/web/src 内是否还有出现在字符串里的编号（排除 code/key 字段与注释行）
for (const f of files) {
  const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
  lines.forEach((l, i) => {
    if (/M\d{1,2}-\d/.test(l) && !/^\s*(\/\/|\*|\/\*)/.test(l) && !/^\s*(code|key):\s*'M/.test(l)) {
      console.log(`residue ${f}:${i + 1}: ${l.trim().slice(0, 90)}`);
    }
  });
}

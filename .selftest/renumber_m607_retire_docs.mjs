// M6-07（工作日历）取消并入 M6-06 后的文档侧编号换算（一次性脚本，已执行；重跑会再次位移，勿重复运行）。
// 口径同 .selftest/renumber_m607_retire.mjs：M6-07-* → M6-06-{02,01,05}、裸 M6-07 → M6-06、
// M6-08→M6-07、M6-09→M6-08、M6-10→M6-09；路由 /app/M6/calendar → /app/M6/sla-rule。
// 保留不改：版本记录表行（历史事实）、§3.2/§3.3 编号对照表行（描述旧版→新版映射）、
//           §3.4 与 §5.x 的 M6 清单/页面表行（随后由人工整块重写）。
// 用法：node .selftest/renumber_m607_retire_docs.mjs          # 预演，打印逐行 before/after
//       node .selftest/renumber_m607_retire_docs.mjs --write  # 实际写文件
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WRITE = process.argv.includes('--write');
// 注：V3.0 升版后 V2.2 SDD 与 V2.1 代码结构说明已移入 docs/归档文件/，此处改指归档路径，避免重跑时在 docs/ 根生成游离 V2.2 文件。
const FILES = ['docs/归档文件/ICAP_SDD_V2.2.md', 'docs/ICAP_UTM_V2.1.md', 'docs/归档文件/ICAP_项目代码结构说明V2.1.md'];

const PAGE = { '06': '06', '07': '06', '08': '07', '09': '08', 10: '09' };
const FEAT_FROM_07 = { '01': '02', '02': '01', '03': '05' };
function mapCode(page, feat) {
  if (page === '07') {
    if (!feat) return 'M6-06';
    return `M6-06-${FEAT_FROM_07[feat] ?? feat}`;
  }
  const np = PAGE[page];
  if (!np) return null;
  return feat ? `M6-${np}-${feat}` : `M6-${np}`;
}

// 保留行：历史映射表 / 版本记录 / 待人工重写的 M6 清单行
const PRESERVE = [
  /^\| V\d\.\d[a-z]? \| \d{4}-\d{2}-\d{2} \|/,
  /^\| M6 [^|]*\| M6-\d\d/,
  /^\| 规则设置 \| M6 \|/,
  /^\| M8-05 风控闸门/,
  /^\| 原「事件委托」页/,
  /^其他变化：二级页面数/,
  /^- \*\*M6-/,
  /^\| M6-\d\d \| `/,
  /^\| ~~（原「事件委托」页）~~/,
];

let files = 0;
let hits = 0;
for (const rel of FILES) {
  const f = join(ROOT, rel);
  const src = readFileSync(f, 'utf8');
  let n = 0;
  const out = src
    .split('\n')
    .map((line, i) => {
      if (PRESERVE.some((re) => re.test(line))) return line;
      let l = line.replace(/M6-(\d{2})(?:-(\d{2}))?/g, (m, page, feat) => {
        const r = mapCode(page, feat);
        if (r === null || r === m) return m;
        n += 1;
        return r;
      });
      if (/\/app\/M6\/calendar/.test(l)) {
        n += (l.match(/\/app\/M6\/calendar/g) ?? []).length;
        l = l.replace(/\/app\/M6\/calendar/g, '/app/M6/sla-rule');
      }
      if (l !== line) console.log(`${rel}:${i + 1}\n  - ${line.trim().slice(0, 120)}\n  + ${l.trim().slice(0, 120)}`);
      return l;
    })
    .join('\n');
  if (n > 0) {
    files += 1;
    hits += n;
    if (WRITE) writeFileSync(f, out, 'utf8');
  }
}
console.log(`${WRITE ? 'WRITTEN' : 'DRY'} files=${files} hits=${hits}`);

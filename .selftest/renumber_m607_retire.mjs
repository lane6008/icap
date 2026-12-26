// M6-07（工作日历）取消并入 M6-06 后的全站编号换算（一次性脚本，已执行；重跑会再次位移，勿重复运行）。
// 口径：
//  - M6-07-* 三个功能点按语义映射到 M6-06 的新功能点；裸 M6-07（指工作日历页）整体归 M6-06。
//  - M6-08 → M6-07、M6-09 → M6-08、M6-10 → M6-09（下游整体顺延）。
//  - 路由/规格键 M6/calendar → M6/sla-rule。
//  - 不回改：packages/db/migrations（历史迁移）、docs（变更历史行需人工逐条校正）。
// 用法：node .selftest/renumber_m607_retire.mjs           # 预演，只打清单
//       node .selftest/renumber_m607_retire.mjs --write   # 实际写文件
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname0(), '..');
function dirname0() {
  return fileURLToPath(new URL('.', import.meta.url));
}
const WRITE = process.argv.includes('--write');

/** 目录范围：live 代码 / 演示种子 / 自检脚本 / 部署脚本。 */
const SCAN_DIRS = ['apps/web/src', 'apps/icap-api/src', 'packages/domain/src', 'packages/db/sql', '.selftest', 'infra', 'scripts'];
const EXT = /\.(ts|tsx|js|mjs|cjs|sql|json|ps1|cmd|yml|yaml|css|html)$/;
/** 换算脚本自身与临时探测文件不参与改写。 */
const SKIP = [/renumber_m607_retire/, /(^|\/)tmp_/];
/**
 * 不回改的历史产物：
 *  - `.selftest/*.json`：由 dump_schema.mjs / dd_data.mjs 从实库再生成（跑迁移后重跑即可）；
 *  - 往轮一次性重编号 / 文档修正脚本与旧版导图生成器：里面的 M6-0x 是当时版本的事实，改写即篡改历史。
 */
const SKIP_HISTORY = [
  '.selftest/schema_dump.json',
  '.selftest/dd_aux.json',
  '.selftest/dd_truth.json',
  '.selftest/modal_form_scan_report.json',
  '.selftest/comment_renumber.sql',
  '.selftest/gen_comment_renumber.mjs',
  '.selftest/doc_renumber_v2_1.mjs',
  '.selftest/renumber_v2_1.cjs',
  '.selftest/apply_features_v2_1.cjs',
  '.selftest/fix_sdd_m6_para.cjs',
  '.selftest/fix_v2_1_followup.cjs',
  '.selftest/zhcopy.mjs',
  '.selftest/gen_mindmap_v2.mjs',
  '.selftest/gen_mindmap_v2_1.mjs',
];

// 页面号映射（一次成型，避免级联）
const PAGE = { '06': '06', '07': '06', '08': '07', '09': '08', 10: '09' };
// 原 M6-07 的三个功能点 → 新 M6-06 功能点
const FEAT_FROM_07 = { '01': '02', '02': '01', '03': '05' };

function mapCode(page, feat) {
  if (page === '07') {
    const np = '06';
    if (!feat) return `M6-${np}`;
    return `M6-${np}-${FEAT_FROM_07[feat] ?? feat}`;
  }
  const np = PAGE[page];
  if (!np) return null;
  return feat ? `M6-${np}-${feat}` : `M6-${np}`;
}

let files = 0;
let hits = 0;
const detail = [];
for (const dir of SCAN_DIRS) {
  const abs = join(ROOT, dir);
  let st;
  try {
    st = statSync(abs);
  } catch {
    continue;
  }
  const walk = (p) => {
    for (const e of readdirSync(p)) {
      const f = join(p, e);
      const relPath = relative(ROOT, f).replace(/\\/g, '/');
      if (statSync(f).isDirectory()) {
        walk(f);
        continue;
      }
      if (!EXT.test(e)) continue;
      if (SKIP.some((re) => re.test(relPath))) continue;
      if (SKIP_HISTORY.includes(relPath)) continue;
      const src = readFileSync(f, 'utf8');
      let n = 0;
      let out = src.replace(/M6-(\d{2})(?:-(\d{2}))?/g, (m, page, feat) => {
        const r = mapCode(page, feat);
        if (r === null || r === m) return m;
        n += 1;
        return r;
      });
      const before = out;
      out = out.replace(/\/app\/M6\/calendar/g, '/app/M6/sla-rule').replace(/(['"])M6\/calendar\1/g, '$1M6/sla-rule$1');
      if (out !== before) n += (before.match(/M6\/calendar/g) ?? []).length;
      if (n > 0) {
        files += 1;
        hits += n;
        detail.push(`${relPath} = ${n}`);
        if (WRITE) writeFileSync(f, out, 'utf8');
      }
    }
  };
  walk(abs);
}
console.log(`${WRITE ? 'WRITTEN' : 'DRY'} files=${files} hits=${hits}`);
detail.sort().forEach((d) => console.log(d));

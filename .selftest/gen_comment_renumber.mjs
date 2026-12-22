// 生成 0057 迁移的「库内注释刷新」段：读实库全部表/列注释 → 按 V2.0 编号映射改写 → 输出 COMMENT ON 语句。
// 运行：node .selftest/gen_comment_renumber.mjs > .selftest/comment_renumber.sql
import { readFileSync, writeFileSync } from 'node:fs';

for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

const ROT = { 8: '9', 9: '10', 10: '11', 11: '8' };
const C2 = {
  'M2-03': 'M2-02', 'M2-04': 'M2-03',
  'M3-02': 'M3-04', 'M3-03': 'M3-05', 'M3-04': 'M3-06', 'M3-05': 'M3-07', 'M3-06': 'M3-02',
  'M4-01': 'M4-02', 'M4-02': 'M4-03', 'M4-03': 'M4-04', 'M4-04': 'M4-05', 'M4-05': 'M4-06', 'M4-06': 'M4-05',
  'M6-05': 'M6-04', 'M6-06': 'M6-05', 'M6-07': 'M6-06', 'M6-08': 'M6-07', 'M6-09': 'M6-08', 'M6-10': 'M6-09',
  'M8-01': 'M9-01', 'M8-02': 'M9-01', 'M8-03': 'M9-02', 'M8-04': 'M9-03', 'M8-05': 'M6-08', 'M8-06': 'M9-05',
  'M8-07': 'M9-06', 'M8-08': 'M9-04', 'M8-09': 'M9-07', 'M8-10': 'M9-08', 'M8-11': 'M9-09',
  'M9-01': 'M10-01', 'M9-02': 'M10-02', 'M9-03': 'M10-02', 'M9-04': 'M11-03', 'M9-05': 'M9-09',
  'M10-01': 'M11-01', 'M10-02': 'M11-02', 'M10-03': 'M11-03', 'M10-04': 'M11-04',
  'M1-04': 'M8',
};
const C3 = {
  'M3-01-03': 'M3-03-01', 'M3-01-04': 'M3-01-03', 'M3-01-05': 'M3-01-04',
  'M3-02-01': 'M3-04-01', 'M3-02-02': 'M3-04-02', 'M3-02-03': 'M3-04-03', 'M3-02-04': 'M3-04-04',
  'M3-02-05': 'M3-04-05', 'M3-02-06': 'M3-04-06',
  'M3-03-01': 'M3-05-01', 'M3-03-02': 'M3-05-02', 'M3-03-03': 'M3-05-03', 'M3-03-06': 'M3-05-04', 'M3-03-07': 'M3-05-05',
  'M3-04-01': 'M3-06-01', 'M3-04-02': 'M3-06-02', 'M3-04-03': 'M3-06-03',
  'M3-05-01': 'M3-07-01', 'M3-05-02': 'M3-07-02', 'M3-05-03': 'M3-07-03',
  'M3-06-01': 'M3-02-01', 'M3-06-02': 'M3-02-02',
  'M8-01-01': 'M9-01-01', 'M8-03-01': 'M9-02-01', 'M8-04-01': 'M9-03-01', 'M8-05-01': 'M9-04-01',
  'M8-06-01': 'M9-05-01', 'M8-07-01': 'M9-06-01', 'M8-09-01': 'M9-07-01', 'M8-10-01': 'M9-08-01', 'M8-11-01': 'M9-09-01',
  'M9-01-01': 'M10-01-01', 'M9-02-01': 'M10-02-01', 'M9-03-01': 'M11-01-01', 'M9-04-01': 'M11-02-01', 'M9-05-01': 'M11-03-01',
  'M10-01-01': 'M11-01-01', 'M10-02-01': 'M11-02-01', 'M10-03-01': 'M11-03-01', 'M10-04-01': 'M11-04-01',
  'M11-01-01': 'M8-01-01', 'M11-01-02': 'M8-02-01', 'M11-01-03': 'M8-03-01', 'M11-01-04': 'M8-04-01',
  'M11-01-05': 'M8-05-01', 'M11-01-06': 'M8-08-01', 'M11-01-07': 'M8-06-01', 'M11-01-08': 'M8-07-01',
  'M11-01-10': 'M8-09-01', 'M11-01-11': 'M8-10-01',
  'M1-04-01': 'M8-01-01', 'M1-04-02': 'M8-02-01', 'M1-04-03': 'M8-03-01', 'M1-04-04': 'M8-04-01', 'M1-04-05': 'M8-05-01',
};
// 页面语义修正：库内注释里 M8-08 指「工作台任务定义」→ M9-04；M8-05 指「风控设置」→ M6-08（已在表内）
C3['M8-08-01'] = 'M9-04-01';

const RE =
  /\/app\/M(\d+)(\/[A-Za-z0-9_-]+)?|\bM\d{1,2}-\d{1,2}-\d{1,2}\b|\bM\d{1,2}-\d{1,2}\b|(?<![-–—\w])M(8|9|10|11)(?![-\d])/g;

function rewrite(text) {
  return String(text).replace(RE, (tok) => {
    if (tok.startsWith('/app/M')) {
      const m = /^\/app\/M(\d+)(\/.*)?$/.exec(tok);
      return `/app/M${ROT[m[1]] ?? m[1]}${m[2] ?? ''}`;
    }
    if (/^M\d{1,2}-\d{1,2}-\d{1,2}$/.test(tok)) return C3[tok] ?? tok;
    if (/^M\d{1,2}-\d{1,2}$/.test(tok)) return C2[tok] ?? tok;
    const m = /^M(8|9|10|11)$/.exec(tok);
    if (m) return `M${ROT[m[1]]}`;
    return tok;
  });
}

const q = async (sql) => (await ownerPool.query(sql)).rows;

const tables = await q(
  `SELECT c.relname AS t, obj_description(c.oid) AS d
     FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public'
    WHERE c.relkind='r' ORDER BY c.relname`,
);
const cols = await q(
  `SELECT c.relname AS t, a.attname AS col, col_description(a.attrelid, a.attnum) AS d
     FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid AND c.relkind='r'
     JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public'
    WHERE a.attnum>0 AND NOT a.attisdropped AND col_description(a.attrelid,a.attnum) IS NOT NULL
    ORDER BY c.relname, a.attnum`,
);

const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
const out = [];
out.push('-- 4) 库内注释（表/列）功能号刷新：按 V2.0 映射重发 COMMENT ON（由 .selftest/gen_comment_renumber.mjs 从实库现有注释生成）。');
let n = 0;
for (const r of tables) {
  if (!r.d) continue;
  const nd = rewrite(r.d);
  if (nd === r.d) continue;
  out.push(`COMMENT ON TABLE ${r.t} IS ${lit(nd)};`);
  n++;
}
for (const r of cols) {
  const nd = rewrite(r.d);
  if (nd === r.d) continue;
  out.push(`COMMENT ON COLUMN ${r.t}.${r.col} IS ${lit(nd)};`);
  n++;
}
out.push(`-- 共刷新 ${n} 条注释`);
writeFileSync(new URL('./comment_renumber.sql', import.meta.url), out.join('\n') + '\n', 'utf8');
console.log(`generated ${n} statements -> .selftest/comment_renumber.sql`);
await ownerPool.end();

// 生成 0087 迁移的「库内注释刷新」段：读实库全部表/列注释 → 按 M6 取消「工作日历」独立页后的编号映射改写 → 输出 COMMENT ON 语句。
// 映射：M6-07 → M6-06（页面归并）；M6-08→M6-07、M6-09→M6-08、M6-10→M6-09（下游整体顺延）；
//       M6-07-01→M6-06-02（每周工作日）、M6-07-02→M6-06-01（节假日标定）、M6-07-03→M6-06-05（日历列表）、M6-10-01/02→M6-09-01。
// 运行：node --env-file=.env .selftest/gen_comment_0087.mjs   → 打印 COMMENT ON 语句（人工粘贴进 0087 迁移）
import { ownerPool } from 'file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js';

const C2 = { 'M6-07': 'M6-06', 'M6-08': 'M6-07', 'M6-09': 'M6-08', 'M6-10': 'M6-09' };
const C3 = {
  'M6-07-01': 'M6-06-02',
  'M6-07-02': 'M6-06-01',
  'M6-07-03': 'M6-06-05',
  'M6-10-01': 'M6-09-01',
  'M6-10-02': 'M6-09-01',
};
const RE = /\bM6-\d{1,2}-\d{1,2}\b|\bM6-\d{1,2}\b/g;
const rewrite = (t) => String(t).replace(RE, (tok) => C3[tok] ?? C2[tok] ?? tok);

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
let n = 0;
for (const r of tables) {
  if (!r.d) continue;
  const nd = rewrite(r.d);
  if (nd === r.d) continue;
  console.log(`COMMENT ON TABLE ${r.t} IS\n  ${lit(nd)};`);
  n++;
}
for (const r of cols) {
  const nd = rewrite(r.d);
  if (nd === r.d) continue;
  console.log(`COMMENT ON COLUMN ${r.t}.${r.col} IS\n  ${lit(nd)};`);
  n++;
}
console.log(`-- 共 ${n} 条`);
await ownerPool.end();

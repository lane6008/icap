// 从 schema_dump.json 生成表清单摘要（供 SDD 数据模型章节与 DD 分页核对）。
// 运行：node .selftest/table_inventory.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const d = JSON.parse(readFileSync(new URL('./schema_dump.json', import.meta.url), 'utf8'));
const out = [];
out.push(
  `tables=${d.tables.length} columns=${d.columns.length} fks=${d.fks.length} checks=${d.checks.length} uniqs=${d.uniqs.length} indexes=${d.indexes.length} triggers=${d.triggers.length}`,
);
out.push(`pk=${d.uniqs.filter((u) => u.definition.startsWith('PRIMARY KEY')).length} unique=${d.uniqs.filter((u) => !u.definition.startsWith('PRIMARY KEY')).length}`);
const count = {};
for (const c of d.columns) count[c.table_name] = (count[c.table_name] ?? 0) + 1;
let commented = 0;
for (const c of d.columns) if (c.comment) commented += 1;
out.push(`columns_with_comment=${commented}`);
out.push('');
for (const t of d.tables) {
  out.push(`${t.name}\t${count[t.name] ?? 0}\t${t.size}\t${(t.comment ?? '').replace(/\s+/g, ' ')}`);
}
writeFileSync(new URL('./table_inventory.out.txt', import.meta.url), out.join('\n') + '\n', 'utf8');
console.log(`tables=${d.tables.length}`);

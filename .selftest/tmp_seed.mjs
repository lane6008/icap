// 临时执行器：用 pg（属主连接）跑 packages/db/sql/demo_seed.sql。
// psql 元命令只有一处 \set demo_hash，这里做等价替换后整段提交（脚本自带 BEGIN/COMMIT）。
// 用完可删。
import { readFileSync, writeFileSync } from 'node:fs';

const envText = readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8');
for (const line of envText.split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
  if (m && !line.trim().startsWith('#')) process.env[m[1]] = m[2].trim();
}

let sql = readFileSync('e:/0-Qoder/0-ICAP/packages/db/sql/demo_seed.sql', 'utf8');
const setLine = /^\\set\s+demo_hash\s+'([^']*)'\s*$/m.exec(sql);
if (!setLine) throw new Error('未找到 \\set demo_hash');
const hash = setLine[1];
sql = sql.replace(/^\\set\s+demo_hash\s+'[^']*'\s*$/m, '');
sql = sql.replace(/:'demo_hash'/g, `'${hash}'`);
if (/^\\\w/m.test(sql)) throw new Error('仍有未处理的 psql 元命令');

const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const out = [];
try {
  const r = await ownerPool.query(sql);
  const rows = Array.isArray(r) ? r : [r];
  for (const x of rows) {
    if (x?.command) out.push(`${x.command} ${x.rowCount ?? ''}`);
    if (Array.isArray(x?.rows) && x.rows.length > 0) out.push(JSON.stringify(x.rows));
  }
  out.push('SEED_OK');
} catch (e) {
  out.push('SEED_FAIL: ' + (e?.message ?? String(e)));
  if (e?.position) out.push('position=' + e.position + ' near: ' + sql.slice(Math.max(0, e.position - 200), e.position + 200));
  throw e;
} finally {
  writeFileSync('e:/0-Qoder/0-ICAP/.selftest/tmp_seed.out.txt', out.join('\n') + '\n', 'utf8');
  await ownerPool.end();
}
console.log('done');

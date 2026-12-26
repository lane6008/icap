// 诊断 M6-09 添加会签 PI会签 法务缺失：看 PI会签 台账行 signer_person_ids、quotation_signer 各 function 启用行、candidates 候选池
import { readFileSync } from 'node:fs';
for (const line of readFileSync('e:/0-Qoder/0-ICAP/.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!m) continue;
  let v = (m[2] ?? '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (process.env[m[1]] === undefined) process.env[m[1]] = v;
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const ORG = 1;

const { rows: pi } = await ownerPool.query(
  `SELECT id, name, kind, enforcer_key, enabled, signer_person_ids FROM approval_item WHERE org_id=$1 AND enforcer_key='pi.countersign' AND deleted_at IS NULL`,
  [ORG],
);
console.log('== PI会签 台账行 ==');
console.log(JSON.stringify(pi, null, 2));

const { rows: qs } = await ownerPool.query(
  `SELECT id, "function", signer_kind, user_id, person_id, approval_item_id, signer_name, enabled FROM quotation_signer WHERE org_id=$1 AND deleted_at IS NULL ORDER BY "function", id`,
  [ORG],
);
console.log('\n== quotation_signer 全部行（按 function） ==');
for (const r of qs) console.log(`fn=${r.function} item=${r.approval_item_id} name=${r.signer_name} uid=${r.user_id} enabled=${r.enabled}`);
const byFn = {};
for (const r of qs) {
  if (r.enabled !== true) continue;
  byFn[r.function] = (byFn[r.function] ?? 0) + 1;
}
console.log('\n启用行按 function 计数:', JSON.stringify(byFn));

const { rows: cand } = await ownerPool.query(
  `SELECT DISTINCT p.id AS person_id, p.real_name, s."function"
     FROM quotation_signer s JOIN person p ON p.id=s.person_id
    WHERE s.org_id=$1 AND s.deleted_at IS NULL AND s.enabled=true AND s.person_id IS NOT NULL
    ORDER BY p.real_name`,
  [ORG],
);
console.log('\n== candidates 候选池（去重人员 + 其登记的 function） ==');
for (const r of cand) console.log(`person=${r.person_id} ${r.real_name} fn=${r.function}`);

await ownerPool.end();

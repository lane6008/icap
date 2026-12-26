// 查法务人员候选 + 总经理角色账号，确认 PI 四方 signers 是否有真实可选项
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

const { rows: gm } = await ownerPool.query(
  `SELECT u.id, u.username, u.display_name, u.person_id, ur.role_code FROM icap_user u
     JOIN icap_user_role ur ON ur.org_id=u.org_id AND ur.user_id=u.id
    WHERE u.org_id=$1 AND ur.role_code IN ('gm','owner') AND u.status='active' AND u.deleted_at IS NULL ORDER BY u.id`,
  [ORG],
);
console.log('== gm/owner 账号 ==');
for (const r of gm) console.log(`uid=${r.id} user=${r.username} disp=${r.display_name} person=${r.person_id} role=${r.role_code}`);

const { rows: legalDept } = await ownerPool.query(
  `SELECT p.id, p.real_name, d.name AS dept FROM person p LEFT JOIN department d ON d.id=p.dept_id
    WHERE (d.name LIKE '%法务%' OR d.name LIKE '%法律%') ORDER BY p.id`,
  [],
);
console.log('\n== 法务部门人员 ==');
for (const r of legalDept) console.log(`person=${r.id} ${r.real_name} dept=${r.dept}`);

const { rows: depts } = await ownerPool.query(`SELECT id, name FROM department ORDER BY id`, []);
console.log('\n== 全部部门 ==');
console.log(depts.map((d) => `${d.id}:${d.name}`).join(' | '));

await ownerPool.end();

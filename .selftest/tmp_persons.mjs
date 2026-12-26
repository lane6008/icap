// 临时：查 chenshisi(17) 岗位/部门与法务相关 person，判断是否补第三条（legal）会签演示登记。
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const r = await ownerPool.query(`SELECT p.id, p.username, p.real_name, p.job, p.dept_id, d.name dept FROM person p LEFT JOIN department d ON d.id=p.dept_id ORDER BY p.id`);
console.table(r.rows);
await ownerPool.end();

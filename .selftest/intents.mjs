// 列出 agent_audit_event 的 intent / tool_id / authz / dlp_result 取值，供补中文映射。
import { ownerPool } from 'file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js';
import { writeFileSync } from 'node:fs';
const out = [];
for (const col of ['intent', 'tool_id', 'authz', 'dlp_result', 'actor_type']) {
  try {
    const r = await ownerPool.query(`SELECT ${col} AS v, count(*)::int n FROM agent_audit_event GROUP BY 1 ORDER BY 2 DESC`);
    out.push(`${col}: ` + r.rows.map((x) => `${x.v}(${x.n})`).join(', '));
  } catch (e) {
    out.push(`${col}: ERR ${String(e.message)}`);
  }
}
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/intents.out.txt', out.join('\n') + '\n', 'utf8');
console.log('written');
await ownerPool.end();

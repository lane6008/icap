// 清理接口探测脚本留下的残留：只删空 body 调 POST /feishu/events 产生的入站空摘要行；
// agent_audit_event 为仅追加审计表，探测产生的 mock 行仅统计、不删除（审计留痕不毁）。
import { writeFileSync } from 'node:fs';
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');

const out = [];
const c = await ownerPool.connect();
try {
  const fe = await c.query(
    `SELECT id, direction, channel, kind, status, content_digest, created_at
       FROM feishu_event
      WHERE direction='inbound' AND (content_digest IS NULL OR content_digest='')
      ORDER BY id`,
  );
  out.push(`待清理 feishu_event（入站且摘要为空）：${fe.rowCount} 行`);
  for (const r of fe.rows) out.push(`  #${r.id} ${r.direction}/${r.channel}/${r.kind}/${r.status} ${r.created_at}`);

  const au = await c.query(
    `SELECT id, intent, tool_id, authz, dlp_result, output_ref, created_at
       FROM agent_audit_event
      WHERE output_ref LIKE 'mock_%'
      ORDER BY id`,
  );
  out.push(`探测产生的审计行（output_ref=mock_*，仅统计不删）：${au.rowCount} 行`);
  for (const r of au.rows) out.push(`  #${r.id} ${r.intent}/${r.tool_id}/${r.authz}/${r.dlp_result} ${r.output_ref}`);

  await c.query('BEGIN');
  await c.query('SET session_replication_role = replica');
  const d1 = await c.query(`DELETE FROM feishu_event WHERE direction='inbound' AND (content_digest IS NULL OR content_digest='')`);
  await c.query('RESET session_replication_role');
  await c.query('COMMIT');
  out.push(`已删除 feishu_event ${d1.rowCount} 行`);

  const left = await c.query(
    `SELECT (SELECT count(*) FROM feishu_event WHERE direction='inbound' AND (content_digest IS NULL OR content_digest=''))::int AS fe_left,
            (SELECT count(*) FROM agent_audit_event WHERE output_ref LIKE 'mock_%')::int AS au_left`,
  );
  out.push(`清理后残留：feishu_event=${left.rows[0].fe_left}，agent_audit_event（保留）=${left.rows[0].au_left}`);
} catch (e) {
  await c.query('ROLLBACK').catch(() => {});
  out.push(`失败：${e.message}`);
} finally {
  c.release();
  await ownerPool.end();
}
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/cleanup_probe.out.txt', out.join('\n') + '\n', 'utf8');
console.log('DONE');

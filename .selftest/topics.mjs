// 查 outbox_event.topic 与 review_queue.queue_type 的去重取值，用于补中文口径。
import { appPool } from 'file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js';
for (const sql of [
  'SELECT topic, count(*)::int AS n FROM outbox_event GROUP BY topic ORDER BY n DESC',
  'SELECT queue_type, count(*)::int AS n FROM review_queue GROUP BY queue_type ORDER BY n DESC',
  'SELECT channel_type, label FROM collection_source ORDER BY id',
]) {
  const { rows } = await appPool.query(sql);
  console.log('\n##', sql);
  rows.forEach((r) => console.log(JSON.stringify(r)));
}
await appPool.end();

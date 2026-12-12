// 自测盘点：输出空表列结构与 CHECK 枚举，供补写演示数据。
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const TABLES = ['assign_rule', 'approval_node', 'feishu_event', 'ferry_task', 'knowledge_reference',
  'knowledge_verification', 'consent_record', 'data_snapshot', 'risk_gate_config', 'send_exception', 'outbox_event'];

for (const t of TABLES) {
  const cols = await ownerPool.query(
    `SELECT column_name, data_type, is_nullable, column_default
       FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position`, [t]);
  const chk = await ownerPool.query(
    `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid = ('public.' || $1)::regclass AND contype = 'c'`, [t]);
  console.log('\n=== ' + t + ' ===');
  console.log(cols.rows.map((c) => `  ${c.column_name} ${c.data_type} ${c.is_nullable === 'NO' ? 'NOT NULL' : ''} ${c.column_default ?? ''}`.trimEnd()).join('\n'));
  for (const c of chk.rows) console.log('  CHECK', c.def);
}
await ownerPool.end();

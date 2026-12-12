// 演示样本落库（与 demo_seed.sql 6.2 同口径，幂等）：一条人工改判 + 人工归属执行者。
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const { writeFileSync } = await import('node:fs');
const out = [];

const a = await ownerPool.query(
  `UPDATE inquiry
      SET triage = triage || jsonb_build_object('adjudication', jsonb_build_object(
            'from', 'review',
            'to', 'active',
            'reason', '人工复核：正文含明确采购量与目的国（BR），①过滤误判为低置信，予以放行',
            'actorUserId', (SELECT id FROM icap_user WHERE username='ailing'),
            'at', to_char(now() - interval '2 days', 'YYYY-MM-DD"T"HH24:MI:SS.000"Z"'),
            'traceId', md5('icap-demo-adjudicate-DEMO-4010')))
    WHERE org_id=1 AND external_ref='DEMO-4010' AND status='active' AND NOT (triage ? 'adjudication')
    RETURNING id`,
);
out.push('adjudication added to inquiry: ' + JSON.stringify(a.rows));

const b = await ownerPool.query(
  `UPDATE ownership o
      SET actor_user_id = u.id
     FROM icap_user u
    WHERE u.username='ailing' AND o.org_id=1 AND o.owner_source='manual' AND o.actor_user_id IS NULL
    RETURNING o.id, o.entity_type, o.entity_id, o.owner_source`,
);
out.push('ownership actor set: ' + JSON.stringify(b.rows));

const c = await ownerPool.query(
  `SELECT count(*)::int n FROM inquiry WHERE org_id=1 AND deleted_at IS NULL AND status='active' AND triage ? 'adjudication'`,
);
out.push('active inquiries with adjudication: ' + c.rows[0].n);

writeFileSync('e:/0-Qoder/0-ICAP/.selftest/sampledata.out.txt', out.join('\n') + '\n', 'utf8');
await ownerPool.end();

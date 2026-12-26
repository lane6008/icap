// WP-07 漏斗事件溯源/投影写保护/对账/阶段跃迁前置门集成测试（真实库；无库跳过）。
// 覆盖：提交事件推进 + 投影回写、非法跳级拒、icap_app 直写 funnel_stage 被守卫拒、
//   对账检测并修复被篡改的投影、对账 5 天时间窗（超窗默认不动）、合法跳级/回退（S6→S8/S7→S6）、lost 终态与 S8 人工输单（自动触发仍拒）、
//   角色阶段边界（市场线只允许 S1-S2）、阶段跃迁前置门（缺上一阶段凭证不得前进，回退不受门影响）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { FunnelService } from './funnel.service.js';

const RUN = `wp07-${Date.now()}`;
let dbReady = false;
const svc = new FunnelService();

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

async function purge() {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    await c.query(`DELETE FROM funnel_event WHERE org_id=1 AND inquiry_id IN (SELECT id FROM inquiry WHERE external_ref LIKE $1)`, [`${RUN}%`]);
    // 门凭证临时单据（报价 / 寄样 / 首响草稿）随询盘一并清，否则 inquiry 因外键删不掉
    await c.query(`DELETE FROM quotation WHERE org_id=1 AND inquiry_id IN (SELECT id FROM inquiry WHERE external_ref LIKE $1)`, [`${RUN}%`]);
    await c.query(`DELETE FROM sample_record WHERE org_id=1 AND inquiry_id IN (SELECT id FROM inquiry WHERE external_ref LIKE $1)`, [`${RUN}%`]);
    await c.query(`DELETE FROM inquiry_draft WHERE org_id=1 AND inquiry_id IN (SELECT id FROM inquiry WHERE external_ref LIKE $1)`, [`${RUN}%`]);
    await c.query(`DELETE FROM background_report WHERE org_id=1 AND inquiry_id IN (SELECT id FROM inquiry WHERE external_ref LIKE $1)`, [`${RUN}%`]);
    await c.query(`DELETE FROM inquiry WHERE org_id=1 AND external_ref LIKE $1`, [`${RUN}%`]);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

async function newInquiry(externalRef: string, stage = 'S1'): Promise<number> {
  const { rows } = await appPool.query(
    `INSERT INTO inquiry (org_id, channel, external_ref, status, funnel_stage, source) VALUES (1,'website',$1,'active',$2,'manual') RETURNING id`,
    [externalRef, stage],
  );
  return Number(rows[0].id);
}

/** 造一张已批准的报价单（S5→S6 / →S8 的凭证）；approved 必须带 approved_by（chk_quot_approved）。 */
async function mkApprovedQuotation(inquiryId: number): Promise<void> {
  await appPool.query(
    `INSERT INTO quotation (org_id, inquiry_id, status, approval_tier, elements, amount_usd, approved_by, approved_at)
     VALUES (1,$1,'approved','self','{}'::jsonb,1000,(SELECT id FROM icap_user WHERE username='ailing'),now())`,
    [inquiryId],
  );
}

/** 造一条已发出的首响草稿（S4→S5 的凭证）。真实发件路径必带 reviewed_by（chk_draft_reviewer），此处同构。 */
async function mkSentFirstResponse(inquiryId: number): Promise<void> {
  await appPool.query(
    `INSERT INTO inquiry_draft (org_id, inquiry_id, channel, kind, tier, status, lang, subject, body, knowledge_refs, reviewed_by, reviewed_at, sendable, sent_at)
     VALUES (1,$1,'website','first_response','info','approved','en','Re: RFQ','Dear Buyer, please confirm two items.','[]'::jsonb,
             (SELECT id FROM icap_user WHERE username='ailing'),now(),true,now())`,
    [inquiryId],
  );
}

beforeAll(async () => {
  if (dbReady) await purge();
});
afterAll(async () => {
  if (dbReady) {
    await purge();
    await ownerPool.end();
  }
  await appPool.end();
});

describe.skipIf(!dbReady)('FunnelService（真实库）', () => {
  it('提交事件推进 → funnel_event 仅追加 + 投影回写 funnel_stage/stage_entered_at', async () => {
    const id = await newInquiry(`${RUN}-a`);
    const out = await svc.submitStageEvent(id, { toStage: 'S2', reason: '客户回复确认需求', triggerType: 'manual' });
    expect(out.toStage).toBe('S2');
    expect(out.eventType).toBe('advance');
    expect(out.projected).toBe(true);
    const inq = await appPool.query(`SELECT funnel_stage FROM inquiry WHERE id=$1`, [id]);
    expect(inq.rows[0].funnel_stage).toBe('S2');
    const ev = await appPool.query(`SELECT from_stage, to_stage, event_type, reason FROM funnel_event WHERE inquiry_id=$1 ORDER BY id`, [id]);
    expect(ev.rows).toHaveLength(1);
    expect(ev.rows[0].from_stage).toBe('S1');
    expect(ev.rows[0].to_stage).toBe('S2');
  });

  it('无 reason → 400；缺 reason 不留事件不改投影', async () => {
    const id = await newInquiry(`${RUN}-b`);
    await expect(svc.submitStageEvent(id, { toStage: 'S2', reason: '  ' })).rejects.toBeDefined();
    const ev = await appPool.query(`SELECT count(*)::int n FROM funnel_event WHERE inquiry_id=$1`, [id]);
    expect(ev.rows[0].n).toBe(0);
  });

  it('非法跳级（S2→S4）→ 409 ILLEGAL_TRANSITION', async () => {
    const id = await newInquiry(`${RUN}-c`, 'S2');
    await expect(svc.submitStageEvent(id, { toStage: 'S4', reason: '越级' })).rejects.toMatchObject({
      response: { code: 'ILLEGAL_TRANSITION' },
    });
  });

  it('合法跳级 S6→S8 / 回退 S7→S6 放行并留痕（跳级需已批报价单作凭证）', async () => {
    const j = await newInquiry(`${RUN}-d`, 'S6');
    await mkApprovedQuotation(j);
    const r1 = await svc.submitStageEvent(j, { toStage: 'S8', reason: '直接进入成交' });
    expect(r1.eventType).toBe('jump');
    const g = await newInquiry(`${RUN}-d2`, 'S7');
    const r2 = await svc.submitStageEvent(g, { toStage: 'S6', reason: '回退补资料' });
    expect(r2.eventType).toBe('regress');
    const inq = await appPool.query(`SELECT funnel_stage FROM inquiry WHERE id=$1`, [g]);
    expect(inq.rows[0].funnel_stage).toBe('S6');
  });

  it('阶段跃迁前置门：缺上一阶段成果凭证不得前进，回退不受门影响', async () => {
    // S4→S5：既无 approved 背调报告也无发出的首响 → 拦（正是「都 S7 了还没背调」这类倒挂的源头）
    const a = await newInquiry(`${RUN}-gate-a`, 'S4');
    await expect(svc.submitStageEvent(a, { toStage: 'S5', toSubStage: 'S5-1', reason: '未背调直接进跟进' })).rejects.toMatchObject({
      response: { code: 'STAGE_GATE_MISSING' },
    });
    const evA = await appPool.query(`SELECT count(*)::int n FROM funnel_event WHERE inquiry_id=$1`, [a]);
    expect(evA.rows[0].n).toBe(0); // 拦在写库之前，不留事件不改投影
    const stageA = await appPool.query(`SELECT funnel_stage FROM inquiry WHERE id=$1`, [a]);
    expect(stageA.rows[0].funnel_stage).toBe('S4');

    // 只补首响仍不够（背调未出结论）；再补 approved 报告 → 放行
    await mkSentFirstResponse(a);
    await appPool.query(
      `INSERT INTO background_report (org_id, inquiry_id, channel, scheme, light, redline, review_status, evidence, screening, coverage, coverage_note, reviewed_at)
       VALUES (1,$1,'website','quick','green',false,'approved','[]'::jsonb,'{}'::jsonb,'manual','测试：确认可开发',now())`,
      [a],
    );
    const rB = await svc.submitStageEvent(a, { toStage: 'S5', toSubStage: 'S5-1', reason: '背调通过且首响已发出' });
    expect(rB.toStage).toBe('S5');

    // S5→S6：无 approved 报价单 → 拦；补报价单 → 放行
    await expect(svc.submitStageEvent(a, { toStage: 'S6', reason: '未出报价就推到已报价' })).rejects.toMatchObject({
      response: { code: 'STAGE_GATE_MISSING' },
    });
    await mkApprovedQuotation(a);
    const rC = await svc.submitStageEvent(a, { toStage: 'S6', reason: '报价已批准' });
    expect(rC.toStage).toBe('S6');

    // S6→S7：无寄样登记 → 拦；回退 S7→S6 不受门（上面 -d2 用例已覆盖）
    await expect(svc.submitStageEvent(a, { toStage: 'S7', reason: '未寄样就推到已寄样' })).rejects.toMatchObject({
      response: { code: 'STAGE_GATE_MISSING' },
    });
  });

  it('S8 赢单可由人工标记 lost（成交前一刻输单）；自动触发一律拒且不留事件', async () => {
    const id = await newInquiry(`${RUN}-e`, 'S8');
    const out = await svc.submitStageEvent(id, { toStage: 'lost', reason: '客户临时取消订单', triggerType: 'manual' });
    expect(out.eventType).toBe('lost');
    expect(out.toStage).toBe('lost');
    const inq = await appPool.query(`SELECT funnel_stage FROM inquiry WHERE id=$1`, [id]);
    expect(inq.rows[0].funnel_stage).toBe('lost');
    // lost 为终态，不可再跃迁
    await expect(svc.submitStageEvent(id, { toStage: 'S8', reason: '误恢复' })).rejects.toBeDefined();

    const auto = await newInquiry(`${RUN}-e2`, 'S8');
    await expect(
      svc.submitStageEvent(auto, { toStage: 'lost', reason: '自动规则触发', triggerType: 'auto' }),
    ).rejects.toMatchObject({ response: { code: 'LOST_NOT_ALLOWED' } });
    const ev = await appPool.query(`SELECT count(*)::int n FROM funnel_event WHERE inquiry_id=$1`, [auto]);
    expect(ev.rows[0].n).toBe(0); // 被拦在写库之前
  });

  it('icap_app 直写 funnel_stage 被投影守卫拒绝（无业务直写入口）', async () => {
    const id = await newInquiry(`${RUN}-f`);
    await expect(appPool.query(`UPDATE inquiry SET funnel_stage='S8' WHERE id=$1`, [id])).rejects.toBeDefined();
    const inq = await appPool.query(`SELECT funnel_stage FROM inquiry WHERE id=$1`, [id]);
    expect(inq.rows[0].funnel_stage).toBe('S1'); // 未被篡改
  });

  it('对账：篡改投影 → 检出差异并按事件流重放修复', async () => {
    const id = await newInquiry(`${RUN}-g`);
    await svc.submitStageEvent(id, { toStage: 'S2', reason: '正常推进' });
    // 属主 + replica 绕过守卫，人为把投影改成错误值（模拟漂移）
    const c = await ownerPool.connect();
    try {
      await c.query(`SET session_replication_role = replica`);
      await c.query(`UPDATE inquiry SET funnel_stage='S5' WHERE id=$1`, [id]);
      await c.query(`RESET session_replication_role`);
    } finally {
      c.release();
    }
    const res = await svc.reconcile(5000);
    expect(res.fixed).toBeGreaterThanOrEqual(1);
    const inq = await appPool.query(`SELECT funnel_stage FROM inquiry WHERE id=$1`, [id]);
    expect(inq.rows[0].funnel_stage).toBe('S2'); // 以事件流为准修复
  });

  it('对账时间窗：10 天前的差异默认不修，放宽窗口后才重放', async () => {
    const id = await newInquiry(`${RUN}-h`);
    await appPool.query(
      `INSERT INTO funnel_event (org_id, inquiry_id, from_stage, to_stage, event_type, reason, created_at)
       VALUES (1,$1,'S1','S2','move','window: 事件回溯 10 天', now() - interval '10 days')`,
      [id],
    );
    const c = await ownerPool.connect();
    try {
      await c.query(`SET session_replication_role = replica`);
      await c.query(`UPDATE inquiry SET funnel_stage='S5' WHERE id=$1`, [id]);
      await c.query(`RESET session_replication_role`);
    } finally {
      c.release();
    }
    const d1 = await svc.reconcile(5000);
    expect(d1.sinceDays).toBe(5);
    const s1 = await appPool.query(`SELECT funnel_stage FROM inquiry WHERE id=$1`, [id]);
    expect(s1.rows[0].funnel_stage).toBe('S5'); // 超出时间窗 → 不动历史数据
    const d2 = await svc.reconcile(5000, 30);
    expect(d2.sinceDays).toBe(30);
    const s2 = await appPool.query(`SELECT funnel_stage FROM inquiry WHERE id=$1`, [id]);
    expect(s2.rows[0].funnel_stage).toBe('S2'); // 窗口内即按事件流重放
  });

  it('角色阶段边界：市场线只允许 S1-S2（S2 放行 / S3 拒且不留事件），销售线不受限', async () => {
    const a = await newInquiry(`${RUN}-mkt-a`, 'S1');
    const ok = await svc.submitStageEvent(a, { toStage: 'S2', reason: '三道关合格', actorRoles: ['marketing_manager'] });
    expect(ok.toStage).toBe('S2');

    const b = await newInquiry(`${RUN}-mkt-b`, 'S2');
    await expect(
      svc.submitStageEvent(b, { toStage: 'S3', reason: '越界推进', actorRoles: ['ops_specialist'] }),
    ).rejects.toMatchObject({ response: { code: 'STAGE_OUT_OF_SCOPE' } });
    const evB = await appPool.query(`SELECT count(*)::int n FROM funnel_event WHERE inquiry_id=$1`, [b]);
    expect(evB.rows[0].n).toBe(0); // 越界被拦在写库之前
    const stageB = await appPool.query(`SELECT funnel_stage FROM inquiry WHERE id=$1`, [b]);
    expect(stageB.rows[0].funnel_stage).toBe('S2');

    const c = await newInquiry(`${RUN}-mkt-c`, 'S2');
    const sales = await svc.submitStageEvent(c, { toStage: 'S3', reason: '销售推进', actorRoles: ['sales_rep'] });
    expect(sales.toStage).toBe('S3');
  });
});

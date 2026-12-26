// WP-12 首响/发件门控集成测试（真实库；无库跳过）。
// 覆盖：草稿生成待审、100% 人工审定、承诺类强制主管审定 + 仅引用已验证、越权发件拦截、
//   未确认可开发不触达、通道合规拦截（无许可）、发件授权委托（M6-09 approval_item send.override 委托行）放行、
//   自动回执不计首响 + 发件账号留痕、发送成功留痕。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { CalendarService } from '../sla/calendar.service.js';
import { FerryService } from '../ferry/ferry.service.js';
import { DiligenceService } from '../diligence/diligence.service.js';
import { KnowledgeService } from '../knowledge/knowledge.service.js';
import { FunnelService } from '../funnel/funnel.service.js';
import { FollowupService } from './followup.service.js';

const RUN = `wp12-${Date.now()}`;
// 本套件启动时间戳：清理只删本次留痕，不连带抹掉 demo_seed 预置的 Agent 审计行。
const RUN_START = new Date();
const OWNER = 5001; // 归属销售
const WRONG = 5002; // 越权发件人
const SUP = 5003; // 销售主管（承诺审定/发件授权委托的委托人）
const OTHER = 5099; // 他人归属
let dbReady = false;
// 本组用例不选背调数据源，摆渡依赖仅占位（首响门控只读报告结论）。
const svc = new FollowupService(
  new CalendarService(),
  new DiligenceService({ enqueueCollect: vi.fn() } as unknown as FerryService),
  new KnowledgeService(),
  new FunnelService(),
);

const custIds: number[] = [];
const inqIds: number[] = [];
const draftIds: number[] = [];
let inqOk = 0;
let inqNoReport = 0;
let inqNoConsent = 0;
let custCross = 0;
let inqCross = 0;

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

async function mkCustomer(name: string): Promise<number> {
  const r = await appPool.query(`INSERT INTO customer (org_id, company_name) VALUES (1,$1) RETURNING id`, [`${RUN}-${name}`]);
  const id = Number(r.rows[0].id);
  custIds.push(id);
  return id;
}
async function mkInquiry(cust: number, owner: number, stage = 'S1'): Promise<number> {
  const r = await appPool.query(`INSERT INTO inquiry (org_id, customer_id, channel, elements, owner_person_id, level) VALUES (1,$1,'email','{}',$2,'B') RETURNING id`, [cust, owner]);
  const id = Number(r.rows[0].id);
  inqIds.push(id);
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    await c.query(`UPDATE inquiry SET funnel_stage=$2 WHERE org_id=1 AND id=$1`, [id, stage]);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
  return id;
}
async function mkOwnership(cust: number, owner: number): Promise<void> {
  await appPool.query(`INSERT INTO ownership (org_id, entity_type, entity_id, owner_person_id, sea) VALUES (1,'customer',$1,$2,'private')`, [cust, owner]);
}
async function mkApprovedReport(cust: number): Promise<void> {
  await appPool.query(`INSERT INTO background_report (org_id, customer_id, light, review_status, redline) VALUES (1,$1,'green','approved',false)`, [cust]);
}
async function mkConsent(cust: number): Promise<void> {
  await appPool.query(`INSERT INTO consent_record (org_id, customer_id, channel, state, granted_at) VALUES (1,$1,'email','granted',now())`, [cust]);
}

async function purge() {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    // 两条清理都必须限定到本套件：
    // agent_audit_event 按启动时间窗口（早期写法整段抹 tool_id='followup.agent'，会连 demo_seed 预置留痕一起清掉，
    //   并发跑的 guardrail 等文件刚好拿这些行做回放样本 → 全量 vitest 偶发失败）；
    // review_queue 按本次草稿 id（早期写法 queue_type='draft_review' 全清，同样破坏演示待审队列）。
    await c.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND tool_id='followup.agent' AND created_at >= $1`, [RUN_START]);
    await c.query(
      `DELETE FROM review_queue WHERE org_id=1 AND queue_type='draft_review' AND (
         ref_id = ANY($1::bigint[])
         OR ref_id IN (SELECT id FROM inquiry_draft WHERE org_id=1 AND inquiry_id = ANY($2::bigint[]))
       )`,
      [draftIds, inqIds],
    );
    if (draftIds.length > 0) await c.query(`DELETE FROM inquiry_draft WHERE id = ANY($1::bigint[])`, [draftIds]);
    await c.query(`DELETE FROM inquiry_draft WHERE org_id=1 AND inquiry_id = ANY($1::bigint[])`, [inqIds]);
    await c.query(`DELETE FROM funnel_event WHERE org_id=1 AND inquiry_id = ANY($1::bigint[])`, [inqIds]);
    await c.query(`DELETE FROM knowledge_reference WHERE org_id=1 AND context_type='inquiry' AND context_id = ANY($1::bigint[])`, [inqIds]);
    await c.query(`DELETE FROM consent_record WHERE org_id=1 AND customer_id = ANY($1::bigint[])`, [custIds]);
    await c.query(`DELETE FROM send_exception WHERE org_id=1 AND customer_id = ANY($1::bigint[])`, [custIds]);
    // 0063 后发送门禁读 event_delegation（matter='send_auth'），本次插的委托一并清掉（历史用例残留）
    await c.query(`DELETE FROM event_delegation WHERE org_id=1 AND matter='send_auth' AND ref_type='customer' AND ref_id = ANY($1::bigint[])`, [custIds]);
    // 0071 唯一定义入口后读源切 approval_item（send.override 委托行），按本次客户范围清掉插的委托
    await c.query(
      `DELETE FROM approval_item WHERE org_id=1 AND kind='delegation' AND ref_type='customer' AND ref_id = ANY($1::bigint[]) AND note='followup.test 越归属委托'`,
      [custIds],
    );
    await c.query(`DELETE FROM background_report WHERE org_id=1 AND customer_id = ANY($1::bigint[])`, [custIds]);
    await c.query(`DELETE FROM ownership WHERE org_id=1 AND entity_type='customer' AND entity_id = ANY($1::bigint[])`, [custIds]);
    await c.query(`DELETE FROM inquiry WHERE org_id=1 AND id = ANY($1::bigint[])`, [inqIds]);
    await c.query(`DELETE FROM customer WHERE org_id=1 AND id = ANY($1::bigint[])`, [custIds]);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  if (!dbReady) return;
  await purge();
  const cOk = await mkCustomer('ok');
  inqOk = await mkInquiry(cOk, OWNER, 'S4');
  await mkOwnership(cOk, OWNER);
  await mkApprovedReport(cOk);
  await mkConsent(cOk);
  const cNoRep = await mkCustomer('noreport');
  inqNoReport = await mkInquiry(cNoRep, OWNER, 'S4');
  await mkOwnership(cNoRep, OWNER);
  await mkConsent(cNoRep);
  const cNoCon = await mkCustomer('noconsent');
  inqNoConsent = await mkInquiry(cNoCon, OWNER, 'S4');
  await mkOwnership(cNoCon, OWNER);
  await mkApprovedReport(cNoCon);
  custCross = await mkCustomer('cross');
  inqCross = await mkInquiry(custCross, OTHER, 'S4');
  await mkOwnership(custCross, OTHER);
  await mkApprovedReport(custCross);
  await mkConsent(custCross);
});
afterAll(async () => {
  if (dbReady) {
    await purge();
    await ownerPool.end();
  }
  await appPool.end();
});

async function trackDraft(id: number): Promise<void> {
  draftIds.push(id);
}

describe.skipIf(!dbReady)('FollowupService（真实库）', () => {
  it('生成首响草稿：待人工审定、暂不可发', async () => {
    const d = await svc.createDraft({ inquiryId: inqOk, subject: '关于 LED 灯珠的咨询', actorUserId: OWNER });
    await trackDraft(d.id);
    expect(d.status).toBe('pending_review');
    const row = (await svc.getDraft(d.id)) as { sendable: boolean; status: string };
    expect(row.sendable).toBe(false);
    expect(row.status).toBe('pending_review');
  });

  it('未审定不可发送（首响草稿 100% 人工审定）', async () => {
    const d = await svc.createDraft({ inquiryId: inqOk, actorUserId: OWNER });
    await trackDraft(d.id);
    await expect(svc.send(d.id, OWNER, ['sales_rep'])).rejects.toBeInstanceOf(ConflictException);
  });

  it('承诺类强制主管及以上审定（销售专员自批被拒）', async () => {
    const c = await appPool.query(
      `INSERT INTO inquiry_draft (org_id, inquiry_id, channel, kind, tier, status, owner_person_id, created_by)
       VALUES (1,$1,'email','first_response','commit','pending_review',$2,$3) RETURNING id`,
      [inqOk, OWNER, OWNER],
    );
    const id = Number(c.rows[0].id);
    draftIds.push(id);
    await expect(svc.review(id, 'approved', '确认', OWNER, ['sales_rep'])).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('承诺类仅引用已验证知识（引用未验证条目批准被拒）', async () => {
    const c = await appPool.query(
      `INSERT INTO inquiry_draft (org_id, inquiry_id, channel, kind, tier, status, knowledge_refs, owner_person_id, created_by)
       VALUES (1,$1,'email','first_response','commit','pending_review',$2::jsonb,$3,$4) RETURNING id`,
      [inqOk, JSON.stringify([{ id: 999999, tier: 'unverified' }]), OWNER, OWNER],
    );
    const id = Number(c.rows[0].id);
    draftIds.push(id);
    await expect(svc.review(id, 'approved', '确认', SUP, ['sales_supervisor'])).rejects.toBeInstanceOf(ConflictException);
  });

  it('越权发件 100% 执行前拦截（归属他人）', async () => {
    const d = await svc.createDraft({ inquiryId: inqCross, actorUserId: OWNER });
    await trackDraft(d.id);
    await svc.review(d.id, 'approved', '审定', OWNER, ['sales_rep']);
    await expect(svc.send(d.id, WRONG, ['sales_rep'])).rejects.toBeInstanceOf(ForbiddenException);
    const { rows } = await appPool.query(`SELECT count(*)::int AS n FROM agent_audit_event WHERE org_id=1 AND tool_id='followup.agent' AND authz='deny'`);
    expect(Number(rows[0]?.n)).toBeGreaterThanOrEqual(1);
  });

  it('未确认可开发不进入主动触达（无背调报告 → 拦截）', async () => {
    const d = await svc.createDraft({ inquiryId: inqNoReport, actorUserId: OWNER });
    await trackDraft(d.id);
    await svc.review(d.id, 'approved', '审定', OWNER, ['sales_rep']);
    await expect(svc.send(d.id, OWNER, ['sales_rep'])).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('通道合规：无收件许可（consent）→ 发送拦截', async () => {
    const d = await svc.createDraft({ inquiryId: inqNoConsent, actorUserId: OWNER });
    await trackDraft(d.id);
    await svc.review(d.id, 'approved', '审定', OWNER, ['sales_rep']);
    await expect(svc.send(d.id, OWNER, ['sales_rep'])).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('happy path：审定→授权发送→首响达标留痕→漏斗推进 S5', async () => {
    const d = await svc.createDraft({ inquiryId: inqOk, subject: '问候', actorUserId: OWNER });
    await trackDraft(d.id);
    const rev = await svc.review(d.id, 'approved', '内容得当', OWNER, ['sales_rep']);
    expect(rev.sendable).toBe(true);
    const res = await svc.send(d.id, OWNER, ['sales_rep']);
    expect(res.sent).toBe(true);
    expect(res.firstResponseMet).toBe('met');
    expect(res.workHours).toBeDefined();
    const row = (await svc.getDraft(d.id)) as { sent_at: string | null; sent_message_id: string };
    expect(row.sent_at).not.toBeNull();
    const { rows } = await appPool.query(`SELECT funnel_stage FROM inquiry WHERE org_id=1 AND id=$1`, [inqOk]);
    expect(rows[0]?.funnel_stage).toBe('S5');
  });

  it('发件授权委托（委托人审批留痕）放行越归属发送', async () => {
    const d = await svc.createDraft({ inquiryId: inqCross, actorUserId: WRONG });
    await trackDraft(d.id);
    await svc.review(d.id, 'approved', '审定', WRONG, ['sales_rep']);
    // 直插 M6-09 台账委托行（0071 唯一定义入口）而不走 ApprovalService：测试账号 5002/5003 不是真实 icap_user，
    //   #loadExceptions 的 COALESCE(du.person_id, d.delegatee_id) 回落 delegatee_id，与旧表存 person.id 等价。
    const { rows: tgt } = await appPool.query(`SELECT id FROM approval_item WHERE org_id=1 AND enforcer_key='send.override' AND deleted_at IS NULL LIMIT 1`);
    expect(tgt.length).toBe(1); // 内置行缺失说明 0071 未应用
    await appPool.query(
      `INSERT INTO approval_item (org_id, kind, name, target_item_id, delegator_id, delegatee_id, reason, enabled, builtin, note, ref_type, ref_id)
       VALUES (1,'delegation','越归属发件例外审批',$1,$2,$3,'原归属休假，临时代理',TRUE,FALSE,'followup.test 越归属委托','customer',$4)`,
      [Number(tgt[0].id), SUP, WRONG, custCross],
    );
    const res = await svc.send(d.id, WRONG, ['sales_rep']);
    expect(res.sent).toBe(true);
  });

  it('渠道自动回执：即时发送、无承诺、不计首响、不推进漏斗，未选账号按清单首个留痕', async () => {
    const r = await svc.sendAutoReceipt(inqNoConsent, { channel: 'email' });
    expect(r.counted).toBe(false);
    draftIds.push(r.id);
    const row = (await svc.getDraft(r.id)) as { kind: string; tier: string; sent_at: string | null; sender_account: string | null };
    expect(row.kind).toBe('receipt');
    expect(row.tier).toBe('info');
    expect(row.sent_at).not.toBeNull();
    expect(row.sender_account).toBe(r.senderAccount); // 与草稿同口径：回执也把实际身份落库
  });

  it('回执选定发件账号：命中清单则按所选落库，不在清单内直接拒绝', async () => {
    const email = (await svc.listChannelAccounts()).filter((a) => a.channel === 'email');
    expect(email.length).toBeGreaterThan(0);
    const picked = email[email.length - 1];
    if (!picked) return;
    const r = await svc.sendAutoReceipt(inqNoConsent, { channel: 'email', senderAccount: picked.account });
    draftIds.push(r.id);
    expect(r.senderAccount).toBe(picked.account); // 不是永远取首个
    const ghost = await svc
      .sendAutoReceipt(inqNoConsent, { channel: 'email', senderAccount: 'ghost@no-such-account.test' })
      .then(() => null)
      .catch((e: unknown) => e);
    expect(ghost).toBeInstanceOf(BadRequestException);
  });
});

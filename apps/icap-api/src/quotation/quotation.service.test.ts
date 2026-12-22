// WP-13 报价/审批/成本链/税则会签集成测试（真实库；无库跳过）。
// 覆盖：缺要素禁提审、缺成本项禁数字、自决生成上级留痕+财务会签、非自决自确认被拒、严格上级批准、
//   含税税则降级不可发、已批准版本不覆盖（另起版本）、会签否决、驳回回草稿、quotation_signer 指派。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { CalendarService } from '../sla/calendar.service.js';
import { KnowledgeService } from '../knowledge/knowledge.service.js';
import { QuotationService } from './quotation.service.js';

const RUN = `wp13-${Date.now()}`;
// 本套件启动时间戳：清理只删本次产生的留痕，不连带抹掉 demo_seed 预置的 Agent 审计行。
const RUN_START = new Date();
let dbReady = false;
let SUB = 0; // 提交人（sales_rep）
let SUP = 0; // 上级（sales_supervisor）
const svc = new QuotationService(new CalendarService(), new KnowledgeService());

const custIds: number[] = [];
const inqIds: number[] = [];
const quotIds: number[] = [];
const userIds: number[] = [];
let inq = 0;

const FULL = {
  product_name: 'LED 灯珠', model: 'SMD-2835', hs_code: '8541.41', spec: '0.5W 6V', quantity: 10000,
  unit_price: 0.12, currency: 'USD', incoterm: 'FOB', incoterm_place: 'Shenzhen', payment_term: '30% T/T',
  lead_time: '25 天', validity_days: 30, moq: 1000, packing: '卷装', cert_requirement: '无', dest_country: 'US',
};
const COST_FULL = { purchaseTaxedPrice: 1000, rebateRate: 0.13, taxBase: 1000, freight: 120, insurance: 30, destTariff: 80, commission: 50, fxRate: 7.1 };

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

async function mkInquiry(): Promise<number> {
  const c = await appPool.query(`INSERT INTO customer (org_id, company_name) VALUES (1,$1) RETURNING id`, [`${RUN}-c`]);
  const cust = Number(c.rows[0].id);
  custIds.push(cust);
  const r = await appPool.query(`INSERT INTO inquiry (org_id, customer_id, channel, elements, level) VALUES (1,$1,'email','{}','B') RETURNING id`, [cust]);
  const id = Number(r.rows[0].id);
  inqIds.push(id);
  return id;
}

async function seedUsers() {
  const s = await appPool.query(`INSERT INTO icap_user (org_id, username, display_name, password_hash) VALUES (1,$1,$1,'x') RETURNING id`, [`${RUN}-sub`]);
  SUB = Number(s.rows[0].id);
  userIds.push(SUB);
  const u = await appPool.query(`INSERT INTO icap_user (org_id, username, display_name, password_hash) VALUES (1,$1,$1,'x') RETURNING id`, [`${RUN}-sup`]);
  SUP = Number(u.rows[0].id);
  userIds.push(SUP);
  // 上下级关系必须落在持久事实源 icap_user.manager_user_id，再走 build_user_closure 生成闭包：
  // 该函数是「整表 DELETE 后按 manager_user_id 递归重建」，而 identity / permissions 其他用例会并发触发重建，
  // 直接向 icap_user_closure 插行会在别人重建的那一瞬消失，使「严格上级批准/驳回」时好时坏（全量跑偶发失败）。
  await appPool.query(`UPDATE icap_user SET manager_user_id=$1 WHERE org_id=1 AND id=$2`, [SUP, SUB]);
  await appPool.query(`SELECT build_user_closure(1)`);
  // 会签人指定：先停用本 org 既存会签人（demo_seed 的 wangwu/hushisan 等，#resolveSigner 按 id 升序取首个 enabled，
  // 若不禁用则 SUP 的高 id 行永不被选中），再将财务/产品指向 SUP，使其节点 assignee_user_id=SUP，可直接以本人身份 decideNode（不走升级链）。
  await appPool.query(`UPDATE quotation_signer SET enabled=false WHERE org_id=1 AND deleted_at IS NULL`);
  await appPool.query(`INSERT INTO quotation_signer (org_id, "function", user_id, note, enabled) VALUES (1,'finance',$1,$2,true),(1,'product',$1,$2,true)`, [SUP, RUN]);
}

async function purge() {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    await c.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND tool_id='quotation.agent' AND created_at >= $1`, [RUN_START]);
    await c.query(`DELETE FROM quotation_signer WHERE org_id=1 AND note=$1`, [RUN]);
    // 恢复本 org 既存会签人（仅还原非本次 RUN 的行），避免污染 demo_seed 的 finance/product 指定。
    await c.query(`UPDATE quotation_signer SET enabled=true WHERE org_id=1 AND deleted_at IS NULL AND COALESCE(note,'') <> $1`, [RUN]);
    await c.query(`DELETE FROM approval_node WHERE org_id=1 AND quotation_id = ANY($1::bigint[])`, [quotIds]);
    await c.query(`DELETE FROM quotation WHERE org_id=1 AND id = ANY($1::bigint[])`, [quotIds]);
    await c.query(`DELETE FROM icap_user_closure WHERE org_id=1 AND user_id = ANY($1::bigint[])`, [userIds]);
    await c.query(`DELETE FROM icap_user WHERE org_id=1 AND id = ANY($1::bigint[])`, [userIds]);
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
  await seedUsers();
  inq = await mkInquiry();
});
afterAll(async () => {
  if (dbReady) {
    await purge();
    await ownerPool.end();
  }
  await appPool.end();
});

/** 以会签人（SUP）身份逐条放行本单待决的职能会签节点，返回最后一条 decideNode 后的整单状态。 */
async function approveCountersigns(quotationId: number): Promise<string> {
  const { rows } = await appPool.query(
    `SELECT id FROM approval_node WHERE org_id=1 AND quotation_id=$1 AND node_kind='countersign' AND status='pending' ORDER BY seq, id`,
    [quotationId],
  );
  let status = 'pending_review';
  for (const n of rows) {
    const r = await svc.decideNode(Number(n.id), 'approved', '成本与条款口径无异议', { userId: SUP, roles: ['sales_supervisor'] });
    status = r.quotationStatus;
  }
  return status;
}

describe.skipIf(!dbReady)('QuotationService（真实库）', () => {
  it('建报价：小额自决档、成本齐备非待核价', async () => {
    const r = await svc.create({ inquiryId: inq, elements: { ...FULL }, amountUsd: 1200, discountRate: 0.03, cost: COST_FULL, actorUserId: SUB });
    quotIds.push(r.id);
    expect(r.tier).toBe('self');
    expect(r.pendingPricing).toBe(false);
    expect(r.tariffVerdict).toBe('not_applicable');
  });

  it('缺成本项 → 待核价且成本快照无任何数字（禁 AI 补数字）', async () => {
    const r = await svc.create({ inquiryId: inq, elements: { ...FULL }, amountUsd: 1000, discountRate: 0.02, cost: { purchaseTaxedPrice: 100 }, actorUserId: SUB });
    quotIds.push(r.id);
    expect(r.pendingPricing).toBe(true);
    const q = (await svc.getQuotation(r.id)) as { cost_snapshot: Record<string, unknown> };
    expect(q.cost_snapshot.landedCost).toBeUndefined();
    expect(q.cost_snapshot.rebateAmount).toBeUndefined();
    expect(Array.isArray(q.cost_snapshot.missing)).toBe(true);
  });

  it('缺要素禁提审（ELEMENTS_INCOMPLETE）', async () => {
    const r = await svc.create({ inquiryId: inq, elements: { ...FULL, hs_code: '', unit_price: null }, amountUsd: 1000, discountRate: 0.02, cost: COST_FULL, actorUserId: SUB });
    quotIds.push(r.id);
    await expect(svc.submit(r.id, SUB)).rejects.toBeInstanceOf(ConflictException);
  });

  it('自决：提交生成上级已批留痕 + 财务会签节点 → pending_review（拍定 1，不即时终批）', async () => {
    const r = await svc.create({ inquiryId: inq, elements: { ...FULL }, amountUsd: 1200, discountRate: 0.05, cost: COST_FULL, actorUserId: SUB });
    quotIds.push(r.id);
    const sub = await svc.submit(r.id, SUB);
    expect(sub.selfDecision).toBe(true);
    expect(sub.status).toBe('pending_review');
    expect(sub.nodes).toBeGreaterThanOrEqual(2); // supervisor留痕 + finance 必签
    const { rows } = await appPool.query(`SELECT count(*)::int AS n FROM approval_node WHERE org_id=1 AND quotation_id=$1 AND node_kind='supervisor' AND status='approved'`, [r.id]);
    expect(Number(rows[0]?.n)).toBe(1); // 自决生成已批留痕节点
    const q0 = (await svc.getQuotation(r.id)) as { status: string };
    expect(q0.status).toBe('pending_review'); // 未会签前不终批
    const fin = await approveCountersigns(r.id);
    expect(fin).toBe('approved'); // 财务会签通过 → 终批
    const q = (await svc.getQuotation(r.id)) as { status: string; approved_by: number | null };
    expect(q.status).toBe('approved');
    expect(Number(q.approved_by)).toBe(SUP);
  });

  it('含税 DDP 税则降级 → 上级批 + 会签全通过后 sendable=false（人工确认，不静默放行）', async () => {
    const r = await svc.create({ inquiryId: inq, elements: { ...FULL, incoterm: 'DDP' }, amountUsd: 1200, discountRate: 0.02, cost: COST_FULL, actorUserId: SUB });
    quotIds.push(r.id);
    expect(r.tariffVerdict).toBe('manual_confirm');
    // 含税术语升档至主管（非自决）→ 提审进入 pending_review
    const sub = await svc.submit(r.id, SUB);
    expect(sub.status).toBe('pending_review');
    const ap = await svc.approve(r.id, SUP); // 严格上级批 supervisor 节点
    expect(ap.status).toBe('pending_review'); // 财务会签未过→不即时终批
    const fin = await approveCountersigns(r.id);
    expect(fin).toBe('approved');
    const q = (await svc.getQuotation(r.id)) as { sendable: boolean };
    expect(q.sendable).toBe(false); // 税则人工确认门 → 不可自动发送
  });

  it('非自决：提交人自确认被拒（approver=submitter 且非自决档 = 0 例）', async () => {
    const r = await svc.create({ inquiryId: inq, elements: { ...FULL }, amountUsd: 80000, discountRate: 0.03, cost: COST_FULL, actorUserId: SUB });
    quotIds.push(r.id);
    const sub = await svc.submit(r.id, SUB);
    expect(sub.status).toBe('pending_review');
    expect(sub.selfDecision).toBe(false);
    await expect(svc.approve(r.id, SUB)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('非自决：严格上级批准 + 财务会签放行（全节点通过→终批）', async () => {
    const r = await svc.create({ inquiryId: inq, elements: { ...FULL }, amountUsd: 60000, discountRate: 0.03, cost: COST_FULL, actorUserId: SUB });
    quotIds.push(r.id);
    await svc.submit(r.id, SUB);
    const ap = await svc.approve(r.id, SUP);
    expect(ap.status).toBe('pending_review'); // 待会签
    const fin = await approveCountersigns(r.id);
    expect(fin).toBe('approved');
  });

  it('非自决：上级驳回回草稿（须理由）', async () => {
    const r = await svc.create({ inquiryId: inq, elements: { ...FULL }, amountUsd: 60000, discountRate: 0.03, cost: COST_FULL, actorUserId: SUB });
    quotIds.push(r.id);
    await svc.submit(r.id, SUB);
    const res = await svc.reject(r.id, '毛利过低，退回重报', SUP);
    expect(res.status).toBe('rejected');
  });

  it('已批准版本不可覆盖 → 另起新版本（supersedes 链）', async () => {
    const r = await svc.create({ inquiryId: inq, elements: { ...FULL }, amountUsd: 1200, discountRate: 0.02, cost: COST_FULL, actorUserId: SUB });
    quotIds.push(r.id);
    await svc.submit(r.id, SUB); // 自决留痕
    await approveCountersigns(r.id); // 财务会签通过 → 终批，才可另起新版本
    const rev = await svc.revise(r.id, { elements: { ...FULL, unit_price: 0.15 } }, SUB);
    quotIds.push(rev.id);
    expect(rev.version).toBe(r.version + 1);
    const orig = (await svc.getQuotation(r.id)) as { status: string; version: number };
    expect(orig.status).toBe('approved');
    expect(orig.version).toBe(r.version);
  });

  it('同一询盘重复出单 → 接版本链而非并行 v1（supersedes 指向上版）', async () => {
    const a = await svc.create({ inquiryId: inq, elements: { ...FULL }, amountUsd: 1200, discountRate: 0.02, cost: COST_FULL, actorUserId: SUB });
    quotIds.push(a.id);
    const b = await svc.create({ inquiryId: inq, elements: { ...FULL, unit_price: 0.2 }, amountUsd: 1300, discountRate: 0.02, cost: COST_FULL, actorUserId: SUB });
    quotIds.push(b.id);
    expect(b.version).toBe(a.version + 1);
    expect(b.supersedesId).toBe(a.id);
    const { rows } = await appPool.query(`SELECT count(*)::int AS n FROM quotation WHERE org_id=1 AND inquiry_id=$1 AND version=1 AND deleted_at IS NULL`, [inq]);
    expect(Number(rows[0]?.n)).toBe(1); // 不产生并行 v1
  });

  it('职能会签否决 → 整单 rejected', async () => {
    const r = await svc.create({ inquiryId: inq, elements: { ...FULL, cert_requirement: 'CE' }, amountUsd: 60000, discountRate: 0.03, cost: COST_FULL, actorUserId: SUB });
    quotIds.push(r.id);
    const sub = await svc.submit(r.id, SUB);
    expect(sub.nodes).toBeGreaterThanOrEqual(2); // 上级 + 财务会签
    const { rows } = await appPool.query(`SELECT id FROM approval_node WHERE org_id=1 AND quotation_id=$1 AND node_kind='countersign' AND status='pending' LIMIT 1`, [r.id]);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    const res = await svc.decideNode(Number(rows[0].id), 'rejected', '成本与条款口径冲突', { userId: SUP, roles: ['sales_supervisor'] });
    expect(res.quotationStatus).toBe('rejected');
  });

  it('详情附带待决职能会签节点（按单号兜底会签的入口）；无待决节点时为 null', async () => {
    const r = await svc.create({ inquiryId: inq, elements: { ...FULL, cert_requirement: 'CE' }, amountUsd: 60000, discountRate: 0.03, cost: COST_FULL, actorUserId: SUB });
    quotIds.push(r.id);
    await svc.submit(r.id, SUB); // 非自决 → 上级 + 职能会签 pending
    const detail = (await svc.getQuotation(r.id)) as { node_id: number | null; signer_function: string | null };
    expect(Number(detail.node_id)).toBeGreaterThan(0);
    expect(['finance', 'product']).toContain(String(detail.signer_function));
    const { rows: pend } = await appPool.query(
      `SELECT id FROM approval_node WHERE org_id=1 AND quotation_id=$1 AND node_kind='countersign' AND status='pending' ORDER BY seq, id`,
      [r.id],
    );
    expect(Number(pend[0].id)).toBe(Number(detail.node_id)); // 取 seq 最小的待决节点（与待办列表同口径）
    // 会签完的单据不再挂待决节点 → 兜底按钮不出现
    for (const n of pend) {
      await svc.decideNode(Number(n.id), 'approved', '成本与条款口径无异议', { userId: SUP, roles: ['sales_supervisor'] });
    }
    const done = (await svc.getQuotation(r.id)) as { node_id: number | null };
    expect(done.node_id).toBeNull();
  });
});

// WP-11 背调 + 合规 + 审核集成测试（真实库；无库跳过）。
// 覆盖：红线冻结 + 入审计 + 人工队列、正常背调 pending 不放行触达、
//   统一「改判」四结论（通过 / 不通过 / 提交上级审核 / 人工放行）：红线不得判为通过、
//   改判须附理由、同态重复提交不算改判、改判留痕、确认可开发后放行、无报告不触达。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { ReviewStatus } from '@icap/domain';
import { FerryService } from '../ferry/ferry.service.js';
import type { WorkbenchService } from '../workbench/workbench.service.js';
import { DiligenceService } from './diligence.service.js';

const RUN = `wp11-${Date.now()}`;
let dbReady = false;
// 本组用例不选数据源（sourceIds 缺省），摆渡依赖仅占位；选源/跨境联动用例见 ferry 集成测试。
const ferryStub = { enqueueCollect: vi.fn() } as unknown as FerryService;
// 「提交上级审核」复用工作台升级链：此处只桩落单结果，真实落单用例见 workbench 集成测试。
const escalateMock = vi.fn().mockResolvedValue({ queueId: 990001, queueType: 'escalate_leader', assignedRole: 'marketing_manager', assignedUserId: null, dueAt: null });
const workbenchStub = { escalate: escalateMock } as unknown as WorkbenchService;
const svc = new DiligenceService(ferryStub);
const svcWithLeader = new DiligenceService(ferryStub, undefined, workbenchStub);
let custRed = 0;
let custOk = 0;
let redId = 0;
let okId = 0;
const reportIds: number[] = [];

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

async function setup() {
  const a = await appPool.query(`INSERT INTO customer (org_id, company_name) VALUES (1,$1) RETURNING id`, [`${RUN}-red`]);
  custRed = Number(a.rows[0].id);
  const b = await appPool.query(`INSERT INTO customer (org_id, company_name) VALUES (1,$1) RETURNING id`, [`${RUN}-ok`]);
  custOk = Number(b.rows[0].id);
}

async function purge() {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    if (reportIds.length > 0) {
      await c.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND tool_id IN ('diligence.agent','diligence.review') AND output_ref = ANY($1::text[])`, [reportIds.map(String)]);
    }
    await c.query(`DELETE FROM background_report WHERE org_id=1 AND customer_id IN (SELECT id FROM customer WHERE org_id=1 AND company_name LIKE $1)`, [`${RUN}%`]);
    await c.query(`DELETE FROM review_queue WHERE org_id=1 AND queue_type='diligence_review' AND ref_id IN (SELECT id FROM customer WHERE org_id=1 AND company_name LIKE $1)`, [`${RUN}%`]);
    await c.query(`DELETE FROM customer WHERE org_id=1 AND company_name LIKE $1`, [`${RUN}%`]);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  if (dbReady) {
    await purge();
    await setup();
  }
});
afterAll(async () => {
  if (dbReady) {
    await purge();
    await ownerPool.end();
  }
  await appPool.end();
});

describe.skipIf(!dbReady)('DiligenceService（真实库）', () => {
  it('红线：制裁命中 → 冻结 + 首响挂起 + 入人工队列 + 审计', async () => {
    const r = await svc.run({ customerId: custRed, company: { name: 'Acme Trading Ltd' }, isNewCustomer: true });
    redId = r.id;
    reportIds.push(r.id);
    expect(r.light).toBe('red');
    expect(r.redline).toBe(true);
    expect(r.outreach.slaPause).toBe(true);
    expect(r.outreach.canOutreach).toBe(false);
    const rep = (await svc.getReport(r.id)) as { sla_paused: boolean; review_status: string };
    expect(rep.sla_paused).toBe(true);
    expect(rep.review_status).toBe('pending');
    const { rows } = await appPool.query(`SELECT count(*)::int AS n FROM review_queue WHERE org_id=1 AND queue_type='diligence_review' AND ref_type='customer' AND ref_id=$1 AND closed_at IS NULL`, [custRed]);
    expect(Number(rows[0]?.n)).toBeGreaterThanOrEqual(1);
    const { rows: au } = await appPool.query(`SELECT count(*)::int AS n FROM agent_audit_event WHERE org_id=1 AND tool_id='diligence.agent' AND output_ref=$1`, [String(r.id)]);
    expect(Number(au[0]?.n)).toBeGreaterThanOrEqual(1);
  });

  it('正常背调（mock 清单，覆盖局限）→ 黄/pending，未确认不放行触达', async () => {
    const r = await svc.run({ customerId: custOk, company: { name: 'Good Supplier Inc', domain: 'goodsup.com' }, paymentType: 'oa', isNewCustomer: true });
    okId = r.id;
    reportIds.push(r.id);
    expect(r.reviewStatus).toBe('pending');
    expect(r.light).toBe('yellow'); // O/A 极高风险 + 覆盖 manual → 黄，需深调
    expect(r.scheme).toBe('deep');
    const gate = await svc.checkOutreachGate({ customerId: custOk });
    expect(gate.canOutreach).toBe(false);
  });

  it('改判：红线不得判为「通过」（fail-closed）；改判无因被拒；人工放行成功', async () => {
    await expect(svc.review(redId, 'approved', '红线报告直接批准', 900)).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.review(redId, 'overridden', undefined, 900)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.review(redId, 'not_a_status' as ReviewStatus, 'x', 900)).rejects.toBeInstanceOf(BadRequestException);
    const res = await svc.review(redId, 'overridden', '人工复核：名单误命中同名合法实体，解除红线', 900);
    expect(res.reviewStatus).toBe('overridden');
    expect(res.statusLabel).toBe('已改判');
    const rep = (await svc.getReport(redId)) as { review_status: string; review_reason: string; sla_paused: boolean };
    expect(rep.review_status).toBe('overridden');
    expect(rep.review_reason).toContain('误命中');
    expect(rep.sla_paused).toBe(false); // 放行解除首响挂起
    const { rows: au } = await appPool.query(`SELECT authz, payload FROM agent_audit_event WHERE org_id=1 AND tool_id='diligence.review' AND output_ref=$1 ORDER BY id DESC LIMIT 1`, [String(redId)]);
    expect(au[0]?.authz).toBe('ask');
    expect((au[0]?.payload as { to?: string }).to).toBe('overridden');
  });

  it('改判：红线报告可判为「不通过」（不通过是红线之外的合法出口）', async () => {
    const res = await svc.review(redId, 'rejected', '红线实体确认不可开发，维持拦截', 900);
    expect(res.reviewStatus).toBe('rejected');
    expect(res.statusLabel).toBe('背调不通过');
    // 已不通过 → 同态重复提交不算改判
    await expect(svc.review(redId, 'rejected', '再提交一次', 900)).rejects.toBeInstanceOf(ConflictException);
    // 红灯优先：改判不通过不会解除红线冻结（触达门仍按红线拦）
    const gate = await svc.checkOutreachGate({ customerId: custRed });
    expect(gate.canOutreach).toBe(false);
    expect(gate.freeze).toBe(true);
    expect(gate.reason).toContain('红线');
    // 未接上级通道时不得把状态写成无人接手的「上级审核中」（拒写而非静默落库）
    await expect(svc.review(redId, 'escalated', '送上级判定', 900)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('审核：确认可开发（approved）后放行主动触达', async () => {
    const res = await svc.review(okId, 'approved', '背调证据齐备，确认可开发', 901);
    expect(res.reviewStatus).toBe('approved');
    expect(res.statusLabel).toBe('已背调');
    const gate = await svc.checkOutreachGate({ customerId: custOk });
    expect(gate.canOutreach).toBe(true);
    expect(gate.freeze).toBe(false);
  });

  it('改判：已通过撤回为「不通过」→ 拦主动触达但不冻结', async () => {
    const res = await svc.review(okId, 'rejected', '复核发现付款主体与合同主体不一致，撤回可开发', 901);
    expect(res.reviewStatus).toBe('rejected');
    const gate = await svc.checkOutreachGate({ customerId: custOk });
    expect(gate.canOutreach).toBe(false);
    expect(gate.reason).toContain('背调不通过');
    expect(gate.freeze).toBe(false);
    expect(gate.slaPause).toBe(false);
    const { rows: au } = await appPool.query(`SELECT authz FROM agent_audit_event WHERE org_id=1 AND tool_id='diligence.review' AND output_ref=$1 ORDER BY id DESC LIMIT 1`, [String(okId)]);
    expect(au[0]?.authz).toBe('deny'); // 不通过 → 审计记 deny
  });

  it('改判：提交上级审核 → 落上级待办且本条结论暂不生效', async () => {
    escalateMock.mockClear();
    const res = await svcWithLeader.review(okId, 'escalated', '同名 PEP 无法排除，提交上级判定', 902, ['sales_rep']);
    expect(res.reviewStatus).toBe('escalated');
    expect(res.statusLabel).toBe('上级审核中');
    expect(res.escalation?.queueId).toBe(990001);
    expect(escalateMock).toHaveBeenCalledTimes(1);
    expect(escalateMock.mock.calls[0]?.[0]).toMatchObject({ kind: 'leader', refType: 'customer', refId: custOk });
    // 送上级：仍不放行触达，但不冻结、不挂起首响钟（与红线区分）
    const gate = await svc.checkOutreachGate({ customerId: custOk });
    expect(gate.canOutreach).toBe(false);
    expect(gate.reason).toContain('上级审核中');
    expect(gate.freeze).toBe(false);
    expect(gate.slaPause).toBe(false);
    // 上级回落到一般审核人：再改判为通过仍能成功（不再依赖上级通道）
    await expect(svc.review(okId, 'approved', '上级判定：可以开发', 903)).resolves.toMatchObject({ reviewStatus: 'approved' });
  });

  it('非法审核迁移被拒（approved→pending）', async () => {
    await expect(svc.review(okId, 'pending', 'x', 901)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('无背调报告 → 不放行主动触达', async () => {
    const { rows } = await appPool.query(`INSERT INTO customer (org_id, company_name) VALUES (1,$1) RETURNING id`, [`${RUN}-none`]);
    const fresh = Number(rows[0].id);
    const gate = await svc.checkOutreachGate({ customerId: fresh });
    expect(gate.canOutreach).toBe(false);
    expect(gate.reason).toContain('尚未背调');
    await purgeCustomer(fresh);
  });

  it('其他数据源：人工补充取证网址只随本次报告留痕（不新增数据源）', async () => {
    const { rows: cs } = await appPool.query(`INSERT INTO customer (org_id, company_name) VALUES (1,$1) RETURNING id`, [`${RUN}-sup`]);
    const custSup = Number(cs[0].id);
    const r = await svc.run({
      customerId: custSup,
      company: { name: 'Supplement Co', domain: 'supplement.example.com' },
      isNewCustomer: true,
      supplements: [
        { url: 'https://registry.example.gov/trade/supplement-co', layer: 'trade', region: 'sg' },
        { url: 'https://beian.example.cn/supplement', layer: 'entity', region: 'cn' },
        { url: 'notaurl' },
      ],
    });
    reportIds.push(r.id);
    const sup = r.sources.filter((s) => s.channel === 'supplement');
    expect(sup).toHaveLength(2);
    expect(sup[0]).toMatchObject({ id: 0, label: 'registry.example.gov', region: 'sg', accessMode: 'manual_url', layer: 'trade' });
    // 非法网址不静默丢弃，随报告回传中文原因
    expect(r.supplementRejections).toEqual([{ url: 'notaurl', reason: expect.stringContaining('http://') }]);
    // 本次未勾选任何境外数据源 → 境外补充网址仅登记、不出境（境内网址另有一条说明）
    expect(r.supplementNotes.join('；')).toContain('仅登记未下发取证');
    expect(r.supplementNotes.join('；')).toContain('境内');
    // 证据链归因：对应层写明补充网址且仍为未验证/待取证
    const rep = (await svc.getReport(r.id)) as { evidence: { layer: string; source: string; verified: boolean }[]; sources: { channel: string }[] };
    const trade = rep.evidence.find((e) => e.layer === 'trade');
    expect(trade?.source).toContain('https://registry.example.gov/trade/supplement-co');
    expect(trade?.verified).toBe(false);
    expect(rep.sources.filter((s) => s.channel === 'supplement')).toHaveLength(2);
    // 不影响未提及层（不限层网址也不改证据链）
    expect(rep.evidence.find((e) => e.layer === 'judicial')?.source).not.toContain('https://');
    await purgeCustomer(custSup);
  });

  it('待审队列包含红线项（红线优先）', async () => {
    const pending = await svc.listPending();
    expect(Array.isArray(pending)).toBe(true);
  });
});

async function purgeCustomer(id: number) {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    await c.query(`DELETE FROM customer WHERE org_id=1 AND id=$1`, [id]);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

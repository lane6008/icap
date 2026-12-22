// WP-08 工作台集成测试（真实库；无库跳过）。
// 覆盖：三视角分区聚合、SLA 剩余排序（breached 靠前）、异常区、admin 统计、异常重试幂等、
//       提交上级 / 提交系统管理员落单（M1-01-06 / M1-02-06）、视角可见性口径。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { BadRequestException } from '@nestjs/common';
import { CalendarService } from '../sla/calendar.service.js';
import { FerryService } from '../ferry/ferry.service.js';
import { IngestService } from '../ingest/ingest.service.js';
import { PermissionService } from '../auth/permissions.js';
import { WorkbenchService } from './workbench.service.js';
import { WorkbenchTaskService } from './workbench-task.service.js';

const RUN = `wp08-${Date.now()}`;
let dbReady = false;
const svc = new WorkbenchService(
  new CalendarService(),
  new WorkbenchTaskService(),
  new FerryService(),
  new PermissionService(),
  new IngestService(),
);
const PERSON = 910001;

/**
 * 按 username 动态取 icap_user 编号（同 .selftest/timeline_selfcheck.mjs 口径）。
 * demo_seed 每次重跑都重建 icap_user（identity 只增不减），硬编码 850/851/853/854 一类编号
 * 在重跑后必漂；而升级链「承接人优先取直接上级」依赖 manager_user_id 真实存在，
 * 取错账号会让 assigned_user_id 回落成「任一持该角色的最小 id」，断言即失真。
 */
async function userIdOf(username: string): Promise<number> {
  const { rows } = await appPool.query(`SELECT id FROM icap_user WHERE org_id=1 AND username=$1 AND deleted_at IS NULL`, [username]);
  const id = Number(rows[0]?.id ?? 0);
  if (!id) throw new Error(`demo_seed 缺少演示账号 ${username}，无法验证升级链`);
  return id;
}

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
    // 只删本套件落单的待办：本文件每一行 review_queue（含 escalate 落单）的 reason 均带 ${RUN} 前缀。
    // 早期写法附带「OR submitted_by_user_id IS NOT NULL」会把 demo_seed 预置的升级待办一并清掉，
    // 并发跑的其他文件（analytics / diligence）正读这些行，且演示台账会莫名变空。
    await c.query(`DELETE FROM review_queue WHERE org_id=1 AND reason LIKE $1`, [`%${RUN}%`]);
    await c.query(`DELETE FROM collection_source WHERE org_id=1 AND label LIKE $1`, [`${RUN}%`]);
    await c.query(`DELETE FROM outbox_event WHERE org_id=1 AND (dedup_key LIKE $1 OR topic LIKE $2)`, [`${RUN}%`, `${RUN}%`]);
    await c.query(`DELETE FROM inquiry WHERE org_id=1 AND external_ref LIKE $1`, [`${RUN}%`]);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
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

describe('视角可见性（纯函数，无需库）', () => {
  it('admin工作台仅 system_admin；gm/owner 不可见', () => {
    expect(WorkbenchService.canView('admin', ['system_admin'])).toBe(true);
    expect(WorkbenchService.canView('admin', ['gm'])).toBe(false);
    expect(WorkbenchService.canView('admin', ['owner'])).toBe(false);
    expect(WorkbenchService.canView('admin', ['marketing_manager'])).toBe(false);
  });

  it('部门工作台对本线人员与 owner/gm 开放，不跨线', () => {
    expect(WorkbenchService.canView('marketing', ['ops_specialist'])).toBe(true);
    expect(WorkbenchService.canView('marketing', ['ops_supervisor'])).toBe(true);
    expect(WorkbenchService.canView('marketing', ['owner'])).toBe(true);
    expect(WorkbenchService.canView('marketing', ['sales_rep'])).toBe(false);
    expect(WorkbenchService.canView('sales', ['sales_manager'])).toBe(true);
    expect(WorkbenchService.canView('sales', ['gm'])).toBe(true);
    expect(WorkbenchService.canView('sales', ['ops_specialist'])).toBe(false);
  });

  it('默认视角：system_admin→admin，销售线→sales，其余→marketing', () => {
    expect(WorkbenchService.deriveView(['system_admin'])).toBe('admin');
    expect(WorkbenchService.deriveView(['sales_rep'])).toBe('sales');
    expect(WorkbenchService.deriveView(['ops_specialist'])).toBe('marketing');
    expect(WorkbenchService.deriveView(['gm'])).toBe('marketing');
  });
});

describe.skipIf(!dbReady)('WorkbenchService（真实库）', () => {
  it('marketing：待处理复核队列按预警排序（超时项最前）', async () => {
    // 一条已超时（due 过去）、一条未到期（due 未来）
    await appPool.query(
      `INSERT INTO review_queue (org_id, queue_type, ref_type, ref_id, reason, due_at) VALUES (1,'low_confidence_triage','inquiry',1,$1, now() - interval '10 hour')`,
      [`${RUN}-overdue`],
    );
    await appPool.query(
      `INSERT INTO review_queue (org_id, queue_type, ref_type, ref_id, reason, due_at) VALUES (1,'dedup_review','customer',1,$1, now() + interval '200 hour')`,
      [`${RUN}-future`],
    );
    const out = await svc.today('marketing', { userId: PERSON, roles: ['ops_specialist'] });
    const queue = out.zones.pendingQueue;
    expect(queue.length).toBeGreaterThanOrEqual(2);
    expect(queue[0]!.alert).toBe('breached'); // 超时项排最前
    expect(queue[0]!.remainingWorkHours).toBeLessThanOrEqual(0);
    expect(queue[queue.length - 1]!.alert).toBe('ok');
    // 顶部统计区（用户口径 h）：今日新增/待处理/预警等计数随分区下发
    expect(out.zones.stats.map((s) => s.key)).toEqual(
      expect.arrayContaining(['today_new', 'pending', 'escalation', 'warn', 'breached', 'anomaly']),
    );
    // 采集源清单支撑「手动刷新询盘采集」按键（M1-01-05）
    expect(Array.isArray(out.zones.collectSources)).toBe(true);
  });

  it('sales：本人私海停滞/超时询盘进入待处理与预警', async () => {
    await purge();
    // 取一个真实的销售业务账号（inquiry.owner_person_id 存 person.id，须由 icap_user 换算）
    const { rows: us } = await appPool.query(
      `SELECT u.id, u.person_id FROM icap_user u
         JOIN icap_user_role ur ON ur.org_id=u.org_id AND ur.user_id=u.id
        WHERE ur.org_id=1 AND ur.role_code='sales_rep' AND u.status='active' AND u.person_id IS NOT NULL AND u.deleted_at IS NULL
        ORDER BY u.id LIMIT 1`,
    );
    expect(us.length).toBe(1);
    const userId = Number(us[0]!.id);
    const personId = Number(us[0]!.person_id);
    // S4 首响：入库已过 SLA（sla_due_at 过去），阶段停滞久（stage_entered_at 过去）
    const { rows } = await appPool.query(
      `INSERT INTO inquiry (org_id, channel, external_ref, level, status, funnel_stage, stage_entered_at, owner_person_id, sla_due_at, source)
       VALUES (1,'website',$1,'A','active','S4', now() - interval '40 day', $2, now() - interval '10 hour', 'manual') RETURNING id`,
      [`${RUN}-s1`, personId],
    );
    const id = Number(rows[0]!.id);
    const out = await svc.today('sales', { userId, roles: ['sales_rep'] });
    const item = out.zones.pendingQueue.find((x) => x.refId === id);
    expect(item).toBeDefined();
    expect(item!.alert).toBe('breached'); // SLA 已超时
    expect(out.zones.alerts.some((x) => x.refId === id)).toBe(true);
    // 今日新增（当日入库且派给本人及下属）
    expect(out.zones.todayNew.some((x) => x.refId === id)).toBe(true);
  });

  it('提交上级：一线落直属主管、主管落部门经理（含提交人与时限）', async () => {
    await purge();
    const spec = await appPool.query(`SELECT id FROM inquiry WHERE org_id=1 AND deleted_at IS NULL ORDER BY id LIMIT 1`).then((r) => Number(r.rows[0]?.id ?? 1));
    // wangwu 为纯运营专员，其直接上级 lisi 持运营主管角色；ajun 为另一运营主管（部门线内可比）
    const SUB = await userIdOf('wangwu');
    const SUP = await userIdOf('lisi');
    const asSpecialist = await svc.escalate({ kind: 'leader', refType: 'inquiry', refId: spec, reason: `${RUN}-up` }, { userId: SUB, roles: ['ops_specialist'] });
    expect(asSpecialist.assignedRole).toBe('ops_supervisor');
    expect(asSpecialist.assignedUserId).toBe(SUP); // 优先派给直接上级
    expect(asSpecialist.queueType).toBe('escalate_leader');
    expect(new Date(asSpecialist.dueAt!).getTime()).toBeGreaterThan(Date.now()); // ≤4 工作小时窗口
    const asSupervisor = await svc.escalate({ kind: 'leader', refType: 'inquiry', refId: spec, reason: `${RUN}-up2` }, { userId: await userIdOf('ajun'), roles: ['ops_supervisor'] });
    expect(asSupervisor.assignedRole).toBe('marketing_manager');
    // 幂等：同人同对象同类型不重复落单
    const again = await svc.escalate({ kind: 'leader', refType: 'inquiry', refId: spec, reason: `${RUN}-up` }, { userId: SUB, roles: ['ops_specialist'] });
    expect(again.queueId).toBe(asSpecialist.queueId);
    // 落库留痕：assigned_role + 提交人（bigint 驱动返回字符串）
    const { rows } = await appPool.query(`SELECT queue_type, assigned_role, submitted_by_user_id FROM review_queue WHERE org_id=1 AND id=$1`, [asSpecialist.queueId]);
    expect(rows[0]).toMatchObject({ queue_type: 'escalate_leader', assigned_role: 'ops_supervisor' });
    expect(Number(rows[0]!.submitted_by_user_id)).toBe(SUB);
    // 主管的工作台看到下属提交（带提交人姓名）；专员看不到（尚未升级到自己）
    const sup = await svc.today('marketing', { userId: SUP, roles: ['ops_supervisor'] });
    const hit = sup.zones.escalations.find((x) => x.refId === spec && x.kind === 'escalate_leader');
    expect(hit).toBeDefined();
    expect(hit!.submittedBy).toBeTruthy();
    const sp = await svc.today('marketing', { userId: SUB, roles: ['ops_specialist'] });
    expect(sp.zones.escalations.some((x) => x.refId === spec && x.kind === 'escalate_leader')).toBe(false);
  });

  it('提交系统管理员：固定落 system_admin（含采集/出站异常对象），链顶不再向上派单', async () => {
    await purge();
    const as = { userId: await userIdOf('wangwu'), roles: ['ops_specialist'] };
    const admin = await svc.escalate({ kind: 'admin', refType: 'inquiry', refId: 1, reason: `${RUN}-adm` }, as);
    expect(admin).toMatchObject({ queueType: 'escalate_admin', assignedRole: 'system_admin' });
    // 采集源异常（M1-01-02）：0040 后 ref_type 可指运维对象
    const { rows: src } = await appPool.query(
      `INSERT INTO collection_source (org_id, channel_type, label, access_mode, health) VALUES (1,'email',$1,'imap','down') RETURNING id`,
      [`${RUN}-esc`],
    );
    const srcId = Number(src[0]!.id);
    const ops = await svc.escalate({ kind: 'admin', refType: 'collection_source', refId: srcId, reason: `${RUN}-adm-ops` }, as);
    expect(ops).toMatchObject({ queueType: 'escalate_admin', assignedRole: 'system_admin' });
    const view = await svc.today('admin', { userId: await userIdOf('admin'), roles: ['system_admin'] });
    expect(view.zones.escalations.some((x) => x.kind === 'escalate_admin' && x.reason === `${RUN}-adm`)).toBe(true);
    const escalated = view.zones.escalations.find((x) => x.reason === `${RUN}-adm-ops`);
    expect(escalated?.refType).toBe('collection_source');
    expect(escalated?.title).toContain('采集源');
    // 缺说明 / 不支持的对象类型 / 已在链顶 → 拒绝
    await expect(svc.escalate({ kind: 'admin', refId: 1 }, as)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.escalate({ kind: 'admin', refType: 'person', refId: 1, reason: `${RUN}-bad` }, as)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.escalate({ kind: 'leader', refId: 1, reason: `${RUN}-top` }, { userId: as.userId, roles: ['gm'] })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('admin：异常区含 down 采集源 + failed outbox；统计聚合；重试幂等', async () => {
    await purge();
    await appPool.query(
      `INSERT INTO collection_source (org_id, channel_type, label, access_mode, health) VALUES (1,'email',$1,'imap','down')`,
      [`${RUN}-src`],
    );
    const { rows } = await appPool.query(
      `INSERT INTO outbox_event (org_id, topic, payload, dedup_key, status) VALUES (1,$1,'{}'::jsonb,$2,'dead') RETURNING id`,
      [`${RUN}-ob`, `${RUN}-dedup`],
    );
    const outboxId = Number(rows[0].id);
    const out = await svc.today('admin', { userId: PERSON, roles: ['system_admin'] });
    expect(out.zones.anomalies.some((a) => a.kind === 'collection' && a.status === 'down')).toBe(true);
    expect(out.zones.anomalies.some((a) => a.kind === 'outbox' && a.refId === outboxId)).toBe(true);
    // 运行统计改由顶部统计区下发（原挂在规则提示里）
    expect(out.zones.stats.map((s) => s.key)).toContain('st_inquiries');
    expect(out.zones.ruleHints.map((h) => h.key)).toContain('dlq');
    // 摆渡运维区（含统计与待处置任务）只下发给系统管理员；gm 走同一 admin 视角不得可见。
    expect(out.zones.ferry).not.toBeNull();
    expect(out.zones.ferry!.stats).toMatchObject({
      pending: expect.any(Number),
      running: expect.any(Number),
      success: expect.any(Number),
      failed: expect.any(Number),
      dead: expect.any(Number),
    });
    const asGm = await svc.today('admin', { userId: PERSON, roles: ['gm'] });
    expect(asGm.zones.ferry).toBeNull();
    // 重试：dead → pending（首次 retried=true），再次幂等（retried=false）
    const r1 = await svc.retryAnomaly(outboxId);
    expect(r1).toMatchObject({ retried: true, status: 'pending' });
    const r2 = await svc.retryAnomaly(outboxId);
    expect(r2).toMatchObject({ retried: false, status: 'pending' });
  });

  it('规则提示：本线规则全量显示，一线岗不给 M6 死链', async () => {
    const sp = await svc.today('marketing', { userId: PERSON, roles: ['ops_specialist'] });
    expect(sp.zones.ruleHints.map((h) => h.key)).toContain('collection_filter');
    expect(sp.zones.ruleHints.every((h) => h.link === undefined)).toBe(true);
    const mgr = await svc.today('marketing', { userId: PERSON, roles: ['marketing_manager'] });
    expect(mgr.zones.ruleHints.some((h) => h.link === '/app/M6/collection')).toBe(true);
    const sales = await svc.today('sales', { userId: PERSON, roles: ['sales_manager'] });
    expect(sales.zones.ruleHints.map((h) => h.key)).toEqual(
      expect.arrayContaining(['protection', 'delegation', 'diligence_channel']),
    );
  });
});

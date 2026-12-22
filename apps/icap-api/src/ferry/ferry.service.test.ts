// WP-10 摆渡 + DB 自检集成测试（真实库；无库跳过）。
// 覆盖：入队防环/最小化/入审计/幂等、领取租约心跳、结果状态机、DLQ 重放、回调防重放/无密钥、自检九项，
//       以及 M9-02 通道配置（icap_setting 存储 + 掩码回显 + 敏感项留空不改 + 校验拒收 + 驱动回调策略）与任务全量列表。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { appPool, ownerPool } from '@icap/db';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { DEFAULT_FERRY_CHANNEL } from '@icap/domain';
import { FerryService } from './ferry.service.js';
import { DbcheckService } from '../dbcheck/dbcheck.service.js';

const RUN = `wp10-${Date.now()}`;
let dbReady = false;
const ferry = new FerryService();
const dbcheck = new DbcheckService();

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
    await c.query(`DELETE FROM ferry_task WHERE org_id=1 AND task_id LIKE $1`, [`${RUN}%`]);
    await c.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND payload->>'taskId' LIKE $1`, [`${RUN}%`]);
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

describe.skipIf(!dbReady)('FerryService（真实库）', () => {
  it('入队：前缀防环 + 出境清单最小化 + 100% 入审计', async () => {
    const r = await ferry.enqueue({
      taskId: `${RUN}-t1`,
      direction: 'outbound',
      prefix: 'tasks/2026/',
      manifest: [
        { field: 'domain', value: 'acme.com' },
        { field: 'publicCompanyName', value: 'ACME' },
        { field: 'email', value: 'pii@acme.com' }, // PII 拒绝
        { field: 'phone', value: '13900000000' }, // PII 拒绝
      ],
    });
    expect(r.allowed).toHaveLength(2);
    expect(r.blocked).toBe(2);
    const { rows } = await appPool.query(`SELECT count(*)::int AS n FROM agent_audit_event WHERE org_id=1 AND payload->>'taskId'=$1`, [`${RUN}-t1`]);
    expect(Number(rows[0]?.n ?? 0)).toBeGreaterThanOrEqual(1);
  });

  it('入队：前缀与方向不符（疑似复制回环）拒绝', async () => {
    await expect(ferry.enqueue({ taskId: `${RUN}-loop`, direction: 'outbound', prefix: 'results/a.json' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('入队：同 task_id 幂等不重复建档', async () => {
    await ferry.enqueue({ taskId: `${RUN}-dup`, direction: 'outbound', prefix: 'tasks/x', manifest: [{ field: 'domain', value: 'a.com' }] });
    await ferry.enqueue({ taskId: `${RUN}-dup`, direction: 'outbound', prefix: 'tasks/x', manifest: [{ field: 'domain', value: 'a.com' }] });
    const { rows } = await appPool.query(`SELECT count(*)::int AS n FROM ferry_task WHERE org_id=1 AND task_id=$1`, [`${RUN}-dup`]);
    expect(Number(rows[0]?.n)).toBe(1);
  });

  it('领取→心跳→成功（终态不可逆）', async () => {
    await ferry.enqueue({ taskId: `${RUN}-flow`, direction: 'outbound', prefix: 'tasks/f', manifest: [] });
    const claimed = await ferry.claimNext(`${RUN}-worker`, { taskId: `${RUN}-flow` });
    expect(claimed?.taskId).toBe(`${RUN}-flow`);
    const hb = await ferry.heartbeat(claimed!.taskId, claimed!.attempt, `${RUN}-worker`);
    expect(hb.ok).toBe(true);
    const ok = await ferry.reportResult(claimed!.taskId, claimed!.attempt, 'success');
    expect(ok.status).toBe('success');
    // 终态再改 → 非法
    await expect(ferry.reportResult(claimed!.taskId, claimed!.attempt, 'failed')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('失败达上限入 DLQ → 一键重放复位 pending', async () => {
    await ferry.enqueue({ taskId: `${RUN}-dead`, direction: 'inbound', prefix: 'results/r', manifest: [], maxAttempts: 1 });
    const claimed = await ferry.claimNext(`${RUN}-worker`, { taskId: `${RUN}-dead` });
    expect(claimed?.taskId).toBe(`${RUN}-dead`);
    const res = await ferry.reportResult(claimed!.taskId, claimed!.attempt, 'failed', 'boom');
    expect(res.status).toBe('dead');
    const dlq = await ferry.listDlq();
    const item = dlq.find((x) => (x as { task_id: string }).task_id === `${RUN}-dead`) as { id: number } | undefined;
    expect(item).toBeDefined();
    const rq = await ferry.requeue(item!.id, 999);
    expect(rq.ok).toBe(true);
    const { rows } = await appPool.query(`SELECT status FROM ferry_task WHERE org_id=1 AND task_id=$1 AND status='pending'`, [`${RUN}-dead`]);
    expect(rows.length).toBe(1);
  });

  it('摆渡任务列表：状态/方向/任务编号过滤 + 租约与出境条数派生列', async () => {
    await ferry.enqueue({ taskId: `${RUN}-list1`, direction: 'outbound', prefix: 'tasks/l1', manifest: [{ field: 'domain', value: 'a.com' }] });
    await ferry.enqueue({ taskId: `${RUN}-list2`, direction: 'inbound', prefix: 'results/l2', manifest: [] });
    const all = (await ferry.listTasks({ taskId: `${RUN}-list` })) as Record<string, unknown>[];
    expect(all).toHaveLength(2);
    expect(all.every((r) => String(r.task_id).startsWith(RUN))).toBe(true);
    const inb = (await ferry.listTasks({ direction: 'inbound', taskId: `${RUN}-list` })) as Record<string, unknown>[];
    expect(inb).toHaveLength(1);
    expect(inb[0]?.task_id).toBe(`${RUN}-list2`);
    const claimed = await ferry.claimNext(`${RUN}-w`, { taskId: `${RUN}-list1` });
    expect(claimed?.taskId).toBe(`${RUN}-list1`);
    const running = (await ferry.listTasks({ status: 'running', taskId: `${RUN}-list` })) as Record<string, unknown>[];
    expect(running).toHaveLength(1);
    expect(running[0]?.lease_owner).toBe(`${RUN}-w`);
    expect(running[0]?.lease_expired).toBe(false);
    expect(Number(running[0]?.export_count)).toBe(1);
    expect(Number(running[0]?.max_attempts)).toBe(3);
    // 空串过滤条件不得把结果滤空（视作未传）
    expect(((await ferry.listTasks({ status: '', taskId: `${RUN}-list` })) as unknown[]).length).toBe(2);
  });

  it('回调：时间戳超窗拒绝（防重放）；无密钥拒绝', async () => {
    const oldTs = String(Date.now() - 600_000);
    expect(() => ferry.verifyCallback({ rawBody: '{}', timestamp: oldTs })).toThrow(UnauthorizedException);
    // 新时间戳但密钥未配置 → NO_SECRET
    expect(() => ferry.verifyCallback({ rawBody: '{}', timestamp: String(Date.now()) })).toThrow(UnauthorizedException);
  });
});

// —— 通道配置（M9-02）：用例结束必须恢复库内基线，避免污染其他用例与 live 库 ——
const chan = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...DEFAULT_FERRY_CHANNEL,
  cnAccessKeyId: 'LTAI-cn-id',
  sgAccessKeyId: 'LTAI-sg-id',
  cnAccessKeySecret: 'sk-cn',
  sgAccessKeySecret: 'sk-sg',
  callbackSecret: 'hmac-test',
  callbackIpAllowlist: ['203.0.113.9'],
  replicationStatus: 'enabled',
  ...over,
});

describe.skipIf(!dbReady)('FerryService 通道配置（真实库）', () => {
  let original: unknown = null;
  let hadRow = false;
  let userId = 0;
  const startedAt = new Date();

  beforeAll(async () => {
    const { rows } = await appPool.query(`SELECT value FROM icap_setting WHERE org_id=1 AND key='ferry.channel' LIMIT 1`);
    hadRow = rows.length > 0;
    original = rows[0]?.value ?? null;
    const u = await appPool.query(`SELECT id FROM icap_user WHERE org_id=1 ORDER BY id LIMIT 1`);
    userId = Number(u.rows[0]?.id ?? 0);
  });

  afterAll(async () => {
    const c = await ownerPool.connect();
    try {
      await c.query(`SET session_replication_role = replica`);
      if (!hadRow) await c.query(`DELETE FROM icap_setting WHERE org_id=1 AND key='ferry.channel'`);
      else await c.query(`UPDATE icap_setting SET value=$1::jsonb WHERE org_id=1 AND key='ferry.channel'`, [JSON.stringify(original)]);
      await c.query(
        `DELETE FROM agent_audit_event WHERE org_id=1 AND intent='ferry_config_update' AND created_at >= $1`,
        [startedAt],
      );
      await c.query(`RESET session_replication_role`);
    } finally {
      c.release();
    }
  });

  it('硬口径校验不过则拒收（不落库）', async () => {
    await expect(ferry.saveChannel(chan({ sgBucket: DEFAULT_FERRY_CHANNEL.cnBucket }), userId)).rejects.toBeInstanceOf(BadRequestException);
    await expect(ferry.saveChannel(chan({ callbackUrl: 'http://api.icap.com/ferry/callback' }), userId)).rejects.toBeInstanceOf(BadRequestException);
    await expect(ferry.saveChannel(chan({ outboundPrefixes: ['inquiry/'] }), userId)).rejects.toBeInstanceOf(BadRequestException);
    await expect(ferry.saveChannel(chan({ replicateDeletions: true }), userId)).rejects.toBeInstanceOf(BadRequestException);
    const { rows } = await appPool.query(`SELECT value FROM icap_setting WHERE org_id=1 AND key='ferry.channel'`);
    expect(rows[0]?.value ?? null).toEqual(original);
  });

  it('保存后回显剥除敏感项，只给 secrets_set 与就绪度/门禁摘要', async () => {
    const saved = await ferry.saveChannel(chan(), userId);
    expect(saved.ok).toBe(true);
    const view = await ferry.getChannel(true);
    const cfg = view.config as Record<string, unknown>;
    expect(cfg.cnAccessKeySecret).toBeUndefined();
    expect(cfg.sgAccessKeySecret).toBeUndefined();
    expect(cfg.callbackSecret).toBeUndefined();
    expect(cfg.cnBucket).toBe(DEFAULT_FERRY_CHANNEL.cnBucket);
    expect((view.secrets_set as string[]).sort()).toEqual(['callbackSecret', 'cnAccessKeySecret', 'sgAccessKeySecret']);
    expect(view.configured).toBe(true);
    expect(String(view.channel)).toContain('⇄');
    expect(view.ready).toBe(true); // 凭据/规则/白名单齐备且门禁未拦 sample
    expect((saved.secrets_set as string[]).length).toBeGreaterThanOrEqual(3);
    // 明文密钥不得出现在审计 payload
    const a = await appPool.query(
      `SELECT payload FROM agent_audit_event WHERE org_id=1 AND intent='ferry_config_update' ORDER BY id DESC LIMIT 1`,
    );
    expect(JSON.stringify(a.rows[0]?.payload ?? {})).not.toContain('hmac-test');
    expect(Array.isArray((a.rows[0]?.payload as { changedKeys: unknown[] }).changedKeys)).toBe(true);
  });

  it('敏感项留空即不改；非敏感项整体替换', async () => {
    await ferry.saveChannel(chan({ cnBucket: 'icap-cn-keep-secret' }), userId);
    await ferry.saveChannel(
      chan({ cnBucket: 'icap-cn-renamed', cnAccessKeySecret: '', sgAccessKeySecret: '', callbackSecret: '' }),
      userId,
    );
    const { rows } = await appPool.query(`SELECT value FROM icap_setting WHERE org_id=1 AND key='ferry.channel'`);
    const v = rows[0]?.value as Record<string, unknown>;
    expect(v.cnBucket).toBe('icap-cn-renamed');
    expect(v.cnAccessKeySecret).toBe('sk-cn');
    expect(v.sgAccessKeySecret).toBe('sk-sg');
    expect(v.callbackSecret).toBe('hmac-test');
  });

  it('通道配置驱动租约与回调策略（防重放窗口/限流/IP 白名单/密钥）', async () => {
    await ferry.saveChannel(chan({ replayWindowSec: 300, rateLimitPerMin: 2, leaseTtlSec: 120 }), userId);
    const p = await ferry.callbackPolicy();
    expect(p.replayWindowMs).toBe(300_000);
    expect(p.rateLimitPerMin).toBe(2);
    expect(p.ipAllowlist).toEqual(['203.0.113.9']);
    expect(p.secret).toBe('hmac-test');
    // 限流 2/分：第 3 次即使签名正确也被拒（用独立实例隔离进程内计数）
    const solo = new FerryService();
    await ferry.enqueue({ taskId: `${RUN}-cb`, direction: 'outbound', prefix: 'tasks/cb', manifest: [] });
    const ts = String(Date.now());
    const signature = createHmac('sha256', 'hmac-test').update(`${ts}.{}`).digest('hex');
    const call = (): unknown => solo.verifyCallback({ rawBody: '{}', timestamp: ts, signature, ip: '203.0.113.9', policy: p });
    expect(call()).toEqual({ ok: true });
    expect(call()).toEqual({ ok: true });
    expect(() => call()).toThrow(UnauthorizedException);
    // 不在白名单的来源 IP → 拒
    expect(() => solo.verifyCallback({ rawBody: '{}', timestamp: ts, signature, ip: '198.51.100.1', policy: p })).toThrow(UnauthorizedException);
  });
});

describe.skipIf(!dbReady)('DbcheckService（真实库）', () => {
  it('全量自检：连接 ok + 九项齐全 + 汇总口径', async () => {
    const r = await dbcheck.runAll();
    expect(r.checks).toHaveLength(9);
    const conn = r.checks.find((c) => c.id === 'connection');
    expect(conn?.status).toBe('ok');
    expect(['healthy', 'degraded']).toContain(r.overall);
    const idt = r.checks.find((c) => c.id === 'identity_tables');
    expect(idt?.status).toBe('ok');
  });
});

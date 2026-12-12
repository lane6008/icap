// WP-16 飞书集成 + 出站 + 临时密码直发 + 二次因子 集成测试（真实库；无库跳过）。
// 纪律：mock 传输（ICAP_FEISHU_ENABLED 未设 → 不发网络，结论确定可测）。覆盖验收：
//   出站端到端可达且失败自动降级；PII 全文出域=0（digest 已脱敏）；临时密码绑定直发不回传明文、
//   未绑定一次性展示；入站事件幂等（同 dedupe 不二次入库）；验证码仅存哈希、单次消费、限尝试、过期即失效。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { appPool, ownerPool } from '@icap/db';
import { AuthService } from '../auth/auth.service.js';
import { hashPassword } from '../auth/password.js';
import { FeishuService } from './feishu.service.js';

const RUN = `wp16-${Date.now()}`;
const svc = new FeishuService(new AuthService());
let dbReady = false;

// 确保 mock 模式（无网络、投递即时成功）
delete process.env.ICAP_FEISHU_ENABLED;

const userIds: number[] = [];
let boundUser = 0; // 已绑定 open_id
let unboundUser = 0; // 未绑定

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

async function mkUser(username: string, openId: string | null): Promise<number> {
  const r = await appPool.query(
    `INSERT INTO icap_user (org_id, username, display_name, password_hash, feishu_open_id) VALUES (1,$1,$1,'x',$2) RETURNING id`,
    [username, openId],
  );
  const id = Number(r.rows[0].id);
  userIds.push(id);
  return id;
}

// 预置一个已知明文验证码的挑战行（consume 走哈希比对，明文不外泄；此处仅为可断言而由测试持有）
async function seedChallenge(userId: number, purpose: string, code: string, opts: { attempts?: number; ttlMinutes?: number } = {}): Promise<void> {
  const { hash, algo } = await hashPassword(code);
  const ttl = String(opts.ttlMinutes ?? 5);
  await appPool.query(
    `INSERT INTO icap_verify_challenge (org_id, user_id, purpose, code_hash, alg, attempts, expires_at)
     VALUES (1,$1,$2,$3,$4,$5, now() + ($6 || ' minutes')::interval)`,
    [userId, purpose, hash, algo, opts.attempts ?? 0, ttl],
  );
}

async function activeChallenge(userId: number, purpose: string): Promise<{ attempts: number; consumed: boolean } | null> {
  const { rows } = await appPool.query(
    `SELECT attempts, consumed_at IS NOT NULL AS consumed FROM icap_verify_challenge
      WHERE org_id=1 AND user_id=$1 AND purpose=$2 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1`,
    [userId, purpose],
  );
  if (rows.length === 0) return null;
  return { attempts: Number(rows[0].attempts), consumed: Boolean(rows[0].consumed) };
}

async function purge() {
  const c = await ownerPool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    if (userIds.length) {
      await c.query(`DELETE FROM feishu_event WHERE org_id=1 AND user_id = ANY($1::bigint[])`, [userIds]);
      await c.query(`DELETE FROM icap_verify_challenge WHERE org_id=1 AND user_id = ANY($1::bigint[])`, [userIds]);
      await c.query(`DELETE FROM agent_audit_event WHERE org_id=1 AND actor_id = ANY($1::bigint[]) AND intent='feishu'`, [userIds]);
    }
    await c.query(`DELETE FROM feishu_event WHERE org_id=1 AND dedupe_key LIKE $1`, [`${RUN}%`]);
    if (userIds.length) await c.query(`DELETE FROM icap_user WHERE id = ANY($1::bigint[])`, [userIds]);
    await c.query(`RESET session_replication_role`);
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  if (!dbReady) return;
  boundUser = await mkUser(`${RUN}-bound`, `${RUN}_ou_bound`);
  unboundUser = await mkUser(`${RUN}-unbound`, null);
});

afterAll(async () => {
  if (!dbReady) return;
  await purge();
  await appPool.end().catch(() => undefined);
  await ownerPool.end().catch(() => undefined);
});

describe.skipIf(!dbReady)('FeishuService (WP-16)', () => {
  it('绑定时 notifyUser 出站成功且 content_digest 已脱敏（PII 全文出域=0）', async () => {
    const res = await svc.notifyUser(boundUser, {
      title: '询盘提醒',
      body: '客户邮箱 alice@example.com 电话 13800001111 需尽快跟进',
      link: 'https://icap.example.com/inquiry/1',
      traceId: randomUUID(),
    });
    expect(res.mode).toBe('p2p');
    expect(res.status).toBe('sent');
    expect(res.degraded).toBe(false);
    const { rows } = await appPool.query(
      `SELECT status, channel, kind, content_digest FROM feishu_event WHERE org_id=1 AND user_id=$1 AND kind='notify' ORDER BY created_at DESC LIMIT 1`,
      [boundUser],
    );
    expect(rows.length).toBe(1);
    expect(rows[0].channel).toBe('bot_p2p');
    expect(rows[0].status).toBe('sent');
    // 摘要存在且不含原始邮箱/电话（脱敏后）
    expect(rows[0].content_digest).toBeTruthy();
    expect(rows[0].content_digest).not.toContain('alice@example.com');
    expect(rows[0].content_digest).not.toContain('13800001111');
  });

  it('未绑定 notifyUser 自动降级（degraded / one_time_display）', async () => {
    const res = await svc.notifyUser(unboundUser, { title: '提醒', body: '内容', traceId: randomUUID() });
    expect(res.degraded).toBe(true);
    expect(res.status).toBe('degraded');
    expect(res.mode).toBe('one_time_display');
  });

  it('临时密码绑定直发：delivered=true 且不回传明文，事件不落明文', async () => {
    const res = await svc.deliverTempPassword(boundUser, 'Tmp-Pwd-123', randomUUID());
    expect(res.delivered).toBe(true);
    expect(res.viaFeishu).toBe(true);
    expect(res.tempPassword).toBeUndefined(); // 管理员不见明文
    const { rows } = await appPool.query(
      `SELECT content_digest FROM feishu_event WHERE org_id=1 AND user_id=$1 AND kind='temp_password' ORDER BY created_at DESC LIMIT 1`,
      [boundUser],
    );
    expect(rows[0].content_digest).toBe('[REDACTED:credential]');
    expect(rows[0].content_digest).not.toContain('Tmp-Pwd-123');
  });

  it('临时密码未绑定：一次性展示兜底返回明文', async () => {
    const res = await svc.deliverTempPassword(unboundUser, 'Tmp-Pwd-999', randomUUID());
    expect(res.delivered).toBe(false);
    expect(res.viaFeishu).toBe(false);
    expect(res.tempPassword).toBe('Tmp-Pwd-999');
  });

  it('入站事件幂等：同 dedupe（event_id）二次不重复入库', async () => {
    const eventId = `${RUN}-inb-1`;
    const first = await svc.recordInbound({ eventId, openId: `${RUN}_ou_bound`, text: 'hello 客户询盘' });
    expect(first.duplicate).toBe(false);
    const second = await svc.recordInbound({ eventId, openId: `${RUN}_ou_bound`, text: 'hello 客户询盘' });
    expect(second.duplicate).toBe(true);
    const { rows } = await appPool.query(`SELECT count(*)::int AS n FROM feishu_event WHERE org_id=1 AND dedupe_key=$1`, [eventId]);
    expect(Number(rows[0]?.n)).toBe(1);
  });

  it('issueVerifyCode：仅存哈希、创建单条 active 挑战、不回传明文', async () => {
    const res = await svc.issueVerifyCode(boundUser, 'role_grant');
    expect(res.delivered).toBe(true);
    expect(res.viaFeishu).toBe(true);
    expect(res.ttlMinutes).toBeGreaterThan(0);
    // 无明文：返回体不含 code 字段
    expect((res as Record<string, unknown>).code).toBeUndefined();
    const { rows } = await appPool.query(
      `SELECT count(*)::int AS n FROM icap_verify_challenge WHERE org_id=1 AND user_id=$1 AND purpose='role_grant' AND consumed_at IS NULL`,
      [boundUser],
    );
    expect(Number(rows[0]?.n)).toBe(1);
  });

  it('consumeVerifyCode：正确码通过并单次消费（二次 NO_CHALLENGE）', async () => {
    await seedChallenge(boundUser, 'won_confirm', '246810');
    const ok = await svc.consumeVerifyCode(boundUser, 'won_confirm', '246810');
    expect(ok.ok).toBe(true);
    const again = await svc.consumeVerifyCode(boundUser, 'won_confirm', '246810');
    expect(again.ok).toBe(false);
    expect(again.reason).toBe('NO_CHALLENGE');
  });

  it('consumeVerifyCode：错误码 INVALID 且尝试次数 +1', async () => {
    await seedChallenge(boundUser, 'pw_reset', '112233');
    const bad = await svc.consumeVerifyCode(boundUser, 'pw_reset', '998877');
    expect(bad.ok).toBe(false);
    expect(bad.reason).toBe('INVALID');
    const ch = await activeChallenge(boundUser, 'pw_reset');
    expect(ch?.attempts).toBe(1);
  });

  it('consumeVerifyCode：格式非法 MALFORMED（非 6 位数字）', async () => {
    await seedChallenge(unboundUser, 'fmt', '112233');
    const r = await svc.consumeVerifyCode(unboundUser, 'fmt', 'abcdef');
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('MALFORMED');
  });

  it('consumeVerifyCode：超过尝试上限 TOO_MANY_ATTEMPTS', async () => {
    await seedChallenge(unboundUser, 'limit', '112233', { attempts: 5 });
    const r = await svc.consumeVerifyCode(unboundUser, 'limit', '112233');
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('TOO_MANY_ATTEMPTS');
  });

  it('consumeVerifyCode：过期挑战 EXPIRED', async () => {
    await seedChallenge(unboundUser, 'exp', '112233', { ttlMinutes: -1 });
    const r = await svc.consumeVerifyCode(unboundUser, 'exp', '112233');
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('EXPIRED');
  });
});

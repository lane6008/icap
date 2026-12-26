// M9-09 会话空闲超时（10~60 分钟，默认 15）与在线判定窗口（1~60 分钟，默认 5）实库集成测试。
// 测试全程备份并恢复原 icap_setting 配置，不污染运行环境。
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, ownerPool } from '@icap/db';
import { BadRequestException } from '@nestjs/common';
import { IdentityAdminService } from './identity-admin.service.js';
import { AuthService } from '../auth/auth.service.js';

const RUN = `m909-${Date.now()}`;
const PRESENCE_KEY = 'presence.heartbeat_ttl_seconds';
const IDLE_KEY = 'session.idle_timeout_minutes';
const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

const identity = new IdentityAdminService();
const auth = new AuthService();

let dbReady = false;
const backup = new Map<string, { value: unknown; updated_by: number | null }>();
let testUserId = 0;

try {
  await appPool.query('SELECT 1');
  dbReady = true;
} catch {
  dbReady = false;
}

async function restoreSettings() {
  for (const key of [PRESENCE_KEY, IDLE_KEY]) {
    const orig = backup.get(key);
    if (orig) {
      await appPool.query(
        `INSERT INTO icap_setting (org_id, key, value, updated_by)
         VALUES ($1,$2,$3::jsonb,$4)
         ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by`,
        [ORG_ID, key, JSON.stringify(orig.value), orig.updated_by],
      );
    } else {
      await appPool.query(`DELETE FROM icap_setting WHERE org_id=$1 AND key=$2`, [ORG_ID, key]);
    }
  }
}

beforeAll(async () => {
  if (!dbReady) return;
  const { rows } = await appPool.query(
    `SELECT key, value, updated_by FROM icap_setting WHERE org_id=$1 AND key IN ($2, $3)`,
    [ORG_ID, PRESENCE_KEY, IDLE_KEY],
  );
  for (const r of rows) backup.set(r.key as string, { value: r.value, updated_by: r.updated_by as number | null });
  // 从缺省状态开测
  await appPool.query(`DELETE FROM icap_setting WHERE org_id=$1 AND key IN ($2, $3)`, [ORG_ID, PRESENCE_KEY, IDLE_KEY]);
});

afterAll(async () => {
  if (dbReady) {
    const c = await ownerPool.connect();
    try {
      await c.query(`SET session_replication_role = replica`);
      if (testUserId) {
        await c.query(`DELETE FROM icap_session WHERE user_id=$1`, [testUserId]);
        await c.query(`DELETE FROM icap_user_role WHERE user_id=$1`, [testUserId]);
        await c.query(`DELETE FROM icap_user WHERE id=$1 AND username LIKE $2`, [testUserId, `${RUN}%`]);
      }
      await c.query(`RESET session_replication_role`);
    } finally {
      c.release();
    }
    await restoreSettings();
    await ownerPool.end();
  }
  await appPool.end();
});

describe.skipIf(!dbReady)('M9-09 会话超时与在线判定配置（真实库）', () => {
  it('缺省回显：退回登录页 15 分钟（10~60），在线窗口 5 分钟（1~60）', async () => {
    const idle = await identity.sessionIdleConfig();
    expect(idle.idleMinutes).toBe(15);
    expect(idle.minMinutes).toBe(10);
    expect(idle.maxMinutes).toBe(60);
    expect(idle.isDefault).toBe(true);

    const presence = await identity.presenceConfig();
    expect(presence.ttlMinutes).toBe(5);
    expect(presence.ttlSeconds).toBe(300);
    expect(presence.minMinutes).toBe(1);
    expect(presence.maxMinutes).toBe(60);
    expect(presence.isDefault).toBe(true);
  });

  it('保存与越界校验：合法边界 10/60 与 1/60 通过，越界/小数/非数字一律 400', async () => {
    for (const v of [10, 60]) {
      const r = await identity.saveSessionIdleConfig(v, { userId: 1 });
      expect(r.idleMinutes).toBe(v);
    }
    for (const bad of [9, 61, 12.5, undefined, 'abc']) {
      await expect(identity.saveSessionIdleConfig(bad, { userId: 1 })).rejects.toBeInstanceOf(BadRequestException);
    }

    for (const v of [1, 60, 5]) {
      const r = await identity.savePresenceConfig(v, { userId: 1 });
      expect(r.ttlMinutes).toBe(v);
      expect(r.ttlSeconds).toBe(v * 60);
    }
    for (const bad of [0, 61, 2.5, undefined, 'abc']) {
      await expect(identity.savePresenceConfig(bad, { userId: 1 })).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('verifySession 按库内空闲超时即时生效，12 小时绝对超时不变', async () => {
    const { userId } = await identity.createUser(
      { username: `${RUN}-u`, displayName: '会话超时测试', role: 'sales_rep' },
      { userId: 1, roles: ['system_admin'] },
    );
    testUserId = userId;
    await appPool.query(`UPDATE icap_user SET must_change_password=false WHERE id=$1`, [userId]);

    const makeSession = async (idleMinsAgo: number) => {
      const token = randomBytes(32).toString('base64url');
      const th = createHash('sha256').update(token).digest('hex');
      await appPool.query(
        `INSERT INTO icap_session (user_id, token_hash, last_active_at, expires_at)
         VALUES ($1,$2, now() - ($3 || ' minutes')::interval, now() + interval '12 hours')`,
        [userId, th, String(idleMinsAgo)],
      );
      return { token, th };
    };

    // 默认 15 分钟：空闲 14 分钟有效，16 分钟失效
    await identity.saveSessionIdleConfig(15, { userId: 1 });
    const s14 = await makeSession(14);
    expect(await auth.verifySession(s14.token)).not.toBeNull();
    const s16 = await makeSession(16);
    expect(await auth.verifySession(s16.token)).toBeNull();

    // 调大到 20 分钟：空闲 16 分钟的会话立即恢复可用（不缓存）
    await identity.saveSessionIdleConfig(20, { userId: 1 });
    expect(await auth.verifySession(s16.token)).not.toBeNull();

    // 调小到 10 分钟：空闲 12 分钟失效，9 分钟有效
    await identity.saveSessionIdleConfig(10, { userId: 1 });
    const s12 = await makeSession(12);
    expect(await auth.verifySession(s12.token)).toBeNull();
    const s9 = await makeSession(9);
    expect(await auth.verifySession(s9.token)).not.toBeNull();

    // 绝对超时 12h 不受空闲窗口调大影响
    await identity.saveSessionIdleConfig(60, { userId: 1 });
    await appPool.query(`UPDATE icap_session SET last_active_at=now(), expires_at=now() - interval '1 minute' WHERE token_hash=$1`, [s9.th]);
    expect(await auth.verifySession(s9.token)).toBeNull();
  });
});

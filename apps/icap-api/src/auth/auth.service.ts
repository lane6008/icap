// 认证与会话服务（M10-01 改登录名 / M10-02 改密 / M9-09 会话生命周期）。
// 会话双超时：空闲 10~60min 可配（M9-09，默认 15min）/ 绝对 12h；单点登录踢旧；令牌仅存哈希；登录失败 5 次锁定 15 分钟。
// 明文口令与临时密码绝不落日志/回显（重置时仅一次性返回给管理员/飞书直发）。
import { createHash, randomBytes } from 'node:crypto';
import { tx, appPool } from '@icap/db';
import { normalizeSessionIdleMinutes, sessionIdleMs } from '@icap/domain';
import {
  generateTempPassword,
  hashPassword,
  validatePasswordPolicy,
  verifyPassword,
  type HashAlgo,
} from './password.js';

const ABSOLUTE_MS = 12 * 60 * 60 * 1000;
const MAX_FAILED = 5;
const LOCK_MS = 15 * 60 * 1000;

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface AuthedUser {
  userId: number;
  username: string;
  displayName: string;
  roles: string[];
  mustChangePassword: boolean;
}

export interface LoginResult {
  token: string;
  user: AuthedUser;
  csrfToken: string;
}

export class AuthError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export class AuthService {
  async login(username: string, password: string, ip?: string, userAgent?: string): Promise<LoginResult> {
    const u = (
      await appPool.query(
        `SELECT id, username, display_name, password_hash, hash_algo, must_change_password,
                failed_attempts, locked_until, status
         FROM icap_user WHERE username = $1 AND deleted_at IS NULL`,
        [username],
      )
    ).rows[0];

    if (!u || u.status !== 'active') throw new AuthError('UNAUTHENTICATED', '账号或口令错误');
    if (u.locked_until && new Date(u.locked_until) > new Date())
      throw new AuthError('ACCOUNT_LOCKED', '账号已锁定，请稍后再试');

    const ok = await verifyPassword(password, u.password_hash, u.hash_algo as HashAlgo);
    if (!ok) {
      const fails = (u.failed_attempts as number) + 1;
      const locked = fails >= MAX_FAILED ? new Date(Date.now() + LOCK_MS) : null;
      await appPool.query(
        `UPDATE icap_user SET failed_attempts = $2, locked_until = $3 WHERE id = $1`,
        [u.id, fails >= MAX_FAILED ? 0 : fails, locked],
      );
      throw new AuthError('UNAUTHENTICATED', '账号或口令错误');
    }

    // 成功：清零失败计数，单点踢旧会话，新建会话
    const token = randomBytes(32).toString('base64url');
    await tx(async (q) => {
      await q(`UPDATE icap_user SET failed_attempts = 0, last_login_at = now() WHERE id = $1`, [u.id]);
      await q(`UPDATE icap_session SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [u.id]);
      await q(
        `INSERT INTO icap_session (user_id, token_hash, ip, user_agent, expires_at)
         VALUES ($1,$2,$3,$4, now() + ($5 || ' milliseconds')::interval)`,
        [u.id, hashToken(token), ip ?? null, userAgent ?? null, String(ABSOLUTE_MS)],
      );
    });

    const roles = (
      await appPool.query(`SELECT role_code FROM icap_user_role WHERE user_id = $1`, [u.id])
    ).rows.map((r) => r.role_code as string);

    return {
      token,
      csrfToken: randomBytes(16).toString('hex'),
      user: {
        userId: u.id as number,
        username: u.username as string,
        displayName: u.display_name as string,
        roles,
        mustChangePassword: u.must_change_password as boolean,
      },
    };
  }

  async verifySession(token: string): Promise<AuthedUser | null> {
    const th = hashToken(token);
    const row = (
      await appPool.query(
        `SELECT s.user_id, s.last_active_at, s.expires_at, u.username, u.display_name, u.must_change_password,
                (SELECT k.value->>'idleMinutes' FROM icap_setting k
                  WHERE k.org_id = s.org_id AND k.key = 'session.idle_timeout_minutes' LIMIT 1) AS idle_minutes
         FROM icap_session s JOIN icap_user u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND u.deleted_at IS NULL`,
        [th],
      )
    ).rows[0];
    if (!row) return null;
    const now = Date.now();
    if (new Date(row.expires_at as string).getTime() < now) return null; // 绝对超时
    const idleMin = row.idle_minutes == null ? undefined : Number(row.idle_minutes);
    if (new Date(row.last_active_at as string).getTime() + sessionIdleMs(normalizeSessionIdleMinutes(idleMin)) < now) return null; // 空闲超时
    await appPool.query(`UPDATE icap_session SET last_active_at = now() WHERE token_hash = $1`, [th]);
    const roles = (
      await appPool.query(`SELECT role_code FROM icap_user_role WHERE user_id = $1`, [row.user_id])
    ).rows.map((r) => r.role_code as string);
    return {
      userId: row.user_id as number,
      username: row.username as string,
      displayName: row.display_name as string,
      roles,
      mustChangePassword: row.must_change_password as boolean,
    };
  }

  async logout(token: string): Promise<void> {
    await appPool.query(`UPDATE icap_session SET revoked_at = now() WHERE token_hash = $1`, [
      hashToken(token),
    ]);
  }

  async changePassword(userId: number, currentPw: string, newPw: string): Promise<void> {
    const u = (
      await appPool.query(`SELECT password_hash, hash_algo FROM icap_user WHERE id = $1`, [userId])
    ).rows[0];
    if (!u || !(await verifyPassword(currentPw, u.password_hash, u.hash_algo as HashAlgo)))
      throw new AuthError('VALIDATION', '当前口令错误');
    const history = (
      await appPool.query(
        `SELECT password_hash, 'argon2id' AS algo FROM icap_password_history
         WHERE user_id = $1 ORDER BY created_at DESC LIMIT 5`,
        [userId],
      )
    ).rows;
    const check = await validatePasswordPolicy(newPw, {
      historyHashes: history.map((h) => ({ hash: h.password_hash, algo: h.algo as HashAlgo })),
    });
    if (!check.ok) throw new AuthError('VALIDATION', `口令不符合策略：${check.violations.join('；')}`);
    const { hash, algo } = await hashPassword(newPw);
    await tx(async (q) => {
      await q(`INSERT INTO icap_password_history (user_id, password_hash) VALUES ($1,$2)`, [userId, u.password_hash]);
      await q(
        `UPDATE icap_user SET password_hash=$2, hash_algo=$3, must_change_password=false,
                pwd_updated_at=now() WHERE id=$1`,
        [userId, hash, algo],
      );
      await q(
        `UPDATE icap_session SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId],
      );
    });
  }

  /**
   * 本人自助改登录名：校验当前口令 + 组织内唯一（uq_icap_user_username）。
   * 不撤销会话：会话按 user_id 关联，登录名在下次会话核验时即时生效。
   */
  async changeUsername(userId: number, currentPw: string, newUsername: string): Promise<{ username: string }> {
    const u = (
      await appPool.query(
        `SELECT id, org_id, username, password_hash, hash_algo FROM icap_user WHERE id = $1 AND deleted_at IS NULL`,
        [userId],
      )
    ).rows[0];
    if (!u || !(await verifyPassword(currentPw, u.password_hash, u.hash_algo as HashAlgo)))
      throw new AuthError('VALIDATION', '当前口令错误');
    const next = newUsername.trim();
    if (next === u.username) throw new AuthError('VALIDATION', '新登录名与当前登录名相同');
    const dup = (
      await appPool.query(
        `SELECT id FROM icap_user WHERE org_id = $1 AND username = $2 AND id <> $3 AND deleted_at IS NULL`,
        [u.org_id, next, userId],
      )
    ).rows[0];
    if (dup) throw new AuthError('VALIDATION', '该登录名已被占用，请换一个');
    await appPool.query(`UPDATE icap_user SET username = $2, updated_at = now() WHERE id = $1`, [userId, next]);
    return { username: next };
  }

  /**
   * 登录页自助找回的账号定位（免登录端点内部使用）：只回用户编号与上次重置时间，
   * 不回任何敏感信息；账号不存在 / 已停用 / 已删除一律返回 null，由调用方统一给同一文案。
   */
  async findRecoverableUser(username: string): Promise<{ userId: number; lastResetAt: Date | null } | null> {
    const u = (
      await appPool.query(
        `SELECT id FROM icap_user WHERE username = $1 AND deleted_at IS NULL AND status = 'active'`,
        [username],
      )
    ).rows[0];
    if (!u) return null;
    const r = (
      await appPool.query(
        `SELECT created_at FROM icap_password_reset WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [u.id],
      )
    ).rows[0];
    return { userId: u.id as number, lastResetAt: r ? new Date(r.created_at as string) : null };
  }

  /** 管理员/本人重置：生成临时密码（一次性返回，调用方经飞书直发或展示；不落日志）。旧会话即时失效。 */
  async requestReset(userId: number): Promise<{ tempPassword: string }> {
    const temp = generateTempPassword();
    const { hash, algo } = await hashPassword(temp);
    await tx(async (q) => {
      await q(`DELETE FROM icap_password_reset WHERE user_id = $1 AND used_at IS NULL`, [userId]);
      const token = randomBytes(32).toString('base64url');
      await q(
        `INSERT INTO icap_password_reset (user_id, token_hash, temp_hash, expires_at)
         VALUES ($1,$2,$3, now() + interval '24 hours')`,
        [userId, hashToken(token), hash],
      );
      await q(`UPDATE icap_user SET password_hash=$2, hash_algo=$3, must_change_password=true WHERE id=$1`, [
        userId,
        hash,
        algo,
      ]);
      await q(`UPDATE icap_session SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
    });
    return { tempPassword: temp };
  }
}

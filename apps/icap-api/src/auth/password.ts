// 口令哈希与密码策略（M10-02/04/05、PRD 4.3）。
// Argon2id（m=64MiB/t=3/p=4）优先，bcrypt cost≥12 备选；hash_algo 版本化便于平滑升级。
// 明文绝不落库/入日志/回显。
import { randomBytes } from 'node:crypto';
import argon2 from '@node-rs/argon2';
import bcrypt from 'bcryptjs';

export type HashAlgo = 'argon2id' | 'bcrypt';
export interface Hashed {
  hash: string;
  algo: HashAlgo;
}

const ARGON2_OPTS = {
  memoryCost: 65536, // 64 MiB（KiB 计）
  timeCost: 3,
  outputLen: 32,
  parallelism: 4,
} as const;

const BCRYPT_ROUNDS = 12;

/** 生成口令哈希：优先 argon2id，异常时回落 bcrypt。 */
export async function hashPassword(plain: string): Promise<Hashed> {
  try {
    const hash = await argon2.hash(plain, { algorithm: argon2.Algorithm.Argon2id, ...ARGON2_OPTS });
    return { hash, algo: 'argon2id' };
  } catch {
    const hash = await bcrypt.hash(plain, BCRYPT_ROUNDS);
    return { hash, algo: 'bcrypt' };
  }
}

/** 校验口令（按存储的 algo 分支；argon2 兼容 $argon2 前缀）。 */
export async function verifyPassword(plain: string, hash: string, algo: HashAlgo): Promise<boolean> {
  try {
    if (algo === 'bcrypt' || hash.startsWith('$2')) return await bcrypt.compare(plain, hash);
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

// 临时密码：剔除易混淆字符（0/O/1/l/I），CSPRNG 采样；默认 6 位（与登录密码口径一致）。
const TEMP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
export function generateTempPassword(len = 6): string {
  const bytes = randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += TEMP_ALPHABET[(bytes[i] as number) % TEMP_ALPHABET.length];
  return out;
}

// 弱口令字典（最小基线，实际可接入 HaveIBeenPwned/公司黑名单；M10-02）
const DICT = new Set([
  'password', '123456', '12345678', 'qwerty', 'abc123456', 'iloveyou',
  'admin123', 'welcome1', 'password1', 'icap12345', '1111111111',
]);

export interface PolicyConfig {
  minLength: number; // ≥6
  rejectDict: boolean;
  rejectRecentHistory: number; // 不得复用最近 N（=5）
}
export const DEFAULT_POLICY: PolicyConfig = {
  minLength: 6,
  rejectDict: true,
  rejectRecentHistory: 5,
};

export interface PolicyCheck {
  ok: boolean;
  violations: string[];
}

/**
 * 密码策略校验：长度≥minLength；非纯字典；≠临时密码；≠最近 historyHashes（≤5）。
 * historyHashes 为已存哈希，逐项用 verifyPassword 比对。
 */
export async function validatePasswordPolicy(
  plain: string,
  opts: { tempPassword?: string; historyHashes?: { hash: string; algo: HashAlgo }[] } = {},
  cfg: PolicyConfig = DEFAULT_POLICY,
): Promise<PolicyCheck> {
  const v: string[] = [];
  if (plain.length < cfg.minLength) v.push(`长度需≥${cfg.minLength}`);
  if (cfg.rejectDict && DICT.has(plain.toLowerCase())) v.push('命中弱口令字典');
  if (opts.tempPassword && plain === opts.tempPassword) v.push('不得等于临时密码');
  const recent = (opts.historyHashes ?? []).slice(0, cfg.rejectRecentHistory);
  for (const h of recent) {
    if (await verifyPassword(plain, h.hash, h.algo)) {
      v.push('不得复用最近历史密码');
      break;
    }
  }
  return { ok: v.length === 0, violations: v };
}

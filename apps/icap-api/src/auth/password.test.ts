import { describe, expect, it } from 'vitest';
import {
  generateTempPassword,
  hashPassword,
  validatePasswordPolicy,
  verifyPassword,
} from './password.js';

describe('口令哈希', () => {
  it('argon2id 哈希可校验，错误口令拒绝', async () => {
    const { hash, algo } = await hashPassword('Str0ngPass#2026');
    expect(['argon2id', 'bcrypt']).toContain(algo);
    expect(await verifyPassword('Str0ngPass#2026', hash, algo)).toBe(true);
    expect(await verifyPassword('wrong', hash, algo)).toBe(false);
  });

  it('明文不出现在哈希串中', async () => {
    const { hash } = await hashPassword('SuperSecret99!');
    expect(hash).not.toContain('SuperSecret99!');
  });
});

describe('临时密码', () => {
  it('长度 6 且不含易混淆字符', () => {
    const p = generateTempPassword();
    expect(p).toHaveLength(6);
    expect(p).not.toMatch(/[0O1lI]/);
  });
});

describe('密码策略', () => {
  it('过短被拒（少于 6 位）', async () => {
    const r = await validatePasswordPolicy('sh0rt');
    expect(r.ok).toBe(false);
    expect(r.violations.join()).toContain('长度');
  });

  it('6 位且非字典词通过', async () => {
    const r = await validatePasswordPolicy('A9z#qL');
    expect(r.ok).toBe(true);
  });

  it('命中弱口令字典被拒', async () => {
    const r = await validatePasswordPolicy('password');
    expect(r.ok).toBe(false);
    expect(r.violations.join()).toContain('弱口令');
  });

  it('等于临时密码被拒', async () => {
    const tmp = 'Abcdef234567';
    const r = await validatePasswordPolicy(tmp, { tempPassword: tmp });
    expect(r.violations.join()).toContain('临时密码');
  });

  it('复用最近历史被拒', async () => {
    const h = await hashPassword('UniqueOld#777');
    const r = await validatePasswordPolicy('UniqueOld#777', {
      historyHashes: [{ hash: h.hash, algo: h.algo }],
    });
    expect(r.violations.join()).toContain('历史');
  });

  it('强口令通过', async () => {
    const r = await validatePasswordPolicy('A9z#qLm2vBn7');
    expect(r.ok).toBe(true);
  });
});

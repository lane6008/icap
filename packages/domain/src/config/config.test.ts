// 配置掩码/合并纯逻辑单测（数据源配置与摆渡通道配置共用）。
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SECRET_CONFIG_KEYS,
  isBlankConfigValue,
  isSecretConfigKey,
  maskConfigValue,
  mergeConfigValue,
  mergeSourceConfig,
} from './mask.js';

describe('maskConfigValue 顶层敏感键', () => {
  it('剥除敏感键并记入 secretsSet，空值不算已配置', () => {
    const r = maskConfigValue({ appId: 'a', appSecret: 's', accessToken: '', timeoutSec: 30 });
    expect(r.masked).toEqual({ appId: 'a', timeoutSec: 30 });
    expect(r.secretsSet).toEqual(['appSecret']);
    expect(Object.keys(r.secretFlags)).toHaveLength(0);
  });
  it('自定义密钥集合（摆渡通道 AccessKeySecret）', () => {
    const keys = [...DEFAULT_SECRET_CONFIG_KEYS, 'cnAccessKeySecret', 'sgAccessKeySecret', 'callbackSecret'];
    const r = maskConfigValue({ cnBucket: 'cn-b', cnAccessKeySecret: 'sk', callbackSecret: 'hmac' }, keys);
    expect(r.masked).toEqual({ cnBucket: 'cn-b' });
    expect(r.secretsSet.sort()).toEqual(['callbackSecret', 'cnAccessKeySecret']);
    // 默认集合不含摆渡密钥 → 不传自定义集合时会被回显（故调用方必须显式传）
    expect(maskConfigValue({ cnAccessKeySecret: 'sk' }).masked).toEqual({ cnAccessKeySecret: 'sk' });
  });
  it('空配置/缺省健壮', () => {
    expect(maskConfigValue(null)).toEqual({ masked: {}, secretsSet: [], secretFlags: {} });
  });
});

describe('maskConfigValue 对象数组内嵌敏感键', () => {
  it('逐项剥敏感键 + secretFlags 记录是否已录入', () => {
    const r = maskConfigValue({
      mailboxes: [
        { account: 'a@x.com', password: 'p1', host: 'imap.x.com' },
        { account: 'b@x.com', password: '', host: 'imap.y.com' },
      ],
      numbers: ['8613800000000'],
    });
    expect(r.masked.mailboxes).toEqual([
      { account: 'a@x.com', host: 'imap.x.com' },
      { account: 'b@x.com', host: 'imap.y.com' },
    ]);
    expect(r.secretFlags.mailboxes).toEqual([true, false]);
    expect(r.masked.numbers).toEqual(['8613800000000']); // 标量数组原样保留
  });
});

describe('mergeConfigValue 留空即不改', () => {
  it('按 account 匹配旧项回填敏感项，未匹配项保持本次值', () => {
    const merged = mergeConfigValue(
      [
        { account: 'a@x.com', password: '', host: 'imap.z.com' },
        { account: 'c@x.com', password: '', host: 'imap.c.com' },
      ],
      [
        { account: 'a@x.com', password: 'old-a', host: 'imap.x.com' },
        { account: 'b@x.com', password: 'old-b', host: 'imap.b.com' },
      ],
    ) as Record<string, unknown>[];
    expect(merged).toHaveLength(2);
    expect(merged[0]).toEqual({ account: 'a@x.com', password: 'old-a', host: 'imap.z.com' });
    expect(merged[1]).toEqual({ account: 'c@x.com', password: '', host: 'imap.c.com' });
  });
  it('本次传新密钥则覆盖；非敏感数组整体替换；标量原样返回', () => {
    expect(
      mergeConfigValue([{ id: 'p1', pageAccessToken: 'new' }], [{ id: 'p1', pageAccessToken: 'old' }]),
    ).toEqual([{ id: 'p1', pageAccessToken: 'new' }]);
    expect(mergeConfigValue(['x'], ['y', 'z'])).toEqual(['x']);
    expect(mergeConfigValue(30, 15)).toBe(30);
  });
  it('自定义密钥集合下的对象数组回填', () => {
    const keys = [...DEFAULT_SECRET_CONFIG_KEYS, 'accessKeySecret'];
    expect(
      mergeConfigValue([{ name: 'sg', accessKeySecret: '' }], [{ name: 'sg', accessKeySecret: 'sk-1' }], keys),
    ).toEqual([{ name: 'sg', accessKeySecret: 'sk-1' }]);
  });
});

describe('mergeSourceConfig 整份合并', () => {
  it('只改传入字段，敏感标量留空保留原值', () => {
    const merged = mergeSourceConfig(
      { appId: 'a', appSecret: 'old', pullIntervalMin: 30, numbers: ['1'] },
      { appId: 'a2', appSecret: '', pullIntervalMin: '' },
    );
    expect(merged).toEqual({ appId: 'a2', appSecret: 'old', pullIntervalMin: '', numbers: ['1'] });
  });
  it('自定义密钥集合 + 数组项混合场景', () => {
    const keys = [...DEFAULT_SECRET_CONFIG_KEYS, 'callbackSecret'];
    const merged = mergeSourceConfig(
      { cnBucket: 'cn', callbackSecret: 'old-hmac', sgBucket: 'sg' },
      { cnBucket: 'cn-new', callbackSecret: '' },
      keys,
    );
    expect(merged).toEqual({ cnBucket: 'cn-new', callbackSecret: 'old-hmac', sgBucket: 'sg' });
  });
  it('空入参不炸', () => {
    expect(mergeSourceConfig(null, null)).toEqual({});
    expect(mergeSourceConfig({ a: 1 }, {})).toEqual({ a: 1 });
  });
});

describe('基础判定', () => {
  it('isBlankConfigValue', () => {
    expect([undefined, null, ''].every(isBlankConfigValue)).toBe(true);
    expect([0, false, 'x'].some(isBlankConfigValue)).toBe(false);
  });
  it('isSecretConfigKey', () => {
    expect(isSecretConfigKey('password')).toBe(true);
    expect(isSecretConfigKey('host')).toBe(false);
    expect(isSecretConfigKey('callbackSecret')).toBe(false);
    expect(isSecretConfigKey('callbackSecret', ['callbackSecret'])).toBe(true);
  });
});

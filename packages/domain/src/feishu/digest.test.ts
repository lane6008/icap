// WP-16 飞书出站/验证码纯逻辑单测。
import { describe, expect, it } from 'vitest';
import {
  buildDigest,
  canConsumeChallenge,
  isVerifyCodeFormat,
  normalizeVerifyCode,
  resolveDeliveryMode,
  withinDigestLimit,
  DIGEST_MAX_LEN,
} from './digest.js';

describe('feishu/digest（WP-16）', () => {
  it('摘要：折叠空白 + 裁剪到上限加省略号（仅摘要非全文）', () => {
    expect(buildDigest('a\n\n b   c')).toBe('a b c');
    const long = 'x'.repeat(500);
    const d = buildDigest(long, 50);
    expect(d.length).toBe(50);
    expect(d.endsWith('…')).toBe(true);
  });

  it('withinDigestLimit：出站内容合规', () => {
    expect(withinDigestLimit(buildDigest('y'.repeat(9999)))).toBe(true);
    expect(withinDigestLimit('z'.repeat(DIGEST_MAX_LEN + 1))).toBe(false);
  });

  it('投递模式：绑定→私聊、未绑定→一次性展示兜底', () => {
    expect(resolveDeliveryMode(true)).toBe('p2p');
    expect(resolveDeliveryMode(false)).toBe('one_time_display');
  });

  it('验证码：归一化仅留数字并截断、格式校验', () => {
    expect(normalizeVerifyCode(' a1 2b3 4567 ')).toBe('123456');
    expect(isVerifyCodeFormat('123456')).toBe(true);
    expect(isVerifyCodeFormat('12345')).toBe(false);
    expect(isVerifyCodeFormat('abcdef')).toBe(false);
  });

  it('挑战消费：未消费且未超限方可，超限/已消费拒绝', () => {
    expect(canConsumeChallenge(false, 0)).toBe(true);
    expect(canConsumeChallenge(false, 5)).toBe(false); // 达 max_attempts=5
    expect(canConsumeChallenge(true, 0)).toBe(false);
  });
});

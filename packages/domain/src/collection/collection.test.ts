// 采集域纯逻辑单测（WP-04 门禁）：幂等键、时间不变量、归一。
import { describe, expect, it } from 'vitest';
import { channelSortRank, isChannel, SOURCE_CHANNEL_ORDER, buildInquiryRaw, idempotencyKey, normalizeExternalRef, resolveIngestTimes } from './index.js';

describe('normalizeExternalRef', () => {
  it('去空白', () => expect(normalizeExternalRef('  MSG-1  ')).toBe('MSG-1'));
  it('空串/仅空白 → null', () => {
    expect(normalizeExternalRef('')).toBeNull();
    expect(normalizeExternalRef('   ')).toBeNull();
    expect(normalizeExternalRef(null)).toBeNull();
  });
});

describe('idempotencyKey', () => {
  it('org:channel:ref', () => expect(idempotencyKey(1, 'email', 'M1')).toBe('1:email:M1'));
  it('缺 ref → null（不参与幂等）', () => expect(idempotencyKey(1, 'manual', '  ')).toBeNull());
  it('不同渠道同 ref 不冲突', () => {
    expect(idempotencyKey(1, 'email', 'M1')).not.toBe(idempotencyKey(1, 'whatsapp', 'M1'));
  });
});

describe('resolveIngestTimes 不变量', () => {
  it('received ≤ fetched', () => {
    const { receivedAt, fetchedAt } = resolveIngestTimes('2026-01-05T09:00:00Z', '2026-01-05T09:30:00Z');
    expect(new Date(receivedAt) <= new Date(fetchedAt)).toBe(true);
  });
  it('received 晚于 fetched 时钳制为 fetched（防负时长）', () => {
    const { receivedAt, fetchedAt } = resolveIngestTimes('2026-01-05T10:00:00Z', '2026-01-05T09:00:00Z');
    expect(receivedAt).toBe(fetchedAt);
  });
  it('缺 fetched → now；缺 received → fetched', () => {
    const now = new Date('2026-01-05T09:00:00Z');
    const r = resolveIngestTimes(null, null, now);
    expect(r.fetchedAt).toBe(now.toISOString());
    expect(r.receivedAt).toBe(now.toISOString());
  });
  it('脏 received → 回退 fetched', () => {
    const r = resolveIngestTimes('not-a-date', '2026-01-05T09:00:00Z');
    expect(r.receivedAt).toBe('2026-01-05T09:00:00.000Z');
  });
});

describe('buildInquiryRaw', () => {
  it('空串字段归 null，附件缺省空数组', () => {
    const rec = buildInquiryRaw({ channel: 'website', rawSubject: '  ', rawBody: 'hi', externalRef: '' }, 1, 'trace-1');
    expect(rec.rawSubject).toBeNull();
    expect(rec.externalRef).toBeNull();
    expect(rec.attachments).toEqual([]);
    expect(rec.traceId).toBe('trace-1');
  });
  it('traceId 透传', () => {
    const rec = buildInquiryRaw({ channel: 'email', rawBody: 'x' }, 1, 'trace-9');
    expect(rec.traceId).toBe('trace-9');
  });
});

describe('数据源列表排序（SOURCE_CHANNEL_ORDER）', () => {
  it('按业务主线：官网→阿里→邮箱→FB→IG→LinkedIn→WhatsApp→名片→环球资源→中国制造→背调专用源', () => {
    expect([...SOURCE_CHANNEL_ORDER]).toEqual([
      'website',
      'alibaba',
      'email',
      'facebook',
      'instagram',
      'linkedin',
      'whatsapp',
      'card',
      'globalsources',
      'mic',
      'gemini_search',
      'customs_data',
    ]);
  });
  it('表内渠道均为合法枚举', () => {
    for (const ch of SOURCE_CHANNEL_ORDER) expect(isChannel(ch)).toBe(true);
  });
  it('权重递增且无重复', () => {
    const ranks = SOURCE_CHANNEL_ORDER.map(channelSortRank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(new Set(ranks).size).toBe(ranks.length);
  });
  it('未列出的渠道落最后（manual/feishu_forward/未知）', () => {
    const tail = SOURCE_CHANNEL_ORDER.length;
    expect(channelSortRank('manual')).toBe(tail);
    expect(channelSortRank('feishu_forward')).toBe(tail);
    expect(channelSortRank('weixin')).toBe(tail);
  });
  it('排序模拟：未列入渠道排在所有已列入渠道之后', () => {
    const rows = [
      { channel_type: 'mic' },
      { channel_type: 'manual' },
      { channel_type: 'email' },
      { channel_type: 'website' },
    ];
    const out = [...rows]
      .sort((a, b) => channelSortRank(a.channel_type) - channelSortRank(b.channel_type))
      .map((r) => r.channel_type);
    expect(out).toEqual(['website', 'email', 'mic', 'manual']);
  });
});

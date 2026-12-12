// 渠道识别规则纯逻辑单测（门禁）：命中改写 / 多条件 AND / 无条件不命中 / 顺序优先 / 停用与非法渠道跳过 / 留痕 / 从邮箱代收源派生。
import { describe, expect, it } from 'vitest';
import { applyChannelRules, buildSourceChannelRules, isMailboxForwardSource, matchChannelRule } from './channel-rules.js';
import type { RawMessage } from './index.js';

const mail = (over: Partial<RawMessage> = {}): RawMessage => ({
  channel: 'email',
  rawSubject: 'John sent you a message',
  rawBody: 'Hi, please send me your bottle price list',
  from: 'notifications@linkedin.com',
  account: 'sales@icap.demo',
  ...over,
});

describe('matchChannelRule', () => {
  it('发件人包含命中（忽略大小写）', () => {
    expect(matchChannelRule({ fromContains: 'LINKEDIN.com' }, mail())).toBe(true);
    expect(matchChannelRule({ fromContains: 'alibaba.com' }, mail())).toBe(false);
  });

  it('主题关键字任一命中', () => {
    expect(matchChannelRule({ subjectKeywords: ['new message', 'sent you a message'] }, mail())).toBe(true);
    expect(matchChannelRule({ subjectKeywords: ['rfq'] }, mail())).toBe(false);
  });

  it('收件邮箱精确匹配（忽略大小写与首尾空白）', () => {
    expect(matchChannelRule({ account: ' Sales@ICAP.demo ' }, mail())).toBe(true);
    expect(matchChannelRule({ account: 'support@icap.demo' }, mail())).toBe(false);
  });

  it('多条件 AND：任一不满足即不命中', () => {
    expect(matchChannelRule({ fromContains: 'linkedin.com', account: 'sales@icap.demo' }, mail())).toBe(true);
    expect(matchChannelRule({ fromContains: 'linkedin.com', account: 'other@icap.demo' }, mail())).toBe(false);
  });

  it('无条件规则一律不命中（防全量误判）', () => {
    expect(matchChannelRule({ channel: 'linkedin' }, mail())).toBe(false);
    expect(matchChannelRule({ subjectKeywords: [] }, mail())).toBe(false);
  });
});

describe('applyChannelRules', () => {
  it('命中即改写渠道并追加留痕', () => {
    const { msg, rule } = applyChannelRules([{ name: 'LinkedIn 通知', fromContains: 'linkedin.com', channel: 'linkedin' }], mail());
    expect(msg.channel).toBe('linkedin');
    expect(rule?.name).toBe('LinkedIn 通知');
    expect(msg.attachments).toEqual([{ kind: 'channel_rule', rule: 'LinkedIn 通知', channel: 'linkedin' }]);
  });

  it('未命中保持原渠道且不留痕', () => {
    const { msg, rule } = applyChannelRules([{ fromContains: 'alibaba.com', channel: 'alibaba' }], mail());
    expect(msg.channel).toBe('email');
    expect(rule).toBeNull();
    expect(msg.attachments).toBeUndefined();
  });

  it('按顺序取首条命中', () => {
    const { msg } = applyChannelRules(
      [
        { name: '官网表单', fromContains: 'noreply@icap-demo.com', channel: 'website' },
        { name: 'LinkedIn 通知', fromContains: 'linkedin.com', channel: 'linkedin' },
      ],
      mail(),
    );
    expect(msg.channel).toBe('linkedin');
  });

  it('停用规则与非法渠道跳过', () => {
    const { msg } = applyChannelRules(
      [
        { fromContains: 'linkedin.com', channel: 'linkedin', enabled: false },
        { fromContains: 'linkedin.com', channel: 'not_a_channel' },
      ],
      mail(),
    );
    expect(msg.channel).toBe('email');
  });

  it('规则非数组或空数组时原样返回', () => {
    expect(applyChannelRules(undefined, mail()).msg.channel).toBe('email');
    expect(applyChannelRules([], mail()).msg.channel).toBe('email');
  });

  it('保留原 attachments 并在其后追加留痕', () => {
    const { msg } = applyChannelRules([{ fromContains: 'linkedin.com', channel: 'linkedin' }], mail({ attachments: [{ name: 'a.pdf' }] }));
    expect(msg.attachments).toEqual([{ name: 'a.pdf' }, { kind: 'channel_rule', rule: null, channel: 'linkedin' }]);
  });
});

describe('buildSourceChannelRules（邮箱代收登记型源派生规则）', () => {
  const liSource = (config: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ channel: 'linkedin', enabled: true, config, ...over });

  it('email_forward 源按启用邮箱逐条派生，且能直接命中改写渠道', () => {
    const rules = buildSourceChannelRules([
      liSource({
        mode: 'email_forward',
        fromContains: 'linkedin.com',
        subjectKeywords: ['sent you a message', ''],
        mailboxes: [{ account: 'sales@icap.demo' }, { account: 'oem@icap.demo', enabled: false }],
      }),
    ]);
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ name: 'linkedin:sales@icap.demo', account: 'sales@icap.demo', fromContains: 'linkedin.com', channel: 'linkedin' });
    expect(rules[0]?.subjectKeywords).toEqual(['sent you a message']);
    expect(applyChannelRules(rules, mail()).msg.channel).toBe('linkedin');
    // 收件邮箱不匹配则不改写（仍归 email）
    expect(applyChannelRules(rules, mail({ account: 'support@icap.demo' })).msg.channel).toBe('email');
  });

  it('未登记邮箱时派生一条不限定收件邮箱的规则', () => {
    const rules = buildSourceChannelRules([liSource({ mode: 'email_forward', fromContains: 'linkedin.com' })]);
    expect(rules).toHaveLength(1);
    expect(rules[0]?.account).toBeUndefined();
    expect(applyChannelRules(rules, mail({ account: 'anything@icap.demo' })).msg.channel).toBe('linkedin');
  });

  it('非 email_forward 采集方式（官方 Lead Sync / 第三方 / 自动化）不派生', () => {
    const rules = buildSourceChannelRules([
      liSource({ mode: 'lead_sync', fromContains: 'linkedin.com' }),
      liSource({ mode: 'third_party', fromContains: 'linkedin.com' }),
      liSource({ mode: 'playwright', fromContains: 'linkedin.com' }),
      liSource({ fromContains: 'linkedin.com' }),
    ]);
    expect(rules).toEqual([]);
  });

  it('一个条件都没填不派生（防把整箱邮件误判）；停用源与 email 渠道本身不参与', () => {
    expect(buildSourceChannelRules([liSource({ mode: 'email_forward' })])).toEqual([]);
    expect(buildSourceChannelRules([liSource({ mode: 'email_forward', fromContains: 'linkedin.com' }, { enabled: false })])).toEqual([]);
    expect(buildSourceChannelRules([{ channel: 'email', enabled: true, config: { mode: 'email_forward', fromContains: 'x' } }])).toEqual([]);
    expect(buildSourceChannelRules([{ channel: 'not_a_channel', enabled: true, config: { mode: 'email_forward', fromContains: 'x' } }])).toEqual([]);
    expect(buildSourceChannelRules(undefined)).toEqual([]);
  });

  it('isMailboxForwardSource 用于调度器排除登记型源', () => {
    expect(isMailboxForwardSource({ mode: 'email_forward' })).toBe(true);
    expect(isMailboxForwardSource({ mode: 'lead_sync' })).toBe(false);
    expect(isMailboxForwardSource(undefined)).toBe(false);
  });
});

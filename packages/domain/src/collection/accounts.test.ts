// 通道发件账号提取单测：多账号渠道取全、停用项不给出、敏感键不外泄、无账号概念渠道为空、选号校验口径。
import { describe, expect, it } from 'vitest';
import {
  accountDisplayText,
  buildChannelAccountMap,
  channelHasAccounts,
  extractChannelAccounts,
  resolveSenderAccount,
} from './accounts.js';

const EMAIL_CONFIG = {
  pullIntervalMin: 15,
  mailboxes: [
    { label: '销售', account: 'sales@icap.demo', password: 'secret-a', smtpHost: 'smtp.exmail.qq.com', smtpPort: 465, enabled: true },
    { label: '售后', account: 'support@icap.demo', password: 'secret-b', smtpHost: 'smtp.mxhichina.com', enabled: true },
    { label: '已停用', account: 'old@icap.demo', password: 'secret-c', enabled: false },
  ],
};

describe('channelHasAccounts', () => {
  it('多账号/单账号渠道有账号概念', () => {
    for (const ch of ['email', 'linkedin', 'whatsapp', 'facebook', 'instagram', 'alibaba']) {
      expect(channelHasAccounts(ch)).toBe(true);
    }
  });

  it('其余渠道与未知渠道无账号概念', () => {
    for (const ch of ['website', 'mic', 'globalsources', 'card', 'manual', 'feishu_forward', 'gemini_search', 'nope']) {
      expect(channelHasAccounts(ch)).toBe(false);
    }
  });
});

describe('extractChannelAccounts', () => {
  it('企业邮箱取全部启用邮箱，备注名与发件服务器齐备', () => {
    const list = extractChannelAccounts('email', EMAIL_CONFIG);
    expect(list).toHaveLength(2);
    expect(list[0]).toEqual({ value: 'sales@icap.demo', label: '销售', detail: '发件服务器 smtp.exmail.qq.com' });
  });

  it('敏感键一律不外传（序列化后不含任何密码字样）', () => {
    const json = JSON.stringify(extractChannelAccounts('email', EMAIL_CONFIG));
    expect(json).not.toContain('secret');
    expect(json).not.toContain('password');
  });

  it('显式 enabled=false 的账号不给出（fail-closed）', () => {
    const list = extractChannelAccounts('email', EMAIL_CONFIG);
    expect(list.some((a) => a.value === 'old@icap.demo')).toBe(false);
  });

  it('WhatsApp 取号码池，展示名用名称、补充用手机号', () => {
    const list = extractChannelAccounts('whatsapp', {
      numbers: [
        { id: '10293847561029301', name: '新加坡主号', phoneNumber: '+6581234567', accessToken: 'token-a', enabled: true },
        { id: '10293847561029302', name: '多语言备用号', phoneNumber: '+6581234568', enabled: true },
      ],
    });
    expect(list.map((a) => a.label)).toEqual(['新加坡主号', '多语言备用号']);
    expect(list[0]?.detail).toBe('号码 +6581234567');
    expect(JSON.stringify(list)).not.toContain('token-a');
  });

  it('Facebook 主页只填 ID 时不重复展示（detail 留空）', () => {
    const list = extractChannelAccounts('facebook', { pages: [{ id: '102938475610293', pageAccessToken: 't', enabled: true }] });
    expect(list).toEqual([{ value: '102938475610293', label: '102938475610293', detail: '' }]);
  });

  it('阿里取顶层单账号并带站点补充', () => {
    const list = extractChannelAccounts('alibaba', { sellerAccount: 'aliId:2200000000001', site: 'www.alibaba.com', appSecret: 's' });
    expect(list).toEqual([{ value: 'aliId:2200000000001', label: 'aliId:2200000000001', detail: '站点 www.alibaba.com' }]);
  });

  it('脏配置不抛错：非对象、缺数组、项缺标识一律跳过', () => {
    expect(extractChannelAccounts('email', null)).toEqual([]);
    expect(extractChannelAccounts('email', 'oops')).toEqual([]);
    expect(extractChannelAccounts('email', { mailboxes: 'x' })).toEqual([]);
    expect(extractChannelAccounts('email', { mailboxes: [null, {}, { label: '空号' }, { account: '  ' }] })).toEqual([]);
    expect(extractChannelAccounts('nope', EMAIL_CONFIG)).toEqual([]);
  });
});

describe('buildChannelAccountMap', () => {
  it('同渠道多数据源行合并去重，无账号概念渠道不进映射', () => {
    const map = buildChannelAccountMap([
      { channel: 'email', config: EMAIL_CONFIG },
      { channel: 'email', config: { mailboxes: [{ account: 'SALES@icap.demo', label: '销售重复' }, { account: 'new@icap.demo', label: '新增' }] } },
      { channel: 'website', config: { mailboxes: [{ account: 'web@icap.demo' }] } },
      { channel: 'manual', config: {} },
    ]);
    expect(Object.keys(map).sort()).toEqual(['email']);
    // 大小写视为同一账号（忽略大小写去重，保留首个展示名）
    expect(map.email?.map((a) => a.value)).toEqual(['sales@icap.demo', 'support@icap.demo', 'new@icap.demo']);
    expect(map.email?.[0]?.label).toBe('销售');
  });

  it('全为停用账号 → 该渠道映射为空清单（服务层据此提示而非静默默认）', () => {
    const map = buildChannelAccountMap([{ channel: 'instagram', config: { accounts: [{ id: '1', name: 'x', enabled: false }] } }]);
    expect(map.instagram).toBeUndefined();
  });
});

describe('accountDisplayText', () => {
  it('备注名 + 地址 + 补充信息（全中文前缀）', () => {
    expect(accountDisplayText({ value: 'sales@icap.demo', label: '销售', detail: '发件服务器 smtp.exmail.qq.com' })).toBe(
      '销售（sales@icap.demo） · 发件服务器 smtp.exmail.qq.com',
    );
  });

  it('无备注名时不重复拼地址', () => {
    expect(accountDisplayText({ value: 'aliId:2200000000001', label: 'aliId:2200000000001', detail: '' })).toBe('aliId:2200000000001');
  });
});

describe('resolveSenderAccount', () => {
  const list = extractChannelAccounts('email', EMAIL_CONFIG);

  it('渠道无账号概念 → 不记录、通过', () => {
    expect(resolveSenderAccount('manual', undefined, null)).toEqual({ ok: true, value: null });
  });

  it('人工未选 → 默认取清单首个并给出中文说明', () => {
    const res = resolveSenderAccount('email', list, '   ');
    expect(res.ok).toBe(true);
    expect(res.value).toBe('sales@icap.demo');
    expect(res.reason).toContain('默认取第一个');
  });

  it('选中清单内账号 → 通过（忽略大小写）', () => {
    expect(resolveSenderAccount('email', list, 'SUPPORT@icap.demo')).toEqual({ ok: true, value: 'support@icap.demo' });
  });

  it('选了清单外账号 → 拦截并留中文原因（配置被改过也不留错痕）', () => {
    const res = resolveSenderAccount('email', list, 'old@icap.demo');
    expect(res.ok).toBe(false);
    expect(res.value).toBeNull();
    expect(res.reason).toContain('不在该渠道已启用的账号清单中');
  });

  it('渠道有账号概念但一个都没启用 → 拦截提示去配置', () => {
    const res = resolveSenderAccount('email', [], 'x@icap.demo');
    expect(res.ok).toBe(false);
    expect(res.reason).toContain('尚未配置可用发件账号');
  });
});

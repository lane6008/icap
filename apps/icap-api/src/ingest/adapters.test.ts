// 渠道适配器归一单测（WP-04 门禁，纯逻辑无库）。
import { describe, expect, it } from 'vitest';
import {
  EmailImapAdapter,
  MockAdapter,
  WebsiteWebhookAdapter,
  registerAdapter,
  getAdapter,
} from './adapters.js';

describe('WebsiteWebhookAdapter（真实入站归一）', () => {
  const a = new WebsiteWebhookAdapter();
  it('用 formId/externalRef 作幂等键', () => {
    const m = a.normalize({ formId: 'F-1', body: 'want 100 units', submittedAt: '2026-01-05T09:00:00Z' });
    expect(m.channel).toBe('website');
    expect(m.externalRef).toBe('F-1');
    expect(m.rawBody).toBe('want 100 units');
  });
  it('无 id → 用 web-<submittedAt> 兜底唯一', () => {
    const m = a.normalize({ submittedAt: '2026-01-05T09:00:00Z', message: 'hello' });
    expect(m.externalRef).toBe('web-2026-01-05T09:00:00Z');
    expect(m.rawBody).toBe('hello');
  });
});

describe('EmailImapAdapter（Message-ID 幂等）', () => {
  const a = new EmailImapAdapter();
  it('messageId 作 externalRef', () => {
    const m = a.normalize({ messageId: '<abc@x>', subject: 'Re: quote', body: 'ok', date: '2026-01-05T08:00:00Z' });
    expect(m.channel).toBe('email');
    expect(m.externalRef).toBe('<abc@x>');
    expect(m.receivedAt).toBe('2026-01-05T08:00:00Z');
  });
  it('未配置可用邮箱 fetch 明确抛错（不静默谎报 ok）', async () => {
    await expect(new EmailImapAdapter().fetch()).rejects.toThrow('imap_not_configured');
    await expect(new EmailImapAdapter().fetch({ config: { mailboxes: [] } })).rejects.toThrow('imap_not_configured');
    await expect(new EmailImapAdapter().fetch({ config: { mailboxes: [{ account: 'a@b.com', enabled: false }] } })).rejects.toThrow(
      'imap_not_configured',
    );
  });
  it('邮箱全部不可达 → 显式抛错（不返回空结果谎报成功）', async () => {
    await expect(
      new EmailImapAdapter().fetch({
        config: { mailboxes: [{ account: 'a@b.com', imapHost: '127.0.0.1', imapPort: 1 }], timeoutSec: 2 },
      }),
    ).rejects.toThrow(/imap_all_mailboxes_failed/);
  });
});

describe('MockAdapter', () => {
  it('渠道可注入，缺 ref 生成 mock-* 唯一键', () => {
    const a = new MockAdapter('alibaba');
    const m = a.normalize({});
    expect(m.channel).toBe('alibaba');
    expect(m.externalRef).toMatch(/^mock-alibaba-/);
    expect(a.isMock).toBe(true);
  });
});

describe('注册表', () => {
  it('register/get 命中', () => {
    registerAdapter(new WebsiteWebhookAdapter());
    expect(getAdapter('website')?.accessMode).toBe('webhook');
    expect(getAdapter('card')).toBeUndefined();
  });
});

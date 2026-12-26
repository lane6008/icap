// WP-12 首响/发件门控纯逻辑单测。
import { describe, expect, it } from 'vitest';
import {
  assessFirstResponseMet,
  canApproveDraft,
  canDraftTransition,
  canSend,
  checkSendAuthorization,
  commitRefsOk,
  composeFollowupDraft,
  countsAsFirstResponse,
  evaluateChannelCompliance,
  followupKindFromPendingStage,
  looksCommitment,
  receiptTier,
} from './draft.js';

const NOW = new Date('2026-06-01T00:00:00Z');

describe('草稿审核状态机', () => {
  it('pending_review→approved/rejected/voided 合法；终态不可逆；approved 仅可 voided', () => {
    expect(canDraftTransition('pending_review', 'approved')).toBe(true);
    expect(canDraftTransition('pending_review', 'rejected')).toBe(true);
    expect(canDraftTransition('approved', 'voided')).toBe(true);
    expect(canDraftTransition('approved', 'pending_review')).toBe(false); // 不可回退
    expect(canDraftTransition('voided', 'approved')).toBe(false); // 终态
    expect(canDraftTransition('rejected', 'approved')).toBe(false); // 驳回须经新草稿
  });
});

describe('100% 人工审定 + 承诺类强制更高级审定', () => {
  it('未审定不可发送；已批准方可发；驳回/作废均拦', () => {
    expect(canSend('pending_review').ok).toBe(false);
    expect(canSend('approved').ok).toBe(true);
    expect(canSend('rejected').ok).toBe(false);
    expect(canSend('voided').ok).toBe(false);
  });
  it('info 可由销售专员审定；commit 须主管及以上（销售专员不得自批承诺）', () => {
    expect(canApproveDraft(['sales_rep'], 'info')).toBe(true);
    expect(canApproveDraft(['sales_rep'], 'commit')).toBe(false);
    expect(canApproveDraft(['sales_supervisor'], 'commit')).toBe(true);
    expect(canApproveDraft(['gm'], 'commit')).toBe(true);
  });
});

describe('承诺知识门控（仅引用已验证未过期，绕过=0）', () => {
  it('全 verified 且未过期通过；含未验证/过期/低置信则不通过并列出坏引用', () => {
    const good = [{ id: 1, tier: 'verified' as const, validUntil: '2099-01-01T00:00:00Z' }];
    expect(commitRefsOk(good, NOW).ok).toBe(true);
    const mixed = [
      { id: 1, tier: 'verified' as const, validUntil: '2099-01-01T00:00:00Z' },
      { id: 2, tier: 'pending' as const },
      { id: 3, tier: 'verified' as const, validUntil: '2020-01-01T00:00:00Z' }, // 过期
      { id: 4, tier: 'verified' as const, confidence: 0.3 }, // 低置信视同未验证
    ];
    const r = commitRefsOk(mixed, NOW);
    expect(r.ok).toBe(false);
    expect(r.bad.sort()).toEqual([2, 3, 4]);
  });
});

describe('发件权限校验（M6-09 台账委托，越权 100% 拦截）', () => {
  it('归属=发件人放行', () => {
    expect(checkSendAuthorization({ ownerPersonId: 100, senderUserId: 100 }).allowed).toBe(true);
  });
  it('越权（归属他人）无白名单 → 拦截 cross_owner', () => {
    const r = checkSendAuthorization({ ownerPersonId: 100, senderUserId: 200 });
    expect(r.allowed).toBe(false);
    expect(r.code).toBe('cross_owner');
  });
  it('公海无归属 → public_sea 拦截', () => {
    expect(checkSendAuthorization({ ownerPersonId: null, senderUserId: 200 }).code).toBe('public_sea');
  });
  it('白名单例外须主管审批且未过期，否则仍拒', () => {
    const ok = checkSendAuthorization({
      ownerPersonId: 100,
      senderUserId: 200,
      exceptions: [{ personId: 200, approvedBy: 1, until: '2099-01-01T00:00:00Z' }],
      now: NOW,
    });
    expect(ok.allowed).toBe(true);
    expect(ok.code).toBe('whitelist');
    const noApproval = checkSendAuthorization({ ownerPersonId: 100, senderUserId: 200, exceptions: [{ personId: 200 }], now: NOW });
    expect(noApproval.allowed).toBe(false);
    const expired = checkSendAuthorization({
      ownerPersonId: 100,
      senderUserId: 200,
      exceptions: [{ personId: 200, approvedBy: 1, until: '2020-01-01T00:00:00Z' }],
      now: NOW,
    });
    expect(expired.allowed).toBe(false);
  });
});

describe('通道合规与防封号（M3-04-05）', () => {
  it('邮件全项通过放行', () => {
    const r = evaluateChannelCompliance('email', { spf: true, dkim: true, dmarc: true, ipWarmedUp: true, frequencyOk: true, consentGranted: true, hasUnsubscribe: true });
    expect(r.ok).toBe(true);
  });
  it('缺 DKIM/未预热/无许可 → 列出多项 blocker', () => {
    const r = evaluateChannelCompliance('email', { spf: true, dkim: false, dmarc: true, ipWarmedUp: false, consentGranted: false });
    expect(r.ok).toBe(false);
    expect(r.blockers.length).toBeGreaterThanOrEqual(3);
  });
  it('即时通讯仅校验许可', () => {
    expect(evaluateChannelCompliance('whatsapp', { consentGranted: true }).ok).toBe(true);
    expect(evaluateChannelCompliance('whatsapp', { consentGranted: false }).ok).toBe(false);
  });
});

describe('自动回执不计首响 + 首响达标工作小时口径', () => {
  it('receipt 不计首响；first_response/followup 计', () => {
    expect(countsAsFirstResponse('receipt')).toBe(false);
    expect(countsAsFirstResponse('first_response')).toBe(true);
    expect(countsAsFirstResponse('followup_2')).toBe(true);
  });
  it('回执若被判 commit → 强制降为 info（无承诺）', () => {
    expect(receiptTier('commit')).toBe('info');
    expect(receiptTier('info')).toBe('info');
  });
  it('elapsed ≤ SLA 达标，否则超时', () => {
    expect(assessFirstResponseMet(3.5, 4)).toBe('met'); // A 级 4 工作小时
    expect(assessFirstResponseMet(4.5, 4)).toBe('breached');
    expect(assessFirstResponseMet(23, 24)).toBe('met');
    expect(assessFirstResponseMet(25, 24)).toBe('breached');
  });
});

describe('待执行环节 → 草稿种类', () => {
  it('S5 三档各自对应首响 / 二次 / 三次；S6 及终态不属跟进', () => {
    expect(followupKindFromPendingStage('S5-1')).toBe('first_response');
    expect(followupKindFromPendingStage('S5-2')).toBe('followup_2');
    expect(followupKindFromPendingStage('S5-3')).toBe('followup_3');
    expect(followupKindFromPendingStage('S6')).toBeNull();
    expect(followupKindFromPendingStage(null)).toBeNull();
  });
});

describe('AI 草稿模板', () => {
  it('三档模板主题与正文各不同，且带出产品与数量', () => {
    const base = { product: '玻璃血清-乳液瓶 30ml', category: '血清-乳液瓶', qty: 1800, contactName: 'Nina' };
    const first = composeFollowupDraft({ ...base, kind: 'first_response', rawSubject: 'Web form: 30ml glass serum bottle' });
    const second = composeFollowupDraft({ ...base, kind: 'followup_2' });
    const third = composeFollowupDraft({ ...base, kind: 'followup_3' });
    expect(first.subject).toBe('Re: Web form: 30ml glass serum bottle');
    expect(first.body).toContain('Dear Nina,');
    expect(first.body).toContain('1800 pcs');
    expect(second.subject).toContain('Following up');
    expect(third.subject).toContain('Last follow-up');
    expect(second.body).not.toBe(third.body);
  });
  it('模板自身不得含承诺表述（否则专员无法自审定发送）', () => {
    for (const kind of ['first_response', 'followup_2', 'followup_3', 'receipt'] as const) {
      const d = composeFollowupDraft({ kind, product: 'glass bottle', category: 'bottle', qty: 5000 });
      expect(looksCommitment(d.subject, d.body), `${kind} 被判承诺类`).toBe(false);
    }
  });
  it('人工改写含价格/交期 → 判为承诺类（分级口径与落库端同源）', () => {
    expect(looksCommitment('Re: bottle', 'Our price is 0.4 USD per pc.')).toBe(true);
    expect(looksCommitment('交期确认', 'ok')).toBe(true);
    expect(looksCommitment('Re: bottle', 'Could you confirm the capacity you want?')).toBe(false);
  });
});

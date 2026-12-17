// 境外 Agent 审核规则纯函数单测（M6 sg_agent_review，门禁项：fail-closed）。
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AGENT_REVIEW_RULE,
  applyIdentityPolicy,
  decideAgentReview,
  hasPersonalIdentity,
  isFreeEmailDomain,
  validateAgentReviewRule,
  type AgentJudgement,
  type SgFerryInquiryPayload,
} from './agent-review.js';

function judgement(over: Partial<AgentJudgement> = {}): AgentJudgement {
  return {
    isProductInquiry: true,
    isProductInquiryConfidence: 0.9,
    representsCompany: true,
    representsCompanyConfidence: 0.9,
    identities: [
      { field: 'companyName', value: 'ACME Packaging Ltd', kind: 'company', confidence: 0.95 },
      { field: 'website', value: 'https://acme.example', kind: 'company', confidence: 0.9 },
      { field: 'contactName', value: 'Jane Buyer', kind: 'company', confidence: 0.85 },
    ],
    redactedBody: 'We need 5000pcs glass dropper bottles, 30ml.',
    redactionConfidence: 0.9,
    residualPersonal: 0,
    model: 'heuristic',
    promptVersion: 'v1',
    ...over,
  };
}

describe('validateAgentReviewRule（合规强制项不可关）', () => {
  it('缺省 → 默认规则且无告警', () => {
    const v = validateAgentReviewRule(null);
    expect(v.ok).toBe(true);
    expect(v.resolved).toEqual(DEFAULT_AGENT_REVIEW_RULE);
  });

  it('关闭强制项/调低阈值 → 强制置真并抬升', () => {
    const v = validateAgentReviewRule({
      requireProductInquiry: false,
      requireCompany: false,
      dropPersonalIdentity: false,
      redactFreeText: false,
      uncertainPolicyInquiry: 'drop_field',
      uncertainPolicyDiligence: 'discard_record',
      minConfidence: 0.1,
      minRedactionConfidence: 0,
    });
    expect(v.ok).toBe(false);
    expect(v.resolved.requireProductInquiry).toBe(true);
    expect(v.resolved.requireCompany).toBe(true);
    expect(v.resolved.dropPersonalIdentity).toBe(true);
    expect(v.resolved.redactFreeText).toBe(true);
    expect(v.resolved.uncertainPolicyInquiry).toBe('discard_record');
    expect(v.resolved.uncertainPolicyDiligence).toBe('drop_field');
    expect(v.resolved.minConfidence).toBeGreaterThanOrEqual(0.5);
    expect(v.resolved.minRedactionConfidence).toBeGreaterThanOrEqual(0.5);
    expect(v.warnings.length).toBeGreaterThan(0);
  });
});

describe('applyIdentityPolicy（代表公司保留 / 纯个人剔除 / 判不了按口径）', () => {
  const rule = DEFAULT_AGENT_REVIEW_RULE;

  it('代表公司身份保留，纯个人身份剔除', () => {
    const r = applyIdentityPolicy(
      [
        { field: 'companyName', value: 'ACME', kind: 'company', confidence: 0.9 },
        { field: 'contactName', value: 'Jane', kind: 'company', confidence: 0.9 },
        { field: 'personalEmail', value: 'jane@gmail.com', kind: 'person', confidence: 0.95 },
      ],
      rule,
      'inquiry',
    );
    expect(r.kept.map((k) => k.field)).toEqual(['companyName', 'contactName']);
    expect(r.dropped.some((d) => d.field === 'personalEmail')).toBe(true);
    expect(r.uncertainHit).toBe(false);
  });

  it('询盘：判不了 → 标记 uncertainHit（调用方整条舍弃）', () => {
    const r = applyIdentityPolicy([{ field: 'companyPhone', value: '+65 1234 5678', kind: 'uncertain', confidence: 0.4 }], rule, 'inquiry');
    expect(r.kept).toHaveLength(0);
    expect(r.uncertainHit).toBe(true);
  });

  it('背调：判不了 → 仅剔除该字段，不整条丢弃', () => {
    const r = applyIdentityPolicy(
      [
        { field: 'companyName', value: 'ACME', kind: 'company', confidence: 0.9 },
        { field: 'socialAccount', value: '@jane_personal', kind: 'uncertain', confidence: 0.3 },
      ],
      rule,
      'diligence',
    );
    expect(r.kept.map((k) => k.field)).toEqual(['companyName']);
    expect(r.dropped.some((d) => d.field === 'socialAccount')).toBe(true);
  });

  it('公司判定但置信不足 → 按不确定处理（fail-closed）', () => {
    const r = applyIdentityPolicy([{ field: 'contactName', value: 'Jane', kind: 'company', confidence: 0.2 }], rule, 'inquiry');
    expect(r.kept).toHaveLength(0);
    expect(r.uncertainHit).toBe(true);
  });

  it('黑名单字段即便被判 company 也剔除', () => {
    const r = applyIdentityPolicy([{ field: 'idNumber', value: 'X1234567', kind: 'company', confidence: 0.99 }], rule, 'inquiry');
    expect(r.kept).toHaveLength(0);
    expect(r.dropped[0]?.kind).toBe('person');
  });
});

describe('decideAgentReview（询盘 A：判不了就舍弃）', () => {
  const rule = DEFAULT_AGENT_REVIEW_RULE;

  it('合格 → accepted，正文与公司身份保留', () => {
    const d = decideAgentReview('inquiry', judgement(), rule);
    expect(d.accepted).toBe(true);
    expect(d.discardReason).toBeNull();
    expect(d.body).toContain('dropper bottles');
    expect(d.kept.some((k) => k.field === 'companyName')).toBe(true);
  });

  it('非产品询盘 → 舍弃', () => {
    const d = decideAgentReview('inquiry', judgement({ isProductInquiry: false }), rule);
    expect(d.accepted).toBe(false);
    expect(d.discardReason).toContain('非产品询盘');
    expect(d.body).toBe('');
  });

  it('不代表公司 → 舍弃', () => {
    const d = decideAgentReview('inquiry', judgement({ representsCompany: false }), rule);
    expect(d.accepted).toBe(false);
    expect(d.discardReason).toContain('不代表公司');
  });

  it('置信不足 → 舍弃', () => {
    const d = decideAgentReview('inquiry', judgement({ isProductInquiryConfidence: 0.3 }), rule);
    expect(d.accepted).toBe(false);
  });

  it('身份判不了 → 整条舍弃', () => {
    const d = decideAgentReview(
      'inquiry',
      judgement({ identities: [{ field: 'companyName', value: 'ACME', kind: 'company', confidence: 0.9 }, { field: 'companyPhone', value: '+65 1', kind: 'uncertain', confidence: 0.2 }] }),
      rule,
    );
    expect(d.accepted).toBe(false);
    expect(d.discardReason).toContain('整条舍弃');
  });

  it('缺公司名 → 舍弃', () => {
    const d = decideAgentReview('inquiry', judgement({ identities: [{ field: 'website', value: 'https://acme.example', kind: 'company', confidence: 0.9 }] }), rule);
    expect(d.accepted).toBe(false);
    expect(d.discardReason).toContain('缺少公司名');
  });

  it('缺代表公司的身份（只有公司名）→ 舍弃', () => {
    const d = decideAgentReview('inquiry', judgement({ identities: [{ field: 'companyName', value: 'ACME', kind: 'company', confidence: 0.9 }] }), rule);
    expect(d.accepted).toBe(false);
    expect(d.discardReason).toContain('缺少代表公司的身份信息');
  });

  it('正文复扫仍有纯个人身份残留 → 舍弃', () => {
    const d = decideAgentReview('inquiry', judgement({ residualPersonal: 2 }), rule);
    expect(d.accepted).toBe(false);
    expect(d.discardReason).toContain('残留');
  });

  it('正文剔除置信不足 → 舍弃', () => {
    const d = decideAgentReview('inquiry', judgement({ redactionConfidence: 0.5 }), rule);
    expect(d.accepted).toBe(false);
  });

  it('正文为空 → 舍弃', () => {
    const d = decideAgentReview('inquiry', judgement({ redactedBody: '   ' }), rule);
    expect(d.accepted).toBe(false);
  });
});

describe('decideAgentReview（背调 B：判不了仅剔除字段）', () => {
  it('含不确定身份仍可接受（字段被剔除）', () => {
    const d = decideAgentReview(
      'diligence',
      judgement({
        identities: [
          { field: 'companyName', value: 'ACME', kind: 'company', confidence: 0.9 },
          { field: 'website', value: 'https://acme.example', kind: 'company', confidence: 0.9 },
          { field: 'socialAccount', value: '@maybe', kind: 'uncertain', confidence: 0.2 },
        ],
      }),
    );
    expect(d.accepted).toBe(true);
    expect(d.dropped.some((x) => x.field === 'socialAccount')).toBe(true);
  });
});

describe('摆渡兜底', () => {
  it('免费邮箱域识别', () => {
    expect(isFreeEmailDomain('a@gmail.com', DEFAULT_AGENT_REVIEW_RULE)).toBe(true);
    expect(isFreeEmailDomain('buyer@acme.example', DEFAULT_AGENT_REVIEW_RULE)).toBe(false);
  });

  it('载荷含纯个人身份字段 → 拒收', () => {
    const p: SgFerryInquiryPayload = {
      kind: 'inquiry',
      sourceId: null,
      channel: 'email',
      externalRef: null,
      rawSubject: null,
      body: 'x',
      lang: null,
      receivedAt: null,
      identities: [{ field: 'personalPhone', value: '+65 1234 5678' }],
      agentConfidence: 0.9,
      agentModel: 'heuristic',
      agentPromptVersion: 'v1',
      traceId: 't',
    };
    expect(hasPersonalIdentity(p)).toBe(true);
  });
});

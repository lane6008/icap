// 漏斗结果值派生（M2 / M3 列表「当前状态」列）与下一步待执行环节派生（「超时预警」列）。
import { describe, expect, it } from 'vitest';
import { resolveFunnelStatus, resolvePendingStageKey } from './status.js';

describe('resolveFunnelStatus（阶段 → 结果值）', () => {
  it('S1 / S6 / S7 / S8 单值阶段', () => {
    expect(resolveFunnelStatus({ stage: 'S1' })).toBe('S1已采集');
    expect(resolveFunnelStatus({ stage: 'S6' })).toBe('S6已报价');
    expect(resolveFunnelStatus({ stage: 'S7' })).toBe('S7已寄样');
    expect(resolveFunnelStatus({ stage: 'S8' })).toBe('S8已成交');
  });

  it('S2 按三道关状态区分 已入库 / 待审核 / 审核未通过', () => {
    expect(resolveFunnelStatus({ stage: 'S2', inquiryStatus: 'active' })).toBe('S2已入库');
    expect(resolveFunnelStatus({ stage: 'S2', inquiryStatus: 'review' })).toBe('S2待审核');
    expect(resolveFunnelStatus({ stage: 'S2', inquiryStatus: 'rejected' })).toBe('S2审核未通过');
    expect(resolveFunnelStatus({ stage: 'S2' })).toBe('S2已入库');
  });

  it('S3 按是否有归属人区分 已分派 / 待分派', () => {
    expect(resolveFunnelStatus({ stage: 'S3', assigned: true })).toBe('S3已分派');
    expect(resolveFunnelStatus({ stage: 'S3', assigned: false })).toBe('S3待分派');
    expect(resolveFunnelStatus({ stage: 'S3' })).toBe('S3待分派');
  });

  it('S4 背调：无报告 / 待审 = 待背调；确认可开发 = 已背调；红线未解除 = 未通过', () => {
    expect(resolveFunnelStatus({ stage: 'S4' })).toBe('S4待背调');
    expect(resolveFunnelStatus({ stage: 'S4', diligenceReviewStatus: null })).toBe('S4待背调');
    expect(resolveFunnelStatus({ stage: 'S4', diligenceReviewStatus: 'pending', diligenceRedline: false })).toBe('S4待背调');
    expect(resolveFunnelStatus({ stage: 'S4', diligenceReviewStatus: 'approved', diligenceRedline: false })).toBe('S4已背调');
    expect(resolveFunnelStatus({ stage: 'S4', diligenceReviewStatus: 'pending', diligenceRedline: true })).toBe('S4背调未通过');
    expect(resolveFunnelStatus({ stage: 'S4', diligenceReviewStatus: 'approved', diligenceRedline: true })).toBe('S4背调未通过');
    // 人工改判解除红线 → 视为已背调
    expect(resolveFunnelStatus({ stage: 'S4', diligenceReviewStatus: 'overridden', diligenceRedline: true })).toBe('S4已背调');
  });

  it('S4 背调改判新结论不新增结果值：不通过=未通过，上级审核中=待背调', () => {
    expect(resolveFunnelStatus({ stage: 'S4', diligenceReviewStatus: 'rejected', diligenceRedline: false })).toBe('S4背调未通过');
    // 红线与否不改变「不通过」结论
    expect(resolveFunnelStatus({ stage: 'S4', diligenceReviewStatus: 'rejected', diligenceRedline: true })).toBe('S4背调未通过');
    // 送上级 = 背调环节尚未出终论，仍算待背调
    expect(resolveFunnelStatus({ stage: 'S4', diligenceReviewStatus: 'escalated', diligenceRedline: false })).toBe('S4待背调');
  });

  it('S5 按跟进环节落 已首响 / 已二次跟进 / 已三次跟进；环节缺失保守按首响', () => {
    expect(resolveFunnelStatus({ stage: 'S5', subStage: 'S5-1' })).toBe('S5已首响');
    expect(resolveFunnelStatus({ stage: 'S5', subStage: 'S5-2' })).toBe('S5已二次跟进');
    expect(resolveFunnelStatus({ stage: 'S5', subStage: 'S5-3' })).toBe('S5已三次跟进');
    expect(resolveFunnelStatus({ stage: 'S5' })).toBe('S5已首响');
    expect(resolveFunnelStatus({ stage: 'S5', subStage: 'S5-9' })).toBe('S5已首响');
  });

  it('lost 只有 S5 / S8 两个丢单结果值；其余阶段与溯源缺失统一回落「已丢单」', () => {
    expect(resolveFunnelStatus({ stage: 'lost', lostFromStage: 'S5' })).toBe('S5已丢单');
    expect(resolveFunnelStatus({ stage: 'lost', lostFromStage: 'S8' })).toBe('S8已丢单');
    // 定义外：不得产出「S3已丢单」这类定义外取值
    expect(resolveFunnelStatus({ stage: 'lost', lostFromStage: 'S3' })).toBe('已丢单');
    expect(resolveFunnelStatus({ stage: 'lost', lostFromStage: 'S1' })).toBe('已丢单');
    expect(resolveFunnelStatus({ stage: 'lost' })).toBe('已丢单');
    expect(resolveFunnelStatus({ stage: 'lost', lostFromStage: 'lost' })).toBe('已丢单');
  });

  it('阶段缺失回落占位符', () => {
    expect(resolveFunnelStatus({ stage: null })).toBe('—');
  });
});

describe('resolvePendingStageKey（结果值 → 下一步待执行环节）', () => {
  it('已完成环节的预警指向下一步：S5已二次跟进 → 三次跟进', () => {
    expect(resolvePendingStageKey({ stage: 'S5', subStage: 'S5-1' })).toBe('S5-2');
    expect(resolvePendingStageKey({ stage: 'S5', subStage: 'S5-2' })).toBe('S5-3');
    expect(resolvePendingStageKey({ stage: 'S5', subStage: 'S5-3' })).toBe('S6');
    // 环节缺失保守按首响已完成
    expect(resolvePendingStageKey({ stage: 'S5' })).toBe('S5-2');
    expect(resolvePendingStageKey({ stage: 'S5', subStage: 'S5-9' })).toBe('S5-2');
  });

  it('主阶段推进：已采集→审核、已入库→分派、已分派→背调、已报价→寄样、已寄样→赢单', () => {
    expect(resolvePendingStageKey({ stage: 'S1' })).toBe('S2');
    expect(resolvePendingStageKey({ stage: 'S2', inquiryStatus: 'active' })).toBe('S3');
    expect(resolvePendingStageKey({ stage: 'S3', assigned: true })).toBe('S4');
    expect(resolvePendingStageKey({ stage: 'S6' })).toBe('S7');
    expect(resolvePendingStageKey({ stage: 'S7' })).toBe('S8');
  });

  it('未完成态指向环节本身：待审核 / 待分派 / 待背调', () => {
    expect(resolvePendingStageKey({ stage: 'S2', inquiryStatus: 'review' })).toBe('S2');
    expect(resolvePendingStageKey({ stage: 'S3', assigned: false })).toBe('S3');
    expect(resolvePendingStageKey({ stage: 'S3' })).toBe('S3');
    expect(resolvePendingStageKey({ stage: 'S4' })).toBe('S4');
    expect(resolvePendingStageKey({ stage: 'S4', diligenceReviewStatus: 'pending', diligenceRedline: false })).toBe('S4');
    // 上级审核中：背调仍未完成，继续按 S4 预警（等人判，不是结论已出）
    expect(resolvePendingStageKey({ stage: 'S4', diligenceReviewStatus: 'escalated', diligenceRedline: false })).toBe('S4');
  });

  it('背调已通过 → 待首响；人工改判解除红线同样算已通过', () => {
    expect(resolvePendingStageKey({ stage: 'S4', diligenceReviewStatus: 'approved', diligenceRedline: false })).toBe('S5-1');
    expect(resolvePendingStageKey({ stage: 'S4', diligenceReviewStatus: 'overridden', diligenceRedline: true })).toBe('S5-1');
  });

  it('结论已出但未通过、终态、阶段缺失一律不预警', () => {
    expect(resolvePendingStageKey({ stage: 'S2', inquiryStatus: 'rejected' })).toBeNull();
    // 背调改判为不通过：结论已出，不再催背调
    expect(resolvePendingStageKey({ stage: 'S4', diligenceReviewStatus: 'rejected', diligenceRedline: false })).toBeNull();
    expect(resolvePendingStageKey({ stage: 'S4', diligenceReviewStatus: 'pending', diligenceRedline: true })).toBeNull();
    expect(resolvePendingStageKey({ stage: 'S4', diligenceReviewStatus: 'approved', diligenceRedline: true })).toBeNull();
    expect(resolvePendingStageKey({ stage: 'S8' })).toBeNull();
    expect(resolvePendingStageKey({ stage: 'lost', lostFromStage: 'S5' })).toBeNull();
    expect(resolvePendingStageKey({ stage: null })).toBeNull();
  });
});

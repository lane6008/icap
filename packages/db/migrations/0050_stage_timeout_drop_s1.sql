-- ============================================================================
-- Migration 0050 — M6 超时规则删除 S1 询盘采集档（规则键由 10 档收为 9 档）
-- 口径（2026-12 用户定）：
--   * 超时预警指向「还没执行的下一步环节」；S1 只有「已采集」一个结果值，下一步恒为 S2 询盘审核，
--     没有任何状态会消费 S1 档，故从 M6 超时规则中删除。
--   * 规则键现为 9 档：S2 / S3 / S4 / S5-1 / S5-2 / S5-3 / S6 / S7 / S8。
--   * 应用层读入口（domain normalizeStageTimeoutRules）本就忽略未知键；本迁移只清理已落库的残留配置。
-- 运行身份：属主。幂等（可重复执行）。
-- ============================================================================

UPDATE icap_setting
   SET value = jsonb_set(value, '{rules}', (value->'rules') - 'S1'),
       updated_at = now()
 WHERE key = 'funnel.stage_timeout'
   AND jsonb_typeof(value->'rules') = 'object'
   AND (value->'rules') ? 'S1';

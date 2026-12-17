-- ============================================================================
-- Migration 0056 — 背调「通过与不通过」判定规则上线（M6-03 补充）
-- 口径（2026-12-17 用户裁定）：
--   * 背调规则页在「分渠道背调方案」之外，增加「通过与不通过判定规则」，参数在线可改、保存即生效：
--       passMinVerifiedLayers  判「通过」所需已验证证据层数下限（1~8，默认 8）
--       passMaxPendingItems    判「通过」允许的待核实项上限（0~20，默认 0）
--       blockHighPaymentRisk   付款风险高/极高不得判「通过」（默认开）
--       blockHighRiskCountry   命中高风险国家/存疑项不得判「通过」（默认开）
--     默认值与 packages/domain/src/diligence/report.ts 的历史硬编码评级口径完全等价（不改既有行为）。
--   * 合规纪律仍不可配（domain 强制）：制裁/管制/不可靠实体命中即红线→不通过；红线报告不得判「通过」；
--     名单覆盖非全量一律不给绿灯；任何情形都不自动确认可开发（须人工审核）。
-- 运行身份：属主（DATABASE_URL_OWNER）。幂等（可重复执行）。
-- ============================================================================

-- 1) 规则码放开：compliance_rule.code 增加 diligence_verdict -------------------------
ALTER TABLE compliance_rule DROP CONSTRAINT IF EXISTS chk_cr_code;
ALTER TABLE compliance_rule ADD CONSTRAINT chk_cr_code CHECK (code IN
  ('collection_filter', 'diligence_channel', 'sg_agent_review', 'diligence_verdict'));

COMMENT ON COLUMN compliance_rule.code IS
  '规则代码：collection_filter（M6-01 采集过滤）/ diligence_channel（M6-03 分渠道背调方案）/ diligence_verdict（M6-03 通过与不通过判定规则）/ sg_agent_review（境外 Agent 审核 A/B 规则）';

-- 2) 种子：判定规则默认口径（与 domain DEFAULT_DILIGENCE_VERDICT 一致，active=true 即生效）
INSERT INTO compliance_rule (org_id, code, config, active, version)
VALUES (
  1,
  'diligence_verdict',
  '{"passMinVerifiedLayers":8,"passMaxPendingItems":0,"blockHighPaymentRisk":true,"blockHighRiskCountry":true}',
  true,
  1
)
ON CONFLICT (org_id, code) DO NOTHING;

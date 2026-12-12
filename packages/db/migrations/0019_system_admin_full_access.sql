-- 0019: 让 system_admin 具备全部能力（scope=company），使 admin 账号可访问所有业务/系统模块，无任何例外，
-- 消除逐模块 403（如 采集数据源 source:health、BI 看板 analytics:view、背调报告 background:view、
-- 工作日历 calendar:view、概览 dashboard:view、尽调复核 diligence:review 等）。
-- 注：用户明确要求 admin 持有全部权限，故 diligence:review 也授予 system_admin（verify.sql 已同步放宽）。
-- 幂等：ON CONFLICT DO NOTHING，已存在的授予不重复插入。
INSERT INTO icap_role_permission (org_id, role_code, capability, effect, scope)
SELECT 1, 'system_admin', c.capability, 'allow', 'company'
  FROM (
    SELECT DISTINCT capability
      FROM icap_role_permission
     WHERE effect = 'allow'
  ) c
ON CONFLICT (org_id, role_code, capability) DO NOTHING;

-- 0020: M6-01 采集过滤规则补「销售地区」——目标国家 / 剔除国家（可维护）。
-- 默认目标国家 = 现有 16 个目标地区（DE/PT/ES/FR/IT/RU/KR/JP/SA/TH/VN/TR/NL/ID/IL/IN）；剔除国家为空。
-- 幂等：jsonb 合并，仅覆盖这两个键，不影响其它阈值（noise/phishing/maxRateRps 等）。
-- 校验与回落由 domain validateCollectionFilterRule 负责（非法码剔除、重叠时剔除优先）。
UPDATE compliance_rule
   SET config = config
       || jsonb_build_object(
            'targetCountries',  '["DE","PT","ES","FR","IT","RU","KR","JP","SA","TH","VN","TR","NL","ID","IL","IN"]'::jsonb,
            'excludedCountries','[]'::jsonb
          ),
       updated_at = now()
 WHERE org_id = 1 AND code = 'collection_filter';

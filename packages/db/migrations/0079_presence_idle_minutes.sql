-- ============================================================================
-- Migration 0079 — M9-09 在线判定窗口改分钟口径（1~60 分钟，默认 5 分钟）与存量数据归一
-- 口径：
--   · presence.heartbeat_ttl_seconds 底层仍存秒 { ttlSeconds }（listUsers 按秒计算在线灯）；
--   · 对外表单改按分钟配置（1~60 分钟，默认 5 分钟），故把存量非整分钟秒值归一为整分钟；
--   · 旧系统缺省 90 秒（非用户主动配置的整分钟值）重置为新缺省 300 秒（5 分钟）；
--   · 会话空闲超时（退回登录页，10~60 分钟默认 15 分钟）使用新键 session.idle_timeout_minutes，
--     缺省不落行即按 15 分钟生效，无需预插行。
-- 运行身份：属主。幂等。
-- ============================================================================

UPDATE icap_setting
SET value = jsonb_build_object(
      'ttlSeconds',
      CASE
        WHEN (value->>'ttlSeconds')::int = 90 THEN 300
        ELSE LEAST(3600, GREATEST(60, round((value->>'ttlSeconds')::numeric / 60.0)::int * 60))
      END
    ),
    updated_at = now()
WHERE key = 'presence.heartbeat_ttl_seconds'
  AND (value->>'ttlSeconds') ~ '^\d+$'
  AND (value->>'ttlSeconds')::int BETWEEN 60 AND 3600
  AND ((value->>'ttlSeconds')::int = 90 OR (value->>'ttlSeconds')::int % 60 <> 0);

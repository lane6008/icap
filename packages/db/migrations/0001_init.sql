-- ============================================================================
-- Migration 0001 — 扩展 + ICAP 角色 + 基础函数 + 组织隔离基线
-- 依据 PDP D1 / D5 / D3.4。运行身份：数据库属主（postgres）。幂等。
-- ============================================================================

-- 1) 扩展（本地实测：vector 0.8.7 · pgcrypto 1.3 · pg_trgm 1.6 可用未装）
CREATE EXTENSION IF NOT EXISTS "vector";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- 2) ICAP 数据库角色（非属主 · NOSUPERUSER · NOINHERIT，RLS 生效前提）
--    生产口令须经 KMS/Secrets 注入，此处为本地开发口令占位。
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'icap_app') THEN
    CREATE ROLE icap_app LOGIN PASSWORD 'icap_app_pwd' NOSUPERUSER NOINHERIT NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'icap_projection') THEN
    CREATE ROLE icap_projection LOGIN PASSWORD 'icap_projection_pwd' NOSUPERUSER NOINHERIT NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'icap_ownership_sync') THEN
    CREATE ROLE icap_ownership_sync LOGIN PASSWORD 'icap_ownership_sync_pwd' NOSUPERUSER NOINHERIT NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;

ALTER ROLE icap_app           CONNECTION LIMIT 100;
ALTER ROLE icap_projection    CONNECTION LIMIT 20;
ALTER ROLE icap_ownership_sync CONNECTION LIMIT 20;

-- 3) 基础函数
-- 3.1 updated_at 自动维护触发器函数
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

-- 3.2 仅追加表防护：拒绝 UPDATE/DELETE（审计/事件/台账/知识流水）
CREATE OR REPLACE FUNCTION deny_audit_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '%.% 仅追加：禁止 % （修正请以补偿记录表达）',
    TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;

-- 3.3 当前组织隔离键：读会话变量 app.org_id，缺省回落 1（内部单组织）
CREATE OR REPLACE FUNCTION current_org_id() RETURNS int
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('app.org_id', true), ''), '1')::int
$$;

-- 4) 授权基线：icap_app 可连接并使用 public schema；person/department 仅 SELECT（人事只读）
--    库名可能含大小写，用 current_database() 动态拼接，避免标识符折叠错配。
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO icap_app, icap_projection, icap_ownership_sync', current_database());
END $$;
GRANT USAGE ON SCHEMA public TO icap_app, icap_projection, icap_ownership_sync;
-- 人事行政主数据只读（不授予 INSERT/UPDATE/DELETE）
GRANT SELECT ON TABLE person, department TO icap_app, icap_projection, icap_ownership_sync;
-- 默认权限：后续属主建表由 0002+ 迁移显式 GRANT，不隐式放开

-- 5) 组织常量说明：内部单组织 org_id=1；ICAP 以常量 + RLS 会话变量承载（附录 B-10）。
--    若后续需多主体，另建 icap_org 表；本迁移不预置 org 表。

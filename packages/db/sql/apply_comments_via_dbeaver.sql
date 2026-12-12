-- ============================================================================
-- 在 DBeaver 里一次跑完：应用 0021–0028 字段注释迁移 + 写迁移记账 + 核验覆盖率
--
-- 为什么这样做：本机 IDE 终端卡在 PowerShell 续行提示符（>>），node/pnpm/psql 都送不进去；
--   而 DBeaver 能正常连库，所以把它当执行通道。脚本用 lo_import + lo_get 把
--   packages/db/migrations/*.sql 的**磁盘原文**读进服务器再 EXECUTE，
--   因此不存在手工复制粘贴改写注释内容的风险，也天然避开 $$ 嵌套引号问题。
--
-- 前置条件（两条都必须满足）：
--   1) 必须用超级用户连接（即 .env 里 PGSQL_USER，默认 postgres）。
--      不要用 icap_app —— 它不是表属主（COMMENT ON 会被拒），也无 lo_import 权限。
--   2) 目标库为 ICAP_pg，且 PostgreSQL 服务与本机同机（下面 dir 是服务器进程可读的路径）。
--
-- 执行方式：在 DBeaver 里 File → Open 本文件，然后按 Alt+X（Execute SQL script），
--   不要只按 Ctrl+Enter（那只执行当前一条语句）。
-- 幂等：icap_schema_migrations 已有对应版本号则跳过；重复执行只会用同名注释覆盖。
-- ============================================================================

DO $$
DECLARE
  dir      text := 'E:/0-Qoder/0-ICAP/packages/db/migrations/';
  files    text[] := ARRAY[
    '0021_comments_identity.sql',
    '0022_comments_inquiry.sql',
    '0023_comments_customer.sql',
    '0024_comments_followup.sql',
    '0025_comments_quotation.sql',
    '0026_comments_knowledge.sql',
    '0027_comments_platform.sql',
    '0028_comments_guardrail.sql'
  ];
  f        text;
  ver      text;
  lo       oid;
  body     text;
  n_ok     int := 0;
  n_skip   int := 0;
BEGIN
  IF to_regclass('public.icap_schema_migrations') IS NULL THEN
    CREATE TABLE public.icap_schema_migrations (
      version    text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
  END IF;

  FOREACH f IN ARRAY files LOOP
    ver := regexp_replace(f, '\.sql$', '');

    IF EXISTS (SELECT 1 FROM public.icap_schema_migrations WHERE version = ver) THEN
      RAISE NOTICE '= skip  %（已记账，不重复执行）', ver;
      n_skip := n_skip + 1;
      CONTINUE;
    END IF;

    lo   := lo_import(dir || f);
    body := convert_from(lo_get(lo), 'UTF8');
    PERFORM lo_unlink(lo);

    IF body IS NULL OR length(body) < 100 THEN
      RAISE EXCEPTION '读取迁移文件失败或内容过短：%', dir || f;
    END IF;

    EXECUTE body;
    INSERT INTO public.icap_schema_migrations (version) VALUES (ver);
    RAISE NOTICE '> apply  %  ok', ver;
    n_ok := n_ok + 1;
  END LOOP;

  RAISE NOTICE '注释迁移完毕：应用 % 个，跳过 % 个', n_ok, n_skip;
END $$;

-- ── 核验 ①：迁移记账是否已到 0028 ──────────────────────────────────────────
SELECT count(*) AS applied_total, max(version) AS latest,
       count(*) FILTER (WHERE version ~ '^002[1-8]_comments') AS comment_migrations
  FROM public.icap_schema_migrations;

-- ── 核验 ②：逐对象列注释覆盖率（期望 commented = cols 且 tbl_comment = 有）────
-- 排序差额放在子查询外层，因为 PostgreSQL 的 ORDER BY 不允许对输出列别名做运算（42703）。
-- 想要一次拿全的核验，改用单网格脚本 sql/verify_comments_dbeaver.sql。
SELECT * FROM (
  SELECT c.relname                                                          AS tbl,
         (SELECT count(*) FROM pg_attribute a
           WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS cols,
         (SELECT count(*) FROM pg_description d
           WHERE d.objoid = c.oid AND d.classoid = 'pg_class'::regclass
             AND d.objsubid > 0)                                            AS commented,
         CASE WHEN obj_description(c.oid, 'pg_class') IS NULL
              THEN '缺' ELSE '有' END                                        AS tbl_comment
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
) t
 ORDER BY t.commented - t.cols, t.tbl;

-- ── 核验 ③：仍缺注释的具体列（person / department 按约定排除，不视为缺口）──
SELECT c.relname AS tbl, a.attname AS col
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  LEFT JOIN pg_description d
         ON d.objoid = c.oid AND d.classoid = 'pg_class'::regclass AND d.objsubid = a.attnum
 WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
   AND d.description IS NULL
   AND c.relname NOT IN ('person', 'department')
 ORDER BY 1, 2;

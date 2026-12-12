-- ============================================================================
-- 注释覆盖率核验（纯只读，单条语句 → 单个结果网格）
--
-- 为什么只用一条语句：DBeaver 执行多语句脚本时，未 pin 的结果标签页会在后续
--   语句报错时被自动关闭，导致已经跑出来的数据也读不回来。合成一个网格后，
--   要么全部拿到，要么整体报错，不存在半截证据。
--
-- 为什么 section 分组：一次看清「迁移记账 / 覆盖率合计 / 列注释缺口 / 表注释缺口 / 缺注释明细」。
--
-- 期望结果：
--   0-SUMMARY  migrations        comment_migrations=8
--   0-SUMMARY  coverage          objects=41、columns_commented=columns_total、tables_commented=41
--   1-COL-GAP  无行
--   2-TBL-GAP  无行
--   3-MISSING-COL 无行
--   4-DONE     gaps            0 objects with gap
--
-- 注意：person / department 属外部 HR 主数据，按约定排除（不是缺口）。
-- PostgreSQL 的 ORDER BY 不能对输出列别名做运算（42703），故差额排序放在子查询内完成。
-- ============================================================================

WITH obj AS (
  SELECT c.oid, c.relname,
         (SELECT count(*) FROM pg_attribute a
           WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS cols,
         (SELECT count(*) FROM pg_description d
           WHERE d.objoid = c.oid AND d.classoid = 'pg_class'::regclass AND d.objsubid > 0) AS commented,
         (obj_description(c.oid, 'pg_class') IS NOT NULL) AS has_tbl
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
     AND c.relname NOT IN ('person', 'department')
),
mig AS (
  SELECT count(*) AS applied_total, max(version) AS latest,
         count(*) FILTER (WHERE version ~ '^002[1-8]_comments') AS comment_migrations
    FROM public.icap_schema_migrations
)
SELECT '0-SUMMARY'::text AS section, 'migrations'::text AS key,
       'applied_total=' || applied_total || ' latest=' || coalesce(latest, '-') ||
       ' comment_migrations=' || comment_migrations AS detail
  FROM mig
UNION ALL
SELECT '0-SUMMARY', 'coverage',
       'objects=' || count(*) || ' columns_total=' || sum(cols) ||
       ' columns_commented=' || sum(commented) ||
       ' tables_commented=' || count(*) FILTER (WHERE has_tbl)
  FROM obj
UNION ALL
SELECT '1-COL-GAP', relname, 'cols=' || cols || ' commented=' || commented
  FROM (SELECT relname, cols, commented FROM obj WHERE commented < cols
         ORDER BY relname LIMIT 100) g
UNION ALL
SELECT '2-TBL-GAP', relname, 'cols=' || cols || ' commented=' || commented
  FROM (SELECT relname, cols, commented FROM obj WHERE NOT has_tbl
         ORDER BY relname LIMIT 100) g
UNION ALL
SELECT '3-MISSING-COL', relname, col
  FROM (SELECT c.relname AS relname, a.attname AS col
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
          LEFT JOIN pg_description d
                 ON d.objoid = c.oid AND d.classoid = 'pg_class'::regclass AND d.objsubid = a.attnum
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
           AND d.description IS NULL
           AND c.relname NOT IN ('person', 'department')
         ORDER BY 1, 2 LIMIT 200) m
UNION ALL
SELECT '4-DONE', 'gaps',
       (SELECT count(*) FROM obj WHERE commented < cols OR NOT has_tbl)::text || ' objects with gap'
ORDER BY 1, 2;

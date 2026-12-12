-- ============================================================================
-- 字段注释覆盖自查（只读）—— 应用迁移 0021–0028 后运行，用于确认注释真的落库了
-- 运行方式：pnpm --filter @icap/db db:comments:check
--          或 node packages/db/sql/run_psql.mjs -f sql/check_comments.sql
-- 三段输出：① 逐表统计 ② 缺注释明细 ③ 合计
-- ============================================================================

\echo '===== ① 逐表统计（expected: commented = cols 且 tbl_comment = yes）====='
-- PostgreSQL 的 ORDER BY 不允许对输出列别名做运算（42703），故包裹一层子查询。
SELECT * FROM (
  SELECT c.relname                                                          AS tbl,
         (SELECT count(*) FROM pg_attribute a
           WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS cols,
         (SELECT count(*) FROM pg_description d
           WHERE d.objoid = c.oid AND d.classoid = 'pg_class'::regclass
             AND d.objsubid > 0)                                            AS commented,
         CASE WHEN obj_description(c.oid, 'pg_class') IS NULL
              THEN 'no' ELSE 'yes' END                                      AS tbl_comment
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relkind IN ('r', 'p', 'v', 'm')
) t
 ORDER BY (t.tbl IN ('person', 'department')), t.commented - t.cols, t.tbl;

\echo '===== ② 缺注释明细（person / department 为外部 HR 主数据，有意不覆盖）====='
SELECT c.relname AS tbl, a.attname AS col
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  LEFT JOIN pg_description d
         ON d.objoid = c.oid AND d.classoid = 'pg_class'::regclass AND d.objsubid = a.attnum
 WHERE n.nspname = 'public'
   AND c.relkind IN ('r', 'p', 'v', 'm')
   AND d.description IS NULL
   AND c.relname NOT IN ('person', 'department')
 ORDER BY 1, 2;

\echo '===== ③ 合计 ====='
SELECT count(*)                                                        AS columns_total,
       count(*) FILTER (WHERE d.description IS NOT NULL)               AS columns_commented,
       (SELECT count(*) FROM pg_description d
          JOIN pg_class c2 ON c2.oid = d.objoid AND d.classoid = 'pg_class'::regclass
          JOIN pg_namespace n2 ON n2.oid = c2.relnamespace
         WHERE n2.nspname = 'public' AND d.objsubid = 0)               AS tables_commented
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  LEFT JOIN pg_description d
         ON d.objoid = c.oid AND d.classoid = 'pg_class'::regclass AND d.objsubid = a.attnum
 WHERE n.nspname = 'public'
   AND c.relkind IN ('r', 'p', 'v', 'm')
   AND c.relname NOT IN ('person', 'department');

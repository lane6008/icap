-- 阶段跃迁前置门一致性自检：演示数据必须自洽 —— 到达 SN = SN 上一环节凭证齐全。
-- 口径与 apps/icap-api/src/funnel/funnel.service.ts 的 #stageEvidence 完全一致
-- （背调走「本条询盘优先、回落同客户最新一份」的 LATERAL 回显；首响认 sent_at 非空；报价认 approved；寄样认有登记）。
SELECT i.external_ref                                                        AS ext,
       i.funnel_stage                                                        AS stage,
       i.funnel_sub_stage                                                    AS sub,
       COALESCE(br.review_status, '-')                                       AS diligence,
       CASE WHEN br.review_status IN ('approved', 'overridden') THEN 'OK' ELSE 'MISS' END AS gate_diligence,
       CASE WHEN d.sent THEN 'OK' ELSE 'MISS' END                            AS gate_first_response,
       CASE WHEN q.approved THEN 'OK' ELSE 'MISS' END                        AS gate_quotation,
       CASE WHEN s.recorded THEN 'OK' ELSE 'MISS' END                        AS gate_sample
  FROM inquiry i
  LEFT JOIN LATERAL (
    SELECT b.review_status FROM background_report b
     WHERE b.org_id = i.org_id
       AND (b.inquiry_id = i.id OR (i.customer_id IS NOT NULL AND b.customer_id = i.customer_id))
     ORDER BY (b.inquiry_id = i.id)::int DESC, b.created_at DESC, b.id DESC LIMIT 1
  ) br ON true
  LEFT JOIN LATERAL (
    SELECT bool_or(d2.sent_at IS NOT NULL) AS sent FROM inquiry_draft d2
     WHERE d2.org_id = i.org_id AND d2.inquiry_id = i.id AND d2.deleted_at IS NULL AND d2.kind = 'first_response'
  ) d ON true
  LEFT JOIN LATERAL (
    SELECT bool_or(q2.status = 'approved') AS approved FROM quotation q2
     WHERE q2.org_id = i.org_id AND q2.inquiry_id = i.id AND q2.deleted_at IS NULL
  ) q ON true
  LEFT JOIN LATERAL (
    SELECT EXISTS (SELECT 1 FROM sample_record s2
                     WHERE s2.org_id = i.org_id AND s2.inquiry_id = i.id AND s2.deleted_at IS NULL) AS recorded
  ) s ON true
 WHERE i.org_id = 1 AND i.deleted_at IS NULL AND i.funnel_stage IN ('S5', 'S6', 'S7', 'S8')
 ORDER BY i.funnel_stage, i.external_ref;

-- 违规汇总：任一 S5+ 询盘缺上游凭证即列出（应为 0 行）。
SELECT i.external_ref AS ext, i.funnel_stage AS stage, x.missing
  FROM inquiry i
  CROSS JOIN LATERAL (
    SELECT trim(both ',' FROM
        (CASE WHEN EXISTS (SELECT 1 FROM background_report b
                         WHERE b.org_id = i.org_id AND b.inquiry_id = i.id AND b.review_status IN ('approved', 'overridden'))
              THEN '' ELSE 'diligence,' END)
      || (CASE WHEN EXISTS (SELECT 1 FROM inquiry_draft d
                          WHERE d.org_id = i.org_id AND d.inquiry_id = i.id AND d.deleted_at IS NULL
                            AND d.kind = 'first_response' AND d.sent_at IS NOT NULL)
              THEN '' ELSE 'firstResponse,' END)
      || (CASE WHEN i.funnel_stage IN ('S6', 'S7', 'S8')
                AND NOT EXISTS (SELECT 1 FROM quotation q
                             WHERE q.org_id = i.org_id AND q.inquiry_id = i.id AND q.deleted_at IS NULL AND q.status = 'approved')
              THEN 'quotation,' ELSE '' END)
      || (CASE WHEN i.funnel_stage IN ('S7', 'S8')
                AND NOT EXISTS (SELECT 1 FROM sample_record s
                             WHERE s.org_id = i.org_id AND s.inquiry_id = i.id AND s.deleted_at IS NULL)
              THEN 'sample,' ELSE '' END)
    ) AS missing
  ) x
 WHERE i.org_id = 1 AND i.deleted_at IS NULL AND i.funnel_stage IN ('S5', 'S6', 'S7', 'S8') AND x.missing <> ''
 ORDER BY 1;

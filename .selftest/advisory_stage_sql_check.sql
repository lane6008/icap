-- 只读校验：建议卡「② 阶段超时」SQL（与 advisory.service.ts 同源）能否正常执行
SELECT i.id, i.funnel_stage, i.funnel_sub_stage, i.stage_entered_at, i.level, i.channel, i.owner_person_id, p.real_name AS owner_name,
       br.review_status AS diligence_review_status, br.redline AS diligence_redline
  FROM inquiry i LEFT JOIN person p ON p.id = i.owner_person_id
  LEFT JOIN LATERAL (
    SELECT b.review_status, b.redline FROM background_report b
     WHERE b.org_id=i.org_id
       AND (b.inquiry_id=i.id OR (i.customer_id IS NOT NULL AND b.customer_id=i.customer_id))
     ORDER BY (b.inquiry_id=i.id)::int DESC, b.created_at DESC, b.id DESC LIMIT 1
  ) br ON true
 WHERE i.org_id=1 AND i.deleted_at IS NULL AND i.status='active' AND i.funnel_stage IN ('S1','S2','S3','S4','S5','S6','S7')
 ORDER BY i.stage_entered_at LIMIT 20;

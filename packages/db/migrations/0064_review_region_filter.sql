-- ============================================================================
-- Migration 0064 — 采集过滤国别判定落队列（M6-01 / M2-01-02）
-- 口径（用户 2026-12-21）：M6-01 采集过滤的「销售地区」自本日起真正参与①过滤关判定 ——
--   * 命中「剔除国家」→ 拦截：inquiry.status='rejected'（废单，可申诉），不建客户；
--   * 「目标国家」清单非空且询盘国别不在其中 → 转人工：inquiry.status='review' + review_queue；
--     目标清单为空则不参与（只按剔除清单拦）。
--   询盘原始件 inquiry_raw 仍照写（仅追加留痕），故台账可回溯、可改判，不静默丢弃。
-- 本迁移只做一件事：给 review_queue.queue_type 增加 region_review 取值（非目标国待复核），
--   否则上述队列项会撞 chk_rq_type 而落不了库。不改列语义、不加索引、不动数据。
-- 运行身份：属主。幂等。
-- ============================================================================

ALTER TABLE review_queue DROP CONSTRAINT IF EXISTS chk_rq_type;
ALTER TABLE review_queue ADD CONSTRAINT chk_rq_type CHECK (queue_type IN
  ('low_confidence_triage','dedup_review','missing_elements','reject_appeal','level_fix',
   'diligence_review','draft_review','countersign','pia_task','recycle_confirm',
   'followup_prompt','rule_review','price_review',
   'escalate_leader','escalate_admin','region_review'));

COMMENT ON CONSTRAINT chk_rq_type ON review_queue IS
  '队列类型枚举：新增 region_review（询盘国别不在 M6-01 目标国家清单内，转人工复核）；取值集合与 @icap/domain decideFilter 的 outside_target 结论、workbench 队列标签同源';

COMMENT ON COLUMN review_queue.queue_type IS
  '队列类型：low_confidence_triage 低置信分级 / dedup_review 查重仲裁 / missing_elements 要素缺失 / reject_appeal 废单申诉 / level_fix 等级修正 / diligence_review 背调确认可开发 / draft_review 草稿审定 / countersign 职能会签 / pia_task 合规任务 / recycle_confirm 回收确认 / followup_prompt 催跟进 / rule_review 规则评审 / price_review 价格评审 / escalate_leader 提交上级 / escalate_admin 提交系统管理员 / region_review 非目标国复核（DB CHECK 限枚举）';

-- ============================================================================
-- Migration 0049 — 漏斗「阶段名 / 结果值」双口径 + S5 更名商机跟进
-- 口径（2026-12 用户定）：
--   * 阶段名（做什么）：S1 询盘采集 / S2 询盘审核 / S3 线索分派 / S4 背调 /
--     S5 商机跟进 / S6 报价 / S7 寄样 / S8 赢单。列表「超时预警」列显示阶段名。
--   * 结果值（做到哪一步，即「当前状态」）：S1已采集；S2已入库 / S2待审核 / S2审核未通过；
--     S3已分派 / S3待分派；S4已背调 / S4待背调 / S4背调未通过；
--     S5已首响 / S5已二次跟进 / S5已三次跟进 / S5已丢单；S6已报价；S7已寄样；S8已成交 / S8已丢单。
--   * 派生在应用层 domain（resolveFunnelStatus：阶段 + 三道关状态 + 归属人 + 最新背调报告 + 丢单前阶段），
--     本迁移只同步注释，不改结构、不改数据。
--   * S8 赢单允许销售人员手动标记丢单（自动触发仍由服务层拒绝）；DB CHECK 本就不禁 S8→lost，无需改约束。
-- 运行身份：属主。幂等（仅 COMMENT，可重复执行）。
-- ============================================================================

COMMENT ON COLUMN inquiry.funnel_stage IS '漏斗阶段只读投影（阶段名）：S1 询盘采集 / S2 询盘审核 / S3 线索分派 / S4 背调 / S5 商机跟进 / S6 报价 / S7 寄样 / S8 赢单 / lost。唯一写来源是 funnel_event 事件重放（icap_projection 角色），业务账号无该列 UPDATE 权限且受 trg_inquiry_projection_guard 守卫；人工改阶段须走漏斗事件接口。展示层的「当前状态」结果值（S5已二次跟进 / S4背调未通过 / S8已丢单 等）由 domain resolveFunnelStatus 按本列 + 状态派生，不落库';

COMMENT ON COLUMN inquiry.funnel_sub_stage IS 'S5 商机跟进内的跟进环节只读投影：S5-1 首响 / S5-2 二次跟进 / S5-3 三次跟进；仅当 funnel_stage=''S5'' 时非空，其余阶段恒为 NULL。写保护同 funnel_stage（仅 icap_projection 可写）。结果值口径：S5-1=S5已首响 / S5-2=S5已二次跟进 / S5-3=S5已三次跟进';

COMMENT ON COLUMN funnel_event.to_stage IS '变更后阶段 S1…S8 / lost（DB CHECK）；投影值取按 created_at 排序的最后一条事件的 to_stage。lost 终态：S1–S7 可自动或人工标记，S8 赢单仅限销售人员手动标记（是否允许由服务层按触发方式把关）';

COMMENT ON COLUMN funnel_event.from_stage IS '变更前阶段；该询盘首条事件可为 NULL。末条事件为 lost 时，本列即「丢单前阶段」，用于派生结果值「S?已丢单」';

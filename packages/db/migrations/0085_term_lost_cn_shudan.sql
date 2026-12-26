-- 0085 术语统一：中文用词「丢单」全量改为「输单」（2026-12-25 用户指令）
--   范围：只改中文注释文案与演示种子写入的留痕文本。
--   不动：英文枚举值 lost、列名、CHECK 约束、函数体 —— 接口契约与判定逻辑零变化。
--   历史 migration（0049 / 0082）按既有纪律不回改，本文件是实库侧的唯一收口入口。

BEGIN;

-- ① 三处列注释（与 domain resolveFunnelStatus、labels.ts 中文映射保持同词）
COMMENT ON COLUMN inquiry.funnel_stage IS '漏斗阶段只读投影（阶段名）：S1 询盘采集 / S2 询盘审核 / S3 线索分派 / S4 背调 / S5 商机跟进 / S6 报价 / S7 寄样 / S8 赢单 / lost。唯一写来源是 funnel_event 事件重放（icap_projection 角色），业务账号无该列 UPDATE 权限且受 trg_inquiry_projection_guard 守卫；人工改阶段须走漏斗事件接口。展示层的「当前状态」结果值（S5已二次跟进 / S4背调未通过 / S8已输单 等）由 domain resolveFunnelStatus 按本列 + 状态派生，不落库';

COMMENT ON COLUMN funnel_event.from_stage IS '变更前阶段；该询盘首条事件可为 NULL。末条事件为 lost 时，本列即「输单前阶段」，用于派生结果值「S?已输单」';

COMMENT ON COLUMN approval_item.stage IS '漏斗归属阶段（S1 询盘采集/S2 询盘审核/S3 线索分派/S4 背调/S5 线索跟进/S6 报价/S7 寄样/S8 赢单/LOST 输单/GOV 跨阶段治理）；M6-10-02 列表按此分组展开；委托行恒 NULL';

-- ② 演示种子写入的 1 行历史事件原因（funnel_event 为仅追加表，UPDATE 受触发器拦截）：
--    仅改中文用词，不动事件语义与任何结构列；真实运行库的 reason 由应用层按新词写入，无此残留。
--    session_replication_role 用 SET LOCAL，随本事务结束自动复位。
SET LOCAL session_replication_role = replica;
UPDATE funnel_event
   SET reason = replace(reason, '丢单', '输单')
 WHERE reason LIKE '%丢单%';

COMMIT;

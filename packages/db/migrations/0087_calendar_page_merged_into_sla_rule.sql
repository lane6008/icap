-- ============================================================================
-- Migration 0087 — 取消「工作日历」独立页、并入 M6-06「超时规则」后的编号对齐
-- 背景（用户定案）：
--   ① 取消「工作日历」独立页（该页号已回收）：节假日标定、每周工作日设置、工作日历列表（行内修改 / 删除）全部并入
--      M6-06「超时规则」——计时基准与计时阈值同页维护，不再跳页来回；
--   ② M6-06 页内功能点按页面自上而下区块重排为 5 项：
--      M6-06-01 节假日标定（选日期标定日类型 / 单日时段）｜M6-06-02 每周工作日与上下班时间设置｜
--      M6-06-03 SLA 截止试算｜M6-06-04 漏斗阶段与跟进环节超时阈值（行内修改）｜
--      M6-06-05 工作日历列表（具体日期优先于每周规则 · 行内修改 / 删除）；
--   ③ 下游页面整体顺位前移一名：风控设置→M6-07、境外审核规则→M6-08、审批会签规则→M6-09；
--   ④ 原「审批与委托规则」台账的两个功能点号（列表 / 行内人员指定）现统一为 M6-09-01（本页只有一个功能点）。
-- 编号口径不变（事实源 apps/web/src/nav/menu.ts 数组顺序）；本次改后规模：11 模块 / 64 页 / 228 功能点。
-- 需要落库修正的是「持久化了旧编号」的三类：
--   1) pg_description（表/列注释）里的功能号：显式 COMMENT ON 重发（不 UPDATE 系统目录），
--      语句由 .selftest/gen_comment_0087.mjs 从实库现有注释按同一映射生成；
--   2) 已灌数据里的旧编号文案（approval_item.exec_note·chain_desc / advisory.detail）：
--      按旧串精确匹配改写，只改编号，不改任何业务事实；
--   3) icap_setting(key='module.numbering')：改写为 V2.2 快照（M6 去掉「工作日历」页、页数 65→64、功能点 232→228）。
-- 铁律：历史不回改 —— 迁移 0001~0086 正文与更早的注释保持原样（属演进证据）；
--       agent_audit_event / funnel_event / outbox / feishu_event / event_delegation 等留痕表里的
--       历史编号属审计证据，一律不改（本迁移不触碰这些表的行数据）。
-- 运行身份：属主（DATABASE_URL_OWNER）。幂等（可重复执行，改后不再命中 WHERE）。
-- ============================================================================

-- 1) 库内注释（表/列）功能号刷新：按 0087 映射重发 COMMENT ON
COMMENT ON TABLE agent_policy IS
  'Agent 动作授权策略（M9-05 安全护栏 / M6-07 风控设置）：allow / ask / deny 三态，硬规则不可被降级，支持通配工具与版本化';

COMMENT ON TABLE approval_item IS
  '审批与委托事项台账（M6-09）：一行＝一个审批/会签事项，或某事项上一次「委托人 → 受托人」委托；全员可查，部门经理及以上可维护；审批行委托状态由生效委托行派生（无委托显示「—」）';

COMMENT ON TABLE event_delegation IS
  '事件委托登记（原「事件委托」页；0071 起并入 M6-09 审批与委托台账，本表归档只读）：一行＝某事项上「委托人 → 受托人」的一次授权，含原因与有效期；生效联动按事项落到发送门禁与成交确认兜底，撤销即恢复拦截';

COMMENT ON TABLE quotation_signer IS
  '会签人管理（M5-04）：按系统中会签事项（approval_item_id）从 person 表选择人员（person_id）登记财务主管/法务/产品经理等会签人，记录部门/姓名/飞书账号；本页登记人员进入 M6-09 会签人候选池，并开通/关联系统账号（signer 角色）以便本人在 M1-04 会签工作台直接处理待会签节点';

COMMENT ON TABLE send_exception IS
  '【已退役·归档只读】发件白名单例外（原「事件委托」页）：0063 起唯一事实源为 event_delegation（matter=''send_auth''），0071 起再并入 M6-09 审批与委托台账，发送门禁改读新表，本表不再写入';

COMMENT ON TABLE work_calendar IS
  '工作日历（M6-06 超时规则页内维护）：SLA 计时的唯一数据侧；逐日标定节假日 / 调休 / 单日时段（具体日期优先），未单独维护的日期按每周工作日规则计时；缺日期由应用层回落周一至周五 09:00–18:00 并告警 source=fallback（不入库）';

COMMENT ON COLUMN approval_item.signer_person_ids IS
  'M6-09 会签事项指定的会签人员 person.id 数组（候选取自 M5-04 已登记启用人员池，M5-04 列表同步回显）';

COMMENT ON COLUMN approval_item.stage IS
  '漏斗归属阶段（S1 询盘采集/S2 询盘审核/S3 线索分派/S4 背调/S5 线索跟进/S6 报价/S7 寄样/S8 赢单/LOST 输单/GOV 跨阶段治理）；M6-09-01 列表按此分组展开；委托行恒 NULL';

COMMENT ON COLUMN approval_item.approver_person_ids IS
  '审批人 person.id 数组（jsonb，仅台账：M6-09-01 行内「人员指定」维护，展示在列表/详情，不回写执行链鉴权；会签人另见 signer_person_ids）';

COMMENT ON COLUMN inquiry_draft.owner_person_id IS
  '生成时刻的收件归属快照，发件授权（M6-09 台账委托）校验基准；归属变更后旧草稿仍按快照判定';

COMMENT ON COLUMN pi_record.cs_skipped_reason IS
  'M6-09「PI会签」跳过会签原因留痕（停用/动作改为自决或跳过/未达起签金额下限）；正常会签为 NULL';

-- 2) 已灌数据里的旧编号文案：只改编号与页面名，不改业务事实
--    ① 台账执行点注记（先 08→07 再 09→08，串不同源故不互相命中）
UPDATE approval_item
   SET exec_note = replace(exec_note, 'M6-08 风控设置', 'M6-07 风控设置')
 WHERE exec_note LIKE '%M6-08 风控设置%';

UPDATE approval_item
   SET exec_note = replace(exec_note, 'M6-09 境外审核规则', 'M6-08 境外审核规则')
 WHERE exec_note LIKE '%M6-09 境外审核规则%';

UPDATE approval_item
   SET exec_note = replace(exec_note, 'M6-10 台账委托', 'M6-09 台账委托') -- code-refs:allow-legacy
 WHERE exec_note LIKE '%M6-10 台账委托%'; -- code-refs:allow-legacy

--    ② 执行链说明里的台账号
UPDATE approval_item
   SET chain_desc = replace(chain_desc, '须本人或 M6-10 登记的受托确认人拍定', '须本人或 M6-09 登记的受托确认人拍定') -- code-refs:allow-legacy
 WHERE chain_desc LIKE '%须本人或 M6-10 登记的受托确认人拍定%'; -- code-refs:allow-legacy

UPDATE approval_item
   SET chain_desc = replace(chain_desc, '由主管及以上在 M6-10 台账登记发件授权', '由主管及以上在 M6-09 台账登记发件授权') -- code-refs:allow-legacy
 WHERE chain_desc LIKE '%由主管及以上在 M6-10 台账登记发件授权%'; -- code-refs:allow-legacy

--    ③ 预警明细里的计时基准页号（工作日历已并入 M6-06）
UPDATE advisory
   SET detail = replace(detail::text, '工作日历（M6-07）', '工作日历（M6-06）')::jsonb -- code-refs:allow-legacy
 WHERE detail::text LIKE '%工作日历（M6-07）%'; -- code-refs:allow-legacy

-- 3) 编号口径的权威落库快照：M6 页面清单去掉「工作日历」，规模改为 64 页 / 228 功能点
INSERT INTO icap_setting (org_id, key, value, updated_at)
VALUES (
  1,
  'module.numbering',
  '{"version":"V2.2","rule":"一级 M1..M11 = 左侧导航顺序；二级 M<模块>-<页面> = items 顺序；三级 M<模块>-<页面>-<功能> = features 顺序（按页面自上而下区块排布）；事实源 apps/web/src/nav/menu.ts，禁止硬编码","modules":{"M1":"今日工作台","M2":"市场询盘","M3":"销售转化","M4":"经营看板","M5":"信息管理","M6":"规则设置","M7":"知识库","M8":"外贸工具箱","M9":"系统设置","M10":"账户与安全","M11":"飞书集成"},"pages":{"M3":"转化漏斗/分派/背调/跟单/报价/寄样/赢单","M6":"采集过滤/查重归一/线索等级/背调规则/分派规则/超时规则/风控设置/境外审核规则/审批会签规则"},"m6_calendar_merged":"工作日历独立页取消并并入超时规则（M6-06），风控设置/境外审核规则/审批会签规则顺位前移为 M6-07/M6-08/M6-09","display":"一级号=二级菜单顶部说明开头；二级号=页头说明开头；三级号=页头功能点编号条 + 规则页小节卡头","l2_pages":64,"l3_features":228,"prev_version":"V2.1"}',
  now()
)
ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();

-- ============================================================================
-- Migration 0077 — 模块编号 V2.1 重排的数据与注释对齐（配合 apps/web/src/nav/menu.ts V2.1 重写）
-- 编号规则（V2.1 唯一口径，事实源 = nav/menu.ts 数组顺序）：
--   * 一级模块 M1..M11 = 左侧一级导航顺序，连续无跳号（与 V2.0 相同，一级号不变）；
--   * 二级页面 M<模块>-<页面序号> = 本模块 items 数组顺序（两位）；
--   * 三级功能点 M<模块>-<页面序号>-<功能序号> = 本页面 features 数组顺序（两位），
--     features 按页面内容区自上而下的实际区块排布逐块列出（统计区 / 操作按钮区 / 列表卡片 /
--     只读面板 / 规则小节），一个可见区块占一个三级号 —— V2.1 起共 64 页 / 233 个三级功能点。
-- 本次仅 M6「规则设置」页内序号按菜单顺序顺延（V2.0 → V2.1）：
--   M6-06 线索等级规则 → M6-03；M6-03 背调规则 → M6-04；M6-04 分派规则 → M6-05；M6-05 超时规则 → M6-06。
--   （M6-01 采集过滤 / M6-02 查重归一 / M6-07 工作日历 / M6-08 风控设置 / M6-09 境外审核 / M6-10 审批与委托 不变；
--    M1..M5、M7..M11 二级号全部不变，故本迁移不触碰任何路由与页面键。）
-- V2.1 显示口径（编号只出现在结构性位置，界面正文仍只显示中文）：
--   ① 二级菜单顶部说明文字开头 = 一级模块编号；② 页头说明文字开头 = 二级页面编号；
--   ③ 页头下「功能点编号条」= 本页全部三级功能点编号（新增，所有页面统一可见）；
--   ④ 规则页 RuleKit 小节卡头 = 与编号条同源的三级编号（不再另起 01/02 位置号）。
-- 需要落库修正的是「持久化了旧编号」的两类 + 库内注释：
--   1) pg_description（表/列/索引注释）里的功能号：显式 COMMENT ON 重发（不 UPDATE 系统目录），
--      保证 ICAP_DD_V2.1 数据字典与软件编号同源；
--   2) 已灌数据里的旧编号文案（advisory.detail / approval_item.exec_note·chain_desc·note /
--      workbench_task_config.note）：按旧串精确匹配改写，只改编号与页面名，不改任何业务事实；
--   3) icap_setting(key='module.numbering')：改写为 V2.1 快照（含 M6 顺延映射），供权限设置页、
--      数据字典、运维脚本同源引用。
-- 铁律：历史不回改 —— 迁移 0057~0076 正文与更早的注释保持原样（属演进证据）；
--       agent_audit_event / funnel_event / outbox / feishu_event / event_delegation 等留痕表
--       里的历史路径与编号属审计证据，一律不改（本迁移不触碰这些表）。
-- 运行身份：属主（DATABASE_URL_OWNER）。幂等（可重复执行，改后不再命中 WHERE）。
-- ============================================================================

-- 1) 库内注释（表/列）功能号刷新：显式重发 COMMENT ON
--    ①「编号见思维导图 V2.0」版本号升 V2.1
COMMENT ON TABLE agent_model_config IS
  '按业务 Agent 配置大模型选择（M9-10 系统设置可维护）：12 类 Agent 各一行，维护所用模型/参数/降级/启停；编号见思维导图 V2.1';

COMMENT ON TABLE workbench_task_config IS
  '工作台任务定义（M9-04 可维护）：一行一种待办，含展示名、类别、数据来源、处理角色、处理入口路由与启停；编号口径见 ICAP 思维导图 V2.1（一级 M1..M11 = 导航顺序，三级 = 页面区块顺序）';

--    ② 分派域：原 M6-04 分派规则 → V2.1 的 M6-05
COMMENT ON TABLE assign_profile IS
  '销售分派画像（M6-05 匹配输入）：区域/产品线/语言/资深级/负载上限，一人一条（未删除集合内唯一）';

COMMENT ON COLUMN assign_profile.load_cap IS
  '私海活跃询盘上限，默认 50（M6-05）；达到上限即从候选中剔除';

COMMENT ON TABLE department IS
  '组织部门表（人事只读源，应用账号仅 SELECT）：部门树 parent_id/level + region 区域标记，供 M6-05 分派规则匹配、M5 人员归属使用';

COMMENT ON COLUMN department.region IS
  '区域/BU 标记，供 M6-05 分派规则匹配';

COMMENT ON TABLE assign_rule IS
  '定向分派规则（M6-05-03 在线维护，仅销售部经理及上级可写）：命中信号（区域/产品线/语言/渠道）直接锁定目标人或候选组，可叠加资深组别门槛，优先于通用负载匹配';

COMMENT ON COLUMN assign_rule.min_seniority IS
  '资深组别门槛（M6-05-03）：命中本规则后候选池仅保留 assign_profile.seniority >= 本值者（1 初级…5 资深）；NULL=不限资深级。固定目标人同样受本门槛约束';

--    ③ 背调规则页：原 M6-03 → V2.1 的 M6-04（采集过滤仍是 M6-01）
COMMENT ON TABLE compliance_rule IS
  '可维护规则集：M6-01 采集过滤规则与 M6-04 背调规则（分渠道方案 + 通过判定），jsonb 配置 + active 上线标志 + 版本；合规强制项由 domain 校验把关，不可被关闭';

COMMENT ON COLUMN compliance_rule.code IS
  '规则代码：collection_filter（M6-01 采集过滤）/ diligence_channel（M6-04 分渠道背调方案）/ diligence_verdict（M6-04 通过与不通过判定规则）/ sg_agent_review（境外 Agent 审核 A/B 规则）';

--    ④ 已退役的「事件委托」页：V2.1 起 M6-06 号已复用为超时规则，故注释改用页面名并指向 M6-10 台账
COMMENT ON TABLE event_delegation IS
  '事件委托登记（原「事件委托」页；0071 起并入 M6-10 审批与委托台账，本表归档只读）：一行＝某事项上「委托人 → 受托人」的一次授权，含原因与有效期；生效联动按事项落到发送门禁与成交确认兜底，撤销即恢复拦截';

COMMENT ON COLUMN approval_item.legacy_deleg_id IS
  '并表来源 event_delegation.id（0071 收编原「事件委托」页存量委托的一次性血缘标记，幂等防重与对账用；新登记行恒 NULL）';

COMMENT ON TABLE send_exception IS
  '【已退役·归档只读】发件白名单例外（原「事件委托」页）：0063 起唯一事实源为 event_delegation（matter=''send_auth''），0071 起再并入 M6-10 审批与委托台账，发送门禁改读新表，本表不再写入';

COMMENT ON COLUMN inquiry_draft.owner_person_id IS
  '生成时刻的收件归属快照，发件授权（M6-10 台账委托）校验基准；归属变更后旧草稿仍按快照判定';

-- 2) 已灌数据里的旧编号文案（精确匹配旧串，只换编号/页面名）
--    ① 预警建议阈值口径：私海上限取自 M6-05，SLA 分档取自 M6-06
UPDATE advisory
   SET detail = jsonb_set(detail, '{threshold}', '"≥0.85（M6-05 上限）"'::jsonb)
 WHERE detail->>'threshold' = '≥0.85（M6-04 上限）';

UPDATE advisory
   SET detail = jsonb_set(detail, '{threshold}', '"24 工作小时（M6-06 分档）"'::jsonb)
 WHERE detail->>'threshold' = '24 工作小时（M6-05 分档）';

--    ② 审批事项台账：处理入口注记的页面号按 V2.1 换算（跟单 M3-04 / 背调 M3-03 / 分派 M3-02）
UPDATE approval_item
   SET exec_note = 'M1-02 销售工作台 / M3-04 跟单（draft_review 队列）'
 WHERE exec_note = 'M1-02 销售工作台 / M3-05 跟单（draft_review 队列）';

UPDATE approval_item
   SET exec_note = 'M3-03 背调'
 WHERE exec_note = 'M3-04 背调';

UPDATE approval_item
   SET exec_note = 'M3-02 分派（含公海认领）'
 WHERE exec_note = 'M3-06 分派与公海';

UPDATE approval_item
   SET exec_note = 'M6-10 台账委托 / M3-04 跟单发送'
 WHERE exec_note = 'M6-06 事件委托 / M3-05 跟单发送';

--    ③ 审批链说明：事件委托已并表，改指 M6-10 台账
UPDATE approval_item
   SET chain_desc = '须本人或 M6-10 登记的受托确认人拍定；层级顶端无上级者预先指定受托人'
 WHERE chain_desc = '须本人或 M6-06 登记的受托确认人拍定；层级顶端无上级者预先指定受托人';

UPDATE approval_item
   SET chain_desc = '由主管及以上在 M6-10 台账登记发件授权（原「事件委托」页），门禁按有效期硬拦；撤销即恢复拦截'
 WHERE chain_desc = '由主管及以上在事件委托（M6-06）登记发件授权，门禁按有效期硬拦；撤销即恢复拦截';

--    ④ 并表血缘注记：去掉已复用的裸号 M6-06，改用页面名
UPDATE approval_item
   SET note = replace(note, '由 M6-06 事件委托并表', '由原「事件委托」页并表')
 WHERE note LIKE '由 M6-06 事件委托并表%';

--    ⑤ 工作台任务定义注记：分派与公私海已并为单页 M6-05
UPDATE workbench_task_config
   SET note = '保护期 / 超时待回收询盘的确认；规则口径见「规则设置 → 分派规则」（M6-05 合并页）'
 WHERE note = '保护期 / 超时待回收询盘的确认；规则口径见「规则设置 → 分派规则」（M6-04 + M6-05 合并页）';

-- 3) 编号口径的权威落库说明：写进 icap_setting，供权限设置页、数据字典、运维脚本同源引用
INSERT INTO icap_setting (org_id, key, value, updated_at)
VALUES (
  1,
  'module.numbering',
  '{"version":"V2.1","rule":"一级 M1..M11 = 左侧导航顺序；二级 M<模块>-<页面> = items 顺序；三级 M<模块>-<页面>-<功能> = features 顺序（按页面自上而下区块排布）；事实源 apps/web/src/nav/menu.ts，禁止硬编码","modules":{"M1":"今日工作台","M2":"市场询盘","M3":"销售转化","M4":"经营看板","M5":"信息管理","M6":"规则设置","M7":"知识库","M8":"外贸工具箱","M9":"系统设置","M10":"账户与安全","M11":"飞书集成"},"pages":{"M3":"转化漏斗/分派/背调/跟单/报价/寄样/赢单","M6":"采集过滤/查重归一/线索等级/背调规则/分派规则/超时规则/工作日历/风控设置/境外审核规则/审批与委托规则"},"m6_rotated_from":"M6-06->M6-03, M6-03->M6-04, M6-04->M6-05, M6-05->M6-06","display":"一级号=二级菜单顶部说明开头；二级号=页头说明开头；三级号=页头功能点编号条 + 规则页小节卡头","l3_features":233,"l2_pages":64,"prev_version":"V2.0"}',
  now()
)
ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();

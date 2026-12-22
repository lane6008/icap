-- ============================================================================
-- Migration 0057 — 模块编号 V2.0 重排的数据与注释对齐（配合 apps/web/src/nav/menu.ts 重写）
-- 编号规则（V2.0 唯一口径）：
--   * 一级模块 M1..M11 = 应用左侧一级导航顺序，连续无跳号；
--   * 二级页面 M<模块>-<页面>；三级功能点 M<模块>-<页面>-<功能>。
-- 本次一级模块轮换：M11 外贸工具箱 → M8；M8 系统设置 → M9；M9 账户与安全 → M10；M10 飞书集成 → M11。
--   （M1..M7 模块号不变，仅 M2/M3/M4/M6 页内序号按菜单顺序连续重排，消除历史跳号。）
-- 需要落库修正的是「持久化了旧编号」的三处 + 库内注释：
--   1) workbench_task_config.target_route：工作台待办的处理入口路由（旧 /app/M8/* 属系统设置，现为 /app/M9/*）；
--   2) icap_setting(key='permission.menu')：菜单可见性覆盖矩阵以页面键（如 M8.ferry）为键存储，
--      编号重排后旧键不再命中 → 删除覆盖行，回落 nav/permMatrix 的代码默认（等价页面「恢复默认设置」）；
--   3) icap_setting(key='home.route_by_role')：登录落地页白名单只有 M1/M4（domain HOME_ROUTE_OPTIONS），
--      若历史覆盖写过被轮换模块的路由，读侧 normalizeHomeRoutes() 本会自动回落，此处显式清理，避免脏值；
--   4) pg_description（表/列注释）里的功能号：改用显式 COMMENT ON 重发（不直接 UPDATE 系统目录），
--      保证 ICAP_DD_V2.0 数据字典与软件编号同源。
-- 铁律：只改「配置与注释」，不改任何业务事实数据；agent_audit_event / review_queue 等留痕里出现的历史路径
--       属审计证据，一律不回改（本迁移不触碰这些表）。
-- 运行身份：属主（DATABASE_URL_OWNER）。幂等（可重复执行）。
-- ============================================================================

-- 1) 工作台任务处理入口路由：旧模块号 → 新模块号（显式枚举，命中才生效，不做模糊 replace）
UPDATE workbench_task_config
   SET target_route = CASE target_route
         WHEN '/app/M8/compliance'      THEN '/app/M9/compliance'
         WHEN '/app/M8/ferry'           THEN '/app/M9/ferry'
         WHEN '/app/M8/guardrail'       THEN '/app/M9/guardrail'
         WHEN '/app/M8/permission'      THEN '/app/M9/permission'
         WHEN '/app/M8/sources'         THEN '/app/M9/sources'
         WHEN '/app/M8/workbench-task'  THEN '/app/M9/workbench-task'
         WHEN '/app/M8/dbcheck'         THEN '/app/M9/dbcheck'
         WHEN '/app/M8/home-jump'       THEN '/app/M9/home-jump'
         WHEN '/app/M8/session'         THEN '/app/M9/session'
         WHEN '/app/M8/risk'            THEN '/app/M6/risk'
         WHEN '/app/M9/username'        THEN '/app/M10/username'
         WHEN '/app/M9/change-password' THEN '/app/M10/change-password'
         WHEN '/app/M10/identity'       THEN '/app/M11/identity'
         WHEN '/app/M10/notify'         THEN '/app/M11/notify'
         WHEN '/app/M10/temp-password'  THEN '/app/M11/temp-password'
         WHEN '/app/M10/oauth'          THEN '/app/M11/oauth'
         WHEN '/app/M11/first-response' THEN '/app/M8/first-response'
         WHEN '/app/M11/won-checklist'  THEN '/app/M8/won-checklist'
         WHEN '/app/M11/quotation-diff' THEN '/app/M8/quotation-diff'
         WHEN '/app/M11/lead-time'      THEN '/app/M8/lead-time'
         WHEN '/app/M11/container'      THEN '/app/M8/container'
         WHEN '/app/M11/inbound-scan'   THEN '/app/M8/inbound-scan'
         WHEN '/app/M11/outbound-scan'  THEN '/app/M8/outbound-scan'
         ELSE target_route
       END,
     updated_at = now()
 WHERE target_route LIKE '/app/M%';

-- 2) 菜单可见性覆盖矩阵：旧页面键失配 → 删覆盖行回落代码默认（无该行时为幂等空操作）
DELETE FROM icap_setting WHERE key = 'permission.menu';

-- 3) 角色化跳转首页的在线覆盖：清掉写过被轮换模块路由的脏值（无该行时等价代码默认）
DELETE FROM icap_setting
 WHERE key = 'home.route_by_role'
   AND value::text ~ '/app/M(8|9|10|11)/';

-- 4) 库内注释（表/列）功能号刷新：显式重发 COMMENT ON（由 .selftest/gen_comment_renumber.mjs
--    从实库现有注释套用同一映射生成，再逐条人工核对页面语义后定稿）。
COMMENT ON TABLE advisory IS
  '预警与建议卡（M4-06）：规则扫描生成，人工确认采纳后才执行改派/回收/入队等动作；未采纳不产生任何业务动作';

COMMENT ON TABLE agent_policy IS
  'Agent 动作授权策略（M9-05 安全护栏 / M6-08 风控设置）：allow / ask / deny 三态，硬规则不可被降级，支持通配工具与版本化';

COMMENT ON TABLE background_report IS
  '客户背调报告（M3-01 触发 / M3-03 报告）：8 层证据链 + 绿黄红判定 + 合规筛查 + 人工审核状态；命中红线可挂起首响计时';

COMMENT ON TABLE collection_source IS
  '采集数据源配置（M2-03 / M9-01）：凭据只存 KMS 引用，明文口令绝不落库';

COMMENT ON TABLE data_snapshot IS
  '破坏性批量操作快照（M9-05 事后恢复）：软删除留前镜像、超阈值须审批、支持整轮回滚';

COMMENT ON TABLE department IS
  '组织部门表（人事只读源，应用账号仅 SELECT）：部门树 parent_id/level + region 区域标记，供 M6-04 分派规则匹配、M5 人员归属使用';

COMMENT ON TABLE feishu_event IS
  '飞书消息事件留痕（M11）：出站/入站均记账，只存脱敏摘要与回链，不含客户 PII 全文与明文口令；dedupe_key 保证幂等';

COMMENT ON TABLE ferry_task IS
  '跨境摆渡任务（M9-02）：task_id + attempt 幂等、方向与前缀防环、租约心跳领取、DLQ 归因、出境清单引用';

COMMENT ON TABLE icap_role_permission_default IS
  '角色权限默认基线快照：安装时冻结 icap_role_permission 全量，供 M9-03「恢复默认设置」整体回退；不随在线编辑变化';

COMMENT ON TABLE icap_setting IS
  '系统设置键值表（M9）：登录护栏、口令策略、组织默认时区等运行时配置';

COMMENT ON TABLE icap_verify_challenge IS
  '敏感操作一次性验证码表（M9-09 二次因子）：经飞书私聊下发，仅存哈希、短 TTL、单次消费、限尝试次数';

COMMENT ON TABLE inquiry_draft IS
  'AI 首响/跟进草稿（M3-04）：100% 人工审定后方可发送；承诺类（tier=commit）强制主管及以上审定且只能引用已验证知识';

COMMENT ON TABLE inquiry_raw IS
  '采集台账（原始件留痕，M2-02）：仅追加——icap_app 只有 SELECT / INSERT 权限，且 trg_inquiry_raw_append_only 拒绝 UPDATE 与 DELETE；三道关后的可改结论落在 inquiry，不在本表';

COMMENT ON TABLE quotation IS
  '报价单（M3-05）：对外要素 + 内部成本链快照 + 版本链（取代不覆盖已批准）+ 审批档位；批准后且校验通过方可对外';

COMMENT ON TABLE send_exception IS
  '发件白名单例外（M6-06）：允许非归属人越归属发送，须主管审批且未过期，否则发送拦截';

COMMENT ON TABLE work_calendar IS
  '工作日历（M6-07）：SLA 计时的唯一数据侧；缺日期由应用层回落周一至周五 09:00–18:00 并告警 source=fallback（不入库）';

COMMENT ON TABLE workbench_task_config IS
  '工作台任务定义（M9-04 可维护）：一行一种待办，含展示名、类别、数据来源、处理角色、处理入口路由与启停；编号口径见 ICAP 思维导图 V2.0（一级 M1..M11 = 导航顺序）';

COMMENT ON COLUMN assign_profile.load_cap IS
  '私海活跃询盘上限，默认 50（M6-04）；达到上限即从候选中剔除';

COMMENT ON COLUMN department.region IS
  '区域/BU 标记，供 M6-04 分派规则匹配';

COMMENT ON COLUMN inquiry_draft.owner_person_id IS
  '生成时刻的收件归属快照，发件权限（M6-06）校验基准；归属变更后旧草稿仍按快照判定';

COMMENT ON INDEX idx_rcr_rule_status IS
  '规则变更申请按规则码 + 状态检索（M6 规则变更 / M6-08 风控闸门阈值变更共用）';

-- 5) 编号口径的权威落库说明：写进 icap_setting，供权限设置页、数据字典、运维脚本同源引用
INSERT INTO icap_setting (org_id, key, value, updated_at)
VALUES (
  1,
  'module.numbering',
  '{"version":"V2.0","rule":"一级 M1..M11 = 左侧导航顺序；二级 M<模块>-<页面>；三级 M<模块>-<页面>-<功能>","modules":{"M1":"今日工作台","M2":"市场询盘","M3":"销售转化","M4":"经营看板","M5":"信息管理","M6":"规则设置","M7":"知识库","M8":"外贸工具箱","M9":"系统设置","M10":"账户与安全","M11":"飞书集成"},"rotated_from":"M11->M8, M8->M9, M9->M10, M10->M11"}',
  now()
)
ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();

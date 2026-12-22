-- 4) 库内注释（表/列）功能号刷新：按 V2.0 映射重发 COMMENT ON（由 .selftest/gen_comment_renumber.mjs 从实库现有注释生成）。
COMMENT ON TABLE advisory IS '预警与建议卡（M4-06）：规则扫描生成，人工确认采纳后才执行改派/回收/入队等动作；未采纳不产生任何业务动作';
COMMENT ON TABLE agent_policy IS 'Agent 动作授权策略（M6-08 安全护栏）：allow / ask / deny 三态，硬规则不可被降级，支持通配工具与版本化';
COMMENT ON TABLE collection_source IS '采集数据源配置（M2-03 / M9-01）：凭据只存 KMS 引用，明文口令绝不落库';
COMMENT ON TABLE data_snapshot IS '破坏性批量操作快照（M9-05 事后恢复）：软删除留前镜像、超阈值须审批、支持整轮回滚';
COMMENT ON TABLE feishu_event IS '飞书消息事件留痕（M11）：出站/入站均记账，只存脱敏摘要与回链，不含客户 PII 全文与明文口令；dedupe_key 保证幂等';
COMMENT ON TABLE ferry_task IS '跨境摆渡任务（M9-02）：task_id + attempt 幂等、方向与前缀防环、租约心跳领取、DLQ 归因、出境清单引用';
COMMENT ON TABLE icap_role_permission_default IS '角色权限默认基线快照：安装时冻结 icap_role_permission 全量，供 M9-03「恢复默认设置」整体回退；不随在线编辑变化。';
COMMENT ON TABLE icap_setting IS '系统设置键值表（M9）：登录护栏、口令策略、组织默认时区等运行时配置';
COMMENT ON TABLE icap_verify_challenge IS '敏感操作一次性验证码表（M9-09 二次因子）：经飞书私聊下发，仅存哈希、短 TTL、单次消费、限尝试次数';
COMMENT ON TABLE inquiry_draft IS 'AI 首响/跟进草稿（M3-04）：100% 人工审定后方可发送；承诺类（tier=commit）强制主管及以上审定且只能引用已验证知识';
COMMENT ON TABLE inquiry_raw IS '采集台账（原始件留痕，M2-02）：仅追加——icap_app 只有 SELECT / INSERT 权限，且 trg_inquiry_raw_append_only 拒绝 UPDATE 与 DELETE；三道关后的可改结论落在 inquiry，不在本表';
COMMENT ON TABLE quotation IS '报价单（M3-05）：对外要素 + 内部成本链快照 + 版本链（取代不覆盖已批准）+ 审批档位；批准后且校验通过方可对外';
COMMENT ON TABLE send_exception IS '发件白名单例外（M6-06）：允许非归属人越归属发送，须主管审批且未过期，否则发送拦截';
COMMENT ON TABLE work_calendar IS '工作日历（M6-07）：SLA 计时的唯一数据侧；缺日期由应用层回落周一至周五 09:00–18:00 并告警 source=fallback（不入库）';
COMMENT ON TABLE workbench_task_config IS '管理工作台任务定义（M9 系统设置可维护）：声明哪些业务需在管理工作台被审批/操作、由哪些角色处理、处理后跳去哪个页面做哪个动作';
COMMENT ON COLUMN assign_profile.load_cap IS '私海活跃询盘上限，默认 50（M6-04）；达到上限即从候选中剔除';
COMMENT ON COLUMN inquiry_draft.owner_person_id IS '生成时刻的收件归属快照，发件权限（M6-06）校验基准；归属变更后旧草稿仍按快照判定';
-- 共刷新 17 条注释

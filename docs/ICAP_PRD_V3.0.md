# 外贸询盘转化智能平台 ICAP 产品需求文档（PRD）V3.0

> **Export Inquiry Conversion Agent Platform**
>
> 2026年12月

# 一、文档信息

| 项目 | 内容 |
| --- | --- |
| 产品名称 | 外贸询盘转化智能平台 ICAP |
| 文档版本 | V3.0（由 V2.2 全量升版） |
| 撰写日期 | 2026-11-06（V1.0）；2026-12-07（V1.1/V1.2/V1.3 修订）；2026-12-08（V1.4 修订）；2026-12-12（V1.5 修订）；2026-12-22（V2.1 升版）；2026-12-25（V2.2 升版）；2026-12-26（V3.0 升版） |
| 升版口径 | **V3.0 正文（第二章起）全部换算为现行菜单编号并按源码与本地实库 ICAP_pg 对齐需求语义**，不再保留 V1.4/V1.5 旧编号正文；历史编号仅留存在文首「修订记录」与「编号口径对照」两小节供追溯 |
| 设计输入 | 《ICAP系统设计思维导图V3.0》（`docs/ICAP系统设计思维导图V3.0.pos`）、《ICAP 系统总体设计说明 V3.0》（`docs/ICAP_SDD_V3.0.md`）、《询盘转化 8 级漏斗 13 泳道流程图 V3.0》（`docs/ICAP_询盘转化8级漏斗_13泳道流程图V3.0.svg` / `.png`）；模块与页面的唯一事实源 = `apps/web/src/nav/menu.ts`（11 个一级模块 / 64 个二级页面 / 228 个三级功能点，migration 0087 起） |
| 事实基线 | 本地实库 ICAP_pg：migration 93 个（0001–0087）、57 张表、10 角色（含 `signer`）、85 个能力点、`icap_role_permission` 344 行（默认表 `icap_role_permission_default` 343 行）；后端 39 个控制器 / 261 条路由；库内 `icap_setting(key='module.numbering')` 快照仍为 `V2.2`（0087 写入的编号口径标识，本次仅文档升版未改库） |
| 产品形态 | AI Agent 平台（Web 工作台 + 自动化流水线 + 开放集成）；企业内部使用，设计目标独立部署于阿里云广州（主）+ 新加坡（跨境采集与交换）双地域 |
| 目标读者 | 产品、研发、设计、测试、外贸业务方（市场部/销售部/管理层） |

## 修订记录

| 版本 | 日期 | 修订内容 |
| --- | --- | --- |
| V1.0       | 2026-11-06 | 初始版本：以 ICAP 思维导图为基线（7 模块 / 8 级漏斗 / 双地域部署），对照外贸 ERP/CRM 行业惯例补全状态机、SLA、审批与风控门禁，共 7 模块 44 个功能组                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| V1.1       | 2026-12-07 | 按《ICAP系统设计思维导图V1.1》对齐编号：admin 工作台 M1-04→M1-03、DB 自检 M7-08→M7-07（原预留编号全部启用）；新增 **M8 登录页**（M8-01 账号-密码、M8-02 角色化跳转首页），模块总数 7→8；M5-04 补入 360° 视图与客户画像的边界声明；V1.0 的 ▲ 增强节点已被 V1.1 思维导图吸纳为基线                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| V1.2       | 2026-12-07 | M8 密码方案定稿（与思维导图 V1.2 对齐）：**随机初始密码（CSPRNG 12 位）+ 首登强制改密（不可取消）**，替代 111111/可取消基线；补入 **M8-03 弱口令风险提示** 功能行（改密强度校验+弱口令扫描）；新增 **M8-04 密码重置与找回**（管理员/主管重置、临时密码 24h 时效、飞书/钉钉机器人直发本人、P2 OTP 自助找回）；同步更新权限矩阵、Person 实体、路线图、指标与开放问题                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| V1.3       | 2026-12-07 | 新增 **M9 飞书集成**（P1 企业自建应用/出站通知/临时密码直发；P2 OAuth 登录/交互卡片审批/消息材料回流；P3 原生审批/知识库/会话式 Agent），模块总数 8→9；**身份数据边界修正**：person/department 为公司人事行政主数据（只读、不由本系统维护），已迁入 **ICAP_pg** 数据库（原 pg01），本项目开发统一使用 ICAP_pg；ICAP 自建用户/角色/权限表（icap_user 等）同库，M8 口令存储改挂 icap_user；M7-04 角色枚举补全 **system_admin（8 角色含系统管理员）**；声明飞书企业通讯录与 ICAP 用户一一对应（同一批内部人员）；同步更新权限矩阵、ER、NFR、路线图、指标与开放问题                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| V1.4       | 2026-12-08 | 新增**知识库**模块（M7-01 条目管理 / 02 证据分级与验证 / 03 RAG 检索 / 04 维护与时效 / 05 话术·价值点·条款模板三库，P1 贯穿），模块总数 9→10；**编号调整：知识库定编 M7，系统设置 M7→M8、登录页 M8→M9、飞书集成 M9→M10（M1–M6 不变）**；补齐"知识处处被引用、无模块负责生产"缺口：4.3 纪律、M3 首响/报价/PI/SOP/谈判、Agent 层 RAG、M10-07 Wiki 知识源全部挂接 M7；新增知识边界声明（M7 唯一知识主数据、M3 引用不复制、飞书 Wiki 入库默认未验证）；同步更新权限矩阵、ER（KnowledgeEntry）、NFR、指标、路线图、风险与开放问题；修订记录与附录 A 历史条目沿用当时编号                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| V1.4（评审修订） | 2026-12-08 | **版本号不变**的多方评审落地修订（零号文 P0 阻断项闭环）：①归属权威单点化——`ownership` 为唯一事实源，`inquiry.owner_person_id` 降级为只读投影；②`funnel_stage` 写路径收口（事件投影唯一写入 + 每日对账）；③权限判定式（多角色能力并集 / deny 优先 / 范围并集 / 默认拒绝）与"自决=免提审但必须留痕"语义明确；④新增**工作日历 work_calendar**，全量 SLA 统一为"工作小时/工作日"并锚定"有效询盘入库时刻"，修正首响 4h 与深调 24h 口径冲突；⑤报价补**成本构成与退税/反倾销校验**（缺失时人工兜底，禁止 AI 生成数字）；⑥财务/法务/技术会签节点（挂现有角色，不扩角色）；⑦软删除与唯一约束冲突改**部分唯一索引 + 归档规则**；⑧认证加固（Argon2id 或 bcrypt cost≥12、登录失败锁定与限流、会话空闲/绝对超时、CSRF、管理端 MFA）；⑨**PIA 与法定出境路径前置到 P1 上线前**（P3 改为复评）；⑩路线图拆 **P1.0/P1.1** 并补人日与长周期外部依赖清单（DEL）；⑪**赢单口径更正**——won = 客户成交确认凭证（回签 PI／客户 PO／邮件或平台接受记录）归档完成即为本平台流程终点，**成交后的定金到账、尾款、发货、生产通知、额度释放均属外贸 ERP 履约，本平台不登记、不跟踪、不纳入指标**；权限矩阵行标签、M3 验收要点与 9.1 指标口径同步；⑫**评审决策落地（2026-12-08）**——成交确认凭证四类均可（须可归档留痕，IM 表态以截图入库），**验证人=销售主管及以上、归属人不得自确认、不设单证/商务专岗**，新增 3.3 矩阵行"成交确认凭证验证"；⑬**评审更正三**——凭证验证**不得同级确认**，验证人须为归属人的严格上级，归属人为层级顶端 owner 时由预先登记的受托确认人兜底；⑭**角色枚举修订**——老板与总经理拆为 owner／gm 两个独立角色（合计 9 角色，含 system_admin），当前权限判定结果不变，仅为后续治理权与经营权差异化保留身份；3.1/3.2/3.3 矩阵、3.4 自建表、M8-04、M9-02、ER 与附录同步。同步思维导图与 PDP；⑮**新增 M1-04 外贸工具箱（M1-04-01…16 共 16 项小工具）**——P1.1 首批 5 项（SLA 倒计时/赢单凭证 Checklist/报价版本 Diff/交期试算表/CBM 与柜型估算），P2 扩展 10 项，P3 名片与截图转询盘（OCR）；四条纪律（不落库、数字有出处、时限同源、权限同源）写入 M1 节，路线图与 10.1 人日同步（P1.1 ≈575→≈600、P1 小计 ≈1080→≈1105、P2 ≈790→≈835）。同步思维导图（M1-04 节点）；⑯**流程终点收口（评审更正四）**——删除订单 Order 实体与收款/回款/授信事件登记等成交后内容，本项目流程止于成交确认凭证归档与赢单档案移交 ERP；第九章新增"成交后事项不在范围"口径，9.1 删除定金到账率/回款周期指标，实体表与路线图同步，P2 人日 ≈835→≈795。同步思维导图与 PDP；⑰**部署与升级简化（2026-12-08 确认）**——应用全部容器化，生产运行环境定为**云服务器 ECS 上的 Docker Compose（广州 1~2 台 + 新加坡 1 台）**，CI 收敛为 **GitHub Actions**（制品推 ACR），主库改用 **RDS PostgreSQL 16 + pgvector**（扩展版本待确认）；发布由"金丝雀/蓝绿 + 一键回滚"改为**低峰停服窗口（单次 ≤10 分钟）更新 + 镜像版本号回退**，第七章可用性注明计划内窗口除外；8.1 接入层去掉 ACK/ECI 表述；人日与阶段划分不变。同步 PDP Part A/B/C/E/F 与思维导图 |
| V1.5       | 2026-12-12 | **版本号升级（本轮 M1 工作台重构与升级链落地，原挂 V1.4（评审修订）末尾的 ⑱ 提升为正式版）**——M1 今日工作台下只挂**市场工作台 M1-01 / 销售工作台 M1-02 / admin工作台 M1-03** 三块加 M1-04 外贸工具箱；**BI 看板移出 M1**，即一级模块 M4（本轮只调可见角色与登录落地）；原拟单设的「管理工作台」**并入部门工作台**（经理/主管的下属升级事项与业务待审批项直接出现在本部门工作台，不再另设入口）；**admin工作台仅 `system_admin` 可见**（凌驾 owner/gm 的全开旁路），owner/gm 不再进入 admin工作台；M1-01/M1-02 新增**顶部统计区**（计数与下方分区同源）、**今日新增询盘列表**（M1-01-05 / M1-02-05）与**手动刷新采集**按键（仅取场景含 `inquiry_collect` 的启用数据源，单源失败降级不阻断其余源）；本线规则提示改为**规则全量**（取当前生效版本与关键阈值，链接 M6 详情，不做死链）；销售业务新增「今日新增 ↔ 待处理 ↔ 公海」三列表切换；新增**升级链**（M1-01-06 / M1-02-06）——「提交上级」按键 + 弹框（必填说明）按 `upperRole()` 逐级落待处理：运营专员→运营主管→市场部经理、销售业务→销售主管→销售部经理，本线到顶回落 gm→owner；「提交系统管理员」固定落 `system_admin` 待处理（采集/出站异常对象可直接升级）；新增能力点 `escalation:create`（9 角色全授予，scope 沿归属范围 self/team/department/company；链顶岗保留以便代他人提单），`review_queue` 新增队列类型 `escalate_leader`/`escalate_admin` 与 `submitted_by_user_id` 列，`ref_type` 扩 `collection_source`/`outbox_event` 并放宽至 varchar(32)（迁移 0039/0040）；限时 ≤4 工作小时、同人同对象同类不重复落单；**M4 可见性收敛**为 owner/gm + 两部门经理（运营/销售主管与一线岗不可见）；3.1/3.2 权限矩阵、M1 全节功能行与 PDP D3.20/WP-08 同步 |
| V2.1       | 2026-12-22 | **仅做编号升版（需求条目零增删）**：与已实现系统对齐到模块编号体系 V2.1——一级模块 10→11（外贸工具箱从 M1-04 上移为独立一级 M8；登录页 M9 取消，能力拆往 M10 账户与安全 / M9-08 角色化跳转首页 / M9-09 登录防护与会话 / M11-03 临时密码直发；系统设置 M8→M9；飞书集成 M10→M11）；二级页面按导航顺序重编为 64 页；三级功能点按页面区块逐块编号为 233 项并在页头「功能点编号条」全部可见；同步交付《SDD V2.1》、《思维导图 V2.1.pos》、《数据字典 V2.1.xlsx》、《UTM V2.1》、《PDP V1.1》与 `migration 0077`。正文旧编号一律保留，换算依下方对照表 |
| V2.2       | 2026-12-25 | **术语归一 + 口径同步（需求条目零增删）**：① 中文用词**「丢单」全量改为「输单」**（4.2 状态机 `lost` 行、S7 退出条件、2.2 竞品表输单原因码、3.1 角色职责、M3-05 赢单/输单、M10-05 输单复核、9.1 赢单率与输单原因分布、实体表 DealRecord、附录 A 历史条目同步）；**英文枚举值 `lost`、列名、CHECK 约束、接口契约与判定逻辑零变化**；实库侧由 `migration 0085` 改写 `inquiry.funnel_stage` / `funnel_event.from_stage` / `approval_item.stage` 三处列注释与 1 行演示留痕文本，历史 migration（0049/0082）不回改；② **M3 分派页（V2.1 编号 M3-02）口径同步已实现系统**：一个询盘线索列表顶部**卡片式页签切换「公海 / 私海」**，原按询盘编号分派/改派/回收/公海列表五项收敛为**两项**——`M3-02-01` 公海列表与私海列表切换显示（行内：认领 / 分派 / 改派 / 回收到公海）、`M3-02-02` 执行回收扫描；公海行内「认领」为行内确认直接归入本人私海（`POST /api/assign/claim-self/:id`，受本人负载上限与撞单校验约束），「分派」先选部门再选归属人；**海别以 `ownership.sea` 为权威，`inquiry.owner_person_id` 仅为可漂移投影，公海线索无归属人**（列表行不得带出归属人与分派时间）；③ 文档信息表事实源计数刷新为 **11 个一级模块 / 65 个二级页面 / 229 个三级功能点**（V2.1 记录的 64 页 / 233 项为历史快照）；同步交付《SDD V2.2》、《思维导图 V2.2.pos（版本号不变，原位同步）》、《数据字典 ICAP_DD_V2.2.xlsx》、《泳道流程图 V2.2》与 `migration 0085`。正文旧编号一律保留，换算依下方对照表 |
| V3.0 | 2026-12-26 | **正文编号与业务语义全量对齐源码及实库（正式升版）**：① 第六章及全部正文旧编号一次性换算为现行编号（11 模块 / 64 页 / 228 功能点，其中 5 页、13 个功能点为规划中），移除「正文保留 V1.4/V1.5 旧号靠对照表阅读」的旧约定；② 角色由 9 角色更新为实库 **10 角色**（新增 `signer` 会签人），3.3 给出全量 **85 能力点 × 10 角色**实库权限矩阵；③ 状态机、跳级/回退/退单、输单与唤醒、9 档超时 SLA、报价分级单节点审批与会签、PI 四方并行会签、赢单 PI 强制归档与服务端硬闸等全部改写为代码实测口径；④ 明确 `POST /system/won-confirm` 仅为权限演示桩、正式赢单走 `POST /won/confirm`；⑤ 新增 6.12 说明 SOP 业务改进演示层（12 页插槽、22 项改进）为**纯前端本地 Mock**（localStorage `icap_sop_demo_v1`），不占菜单编号、不落业务库、不发真实外部消息；⑥ 修正指标口径（取消不存在的 `deal_record` 表与「未复核输单不入分母」，改为带非空 reason 的输单事件计分母）与数据实体表（57 张真实表）。同步交付思维导图 V3.0、13 泳道流程图 V3.0、SDD V3.0、DD V3.0 与 SAD V3.0 |
| V3.0（原位修订） | 2026-12-26 | **版本号不变（V3.0）**：补入入站邮件 SPF / DKIM / DMARC 认证信号纳入三道关①过滤关的产品需求（需求状态＝规划中，代码待实现，不新增菜单功能点编号，228 功能点总数不变）——只读收件服务器最顶层可信 `Authentication-Results` 头，作为钓鱼风险修正因子而非三项独立硬闸；DMARC fail 默认加权转人工、冒充老客户/白名单域升级硬拦，仅 SPF 或 DKIM 单 fail 不硬拦，`temperror`/`none`/缺头按无信号，平台代发与自有域豁免；明确与 `M3-04-05` 外发邮件通道合规划清边界。本条仅登记 PRD 需求，SDD / 思维导图 / DD / SAD 等其他文档留待实施阶段同步 |

## 编号口径对照（V1.4/V1.5 → V3.0）

> 本节仅供追溯历史文档与旧版代码注释中的编号。**V3.0 正文已不再使用左列旧编号**，直接引用第 5、6 章或《SDD V3.0》§3.4 的现行编号即可。

一级模块映射（左列为历史 V1.4/V1.5 口径，右列为现行 V3.0 口径）：

| PRD V1.4/V1.5 | V2.1 | 说明 |
| --- | --- | --- |
| M1 工作台（M1-01/02/03 三工作台 + M1-04 外贸工具箱） | **M1 今日工作台**（只剩 M1-01/02/03）+ **M8 外贸工具箱** | 工具箱上移为独立一级模块；原 M1-04-01…16 十六项小工具收敛为 M8-01~M8-10 十页（每页一个工具） |
| M2 市场询盘 | **M2 市场询盘** | 模块号不变；页面序 list / ledger / sources |
| M3 销售转化（01 背调 / 02 跟单 / 03 报价 / 04 寄样 / 05 赢单输单） | **M3 销售转化**（01 转化漏斗 / 02 分派 / 03 背调 / 04 跟单 / 05 报价 / 06 寄样 / 07 赢单） | 新增漏斗视图与分派两页，原 01~05 整体顺延为 03~07；**V2.2 补充：M3-02 分派页改为公海/私海卡片式页签切换，三级功能点 5→2（M3-02-01 列表切换含行内认领/分派/改派/回收到公海、M3-02-02 执行回收扫描）** |
| M4 BI 看板 | **M4 经营看板** | 名称收敛；新增 M4-07 资料导入 |
| M5 信息管理 | **M5 信息管理** | 不变 |
| M6 规则设置 | **M6 规则设置**（9 页） | V2.1 内部页序按导航归位：M6-03 线索等级规则、M6-04 背调规则、M6-05 分派规则、M6-06 超时规则；原「事件委托」页 0071 起并入审批会签台账并从菜单摘除；**2026-12-26 起（migration 0087）取消 M6-07 工作日历独立页、并入 M6-06 超时规则页内**（M6-06-01 节假日标定、M6-06-02 每周工作日、M6-06-05 工作日历列表），原 M6-08/09/10 风控设置 / 境外审核规则 / 审批会签规则顺延为 **M6-07 / M6-08 / M6-09** |
| M7 知识库 | **M7 知识库** | 不变 |
| M8 系统设置 | **M9 系统设置** | 整体平移（11 页）；新增 M9-10 模型选择配置、M9-11 会签人登记 |
| M9 登录页（01 账号-密码 / 02 角色化跳转首页 / 03 弱口令 / 04 密码重置与找回） | **M10 账户与安全**（M10-01 修改登录名 / M10-02 密码修改）+ **M9-08 角色化跳转首页** + **M9-09 登录防护与会话** + **M11-03 临时密码直发** | 登录页不再作为一级模块，能力按职责分拆到四处；弱口令提示保留在 M10-02-01 改密表单内校验 |
| M10 飞书集成 | **M11 飞书集成** | 平移至末位 |

补充说明（migration 0087 后现行状态）：
- 原历史「工作日历」独立页已取消，节假日标定、每周工作日与日历列表并入 `M6-06` 超时规则页内；原风控/境外审核/审批会签规则顺延为 `M6-07`、`M6-08`、`M6-09`。
- 原历史「系统设置」下的事件委托独立页已并入 `M6-09` 审批会签规则台账；原「会签人登记」页并入 `M5-04` 其他管理人员。
- 历史 V2.2 时期「M3-02 分派页 5 项收敛为 2 项」等页内演变，现以 `M3-02` 在 `menu.ts` 中的现行功能点（见 6.3）为准。
- 权威页面/功能点清单见本文第 6 章、《SDD V3.0》§3.4 与《ICAP_DD_V3.0.xlsx》（13 个 sheet，含「三级功能点」228 行与「模块与页面索引」64 行）。

# 二、背景与目标

## 2.1 行业痛点

- 线索分散、响应慢：询盘散落在 B2B 平台后台、邮箱、WhatsApp、社媒私信与展会名片中，时差导致夜间与周末询盘漏接；行业研究表明 5 分钟内响应的转化几率显著高于 30 分钟后响应（MIT/InsideSales 联合研究口径约 21 倍），而企业平均首响高达 42–47 小时，人工无法 7×24 覆盖；

- 无效询盘占比高：垃圾询盘、同行套价、货代推销、钓鱼诈骗混杂，业务员大量时间浪费在低价值线索上；缺乏"过滤—识别—查重"三道关与可配置规则，噪声直接冲击销售队列；

- 跟进断档：约 80% 询盘流失发生在第 3 次跟进之前，多数业务员跟进 1 次即放弃；缺乏标准化跟进节奏（72h—1 周—2 周—1 月）与每次触达的价值点设计；

- 转化过程黑盒：询盘推进到哪一步、卡在哪个环节、为何输单，管理者不可见；缺乏阶段状态机、阶段 SLA 与停滞预警，"分了就不管了"的选择性跟进无法治理；

- 客户资产私有化：客户资料存于个人邮箱、Excel、私人手机，撞单、抢单、囤客、离职带走客户频发；缺乏公海/私海、保护期与归属仲裁机制；

- 背调缺失带来交易风险：冒名采购、邮箱入侵、付款主体与合同主体不一致、赊销坏账、制裁与出口管制违规等风险需在报价前识别；

- 报价与单证质量不稳定：报价要素（贸易术语、币种、有效期、付款方式）缺失或口径不一，折扣与赊销缺乏审批门禁；PI/合同依赖人工起草，版本混乱；

- 多语言问题：小语种市场无人应答；报价与跟进文档依赖人工翻译，商务习惯不符；

- **Agent 运行时安全缺位**：AI Agent 可读写业务数据、对外发送、调用工具，存在越权执行、提示词注入诱导、误删数据、凭据与客户 PII 随上下文外泄、被投毒技能/MCP 等新型风险，需在架构层内建"可控·可溯·可管"的安全治理。

## 2.2 产品定位

面向外贸公司（工贸一体、跨境电商 B2B 卖家）的，从询盘到赢单的全流程运营 AI Agent 系统：以"询盘采集→合格入库→精准分派→快速背调→跟进→报价→寄样→赢单"为主线，紧密围绕每条询盘信息全生命周期，覆盖市场运营、销售业务两部分工作，把重复动作交给 Agent，把关键决策留给人（人机协同）；并内建 Agent 全链路安全治理；同时实现沉淀客户资源、市场洞察与决策、辅助工作考评的目的。

## 2.3 产品目标

| 目标类别 | 指标                 | 目标值（上线 6 个月）                            |
| ---- | ------------------ | --------------------------------------- |
| 北极星  | 询盘→赢单转化率           | 相对基线提升 ≥ 50%                            |
| 响应   | 渠道自动确认回执 / 正式首响    | 回执 ≤1 分钟（7×24）；正式首响人工审定发送 ≤24h（A 级 ≤4h） |
| 识别   | 有效询盘识别准确率 / 召回率    | ≥ 90% / ≥ 95%                           |
| 跟进   | 询盘 3 次以上跟进覆盖率      | ≥ 95%                                   |
| 漏斗   | 阶段状态自动更新率 / 停滞预警覆盖 | ≥ 90% / 100%                            |
| 风控   | 高风险客户与高危信息拦截率      | 100% 触发审批或拦截                            |
| 资产   | 客户信息入库率 / 撞单拦截率    | ≥ 98% / 100%                            |
| 效率   | 单条询盘人工处理时间         | 从 15 分钟降至 3 分钟                          |
| 安全   | 高危动作执行前拦截/确认率      | 100%                                    |
| 安全   | 拦截与放行留痕可解释可导出率     | 100%                                    |

## 2.4 范围说明

**本期做（按当前实现范围）：** 本地账号登录、随机初始密码与首登强制改密、角色化跳转首页（`M9-08`）、账户安全（`M10`）、飞书通知与临时密码直发（`M11`）；全渠道询盘采集与三道关处理、客户画像与结构化（`M2`）；八级漏斗跟踪与预警、背调与合规筛查、公私海分派与认领回收、AI 首响与多轮跟进（人机协同）、结构化报价/PI/分级审批与职能会签、寄样管理、赢单/输单归档（`M3`）；三视角工作台与会签工作台（`M1`）、经营看板与统计（`M4`）；人员与客户信息管理（`M5`）；规则配置中心（`M6`）、知识库（`M7`）、外贸工具箱与注入/DLP 检测（`M8`）、系统设置（`M9`）；以及前端本地运行的 SOP 改进演示层（见 6.12，仅演示不写正式库）。

**本期不做：** 赢单之后的全部履约与成交后事项（订单拆分、生产、采购、出运、报关、结汇、退税核销、定金到账、尾款回款与信用额度释放）——本平台流程终点为 **S8 赢单确认及 PI 凭证归档完成**，归档移交 ERP 后由 ERP 接管履约；独立 CRM 套件（客户主数据在本平台沉淀，外部 CRM 仅双向集成）；主动获客开发信序列与 EDM 营销（规划中方向）。

## 2.5 行业对标与设计增强

对标专业外贸 ERP/CRM 与通用 CRM 的成熟惯例（右列为现行编号落点）：

| 对标对象 | 行业惯例 | ICAP 落地 |
| --- | --- | --- |
| 小满 OKKI CRM | 平台询盘自动归集、公私海规则、客户分层、业务员考核；AI 询盘预处理 | 三道关与采集（`M2-01`、`M2-02`）+ 分派与公私海规则（`M3-02`、`M6-03`）+ 客户分级（`M5-03`）+ 工作统计（`M4-04`） |
| 孚盟 MX / 富通天下 | 询盘要素提取关联商品生成报价草稿；全过程时间轴溯源；查重与回收防撞单 | 询盘结构化（`M2-01`）+ 报价草稿与版本对比（`M3-05`、`M8-03`）+ 查重规则（`M6-02`）+ 赢单凭证归档（`M3-07`） |
| HubSpot / Salesforce | Lead Scoring、Speed-to-Lead SLA、阶段化 Pipeline 治理、Assignment Rules、输单原因码 | 线索等级规则（`M6-03`）+ 阶段超时规则（`M6-06`）+ 第四章状态机 + 分派规则（`M6-03`）+ 输单原因码（`M3-07`） |
| 外贸行业 SOP | 24h 人工级首复；72h—1 周—2 周—1 月跟进节奏；Incoterms 2020；UCP600；大额/赊销先深背调+审批；成交后履约由 ERP 管控 | 业务规则（4.2/4.3）+ 背调（`M3-03`、`M6-04`）+ 报价要素与审批（`M3-05`、`M6-09`）+ 赢单门禁（`M3-07`） |
| lead response 研究 | MIT/InsideSales：5 分钟 vs 30 分钟响应转化差约 21 倍；Velocify：93% 转化线索在第 6 次触达内被触达 | 超时 SLA 规则（`M6-06`）+ 跟进任务与首响倒计时（`M3-04`、`M8-01`）+ 首响达标监控（`M4-04`） |
| 公海治理实务 | 领取后限时未首触自动释放；保护期防抢单；回收率与囤客预警 | 分派与回收参数（`M6-03`）+ 分派页公海/私海切换与回收扫描（`M3-02`）+ 漏斗与运营指标（`M4-02`、`M4-04`） |

# 三、用户角色与权限

## 3.1 角色与核心诉求（实库 10 角色）

实库 `icap_role` 共 **10 个内置角色**（`is_system=true`）。账号人数列为生成时实库快照参考值（随人员开通变动，以实库为准）。

| 角色编码 | 角色名称 | 账号数（快照） | 库内角色说明 | 产品定位与核心诉求 |
| --- | --- | --- | --- | --- |
| `owner` | 老板/股东 | 1 | 全局视角与授权，赢单代确认人来源 | 最高治理视角；全局看板与业务全权旁路；层级顶端赢单缺严格上级时的授权确认来源之一 |
| `gm` | 总经理 | 1 | 全局经营视角、最高业务审批、敏感操作 | 总经理经营视角；大额/非自决报价升级审批终点；S6 以外高级管理权限 |
| `system_admin` | 系统管理员 | 3 | 系统设置/角色权限/职责标签/Agent 策略，不含业务私海内容 | 系统运维与配置全权；不默认读取业务私海内容；独占 admin 工作台与 `sysOnly` 页面 |
| `ops_specialist` | 运营专员 | 12 | 知识维护/数据导入/渠道配置执行 | 市场线索清洗、渠道采集执行、知识草稿维护、市场工作台待办处理 |
| `ops_supervisor` | 运营主管 | 2 | 知识验证/规则校准/审核 | 市场运营团队管理、知识验证与规则校准、线索审核与升级承接 |
| `marketing_manager` | 市场经理 | 7 | 询盘合格/分派/渠道与规则 | 市场部负责人；线索合格判定、公海分派、渠道与规则管理、M4 经营看板可见 |
| `sales_rep` | 销售专员 | 12 | 自私海跟进、首响、报价、赢单发起 | 自私海跟进、首响与跟进草稿发起、报价制作与提交、寄样与赢单发起 |
| `sales_supervisor` | 销售主管 | 1 | 团队范围、折扣审批、首响兜底 | 销售团队范围管理；自决折扣额度内审批（`sales_supervisor` 节点）、首响兜底 |
| `sales_manager` | 销售经理 | 1 | 部门范围审批与看板 | 销售部门负责人；报价升级审批与部门看板（`M4` 白名单角色） |
| `signer` | 会签人 | 3 | `M5-04` 登记的职能会签人（财务/法务/产品）系统账号，在 `M1-04` 会签工作台处理本人待会签节点，不参与业务线兼任 | 职能会签专岗：处理本人 `M1-04` 会签待办；纯 signer 账号最小权限面 |

补充边界：
- **角色与职级分离**：层级关系取自人员档案的部门/上下级（严格上级判定基于 `super_id`/人员层级闭包，而非单纯角色名比较）。
- **`signer` 的两种形态**：在 `M5-04` 将管理层人员登记入池时，系统自动为其开通/关联账号并补授 `signer` 角色（`INSERT icap_user_role ... 'signer' ON CONFLICT DO NOTHING`），**保留其原业务主角色**；叠加业务角色后该用户不再是「纯 signer」，不触发纯会签最小面限制。仅当账号唯一角色为 `signer` 时，前端只放行 `M1-04` 与 `M10`，后端 `PermissionGuard` 仅放行 `countersign` 前缀接口。

## 3.2 权限判定式、可见范围与兼任口径

- **权限矩阵模型**：主体为角色 × 能力点（`icap_role_permission` 在线表 344 行；`icap_role_permission_default` 默认表 343 行；部分差异来自运行期调整）。每行结论为 `allow` 或 `deny`，数据范围为四态 `self` / `team` / `department` / `company`；**无授权行默认拒绝（deny）**。
- **判定顺序**：① 显式 `deny` 优先；② 多角色同时授予同一能力时 `allow` 范围取最宽（`company > department > team > self`）；③ 能力点未授予即拒绝。`system_admin`、`gm`、`owner` 在前端导航层有「全开旁路」，但 `sysOnly: true` 页面/功能仅限 `system_admin`（如 `M1-03`、`M5-04`、`M9-02`、`M9-06`、`M9-10`、`M11-01`），后端接口仍独立做能力点与范围校验。
- **范围钳制（`person.class` clamp）**：角色配置的 scope 还会按人员层级 `person.class` 收敛——0/1 层最高不超过 `company`，2 层不超过 `department`，3 层不超过 `team`，≥4 层收敛为 `self`。
- **归属权威**：`ownership`（含 `ownership.sea` 公私海标记）是客户/线索归属的唯一权威源；`inquiry.owner_person_id` 与 `inquiry.funnel_stage` 为投影列，由归属同步与事件投影写入，并受数据库触发器 `trg_inquiry_projection_guard` 写保护。公海线索 `sea` 为公海且无归属人。
- **菜单可见性四级配置**（`apps/web/src/nav/menu.ts`）：
  - 模块级/叶子级 `roles` 白名单：仅列出的角色可见（`system_admin`/`gm`/`owner` 按导航旁路规则处理）；
  - `denyRoles` 黑名单：优先级高于白名单与缺省全开，用于纯 `signer` 收口（`M5`/`M6`/`M7`/`M8`/`M11` 模块级 `denyRoles: ['signer']`）；
  - `sysOnly`：凌驾 `gm`/`owner` 旁路，仅系统管理员；
  - `viewOnly`：列出的角色可见页面但只读渲染、隐藏写操作（高层三角色不受限）。后端接口仍须独立鉴权，前端隐藏不是安全边界。
- **兼任两层口径（如实区分前端表单与后端能力）**：
  - 前端身份编辑页（`apps/web/src/nav/specs/shared.ts`）主角色为单选 `role` 字段；
  - 后端 `identity-admin.service.ts`（`requestedRoles` / `normalizeRoleAssignment`）兼容 `concurrentRoles` 兼任角色数组：上限 `MAX_CONCURRENT_ROLES=2`、同部门线更低层级角色最多 2 个、`owner`/`gm`/`system_admin` 不限线；`STANDALONE_ROLES=['signer']` 指业务兼任推导中的独立岗位处理（入池补授 `signer` 走单独幂等逻辑，不挤掉主角色，见 3.1）。

## 3.3 能力权限矩阵（实库 85 能力点 × 10 角色）

下表直接导出自实库 `icap_role_permission` 与 `icap_role` 关联结果（快照见 `.selftest/dd_aux.json`）。单元格含义：`allow(scope)` = 允许且范围为 scope；`deny(scope)` = 显式拒绝；`—` = 无授权行（默认拒绝）。

- 维护入口：`M9-03` 权限设置（可在线修改并恢复默认矩阵），修改全程写审计。
- 矩阵为运行期事实；若后续在 `M9-03` 调整，实时授权以数据库在线表为准。

| 能力点 | `owner` | `gm` | `system_admin` | `ops_specialist` | `ops_supervisor` | `marketing_manager` | `sales_rep` | `sales_supervisor` | `sales_manager` | `signer` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `advisory:decide` | allow(company) | allow(company) | allow(company) | — | — | allow(company) | — | — | allow(department) | — |
| `advisory:view` | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | — | allow(team) | allow(department) | — |
| `agent_policy:edit` | — | — | allow(company) | — | — | — | — | — | — | — |
| `analytics:refresh` | — | — | allow(company) | — | — | — | — | — | — | — |
| `analytics:view` | allow(company) | allow(company) | allow(company) | — | — | allow(company) | deny(self) | allow(team) | allow(department) | — |
| `assign:execute` | — | — | allow(company) | — | — | — | — | allow(team) | allow(company) | — |
| `audit:export` | allow(company) | allow(company) | allow(company) | — | — | — | — | — | — | — |
| `audit:view` | — | — | allow(company) | — | — | — | — | — | — | — |
| `background:view` | — | — | allow(company) | — | — | — | allow(self) | — | — | — |
| `calendar:edit` | — | — | allow(company) | — | — | allow(company) | — | — | allow(company) | — |
| `calendar:view` | — | allow(company) | allow(company) | — | — | allow(company) | — | — | allow(company) | — |
| `channel:edit` | — | — | allow(company) | — | — | — | — | — | — | — |
| `channel:plan` | allow(company) | allow(company) | allow(company) | — | allow(company) | allow(company) | — | — | — | — |
| `circuit_breaker:engage` | — | — | allow(company) | — | — | — | — | — | — | — |
| `collection:retry` | — | — | allow(company) | allow(company) | allow(company) | allow(company) | — | — | — | — |
| `compliance:manage` | allow(company) | allow(company) | allow(company) | — | — | — | deny(self) | deny(department) | deny(department) | — |
| `consent:manage` | — | — | allow(company) | — | — | allow(company) | allow(self) | allow(team) | — | — |
| `countersign:decide` | allow(company) | allow(company) | allow(company) | — | — | — | — | allow(team) | allow(department) | allow(self) |
| `customer:blacklist` | allow(company) | allow(company) | allow(company) | — | — | — | — | allow(company) | allow(company) | — |
| `customer:import` | allow(company) | allow(company) | allow(company) | — | — | — | allow(company) | allow(company) | allow(department) | — |
| `customer:merge` | allow(company) | allow(company) | allow(company) | — | — | — | — | — | allow(company) | — |
| `customer:view` | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(self) | allow(team) | allow(company) | — |
| `dashboard:view` | allow(company) | allow(company) | allow(company) | — | — | — | — | — | allow(department) | — |
| `data:import` | — | — | allow(company) | allow(company) | — | — | — | — | — | — |
| `dbcheck:view` | — | — | allow(company) | — | — | — | — | — | — | — |
| `delegation:manage` | allow(company) | allow(company) | allow(company) | — | — | allow(company) | — | — | allow(company) | — |
| `delegation:view` | allow(company) | allow(company) | allow(company) | — | — | allow(company) | — | — | allow(company) | — |
| `diligence:review` | allow(company) | allow(company) | allow(company) | — | — | — | — | allow(team) | allow(department) | — |
| `diligence:run` | — | — | allow(company) | — | — | — | allow(self) | allow(team) | allow(department) | — |
| `diligence:view` | allow(company) | allow(company) | allow(company) | — | — | — | allow(self) | allow(team) | allow(department) | — |
| `draft:approve` | — | — | allow(company) | — | — | — | allow(self) | allow(team) | — | — |
| `draft:approve_commit` | allow(company) | allow(company) | allow(company) | — | — | — | — | allow(team) | allow(department) | — |
| `draft:create` | — | — | allow(company) | — | — | — | allow(self) | — | — | — |
| `draft:send` | — | — | allow(company) | — | — | — | allow(self) | — | — | — |
| `draft:view` | allow(company) | allow(company) | allow(company) | — | — | — | allow(self) | allow(team) | allow(department) | — |
| `duty_tag:edit` | — | — | allow(company) | — | — | — | — | — | — | — |
| `escalation:create` | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(self) | allow(team) | allow(department) | — |
| `external_data:import` | allow(company) | allow(company) | allow(company) | — | — | allow(company) | — | — | allow(company) | — |
| `external_data:view` | allow(company) | allow(company) | allow(company) | — | — | allow(company) | — | — | allow(company) | — |
| `feishu:bind` | — | — | allow(company) | — | — | — | — | — | — | — |
| `ferry:callback` | — | — | allow(company) | — | — | — | — | — | — | — |
| `ferry:manage` | — | — | allow(company) | — | — | — | — | — | — | — |
| `funnel:advance` | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(self) | allow(team) | allow(department) | — |
| `funnel:reconcile` | — | — | allow(company) | — | — | — | — | — | — | — |
| `guardrail:edit` | — | — | allow(company) | — | — | — | deny(company) | — | — | — |
| `guardrail:scan` | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | — |
| `identity:stats:view` | — | — | allow(company) | — | — | allow(company) | — | allow(team) | allow(department) | — |
| `identity:user:manage` | — | — | allow(company) | — | — | allow(company) | — | — | allow(company) | — |
| `identity:user:view` | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | — |
| `inquiry:assign` | — | — | allow(company) | — | — | allow(company) | — | — | — | — |
| `inquiry:edit` | — | — | allow(company) | — | — | — | allow(self) | — | — | — |
| `inquiry:ingest` | — | — | allow(company) | allow(company) | allow(company) | allow(company) | — | — | — | — |
| `inquiry:qualify` | — | — | allow(company) | allow(company) | allow(company) | allow(company) | allow(self) | allow(team) | allow(department) | — |
| `inquiry:view` | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(self) | allow(team) | allow(department) | — |
| `knowledge:edit` | — | — | allow(company) | allow(company) | — | allow(company) | — | — | allow(company) | — |
| `knowledge:submit` | — | — | allow(company) | — | — | allow(company) | allow(company) | — | — | — |
| `knowledge:verify` | — | — | allow(company) | — | allow(company) | allow(company) | — | — | allow(company) | — |
| `knowledge:view` | allow(company) | allow(company) | allow(company) | allow(company) | — | allow(company) | allow(company) | allow(company) | allow(company) | — |
| `message:send` | — | — | allow(company) | — | — | — | allow(self) | — | — | — |
| `notify:log:view` | allow(company) | allow(company) | allow(company) | — | — | — | — | — | — | — |
| `notify:send` | allow(company) | allow(company) | allow(company) | — | — | — | — | — | — | — |
| `ownership:claim` | — | — | allow(company) | — | — | — | allow(self) | — | — | — |
| `ownership:manage` | — | — | allow(company) | — | — | — | — | allow(team) | allow(company) | — |
| `password:reset` | allow(company) | allow(company) | allow(company) | — | — | allow(department) | deny(self) | — | allow(department) | — |
| `publicsea:manage` | — | — | allow(company) | — | — | allow(company) | — | — | allow(company) | — |
| `quotation:approve` | allow(company) | allow(company) | allow(company) | — | — | — | — | allow(team) | allow(department) | — |
| `quotation:create` | — | — | allow(company) | — | — | — | allow(self) | allow(team) | — | — |
| `quotation:submit` | — | — | allow(company) | — | — | — | allow(self) | allow(team) | allow(department) | — |
| `quotation:view` | allow(company) | allow(company) | allow(company) | — | — | — | allow(self) | allow(team) | allow(department) | allow(self) |
| `review:approve` | — | — | allow(company) | — | allow(company) | — | — | — | — | — |
| `review:handle` | — | — | allow(company) | allow(company) | allow(company) | allow(company) | — | — | — | — |
| `risk_gate:edit` | allow(company) | allow(company) | allow(company) | — | — | — | deny(company) | — | allow(company) | — |
| `risk_gate:view` | allow(company) | allow(company) | allow(company) | — | — | allow(company) | — | — | allow(company) | — |
| `role:edit` | — | — | allow(company) | — | — | — | — | — | — | — |
| `rule:approve` | allow(company) | allow(company) | allow(company) | — | — | — | — | — | — | — |
| `rule:edit` | allow(company) | allow(company) | allow(company) | — | — | allow(company) | — | — | allow(company) | — |
| `rule:view` | allow(company) | allow(company) | allow(company) | — | — | allow(company) | — | — | allow(company) | — |
| `sample:manage` | — | — | allow(company) | — | — | — | allow(self) | allow(team) | allow(department) | — |
| `sample:view` | allow(company) | allow(company) | allow(company) | — | — | — | allow(self) | allow(team) | allow(department) | — |
| `setting:edit` | — | — | allow(company) | — | — | — | — | — | — | — |
| `snapshot:rollback` | — | — | allow(company) | — | — | — | — | — | — | — |
| `source:health` | — | — | allow(company) | — | allow(company) | allow(company) | — | — | — | — |
| `user:edit` | — | — | allow(company) | — | — | — | — | — | — | — |
| `won:confirm` | allow(company) | allow(company) | allow(company) | — | — | — | deny(self) | allow(team) | — | — |
| `workbench:view` | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(company) | allow(self) | allow(team) | allow(department) | allow(self) |

## 3.4 身份主数据边界与认证会话

- **身份主数据边界**：`person`、`department` 为公司人事行政主数据（已迁入 ICAP_pg），本平台**只读引用、不负责维护**；人员花名册页提供「行内添加到系统」开通账号入口（`M5-01`/`M5-02`）。`icap_user`、`icap_user_role`、`icap_role`、`icap_role_permission`、`icap_session`、`icap_password_history`、`icap_password_reset` 等为 ICAP 自建认证授权表，同库部署。
- **口令与密码策略**：Argon2id 为主、bcryptjs 兼容校验；密码策略读 `icap_setting(key='password.policy')`（最小长度 10、拒绝弱口令字典、拒绝最近 5 次历史密码、临时密码长度 12、临时密码有效期 24 小时）；新账号/重置后随机临时密码并强制首登改密；改密落点在 `M10-02`，登录名修改在 `M10-01`。
- **登录防护与会话**（配置落点 `M9-09`）：
  - 连续登录失败 5 次锁定 15 分钟；登录失败提示不区分账号不存在与口令错误；
  - 会话 Cookie 为 HttpOnly `icap_session`，服务端会话表 `icap_session` 可即时吊销；
  - **空闲超时**：运行期实际读取配置键为 `session.idle_timeout_minutes`（代码缺省/非法值回落 15 分钟，允许范围 10–60 分钟；**实库当前值为 60 分钟**）。`login.guard.idleTimeoutMin=30` 为早期遗留未读取字段，不作为运行口径；
  - **绝对超时**：12 小时；停用账号、重置密码即时失效既有会话；
  - 二次验证码（TOTP/下发与校验验证码）对应 `M9-09` 下规划中的二期功能点（见 6.9）。

# 四、核心业务流程与状态机

## 4.1 八级漏斗主链与前进凭证门

主链（`funnel_stage` 取值）：`S1 询盘采集 → S2 询盘审核 → S3 线索分派 → S4 背调 → S5 商机跟进 → S6 报价 → S7 寄样 → S8 赢单`。
**重要口径**：报价制作、报价审批与 PI 起草/会签主要发生在 **S5 商机跟进期间**，报价审批通过（`approved`）是进入 **S6 报价**阶段的前进凭证之一；阶段名称描述的是询盘当前所处业务环节，而非「到 S6 才开始做报价」。

输单 `lost` 是**终态标记而非漏斗阶段**（不占用 S1–S8 阶段号）。阶段投影唯一写入来源为漏斗事件投影（`reproject()`）。

**服务端前进凭证门（`packages/domain/src/funnel/stage-gate.ts` `EDGE_EVIDENCE` 精确定义）**：

| 阶段边 | 要求证据（全部满足） | 判定口径 |
| --- | --- | --- |
| S1→S2、S2→S3、S3→S4 | 无 `EDGE_EVIDENCE` 硬门 | 仅做状态机、角色边界与参数校验 |
| S4→S5 | `diligence` + `firstResponse` | 背调报告审核状态为 `approved` 或 `overridden`；存在 `kind=first_response` 且已实际发出（`sent_at` 非空）的 `inquiry_draft` |
| S5→S6 | `quotation` | 存在审批通过（`approved`）或已覆盖放行（`overridden`）的报价单 |
| S6→S7 | `sample` | 存在有效寄样记录（`sample_record`） |
| S7→S8 | `quotation` | 存在审批通过的报价单 |
| S5→S8、S6→S8 | S5→S8：`firstResponse` + `quotation`；S6→S8：`quotation` | 跳级赢单同样必须满足报价凭证门（S5 直跳 S8 另需首响已发出） |

补充：触达门 `evaluateOutreach` 比阶段门更严——只认 `approved` 且背调**无红线（无 redline）**；阶段门对 `approved` 或 `overridden` 均认可。门未满足时服务端返回 409 `STAGE_GATE_MISSING`。

## 4.2 状态机、子阶段、退单、输单与超时 SLA

**状态机合法跃迁规则**（`submitStageEvent` 执行顺序：reason 必填 400 → `from='lost'` 409 → 参数与角色边界 403 → 状态机/子阶段合法性 → `evaluateStageGate` 凭证门 409 `STAGE_GATE_MISSING` → 写 `funnel_event` + `reproject()`）：

- **相邻推进**：默认仅允许按主链相邻阶段前进（如 S1→S2、S2→S3 等）。
- **允许跳级**：仅 `S6→S8` 与 `S5→S8`（仍需满足对应 `EDGE_EVIDENCE` 凭证）。
- **允许回退**：仅 `S6→S5`（落 S5 子阶段 `S5-3`）与 `S7→S6`。
- **S5 子阶段**：`S5-1`（初次响应）/`S5-2`（需求确认与方案）/`S5-3`（商务推进与谈判）只许**相邻推进**；进入 S5 时可落 `S5-1` 或 `S5-2`；从 S6 回退（`from='S6'`）只落 `S5-3`。
- **角色边界**：`FULL_STAGE_ROLES`（`owner`/`gm`/`system_admin`/`sales_rep`/`sales_supervisor`/`sales_manager`）可操作全链阶段；市场三角色（`ops_specialist`/`ops_supervisor`/`marketing_manager`）仅可操作 S1–S2 区间，越界返回 403 `STAGE_OUT_OF_SCOPE`。所有推进/回退须填写非空 reason（空理由 400）。
- **退单（`classifyReturn`）**：S4–S7 可退单回 `S3`（释放当前业务处理，重回线索分派池逻辑）；S3 退单释放归属回公海；S1/S2 尚未分派、无归属单可退；S8 赢单与 `lost` 终态不可退单。
- **输单（`isTerminalLost`）**：S1–S7 支持自动规则或人工标 `lost`（必须带非空 reason）；S8 仅允许人工标记，自动标输单返回 409 `LOST_NOT_ALLOWED`。进入 `lost` 后任何 `from='lost'` 的阶段跃迁一律 409。
- **输单复核与唤醒的真实口径**：带非空 reason 的 `to_stage='lost'` 事件记为 `lost_reviewed` 并计入赢单率分母；代码中**没有**独立的「输单主管复核 ≤2 工作日」状态字段。菜单中 `M3-07-03` 文案「可唤醒」指**输单后重新开发只能另起新线索轮次并关联原客户**，`lost` 状态本身不可唤醒回原阶段。
- **唯一的 `revive` 事件**：位于 `triplegate.service.ts`——已软删（`deleted_at` 非空）的询盘被同 `channel + external_ref` 重新采集命中时，清除软删标记并写入 `from=null → to='S1'` 的 `revive` 事件回 S1（不是从 lost 唤醒）。
- **软删与唯一性**：核心业务表采用软删除（`deleted_at`）配合**部分唯一索引（`WHERE deleted_at IS NULL`）**，保证软删记录不阻塞同外部键新单重采；漏斗事件等仅追加（append-only）表由触发器禁止 UPDATE/DELETE。

**超时 SLA 9 档规则**（`TIMEOUT_STAGE_KEYS` 与 `DEFAULT_STAGE_TIMEOUT_RULES`，计时单位区分工作小时/工作日，维护落点 `M6-06`）：

| 阶段键 | 默认完成时限（complete） | 默认预警时限（warn） | 说明 |
| --- | --- | --- | --- |
| S2 | 1 工作小时（complete:1h 口径见下注） | 0.5 小时 | 代码默认结构按小时/天对象存储，见下注 |
| S3 | 1 天 | 2 小时 | 分派处理时限 |
| S4 | 4 小时 | 1 小时 | 背调时限 |
| S5-1 | 1 天 | 2 小时 | S5 子阶段独立计时 |
| S5-2 | 7 天 | 3 天 | 同上 |
| S5-3 | 14 天 | 7 天 | 同上 |
| S6 | 14 天 | 7 天 | 报价阶段停留 |
| S7 | 14 天 | 7 天 | 寄样阶段停留 |
| S8 | **null（不设时限）** | **null（不设时限）** | 赢单为终态，不触发停滞超时 |

> 精确默认值以 `packages/domain/src/funnel/stage-timeout.ts` 的 `DEFAULT_STAGE_TIMEOUT_RULES` 结构为准（S2 默认 `{complete:1h, warn:0.5h}` 等，S8 为 `{complete:null, warn:null}`）。在线覆盖值存于 `icap_setting(key='funnel.stage_timeout')`（实库当前存有 S5-1 `{warn:{work_hours,2}, complete:{work_days,1}}` 等覆盖项）。
>
> **工作日历优先级**：逐日标定 `work_calendar` 记录 > 每周规则 `calendar.week_rule` > 内置回落（周一至周五 09:00–18:00 Asia/Shanghai，回落时标记 `source=fallback`，窗口长度 9 小时）。工作日历维护落点在 `M6-06` 页内（独立工作日历页已随 migration 0087 取消）。

## 4.3 报价、PI 会签与赢单门禁（代码实测口径）

### 4.3.1 报价分级审批与会签

- **实时读取规则参数**：报价提交时实时读取 `M6-09` 维护的规则参数 `quotation.tier` 的 `rules.when`（实库默认：`discountSelfMax=0.05`（自决折扣上限 5%）、`discountSupervisorMax=0.1`（10%）、`amountGmMinUsd=50000`（5 万美元以上升级总经理）、`highRiskPayments=['high','extreme']`（高风险付款方式升级）、`taxInclusiveUplift=true`）。
- **分级结论与审批节点**：
  - `self` 档或规则停用：跳过业务审批流，生成 `self` / `approved` 的自决留痕节点（**自决 = 免他人审批但必须留痕**）；
  - 非自决档：只创建 **1 个** `kind='supervisor'` 业务审批节点——总经理档（`tier='manager_gm'`）派给 `gm` 角色，其余派给 `sales_supervisor` 角色（不是逐级多人串联）；
  - 批准时强制 `approverValid`：审批人须为报价归属人的**严格上级**且不得自审。
- **报价职能会签（`quotation.countersign.*` 实时读取启停与 `applyTo`）**：
  - `finance` 财务必签；`product` 产品仅在 `non_standard`（非标）场景加签；
  - 会签人取自报价会签人员池（`quotation_signer` 等配置）；若某职能无人可派，按 `sales_manager → gm → owner` 顺序升级兜底；
  - 报价会签节点本人在 `M1-04` 会签工作台处理；**全部节点通过后报价才终批为 `approved`**，方可作为 S5→S6 前进凭证。
- **合规独立拦截**：禁运/制裁/DDP 等硬性合规拦截走独立的 `compliance.block_manual`（`M9-07` 跨境合规门禁联动），不因报价自决而豁免。

### 4.3.2 PI 制作与四方并行会签（pi-form.service.ts）

- PI 记录存于 `pi_record`，会签节点存于 `pi_countersign_node`；配置键 `pi.countersign`（migration 0083 已将原「合同会签」合并进 PI 会签）。
- **PI 要素不完整**：提交返回 400（`PI_INCOMPLETE`）。
- **实时读取台账门槛**：实库当前 `pi.countersign` 配置为 `enabled=true, mandatory=false, minAmountUsd=0`。若配置停用或未达金额门槛（`mandatory=false` 且未触发条件）→ 直接生效并记录告警审计；触发会签时一次性并行创建 **4 个会签节点**：`finance`、`legal`、`product`（前三者取各自人员池）、`gm`（直派 `gm` 角色账号，缺位时回落 `owner`）。
- **结果收口**：4 个节点全部放行 → PI `approved`（注意：**PI approved ≠ 赢单**，仅代表单据可对外确认）；任一节点否决 → 整单 PI `rejected`，其余未处理节点置 `cancelled`。

### 4.3.3 赢单顺序、硬闸与输单边界

**正式业务赢单链路**（前端 `nav/specs/conversion.ts` 提交至 `POST /won/confirm`，门禁面板组件 `WonGatePanel` 调 `GET /won/checklist` 或对应 POST `/won/checklist` 查询清单）：

1. **前置条件**：客户确认成交（回签 PI 或同等凭证）并录入赢单原因（`reason` 必传）；
2. **服务端 `POST /won/confirm`**（挂能力点 `won:confirm`，见 `won.controller.ts` / `won.service.ts`）：
   - `checklist` 与 `confirm` 内部均先执行 `#savePi`：**强制非空校验 PI 凭证**——`pi.name` 为空返回 400「请上传 PI / 合同凭证」；`pi.data` 为空、非 base64、解码后为空 buffer、超过 `MAX_PI_BYTES`（5MB）或 MIME 非图片/PDF 均返回 400；校验通过后以 `INSERT ... ON CONFLICT (org_id, inquiry_id) WHERE deleted_at IS NULL DO UPDATE` 覆盖写入 `won_pi_record`；
   - 随后调用 `funnel.submitStageEvent`（`triggerType='manual'`），依次通过 reason 校验、角色边界、状态机（S7→S8 相邻或 S5/S6→S8 允许跳级）、输单终态检查与 `evaluateStageGate` 前进凭证门（须已有 `approved`/`overridden` 报价凭证）；
   - 成功后在 `funnel_event` 落 S8 事件并 `reproject()` 更新投影，`won_pi_record` 留存凭证。

**服务端硬闸 vs 前端展示口径（必须区分）**：

| 层面 | 实际行为 |
| --- | --- |
| 服务端硬闸 | ① 能力点 `won:confirm`（实库默认：`sales_supervisor` 为 team、`gm`/`owner`/`system_admin` 为 company、`sales_rep` 为 deny(self)、`sales_manager` 无授权行默认 deny）；② 必传 PI 文件（名称/base64/MIME/≤5MB）与非空 `reason`；③ 角色边界与状态机合法跃迁；④ `stage-gate` 前进报价凭证门。**服务端 `won.service.ts` 不调用 6 项 `evaluateWonGate`，也不逐单硬编码 `isStrictSuperior` 校验** |
| 前端 `WonGatePanel` 展示 | 调用 `evaluateWonGate` 等展示 6 项 Checklist 供核对，**不阻断提交按钮**（真正拦截由服务端完成）。6 项中 `paymentTermsConfirmed`、`depositReceived`、`shipmentPlanReady` 3 项当前硬编码为 `false`（定金到账与出运计划属 ERP 范畴，仅作核对提醒）；`backgroundCleared` 前端展示条件为 `!redline` 且背调 `approved`/`overridden`（比阶段门多了「无红线」要求） |
| `POST /system/won-confirm` | **确实存在该路由**（`apps/icap-api/src/auth/system.controller.ts` `@Controller('system')` + `@Post('won-confirm')` + `@RequireCapability('won:confirm')`），但函数体仅为 `void body; return { ok: true };`——是 **WP-02A 权限演示桩**：不保存 PI、不改漏斗状态、不做任何凭证门校验。**前端正式赢单不调用它**，任何集成方也不得把它当业务赢单接口 |

菜单文案差异说明：`M3-07` 下赢单门禁三级标题含「严格上级确认」、输单标题含「主管复核 · 可唤醒」，属历史保留标题文字；运行期真实语义以本节服务端代码口径为准（`M5-04`/`M6-09` 配置的审批人严格上级规则作用于报价审批，赢单服务端按 `won:confirm` scope 与凭证门判定）。

**流程终点与履约边界**：本平台流程止于 **S8 赢单确认 + PI 凭证归档**。定金到账、尾款、信用额度释放、生产排产、采购、出运报关、结汇退税均归属外贸 ERP/财务系统，ICAP 不登记、不跟踪、不设对应指标（`WonGatePanel` 中的定金/出运项仅为人工核对展示且硬编码未勾）。

## 4.4 合规、知识门控与安全护栏

- **入站三道关**：过滤（垃圾/同行/黑名单/钓鱼拦截，`compliance_rule` 与规则设置 `M6-01`/`M6-02`；入站邮件 SPF/DKIM/DMARC 认证信号作为钓鱼风险修正因子纳入①过滤关，属规划补充需求，口径见 6.2 末「入站邮件 SPF / DKIM / DMARC 认证过滤口径」）→ 识别（要素抽取与评分分级 `M6-03`）→ 查重（身份归一与客户撞单合并，合并须谨慎、疑似重复交人工复核 `review_queue`）。
- **合规筛查与红线**：背调（`M3-03`）结合制裁名单、出口管制、国别风险（`M6-04`/`M6-07` 规则）给出绿/黄/红评级；红线客户阻断正常触达（`evaluateOutreach`）与推进，须按授权走 `overridden` 或拦截流程。
- **知识门控**：承诺类输出（报价、交期、认证、条款）仅允许引用 `M7` 中已验证且在有效期内的知识条目（`knowledge_entry` 证据分级，验证记录 `knowledge_verification`，引用关系 `knowledge_reference`）；AI 缺成本或税则依据时输出「待核价」标记，**禁止编造价格与税率数字**。
- **Agent 安全护栏**：入站提示词注入清洗、出站 DLP 防泄漏（本地识别，工具箱提供检测工具 `M8-06`/`M8-07`）、三态权限策略（allow/ask/deny）系统级强制执行、凭据占位符化与使用点解密、全链路 `agent_audit_event` 审计与熔断开关（`M9-05` 安全护栏、`M9-10` 模型选择配置）。

## 4.5 SOP 改进演示边界（引用说明）

销售 SOP 作业本对比产出的 22 项流程改进（MD0–MD4 演示切片）当前以**纯前端本地 Mock** 形式挂载在既有页面的插槽中（不占菜单编号、不写正式业务表、不发真实邮件/WhatsApp/飞书、不调 `/won/confirm` 或漏斗事件接口）。具体插槽位置、localStorage 键与重置行为见 **6.12**。

# 五、功能架构总览（对齐 menu.ts）

现行导航体系来自 `apps/web/src/nav/menu.ts`：一级模块 `M1..M11`（数组顺序即模块号，共 **11** 个），二级页面 `items[].code`（共 **64** 页），三级功能点 `features[].code`（共 **228** 项），合计 **303** 个合法编号。

编号与「规划中」约定：
- `status='ready'` 为已实现页面/功能点；`status='planned'` 在导航与功能点编号条中标注「规划中」，点击不进入未实现的假业务数据流（或仅展示规划说明）。
- **5 个规划中二级页面**：`M4-05` 市场洞察、`M8-08` 客户当地时间与作息、`M8-09` 贸易术语换算、`M8-10` 毛利反推、`M11-04` 扫码登录。
- **13 个规划中三级功能点**：`M3-04-04` 跟进标准流程引擎（72小时 / 1周 / 2周 / 1月）、`M3-04-06` 沟通质检、`M3-06-03` 样品费用政策矩阵、`M3-06-04` 样品物流跟踪、`M3-07-05` 赢单率 / 停滞预警、`M4-05-01` 市场洞察（智能体）、`M4-05-02` 自动经营报告、`M8-08-01` 客户当地时间与作息、`M8-09-01` 贸易术语换算（只换算不核价）、`M8-10-01` 毛利反推（标注成本快照时间戳）、`M9-09-03` 下发验证码（二期）、`M9-09-04` 校验验证码（二期）、`M11-04-01` 扫码 / 免登登录（统一身份，二期）。

| 模块编号 | 模块名称 | 二级页数 | 三级功能点数 | 定位与边界 |
| --- | --- | --- | --- | --- |
| M1 | 今日工作台 | 4 | 28 | 三视角业务工作台 + 会签工作台；`M1-03` 仅 `system_admin` 可见，`M1-04` 为会签待办处理入口。 |
| M2 | 市场询盘 | 3 | 12 | 市场侧询盘列表、采集台账、数据源查看；白名单角色可见（`system_admin`/`gm`/`owner` 全开旁路除外）。 |
| M3 | 销售转化 | 7 | 40 | 销售漏斗主战场：漏斗、分派、背调、跟进、报价、寄样、赢单 7 页；仅销售线角色可见。 |
| M4 | 经营看板 | 7 | 47 | 经营与专题 BI 看板；白名单 `marketing_manager`/`sales_manager`（叠加 `gm`/`owner` 旁路）及叶子级 `roles` 限定。 |
| M5 | 信息管理 | 4 | 10 | 人员与客户主数据、管理层人员池；对 `signer` 关闭；`M5-04` 为 `sysOnly`。 |
| M6 | 规则设置 | 9 | 30 | 规则中心 9 页；对 `signer` 关闭；`M6-09` 全员（除 `signer`）可见，其余规则页限两经理等角色。 |
| M7 | 知识库 | 4 | 7 | 知识条目、证据分级验证、RAG 检索、维护与时效；对 `signer` 关闭。 |
| M8 | 外贸工具箱 | 10 | 10 | 外贸小工具与入站/出境安全检测工具；纯本地计算不落业务库；对 `signer` 关闭。 |
| M9 | 系统设置 | 10 | 33 | 运维与权限配置中心（10 页）；模块级白名单 `system_admin`（`gm`/`owner` 旁路规则见 3.2），部分页 `sysOnly`。 |
| M10 | 账户与安全 | 2 | 3 | 登录名修改与密码修改（自助账户安全）；密码策略与首登强制改密在此落地。 |
| M11 | 飞书集成 | 4 | 8 | 飞书自建应用、出站通知、临时密码直发与规划中的扫码登录；对 `signer` 关闭。 |
| 合计 | — | 64 | 228 | — |

# 六、功能需求清单（现行编号全量）

> 本章逐页列出 `menu.ts` 的页面描述与三级功能点，标题/名称与 `menu.ts` 严格一致（自检零漂移）。各页 API 路由映射详见《SDD V3.0》§3.4 与 §15。

## 6.1 `M1` 今日工作台

模块定位：四块工作台按身份分流：市场工作台（市场部人员）、销售工作台（销售部人员）、系统管理工作台（仅系统管理员）、会签人工作台（仅会签人）；经理/主管在各自部门工作台内看下属升级与待我处理事项，会签人在会签人工作台处理待办会签。
### `M1-01` 市场工作台

- 状态：已实现（ready）；渲染类型：`workbench`；工作台视角 `marketing`。
- 功能说明：市场/运营视角：顶部统计 + 今日新增询盘（含手动刷新采集）+ 三道关待处理队列 + 异常提交 + 超时预警 + 智能预警建议 + 市场线规则全量；市场部经理/运营主管另见「下属升级待处理」。市场部人员登录即落本页。
- 可见性与操作范围：白名单角色：`marketing_manager`、`ops_supervisor`、`ops_specialist`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M1-01-01 | 顶部统计卡（今日待办计数） | 已实现 |
| M1-01-02 | 待处理队列（过滤 / 查重 / 分派） | 已实现 |
| M1-01-03 | 今日新增询盘线索（含手动刷新采集） | 已实现 |
| M1-01-04 | 下属提交待我处理 | 已实现 |
| M1-01-05 | 预警信息（即将超时 / 已超时） | 已实现 |
| M1-01-06 | 提交上级：一线→运营主管→市场部经理 | 已实现 |
| M1-01-07 | 智能预警建议（采纳 / 忽略留痕） | 已实现 |
| M1-01-08 | 数据/事件异常（手动重试 / 提交系统管理员） | 已实现 |
| M1-01-09 | 本线规则（当前生效，全量） | 已实现 |

### `M1-02` 销售工作台

- 状态：已实现（ready）；渲染类型：`workbench`；工作台视角 `sales`。
- 功能说明：销售视角：顶部统计 + 今日新增派单（与待处理可切换）+ 公海列表 + 背调/出站异常提交 + 超时预警 + 智能预警建议 + 销售线规则全量；销售主管/经理另见下属升级与待审核队列。销售部人员登录即落本页。
- 可见性与操作范围：白名单角色：`sales_rep`、`sales_supervisor`、`sales_manager`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M1-02-01 | 顶部统计卡（今日待办计数） | 已实现 |
| M1-02-02 | 我的询盘队列（待处理 / 今日新增 / 公海可认领切换） | 已实现 |
| M1-02-03 | 待处理询盘：本人及下属跟进队列 | 已实现 |
| M1-02-04 | 公海询盘单（行内认领） | 已实现 |
| M1-02-05 | 下属提交待我处理与待审核队列 | 已实现 |
| M1-02-06 | 提交上级 / 背调·出站异常提交系统管理员 | 已实现 |
| M1-02-07 | 预警信息（首响 / 跟进 / 阶段停滞超时） | 已实现 |
| M1-02-08 | 智能预警建议（采纳 / 忽略留痕） | 已实现 |
| M1-02-09 | 数据/事件异常（手动重试 / 提交系统管理员） | 已实现 |
| M1-02-10 | 本线规则（当前生效，全量） | 已实现 |

### `M1-03` 系统管理工作台

- 状态：已实现（ready）；渲染类型：`workbench`；工作台视角 `admin`。
- 功能说明：仅系统管理员：市场/销售部人员提交的问题、系统运行报错与异常预警、系统运行统计（含跨境摆渡运维）。其他管理岗不在此看审批——经理/主管的待审批待办已并入各自部门工作台。
- 可见性与操作范围：`sysOnly`：仅 `system_admin` 可见可操作（凌驾 `gm`/`owner` 旁路）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M1-03-01 | 顶部统计卡（系统运行计数） | 已实现 |
| M1-03-02 | 部门提交待处理（升级工单） | 已实现 |
| M1-03-03 | 预警信息（即将超时 / 已超时） | 已实现 |
| M1-03-04 | 智能预警建议（运营级待确认卡，采纳 / 忽略留痕） | 已实现 |
| M1-03-05 | 数据/事件异常（采集 / 出站失败、通道告警） | 已实现 |
| M1-03-06 | 规则提示（系统运行相关） | 已实现 |
| M1-03-07 | 跨境摆渡运维（死信与异常任务处置） | 已实现 |

### `M1-04` 会签人工作台

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：仅会签人（财务 / 法务 / 产品职能岗，PI 另含总经理）：上方「待会签」列出指派给本人的报价 / PI 会签节点（PI 按财务/法务/产品/总经理四方并行），行内直接「放行 / 否决」（否决理由必填，后端按被指人硬校验）；下方「已会签」列本人已处理的会签记录（含结论 / 时间 / 理由，只读留痕）。会签人登录即落本页。
- 可见性与操作范围：白名单角色：`signer`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M1-04-01 | 待会签列表（报价 / PI 会签节点 · 行内放行 / 否决） | 已实现 |
| M1-04-02 | 已会签列表（本人已处理记录 · 结论 / 时间 / 理由，只读） | 已实现 |

## 6.2 `M2` 市场询盘

模块定位：全渠道采集入库、三道关分级、采集台账与数据源管理。
### `M2-01` 有效询盘列表

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：采集→三道关→分级→分派的有效询盘台账与漏斗跟踪。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M2-01-01 | 有效询盘列表（过三道关后 · 当前状态列） | 已实现 |
| M2-01-02 | 行内改判 / 询盘详情 / 事件时间轴 | 已实现 |
| M2-01-03 | 漏斗对账修复（投影 vs 事件回放） | 已实现 |
| M2-01-04 | 8 级漏斗跟踪与预警 | 已实现 |
| M2-01-05 | 分级人工复核闭环 | 已实现 |
| M2-01-06 | 新客户画像与询盘结构化 | 已实现 |

### `M2-02` 采集台账

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：原始询盘留痕不可删除；列表只展原始主要字段与三道关结果，可看详情与改判；手动新增询盘 / 主动拉取渠道入口在本页。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M2-02-01 | 手动新增询盘（过三道关） | 已实现 |
| M2-02-02 | 主动拉取渠道 | 已实现 |
| M2-02-03 | 采集台账列表（原始主要字段 + 三道关结果 · 行内改判 / 详情） | 已实现 |

### `M2-03` 采集数据源

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：数据源接入与参数配置由系统管理员在「系统设置 → 数据源配置」维护；本页查看各源运行状态，并用行内无框文字「启/停」启用或停用某个数据源（当前启用点击改停用，当前停用点击改启用），以决定从哪些数据源拉取询盘数据。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M2-03-01 | 手动全量拉取 | 已实现 |
| M2-03-02 | 手动选择渠道拉取 | 已实现 |
| M2-03-03 | 采集数据源列表（行内启停 / 手动拉取 / 测试摆渡） | 已实现 |

#### 入站邮件 SPF / DKIM / DMARC 认证过滤口径（V3.0 原位补充需求 · 规划中 · 版本号不变）

- **需求状态**：**规划中（待实现，当前代码未接入）**。本节为产品需求登记，不占新增菜单功能点编号（228 功能点总数不变）。
- **定位与边界**：本条针对**入站收信侧**的来源真实性校验，归属于三道关①过滤关的**钓鱼风险修正因子**（只作用于 `channel='email'` 经真实 IMAP 拉取进入 `processRaw` 的邮件，不作用于手动录入、官网 Webhook、平台 API 等非 IMAP 邮件原文来源）。与 `M3-04-05`「通道合规与防封号（SPF/DKIM/DMARC）」严格区分：后者管**我方外发邮件**的发件域 DNS 配置、IP 预热与频控（当前 `followup.service.ts` 的 `CHANNEL_COMPLIANCE` 为 mock 硬编码全 `true`），不属本条范围，也不因本条实现而自动变为真实校验。
- **现状基线（实现差距）**：当前 `EmailImapAdapter`（`apps/icap-api/src/ingest/adapters.ts`）用 `simpleParser` 解析原文后只透传 `messageId/subject/body/date/from/attachments`，`Authentication-Results`、`Received-SPF`、`DKIM-Signature` 等邮件头在适配器出口被丢弃；`analyzeRaw`（`apps/icap-api/src/triplegate/agent.ts`）仅凭正文 `PHISHING` 正则给 `phishing` 打分（命中 `0.9`、未命中 `0.05`），措辞正常的伪造域名冒充邮件无法被识别。
- **信号采集与透传口径**：
  1. IMAP 拉取解析原文时，从 `mail.headers` 读取 `Authentication-Results`，提取 `spf`、`dkim`、`dmarc` 三项结果（结果值枚举：`pass` / `fail` / `softfail` / `neutral` / `none` / `temperror` / `permerror` / 缺失 `unknown`）；不在 ICAP 内重复发起 DNS 查询或自行重算 DKIM 公钥验签。
  2. **只采信本方收件服务器写入的最顶层可信 `Authentication-Results` 头**（多跳邮件可能带多条同名头，严禁采信外部来信自带的伪造同名头）；`ARC-Authentication-Results` 仅作展示参考，不作为硬拦依据。
  3. 认证三元组随适配器 `RawMessage` → 三关 `FilterSignals`（或独立认证信号字段）透传至 `analyzeRaw` 与 `decideFilter`；不改动 `inquiry_raw` 仅追加与原文不改删纪律（如需持久化原始认证头摘要，写入 `inquiry.triage.filter` 或扩展元数据字段，具体列/JSON 结构由实施时 SDD 明确）。
- **判定矩阵（作为 `phishing` 加权输入，而非三项独立硬闸）**：

| 认证信号组合（以本方收件服务器 `Authentication-Results` 为准） | 过滤关处理口径 |
| --- | --- |
| `dmarc=pass`（或 SPF/DKIM 至少一项 `pass` 且认证域与 `From` 域对齐） | 身份可信正向信号，不增加噪声分 |
| `dmarc=temperror` / `none`、认证头缺失、非 email 渠道 | 视为**无信号（`unknown`）**：不加硬拦分、不因此拦截，也不标记为「已验证可信」 |
| 仅 `spf=fail`（或 `softfail`）或仅 `dkim=fail` | **不硬拦**（企业网关/第三方代转/转发破签误伤面大）；不计入否决项 |
| `dmarc=fail`（或 SPF+DKIM 双 `fail`，且不属于平台代发/自有域豁免） | `phishing` 风险分加权至 **0.7~0.8（0.5~0.85 存疑区）→ 放行入库但结论为 `review` 转人工复核**（入 `review_queue`，≤4 工作小时时限） |
| `dmarc=fail` **且发件域冒充既有客户/白名单客户域名**（命中查重锚点老客户的域，或与客户域构成高近似仿冒域） | `phishing` 提升至 **≥0.85（默认拦截线）→ 过滤关 `pass=false` → `rejected`（废单可申诉）**，回带拦截理由 |

- **配套纪律**：
  1. **平台代发与自有域豁免**：先做平台通知代发识别（复用数据源 `channelRules` 已识别的 LinkedIn、阿里国际站等代发规则及明确代发域清单）与本企业自有发件域豁免（防本系统外发回流或内部测试邮件误判）；豁免对象跳过 DMARC fail 硬拦/加权。
  2. **阈值同源与实跑接通**：上述存疑线（0.5）与拦截线（0.85）默认取 `DEFAULT_FILTER_THRESHOLDS`（`review=0.5` / `reject=0.85`）；实施本需求时须同步核查 `M6-01` 采集过滤阈值与 `processRaw → runTripgate` 的接通现状（当前 `processRaw` 仅把国别 `excludedCountries/targetCountries` 并入 `filterThresholds`，M6-01 页配置的四类噪声阈值字段尚未传入判定函数），避免「页面调阈值、实跑固定默认值」。
  3. **判定留痕可解释**：`inquiry.triage.filter` 须记录提取到的 `spf/dkim/dmarc` 结果、是否命中豁免、加权前后 `phishing` 分与中文理由；人工复核与改判界面可查看该依据，人工改判仍沿用现有三态与必填理由口径。
- **验收要点**：
  1. 伪造 `dmarc=fail` 且发件域命中既有客户域 → 判 `rejected`（S2审核未通过），`inquiry.triage.filter` 有冒充拦截理由，不建客户/联系人锚点。
  2. 普通非豁免域 `dmarc=fail`（无老客户域命中）→ 判 `review`（S2待审核）并入 `review_queue`，**不得**直接判 `rejected`。
  3. 仅 `spf=fail` 而 DKIM/DMARC 通过或未双 fail → 不因 SPF 单项失败拦截或强制转人工。
  4. 缺 `Authentication-Results` 头、`temperror`、非 email 渠道 → 按无信号处理，不触发认证项加权。
  5. 邮件内夹带外部伪造的多余 `Authentication-Results` 头 → 只取最顶层本方可信头，伪造头不生效。
  6. 已识别平台代发通知域与本企业自有域邮件 → 豁免规则生效，不误判为钓鱼拦截。

## 6.3 `M3` 销售转化

模块定位：转化漏斗、分派、背调、跟单、报价、寄样与赢单。
### `M3-01` 转化漏斗

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：销售人员使用的本人线索列表：只列本人有权查看的询盘（含公海）；行内可认领（已派单虚化）/ 退单/回收（写理由确认，主动退回公海待分派，与超时被动回收同结果）/ 改派（跳「分派」页弹开改派表单，带入原归属人并选新归属人）/ 看事件时间轴，各阶段工作（背调 / 跟进 / 报价 / 寄样 / 赢单）跳到对应二级页面执行；页内不再挂背调操作与数据源。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M3-01-01 | 询盘线索列表（本人权限范围，含公海） | 已实现 |
| M3-01-02 | 行内认领（已派单虚化） | 已实现 |
| M3-01-03 | 行内退单 / 回收到公海（理由必填留痕） | 已实现 |
| M3-01-04 | 行内改派（跳「分派」页弹改派表单） | 已实现 |
| M3-01-05 | 行内事件时间轴与询盘详情 | 已实现 |
| M3-01-06 | 各阶段入口跳转（背调 / 跟进 / 报价 / 寄样 / 赢单） | 已实现 |

### `M3-02` 分派

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：业务操作页（仅销售部主管及以上可见可操作）：一个询盘线索列表顶部卡片式页签切换「公海 / 私海」显示——公海行内「认领」（行内确认即归入本人私海，受本人负载上限约束）与「分派」（先选部门再选归属人），私海行内「改派」（同样先选部门再选人）与「回收到公海」（确认留痕），两个页签均可行内看询盘详情与事件时间轴；另有超时回收扫描手动入口；销售专员的公海认领入口在「转化漏斗」行内「认领」；规则口径（认领上限 / 保护期 / 回收与提醒）在「规则设置 → 分派规则」。
- 可见性与操作范围：白名单角色：`sales_manager`、`sales_supervisor`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M3-02-01 | 公海列表与私海列表切换显示（行内：认领 / 分派 / 改派 / 回收到公海） | 已实现 |
| M3-02-02 | 执行回收扫描 | 已实现 |

### `M3-03` 背调

- 状态：已实现（ready）；渲染类型：`diligence`。
- 功能说明：背调工作台（上下两区）：上区「本条线索」——从「转化漏斗」行内点「背调」跳过来定位该询盘，已背调则回显报告与状态（待确认 / 已背调 / 背调不通过 / 上级审核中 / 已改判）并可「改判」（结论四选一：通过 / 不通过 / 提交上级审核 / 红线人工放行，理由必填留痕），未背调则直接发起；下区「已背调的询盘线索」列表看背调结果，行内可查询盘详情 / 背调报告 / 改判 / 重新背调（行内改判即对该行最新一份报告提交结论，与上区共用同一弹窗）。背调采集只手动发起（选数据源 → 取证 → 生成报告），失败渠道可单独重试；选源弹窗内可逐单选择背调方案（快/深调）、背调数据源（取证维度）与红线清单（背调规则页原「分渠道背调方案」已下线迁入本表单，逐单生效）；选源弹窗内可在「其他数据源」补充目标网址（选证据层与取证地，一次最多 10 条，只随本次报告留痕不新增数据源配置）；触达门属发件前校验，在「跟单」页自动回显并在发送时硬拦（背调页不做）。改判为「通过」或「红线人工放行」即视同确认可开发，该客户自动入册「客户信息」（`M5-03`）台账；不通过 / 送上级不入册。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M3-03-01 | 本条线索背调状态与报告回显（灯色 / 红线 / 证据链） | 已实现 |
| M3-03-02 | 发起背调（选数据源 → 取证 → 生成报告，失败渠道单独重试） | 已实现 |
| M3-03-03 | 改判（通过 / 不通过 / 提交上级审核 / 红线人工放行，理由必填留痕） | 已实现 |
| M3-03-04 | 背调方案逐单选择（快/深调 · 数据源 · 红线清单 · 补充目标网址） | 已实现 |
| M3-03-05 | 已背调的询盘线索列表（详情 / 报告 / 改判 / 重新背调） | 已实现 |

### `M3-04` 跟单

- 状态：已实现（ready）；渲染类型：`followup`。
- 功能说明：跟单工作台（上下三区）：上区「本条线索」——从「转化漏斗」行内点「跟进」跳过来自动弹出 AI 草稿弹窗（按该询盘待执行环节生成首响 / 二次 / 三次跟进草稿 → 可改写 → 发送；一个通道常配多个发件身份（多企业邮箱 / 多 WhatsApp 号 / 多主页），弹窗内需在「发件账号」下拉里选定用哪个身份发出，默认取已启用清单首个）；中区「待跟进询盘列表」列本人可见、下一步落在 S5 三档的询盘，并用「可否主动触达」列直接标出行级判定与原因；下区「待审定草稿」保留主管审定与授权发送（含「发件账号」列供核对身份），另有自动回执 / 通道许可 / 发件白名单例外。发件前必须先过触达门（背调未确认可开发或命中红线 → 不得主动触达）：页面不设手动校验按钮，判定随草稿生成自动回显，发件时由服务端逐项硬拦（审定状态 → 触达门 → 发件归属 → 通道合规）并留痕。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M3-04-01 | 首响（AI 草稿-审核发送） | 已实现 |
| M3-04-02 | 二次跟进（AI 草稿-审核发送） | 已实现 |
| M3-04-03 | 三次跟进（AI 草稿-审核发送） | 已实现 |
| M3-04-04 | 跟进标准流程引擎（72小时 / 1周 / 2周 / 1月） | 规划中 |
| M3-04-05 | 通道合规与防封号（SPF/DKIM/DMARC） | 已实现 |
| M3-04-06 | 沟通质检 | 规划中 |
| M3-04-07 | 待跟进询盘列表（可否主动触达列 · 行级判定与原因） | 已实现 |
| M3-04-08 | 待审定草稿（主管审定与授权发送 · 发件账号核对） | 已实现 |
| M3-04-09 | 自动回执 / 通道许可 / 发件白名单例外 | 已实现 |
| M3-04-10 | 触达门自动回显与发送前服务端硬拦 | 已实现 |
| M3-04-11 | 联系方式验证状态（触达反馈回流与人工核验） | 已实现 |

### `M3-05` 报价

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：待报价询盘待办列表（待出单 / 待会签）+ 已报价商机列表（标品/非标 · 看报价单 / 重新报价）+ 结构化报价 + 成本链 + 版本链 + 三维审批门禁 + 财务/产品会签。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M3-05-01 | 待报价询盘列表（待出单 / 待会签 · 新建 / 修改 / 取消 / 会签决定） | 已实现 |
| M3-05-02 | 已报价询盘列表（报价单 / 重新报价 / 会签决定） | 已实现 |
| M3-05-03 | 报价单查询与操作（提交 / 批准 / 驳回 / 另起新版本 / 成本链脱敏） | 已实现 |
| M3-05-04 | 结构化报价单（要素校验 / 版本链 / 核价脱敏） | 已实现 |
| M3-05-05 | 成本构成与税则校验（一期成本链） | 已实现 |
| M3-05-06 | 审批流（折扣 / 金额 / 付款风险三维门禁） | 已实现 |
| M3-05-07 | 会签节点（财务必签 · 非标加签产品） | 已实现 |

### `M3-06` 寄样

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：按询盘手动登记寄样说明并上传寄样凭证（图片 / PDF），凭证随记录留档可随时查看；样品费用政策矩阵与物流跟踪待二期。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M3-06-01 | 样品登记（寄样说明 + 寄样凭证上传） | 已实现 |
| M3-06-02 | 寄样记录列表（按登记时间倒序 · 查看凭证） | 已实现 |
| M3-06-03 | 样品费用政策矩阵 | 规划中 |
| M3-06-04 | 样品物流跟踪 | 规划中 |

### `M3-07` 赢单

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：行内「PI修改」打开 PI 制作表单（Agent 按最近报价与询盘要素填写初稿，归属人审核后保存草稿或提交会签；`M3-01` 转化漏斗点「赢单」亦跳转本页自动弹开 PI 表单）；下方「PI 制作与会签」列表跟踪会签进度与决定（财务/法务/产品/总经理四方并行，全部放行生效、任一否决整单退回；触发门槛与会签人委托实时读 `M6-09`「PI会签」项）。PI 会签通过后仍须上传 PI/合同签署件由严格上级「确认赢单」（赢单门禁校验已并入「确认赢单」表单内，打开即查并支持先归档 PI 再校验）；输单原因码 + 主管复核可唤醒。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M3-07-01 | 可赢单询盘列表（PI修改 / 确认赢单 / 标记输单 / 推进回退 / 事件时间轴） | 已实现 |
| M3-07-02 | 赢单门禁（凭证齐备 · 严格上级确认） | 已实现 |
| M3-07-03 | 输单（原因码 · 主管复核 · 可唤醒） | 已实现 |
| M3-07-04 | PI 制作与会签（Agent 初稿 · 归属人提交 · 财务/法务/产品/总经理四方会签） | 已实现 |
| M3-07-05 | 赢单率 / 停滞预警 | 规划中 |

## 6.4 `M4` 经营看板

模块定位：BI 看板：按需求文档 9.1 口径的漏斗 / 运营 / 销售统计与对账看板（不在今日工作台下，独立一级模块）。
### `M4-01` 经营总览

- 状态：已实现（ready）；渲染类型：`bi-overview`。
- 功能说明：KPI 指标卡 · 漏斗周趋势 · 分级/渠道/目的国分布 · 客户 RFM 散点 · 市场媒体投放 ROI 分析 · 核心指标一览表。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M4-01-01 | 统计周期筛选 | 已实现 |
| M4-01-02 | KPI 指标卡 | 已实现 |
| M4-01-03 | 漏斗周趋势与存量分布 | 已实现 |
| M4-01-04 | 询盘分级 / 渠道 / 目的国分布 | 已实现 |
| M4-01-05 | 客户价值分层与 RFM 散点 | 已实现 |
| M4-01-06 | 市场媒体投放 ROI 分析 | 已实现 |
| M4-01-07 | 核心指标一览表 | 已实现 |

### `M4-02` 漏斗统计

- 状态：已实现（ready）；渲染类型：`bi-funnel`。
- 功能说明：8 级漏斗存量/流量对比、阶段转化率与累计到达、每日进入趋势、停留时长、流失分布、健康度雷达。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M4-02-01 | 统计周期筛选 | 已实现 |
| M4-02-02 | 存量 vs 期内进入流量 | 已实现 |
| M4-02-03 | 漏斗存量图（S1→S8） | 已实现 |
| M4-02-04 | 阶段转化率 / 累计到达 | 已实现 |
| M4-02-05 | 每日按阶段进入量 | 已实现 |
| M4-02-06 | 流失原因分布 | 已实现 |
| M4-02-07 | 漏斗健康度雷达 | 已实现 |
| M4-02-08 | 阶段明细表 | 已实现 |

### `M4-03` 运营统计

- 状态：已实现（ready）；渲染类型：`bi-operations`。
- 功能说明：渠道线索量 vs 有效率、三道关拦截、采集源健康、市场媒体投放 ROI 分析、查重合并、归属流转、待办队列分布。
- 可见性与操作范围：白名单角色：`marketing_manager`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M4-03-01 | 统计周期筛选 | 已实现 |
| M4-03-02 | KPI 指标卡 | 已实现 |
| M4-03-03 | 渠道线索量 vs 有效率 | 已实现 |
| M4-03-04 | 三道关判定分布与拦截类别 | 已实现 |
| M4-03-05 | 查重合并率 | 已实现 |
| M4-03-06 | 采集源健康与接入方式 | 已实现 |
| M4-03-07 | 每日采集入库趋势 | 已实现 |
| M4-03-08 | 归属来源结构 | 已实现 |
| M4-03-09 | 待办队列分布与优先级 | 已实现 |
| M4-03-10 | 市场媒体投放 ROI 分析 | 已实现 |
| M4-03-11 | 渠道运营明细 | 已实现 |
| M4-03-12 | 投影对账差异明细 | 已实现 |

### `M4-04` 销售统计

- 状态：已实现（ready）；渲染类型：`bi-sales`。
- 功能说明：首响达标/跟进覆盖/赢单率 KPI、人员多维雷达与排行、负载、首响工时分布、报价金额直方、审批时效、背调灯色。
- 可见性与操作范围：白名单角色：`sales_manager`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M4-04-01 | 统计周期筛选 | 已实现 |
| M4-04-02 | KPI 指标卡（首响达标 / 跟进覆盖 / 赢单率） | 已实现 |
| M4-04-03 | 人员多维雷达 | 已实现 |
| M4-04-04 | 人员赢单率排行 | 已实现 |
| M4-04-05 | 持有量 vs 负载上限 | 已实现 |
| M4-04-06 | 首响工作小时分布 | 已实现 |
| M4-04-07 | 成交周期趋势 | 已实现 |
| M4-04-08 | 报价金额分箱与报价状态 | 已实现 |
| M4-04-09 | 审批档结构与 Incoterm 结构 | 已实现 |
| M4-04-10 | 背调灯色与背调方案 | 已实现 |
| M4-04-11 | 报价审批时效明细 | 已实现 |
| M4-04-12 | 成交周期 / 报价金额明细 | 已实现 |
| M4-04-13 | 人员明细表 | 已实现 |

### `M4-05` 市场洞察

- 状态：**规划中（planned）**；渲染类型：`undefined`。
- 功能说明：智能体驱动的市场洞察、预警与建议、自动经营报告。
- 可见性与操作范围：缺省继承模块可见性；**规划中页面**（导航可见并标注规划中，业务功能尚未落地）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M4-05-01 | 市场洞察（智能体） | 规划中 |
| M4-05-02 | 自动经营报告 | 规划中 |

### `M4-06` 经营预警与建议

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：面向公司管理层的经营问题预警：规则扫描全公司口径的营收与赢单趋势、毛利与折扣健康度、渠道产出与 ROI、客户集中度与流失；采纳仅确认知悉并留痕。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M4-06-01 | 立即扫描生成建议卡 | 已实现 |
| M4-06-02 | 经营预警建议卡列表（确认采纳 / 忽略留痕） | 已实现 |

### `M4-07` 资料导入

- 状态：已实现（ready）；渲染类型：`external-import`。
- 功能说明：导入本系统之外的外部资料（海关贸易、行业研究、竞品价格、渠道投放、展会数据等表格与文档），表格自动解析行列供 BI 看板汇总调用；页面下方为导入的外部资料列表。导入的资料独立存放、不纳入知识库，仅供 BI 模块调用。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M4-07-01 | 导入统计（已导入资料 / 表格数据集 / 外部数据总行数 / 文档资料） | 已实现 |
| M4-07-02 | 导入外部资料（6 类资料 · 表格自动解析行列 / 文档原件归档） | 已实现 |
| M4-07-03 | 导入的外部资料列表（筛选 / 查看数据 / 详情，仅供 BI 调用） | 已实现 |

## 6.5 `M5` 信息管理

模块定位：人员主数据与客户主数据（含行内 360° 数据）。
### `M5-01` 市场部人员

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：人员表、在线状态。
- 可见性与操作范围：缺省继承模块可见性；只读角色：`ops_supervisor`、`ops_specialist`、`sales_manager`、`sales_supervisor`、`sales_rep`（页面可见但隐藏写操作，`system_admin`/`gm`/`owner` 不受限）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M5-01-01 | 市场部花名册（person 主数据 · 行内添加到系统） | 已实现 |
| M5-01-02 | 市场部人员列表（角色 / 在线状态 / 修改 / 启停 / 删除） | 已实现 |

### `M5-02` 销售部人员

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：人员表、分派画像、在线状态。
- 可见性与操作范围：缺省继承模块可见性；只读角色：`marketing_manager`、`ops_supervisor`、`ops_specialist`、`sales_supervisor`、`sales_rep`（页面可见但隐藏写操作，`system_admin`/`gm`/`owner` 不受限）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M5-02-01 | 销售部花名册（person 主数据 · 行内添加到系统） | 已实现 |
| M5-02-02 | 销售部人员列表（角色 / 在线状态 / 分派画像 / 修改 / 启停 / 删除） | 已实现 |

### `M5-03` 客户信息

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：画像-等级，多源导入（Excel/CSV/vCard）过查重 + 错误报告；入册闸门=背调通过（三道关放行的新客先以「待背调确认」线索存在，默认不列）；行内「拉黑/解除」按钮（按当前状态弹拉黑或解除表单，拉黑后该客户新询盘被采集过滤拦为废单）。
- 可见性与操作范围：缺省继承模块可见性；只读角色：`marketing_manager`、`ops_supervisor`、`ops_specialist`（页面可见但隐藏写操作，`system_admin`/`gm`/`owner` 不受限）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M5-03-01 | 新增客户 | 已实现 |
| M5-03-02 | 批量导入客户（Excel/CSV/vCard 过查重 + 错误报告） | 已实现 |
| M5-03-03 | 客户主数据列表（修改 / 拉黑 / 合并 / 删除 / 360° 数据） | 已实现 |
| M5-03-04 | 客户入册闸门（背调通过才进台账） | 已实现 |

### `M5-04` 其他管理人员

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：管理层人员池：添加人员统一先选部门，再从人员档案（person 表）选择该部门下人员（已在池人员不再重复出现），加入经理 / 主管 / 总监等管理层人员（不再按会签职能分类）；本页人员即 `M6-09`「审批会签规则」行内「人员指定」（审批人 / 会签人）下拉可选的候选池。添加即自动开通/关联系统账号（会签人角色），可登录会签工作台处理本人待会签。
- 可见性与操作范围：`sysOnly`：仅 `system_admin` 可见可操作（凌驾 `gm`/`owner` 旁路）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M5-04-01 | 添加管理层人员（先选部门再选人员，登记即开通账号） | 已实现 |
| M5-04-02 | 管理人员列表（启停 / 修改 / 删除 · 供 `M6-09` 人员指定候选） | 已实现 |

## 6.6 `M6` 规则设置

模块定位：业务口：只放「业务怎么判、怎么流转」的规则 —— 阈值、口径、名单、节奏、日历；本页只定规则 / 定流程 / 定凭证，业务执行不回本页；实施人为市场部经理 / 销售部经理，变更审核与会签归治理层（总经理 / 老板 / 系统管理员）。
### `M6-01` 采集过滤规则

- 状态：已实现（ready）；渲染类型：`filter-rules`。
- 功能说明：采集过滤：四类特征阈值可修改，合规强制项不可关（采集节奏不在本页，由 `M2-03` 数据源逐渠道设「自动采集间隔时长」）；另维护销售地区（按地区→国家两级选取剔除项与目标市场），已拉黑客户的新询盘一律拦截。
- 可见性与操作范围：白名单角色：`marketing_manager`、`sales_manager`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M6-01-01 | 采集过滤阈值（四类特征，可配置） | 已实现 |
| M6-01-02 | 销售地区 · 剔除与目标国家（两级选取） | 已实现 |
| M6-01-03 | 客户黑名单 · 拉黑客户过滤（硬口径，名单在 `M5-03` 维护） | 已实现 |
| M6-01-04 | 合规强制项（只读，不可关闭） | 已实现 |

- 关联规划需求（版本不变补充）：入站邮件 SPF/DKIM/DMARC 认证信号参与钓鱼风险加权时，存疑/拦截口径与本页钓鱼阈值同源；实施时须一并接通本页四类阈值至 `runTripgate` 的传参链路（详见 6.2 末「入站邮件 SPF / DKIM / DMARC 认证过滤口径」）。

### `M6-02` 查重归一规则

- 状态：已实现（ready）；渲染类型：`dedup-rules`。
- 功能说明：查重归一：比对时间窗、实体归一阈值与强键权重、自动合并开关、同单判定均可配置；判定纪律后端恒定执行。
- 可见性与操作范围：白名单角色：`marketing_manager`、`sales_manager`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M6-02-01 | 比对时间窗（可配置） | 已实现 |
| M6-02-02 | 合并判定阈值（可配置） | 已实现 |
| M6-02-03 | 强键权重（可配置） | 已实现 |
| M6-02-04 | 同单判定（可配置） | 已实现 |
| M6-02-05 | 判定纪律（只读） | 已实现 |

### `M6-03` 线索等级规则

- 状态：已实现（ready）；渲染类型：`lead-level-rules`。
- 功能说明：线索等级规则：三道关②识别的询盘分级标准——五维打分权重（客户背景 / 需求完整度 / 采购紧急度 / 产品匹配度 / 历史互动）与分值 → ABCD 等级阈值标准均可在线修改，保存即生效并留审计；分级判定口径（加权总分、按分落级）后端恒定执行。
- 可见性与操作范围：白名单角色：`marketing_manager`、`sales_manager`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M6-03-01 | 五维打分权重（可配置） | 已实现 |
| M6-03-02 | ABCD 等级标准（可配置） | 已实现 |
| M6-03-03 | 判定纪律（只读） | 已实现 |

### `M6-04` 背调规则

- 状态：已实现（ready）；渲染类型：`diligence-rules`。
- 功能说明：背调规则：判「通过」的灯色门槛（已验证证据层数下限、待核实项上限、高风险付款/国家拦截开关）可在线修改，保存即生效并留审计；判定纪律后端恒定执行。原「分渠道背调方案（快/深调、背调数据源、红线清单）」已下线，改由「销售转化 → 背调」发起背调表单逐单选择填写。
- 可见性与操作范围：白名单角色：`marketing_manager`、`sales_manager`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M6-04-01 | 通过与不通过判定规则（灯色阈值可配置） | 已实现 |
| M6-04-02 | 判定纪律（只读） | 已实现 |

### `M6-05` 分派规则

- 状态：已实现（ready）；渲染类型：`assign-rules`。
- 功能说明：分派与公私海规则（原分派规则 / 公私海规则已合并）：认领上限 / 三档保护期 / 首触释放 / 回收提醒可在线修改，保存即生效并留审计；定向规则（按区域 / 产品线 / 语种 / 渠道固定到销售或小组，可叠加资深组别门槛）在本页整表维护，仅销售部经理及其上级可改，市场部经理只读；执行入口见「销售转化 → 分派」。
- 可见性与操作范围：白名单角色：`marketing_manager`、`sales_manager`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M6-05-01 | 认领上限与回收提醒（可配置） | 已实现 |
| M6-05-02 | 公海保护期（可配置） | 已实现 |
| M6-05-03 | 定向规则（区域/产品线/语种/渠道→固定人或组 + 资深组别门槛，可配置） | 已实现 |
| M6-05-04 | 判定纪律（只读） | 已实现 |

### `M6-06` 超时规则

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：阶段超时（8 级漏斗 + S5 首响 / 二次跟进 / 三次跟进三档）与 SLA 唯一计时基准——工作日历同页维护：先标定节假日 / 调休（具体日期优先），再设每周工作日与上下班时间。
- 可见性与操作范围：白名单角色：`marketing_manager`、`sales_manager`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M6-06-01 | 节假日标定（选日期标定日类型 / 单日时段） | 已实现 |
| M6-06-02 | 每周工作日与上下班时间设置 | 已实现 |
| M6-06-03 | SLA 截止试算（按工作日历口径） | 已实现 |
| M6-06-04 | 漏斗阶段与跟进环节超时阈值（行内修改） | 已实现 |
| M6-06-05 | 工作日历列表（具体日期优先于每周规则 · 行内修改 / 删除） | 已实现 |

### `M6-07` 风控设置

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：风控闸门阈值（折扣 / 大额 / 付款风险）与红线清单：逐项列出 项目 / 闸门阈值 / 状态；修改须提交审批（不得自审），审批通过后自动跑测试集，全部通过才生效。
- 可见性与操作范围：白名单角色：`marketing_manager`、`sales_manager`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M6-07-01 | 风控闸门阈值列表（折扣 / 大额 / 付款风险 + 红线清单） | 已实现 |
| M6-07-02 | 阈值变更审批（修改 / 审批通过 / 驳回，不得自审） | 已实现 |
| M6-07-03 | 动作授权试算（行内） | 已实现 |

### `M6-08` 境外审核规则

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：境外 Agent 审核规则（当前生效逐项）+ 变更申请 / 审核 / 会签列表；合规强制项不可关闭。
- 可见性与操作范围：白名单角色：`marketing_manager`、`sales_manager`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M6-08-01 | 提交规则变更申请 | 已实现 |
| M6-08-02 | 境外 Agent 审核规则（当前生效，只读） | 已实现 |
| M6-08-03 | 规则变更申请列表（审核 / 会签） | 已实现 |

### `M6-09` 审批会签规则

- 状态：已实现（ready）；渲染类型：`approval-items`。
- 功能说明：全系统审批 / 会签 / 委托事项台账：事项全部系统内置（不再提供「添加审批 / 添加会签」入口，只在列表行内修改），顶部不再设「添加委托事项」按钮，委托统一走列表行内「委托/取消」。列表按 S1-S8 漏斗阶段 + 跨阶段治理分组展开，展开子行为该阶段的审批 / 会签事项（子表单形式）；行内操作：启/停、详情、人员指定、委托/取消（「启/停」为无框文字钮，点击即反向切换启停状态，合规强制项不可停用）。人员指定＝指定/修改审批人（审批行）或会签人（会签行），统一先选部门再选人员（切换部门保留已选人员，可跨部门多选），候选均从 `M5-04`「其他管理人员」已有人员中选择。行内「委托/取消」：该行无生效委托时点击沿用原委托单弹框表单（锁定当前行事项，先选部门再选委托人/受托人，填有效期与委托原因后登记生效）；该行有生效委托时点击，同一委托弹框表单可修改已有委托（委托人/受托人/有效期/原因/备注），也可取消已有委托（多条生效委托可切换逐条处理，取消后记录保留为已撤销，也可继续新增一条）。所有审批、会签项人员均可委托（事项不写死）；「委托」列展示生效受托人姓名（多个用顿号连接），未设置委托的行显示「—」。本页是审批规则与委托事项的唯一定义入口：报价档位/会签、PI会签、草稿审定、发送门、成交确认、公海回收确认、提交上级、背调复核、三道关改判、风控阈值变更等执行点均实时读取本台账，停用内置行则执行点跳过该闸门并告警留痕，合规强制行不可停用。全部人员可见，部门经理及以上可修改。
- 可见性与操作范围：缺省继承模块可见性；只读角色：`sales_rep`、`sales_supervisor`、`ops_supervisor`、`ops_specialist`（页面可见但隐藏写操作，`system_admin`/`gm`/`owner` 不受限）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M6-09-01 | 审批与会签事项列表（按 S1-S8 分组展开 · 行内启停 / 详情 / 人员指定 / 委托取消） | 已实现 |

## 6.7 `M7` 知识库

模块定位：唯一知识主数据，证据分级 + 检索门控 + 引用溯源。
### `M7-01` 知识条目

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：商品库 / 认证 / 常见问题，多语言 + 附件 + 字段级来源。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M7-01-01 | 新建知识条目 | 已实现 |
| M7-01-02 | 知识条目列表（查看附件 / 修订 / 验证 / 查看条目） | 已实现 |

### `M7-02` 证据分级验证

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：已验证 / 待验证 / 未验证 + 验证工作流 + 系统门控。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M7-02-01 | 待验证队列（按提交时间升序） | 已实现 |
| M7-02-02 | 行内验证与查看条目 | 已实现 |

### `M7-03` 知识检索

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：向量检索，承诺类仅引用已验证且未过期，输出附引用溯源。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M7-03-01 | 知识检索服务（一期） | 已实现 |

### `M7-04` 维护与时效

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：有效期 / 到期失效 / 复检提示 / 版本链 / 健康度监控。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M7-04-01 | 时效与版本列表（到期失效 / 版本链） | 已实现 |
| M7-04-02 | 条目修订与验证（含查看附件） | 已实现 |

## 6.8 `M8` 外贸工具箱

模块定位：外贸业务常用工具：只读计算与展示（结果仅回填草稿或展示、不落业务库），以及文本安全检测（入站注入安全检测 / 出境数据防泄漏扫描）。
### `M8-01` 首响 SLA 倒计时

- 状态：已实现（ready）；渲染类型：`toolbox`；工具标识 `first-response`。
- 功能说明：按工作日历口径试算该询盘的首响剩余工作小时与超时状态；只读计算，不写入业务库。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M8-01-01 | 首响 SLA 倒计时 | 已实现 |

### `M8-02` 赢单凭证清单

- 状态：已实现（ready）；渲染类型：`toolbox`；工具标识 `won-checklist`。
- 功能说明：按赢单闸门同一口径列出凭证齐备情况与缺项；只读计算，不写入业务库。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M8-02-01 | 赢单凭证清单 | 已实现 |

### `M8-03` 报价版本对比

- 状态：已实现（ready）；渲染类型：`toolbox`；工具标识 `quotation-diff`。
- 功能说明：对比当前报价版本与上一版本的字段变更与价格方向；只读计算，不写入业务库。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M8-03-01 | 报价版本对比 | 已实现 |

### `M8-04` 交期试算表

- 状态：已实现（ready）；渲染类型：`toolbox`；工具标识 `lead-time`。
- 功能说明：按下单确认日 + 生产周期 + 运输周期试算预计发货与到货日期；缺参数给提示，不臆造日期。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M8-04-01 | 交期试算表 | 已实现 |

### `M8-05` CBM 与柜型估算

- 状态：已实现（ready）；渲染类型：`toolbox`；工具标识 `container`。
- 功能说明：按箱规与箱数估算总体积、总毛重与推荐柜型；只读计算，不写入业务库。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M8-05-01 | CBM 与柜型估算 | 已实现 |

### `M8-06` 入站注入安全检测

- 状态：已实现（ready）；渲染类型：`toolbox`；工具标识 `inbound-scan`。
- 功能说明：粘贴一段文本，检测其中是否含试图操纵 AI 的指令（注入 / 越狱 / 套取系统提示词）；高危拒绝、中危清洗后放行，全程留痕。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M8-06-01 | 入站注入安全检测 | 已实现 |

### `M8-07` 出境数据防泄漏扫描

- 状态：已实现（ready）；渲染类型：`toolbox`；工具标识 `outbound-scan`。
- 功能说明：粘贴准备外发的文本，检测凭据密钥、核价成本与个人信息：凭据 / 成本直接拦截，个人信息脱敏后放行。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M8-07-01 | 出境数据防泄漏扫描 | 已实现 |

### `M8-08` 客户当地时间与作息

- 状态：**规划中（planned）**；渲染类型：`undefined`。
- 功能说明：按客户所在时区换算当地时间与作息窗口。
- 可见性与操作范围：缺省继承模块可见性；**规划中页面**（导航可见并标注规划中，业务功能尚未落地）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M8-08-01 | 客户当地时间与作息 | 规划中 |

### `M8-09` 贸易术语换算

- 状态：**规划中（planned）**；渲染类型：`undefined`。
- 功能说明：贸易术语换算（只换算不核价）。
- 可见性与操作范围：缺省继承模块可见性；**规划中页面**（导航可见并标注规划中，业务功能尚未落地）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M8-09-01 | 贸易术语换算（只换算不核价） | 规划中 |

### `M8-10` 毛利反推

- 状态：**规划中（planned）**；渲染类型：`undefined`。
- 功能说明：按目标毛利反推报价（标注成本快照时间戳）。
- 可见性与操作范围：缺省继承模块可见性；**规划中页面**（导航可见并标注规划中，业务功能尚未落地）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M8-10-01 | 毛利反推（标注成本快照时间戳） | 规划中 |

## 6.9 `M9` 系统设置

模块定位：运维口：只放「软件怎么连、谁能看、怎么跑」—— 数据源接入、数据摆渡、权限矩阵、工作台任务定义、安全护栏、数据库自检、跨境合规门禁与登录防护；实施人为系统管理员。
### `M9-01` 数据源配置

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：采集数据源接口参数（广州 / 新加坡），含询盘采集源与背调专用源（如 Gemini 联网搜索）。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M9-01-01 | 新增数据源 | 已实现 |
| M9-01-02 | 采集数据源列表（修改配置 / 手动拉取 / 测试摆渡 / 更新健康度） | 已实现 |

### `M9-02` 数据摆渡设置

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：新加坡→广州摆渡通道配置与任务台账（采集全自动下发，人工只做通道自测）、幂等防环、死信队列、出境清单。
- 可见性与操作范围：`sysOnly`：仅 `system_admin` 可见可操作（凌驾 `gm`/`owner` 旁路）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M9-02-01 | 摆渡任务统计（待处理 / 执行中 / 已成功 / 失败 / 死信） | 已实现 |
| M9-02-02 | 测试摆渡（通道自测） | 已实现 |
| M9-02-03 | 摆渡通道配置（广州 ⇄ 新加坡 · 行内修改） | 已实现 |
| M9-02-04 | 摆渡任务台账（只读观测） | 已实现 |
| M9-02-05 | 死信队列（DLQ · 行内重放） | 已实现 |

### `M9-03` 权限设置

- 状态：已实现（ready）；渲染类型：`permission`。
- 功能说明：角色 × 功能 双视角权限矩阵：逐角色 / 逐功能设置可见与可操作，含菜单页面与后端能力点。以当前实现为默认，支持恢复默认设置。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M9-03-01 | 菜单与页面（可见 / 可操作） | 已实现 |
| M9-03-02 | 后端能力点（可操作） | 已实现 |
| M9-03-03 | 菜单与页面 × 角色矩阵 | 已实现 |
| M9-03-04 | 后端能力点 × 角色矩阵 | 已实现 |

### `M9-04` 工作台任务定义

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：维护工作台（市场/销售/admin 三视角）中需审批 / 需操作的业务：定义展示名、类别、数据来源、处理角色、处理入口，支持启停与增删。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M9-04-01 | 新增任务定义 | 已实现 |
| M9-04-02 | 工作台任务定义列表（编辑 / 删除 / 启停） | 已实现 |

### `M9-05` 安全护栏

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：安全护栏：逐项列出 动作策略 / 批量动作快照 / 审计留痕，行内可直接修改策略、审批放行与整轮回滚；一键熔断为页面级操作；入站注入安全检测与出境防泄漏扫描已移至「外贸工具箱」供业务人员使用。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M9-05-01 | 新增动作策略 | 已实现 |
| M9-05-02 | 批量动作留快照 | 已实现 |
| M9-05-03 | 一键熔断 / 解除 | 已实现 |
| M9-05-04 | 动作策略列表（行内修改） | 已实现 |
| M9-05-05 | 批量动作快照（审批放行 / 整轮回滚） | 已实现 |
| M9-05-06 | 护栏审计留痕 | 已实现 |

### `M9-06` 数据库自检

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：只读体检：逐项列出 检查项目 / 结论 / 明细 / 处理入口 / 指标，并单列「仅失败 / 告警项」；任一项失败即整体判定为降级；可一键导出文本报告存档或交给运维。
- 可见性与操作范围：`sysOnly`：仅 `system_admin` 可见可操作（凌驾 `gm`/`owner` 旁路）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M9-06-01 | 自检结果统计（检查项 / 通过 / 告警 / 失败） | 已实现 |
| M9-06-02 | 导出自检报告 | 已实现 |
| M9-06-03 | 自检项明细（结论 / 明细 / 处理入口 / 指标） | 已实现 |
| M9-06-04 | 仅失败 / 告警项 | 已实现 |

### `M9-07` 跨境合规门禁

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：门禁三要素（行内联签，未联签默认关闭）+ 出境字段最小化清单；境外 Agent 审核规则及其变更会签见「规则设置 → 境外审核规则」。
- 可见性与操作范围：白名单角色：`system_admin`、`gm`、`owner`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M9-07-01 | 跨境门禁三要素（行内联签回写） | 已实现 |
| M9-07-02 | 出境字段最小化清单 | 已实现 |

### `M9-08` 角色化跳转首页

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：登录成功按角色跳转首页（默认：老板/总经理→经营看板，系统管理员→admin工作台，销售线→销售工作台，市场/运营线→市场工作台）；本页面逐角色列出并可修改。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M9-08-01 | 登录成功按角色跳转对应首页（可逐角色配置） | 已实现 |

### `M9-09` 登录防护与会话

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：在线判定窗口设置（1~60 分钟判离线，默认 5 分钟）、退回登录页时间设置（无操作空闲 10~60 分钟，默认 15 分钟）与会话心跳检测；敏感操作二次因子验证码待二期开发；登录失败锁定为内置策略。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M9-09-01 | 在线判定窗口设置 | 已实现 |
| M9-09-02 | 会话心跳（刷新在线状态） | 已实现 |
| M9-09-03 | 下发验证码（二期） | 规划中 |
| M9-09-04 | 校验验证码（二期） | 规划中 |

### `M9-10` 模型选择配置

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：为 12 类业务 Agent 分别设置所用大模型（提供商 / 模型名 / 采样参数 / 降级备选 / 启停）；API Key 掩码维护、留空即不改、未配置则回落全局 LLM 配置；agent 运行时接入后按此选择生效。
- 可见性与操作范围：`sysOnly`：仅 `system_admin` 可见可操作（凌驾 `gm`/`owner` 旁路）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M9-10-01 | 业务 Agent → 大模型选择列表（12 类） | 已实现 |
| M9-10-02 | 模型参数配置（提供商 / 模型名 / 采样参数 / 降级备选 / 启停） | 已实现 |
| M9-10-03 | API Key 掩码维护（留空即不改，未配置回落全局 LLM 配置） | 已实现 |

## 6.10 `M10` 账户与安全

模块定位：本人自助：修改登录名、密码修改（旧密码 + 两次新密码 + 弱口令提示，改后飞书私聊通知本人）；忘记密码在登录页自助找回。
### `M10-01` 修改登录名

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：本人自助修改登录名：校验当前密码，新登录名在组织内唯一。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M10-01-01 | 修改登录名（本人自助，校验当前密码） | 已实现 |

### `M10-02` 密码修改

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：输入旧密码 + 两次新密码（含弱口令提示）；成功后旧会话全部失效，并经飞书私聊通知本人。
- 可见性与操作范围：缺省继承模块可见性。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M10-02-01 | 密码修改表单（旧密码 + 两次新密码 + 弱口令提示） | 已实现 |
| M10-02-02 | 改后旧会话全部失效并飞书私聊通知本人 | 已实现 |

## 6.11 `M11` 飞书集成

模块定位：企业自建应用身份映射、出站通知、临时密码直发与事件回流。
### `M11-01` 应用与身份映射

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：飞书用户标识 ↔ ICAP 账号一一对应，最小权限。
- 可见性与操作范围：`sysOnly`：仅 `system_admin` 可见可操作（凌驾 `gm`/`owner` 旁路）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M11-01-01 | 绑定 / 解除飞书账号 | 已实现 |
| M11-01-02 | 人员列表（角色与在线状态 · 详情 / 修改 / 启停 / 删除 / 工作统计） | 已实现 |

### `M11-02` 出站通知

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：群机器人 + 私聊通知，仅摘要 + 回链、个人信息不出域。
- 可见性与操作范围：白名单角色：`system_admin`、`gm`、`owner`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M11-02-01 | 私聊通知 | 已实现 |
| M11-02-02 | 群机器人通知 | 已实现 |
| M11-02-03 | 登记入站事件 | 已实现 |
| M11-02-04 | 飞书事件留痕列表（仅摘要 + 回链） | 已实现 |

### `M11-03` 临时密码直发

- 状态：已实现（ready）；渲染类型：`undefined`。
- 功能说明：管理员/上级重置入口：飞书私聊直发本人，管理员不见明文；员工本人自助找回在登录页。
- 可见性与操作范围：白名单角色：`system_admin`、`gm`、`owner`、`marketing_manager`、`sales_manager`（叠加模块可见性与系统旁路规则）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M11-03-01 | 临时密码直发（管理员/上级重置） | 已实现 |

### `M11-04` 扫码登录

- 状态：**规划中（planned）**；渲染类型：`undefined`。
- 功能说明：扫码 / 免登，自管口令退役。
- 可见性与操作范围：缺省继承模块可见性；**规划中页面**（导航可见并标注规划中，业务功能尚未落地）。

| 功能点编号 | 功能点名称 | 状态 |
| --- | --- | --- |
| M11-04-01 | 扫码 / 免登登录（统一身份，二期） | 规划中 |

## 6.12 SOP 业务演示层说明（纯前端本地 Mock，不占菜单编号）

为支撑《销售SOP作业本-佳兴》对比结论的评审与培训演示，仓库在 `apps/web/src/demo/sop/`（20 个源文件）实现了 SOP 改进演示层，并通过页面插槽组件 `<SopDemoSlot itemCode={item.code} readOnly={readOnly} />` 挂载到既有功能页（`FeaturePage.tsx`）。

**硬边界（验收必须遵守）**：
1. **纯前端本地状态**：使用 zustand + `localStorage`（键名 `icap_sop_demo_v1`）持久化演示数据，**不写正式业务数据库**，不在 57 张业务表中产生记录；
2. **零外部副作用**：不发送真实邮件、WhatsApp 或飞书消息，不调用正式赢单接口 `/won/confirm` 或漏斗事件接口 `/funnel/event`；所有「审批通过/发送触达」均为本地演示状态流转；
3. **不占编号**：插槽挂在既有页面上，不在 `menu.ts` 新增菜单或功能点编号；审批演示可在演示审批中心重置回初始样例；当宿主页面传入 `readOnly=true` 时插槽同步只读；
4. **覆盖范围**：SOP 表 2 的 22 项改进（MD0–MD4）以可交互原型方式呈现规则与流程差异，后续是否正式落库另行立项评审（见 SDD §15.4 与《ICAP_SAD代码结构说明V3.0.md》对应说明）。

**插槽挂载对照表**（由 `apps/web/src/demo/sop/SopDemoSlot.tsx` switch 分发，共 12 个挂载页、11 个演示面板；未命中页面返回 `null`）：

| 挂载页面编号 | 挂载页面名称 | 演示面板组件 | 主要演示内容（22 项改进切片） |
| --- | --- | --- | --- |
| `M1-02` | 销售工作台 | WorkbenchDemoPanel | 销售日常作业任务聚合、优先级与 SOP 节奏提醒演示 |
| `M1-04` | 会签人工作台 | ApprovalDemoPanel | 演示审批中心（报价/会签待办集中处理与一键重置演示数据） |
| `M3-03` | 背调 | DiligenceDemoPanel | 背调作业清单与分层背调标准演示 |
| `M3-04` | 跟单 | FollowupDemoPanel | 72h/1周/2周/1月 跟进节奏、跟进质检与价值点触达演示 |
| `M3-05` | 报价 | QuoteDemoPanel | 报价作业 SOP 步骤、成本/条款核对与审批前置自检演示 |
| `M3-06` | 寄样 | SampleDemoPanel | 寄样申请与样品跟进 SOP 步骤演示 |
| `M3-07` | 赢单 | WonDemoPanel | 赢单确认核对清单与成交交接 SOP 演示（仅本地，不调 `/won/confirm`） |
| `M6-03` | 线索等级规则 | LeadRuleDemoPanel | 线索分级评分与分派策略改进演示 |
| `M6-06` | 超时规则 | TimeoutDemoPanel | 阶段超时阈值与预警节奏调整演示（不写 `icap_setting`） |
| `M6-09` | 审批会签规则 | ApprovalParamDemoPanel | 报价分级审批与会签规则参数对比演示（不写正式规则参数） |
| `M7-01` | 知识条目 | KnowledgeDemoPanel（与 `M7-02` 共用） | 话术/价值点/条款模板知识卡片在 SOP 中的引用演示 |
| `M7-02` | 证据分级验证 | KnowledgeDemoPanel（与 `M7-01` 共用） | 知识证据等级与话术引用校验联动演示 |

注：上表第二列为对应挂载页的当前正式页面名称（直接取自 `menu.ts`）；插槽组件的 switch 键为页面编号（`itemCode`）。

# 七、非功能需求

| 类别 | 要求 |
| --- | --- |
| 性能 | 消息入库 ≤1 分钟；三道关 ≤5 分钟；AI 首响草稿 ≤5 分钟；客户 360 视图 ≤2 秒；快速背调 ≤60 秒；报价评分响应 ≤3 秒；看板延迟 ≤5 分钟（物化视图 `mv_funnel_stage` 支撑漏斗聚合） |
| 并发 | 支持 50 个业务人员同时在线；日均处理 5000+ 条消息；峰值采集按渠道并发上限配置，可手工增加容器副本弹性扩容 |
| 可用性 | 核心服务 99.9%（**计划内升级窗口除外**）；渠道断连自动重试与告警；AI 服务降级为模板 + 人工兜底；跨境摆渡失败进入 DLQ 不丢数据 |
| 多语言 | 界面中/英；AI 沟通覆盖英/西/法/阿/日/韩/德/葡/俄等主流语种；报价与 PI 支持双语输出 |
| 安全 | 传输与存储加密（TLS1.2+、SSE-KMS）；RBAC 最小权限 + 四态数据范围；敏感字段按角色脱敏；审计日志保留 ≥2 年 |
| 身份与认证 | 口令 **Argon2id（首选）+ bcryptjs 兼容校验**（`icap_user` 自建表，人事 `person`/`department` 只读引用），全链路不落明文不回显；随机初始密码（12 位）+ 首登强制改密；密码策略 `password.policy`（≥10 位、弱口令字典、最近 5 次历史）；**登录失败 5 次锁定 15 分钟 + 来源 IP 限流**；会话 **空闲超时读 `session.idle_timeout_minutes`（缺省/回落 15 分钟，可配 10–60 分钟，实库当前 60 分钟）/ 绝对超时 12 小时**双超时、服务端可即时失效；Cookie `HttpOnly` + `Secure` + `SameSite`；状态变更接口 CSRF 防护；管理端敏感操作二次因子规划（二期验证码见 `M9-09` 规划项）；登录失败不区分账号不存在/口令错误；落点见 `M9-08`、`M9-09`、`M10-01`、`M10-02` |
| 数据权限 | 可见范围按「角色能力点 scope + 人员层级 `person.class` 钳制 + 上下级闭包（`icap_user_closure`）」后端计算；多角色按 3.2 判定式合成（deny 优先 → allow 范围取最宽 → 默认拒绝）；逐请求复核；越范围 403；公海按规则可见、私海范围内可见 |
| 飞书集成 | 企业自建应用为唯一集成身份（`M11-01`）；出站仅摘要 + 回链、客户 PII 全文默认不出域（临时密码私聊直发 `M11-03` 为受控例外）；事件 `message_id`/`event_id` 幂等去重（`feishu_event`）；飞书不可用回落邮件/站内通知 |
| 部署 | 企业内部使用；设计目标为阿里云广州（主）+ 新加坡（跨境采集）双地域；应用容器化（Docker Compose 部署于云服务器 ECS），升级采用低峰停服窗口（单次 ≤10 分钟）+ 镜像版本号回退，不要求零停机热切换；主库 PostgreSQL 16（含 pgvector 扩展），本地实库为 `ICAP_pg` |
| 跨境合规 | PIPL/GDPR/新加坡 PDPA 设计先行；出境数据最小化（仅非个人检索键）；出境清单审计 ≥2 年；营销许可与退订管理（`consent_record`）；**PIA 个人信息保护影响评估与法定出境路径判定为真实客户数据跨境启用前的门禁**（未出具前仅用脱敏样本联调），由 `M9-07` 跨境合规门禁与 `compliance_gate` 管控 |
| 合规与备案适用性 | 系统仅企业内部使用、默认内网/VPN 准入：ICP 备案与经营性许可不适用；等级保护定级备案与测评（建议二级自评估、三级待管理层确认）、数据出境合规路径三选一（安全评估 / 标准合同备案 / 个人信息保护认证）、员工个人信息处理告知同意须列为上线前置项并明确责任人 |
| 知识治理 | 对外承诺类生成仅引用 `M7` 已验证且未过期知识（`knowledge_entry` 证据分级与有效期）；引用溯源率 100%；知识变更版本化留痕 |
| 可解释性 | 分级/背调/分派/查重/AI 回复均附理由与证据来源；关键对外输出人工审定后发送；Agent 决策可按 traceId 回放 |
| 移动端 | 核心工作台、会签（`M1-04`）与审批提醒移动端响应式 Web 可用 |
| Agent 运行安全 | 执行前拦截为系统级强制（独立于模型判断）；三态策略（allow/ask/deny）不可被终端用户绕过；技能/MCP 安装前静态 + 动态检测与白/黑名单；`M9-05` 安全护栏与 `M8-06`/`M8-07` 检测工具联动 |
| 数据防泄 | 进模型上下文前本地 DLP 识别与脱敏/拒绝；凭据占位符化、使用点临时解密不留存 |
| 可恢复 | 软删除优先（`deleted_at`）+ 部分唯一索引；批量阈值操作审批；报价/PI 版本链与审批留痕不可物理删除；企业级备份兜底 |
| 可追溯 | 意图→规划→工具→产出全链路审计（`agent_audit_event`）；业务状态变更全量入 `funnel_event` / `approval_node` 事件流；拦截与放行可解释可导出 |

# 八、技术架构与数据概览

| 层级 | 技术选型 | 说明 |
| --- | --- | --- |
| 前端层 | React 18 + TypeScript + Vite + Ant Design + zustand（`apps/web`，`src` 下 107 个文件） | 路由与权限驱动来自 `nav/menu.ts` 与 `nav/specs/*`（specs 10 个文件）；`pages/ops` 33 个运营业务页组件；SOP Mock 位于 `src/demo/sop/`（20 文件） |
| 接入层 | 邮箱 IMAP/API、B2B 平台、官网 Webhook、WhatsApp 等渠道适配；境外采集经 `apps/crawler-worker`（4 个源文件，新加坡节点设计目标） | 渠道适配器插件化；统一入 `inquiry_raw` → `inquiry`；跨境任务经 `ferry_task` 与 OSS CRR/HTTPS 回调 |
| 业务服务层 | NestJS（`apps/icap-api`：39 个控制器、43 个 provider、261 条路由、119 个 TS 文件含 26 个测试文件） | 身份与授权中间件前置（SessionGuard → PermissionGuard 能力点与 scope → 业务处理）；赢单/报价/PI/会签领域服务模块化 |
| 领域内核层 | 纯 TypeScript 领域包 `packages/domain`（109 个 TS 文件含 44 个测试文件、724 个单测） | 状态机、`stage-gate` 凭证门、`stage-timeout`、报价分级、权限判定式等纯函数内核，前后端/测试共享口径 |
| Agent 层 | `apps/agent-core`（5 个源文件含 1 个护栏测试文件）+ 领域侧 Agent 策略（`agent_policy`、`agent_model_config`） | 12 类 Agent 能力方向（见 8.4 人机协同边界）；模型配置在 `M9-10` |
| 数据层 | PostgreSQL 16（ICAP_pg，57 张基础表 + 1 个物化视图 `mv_funnel_stage`）+ Redis/BullMQ + `outbox_event` 事务性发件箱 + OSS | 38 个外键、146 个 CHECK 约束、45 个触发器（含 `trg_inquiry_projection_guard` 投影写保护与仅追加表保护）；migration 93 个（0001–0087） |
| 契约与数据库包 | `packages/contracts`（共享枚举与 DTO 契约）、`packages/db`（SQL 迁移与连接池） | 状态枚举、能力点与路由契约统一维护 |
| 通知层 | 飞书企业自建应用机器人（`M11`）+ 邮件通知回落 | 审批/预警/临时密码多通道触达；出站事件同事务写 `outbox_event` 防「先写库后发消息」丢失 |

## 8.1 部署拓扑与跨境数据流

**决策：** 广州↔新加坡不采用跨境专线/CEN，改用 **OSS 跨区复制（CRR）承载批量 + HTTPS 回调/签名 URL 承载单条实时**；控制面与状态权威始终在广州 PostgreSQL。

- **地域职责：** 广州（主）= 业务主干、主 RDS/Redis/OSS、境内 agent-core 与数据驻留地；新加坡（辅）= 境外询盘采集与初过滤、境外背调信息采集、采集区 OSS、本地 AI 安全网关出站点；

- **双通道：** 批量 `广州 tasks/ → CRR → 新加坡 worker → results/meta/shots/ → CRR 回广州入库`（最终一致、秒~分钟级）；单条实时 worker HTTPS 回调/签名 URL 直传广州 ingress，不等 CRR；

- **事件驱动：** 目标桶对象创建 → OSS 事件通知 → EventBridge/MNS 唤醒 worker/入库，替代定时扫桶；

- **防环与状态机：** 去程/回程不同前缀，CRR 不复制"复制而来的对象"天然防环；权威状态 pending/running/success/failed 存广州 PG；租约+心跳 TTL、task_id+attempt 幂等、失败重试 N 次入 DLQ；

- **安全加固（公网传输）：** 全程 TLS + 两地域 SSE-KMS、bucket 禁 public-read、shots 短时效签名 URL、RAM 最小权限、回调 ingress 置网关后 mTLS+HMAC+时间戳防重放+新加坡固定出口 IP 白名单+限流；

- **出境最小化：** tasks/ 仅非个人身份检索键（域名/公开公司名/公开主页 URL），PII 留广州、结果回传后本地关联；出境清单纳入审计保留 ≥2 年；

- **采集现实约束：** 社媒官方 API 范围受限（Meta 需审核、LinkedIn 几乎不开放第三方抓取）→ 公开主页受限渲染 + 第三方数据商补结构化；据此管理背调数据源预期，报告明示覆盖局限。

## 8.2 核心数据实体（实库 57 表 ER 概览）

以下实体名均为实库真实表名（完整 57 表、944 列、外键与索引定义见《ICAP_DD_V3.0.xlsx》，13 个 sheet）：

| 实体（表名） | 用途与核心内容 | 关联与边界 |
| --- | --- | --- |
| 客户 `customer` / 联系人 `contact` | 客户主数据（公司名、国家、等级、画像、拉黑状态等）与联系人（职位、邮箱/电话等验证状态） | 1 对多关联询盘、报价、背调；归属权威在 `ownership` 而非客户表冗余字段 |
| 询盘 `inquiry` / 原始询盘 `inquiry_raw` | 询盘主表（渠道、`channel + external_ref` 外部键、评分等级、`funnel_stage` 投影、`owner_person_id` 投影、`stage_entered_at`、`deleted_at` 软删）与采集原始报文 | `funnel_stage` 与 `owner_person_id` 为投影列，禁止业务直写（`trg_inquiry_projection_guard`） |
| 漏斗事件 `funnel_event` | 不可变阶段事件（from_stage/to_stage、trigger_type、操作人、reason、traceId、时间戳） | 唯一阶段事实源；S8 与 `lost` 事件分别驱动赢单率与成交周期口径；仅追加 |
| 归属 `ownership` | 客户/询盘归属唯一权威（`owner_person_id`、`sea` 公海/私海标记、保护期、归属来源、回收记录） | 变更同事务写 `outbox_event` 驱动投影同步 |
| 草稿与触达 `inquiry_draft` / `send_exception` | AI 首响/跟进/报价等草稿（`kind`、正文、审定状态、`sent_at` 实际发送时间）；发件异常记录（`send_exception` 已退役归档保留） | 阶段门 `firstResponse` 证据直接读 `inquiry_draft`（`kind=first_response` 且 `sent_at` 非空） |
| 报价 `quotation` / 报价会签 `quotation_signer` | 报价单（版本链、产品明细、币种、Incoterms、折扣、成本与付款风险、审批状态等）与会签职能人员池配置 | 报价审批业务节点入 `approval_node`（`kind='supervisor'` 或会签节点）；`approved` 为 S5→S6 凭证 |
| 通用审批 `approval_node` / `approval_item` | 业务审批节点（类型、处理人、结论、意见、阈值快照）与统一审批/待办事项（工作台与会签待办聚合） | 报价、规则变更等审批共用节点模型 |
| PI 单据 `pi_record` / PI 会签 `pi_countersign_node` | PI 表单与版本（条款、金额、状态 approved/rejected 等）与四方并行会签节点（finance/legal/product/gm） | PI `approved` 不等于赢单；赢单凭证独立存 `won_pi_record` |
| 赢单凭证 `won_pi_record` | 赢单 PI/合同归档凭证（文件 base64/二进制与元数据，≤5MB、图片/PDF） | 唯一约束 `(org_id, inquiry_id) WHERE deleted_at IS NULL`，赢单提交时 `#savePi` 覆盖写 |
| 样品 `sample_record` | 寄样记录（费用、样品 PI、物流单号、签收与反馈等） | 作为 S6→S7 的 `sample` 前进凭证 |
| 背调报告 `background_report` | 背调报告（渠道方案、证据项、绿黄红评级、红线标记、审核状态 approved/overridden 等） | 阶段门 `diligence` 与触达门 `evaluateOutreach` 的事实源 |
| 分派规则与画像 `assign_rule` / `assign_profile` | 分派匹配规则与人员分派画像（语言、区域、产品线、负载上限等） | 供自动分派与负载均衡；改派/认领写 `ownership` |
| 规则与风控 `compliance_rule` / `compliance_gate` / `risk_gate_config` / `rule_change_request` | 过滤/查重/背调/合规规则参数、跨境合规门禁记录、风控闸门配置与规则变更审批申请 | 规则版本化与试算；非法值回落默认并带告警 |
| 配置快照 `icap_setting` | 键值型系统配置（实库 10 个键，如 `funnel.stage_timeout`、`calendar.week_rule`、`quotation.tier`、`quotation.countersign.*`、`pi.countersign`、`session.idle_timeout_minutes`、`password.policy`、`module.numbering` 等） | 多数业务参数运行时实时读取；库内 `module.numbering` 快照仍为 `V2.2` |
| 工作日历 `work_calendar` | 逐日工作日/节假日/调休标定与工作时段 | 维护入口在 `M6-06` 页内；SLA 计时优先于周规则与内置回落 |
| 人事主数据 `person` / `department` | 公司人事行政主数据（姓名、部门、层级 `class`、上下级等） | **只读引用**，不在本平台维护；层级关系决定严格上级与 scope clamp |
| 用户与权限 `icap_user` / `icap_role` / `icap_user_role` / `icap_user_closure` / `icap_role_permission` / `icap_role_permission_default` | 自建账号（口令哈希、锁定、状态、`super_id` 等）、10 角色、用户-角色多对多、层级闭包表、在线权限矩阵与默认权限矩阵（`signer` 行含于其中） | 权限判定实时读在线表；角色可经 `M5-04` 入池幂等补授 `signer` |
| 会话与口令安全 `icap_session` / `icap_password_history` / `icap_password_reset` / `icap_verify_challenge` | 服务端会话（空闲/绝对超时、吊销）、历史口令哈希（拒绝近 5 次）、密码重置令牌/临时密码记录、验证挑战（二期预留） | 重置与停用即时失效会话；不落明文口令 |
| 工作台与待办 `review_queue` / `workbench_task_config` | 审核/升级队列（`escalate_leader`、`escalate_admin` 等队列类型）与工作台任务定义配置 | 支撑 `M1` 三视角工作台与 `M9-04` 任务定义配置（见《工作台任务定义说明》归档文档） |
| 采集与跨境摆渡 `collection_source` / `ferry_task` / `sg_review_staging` | 数据源接入配置（健康度、限流、场景 `inquiry_collect` 等）、跨境摆渡任务状态机（租约、attempt、DLQ）与新加坡采集审核暂存 | 权威状态在广州主库；摆渡失败重试入 DLQ |
| 审批会签与事件委托 `event_delegation` | 审批/会签委托记录（原独立「事件委托」菜单已并入 `M6-09` 台账） | 仅做处理权委托留痕，不绕过服务端权限判定 |
| 合规同意 `consent_record` | 营销许可、触达同意与退订记录 | 出站营销/触达合规校验 |
| Agent 治理 `agent_audit_event` / `agent_policy` / `agent_model_config` / `agent_review_log` / `advisory` | Agent 全链路审计、三态护栏策略、模型选择配置、人工复核记录与建议卡 | 建议卡采纳后才生成正式业务动作；全程 traceId 可回放 |
| 知识库 `knowledge_entry` / `knowledge_reference` / `knowledge_verification` | 知识条目（类型、多语言内容、证据等级、有效期、版本）、引用关系与验证记录 | `M7` 唯一知识主数据；报价/话术引用不复制原文 |
| 飞书与异步 `feishu_event` / `outbox_event` | 飞书入站/出站事件幂等与审计、事务性发件箱 | 先同事务写 outbox，再由 relay 投递队列/外部渠道 |
| BI 数据集与快照 `data_snapshot` / `external_bi_dataset`（物化视图 `mv_funnel_stage`） | 看板数据快照、外部 BI 导入数据集与漏斗阶段物化视图 | 支撑 `M4` 经营看板与 `M4-07` 资料导入 |
| 元数据 `icap_schema_migrations` | 数据库 migration 执行记录（93 条） | 版本追溯，不含业务逻辑 |

## 8.4 Agent 与人机协同边界矩阵

| Agent         | 自动执行范围        | 人工决策点（强制）                                                                                  |
| ------------- | ------------- | ------------------------------------------------------------------------------------------ |
| 三道关 Agent     | 过滤/识别/查重高置信结论 | 低置信复核、疑似重复仲裁、拦截申诉                                                                          |
| 画像/背调 Agent   | 公开数据采集、快调报告生成 | 报告审核"确认可开发"、红线处置、改判                                                                        |
| 分派匹配 Agent    | 匹配分与理由输出      | 规则兜底优先；改派/认领由人执行                                                                           |
| 首响/跟进草稿 Agent | 草稿生成、SOP 到期任务 | 审定发送（100%）、承诺类内容强制审定                                                                       |
| 报价/PI Agent   | 草稿与要素补全       | 审批流（折扣/金额/付款风险）+ 会签（财务必签/产品非标加签）、版本锁定；**缺成本项禁止生成/补全任何价格与税率数字（出"待核价"标记）**；反倾销/制裁命中或税表过期一律转人工 |
| 谈判助手 Agent    | 建议与话术         | 底线护栏系统强制；对外承诺由人发出                                                                          |
| 洞察/预警 Agent   | 报告与建议卡生成      | 建议采纳确认后才生成任务                                                                               |

# 九、指标体系

| 类别 | 核心指标 |
| --- | --- |
| 获客 | 各渠道线索量、有效率、CAC、三道关拦截率、查重合并率 |
| 转化 | 首响时长与达标率（口径见 9.1）、询盘→报价率、报价→赢单率、寄样转化率、成交周期（止于 S8 赢单）、各阶段转化率与停留时长 |
| 跟进 | 跟进覆盖率（目标口径见 9.1）、跟进任务到期执行率、SLA 达标率（按 `M6-06` 工作日历计时） |
| 漏斗健康 | 阶段自动更新率、停滞黄/红预警数、跳级/回退留痕率、输单原因分布、赢单率（人/组/渠道/国别） |
| 风控 | 背调覆盖率、红线拦截数、高风险付款审批率、欺诈拦截数、制裁筛查覆盖率 |
| 资产 | 客户入库率、撞单拦截数、公海流转率、回收率、离职交接完整率 |
| AI 质量 | 识别准确率/召回率、分级人工一致率、回复事实准确率、人工修改率、接管率 |
| 知识治理 | 知识验证覆盖率、过期知识引用数（应为 0）、承诺类输出引用溯源率（100%）、检索命中率 |
| 安全 | 高危动作前置拦截率、拦截/放行留痕率、注入识别率、越权访问拦截数（全部 403）、回滚成功率 |
| 身份与权限 | 无身份可访问业务接口数（应为 0）、权限矩阵变更留痕率、密码重置审计覆盖率（100%）、临时密码明文留存数（应为 0） |
| 飞书集成 | 通知送达率、事件幂等去重率（重复入库应为 0）、出站 PII 全文出域事件数（应为 0）、飞书降级回落成功率 |
| 规则治理 | 规则变更前后结论变化可解释率（100%）、决策留痕可回放率（100%）、非法配置回落带告警率（100%） |
| 跨境 | 摆渡端到端延迟、DLQ 积压数、出境清单覆盖率（100%）、出境 PII 事件数（应为 0） |
| 交付与合规 | PIA 完成状态（真实数据出境前必须出具）、出境法定路径确定状态、等保定级自评完成状态、长周期外部依赖按期就绪率（见 11.1） |

## 9.1 指标口径与计算来源

> 原则：**不虚构事实表、不另建重复触达账**。下表「事实来源」列全部为实库 57 张真实表（已核验存在）。区分「已落地看板口径」与「依赖规划中功能的目标口径」：`M4-04` 等看板已落地首响达标、赢单率、成交周期等指标；标注为「目标口径」的指标依赖规划中功能点（如 `M3-04-04`、`M3-04-06`、`M3-07-05`）完整落地后达到全量定义。

| 指标 | 计算口径 | 事实来源（真实表） | 落地说明 |
| --- | --- | --- | --- |
| 首响时长 / 达标率 | 从有效询盘入库时刻到首次「正式首响实际发出」（`inquiry_draft.kind='first_response'` 且 `sent_at` 非空）的工作小时数；渠道自动确认回执、系统通知不计；阈值与暂停按阶段超时规则与工作日历计算 | `inquiry` + `inquiry_draft` + `work_calendar` + `icap_setting` | 已落地（`M4-04-02`、`M4-04-06` 首响达标与工作小时分布） |
| 3 次跟进覆盖率（目标口径） | 分母 = 统计期内进入 S4 及以后的有效询盘；分子 = 按 SOP 节奏各档均有 ≥1 条已发送针对性跟进（`sent_at` 非空）的询盘数；仅生成草稿未发送不计，空洞催问不计 | `inquiry` + `funnel_event` + `inquiry_draft` | 完整自动节奏依赖规划中的 `M3-04-04` 跟进标准流程引擎与 `M3-04-06` 沟通质检；当前按已发送草稿事实统计 |
| 报价→赢单率 | 分母 = 统计期内已有报价单（或已批准/已发送报价）的去重询盘数；分子 = 其中推进到 `S8`（赢单）的询盘数；**统一按询盘口径，无订单表** | `quotation` + `inquiry`（或 `funnel_event` `to_stage='S8'`） | 已落地（`M4-04` 报价与赢单相关统计卡） |
| 成交周期（止于 S8 置位） | 有效询盘入库 → 首次进入 `S8` 事件时刻的工作日数（中位数 + P90，避免均值长尾失真） | `inquiry` + `funnel_event` + `work_calendar` | 已落地（`M4-04-07` 成交周期趋势、`M4-04-12` 明细） |
| SLA 达标率 | 各阶段/子阶段按 `funnel.stage_timeout` 当前生效阈值（含 `M6-06` 默认规则），以 `stage_entered_at` 与阶段退出事件时刻之差换算工作小时/工作日判定；S8 无时限不计；回退保留分段记录 | `inquiry`（`stage_entered_at`）+ `funnel_event` + `work_calendar` + `icap_setting` | 已落地（工作台超时与 `M4-02` 漏斗健康） |
| 赢单率（人/组/渠道/国别） | 分母 = 赢单数（进入 `S8`）+ **带非空 `reason` 的 `to_stage='lost'` 输单事件数**（代码 `lost_reviewed` 口径）；分子 = 赢单数。**凡带非空 reason 的输单即计入分母，代码无独立「主管复核通过才入分母」状态**；无归属公海线索单列统计 | `funnel_event` + `inquiry` + `ownership` | 已落地（`M4-04-02`、`M4-04-04` 人员赢单率排行）；独立预警页 `M3-07-05` 规划中 |
| 输单原因分布 | 统计期内 `to_stage='lost'` 事件按 `reason`（原因码/说明）分组计数；S8 自动输单被禁（409 `LOST_NOT_ALLOWED`）保证赢单后不误标 | `funnel_event` | 已落地（`M4` 输单分析维度） |
| 知识验证覆盖率 / 命中率 | 覆盖率 = 已验证且生效条目 / 全部生效条目（按类型分列）；命中率 = RAG 检索被引用且被人工采纳条目数 / 承诺类生成次数；过期引用数应为 0 | `knowledge_entry` + `knowledge_reference` + `knowledge_verification` | 知识门控统计 |
| 范围口径（成交后事项） | 本平台指标**止于 S8 赢单置位**（PI 凭证归档与 `funnel_event` S8 事件落库）；定金到账率、回款周期、账期逾期、坏账与出运执行均属 ERP/财务口径，不在本平台指标体系内，亦不预留业务表字段 | — | 与 4.3.3 流程终点一致 |

# 十、迭代路线图（历史阶段规划与当前实现对照）

> **当前实现现状说明（V3.0 事实源口径）**：V1.4 制定的 P1.0–P3 分阶段建设计划中，绝大多数主体功能已在当前代码与实库中落地（11 模块 64 页中 59 页为 `ready`，228 个三级功能点中 215 个为 `ready`；实库 93 个 migration、57 表、10 角色、85 能力点、39 控制器/261 路由）。尚未实现的菜单项已明确标为 `planned`（5 个页面 + 13 个三级功能点，完整清单见第 5 章与第 6 章对应页），另有「跟进标准流程引擎」（`M3-04-04`）与「沟通质检」（`M3-04-06`）等功能点尚待正式化（SOP 演示层已有本地 Mock 原型，见 6.12）。下表保留历史阶段划分与验收目标作为演进路线参考，**实际交付状态一律以第 6 章 `status` 与代码为准**。

| 阶段 | 原计划周期 | 原定范围重点 | 历史里程碑验收标准 | V3.0 实现对照 |
| --- | --- | --- | --- | --- |
| P1.0 | 8 周（含缓冲） | 数据底座与迁移、登录与认证防护、RBAC 权限判定式、工作日历与 SLA 内核、采集与三道关、漏斗事件溯源与投影保护、规则基线、工作台最小集、主数据、摆渡与 DB 自检 | 未登录不可访问业务接口；权限判定式单测通过；跨节假日 SLA 准确；漏斗 100% 由事件投影产生；归属唯一源生效 | **已落地并持续增强**：57 表、`ownership` 权威、`trg_inquiry_projection_guard` 触发器、`M9-06` 数据库自检、`M6-06` 页内工作日历均已上线 |
| P1.1 | 8 周（含缓冲） | 快速背调与合规筛查、首响与知识门控、结构化报价与分级审批、知识库最小集与 RAG、基础 BI 看板、风控与安全护栏、飞书应用与通知/临时密码直发、外贸工具箱首批 | 撞单受控、首响达标按工作日历、高危动作拦截留痕、承诺类引用已验证知识、工具箱本地计算、飞书通知可达 | **主体已落地**：`M3-03`、`M3-05`、`M7-01`–`M7-03`、`M4-01`–`M4-04`、`M9-05`、`M11-01`–`M11-03`、`M8-01`–`M8-07` 均 `ready` |
| P2 | 10–12 周 | 跟进 SOP 与沟通质检、PI 起草与四方会签、谈判与汇率/利润测算、赢单/输单门禁与档案移交、寄样全流程、深度背调、洞察/预警/报告、360° 视图、OAuth 与卡片审批 | 赢单无凭证不得置位（服务端已强制 PI 必传与报价凭证门）、样品与寄样记录关联、看板多维统计可用 | **大部分已落地，部分演进或规划中**：PI 会签（`pi_record`/`pi_countersign_node`）、赢单 PI 强制归档（`won_pi_record`）、寄样（`M3-06`）已上线；`M4-05` 市场洞察、`M11-04` 扫码登录、`M3-04-04`/`M3-04-06` 仍 `planned`；报价审批已收敛为单 `supervisor` 节点 + 职能会签，PI 会签统一四方并行（原「财务/法务/技术会签挂报价」演进为 PI 四方会签） |
| P3 | 8–12 周 | 深度质检、存量复检、沉睡唤醒与公海分级深化、ERP/CRM 集成深化、私有化加固与合规复评、飞书原生审批/Wiki 深度集成 | 转化率提升目标、洞察建议采纳可度量、审计可导出、合规复评报告归档 | **持续演进期**：SOP 22 项改进当前以纯前端本地 Mock 演示推进（6.12）；`M8-08`–`M8-10` 工具扩展页与 `M4-05` 等 `planned` 项待后续排期 |

历史立项工作量估算快照（按 7.5 FTE 估算，含 20% 联调与缺陷缓冲；**仅作立项测算留档，不代表剩余待开发工作量**）：

| 阶段    | 主要工作量构成（人日）                                                                                                                                                        | 合计           | 日历周期（7.5 FTE）                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ | ----------------------------- |
| P1.0  | 数据底座与迁移 60 · 身份/权限判定式与单测矩阵 55 · 工作日历与 SLA 内核 30 · 采集与三道关（含渠道适配）95 · 漏斗事件溯源+投影+对账 45 · 工作台与前端骨架 70 · 主数据/用户管理 40 · 摆渡与 DB 自检 45 · 联调/QA/文档 60                       | ≈505         | 8 周                           |
| P1.1  | 背调与合规筛查（含名单源对接）80 · 首响与发件权限 45 · 报价单+审批流+成本链 90 · 知识库与 RAG 门控 95 · 风控闸门与安全护栏 75 · 基础看板（9.1 口径）55 · 飞书集成与通知 40 · **外贸工具箱首批 25** · 规则补齐 25 · 合规文档与联调/QA 70                            | ≈600         | 8 周                           |
| P1 小计 | —                                                                                                                                                                  | **≈1105 人日** | **≈16 周（含 2 周并行缓冲即 14–16 周）** |
| P2    | 报价深化/PI/谈判/利润 120 · 赢单/输单门禁与 ERP 移交 70 · 寄样全流程 70 · 跟进 SOP 与质检前置 60 · 洞察/预警/报告 90 · 360° 与联系方式验证 60 · 飞书 OAuth/卡片审批/材料回流 90 · 知识维护与三库 70 · **外贸工具箱扩展 45** · MFA/OTP 40 · 联调/QA 80 | ≈795         | 10–12 周                       |
| P3    | 复检/沉睡唤醒/公海分级 60 · 集成深化 80 · 私有化与安运看板 70 · 合规复评与整改 50 · 飞书深度集成（按需）60 · 知识健康度 30                                                                                     | ≈350         | 8–12 周                        |

# 十一、风险、开放问题与外部依赖

| 风险/问题 | 影响 | 对策 |
| --- | --- | --- |
| 平台 API 限制与封号 | 采集中断、通道信誉受损 | 优先官方 API + 频率控制 + 多通道冗余；公开页受限渲染 + 第三方数据商补结构化；邮箱 SPF/DKIM/DMARC 与预热 |
| 海关/资信数据覆盖不均 | 背调结论偏差 | 背调报告明示覆盖范围与置信度；多源交叉验证；「未查到」不等于「无风险」 |
| AI 回复错误承诺（价格/交期/认证） | 商业与法律风险 | `M7` 知识证据门控 + 承诺类强制人工审定（100% 草稿审定）+ 谈判底线护栏 + 缺成本「待核价」禁数规则 |
| 知识过期/失效（价格/认证） | 错误承诺、合规风险 | `M7-04` 维护与时效管理 + 到期自动失效 + 复检提示；过期知识引用数应为 0 |
| 数据跨境与隐私合规 | 法律风险（广州↔新加坡复制即出境场景） | PIPL/GDPR/PDPA 设计先行；出境仅非个人检索键；传输 TLS 与存储加密；`M9-07` 跨境合规门禁与出境清单审计 ≥2 年；PIA 前置 |
| 业务员抵触（担心被监控/替代） | 落地失败 | 定位助手；统计用于辅助管理而非自动处罚；质检边界与管理层书面共识；正向激励 |
| 提示词注入诱导越权执行 | Agent 被劫持执行危险动作 | 入站清洗（检测工具 `M8-06`）+ 执行前系统级拦截 + 权限三态（`M9-05` 安全护栏） |
| 被投毒的技能/MCP | 供应链攻击、数据外泄 | 安装前静态 + 动态检测、白/黑名单、AI 安全网关 Tool 级管控 |
| Agent 误删业务数据 | 资产损失、不可逆 | 软删除（`deleted_at`）+ 批量阈值审批 + 事件溯源（`funnel_event` 仅追加由触发器保护）；赢单/报价凭证版本留痕 |
| 凭据/客户 PII 随上下文外泄 | 泄露与合规风险 | 进上下文前本地 DLP（检测工具 `M8-07`）+ 凭据占位符使用点解密 + 默认不出网 |
| 投影列被直写或漂移 | 漏斗与归属看板失真 | `funnel_stage`/`owner_person_id` 投影列触发器写保护 + 事件重投影（`reproject()`）+ 归属走 `ownership` 单点变更 |
| 规则参数误配 | 误合并/误分派/错误拦截 | 参数实时读取但带类型与范围校验，非法值回落默认并输出告警（warnings）；规则变更走审批与审计 |
| 样品成本失控 | 免费样滥用、运费损失 | 寄样审批与费用记录（`sample_record`）；样品费用政策矩阵完整版对应规划中的 `M3-06-03` |
| 报价有效期与汇率波动 | 过期报价被接受、利润侵蚀 | 有效期提示与重报版本链（`quotation` 版本化）；已批准版本锁定；工具箱报价版本对比（`M8-03`）辅助核对 |
| 把权限演示桩当正式赢单接口 | 外部集成误判赢单成功 | 文档显式声明 `POST /system/won-confirm` 只返回 `{ok:true}` 演示桩；正式赢单只认 `POST /won/confirm` 与 `funnel_event` S8 记录 |
| SOP Mock 演示数据被误当真实业务 | 评审或培训误解数据已落库 | 演示数据只存浏览器 localStorage `icap_sop_demo_v1`、界面明确标注演示插槽，支持一键重置；正式落库另行立项 |
| 权限表配置漂移 | 角色越权或审批无人可派 | `M9-03` 权限设置支持恢复默认矩阵（`icap_role_permission_default`）；`M9-06` 数据库自检与 CI 权限对账脚本（`cap_recon`） |
| DB 依赖不可用 | 登录与授权不可用 | 启动自检 + 登录页明确降级提示；绝不静默回退无身份模式 |
| 飞书 API 限流/权限审批/触达边界 | 通知延迟、临时密码直发失败 | 最小权限分批申请；频率控制 + 多通道降级；机器人仅同租户可私聊，未绑定人员走受控兜底（`M11-03`） |
| 飞书侧动作绕过 ICAP 权限 | 越权审批/数据外泄 | 飞书=渠道非事实源：回调与入站消息一律映射 ICAP 身份并经服务端 RBAC 判定；出站仅摘要 + 回链 |
| 层级闭包错配 | 越权或主管漏看 | 层级闭包（`icap_user_closure`）环保护与单测覆盖；可见范围仅后端计算；越范围 403 入审计 |

## 11.1 长周期外部依赖与交付前置项

| 依赖项 | 周期量级 | 影响面 | 处置口径 |
| --- | --- | --- | --- |
| 阿里云资源开通与跨境网络（新加坡节点/OSS CRR） | 数天 | 境外采集、跨境摆渡（`ferry_task`、`M9-02`） | 提前开通并随环境联调验证 |
| 飞书企业自建应用创建 + 权限审批 | 数天~数周（依企业管理员） | `M11-01`–`M11-03`（通知与临时密码直发） | **P1 类上线阻塞项**：提前申请并确认机器人可见范围；未批时降级邮件 + 站内通知 |
| B2B 平台 API/爬虫授权 | 数周（需商务与账号资质） | 采集台账完整性（`M2-02`、`M9-01`） | 以邮箱 + 官网表单为主，平台侧未就绪时按渠道灰度启用；遵守平台条款与频率限制 |
| 制裁/管制名单库与海关/资信数据源 | 数周（合同 + 开通） | 合规筛查与背调覆盖率（`M3-03`、`M6-04`） | **上线门禁**：至少一家权威制裁名单源可用方可自动红线拦截；未就绪期间以人工名单兜底并明示局限 |
| 反倾销/目的国税则数据 | 数周~数月（覆盖不全） | 报价含税与关税成本准确性（`M3-05`） | 强制人工确认税则与成本，不做静默放行与 AI 编造 |
| 邮件通道（独立 IP 预热、SPF/DKIM/DMARC） | 2~4 周（预热期） | 首响送达率（`M3-04`、`M11` 邮件回落） | 提前启动预热，预热期内限制发送量与频率 |
| 数据出境合规路径判定 | 数月（含备案审查） | 新加坡节点是否可对真实客户数据启用（`M9-07`） | **前置门禁**：未确定前仅用脱敏样本联调 |
| PIA 个人信息保护影响评估 | 数周（法务 + 行政配合） | PIPL 义务与上线合法性 | 真实客户数据出境/处理前必须出具结论，后续做年度复评 |
| 等保定级备案与测评 | 数月 | 部署形态与机房要求 | 由管理层确认定级（建议二级自评估/三级待确认）与预算；内网试点不阻塞，对外可达形态须重新定级 |
| ICP 备案 | 数月 | 仅当系统对外公网提供服务时适用 | 当前判定：企业内部使用 + 内网/VPN 准入 → 不适用；若开放外部客户/公网访问立即重新评估 |

## 11.2 开放问题（V3.0 按现行口径重述）

- **职能会签人员池覆盖度**：当前财务/法务/产品会签人取自人员池（`quotation_signer` 与 `M5-04`/`M6-09` 配置），无人时升级兜底顺序为 `sales_manager → gm → owner`（PI 会签 gm 缺位回落 `owner`）。是否接受高层兜底形成集中审批压力？首批各职能专职会签人名单与备份机制由谁确认？
- **前端兼任表单与后端 `concurrentRoles` 对齐**：后端已支持最多 2 个同线更低层级兼任角色，但身份编辑页当前为单选主角色。后续是否在 UI 开放双角色勾选，还是维持「主角色单选 + 后端兼容导入」？
- **`signer` 菜单边界**：当前纯 `signer` 登录后可见 `M1-04` 与 `M10`（账户自助），业务模块通过 `denyRoles` 收口；叠加业务角色后 `signer` 变成附加角色。是否需要在权限说明页向普通业务用户显式提示其兼任会签身份？（运行行为已正确，仅产品提示文案待确认）
- **赢单 Checklist 中 3 项硬编码 `false` 的展示策略**：`paymentTermsConfirmed`/`depositReceived`/`shipmentPlanReady` 在 `WonGatePanel` 恒为未勾但不阻断提交。是否在 UI 上将其改标为「ERP 履约核对提醒（本平台不采集）」以免用户误以为系统漏判？`backgroundCleared` 前端要求无红线而后端阶段门允许 `overridden`，是否保持此差异？
- **赢单 `won:confirm` 授权复核**：实库 `sales_manager` 对 `won:confirm` 无授权行（默认 deny）而 `sales_supervisor` 为 team allow。这是当前业务有意设置（经理不直接点赢单，由主管及以上确认），请业务负责人复核确认。
- **输单「主管复核」文案与代码差异**：菜单 `M3-07-03` 含「主管复核」字样，代码以「非空 reason 的 lost 事件」即计入赢单率分母，无独立复核状态机。是否增补轻量输单复核标记，或修订菜单标题文案？（涉及菜单编号与标题，需走正式变更并同步思维导图/DD/SDD）
- **菜单中历史描述文案清理**：`M3-07-02` 标题「严格上级确认」与 `M3-07-03`「可唤醒」与代码运行语义存在表述差异（见 4.3.3、4.2）。是否在下一次菜单小版本中修订标题文字（编号保持不变）？
- **SOP Mock 后续正式化优先级**：22 项演示改进中哪些优先进入正式后端（如 `M3-04-04` 跟进标准流程引擎、`M3-04-06` 沟通质检）？正式化时必须替换 localStorage 状态机为领域服务与数据库表，不能直接照搬 Mock 存储。
- **库内编号版本快照**：实库 `icap_setting('module.numbering')` 仍为 `V2.2`（0087 写入，自检脚本断言 V2.2/64/228）。后续若升 migration 改为 `V3.0`，需同步更新 `verify.sql` 第 34 节断言；本次仅文档升版刻意不改库。
- **工作日历维护责任与跨时区口径**：法定节假日与调休由行政还是运营年度维护（落点 `M6-06`）？缺失年份回落「周一至周五 09:00–18:00」是否被业务接受？境外团队是否使用独立时区日历？
- **PIA 与出境路径的责任与期限**：法务/外部律所/行政谁负责出具 PIA 结论与出境路径选择？若结论要求安全评估申报（数月周期），境外真实数据联调是否延后？
- **外贸工具箱参数来源**：交期试算（`M8-04`）与 CBM/柜型估算（`M8-05`）所需生产周期基准与商品体积/毛净重参数，由商品主数据维护还是人工输入？未覆盖参数的降级输出（只出「参数缺失」）已在工具约束内，需确认业务提示文案。
- **生产运行环境升级窗口**：Docker Compose 低峰停服窗口（单次 ≤10 分钟）与「核心服务 99.9%」并存是否被管理层接受？境外时区团队可接受的固定停服时段是什么？
- **云数据库 pgvector 支持**：生产 RDS PostgreSQL 16 的 pgvector 扩展版本是否满足 `M7` 检索口径？不满足时回落容器自建 PG 的运维责任归属。
- **首发行业与集成清单**：现有外贸 ERP 的品牌与赢单档案移交接口字段清单？背调数据服务商（中信保/邓白氏/海关数据）选型与预算？公海保护期与认领上限默认参数是否按团队规模微调？

# 十二、附录

## 附录 A：编号权威与勘误说明

1. **唯一编号事实源**：`apps/web/src/nav/menu.ts`。一级模块号取模块数组顺序 `M1..M11`，二级页面码为 `items[].code`，三级功能点码为 `features[].code`。本文第 5、6 章、思维导图 V3.0、SDD V3.0 §3.4 与 DD V3.0「模块与页面索引」「三级功能点」sheet 均由该事实源生成或校验，五者编号集合严格一致。
2. **历史编号不再直接出现在正文**：V1.0–V2.2 各版曾使用不同编号（例如早期把登录页独立编为一级模块、V1.4 时期的报价与系统设置编号、V2.1 时期的会签人独立页与 65 页快照等，具体历史号见文首修订记录与对照表），均属于当时历史事实，**不再按字面套用到 V3.0**。跨版本阅读时只使用文首「编号口径对照」表做模块级换算，页级与功能点级以现行 303 编号表重新定位，不做机械的一一映射猜测。
3. **菜单标题保留的历史用词勘误**：`menu.ts` 中个别功能点标题沿用早期评审用语（如 `M3-07-02`「严格上级确认」、`M3-07-03`「主管复核 · 可唤醒」），本文正文以代码实测语义解释并保留原 `menu.ts` 标题文字，以满足「标题与 menu.ts 零漂移」门禁；后续若业务决定改菜单标题，将一次性同步修改 `menu.ts`、思维导图、SDD、DD 与本 PRD。
4. **SOP 演示层不占编号**：`apps/web/src/demo/sop/` 的 11 个演示面板是挂在既有页面上的插槽（`SopDemoSlot`），在编号体系之外，不占用也不修改任何 `M` 编号。

## 附录 B：术语表

| 术语                 | 释义                                                 |
| ------------------ | -------------------------------------------------- |
| 询盘 / RFQ           | 买家采购询问 / 报价请求（Request for Quotation）               |
| PI / PO            | 形式发票（Proforma Invoice）/ 采购订单（Purchase Order）       |
| MOQ                | 最小起订量                                              |
| Incoterms 2020     | 国际贸易术语解释通则（EXW/FOB/CIF/DDP 等），须附 named place       |
| T/T / L/C          | 电汇 / 信用证；即期 L/C 与远期 L/C 风险不同；UCP600 为跟单信用证统一惯例     |
| D/P / D/A / O/A    | 付款交单 / 承兑交单 / 赊销（风险递增）                             |
| HS Code            | 商品编码，关联税率与监管条件                                     |
| 公海 / 私海            | 未归属线索池（公平分配/认领/回收） / 已归属客户池（保护期跟进）                 |
| 保护期                | 归属后禁止他人抢单的时间窗（新分配/有沟通/有商机/成交分档）                    |
| 撞单                 | 同一客户被多人重复跟进/归属冲突                                   |
| 三道关                | 过滤（去噪）→ 识别（要素+分级）→ 查重（身份归一+询盘去重）                   |
| 首响                 | 漏斗 S5 的正式针对性回复（人工审定发送）；区别于渠道自动确认回执                 |
| SOP / SLA          | 标准作业程序 / 服务等级协议（时限承诺）                              |
| 背调                 | 客户背景调查：主体/经营/贸易/信用/司法/合规/交易身份证据链                   |
| RBAC / RLS         | 基于角色的访问控制 / 行级安全隔离                                 |
| DLP                | 数据防泄漏（进上下文前本地识别与脱敏）                                |
| 三态授权               | allow / ask / deny，执行前系统强制判定                       |
| PIPL / GDPR / PDPA | 中国个人信息保护法 / 欧盟通用数据保护条例 / 新加坡个人数据保护法                |
| OFAC SDN           | 美国财政部海外资产控制办公室特别指定国民名单（制裁筛查源之一）                    |
| CRR                | OSS 跨区复制（Cross-Region Replication），跨境数据摆渡通道        |
| Agent / 人机协同       | 自主执行重复动作的 AI 智能体；关键决策保留给人审定                        |
| traceId / 事件溯源     | 全链路追踪标识 / 以不可变事件序列重建业务状态                           |
| open_id / 企业自建应用   | 飞书用户在本应用内的唯一标识 / 企业自建的飞书应用（机器人身份），仅同租户内可私聊用户       |
| 交互卡片 / 长连接         | 飞书消息内可点击按钮的卡片（回调经服务端判定）/ WebSocket 事件订阅模式，无需公网回调地址 |
| 证据等级 / RAG         | 知识验证状态三级（已验证/待验证/未验证）/ 检索增强生成，承诺类输出仅引用已验证知识        |

# 十三、参考资料

[1] 外贸部部门制度及工作流程（询盘 24h 回复、合同审批、付款方式风险矩阵）

[2] 防控外贸风险：外贸进出口全流程操作实务

[3] 外贸 B2B 客户开发全流程 SOP：搜索、触达、转化

[4] 2026 外贸询盘智能体选型指南：意图识别、知识库、多语言、自动跟进

[5] 海外客户背调主要查什么？8 类信息判断客户是否靠谱

[6] 外贸客户背调实操：真实性、采购能力、信用与付款风险

[7] 深度背调工具推荐（含中国信保"全球查"资信服务）

[8] 什么是公海池？CRM 客户分配机制完整解读

[9] 客户撞单怎么避免？外贸 CRM 归属、共享与交接规则设计

[10] 做外贸，真正的客户流失都是悄无声息的（流失防控与 SOP）

[11] 外贸获客渠道有哪些？8 大主流渠道优劣对比

[12] ICC《Incoterms 2020》；ICC《UCP600》；《个人信息保护法》；EU GDPR；新加坡 PDPA；OFAC SDN 名单

[13] 小满 OKKI：《做外贸如何管好客户？OKKI CRM 客户管理全功能解读》 https://www.xiaoman.cn/article/309.html

[14] 孚盟软件：《怎么高效管理外贸的询盘信息？》 https://www.fumasoft.com/news/2668.html

[15] 孚盟软件：《外贸业务团队怎么管理？》 https://www.fumasoft.com/news/1688.html

[16] 简道云：《CRM 公海客户详解，如何有效管理公海客户？》 https://wap.jiandaoyun.com/nblog/35542/

[17] Cirrus Insight: B2B Sales Follow-Up Statistics (Touches, Timing & Reply Rates) https://www.cirrusinsight.com/blog/sales-follow-up-statistics

[18] AInora: Lead Response Time — Every Study (MIT, HBR, Drift) https://ainora.lt/blog/lead-response-time-statistics-every-study-2026

[19] 纷享销客：《黄金 72 小时法则：数据揭示获取新线索后的最佳跟进时机》 https://www.fxiaoke.com/crm/information-84177.html

[20] 《2026 年外贸询盘智能体选型横评：AI 智能回复询盘与独立站五家服务商横向对比解析》 https://blog.csdn.net/LB967816/article/details/167697128

[21] 《WorkBuddy 企业版安全白皮书》腾讯云 2026-10-29（AI Agent 全链路安全管控体系）

[22] Qoder Harness SDK 运行框架（Agent 生命周期钩子、权限三态、沙箱、人在环、审计）

[23] 同族前序设计：《EOAP_PRD_V1.0》《EMO-AMP_PRD_V2.5》（本项目文件夹）

[24] 飞书开放平台文档（企业自建应用、消息与交互卡片、事件订阅长连接、OAuth 免登）：https://open.feishu.cn/document/

[25] 本项目 V3.0 同批设计交付物：《ICAP系统设计思维导图V3.0》（`docs/ICAP系统设计思维导图V3.0.pos`）、《询盘转化 8 级漏斗 13 泳道流程图 V3.0》（`docs/ICAP_询盘转化8级漏斗_13泳道流程图V3.0.svg` / `.png`）、《ICAP_SDD_V3.0.md》、《ICAP_DD_V3.0.xlsx》、《ICAP_SAD代码结构说明V3.0.md》

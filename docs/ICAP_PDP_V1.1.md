# 外贸询盘转化智能平台 ICAP 项目开发文档（PDP）V1.1

> **Export Inquiry Conversion Agent Platform — Project Development Plan**
>
> 2026年12月 · 依据《ICAP_PRD_V2.2.md》（唯一需求事实源，编制时为 V1.4，2026-12-12 同步至 V1.5，2026-12-22 随编号整理升版至 V2.1，2026-12-25 随术语归一同步至 V2.2）

# 一、文档信息

| 项目   | 内容                                                                                                                        |
| ---- | ------------------------------------------------------------------------------------------------------------------------- |
| 产品名称 | 外贸询盘转化智能平台 ICAP                                                                                                           |
| 文档类型 | 项目开发文档（PDP）——技术架构 + 研发流程 + 安全内建 + 数据模型/数据字典 + 分阶段实施计划                                                                     |
| 文档版本 | V1.1（由 V1.0 升版）                                                                                                          |
| 撰写日期 | 2026-12-07（V1.0）；2026-12-22（V1.1 编号升版）；2026-12-25（同批术语与计数同步，本文版本号不变）                                                                                |
| 升版口径 | **本版只升编号与版本号，不新增/不删减开发条目与数据模型**；Part D/Part E 及附录的正文编号仍为 V1.4/V1.5 口径（历史留痕），阅读时先对照本文开头的「V1.4/V1.5 → V2.1 编号对照表」 |
| 需求基线 | 《ICAP_PRD_V2.2.md》（需求侧原按 **10 模块** / 8 级漏斗 S1–S8 / 9 角色 / 双地域 编制；V2.1 起界面导航事实源为 `apps/web/src/nav/menu.ts`，当前为 **11 个一级模块 / 65 个二级页面 / 229 个三级功能点**，换算见下方对照表） |
| 技术栈  | **全 TypeScript 统一技术栈**：前端 React + TS，后端 NestJS + TS，AI 内核 agent-core 亦为 TS（Qoder Agent SDK TS 运行时）；Node.js 单一运行时贯穿前后端与 AI |
| 数据库  | **PostgreSQL 16.16 + pgvector 0.8.7**，库名 **ICAP_pg**；`person`/`department` 公司系统主数据只读                                      |
| 目标读者 | 研发、架构、测试、运维、产品、外贸业务方                                                                                                      |

## 修订记录

| 版本   | 日期         | 修订内容                                                                                                                                                                                                                                                                                                                                                                                            |
| ---- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1.0 | 2026-12-07 | 依据《ICAP_PRD_V1.4.md》编制：Part A 目标技术架构（技术栈选型、模块与部署单元划分、agent-core 运行时、数据架构、前后端与 API 要点、演进策略、部署拓扑与跨境数据流）；Part B 研发全流程与 CI/CD（单条 TS 流水线、测试金字塔与质量门禁、监控与 SLO、交付节奏）；Part C 安全内建与全流程安全门禁；Part D 数据模型与数据字典（ICAP_pg，37 张自建表 + 2 张人事只读表，逐表字段、约束与值域状态机，RLS 与不可变审计，向量与检索）；Part E 分阶段实施计划（P1.0/P1.1/P2/P3 共 30+ 个工作包，逐条映射 PRD 功能编号，含长周期外部依赖清单与人力口径）；Part F 验收、运行与回滚；附录 A 模块-功能-开发映射总表；附录 B 开工前待确认事项；附录 C 参考资料 |
| V1.0（同步修订） | 2026-12-12 | 需求基线升级至《ICAP_PRD_V1.5.md》并同步本轮 M1 工作台重构：D3.20 `review_queue` 新增 `escalate_leader`/`escalate_admin` 队列与 `submitted_by_user_id`、`ref_type` 扩运维对象并放宽至 varchar(32)（迁移 0039/0040），新登记 `workbench_task_config`；D3.18 新登记 `icap_role_permission_default` 与**能力授予双表同步纪律**；D3.2 新增 `escalation:create` 能力、**`upperRole()` 升级链推导**与 scope 实际枚举（self/team/department/company）；A7 新增工作台升级与采集刷新接口纪律；WP-08 与需求-实现对照表 M1 全段重写；D2 自建表数 37→42（+ 迁移账本） |
| V1.1 | 2026-12-22 | **仅做编号升版（开发条目与数据模型零增删）**：需求基线改引《ICAP_PRD_V2.1.md》；按一级/二级菜单与页面排布顺序重排模块编号（10→11 个一级模块、64 个二级页面、233 个三级功能点），M1-04 外贸工具箱上移为 M8、原 M8/M9/M10 平移为 M9/M10/M11，M6 规则页按导航归位；新增 `migration 0077_module_renumber_v2_1.sql`（表/列注释与存量编号快照重写字段、`icap_setting(key='module.numbering')` 写入 V2.1 快照）；Part D/Part E 正文历史编号一律保留，换算依下方对照表；同步《SDD V2.1》、《思维导图 V2.1.pos》、《数据字典 V2.1.xlsx》、《UTM V2.1》 |
| V1.1（同批同步） | 2026-12-25 | **仅术语与计数同步，本文版本号仍为 V1.1，开发条目与数据模型零增删**：中文用词「丢单」全量归一为「输单」（英文枚举 `lost`、列名、CHECK 约束、接口契约不变，落库见 `migration 0085_term_lost_cn_shudan.sql`）；需求基线改引《ICAP_PRD_V2.2.md》；页面/功能点计数按 `menu.ts` 当前值刷新为 65 页 / 229 功能点（M3-02 分派页行内拆分后三级功能点 5→2）；同批交付改指《SDD V2.2》、《思维导图 V2.2.pos》（版本号不变、原位同步）、《数据字典 V2.2.xlsx》、《13 泳道流程图 V2.2》 |

---

## 编号口径对照（V1.4/V1.5 → V2.1，阅读本文旧编号时必读）

一级模块映射：

| PRD/PDP V1.4/V1.5 | V2.1 | 说明 |
| --- | --- | --- |
| M1 工作台（M1-01/02/03 三工作台 + M1-04 外贸工具箱） | **M1 今日工作台**（只剩 M1-01/02/03）+ **M8 外贸工具箱** | 工具箱上移为独立一级模块；原 M1-04-01…16 十六项小工具收敛为 M8-01~M8-10 十页（每页一个工具） |
| M2 市场询盘 | **M2 市场询盘** | 模块号不变；页面序 list / ledger / sources |
| M3 销售转化（01 背调 / 02 跟单 / 03 报价 / 04 寄样 / 05 赢单输单） | **M3 销售转化**（01 转化漏斗 / 02 分派 / 03 背调 / 04 跟单 / 05 报价 / 06 寄样 / 07 赢单） | 新增漏斗视图与分派两页，原 01~05 整体顺延为 03~07 |
| M4 BI 看板 | **M4 经营看板** | 名称收敛；新增 M4-07 资料导入 |
| M5 信息管理 | **M5 信息管理** | 不变 |
| M6 规则设置 | **M6 规则设置**（9 页） | V2.1 内部页序按导航归位：M6-03 线索等级规则、M6-04 背调规则、M6-05 分派规则、M6-06 超时规则；原「事件委托」页 0071 起并入审批会签台账并从菜单摘除；**2026-12-26 起（migration 0087）取消 M6-07 工作日历独立页、并入 M6-06 超时规则页内**（M6-06-01 节假日标定、M6-06-02 每周工作日、M6-06-05 工作日历列表），原 M6-08/09/10 风控设置 / 境外审核规则 / 审批会签规则顺延为 **M6-07 / M6-08 / M6-09** |
| M7 知识库 | **M7 知识库** | 不变 |
| M8 系统设置 | **M9 系统设置** | 整体平移（11 页）；新增 M9-10 模型选择配置、M9-11 会签人登记 |
| M9 登录页（01 账号-密码 / 02 角色化跳转首页 / 03 弱口令 / 04 密码重置与找回） | **M10 账户与安全**（M10-01 修改登录名 / M10-02 密码修改）+ **M9-08 角色化跳转首页** + **M9-09 登录防护与会话** + **M11-03 临时密码直发** | 登录页不再作为一级模块，能力按职责分拆到四处；弱口令提示保留在 M10-02-01 改密表单内校验 |
| M10 飞书集成 | **M11 飞书集成** | 平移至末位 |

使用规则：① 本文正文（尤其 Part D 逐表字段注释、Part E 工作包映射、附录 A 模块-功能-开发映射总表）的 `Mx-yy-zz` 均为 V1.4/V1.5 历史编号，按上表换算后才能与界面页头说明、功能点编号条对得上；② 架构决策、数据模型字段、工作包范围与验收口径仍以历史编号当时所述为准，V2.1 只改编号不改语义；③ 权威页面/功能点清单查《SDD V2.2》§3.4 或《数据字典 V2.2.xlsx》「三级功能点」sheet；库内 V2.1 编号快照见 `icap_setting(key='module.numbering')`（migration 0077，历史快照）。④ **本改动直接引起的编号变化例外（优先于①）**：正文中「工作日历」的维护落点一律按现行 **M6-06 超时规则页内**理解，「发件权限」落点一律按现行 **M6-09 审批会签规则台账「越归属发件例外审批」事项（`send.override`）**理解（`send_perm` 仅作 `rule_prompt.rule_type` 枚举保留）。

---

# Part A — 目标技术架构（全 TS 统一 · 简洁够用）

## A0. 决策摘要

| 维度    | 决策                                                                                                                  | 折衷理由                                                                                                                                                                     |
| ----- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 语言    | **默认收敛到 TypeScript（Node.js 运行时）**                                                                                   | 前后端统一技术栈，一份类型贯通前端/后端/AI 编排/契约；I/O 与编排密集契合 Node；100并发，日均 5000+ 消息单实例足够。AI 编排由 Qoder Agent SDK TS 运行时 + API 模型 + pgvector 承载；本地模型推理/ML 建模/重度 NLP 等计算需求按 A8 以 Python 旁路服务演进 |
| 部署形态  | **业务 = 1 个 NestJS 模块化单体（icap-api）；AI = 1 个 TS agent-core；外加 API 网关 + 新加坡 crawler-worker**                           | 可独立部署单元 3~4 个且**全部容器化（Docker Compose，不引入 K8s）**；本地一键起全栈；CI 单条 TS 主流水线；演进性靠"模块边界 = 未来服务边界"预留；**升级允许分钟级停服窗口（内部使用，不追求热切换）**                                                 |
| 一致性   | 重一致场景（报价→PI→赢单门禁、归属写入）走**单体本地 ACID 事务 + 幂等键 + Outbox**                                                              | 单库本地事务比跨服务分布式事务更稳；漏斗状态机以 FunnelEvent 事件溯源 + 投影读模型保证 M1/M2/M4 口径一致                                                                                                        |
| AI 地位 | **TS agent-core 独立服务 + 独立扩缩**，基于 **Qoder Agent SDK（TS）** 运行底座                                                       | 项目重点是 AI，抬到一等：迭代/扩缩不受业务单体发布牵制；SDK 提供规划/工具/子 Agent/权限三态/Hooks/会话/记忆，自研收敛为 RAG 证据门控/DLP/Eval/外贸工具/规则 prompt 引擎                                                             |
| 治理    | **Docker Compose + Nginx/OpenResty + OpenTelemetry**                                                                | 服务发现 = compose 服务名 + 容器网络；配置 = `.env`/compose secrets；熔断限流 = 反代 + 库；链路 = OTel（TS 全栈统一）                                                                                   |
| 身份    | **ICAP 自建 icap_user 认证（M9）+ 9 角色 RBAC + super_id 闭包**；person/department 只读引用                                        | PRD V1.4 身份数据边界：人事主数据不由本系统维护；口令/会话/重置全部落 ICAP 自建表；P2 接入飞书 OAuth（M10-04）后自管口令退役                                                                                           |
| 知识库   | **M7 独立模块 = 唯一知识主数据**（`knowledge` 模块 + agent-core RAG 检索服务 + pgvector）                                              | 知识必须有唯一责任模块，避免"处处被引用、无人负责生产"：商品/认证/FAQ/话术/价值点/条款模板统一沉淀；**证据三级门控（已验证/待验证/未验证）+ 有效期失效 + 引用溯源**；M3 **引用不复制**避免多副本漂移；飞书 Wiki 为外部源，入库默认"未验证"                                  |
| 使用范围  | **企业内部使用，不对外经营**                                                                                                    | 无公开注册/公开分享；内部单组织（org_id=1）行级隔离；管理端仅企业内网/VPN 可达                                                                                                                           |
| 部署地域  | **阿里云广州（主·数据驻留）+ 新加坡（跨境采集节点）**                                                                                      | 境外社媒/客户官网/境外邮箱与 WhatsApp 在新加坡就近采集与预筛（过滤/识别/域内查重/PII 合规），脱敏最小化后经 OSS CRR 摆渡 + HTTPS 回调回传广州，回广州后与境内渠道走同一套采集入库流程（使用者无感）；境内数据不出境（见 A9）                                                                                    |
| 数据库   | **开发 = 本地 PostgreSQL 16.16 + pgvector 0.8.7（库 ICAP_pg）；生产 = 阿里云 RDS PostgreSQL 16 + pgvector（同库名同迁移，不把有状态数据库塞进容器）** | 开发期直接使用已启动实例；业务 + JSONB 画像 + 向量 + 全文一库多能；起步省独立 ES；RLS 行级隔离；生产用 RDS 换取自动备份与时间点恢复（扩展版本可用性见附录 B-23）                                                                         |

## A1. 架构总览

![ICAP 总体技术架构（飞书画板渲染）](assets/架构图_ICAP_PDP_V1.0_A1.jpg)

> 总体架构图在线画板（飞书文档）：https://gcnxf151rzay.feishu.cn/docx/EPRGdMHb4o86CsxC93NcLNo7nkd

```
[① 客户端层]  Web 工作台(React 18 + TS, M1 三视角) · 响应式移动端 · 飞书客户端(M10 通知/卡片/OAuth)
     │  HTTPS / WSS · 会话 Cookie(HttpOnly + SameSite=Lax)
[② 接入/治理网关]  API 网关(TLS1.2+/限流熔断/会话鉴权前置/路由/WAF) · 🛡 AI 安全网关(模型/MCP 出站统一管控/注入检测/Tool 级管控/技能准入)
     │  鉴权 → 能力判定 → 可见范围解析 → 业务处理
[③ 业务主干 · icap-api — NestJS 模块化单体(TS)]  单一部署单元，按 M1–M10 划模块（边界=未来可拆服务）
     M1 工作台 · M2 市场询盘 · M3 销售转化 · M4 BI 看板 · M5 信息管理 · M6 规则设置 · **M7 知识库** · M8 系统设置 · M9 登录页 · M10 飞书集成
     横切：RBAC 9 角色 · super_id 闭包 | 漏斗状态机 S1–S8(事件溯源) | Outbox + 幂等 | 字段级脱敏 | 审计埋点
     │  进程内/HTTP 契约(强类型 DTO) · 异步结果走事件回投
[④ AI 内核 · agent-core(TS, Qoder Agent SDK 运行底座)]  12 类业务 Agent + **M7 知识库 RAG 检索服务(证据三级门控/引用溯源)** + DLP + 三态授权 Hooks + Model Router + Eval — 独立扩缩
     │  SQL · 向量检索 · 缓存 · 对象读写
[⑤ 数据层(广州驻留)]  ICAP_pg(生产=RDS PostgreSQL 16 + pgvector HNSW／开发=本地实例；person/department 只读 + icap_* 自建 + RLS) · Redis(会话/限流/幂等/BullMQ) · OSS(附件/快照/CRR 摆渡)
     │  指标 · 日志 · 链路(LLM/护栏专项埋点)
[⑥ 可观测/安全运营]  OpenTelemetry · Prometheus + Grafana · 统一审计中心(≥2 年可导出) · KMS/凭据占位符托管/轮转
     │
[⑦ 云运行时 · 双地域]  阿里云广州(主：ECS+Docker Compose 跑 icap-api/agent-core/web · RDS=ICAP_pg 主库) ↔ 新加坡(辅：ECS+Docker 跑 crawler-worker Node+Playwright 境外采集)
                        跨境：OSS CRR 摆渡 + HTTPS 回调（仅非个人检索键出境，PII 留广州）
🛡 贯穿竖条：M9 身份与权限（登录定身份·角色定能力·层级定可见·归属定客户·后端为准） / M8-06 安全护栏四道防线（事前识别·事中拦截·事后恢复·全程留痕） / M7 知识治理（证据三级门控·过期失效·引用溯源·M3 引用不复制）
```

**设计原则：** ①前后端 + AI 同 TS，一份类型贯通；②先模块化单体、按边界演进，不为微服务而微服务；③AI 独立成服务并单独扩缩；④合规/安全门禁（**M7 知识证据门控**/RBAC 脱敏/M8-06 护栏/审计）作为横切能力在网关 + 单体拦截器 + agent-core Hooks 三处统一实现；⑤安全为架构级内建——执行前系统强制拦截、全链路覆盖、默认即安全、策略不可绕过；⑥行级 RLS 从起步贯穿（内部单组织隔离）；⑦双地域部署，广州 = 业务主干与数据驻留，新加坡 = 跨境采集，出境数据脱敏最小化；⑧**知识单一事实源**——M7 为唯一知识主数据，M3 只引用不复制，飞书 Wiki 等外部源入库默认"未验证"。

## A2. 技术栈选型总表

| 层        | 选型                                                                                                            | 理由/备选                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 前端框架     | **React 18 + TypeScript + Vite**                                                                              | 与后端同语言；三视角工作台组件化；备选 Next.js（需 SSR 时）                              |
| 前后端类型共享  | **tRPC**（内部 API 强类型）+ OpenAPI 3 生成 SDK（对外/三方）                                                                 | 一份类型前后端通吃；monorepo 共享 `packages/contracts`                        |
| 状态/数据    | Zustand + TanStack Query                                                                                      | 轻量；服务端缓存/重试/失效                                                    |
| 组件/图表    | Ant Design 5 + ECharts                                                                                        | 企业后台组件与 BI 看板图表（M4）                                               |
| 实时通信     | WebSocket（队列变化/SLA 倒计时/预警）；SSE 降级                                                                             | NestJS Gateway 原生支持                                               |
| 移动端      | **响应式 Web 优先**（核心工作台/审批/预警移动可用）                                                                               | PRD 第七章移动端要求；跨端框架后置到需要时                                           |
| 业务后端     | **NestJS（TS）模块化单体 icap-api**                                                                                  | Decorators/DI/Guard/Interceptor 做企业分层与横切；起步一个部署单元                 |
| ORM/事务   | **Prisma**（+ 原生 SQL 承载 pgvector/RLS/复杂约束）                                                                     | 显式事务、迁移、类型安全；一致性靠 schema 约束 + 幂等 + Outbox                         |
| AI 服务    | **TypeScript agent-core（NestJS/Fastify 独立服务）**                                                                | 全 TS 统一；独立扩缩；默认不引入 Python，本地模型/ML 计算需求按 A8 加 Python 计算旁路（契约不变）    |
| Agent 框架 | **Qoder Agent SDK（TS 运行时）**：规划/工具(内置+自定义+MCP)/子 Agent/权限模式+审批回调(canUseTool)+Hooks+中断/会话持久化+checkpoint/记忆/模型选择 | 自研仅 RAG 证据门控/DLP(挂 Hooks)/Eval/外贸业务工具/规则 prompt 引擎/合规路由降级（见 A5）   |
| 策略/权限即代码 | **OPA/Cedar**（护栏 allow/ask/deny，策略不可绕过）                                                                       | 决策日志写审计；TS 客户端；M8-06                                              |
| 沙箱执行     | 容器隔离 / gVisor；进程组回收                                                                                           | 高危命令/写操作收敛授权边界                                                    |
| DLP      | **TS 本地 DLP 引擎**（正则 + 熵 + 有效性；占位符 + 使用点解密、不出网）                                                                | 进上下文前拦截；挂 SDK Hooks；M8-06                                         |
| 消息/事件    | **BullMQ（Redis）**：延迟消息驱动 72h/1w/2w/1m 跟进、重试、DLQ                                                               | 契合 Node 单运行时；规模上来再评估 RocketMQ                                     |
| 关系数据库    | **PostgreSQL 16.16（本地已启动）+ pgvector 0.8.7（HNSW）**，库 **ICAP_pg**                                               | 业务 + JSONB 画像 + 向量 + 全文(tsvector) 一库多能；RLS 行级隔离；生产可迁阿里云 RDS PG 16 |
| 向量检索     | **pgvector（HNSW，余弦距离）** 百万级                                                                                   | 承载 **M7 知识库 RAG 索引**（多语言条目）+ 询盘语义去重；千万级再评估 Milvus/DashVector      |
| 缓存/会话/锁  | **Redis**                                                                                                     | 会话单点、限流、幂等、分布式锁（防重复分派/发信）、BullMQ 队列                               |
| 全文/行为检索  | 起步 **PG tsvector + pg_trgm**；量大再引 OpenSearch/ES                                                               | 渐进引入，避免过早堆中间件                                                     |
| 分析       | 起步 **PG 聚合 + 物化视图**（M4 看板）；量大再引 ClickHouse                                                                    | 够用即可                                                              |
| 对象存储     | **阿里云 OSS**（附件/单证/名片/背调快照/任务快照）+ CDN                                                                          | 冷热分层、私有签名；支撑回滚与跨境摆渡                                               |
| AI/LLM   | 通义千问/百炼 + 可插拔多模型路由（OpenAI 兼容）；出站经 AI 安全网关                                                                     | Model Router 统一 token 计量与降级；按地域路由（海外经新加坡、境内经广州）                   |
| IaC/部署   | **Docker Compose + 部署/回滚脚本（阿里云 ECS）**                                                                         | 镜像推 ACR；一条 `docker compose up -d` 起停；升级=低峰停服分钟级（见 B1/F3）          |
| 镜像/制品    | **GitHub Actions 构建 → 推送 ACR**（生产节点就近拉取）+ 镜像扫描 + SBOM                                                         | 境内节点从 GHCR 拉取不稳定，故制品仓落 ACR；供应链安全                                  |
| CI       | **GitHub Actions（单条 TS 主流水线，PR required checks 即门禁）**                                                         | 流水线定义在 `.github/workflows`，见 Part B                               |
| 可观测      | Prometheus + Grafana + **OpenTelemetry**（TS 全栈统一）+ 日志（SLS/ELK）                                                | 三信号 + LLM/护栏专项埋点                                                  |
| 密钥/安全    | **KMS** + Secrets Manager(轮转) + WAF + 云防火墙；可选 TEE/BYOK/国密                                                     | 传输 TLS1.2+、存储加密；凭据占位符化                                            |
| 跨境数据摆渡   | **OSS 跨区复制（CRR）** 批量 + **HTTPS 回调/签名 URL** 单条实时；OSS 事件通知 → EventBridge/MNS 触发                                 | 免布线、削峰解耦；最终一致秒~分钟级                                                |
| 境外采集     | **新加坡 crawler-worker（Node + Playwright/官方 API）**，单台 ECS 上的 Docker Compose（并发与速率上限），固定出口 IP                    | 社媒/客户官网就近出网；守 ToS/robots；与 agent-core 解耦（只取原始数据）                  |
| 数据合规     | **PIPL 数据出境** + **GDPR** + **新加坡 PDPA**                                                                       | 出境仅非个人检索键；出境清单审计 ≥2 年                                             |
| 飞书集成     | **飞书企业自建应用**（lark-cli / OpenAPI：im/contact/authen/审批/任务/事件长连接）                                                | M10；出站机器人 + 群 Webhook；凭据占位符化托管；M10-07 Wiki 为 M7 外部知识源（入库默认未验证）    |

## A3. 部署单元与模块划分

> 只有 **3~4 个可独立部署单元**（全 TS/Node）；其余以"模块"形式存在于业务单体内，边界即未来可拆服务。

| 部署单元                      | 内含模块 / 职责                                                                                                                                                                                                                                                                                    | 语言/运行时               | 关键依赖                                      | 对应 PRD 模块                      |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------- | ------------------------------ |
| **web**（前端 SPA）           | React 工作台：M1 三视角今日工作台、M2 询盘列表/台账/数据源、M3 背调/跟单/报价/寄样/赢单、M4 看板、M5 人员/客户/360°、M6 规则、**M7 知识库（条目/验证工作台/三库）**、M8 设置、M9 登录/改密/reset                                                                                                                                                                | TS(React/Vite)       | tRPC/OpenAPI SDK · WebSocket              | M1–M10 前端                      |
| **icap-api**（业务主干）        | NestJS 模块：auth(M9) · workbench(M1) · ingest+inquiry+triplegate(M2) · diligence+followup+quote+sample+deal(M3) · analytics(M4) · identity-admin+customer(M5) · rule(M6) · **knowledge(M7：条目/证据分级验证/时效维护/引用溯源)** · settings+guardrail+ferry+dbcheck(M8) · feishu(M10)；内建 BFF/脱敏/幂等/Outbox/审计埋点 | TS(NestJS)           | ICAP_pg/Redis/OSS/BullMQ/网关               | M1–M10（除 AI 重算）                |
| **agent-core**（AI 内核）     | **Qoder Agent SDK（TS）运行底座**；12 类业务 Agent 用 SDK 子 Agent 承载；自研 **M7 RAG 检索服务（证据三级门控/仅召回已验证/引用溯源）**/DLP(挂 Hooks)/Eval/外贸工具/规则 prompt 引擎/Model Router/合规路由降级                                                                                                                                     | TS(Node + SDK)       | ICAP_pg(pgvector)/外部数据 API/OPA/KMS        | M2/M3/M4/M6/M7/M8 的 AI 部分      |
| **crawler-worker**（新加坡）   | 跨境采集执行节点（单容器，可手工加副本）：Playwright 渲染 + 截图 + 字段抽取、官方 API 社媒（受限）、**预筛（过滤/识别/域内查重/PII 合规）**；经 OSS CRR 领任务/回结果、事件触发、租约/幂等/重试/DLQ；与 agent-core 解耦，不持有业务权威判定权                                                                                                                                                                             | TS(Node+Playwright)  | OSS(采集区)/EventBridge·MNS/Docker·ECS/代理 IP | M2 采集侧（境外）                     |
| **api-gateway + AI 安全网关** | 南北向入口、限流熔断、TLS、路由鉴权；模型/MCP 出站统一管控、技能/MCP 安装前准入                                                                                                                                                                                                                                               | Nginx/OpenResty(+插件) | OPA·白/黑名单·威胁情报                            | 治理 · M8-06                     |
| worker/consumer（可内嵌前两者）   | BullMQ 消费者、定时/延迟跟进、批处理、Outbox relay、**知识到期失效与复检任务（M7-04）**                                                                                                                                                                                                                                   | TS(Node)             | Redis                                     | M3-02 SOP / M4 / M7-04 / M8-03 |

> **边界纪律：** 单体内模块只经明确接口互调，禁止跨模块直连他人表；需要拆出时按接口抽为服务，不改调用方语义。AI 相关"重计算/模型调用"一律经 agent-core，不在业务单体里写 LLM 逻辑。
>
> **运行形态：** 每个可独立部署单元一个镜像、一份 `docker-compose.yml`；广州 1~2 台 ECS + 新加坡 1 台 ECS，两地域各自独立 compose 栈，不做跨地域集群编排。**主库用 RDS（不进容器）**，Redis 与 OSS 按云托管或本地容器二选一（默认 Redis 容器 + AOF 持久化）。
>
> **地域放置：** icap-api / 主 ICAP_pg / Redis / OSS 部署在**广州**；agent-core **双地域各一套**（广州做境内识别/接待/内容，新加坡做跨境背调/海外模型调用）；crawler-worker 落地**新加坡**；网关两地域各一入口，出站按地域收敛。

### A3.1 PRD 模块 → NestJS 模块 → 部署单元映射

| PRD 模块   | NestJS 模块（icap-api 内）                                                                              | AI 依赖（agent-core）              | 优先级                 |
| -------- | -------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------- |
| M1 工作台   | `workbench`（市场/销售/admin 三工作台队列聚合、升级链 `upperRole()` 落单、手动采集刷新、预警、规则全量提示、顶部统计、M1-04 外贸工具箱抽屉）                                                    | 无（读投影；工具箱默认纯本地确定性计算、不经大模型、不出域） | P1                  |
| M2 市场询盘  | `ingest`（渠道适配器/采集台账/数据源）· `triplegate`（过滤-识别-查重）· `inquiry`（结构化/画像/漏斗跟踪入口）                         | 三道关 Agent · 画像 Agent           | P1                  |
| M3 销售转化  | `diligence`（背调/合规/红线）· `followup`（首响/二三次跟进/SOP）· `quote`（报价/PI/审批/谈判）· `sample`（寄样）· `deal`（赢单/输单） | 背调/分派匹配/首响跟进/报价/PI/谈判/寄样 Agent | P1/P2               |
| M4 BI 看板 | `analytics`（漏斗/运营/销售统计、洞察/预警/报告）                                                                   | 市场洞察/预警建议/BI 报告 Agent          | P1/P2               |
| M5 信息管理  | `identity-admin`（ICAP 用户/角色/层级/工作统计）· `customer`（客户主数据/360°）                                       | 无（主数据 CRUD + 导入查重）             | P1                  |
| M6 规则设置  | `rule`（七类规则即 prompt、版本链、试算）+ `work_calendar`（第八类：工作日历，M6-06 页内维护）                                             | 规则 prompt 引擎（解析执行）             | P1 贯穿               |
| M7 知识库   | `knowledge`（条目管理/证据分级与验证工作流/时效维护与复检/三库/引用溯源）+ agent-core `rag`（向量+全文混合检索、仅召回已验证、输出附引用清单）           | RAG 检索服务 + 证据门控（承诺类仅引用已验证）     | P1 贯穿（P2 三库、P3 健康度） |
| M8 系统设置  | `settings`（数据源/摆渡/权限/风控）· `guardrail`（安全护栏）· `ferry`（跨境摆渡控制面）· `dbcheck`（DB 自检）                    | DLP/三态授权/注入清洗（护栏）              | P1 贯穿               |
| M9 登录页   | `auth`（账号-密码/角色化跳转/弱口令/重置找回/登录防护与会话生命周期）                                                           | 无                              | P1                  |
| M10 飞书集成 | `feishu`（企业自建应用/身份映射/出站通知/临时密码直发/OAuth/卡片/回流/Wiki 知识源导入）                                           | 无（渠道集成；Wiki 入库后受 M7 门控）        | P1/P2/P3            |

## A4. 模块化单体的边界与一致性

- **进程内一致性**：报价→PI→赢单门禁、归属写入/撞单校验等强一致流程，在单体里是**同一 ACID 事务**（Prisma `$transaction` + DB 唯一/外键/CHECK 约束保证不变量）。
- **幂等**：写接口带 `Idempotency-Key`（Redis 去重）；消息消费幂等（事件 ID + 处理记录表）；采集 `task_id+attempt` 幂等；飞书 `message_id/event_id` 幂等。
- **Outbox 模式**：业务表与 `outbox_event` 表同事务写入，后台 relay 投递到 BullMQ，保证"本地状态变更"与"事件发布"最终一致，替代分布式事务；漏斗阶段变更 = 一条 `funnel_event`，读模型由事件投影生成。
- **跨服务只同步必要 RPC**：icap-api ↔ agent-core 用 HTTP/进程内强类型契约（tRPC/DTO），超时/重试/熔断在调用层库（opossum）配置；AI 输出异步结果走事件回投。
- **护栏前置**：对外发送/写业务数据/访问非本人归属客户等高影响动作，统一调 agent-core `authorize()`（OPA/Cedar 判定 allow/ask/deny），deny/ask 返回结构化原因与规则引用（可解释，M8-06）。
- **知识门控前置**：承诺类（价格/交期/认证）生成前，RAG 检索层强制按 `evidence_level=verified AND (valid_to IS NULL OR valid_to>now())` 过滤；命中不到已验证条目则降级为"仅内部参考/转人工"，不得生成承诺；每次引用写 `knowledge_reference`（知识ID+版本+证据等级）以支撑溯源率 100%（M7-02/M7-03）。
- **跨地域一致性**：广州↔新加坡不做跨地域强一致分布式事务；采集任务/结果经 OSS CRR 摆渡（单向、按前缀、最终一致），广州 ICAP_pg 为业务事实源；worker 领取带租约/心跳 TTL、`task_id+attempt` 幂等、失败重试入 DLQ；单条实时走 HTTPS 回调旁路。

## A5. Agent 运行时：基于 Qoder Agent SDK（TS）的 agent-core

**定位**：把 PRD 第五章 12 类 Agent 统一为可编排、可审计、可门控的运行时；业务单体不直接写 LLM 调用。**默认全 TS**：使用 Qoder Agent SDK 的 TypeScript 运行时（内置兼容 Qoder CLI）承载 Agent 编排，模型走 API、向量走 pgvector，默认不引入 Python。若后续出现本地模型推理/重排、ML 评分预测、重度中文 NLP 等计算需求，按 A8 在 agent-core 契约后挂 Python 计算旁路服务，调用方无感知。

| 能力                            | 来源                 | 说明                                                                                                                     |
| ----------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| 任务规划 / Agent 循环               | SDK                | query()/多轮会话；业务侧用系统提示词 + 可复用 Agent 定义描述各 Agent                                                                         |
| 12 类业务 Agent                  | SDK 子 Agent + 业务定义 | 三道关/画像/背调/分派匹配/首响跟进/报价/PI合同/谈判/寄样跟进/市场洞察/预警建议/BI报告，用子 Agent（独立上下文、更窄工具范围）承载                                            |
| 工具注册与调用机制                     | SDK                | 内置文件/命令工具 + 自定义工具 + 外部/进程内 MCP                                                                                         |
| 外贸业务工具（海关/资信/制裁名单/汇率/渠道/号码验证） | 自研（用 SDK 注册）       | 工具实现与数据源自研；注册/调用走 SDK                                                                                                  |
| 模型选择 / 成本·合规路由·降级             | SDK + 业务策略         | SDK 提供模型选择；路由/降级/配额业务侧配置（Model Router）；降级为"模板 + 人工兜底"                                                                  |
| 权限三态 allow/ask/deny + 审批 + 熔断 | SDK                | permissionMode + 工具白名单 + canUseTool 回调 + interrupt/取消                                                                  |
| 生命周期钩子（M8-06）                 | SDK Hooks          | UserPromptSubmit/PreToolUse/PostToolUse 映射 SDK Hooks；决策接 OPA/Cedar                                                     |
| 上下文与会话/持久化/恢复                 | SDK                | 持久会话/恢复/派生/checkpoint/上下文压缩；BullMQ 仅用于业务定时跟进                                                                           |
| 记忆                            | SDK                | 原生用户级/项目级记忆，或由应用接管                                                                                                     |
| RAG 证据门控（M7 知识库）              | 自研                 | pgvector + 全文混合检索 → 重排 → 证据三级过滤（仅 `verified` 且未过期条目可进入承诺类生成）；输出附引用溯源（知识ID+版本+证据等级）；未验证/待验证仅内部参考并进待核实清单；人工修正回流优化样本与知识修订 |
| DLP                           | 自研（挂 SDK Hooks）    | PreToolUse/PostToolUse 挂本地识别与占位符使用点解密，不出网                                                                              |
| 规则 prompt 引擎                  | 自研                 | M6 七类规则文本（prompt 类）作为对应 Agent 用户 prompt；解析结构化阈值与纪律条；非法回落默认 + warnings                                                  |
| Eval 评测集                      | 自研                 | 离线/安全评测集随 CI（识别≥90%/召回≥95%、分级一致≥85%、回复事实≥95%、脱敏泄漏=0）                                                                   |

**内部契约（强类型 DTO，示意）：**

- `tripleGate(raw) → {filter: pass|review|reject, identify: {elements, score, level, factors}, dedup: {merge|review|different}, confidence, reason, traceId}`
- `retrieveKnowledge(query, intent_class, lang, commit=false) → {items[{knowledge_id, version, evidence_level, source_ref, valid_to, content}], citations[], gate: passed|blocked{reason}}`（M7-03；commit=true 时仅召回已验证且未过期条目）
- `runDiligence(entity, channel) → Report{evidence_chain[8], rating: green|yellow|red, entry_points, to_verify, review_status}`
- `draftReply(inquiry, kb_filter, last_touch_ref, human_constraints) → Draft(待审, tier: info|commit)`
- `matchAssign(inquiry, candidates, rule) → {owner_person_id, score, reason} | public_pool`
- `gateQuote(doc, version) → Pass | Reject{reason}`
- `authorize(action, ctx) → allow | ask | deny{rule_ref, reason}`

**人机协同边界（PRD 8.4，系统强制）：** 所有 Agent 对外发送与业务写动作受 M8-06 执行前三态授权约束；首响/跟进草稿 100% 人工审定；承诺类（价格/交期/认证）强制人工审定且仅可引用 M7 已验证知识；背调报告须人工"确认可开发"；分派规则兜底优先、改派/认领由人执行；洞察/建议须人工确认采纳后才生成任务；知识条目由"待验证"升"已验证"须具验证权限的负责人操作（商品/认证=市场部经理，话术/模板=销售部经理）。

## A6. 数据架构（精简·渐进）

- **事务库**：本地 **ICAP_pg（PostgreSQL 16.16）** 一库多能：业务表 + JSONB 半结构化画像 + pgvector 向量 + tsvector 全文。跨大版本约定：C 扩展（pgvector/pgcrypto）二进制不跨大版本兼容，升级须重编；高版本 `pg_dump -Fc` 归档不能被低版本 `pg_restore` 读。
- **身份数据边界（PRD 3.4，核心）**：`person`/`department` 为公司人事行政主数据，只读引用、不写入、不承担维护职责；ICAP 自建 `icap_user`/`icap_role`/`icap_user_role`/`icap_role_permission` 同库（`icap_` 前缀区分）；口令/会话/重置全部落自建表；`super_id` 业务层级维护在 `icap_user`，不复用人事部门树。
- **行级隔离**：`org_id` 行级 RLS（内部单组织 org_id=1），所有查询强制注入组织上下文（Nest 拦截器 + DB 策略）；跨归属客户访问默认 deny；公海全员可见、私海范围内可见。
- **缓存/锁/队列**：Redis（会话单点、限流、幂等、分布式锁、BullMQ 延迟跟进）。
- **冷数据/附件/快照**：OSS（凭证、单证、名片、背调快照、任务级快照）。
- **数据驻留与跨境**：境内业务与客户数据驻留广州主库；海外采集在新加坡采集区落地，经 DLP 脱敏最小化后通过 OSS CRR 单向受控回传；出境遵循 PIPL/GDPR/PDPA。
- **知识库（M7）**：知识条目/验证流水/引用溯源同库（`knowledge_entry`/`knowledge_verification`/`knowledge_reference`），检索 = pgvector HNSW 向量 + tsvector 多语言全文 + 重排；M7 为唯一知识主数据，M3 的商品库/条款模板库/价值点库为引用视图不重复存储；外部源（飞书 Wiki，M10-07）入库默认"未验证"，经 M7-02 验证工作流升级后方可用于承诺类生成。
- **检索/分析**：起步 PG（全文 + 聚合 + 物化视图），达阈值再引 OpenSearch/ClickHouse（演进预留）。
- **迁移**：Prisma migrate 版本化 SQL + 原生 SQL 补充（pgvector/RLS/CHECK/触发器），expand-contract 向后兼容，纳入流水线。详见 Part D。

## A7. 前后端与 API 设计要点

- 内部服务优先 **tRPC**（强类型贯通前后端）；对外/三方用 REST + OpenAPI 3；统一错误码 + 幂等键 + 分页/过滤/排序规范。
- WebSocket 推送队列变化、SLA 倒计时、预警、今日工作台刷新（延迟 ≤1 分钟）。
- **外贸工具箱（M1-04）接口纪律**：前端抽屉 + `workbench` 的**只读 tRPC 过程**（入参=当前单据引用，出参=计算结果 + 出处标注：报价版本／`cost_snapshot` 时间戳／知识条目 ID）；无写接口、不新增表、不新增 capability，权限复用所属单据的 capability×scope 判定（越权同样 403）；调用与结果写 `agent_audit_event`（`actor_type=user`，含 `tool_id`／单据 id／`trace_id`）供使用频次统计；参数缺失或快照 stale/missing 一律返回 `pending_param`／`pending_pricing` 而非数字，前端显示「参数缺失／待核价」。
- **工作台升级与采集刷新接口纪律（M1-01-05/06、M1-02-05/06）**：`POST /workbench/escalate`（入参 `kind ∈ {leader, admin}` + `ref_type`/`ref_id` + 必填 `reason`）→ 服务端先过 `escalation:create` 能力判定，再由 `upperRole(actor.roles)` 推导承接角色（`kind=leader`）或固定 `system_admin`（`kind=admin`），写 `review_queue` 并回填 `submitted_by_user_id`；同人同对象同类未关闭事项命中则幂等返回已有单，不重复落单；`ref_type` 限定为 `ESCALATE_REF_TYPES`（与 `chk_rq_ref` 同集合），越界 400。`POST /workbench/collect`（可传 `sourceId`）仅取场景含 `inquiry_collect` 的启用数据源，单源失败降级记入返回结果而不阻断其余源（走 `collection:retry`）。前端不自行推导升级链：`GET /workbench/today` 下发 `escalationTarget = {role, dueWorkHours} | null`（admin 视角恒 null），“提交上级”按键仅在非 null 且非 admin 工作台时渲染。
- 字段级脱敏在 BFF/序列化层按角色裁剪（内部核价/成本 0 泄漏到客户视图）。
- 高危动作 API 一律经 `authorize()` 前置判定；deny/ask 返回结构化原因与规则引用。
- 鉴权中间件前置链：会话校验 → 能力判定（capability）→ 可见范围解析（scope + super_id 闭包）→ 业务处理；越范围 403；未登录访问业务接口一律拒绝。
- 错误码约定：`400`（参数/校验）、`401`（未登录/会话失效）、`403 capability|out_of_scope`、`404`、`409`（撞单/重复/已决）、`503 db_unavailable`（DB 自检不可用，登录页明确降级提示，绝不静默回退无身份模式）。

## A8. 演进策略：单体 → 微服务的触发条件

不预先拆散；当某模块满足任一条件时，按已定义接口抽出为独立服务：①独立扩缩需求（AI 高峰/批量发送）；②发布/团队节奏冲突；③故障隔离要求高（重计算/外部依赖不稳）；④数据/合规边界（某域需独立存储或私有化隔离）。拆出时保留接口契约不变、引入服务间鉴权与 OTel 链路、按需补熔断。既拿到可演进性，又不在规模未到时付分布式税。

**语言演进缝（Python 计算旁路）**：默认全 TS 不预置 Python，避免为 PRD 用不到的能力提前付双运行时/双流水线/跨语言契约/招聘成本。当出现下列真实计算需求时，按上述同一套接口契约（`tripleGate/runDiligence/draftReply/matchAssign/...` DTO）在 agent-core 后挂一个 Python 计算旁路服务（FastAPI/gRPC），调用方无感知：①本地/自定义模型推理（BGE/m3e embedding、cross-encoder 重排、微调）；②ML 建模（线索评分、销量/流失预测、统计归因）；③重度中文 NLP/大规模实体消歧（jieba/spaCy/rapidfuzz）；④成熟评测/数据科学栈（RAGAS、pandas ETL）。届时补一条 Python CI 流水线与跨语言契约测试，OTel 链路贯通；当前 P1/P2/P3 范围（API 模型 + 规则评分 + SQL BI + Agent 编排）均不触发此缝。

## A9. 部署拓扑与跨境数据流（阿里云广州 + 新加坡 · 企业内部）

**决策**：广州↔新加坡不采用跨境专线/CEN，改用 OSS 跨区复制（CRR）承载批量 + HTTPS 回调/签名 URL 承载单条实时；控制面与状态权威始终在广州 ICAP_pg。

- **地域职责**：广州（主）= 业务主干、主 ICAP_pg（RDS PostgreSQL 16 + pgvector）/Redis/OSS、境内 agent-core 与数据驻留地；新加坡（辅）= 境外询盘采集与**预筛（过滤、识别、域内查重、PII 合规）**、境外背调信息采集、采集区 OSS、本地 AI 安全网关出站点。**域内查重只比对新加坡区已采数据**，跨地域与全量历史查重仍在广州。回流数据在广州**重新走一遍与境内渠道相同的数据采集入库流程与权威三道关**——**新加坡等价于广州的一个数据渠道，使用者对地域与摆渡无感**（界面不提供人工摆渡操作，仅保留管理员的「测试摆渡」通道自测）。
- **双通道**：批量 `广州 tasks/ → CRR → 新加坡 worker → results/meta/shots/ → CRR 回广州入库`（最终一致、秒~分钟级）；单条实时 worker HTTPS 回调/签名 URL 直传广州 ingress，不等 CRR。
- **事件驱动**：目标桶对象创建 → OSS 事件通知 → EventBridge/MNS 唤醒 worker/入库，替代定时扫桶。
- **防环与状态机**：去程/回程不同前缀，CRR 不复制"复制而来的对象"天然防环；权威状态 pending/running/success/failed 存广州 ICAP_pg（`ferry_task`）；租约 + 心跳 TTL、`task_id+attempt` 幂等、失败重试 N 次入 DLQ。
- **安全加固（公网传输）**：全程 TLS + 两地域 SSE-KMS、bucket 禁 public-read、shots 短时效签名 URL、RAM 最小权限、回调 ingress 置网关后 mTLS + HMAC + 时间戳防重放 + 新加坡固定出口 IP 白名单 + 限流。
- **出境最小化**：`tasks/` 仅非个人身份检索键（域名/公开公司名/公开主页 URL），PII 留广州、结果回传后本地关联；出境清单纳入审计保留 ≥2 年。
- **采集现实约束**：社媒官方 API 范围受限（Meta 需审核、LinkedIn 几乎不开放第三方抓取）→ 公开主页受限渲染 + 第三方数据商补结构化；背调报告明示覆盖局限，"未查到"不等于"无风险"。

---

# Part B — 研发全流程与 CI/CD（全 TS 单流水线）

## B0. SDLC 闭环总览

```
①计划 → ②编码 → ③构建 → ④测试 → ⑤发布 → ⑥阿里云 ECS·Docker 部署 → ⑦运维 → ⑧监控 → ⑨反馈 → ⑩再计划 ⟲
```

CI 覆盖 ②→④→⑤；CD 覆盖 ⑤→⑥。安全门禁贯穿全节点（Part C）。

## B1. 单条 TS 主流水线

```
[TS 流水线]  pnpm install → lint(eslint) → typecheck(tsc) → unit(vitest)+coverage
            → build(web/api/agent-core/worker) → 镜像(ACR)+SBOM+签名 → secret-scan → SAST
            → 契约测试(tRPC/OpenAPI) → integration(testcontainers: PG16+pgvector/Redis)
            → AI Eval(识别/分级/事实准确率) → 安全用例(注入/DLP/越权/门禁绕过) → [PR 合并门禁]
[CD]  制品晋级 staging → E2E(Playwright)+性能冒烟 → 发布审批(人工卡点)
      → 部署脚本：拉镜像 → migrate deploy → docker compose up -d（低峰停服窗口 ≤10 分钟，提前公告）
      → 健康检查 + verify.sql 断言 → 失败即回滚（改回上一镜像 tag + compose up -d）
```

- web / icap-api / agent-core / crawler-worker / gateway 各自独立镜像与发布，**共享可复用 TS 流水线模板**；夜间跑全量回归与压测。
- **门禁即代码**：证据门控/RBAC 脱敏/M8-06 护栏（执行前拦截/注入/DLP/越权）/赢单门禁/撞单拦截/M7 知识门控（承诺类绕过路径应为 0、过期知识引用应为 0）的验收用例纳入 CI，破坏则阻断发布。
- 密钥经 KMS/Secrets Manager 注入运行时环境，禁止入镜像与仓库（pre-commit secret-scan）；**GitHub Secrets 只存部署用的短时凭据与 OIDC 角色，不存生产库口令明文**。
- 部署清单（`infra/docker-compose.yml` + `.env` 模板 + 部署/回滚脚本）随代码版本化，变更走 PR + CI 全绿，生产执行仍需人工审批卡点。
- **升级窗口纪律（简化部署的唯一代价与对策）**：①迁移一律 expand-contract（先加列/表让新旧代码并存，观察一个版本再清理），保证"改回上一镜像 tag"就能回滚；②镜像按版本号 tag 且**保留最近 5 个版本**；③RDS 自动备份 + 每日 `pg_dump -Fc` 落 OSS，**每季度做一次真实恢复演练**；④停服窗口固定（建议 21:00 后或周日）并在 M10-01 公告 + 站内提示。

## B2. 本地与协作

- **本地开发直接使用已启动的 PostgreSQL 16.16 + pgvector（库 ICAP_pg）**；Redis/OSS-minio 用 docker-compose 起；`person`/`department` 已预置（只读）。可选 docker-compose 一键起全栈（PG 用外部已启动实例或 compose 内 `pgvector/pgvector:pg16`）。
- Git：Trunk-Based + 短生命周期特性分支（`feat/M9-01-auth`、`feat/M2-triplegate`、`feat/M7-knowledge`、`feat/M8-06-guardrail`）；Conventional Commits 关联 PRD 功能号；PR ≥1 Review + CI（required checks）全绿；CODEOWNERS 按模块（`knowledge` 模块需知识负责人参与评审）。
- **Monorepo（pnpm workspaces + turborepo）**：
  - `apps/web`（React 前端）
  - `apps/icap-api`（NestJS 业务单体）
  - `apps/agent-core`（TS AI 内核）
  - `apps/crawler-worker`（新加坡采集）
  - `packages/contracts`（tRPC/OpenAPI 共享类型）
  - `packages/domain`（领域逻辑：漏斗状态机/三道关/查重/分派/背调/规则引擎/RBAC/知识证据分级与门控判定，纯 TS 可单测）
  - `packages/db`（Prisma schema + 迁移 + 原生 SQL）
  - `infra/`（docker-compose / 部署与回滚脚本 / Nginx 配置）

## B3. 测试金字塔与质量门禁

| 层级    | 范围                                                                                                                                                                                     | 关键指标                                   |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 单元    | 领域逻辑/漏斗状态机/规则引擎/门禁校验/护栏判定/RBAC 判定式纯函数（≥40 例角色×资源×动作矩阵，CI 阻断）/`libs/sla` 工作小时·工作日纯函数（跨周末/节假日/调休用例）/赢单门禁 chk_won_gate 用例                                                                 | 行覆盖 ≥80%，核心业务 ≥90%；判定式与 SLA 纯函数覆盖 100% |
| 契约    | tRPC/OpenAPI（web↔api）/api↔agent-core DTO/事件 schema/投影列（`funnel_stage`/`owner_person_id`）在契约层只读                                                                                         | 契约 100% 一致                             |
| 集成    | ICAP_pg/Redis/BullMQ/外部适配器(testcontainers+mock)、Outbox 投递、RLS、`trg_inquiry_projection_guard` 拒绝非 `icap_projection` 直写、软删后同 `external_ref` 复活与部分唯一索引、归属 `ownership` 变更 → `inquiry` 投影同步 | 关键链路通过；直写=0；投影对账差异率 <0.1%              |
| E2E   | 采集→三道关→分派→背调→首响→漏斗；报价（含成本快照）→审批（含财务·法务会签）→PI/成交确认凭证归档→**赢单门禁（凭证齐备 + 验证人级别与自确认校验）→赢单档案 ERP 移交**；高危→拦截/确认；登录→改密→角色跳转→5 次失败锁定→解锁→会话空闲/绝对超时→六类敏感操作二次因子                                     | 主旅程通过                                  |
| 性能    | 并发 50、日均 5000+、消息入库 ≤1min、360≤2s、快背 ≤60s、看板 ≤5min                                                                                                                                      | SLA 达标                                 |
| AI 评测 | 识别 ≥90%/召回 ≥95%、分级一致 ≥85%、回复事实 ≥95%、脱敏泄漏=0、承诺类引用溯源率 100%、承诺类引用未验证/过期知识 =0、成本项缺失时输出数字=0（必须转人工）                                                                                          | 离线集阈值                                  |
| 安全    | SAST/DAST/依赖扫描/越权/DLP/注入/脱敏/门禁绕过/撞单/**知识门控绕过**/口令哈希参数与算法版本升级/锁定与双超时/CSRF/二次因子绕过                                                                                                        | 高危=0；越范围访问=0；未检测技能加载=0；知识门控绕过=0        |

## B4. 监控·SLO·反馈闭环

- **SLI/SLO**：可用性 99.9%；消息入库 ≤1min；三道关 ≤5min；AI 首响草稿 ≤5min；360 视图 P95≤2s；快背 ≤60s；看板延迟 ≤5min；预警触达 ≤5min；跨境 CRR 摆渡最终一致延迟 P95≤5min 单独设定，不计入境内强一致 SLO。
- **三信号统一 OTel**：Metrics(Grafana)/Logs/Traces；LLM/护栏调用单独埋点（token/成本/降级率/人工接管率/修改率/拦截率）。
- **业务 + 安全 + 知识治理效能看板**（对齐 PRD 第九章）：漏斗转化、跟进覆盖率、撞单/红线拦截、脱敏命中；高危动作前置拦截率、拦截/放行留痕率、注入识别率、越范围访问数(应 0)、未检测技能加载数(应 0)、回滚成功率、密码重置审计覆盖率(100%)、临时密码明文留存数(应 0)、飞书 PII 全文出域事件数(应 0)；知识验证覆盖率、过期知识引用数(应 0)、承诺类输出引用溯源率(100%)、知识修正回流率、RAG 检索命中率/采纳率。
- **反馈回路**：坏例（错误承诺/漏发/门禁误放行/越权/误删/泄露）→ 标注回流（模型与知识库）→ 下一迭代 backlog；复盘 5Why 固化为门禁与安全用例。

## B5. 交付节奏（对齐 PRD 第十章 P1.0/P1.1/P2/P3）

详见 **Part E 分阶段实施计划**（逐工作包映射 PRD 全部功能编号与里程碑验收）。节奏要点：

- **P1.0（8 周，≈505 人日）**：底座（身份加固、判定式、工作日历、采集与三道关、分派与归属权威源、漏斗投影写保护、摆渡基线、工作台最小集、主数据）→ 出口=可用内部最小链路 + 长周期依赖（E0）全部已发起。
- **P1.1（8 周，≈600 人日）**：转化闭环（背调与合规名单、知识库最小集与门控、AI 首响、报价与审批含成本链与会签、风控护栏全量、BI 9.1 口径、飞书、合规文档、外贸工具箱首批 5 项）→ 上线门禁：PIA 与出境路径结论、等保适用性、认证加固用例、投影对账差异率、判定式用例矩阵全部通过。
- P1.1 未通过的门禁项不得对外发布，可先以 P1.0 内测形态供市场部试用（只读+人工流程）。

---

# Part C — 安全内建（M8-06）与全流程安全门禁

> 依据 PRD V1.4 第七章/第八章/M8-06。四道防线：事前识别·事中拦截·事后恢复·全程留痕；三原则内建于架构：执行前拦截（系统强制、不依赖模型自觉）·全链路覆盖·默认即安全（策略不可绕过）。**简化架构不简化安全**——四层落地：

| 落点                                | 承载的安全能力                                                                                                                              | 实现                                                                                                   | 对应 PRD              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ------------------- |
| **网关层**（Nginx 入口 + AI 安全网关）       | 出站统一管控（模型/MCP）、投毒注入检测、敏感词、Tool 级粒度、访问/安全日志、技能/MCP 安装前准入                                                                              | Nginx/OpenResty + 应用侧策略 + 白/黑名单 + 威胁情报哈希                                                             | M8-06               |
| **业务单体层**（Nest Guard/Interceptor） | 高危动作 `authorize()` 前置判定、RBAC 9 角色 + super_id 闭包字段级脱敏、幂等、软删除/快照触发、审计埋点（写 agent_audit_event）、发件权限校验（M6-09 send.override 事项）、**知识验证权限与引用溯源写入（M7-02/03）** | Nest Guard/Interceptor + OPA/Cedar 客户端 + Prisma 事务/回收站 + OTel                                        | M8-04/06/07 · M7-02 |
| **AI 内核层**（agent-core Hooks）      | 生命周期钩子、权限三态、入站提示注入清洗、系统提示保护、沙箱 + 一键熔断、DLP（进上下文前本地识别、占位符使用点解密不出网）、**RAG 证据三级门控（承诺类仅召回已验证且未过期）**、意图→规划→工具→产出留痕                         | Qoder Agent SDK Hooks + permissionMode + canUseTool + interrupt + OPA/Cedar + TS 本地 DLP + 检索层过滤 + 审计 | M8-06 · M7-03       |
| **跨境/地域层**（双地域·OSS CRR 摆渡）        | 出境数据最小化、跨境传输加密、按地域路由与出站收敛、海外采集 ToS/robots 合规、内部网络访问隔离                                                                                | 广州主库 + 新加坡采集区 OSS · CRR + 事件通知 · HTTPS 回调(mTLS+HMAC+IP 白名单) · 出境前 DLP · SSE-KMS · PIPL/GDPR/PDPA     | M8-03 / 第八章         |

**身份与认证安全（M9，PRD 第七章）：** 口令 Argon2id（m=64MB/t=3/p=4）为首选，或 bcrypt cost≥12，算法与参数写入 `hash_algo_version` 以支持透明升级，库内校验（icap_user）、全链路不落明文不回显；随机初始密码（CSPRNG 12 位，剔除易混淆字符，熵 ≥72bit）+ 首登强制改密（不可取消）；弱口令校验（≥10 位/非字典/≠临时密码/≠最近 5 个历史口令）；重置临时密码 24h 时效（安全令牌按自然小时，不套用工作日历）、旧会话即时失效、飞书机器人私聊直发本人（管理员不见明文）、重置入审计不记明文；会话 HttpOnly + Secure + SameSite=Lax + CSRF 双提交令牌、同账号单点（新登录踢旧）、空闲 30 分钟 / 绝对 12 小时双超时；连续 5 次失败锁定 15 分钟（计数与锁定时间入库、管理员解锁留痕）；admin/gm 及报价审批·成交凭证验证·权限变更·导出·摆渡配置六类敏感能力二次因子；登录失败不区分账号不存在/口令错误；DB 不可用登录页明确降级提示，绝不静默回退无身份模式。

**知识治理安全（M7，PRD M7-02/M7-04 + 4.3 纪律）：** ①**证据三级门控**——已验证/待验证/未验证（低置信视同未验证），系统强制"未验证/低置信/已过期知识禁止进入对外承诺类生成（价格/交期/认证）"，绕过路径应为 0，不依赖模型自觉；②**验证工作流留痕**——提交→待验证→已验证/驳回（驳回附理由），每条附来源+验证人+验证时间，验证权限按角色矩阵（商品/认证=市场部经理，话术/模板=销售部经理），无验证人不得升为已验证；③**时效**——价格/交期/认证类带有效期，到期自动失效并推复检提示（联动 M1 预警），过期知识不可被引用；④**版本链不可覆盖**——变更 100% 版本化留痕；⑤**引用溯源**——每次生成输出附知识ID+版本+证据等级，写 `knowledge_reference`；⑥**单一事实源**——M7 唯一知识主数据，M3 引用不复制；飞书 Wiki（M10-07）为外部源，入库默认"未验证"；⑦**人工修正回流**——修正进样本与知识修订，形成闭环。

**飞书集成护栏（M10）：** 渠道非事实源——飞书侧任何动作映射 ICAP 身份并经服务端 RBAC 判定后才写库；DLP 边界——通知/卡片只放摘要 + 回链，客户 PII 全文默认不出域（临时密码私聊直发为受控例外）；幂等与审计——message_id/event_id 去重、回调验签、全部飞书事件入审计；降级——飞书不可用回落邮件/站内；Wiki 知识导入走 M7 入库校验且默认未验证。

**其余：** 行级 RLS、全链路 TLS1.2+、KMS/BYOK/国密、可选 TEE；企业内部私有/专有部署为主，双地域共享同一安全基线。研发全流程安全门禁（编码 Agent 沙箱 + 密钥不入仓、构建 SBOM/镜像扫描 + 签名、测试安全用例纳入 CI 阻断、发布人工审批、运维应急/凭据轮转/技能下架）。

**安全里程碑（合规前置）：** P1.0 护栏 + 钩子 + 权限三态 + 注入防护 + DLP + 全链路加密 + 审计 + 软删除/快照基线 + 认证加固（Argon2id/bcrypt≥12、失败锁定、会话双超时、CSRF、六类敏感操作二次因子）+ 判定式与投影写保护；P1.1（= 上线门禁） M7 知识证据门控与引用溯源 + PIA 定稿、数据出境路径判定与备案/合同签署、等保与 ICP 适用性结论、员工告知同意——未完成即不得对外发布；P2 供应链检测 + 安全网关出站 + 整轮回滚 + VPC/私有化基线 + 知识时效失效/复检与三库治理 + 赢单门禁回归用例；P3 安全运营效能看板 + 合规年度复评与整改闭环（PIA 复评/等保测评） + 知识健康度与覆盖监控。

---

# Part D — 数据模型与数据字典（ICAP_pg）

> 依据 PRD V1.4 第 3.4 节（身份数据边界）、8.2（ER 概览，含 KnowledgeEntry）、8.3（状态机与事件一致性）、M7 知识库。本部分为**设计口径**（待迁移落地），环境基线为本地实测。与 EOAP 数据字典（pg01 反查）无继承关系：表名、字段、漏斗口径、角色体系、知识模型均按 ICAP PRD 独立设计。

## D0. 数据库环境（本地实测基线，2026-12-07）

| 项          | 内容                                                                               |
| ---------- | -------------------------------------------------------------------------------- |
| 数据库实例      | PostgreSQL 16.16, compiled by Visual C++ build 1944, 64-bit                      |
| 数据库 / 属主   | ICAP_pg / postgres                                                               |
| 字符集 / 排序规则 | UTF8 / Chinese (Simplified)_China.936                                            |
| 时区         | Asia/Shanghai                                                                    |
| 已安装扩展      | plpgsql 1.0（**vector/pgcrypto/pg_trgm 可用但未安装**，迁移 0001 启用）                       |
| 可用扩展版本     | vector **0.8.7** · pgcrypto 1.3 · pg_trgm 1.6                                    |
| Schema     | public（当前 **2 张预置表**：person / department）                                        |
| 预置数据       | person **14 行** / department **12 行**                                            |
| 预置表结构现状    | **裸表**：无主键/外键/索引/约束/RLS（仅列定义与 NOT NULL）；ICAP 只读引用，**不修改其结构**                     |
| 现有角色       | postgres（属主）· emo_app（EOAP 遗留）；**ICAP 新建 `icap_app`**（非属主、NOSUPERUSER/NOINHERIT） |
| 组织隔离       | 内部单组织 **org_id=1**（org 表未预置；ICAP 以常量/自建 icap_org 承载，RLS 按 org_id）                |

### D0.1 身份数据边界（PRD 3.4，工程落地要点）

1. **person/department 只读**：ICAP 不写入、不维护、不改结构；仅用于姓名/部门展示与开通账号时的人员选择。
2. **person 遗留认证列不用**：预置 person 表含 `username/password_hash/role/must_change_password/last_login_at/pwd_changed_at` 等 EOAP 遗留列——**ICAP 认证一律挂自建 `icap_user`**，不读不写 person 的这些列；person 仅取 `id/real_name/dept_id/job/phone/email` 作展示与 `person_ref` 逻辑引用。
3. **person_ref 为逻辑外键**：因 person 无 PK/UNIQUE 约束，`icap_user.person_ref` 无法建物理 FK，由**应用层校验**引用有效性（开通账号时校验 person.id 存在且 status=1）。
4. **super_id 业务层级独立**：维护在 `icap_user.super_id`（自引用），**不复用 person.super_id / department 树**；人事调动不自动改变业务权限，须管理员在 ICAP 内调整。
5. **角色权威在自建表**：9 角色定义在 `icap_role`（owner 与 gm 分设，权限矩阵默认值一致，身份独立以便后续差异化），用户-角色绑定在 `icap_user_role`，权限矩阵在 `icap_role_permission`（M8-04 判定唯一事实源，含 `knowledge.view/submit/edit/verify` 能力点）；**不读 person.role**。
6. **降级**：person/department 数据异常不影响登录（仅影响人事展示）；ICAP_pg 不可用则登录降级提示（M8-07）。

### D0.2 预置人事表只读字典（实测）

**`department`（部门树，12 行，只读）**

| 字段         | 类型           | 可空  | 说明                 |
| ---------- | ------------ | --- | ------------------ |
| id         | int          | NO  | 部门 ID（逻辑键，无 PK 约束） |
| name       | varchar(100) | YES | 部门名称               |
| level      | int          | NO  | 层级：1=公司 2=部门 3=组   |
| parent_id  | int          | YES | 上级部门（自引用，根为 NULL）  |
| created_at | timestamptz  | NO  | 创建时间               |
| updated_at | timestamptz  | NO  | 更新时间               |
| org_id     | int          | NO  | 组织 ID（=1）          |
| region     | varchar(32)  | YES | 区域标记（公司根 = cn-gz）  |

> 实测树：公司(1) → 市场部(2)/设计部(3)/销售部(4)/行政部(5)；市场 1 组(6)/市场 2 组(7)/AI 组(12) 属市场部；销售 1 组(10)/销售 2 组(11) 属销售部；平面设计组(8)/3D 设计组(9) 属设计部。

**`person`（人事主数据，14 行，只读；ICAP 仅用展示字段）**

| 字段                                                                                                                                   | 类型           | 可空  | ICAP 用途                          |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------------ | --- | -------------------------------- |
| id                                                                                                                                   | int          | NO  | **person_ref 逻辑引用键**             |
| real_name                                                                                                                            | varchar(50)  | YES | 姓名展示                             |
| dept_id                                                                                                                              | int          | NO  | 部门展示（→department.id）             |
| job                                                                                                                                  | varchar(100) | YES | 岗位展示                             |
| phone                                                                                                                                | varchar(20)  | YES | 联系方式展示                           |
| email                                                                                                                                | varchar(100) | YES | 联系方式展示                           |
| status                                                                                                                               | int          | NO  | 在职状态（开通账号校验）                     |
| org_id                                                                                                                               | int          | NO  | 组织 ID（=1）                        |
| username / password_hash / role / must_change_password / last_login_at / pwd_changed_at / class / super_id / created_at / updated_at | —            | —   | ICAP 不读不写（认证/角色/层级一律挂 icap_user） |

## D1. 迁移计划（Prisma + 原生 SQL，expand-contract）

| 迁移    | 内容                                                                                                                                                                               | 阶段    |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| 0001  | `CREATE EXTENSION vector/pgcrypto/pg_trgm`；建 `icap_app` 角色与 GRANT；`set_updated_at()`/`deny_audit_mutation()`/`current_org_id()` 函数；org 隔离基线                                      | P1    |
| 0002  | 身份权限族：`icap_user`/`icap_role`/`icap_user_role`/`icap_role_permission`/`icap_session`/`icap_password_reset`；9 角色（owner/gm 分设）+ 权限矩阵种子                                             | P1    |
| 0003  | 客户域：`customer`/`contact`/`ownership`；客户价值分层与保护期字段                                                                                                                                | P1    |
| 0004  | 询盘域：`collection_source`/`inquiry_raw`/`inquiry`/`funnel_event`/`message`/`inquiry_draft`/`review_queue`；八级漏斗 CHECK + 事件溯源                                                        | P1    |
| 0005  | 转化域：`background_report`/`quotation`/`pi_contract`/`approval_flow`/`sample`/`deal_record`；赢单门禁约束                                                                                  | P1/P2 |
| 0006  | 规则与知识：`rule_prompt`（七类统一 + 版本链 + CHECK）+ `work_calendar`（第八类）/`knowledge_entry`（条目主数据 + 证据三级 + 有效期 + 版本链 + embedding）/`knowledge_verification`（验证流水）/`knowledge_reference`（引用溯源） | P1    |
| 0007  | 治理安全：`agent_policy`/`agent_audit_event`（仅追加）/`data_snapshot`/`ferry_task`/`feishu_event`/`consent_record`/`outbox_event`                                                         | P1    |
| 0008  | RLS 策略全表覆盖 + 索引 + HNSW 向量索引 + 物化视图（M4 看板）；触发器                                                                                                                                    | P1    |
| 0009+ | P2/P3 增量：联系方式验证、深度背调、寄样物流、360° 投影、飞书 OAuth/卡片、谈判/质检/汇率                                                                                                                           | P2/P3 |

> 迁移前全库 `pg_dump -Fc` 备份至 `_db_backup/`；回滚需停服 → `pg_restore --clean` → 回退代码与 schema，不可只回退代码。pgvector HNSW 索引 Prisma 无法表达，须原生 SQL 建并手工维护（`migrate diff` 误报 DROP 须删）。

## D2. 数据表总览（42 张自建 + 1 张迁移账本 + 2 张人事只读）

> 按业务域排列；`icap_` 前缀为身份自建表，其余业务表不加前缀（与人事表区分靠只读边界）。所有自建表启用 org_id RLS。
> **计时基线表**：34 `work_calendar`（P1，全系统 SLA 唯一计时基准）；`inquiry.owner_person_id` 与 `inquiry.funnel_stage` 为**只读投影列**，权威分别在 `ownership` 与 `funnel_event` 投影；自建表现计 42 张（含 34 `work_calendar`、35–37 认证与层级支撑表，及 0030–0040 陆续落地的 `send_exception`、`advisory`、`assign_profile`/`assign_rule`、`compliance_gate`/`risk_gate_config`、`icap_verify_challenge`、`workbench_task_config`、`icap_role_permission_default` 等），另有 `icap_schema_migrations` 迁移账本（工具表，不计入业务表），外贸工具箱不新增表。**赢单（成交确认凭证归档）即本平台业务事实的终态：成交后的订单、收款与履约不建表、不预留字段、不建工作台。**

| #   | 表名                       | 中文名             | 所属模块        | 阶段                      | RLS | 职责说明                                                                                                                                                                                                                                       |
| --- | ------------------------ | --------------- | ----------- | ----------------------- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| —   | `person`                 | 人事主数据（只读）       | 人事引用        | 预置                      | 否   | 公司人事行政主数据，ICAP 只读引用展示字段，不维护                                                                                                                                                                                                                |
| —   | `department`             | 部门树（只读）         | 人事引用        | 预置                      | 否   | 三层部门树，只读展示，不作业务层级                                                                                                                                                                                                                          |
| 1   | `icap_user`              | ICAP 用户账号       | M9/M5/M8-04 | P1                      | 是   | 自建认证主表：username/password_hash(**Argon2id 或 bcrypt cost≥12**)/hash_algo_version/must_change_password/状态/person_ref/feishu_open_id/super_id/fail_count/locked_until/**idle·absent 会话策略引用**/分派画像/最近登录（报价审批重构后 duty_tag 列已删除） |
| 2   | `icap_role`              | 角色定义            | M8-04       | P1                      | 是   | 9 角色（含 system_admin，owner/gm 分设）定义                                                                                                                                                                                                         |
| 3   | `icap_user_role`         | 用户-角色绑定         | M8-04       | P1                      | 是   | 用户与角色多对多绑定（**多角色按 D3.2 判定式合成**）                                                                                                                                                                       |
| 4   | `icap_role_permission`   | 角色权限矩阵          | M8-04       | P1                      | 是   | 角色×能力点×effect×scope；**判定式：能力并集→任一 deny 即拒→范围取最宽 allow→空集默认拒绝**；判定唯一事实源（含 knowledge.view/submit/edit/verify、approval.countersign、payment.confirm）                                                                                           |
| 5   | `icap_session`           | 会话              | M9-02/05    | P1                      | 是   | 单点会话（新登录踢旧）、强制下线、心跳、**空闲 30 分钟/绝对 12 小时双超时**                                                                                                                                                                                               |
| 6   | `icap_password_reset`    | 密码重置令牌          | M9-04       | P1                      | 是   | 随机临时密码哈希、24h 时效、分发通道、重置审计（不记明文）；**敏感操作二次因子验证码（M9-05）同表族留痕，不记明文**                                                                                                                                                                           |
| 7   | `customer`               | 客户主数据           | M5-03       | P1                      | 是   | 公司画像/等级(ABCD+价值分层)/信用分/来源/归属/RFM；多源导入查重                                                                                                                                                                                                    |
| 8   | `contact`                | 联系人             | M5-03/M2    | P1                      | 是   | 姓名/职位/决策角色/邮箱电话 WA（字段级验证状态+来源+时间）/语言/时区                                                                                                                                                                                                    |
| 9   | `ownership`              | 归属（公私海）         | M6-05       | P1                      | 是   | 客户/询盘归属、公海/私海、**owner_person_id＝归属唯一权威源（可写）**/owner_source/保护期起止/回收记录；变更同事务发 outbox 事件同步 inquiry 投影列                                                                                                                                       |
| 10  | `collection_source`      | 采集数据源           | M2-04/M8-01 | P1                      | 是   | 渠道类型/地域节点/接入方式/授权状态/健康度/限流配额/最近拉取                                                                                                                                                                                                          |
| 11  | `inquiry_raw`            | 采集台账（只读留痕）      | M2-03       | P1                      | 是   | 原始询盘全量留痕（含拦截/合并件）：渠道/原始 ID/原文/语言/三道关结论/置信度/traceId；不可改                                                                                                                                                                                     |
| 12  | `inquiry`                | 询盘（结构化主对象）      | M2-01       | P1                      | 是   | 结构化询盘卡 + 要素 + 评分等级 + **funnel_stage（只读投影，仅投影器可写）** + **owner_person_id（ownership 的只读投影）** + stage_entered_at + SLA；embedding；**org+channel+external_ref 唯一性改部分唯一索引（软删/复活见 D3.3）**                                                          |
| 13  | `funnel_event`           | 漏斗事件（事件溯源）      | M2-01-05/M4 | P1                      | 是   | from/to 阶段、触发事件类型、操作人/Agent、理由、traceId；不可删除，修正以补偿事件；**funnel_stage 唯一写来源**                                                                                                                                                                 |
| 14  | `message`                | 沟通消息            | M3-02       | P1                      | 是   | 渠道/原始 ID/方向/文本/语言/时间/已读回执/last_touch_ref；**首响与跟进覆盖率指标的唯一触达事实源（不新增 Activity 表）**                                                                                                                                                            |
| 15  | `inquiry_draft`          | 首响/跟进草稿         | M3-02       | P1                      | 是   | 草稿正文/tier(info/commit)/status(pending_review→approved/rejected/voided)/锚定 last_touch_ref/审核人                                                                                                                                               |
| 16  | `review_queue`           | 人工处理队列          | M2-01-03/M1 | P1                      | 是   | 低置信/疑似重复/要素缺失/拦截申诉/分级修正/背调审核/草稿审定统一队列；结论回流优化样本                                                                                                                                                                                             |
| 17  | `background_report`      | 背调报告            | M3-01       | P1/P2                   | 是   | 8 层证据链/绿黄红评级/来源+时间戳/审核状态(待审核/确认可开发/改判)/PDF 引用/合规筛查结果                                                                                                                                                                                       |
| 18  | `quotation`              | 报价单（版本链）        | M3-03-01/06 | **P1**（随 PRD 10 章 P1.1） | 是   | 产品明细/币种/Incoterms/付款/交期/有效期/MOQ/审批状态/内部核价(脱敏)/版本链(不覆盖已批准)；**成本构成快照 cost_snapshot JSONB（采购含税价/退税额/运保费/目的国关税/佣金/落地成本/毛利率）+ 税则校验结论 tariff_check（反倾销命中/税表版本/待核价标记）**                                                                           |
| 19  | `pi_contract`            | PI/合同           | M3-03-02    | P2（P1.1 仅人工归档）          | 是   | 类型(PI/合同)/报价版本引用/双语条款/governing_doc_ref/收款账户核验状态                                                                                                                                                                                           |
| 20  | `approval_flow`          | 审批流实例           | M3-03-03/07 | **P1**                  | 是   | 报价/样品/高风险条款/输单复核审批；**节点类型 node_kind=业务上级(supervisor)｜会签(countersign，signer_function=finance 必签·product 非标加签，账号取 quotation_signer 指定、飞书提醒，缺人升级 sales_manager→gm→owner)**；折扣/金额/付款风险阈值路由（多档命中取最严）；**自决单据亦生成已审批留痕节点（approver=self, reason=阈值内自决），但终批仍需财务会签通过**；意见留痕/驳回回草稿/批准锁定版本/SLA 升级                                                |
| 21  | `sample`                 | 样品              | M3-04       | P2                      | 是   | 费用档位/审批状态/样品 PI/物流单号/签收时间/反馈结论/成本归集                                                                                                                                                                                                        |
| 22  | `deal_record`            | 赢单/输单（成交记录）     | M3-05       | **P2**（停滞清单最小集 P1）      | 是   | won/lost、**`close_evidence`（成交确认凭证=唯一赢单门禁）**、governing_doc_ref、原因码、复核人、ERP 移交状态                                                                                                                                                            |
| 23  | `rule_prompt`            | 规则（七类统一）        | M6          | P1                      | 是   | rule_type(7 类)/rule_text(=prompt)/结构化阈值 JSONB/强键集合/版本/启用/更新人/试算报告引用；DB CHECK；**工作日历不入 prompt（独立表 34）**                                                                                                                                     |
| 24  | `knowledge_entry`        | 知识条目主数据         | M7-01/02/04 | P1                      | 是   | 类型(商品/认证/FAQ/话术/价值点/条款模板/**税则·退税率**)/多语言内容/结构化字段+字段级来源与时间戳/证据等级(已验证·待验证·未验证)/验证人+验证时间/有效期/版本链/状态/embedding；**M7 唯一知识主数据，M3 引用不复制**                                                                                                         |
| 25  | `knowledge_verification` | 知识验证流水          | M7-02       | P1                      | 是   | 提交→待验证→已验证/驳回（驳回附理由）/操作人/变更前后证据等级/时间戳；无验证人不得升为已验证；仅追加留痕                                                                                                                                                                                    |
| 26  | `knowledge_reference`    | 知识引用溯源          | M7-03       | P1                      | 是   | 生成任务/草稿/报价/PI → 引用的知识ID+版本+证据等级+是否承诺类；支撑引用溯源率 100% 与"未验证/过期引用=0"监控                                                                                                                                                                         |
| 27  | `agent_policy`           | 智能体权限策略         | M8-06       | P1                      | 是   | 动作×作用域三态(allow/ask/deny)；is_hard_rule 系统强制不可降级；matcher 承载 OPA/Cedar                                                                                                                                                                        |
| 28  | `agent_audit_event`      | 全链路审计（仅追加）      | M8-06/M6    | P1                      | 是   | 意图→规划→授权→工具→产出；决策/命中规则/DLP 结果/prompt 快照/traceId；UPDATE/DELETE 被触发器拒绝；≥2 年                                                                                                                                                                  |
| 29  | `data_snapshot`          | 数据快照与回滚         | M8-06       | P1                      | 是   | 变更前后快照(密文)；trace_id+round 整轮回滚；批量超阈值记审批人                                                                                                                                                                                                   |
| 30  | `ferry_task`             | 跨境摆渡任务          | M8-03       | P1                      | 是   | task_id+attempt 幂等/方向/前缀/状态/租约心跳/DLQ/出境字段清单引用                                                                                                                                                                                              |
| 31  | `feishu_event`           | 飞书事件            | M10         | P1                      | 是   | 方向(出站/入站)/类型/message_id/event_id 幂等键/处理状态/关联用户/审计引用                                                                                                                                                                                        |
| 32  | `consent_record`         | 同意台账（GDPR/PIPL） | M3-02-05    | P1                      | 是   | 营销许可与退订；退订按目的地址哈希生效                                                                                                                                                                                                                        |
| 33  | `outbox_event`           | Outbox 事件       | 横切          | P1                      | 是   | 业务表同事务写入，relay 投递 BullMQ；保证状态变更与事件发布最终一致（含归属变更→投影同步、阶段事件→投影重放）                                                                                                                                                                             |
| 34  | `work_calendar`          | 工作日历（SLA 计时基准）  | M6-06       | **P1**                  | 是   | date/type(work·rest·holiday·makeup)/tz/start_time/end_time/维护人/版本；提供加/减工作小时纯函数；缺失年份回落周一至周五 9–18 并告警                                                                                                                                        |
| 35  | `icap_password_history`  | 口令历史            | M9-03       | P1                      | 是   | user_id/password_hash(算法版本)/created_at；滚动保留最近 5 条供"≠历史口令"校验；明文不入库                                                                                                                                                                          |
| 36  | `icap_setting`           | 系统参数            | M8-04/M9-05 | P1                      | 是   | key/value(JSONB)/生效范围/更新人/版本：登录锁定阈值、会话空闲与绝对超时、CSRF 开关、二次因子能力清单、密码策略（长度/历史条数）、SLA 回落规则；越界回落默认并告警                                                                                                                                            |
| 37  | `icap_user_closure`      | 层级闭包物化视图        | M8-04       | P1                      | 是   | (ancestor_id, descendant_id, depth) 由 super_id 递归展开（环保护、深度上限 16），支撑 subtree 范围过滤性能；层级变更后 5 分钟内重建                                                                                                                                           |

## D3. 核心表逐表数据字典

> 下列为设计口径字段表（待迁移落地）。通用约定：所有自建表含 `org_id int NOT NULL DEFAULT 1`（RLS 隔离键）、`created_at/updated_at timestamptz NOT NULL DEFAULT now()`（updated_at 由触发器维护）；主键 `id` 采用 `bigint GENERATED BY DEFAULT AS IDENTITY` 或 UUID（注明者）。

### D3.1 `icap_user` — ICAP 用户账号（M9/M5/M8-04）

| 字段                     | 类型          | 可空  | 键         | 说明                                                                                                                                                         |
| ---------------------- | ----------- | --- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id                     | bigint      | NO  | PK        | 用户 ID（自增）                                                                                                                                                  |
| username               | varchar(64) | NO  | UQ(org)   | 登录账号                                                                                                                                                       |
| password_hash          | text        | NO  |           | **Argon2id（m=64MB/t=3/p=4）首选或 bcrypt cost≥12 备选** 加盐哈希；明文只出现一次，不落库/不进日志/不回显                                                                                |
| hash_algo              | varchar(16) | NO  |           | `argon2id` / `bcrypt`，含参数版本（如 `argon2id:v1$m=65536,t=3,p=4`），支持算法/参数平滑升级与登录时透明重算                                                                           |
| must_change_password   | bool        | NO  |           | 首登强制改密标志（初始密码/重置后置 true）                                                                                                                                   |
| status                 | varchar(16) | NO  |           | active / disabled（停用即时失效会话）                                                                                                                                |
| person_ref             | int         | YES | 逻辑 FK     | →person.id（只读引用，应用层校验；无物理 FK）                                                                                                                              |
| feishu_open_id         | varchar(64) | YES | UQ(org)   | 飞书绑定（一一对应；M10 身份映射）；M9-05 二次因子验证码经此通道下发                                                                                                                    |
| super_id               | bigint      | YES | FK→自身     | ICAP 业务汇报层级（自引用，带环保护；独立于人事部门树）                                                                                                                             |
| delegated_confirmer_id | bigint      | YES | FK→自身     | **「缺上级·受托确认人」**：仅当本人角色=owner（层级树根、无上级）时生效，用于成交确认凭证验证的兜底；须 ≠ 本人，由 M8-04 登记、仅 system_admin 可写并入审计；未登记时相关确认动作在应用层被拒并告警                                        |
| fail_count             | smallint    | NO  | DEFAULT 0 | 连续登录失败次数（成功即清零）；达 5 次置 locked_until                                                                                                                        |
| locked_until           | timestamptz | YES |           | 锁定到期时刻（默认 +15 分钟）；锁定期仍返回统一模糊错误；手工解锁走 M8-04 入审计                                                                                                             |
| dispatch_profile       | jsonb       | YES |           | 分派画像：语言/区域/产品线/资深级/负载上限（供 M6-04）                                                                                                                           |
| verified_contact       | jsonb       | YES |           | 已验证邮箱/手机（P2 OTP 自助找回）                                                                                                                                      |
| mfa_enrolled           | jsonb       | YES |           | P2 MFA 因子注册信息（TOTP 密钥密文/WebAuthn 凭据 id，禁止明文）                                                                                                               |
| last_login_at          | timestamptz | YES |           | 最近登录                                                                                                                                                       |
| pwd_changed_at         | timestamptz | YES |           | 最近改密时间（历史口令校验≠最近 5 个）                                                                                                                                      |

约束：`UNIQUE(org_id, username)`；`UNIQUE(org_id, feishu_open_id)`（部分索引，非空唯一）；`CHECK status IN ('active','disabled')`；`CHECK delegated_confirmer_id IS NULL OR delegated_confirmer_id <> id`（受托确认人不得为本人）；`CHECK hash_algo IN ('argon2id','bcrypt')`；super_id 环检测（应用 + 递归 CTE 单测）。**报价审批重构（迁移 0059）后 `duty_tag` 列及其 CHECK `chk_user_duty_tag` 已彻底删除，职能会签不再靠人员标签派单（改由 `quotation_signer` 指定账号）。** **口令历史表 `icap_password_history`（user_id/hash/created_at，滚动保留 5 条）供"≠最近 5 个历史口令"校验，明文不入库。**

**认证与会话工程要点（对应 PRD M9-05）：** ① 登录限流：账号维度 5 次失败→锁定 15 分钟（`fail_count/locked_until`，Redis 计数器加速，DB 为权威）+ 来源 IP 令牌桶（10 次/分钟，BullMQ/中间件）；② 会话双超时：`icap_session.idle_deadline = last_seen + 30min`、`abs_deadline = created_at + 12h`（不因活动续期），过期即 401；③ Cookie：`HttpOnly + Secure + SameSite=Lax`（跨站敏感写操作改 `Strict`）+ 状态变更接口强制 CSRF token（双提交或自定义头 `X-CSRF-Token`）；④ 二次因子：`system_admin`/`gm`/`owner` 的 `rbac.edit / user.reset_password / session.revoke / guardrail.edit / risk.edit / rollback` 六类能力，P1 需飞书一次性验证码（60s 有效、单次消费），P2 支持 TOTP/WebAuthn；⑤ 参数全部落 `icap_setting`（M8-04 可配），越界回落默认值并记 warnings。

### D3.2 `icap_role_permission` — 角色权限矩阵（M8-04）

| 字段         | 类型          | 可空  | 键       | 说明                                                                       |
| ---------- | ----------- | --- | ------- | ------------------------------------------------------------------------ |
| id         | bigint      | NO  | PK      |                                                                          |
| role_code  | varchar(32) | NO  | UQ(组合)  | 9 角色编码（→icap_role.code）                                                  |
| capability | varchar(64) | NO  | UQ(组合)  | 能力点（如 inquiry.review/quote.approve/approval.countersign/payment.confirm/**escalation:create**） |
| effect     | varchar(8)  | NO  |         | allow / deny（**任一 deny 即拒**，不可被任何其他 allow 覆盖）                            |
| scope      | varchar(16) | NO  |         | self / team / department / company（**仅 allow 记录参与范围合成**；工程实现枚举，等价原稿 self/subtree/org 的本人→团队→部门→全司四级）                               |
| updated_by | bigint      | YES | FK→user | 更新人                                                                      |

约束：`UNIQUE(org_id, role_code, capability)`；`CHECK effect IN ('allow','deny')`；`CHECK scope IN ('self','team','department','company')`。9 角色：owner/gm/ops_specialist/ops_supervisor/marketing_manager/sales_rep/sales_supervisor/sales_manager/system_admin（**owner=老板/股东，gm=总经理，两个独立角色**；`super_id` 层级 owner 为根）。**能力授予双表纪律（迁移 0036/0039）**：生效矩阵 `icap_role_permission` 与默认基线 `icap_role_permission_default` 必须同步写入，否则权限页「恢复默认设置」会回灌抹掉新增授予（见 D3.18）。

**角色兼任的授予口径（规则权威：`packages/domain/src/rbac/roles.ts`，纯函数）：** 一人 = **1 主角色 + 至多 2 兼任**（共 ≤3）。`ROLE_LEVEL`：owner=system_admin=0、gm=1、marketing_manager=sales_manager=2、ops_supervisor=sales_supervisor=3、ops_specialist=sales_rep=4（对齐 `person.class` 语义但不读取它，两者正交）。`concurrentRoleOptions(primary)` = 层级严格大于主角色、且同部门线（市场/销售；高层三角色不限线）的角色；`normalizeRoleAssignment(roles)` 做去重→按层级定序（**首元素即主角色，库里无主次列，不额外加列**）→ 校数量与候选集，越界回 400（跨线/非下属/超限），部门线越权回 403。落库仍为 `icap_user_role` 多行（`UNIQUE(org_id,user_id,role_code)` 不变，无结构变更）；入口 `identity-admin.service.createUser / updateUser / enrollPerson` 收 `role`+`concurrentRoles`（或整包 `roles`）并整体替换该用户角色集。deny 优先不因兼任例外（兼任一个带 deny 的角色即自我收紧该能力）；前端导航同样按多角色求并集（`canSeeItem/canOperateItem`）。

**升级链推导（同样为 `roles.ts` 纯函数，M1-01-06 / M1-02-06）**：`upperRole(roles)` 取主角色同线（市场/销售）层级最接近的一档（专员→主管→部门经理），本线到顶回落 `['gm','owner']`，gm/owner/system_admin 返回 null（已在链顶）；`ESCALATION_ADMIN_ROLE='system_admin'` 为「提交系统管理员」的固定承接角色。运行时身份**只取 `icap_user_role`**（不读 person.role），前端不自行推导——目标角色由 `GET /workbench/today` 的 `escalationTarget` 下发。

**多角色权限判定式（`authorize(user, capability, row)` 必须为纯函数）：**

```text
R = 用户全部角色（含用户组间接继承）在该 capability 上的授权记录集合
if R == ∅:                       → DENY（默认拒绝，403 + 审计）
if ∃ r ∈ R with r.effect=deny:   → DENY（deny 优先，审计记录命中的 deny 规则来源角色）
eff_scope = max{ r.scope : r ∈ R }   按 self < subtree < org 取最宽（并集=最宽者）
return ALLOW(eff_scope)
```

- 范围并集在本模型下等价于"取最宽 scope"（self ⊂ subtree ⊂ org，org ⊃ 全部），因此不引入逐行 union 复杂度；**scope 只放大可见范围，不放大操作能力**——写能力由独立 capability（如 `customer.edit` vs `customer.view`）表达，避免"org 读"隐含"org 写"。
- 层级闭包：`subtree` = 本人 + `super_id` 递归下级闭包（环保护，深度上限 16），由 `icap_user_closure` 物化视图或递归 CTE 缓存，用户层级变更后 5 分钟内重建并记事件。
- **自决阈值不是权限**：`quote.approve` 的 allow 表示"具备审批能力"，是否需上级由 `approval_flow` 阈值路由决定；命中自决仍写 `approval_flow` 记录（`approver=self, decision=approved, reason=within_threshold`），下游门禁（PI 生成/对外发件）校验该记录存在性。
- **上级自提降级**：拥有更高审批能力的角色在处理"自己提交的单据"时，按提交人角色档位路由（禁止自审自批）；`approver == submitter` 且非自决档位 → 系统改派上级并留痕。
- **严格上级校验（凭证验证 / 自批改派通用）**：`is_strict_superior(confirmer, owner) = confirmer.id ≠ owner.id AND owner.id ∈ closure_subtree(confirmer)`（基于 `icap_user_closure`，即确认人必须是归属人在 `super_id` 树上的祖先）；**同级（同层级他人）与下级一律无效**，服务层拒绝并写 `agent_audit_event`；归属人位于层级根（owner 角色、无上级）时，改由 `delegated_confirmer`（M8-04 预先登记、≠归属人）确认并记「缺上级·受托确认」告警。
- **验收要求（测试金字塔入 Part B）**：判定式以数据表驱动用例矩阵覆盖 ≥ 40 例——单角色 allow/deny、双角色 allow+deny 冲突（含高角色 deny 覆盖低角色 allow）、三角色 scope 并集、空集默认拒绝、subtree 环与深度上限、自决记录生成、自提单改派、会签指定账号缺人升级；PR 未达 100% 通过不可合并（阻断级 CI 门禁）。

### D3.3 `inquiry` — 询盘结构化主对象（M2-01）

| 字段                | 类型           | 可空  | 键       | 说明                                                                                                 |
| ----------------- | ------------ | --- | ------- | -------------------------------------------------------------------------------------------------- |
| id                | bigint       | NO  | PK      | 询盘 ID                                                                                              |
| customer_id       | bigint       | YES | FK      | →customer（查重归一后关联）                                                                                 |
| raw_id            | bigint       | NO  | FK      | →inquiry_raw（原始留痕）                                                                                 |
| channel           | varchar(32)  | NO  |         | 渠道（alibaba/mic/email/website/whatsapp/social/card/manual/feishu_forward）                           |
| external_ref      | varchar(128) | YES | UQ(部分)  | 渠道原始 ID（**org+channel+external_ref 在"未删除"集合内唯一**，见下方约束；软删不占位、同键走复活）                                |
| elements          | jsonb        | NO  |         | 要素结构：产品/型号/数量/规格/目的港/认证/交期/付款/预算                                                                   |
| score             | numeric(5,2) | YES |         | 评分 0–100（五维加权）                                                                                     |
| level             | char(1)      | YES |         | A/B/C/D（A≥80/B 60–79/C 40–59/D<40）                                                                 |
| purchase_stage    | varchar(32)  | YES |         | 采购阶段                                                                                               |
| funnel_stage      | varchar(8)   | NO  |         | **S1–S8 / lost（CHECK）**——**只读投影列**：唯一写入者为漏斗投影器（`funnel_event` 顺序重放），业务接口无直写能力；DB 触发器拒绝非投影账号 UPDATE |
| stage_entered_at  | timestamptz  | NO  |         | 当前阶段进入时间（投影回写；**SLA/停滞按 `work_calendar` 换算工作小时/工作日**）                                              |
| owner_person_id   | bigint       | YES | FK→user | **归属只读投影列**（权威在 `ownership.owner_person_id`，由归属变更事件同事务同步；不一致以 ownership 为准并对账告警）                   |
| first_response_at | timestamptz  | YES |         | 正式首响时间（**首响达标 = 有效询盘入库时刻 → 本字段，按工作小时计，A 级 ≤4h / 其余 ≤24h**）                                         |
| lost_reason       | varchar(16)  | YES |         | 输单原因码（PRICE/LEADTIME/CERT/NO_REPLY/COMPETITOR/BUDGET/RISK/SAMPLE/OTHER）                            |
| filter_state      | varchar(8)   | NO  |         | pass / review / reject（三道关①）                                                                       |
| dedup_state       | varchar(16)  | NO  |         | different / same_inquiry / review（三道关③）                                                            |
| embedding         | vector(1024) | YES | HNSW    | 语义相似询盘/去重                                                                                          |
| deleted_at        | timestamptz  | YES |         | 软删时刻（NULL=有效）；唯一键部分索引依赖此列                                                                          |
| trace_id          | varchar(64)  | NO  |         | 全链路追踪                                                                                              |

约束：

- `CHECK funnel_stage IN ('S1','S2','S3','S4','S5','S6','S7','S8','lost')`；`CHECK level IN ('A','B','C','D')`；
- **`CREATE UNIQUE INDEX uq_inquiry_ext ON inquiry (org_id, channel, external_ref) WHERE deleted_at IS NULL AND external_ref IS NOT NULL`**——替代原 `UNIQUE(org_id, channel, external_ref)` 全表唯一（工程已对 `icap_role_permission`、`rule_prompt` 采用部分唯一索引，此处口径统一，避免软删/归档记录永久占用外部业务键）；
- **同键复活规则**：再次采集到相同 `org+channel+external_ref` 时，**不得新建记录**——按唯一键命中既有行（含软删行）后走"复活（清 `deleted_at` + 追加新版本/新 `inquiry_raw` 引用 + 记 `funnel_event(reason=revive)`）"或"合并判定交人工队列"，禁止静默合并他人私海（M6-02 纪律）；硬删除仅 system_admin 可发起且需二级确认，删除前行移入归档表（`inquiry_archive`）并留 trace_id；
- 索引：`org+funnel_stage`、`org+owner_person_id`、`org+level`、`org+stage_entered_at`、`org+deleted_at+channel`（复活查询）。

### D3.4 `funnel_event` — 漏斗事件（事件溯源，M2-01-05/M4）

| 字段           | 类型          | 可空  | 键   | 说明                                              |
| ------------ | ----------- | --- | --- | ----------------------------------------------- |
| id           | bigint      | NO  | PK  | 事件 ID                                           |
| inquiry_id   | bigint      | NO  | FK  | →inquiry                                        |
| from_stage   | varchar(8)  | YES |     | 起始阶段（首条为 NULL）                                  |
| to_stage     | varchar(8)  | NO  |     | 目标阶段                                            |
| trigger_type | varchar(32) | NO  |     | 触发事件（send/approve/receipt/manual/claim/assign…） |
| actor_type   | varchar(8)  | NO  |     | human / agent / system                          |
| actor_id     | bigint      | YES |     | 操作人/Agent                                       |
| reason       | text        | YES |     | 人工改阶段/跳级/回退理由（必填场景）                             |
| trace_id     | varchar(64) | NO  |     | 追踪                                              |

约束：**仅追加**（UPDATE/DELETE 触发器拒绝）；跳级仅 S6→S8/S5→S8，回退仅 S6→S5/S7→S6（应用 + 状态机校验）；读模型由事件投影生成。

**投影写路径保护（三件套，缺一不可）：**

1. **单一写入者**：`inquiry.funnel_stage / stage_entered_at` 仅由 `FunnelProjectionService`（`assign`/`followup` 域内）在事务中依 `funnel_event` 顺序重放后回写；tRPC/REST 层**不提供任何"改阶段"入口**，人工改阶段=提交带 reason 的 `funnel_event`（`trigger_type=manual`）再投影，与自动路径同构；
2. **DB 层兜底**：`BEFORE UPDATE ON inquiry` 触发器 ` trg_inquiry_projection_guard` 检查 `funnel_stage/stage_entered_at/owner_person_id` 是否变更，若变更且 `current_setting('icap.actor')` 不为 `projection`/`ownership_sync` 专用角色标识 → `RAISE` 拒绝（会话级由连接池按用途打标，业务池禁止伪造 `icap.actor`，用 `SET LOCAL` + 独立数据库账号 `icap_projection` 双保险）；
3. **每日对账与修复**：`icap-api` 定时任务（BullMQ 队列 `funnel-recon`，每日 03:00）对每个询盘重放事件流，与读模型比对 `funnel_stage/stage_entered_at`，差异以系统事件形式记入 `agent_audit_event`（`actor_type=system`，含 inquiry_id/期望值/实际值/trace_id）并推送 M1-03-03 与飞书告警；提供一键重放修复（管理端 `system_admin` 触发，入审计）；验收阈值：投影差异率 <0.1%，且 24 小时内清零。

归属同理：`ownership` 为唯一可写事实源，`inquiry.owner_person_id` 由 `ownership` 变更事件同事务同步（`outbox_event` 保证与阶段投影一致），对账任务一并校验二者一致（不一致以 ownership 为准并告警）。

### D3.5 `ownership` — 归属（公私海，M6-05）

| 字段              | 类型          | 可空  | 键   | 说明                                                                                                  |
| --------------- | ----------- | --- | --- | --------------------------------------------------------------------------------------------------- |
| id              | bigint      | NO  | PK  |                                                                                                     |
| entity_type     | varchar(8)  | NO  |     | customer / inquiry                                                                                  |
| entity_id       | bigint      | NO  |     | 客户/询盘 ID                                                                                            |
| pool            | varchar(8)  | NO  |     | public（公海）/ private（私海）                                                                             |
| owner_person_id | bigint      | YES | FK  | **归属唯一权威源**（公海为 NULL）——`inquiry.owner_person_id` 是本列的只读投影，权限判定与业务查询一律以本列为准；变更同事务发 outbox 事件同步投影并入审计 |
| owner_source    | varchar(8)  | YES |     | manual / assign / ingest / claim                                                                    |
| protection_from | timestamptz | YES |     | 保护期起                                                                                                |
| protection_to   | timestamptz | YES |     | 保护期止（新分配 3–7 天/有沟通 30 天/有商机 60 天/成交长期，**自然日口径**，见 D4 ③ 口径分界）                                        |
| recycle_at      | timestamptz | YES |     | 回收评估时间（领取 48h 未首触释放，**自然小时口径**）                                                                     |
| recycle_log     | jsonb       | YES |     | 回收/交接记录                                                                                             |

约束：`CHECK pool IN ('public','private')`；`CHECK owner_source IN ('manual','assign','ingest','claim')`；撞单全局查重前置（应用 + 唯一活跃归属约束）；索引支撑可见范围过滤。

### D3.6 `rule_prompt` — 七类规则统一（`rule_type` 七类枚举，规则类型序号非页号；规则即 prompt；**第八类工作日历见 D3.15 `work_calendar`**）

| 字段          | 类型          | 可空  | 键      | 说明                                                                               |
| ----------- | ----------- | --- | ------ | -------------------------------------------------------------------------------- |
| id          | bigint      | NO  | PK     |                                                                                  |
| rule_type   | varchar(16) | NO  | UQ(组合) | **collect_filter/dedup/diligence/assign/pool/stage_timeout/send_perm**（7 类 `rule_type` 枚举值，非页面编号） |
| rule_text   | text        | NO  |        | 规则文本 = 对应 Agent 用户 prompt（编号分条）                                                  |
| params      | jsonb       | NO  |        | 结构化阈值/强键集合/纪律条（可执行参数）                                                            |
| version     | int         | NO  |        | 版本链                                                                              |
| is_active   | bool        | NO  |        | 启用开关（org+rule_type 内唯一激活）                                                        |
| updated_by  | bigint      | YES | FK     | 更新人                                                                              |
| preview_ref | varchar(64) | YES |        | 试算报告引用（历史样本回放对比）                                                                 |

约束：`CHECK rule_type IN (7 类)`；`UNIQUE(org_id, rule_type, version)`；部分唯一索引保证 org+rule_type 仅一行 is_active；params 非法阈值/白名单外强键入库前即拒（DB CHECK + 应用校验）；非法 prompt 回落默认并记 warnings。

### D3.7 `background_report` — 背调报告（M3-01）

| 字段             | 类型          | 可空  | 键   | 说明                                                       |
| -------------- | ----------- | --- | --- | -------------------------------------------------------- |
| id             | bigint      | NO  | PK  |                                                          |
| customer_id    | bigint      | NO  | FK  | →customer                                                |
| channel_scheme | varchar(32) | NO  |     | 渠道背调方案（M6-03/M8-02）                                      |
| evidence_chain | jsonb       | NO  |     | 8 层证据（企业主体→控制关系→经营能力→贸易行为→财务信用→司法风险→合规风险→交易身份），每条附来源+时间戳 |
| rating         | varchar(8)  | NO  |     | green / yellow / red                                     |
| compliance     | jsonb       | NO  |     | 制裁/出口管制/高风险国家/不可靠实体筛查结果（覆盖率 100%）                        |
| review_status  | varchar(16) | NO  |     | pending / approved（确认可开发）/ overridden（改判留痕）              |
| entry_points   | jsonb       | YES |     | 开发切入点                                                    |
| to_verify      | jsonb       | YES |     | 待核实清单（"未查到"明示覆盖局限）                                       |
| pdf_ref        | varchar(64) | YES |     | PDF 导出引用                                                 |
| reviewed_by    | bigint      | YES | FK  | 审核人                                                      |

约束：`CHECK rating IN ('green','yellow','red')`；`CHECK review_status IN ('pending','approved','overridden')`；红线命中 → 冻结 + 审批；未 approved 不进入主动触达。

### D3.8 `deal_record` — 赢单/输单（M3-05）

| 字段                 | 类型          | 可空  | 键     | 说明                                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | ----------- | --- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id                 | bigint      | NO  | PK    |                                                                                                                                                                                                                                                                                                                                                               |
| inquiry_id         | bigint      | NO  | UQ FK | →inquiry（**与询盘 1:1**：won／lost 即该询盘的终态记录，`UQ(inquiry_id)` 强制唯一，不支持一询盘多订单分层）                                                                                                                                                                                                                                                                                    |
| outcome            | varchar(8)  | NO  |       | won / lost                                                                                                                                                                                                                                                                                                                                                    |
| governing_doc_ref  | bigint      | YES | FK    | 主成交单据引用（→pi_contract）                                                                                                                                                                                                                                                                                                                                         |
| **close_evidence** | jsonb       | YES |       | **赢单唯一门禁依据**：`{kind（pi_countersign / customer_po / acceptance_email / platform_order，**四类均可**；IM 表态以截图归档计入 acceptance_email）, refs[]（扫描件/截图/导出件的 OSS 引用，**必须可归档留痕**）, confirmed_by_customer, received_at, **validated_by（须 sales_supervisor／sales_manager／gm 任一，且为归属人的严格上级；不设单证/商务专岗）**, validated_at, quotation_version_id, consistency_check（行项目与已批准版本一致）}` |
| lost_reason        | varchar(16) | YES |       | 原因码（lost 必填）                                                                                                                                                                                                                                                                                                                                                  |
| reviewed_by        | bigint      | YES | FK    | 输单复核人（销售主管）                                                                                                                                                                                                                                                                                                                                                   |
| erp_transfer       | varchar(16) | NO  |       | pending / success / failed（移交状态）                                                                                                                                                                                                                                                                                                                              |

约束：`CHECK outcome IN ('won','lost')`；

```sql
-- 赢单门禁 = 成交确认凭证齐备（成交后事项不在本平台范围，故无订单/收款字段）
ALTER TABLE deal_record ADD CONSTRAINT chk_won_gate CHECK (
  outcome <> 'won'
  OR (governing_doc_ref IS NOT NULL
      AND close_evidence ? 'refs'
      AND jsonb_array_length(close_evidence -> 'refs') > 0
      AND close_evidence ->> 'validated_at' IS NOT NULL
      AND close_evidence ->> 'kind' IN ('pi_countersign','customer_po','acceptance_email','platform_order')
      AND close_evidence ->> 'consistency_check' = 'pass')
);
```

**流程终点即本表**：`deal_record` 仅记录成交确认凭证、验证结论与输单原因；成交后的定金到账、尾款、发货、生产通知、开票与额度释放均属外贸 ERP 履约，本平台不建表、不预留字段、不提供工作台（PRD 十章「本期不做」）。**验证人级别与自确认**：`close_evidence.validated_by` 的角色须 ∈ {sales_supervisor, sales_manager, gm, owner}（owner 仅作层级顶端的兜底/受托场景；服务层依 `icap_user_role` 判定，前端仅按判定结果渲染上传/确认按钮），且 **`validated_by` 必须是 inquiry 归属人的严格上级**（见 D3.2「严格上级校验」）——**归属人不得自确认，同级与他人平级确认同样无效**；归属人为 owner（无上级）时由 `delegated_confirmer` 确认并记「缺上级·受托确认」告警；`validated_by`、`validated_at`、`refs[]` 全量写 `agent_audit_event` 留痕。 lost 须 lost_reason + reviewed_by；未复核输单不计入赢单率分母（口径见 PRD 9.1）。

### D3.9 `agent_audit_event` — 全链路审计（仅追加，M8-06）

| 字段          | 类型          | 可空  | 键   | 说明                                        |
| ----------- | ----------- | --- | --- | ----------------------------------------- |
| id          | bigint      | NO  | PK  |                                           |
| agent_task  | varchar(64) | NO  |     | Agent/任务 ID                               |
| stage       | varchar(16) | NO  |     | intent / plan / authorize / tool / output |
| action      | varchar(64) | NO  |     | 动作/工具                                     |
| decision    | varchar(8)  | YES |     | allow / ask / deny                        |
| rule_ref    | varchar(64) | YES |     | 命中规则                                      |
| dlp_result  | jsonb       | YES |     | DLP 命中/脱敏结果                               |
| payload_enc | bytea       | YES |     | 敏感载荷密文（PII/凭据不出网）                         |
| prompt_snap | jsonb       | YES |     | prompt 快照（可重放）                            |
| trace_id    | varchar(64) | NO  |     | 全链路追踪                                     |

约束：**仅追加**——`deny_audit_mutation()` 触发器拒绝 UPDATE/DELETE；保留 ≥2 年；可导出。

### D3.10 `ferry_task` — 跨境摆渡任务（M8-03）

| 字段              | 类型          | 可空  | 键     | 说明                                         |
| --------------- | ----------- | --- | ----- | ------------------------------------------ |
| task_id         | uuid        | NO  | PK/UQ | 对外幂等键                                      |
| attempt         | int         | NO  |       | 尝试次数（task_id+attempt 幂等）                   |
| direction       | varchar(8)  | NO  |       | cn→sg / sg→cn                              |
| prefix          | varchar(32) | NO  |       | tasks/ results/ meta/ shots/（防环）           |
| status          | varchar(16) | NO  |       | pending / running / success / failed / dlq |
| lease_until     | timestamptz | YES |       | 租约 + 心跳 TTL                                |
| search_keys     | jsonb       | NO  |       | 出境检索键（仅域名/公开公司名/公开主页 URL，非 PII）            |
| egress_manifest | jsonb       | YES |       | 出境字段清单（审计引用）                               |
| result_ref      | varchar(64) | YES |       | 回程结果 OSS 引用                                |

### D3.11 `feishu_event` — 飞书事件（M10）

| 字段        | 类型          | 可空  | 键       | 说明                                          |
| --------- | ----------- | --- | ------- | ------------------------------------------- |
| id        | bigint      | NO  | PK      |                                             |
| direction | varchar(8)  | NO  |         | outbound / inbound                          |
| type      | varchar(16) | NO  |         | notify / card_callback / message / material |
| dedup_key | varchar(64) | NO  | UQ(org) | message_id / event_id（幂等去重）                 |
| user_ref  | bigint      | YES | FK      | 关联 ICAP 用户（open_id 映射）                      |
| status    | varchar(16) | NO  |         | pending / processed / failed / degraded     |
| audit_ref | bigint      | YES | FK      | →agent_audit_event                          |

### D3.12 `knowledge_entry` — 知识条目主数据（M7-01/02/04，M7 唯一知识主数据）

| 字段             | 类型           | 可空  | 键       | 说明                                                                                          |
| -------------- | ------------ | --- | ------- | ------------------------------------------------------------------------------------------- |
| id             | bigint       | NO  | PK      | 知识 ID（引用溯源主键）                                                                               |
| entry_type     | varchar(16)  | NO  | UQ(组合)  | product（商品）/ cert（认证与合规）/ faq / script（谈判话术）/ value_point（跟进价值点）/ clause_tpl（PI 合同条款模板）；可扩展 |
| title          | varchar(200) | NO  |         | 条目标题                                                                                        |
| content        | jsonb        | NO  |         | 多语言内容 {lang: text}                                                                          |
| fields         | jsonb        | YES |         | 结构化字段（品名/型号/HS 编码/规格/MOQ/箱规/认证要求/付款/交期/质保…），**字段级 source_ref + 时间戳**                        |
| lang           | varchar(8)   | NO  |         | 主语言（检索分词依据）                                                                                 |
| evidence_level | varchar(12)  | NO  |         | **verified / pending / unverified**（低置信视同 unverified）                                       |
| confidence     | numeric(5,2) | YES |         | 置信度 0–100（低置信不得升 verified）                                                                  |
| source_type    | varchar(16)  | NO  |         | manual / doc_import（Excel·PDF）/ feishu_wiki（M10-07，**入库默认 unverified**）                     |
| source_ref     | varchar(256) | YES |         | 来源引用（文件/URL/文档 token）                                                                       |
| verified_by    | bigint       | YES | FK→user | 验证人（**无验证人不得置 verified**；商品/认证=市场部经理，话术/模板=销售部经理）                                           |
| verified_at    | timestamptz  | YES |         | 验证时间                                                                                        |
| valid_from     | timestamptz  | YES |         | 生效起（价格/交期/认证类必填）                                                                            |
| valid_to       | timestamptz  | YES |         | 有效期止；到期自动失效 + 复检提示（联动 M1 预警）                                                                |
| version        | int          | NO  | UQ(组合)  | 版本链（**新版本不覆盖已引用版本**）                                                                        |
| status         | varchar(16)  | NO  |         | active / expired / archived / rejected                                                      |
| review_cycle_d | int          | YES |         | 定期复检周期（天，可配置）                                                                               |
| embedding      | vector(1024) | YES | HNSW    | 多语言语义检索索引                                                                                   |
| tsv            | tsvector     | YES | GIN     | 全文检索（配合 pg_trgm 模糊）                                                                         |

约束：`CHECK entry_type IN ('product','cert','faq','script','value_point','clause_tpl')`；`CHECK evidence_level IN ('verified','pending','unverified')`；`CHECK status IN ('active','expired','archived','rejected')`；`CHECK (evidence_level <> 'verified') OR (verified_by IS NOT NULL AND verified_at IS NOT NULL)`（无验证人不得升已验证）；`UNIQUE(org_id, entry_type, title, lang, version)`；索引 org+entry_type+evidence_level+status、org+valid_to（到期扫描）、HNSW embedding、GIN tsv。
门控语义：承诺类（价格/交期/认证）检索条件 = `evidence_level='verified' AND status='active' AND (valid_to IS NULL OR valid_to > now())`；未命中则降级"仅内部参考/转人工"，禁止生成承诺。

### D3.13 `knowledge_verification` — 知识验证流水（M7-02，仅追加）

| 字段            | 类型          | 可空  | 键   | 说明                                          |
| ------------- | ----------- | --- | --- | ------------------------------------------- |
| id            | bigint      | NO  | PK  |                                             |
| entry_id      | bigint      | NO  | FK  | →knowledge_entry                            |
| entry_version | int         | NO  |     | 验证时的条目版本                                    |
| action        | varchar(16) | NO  |     | submit / approve / reject / revoke / expire |
| from_level    | varchar(12) | YES |     | 变更前证据等级                                     |
| to_level      | varchar(12) | NO  |     | 变更后证据等级                                     |
| actor_id      | bigint      | NO  | FK  | 操作人（approve/reject 须具 knowledge.verify 能力）  |
| reason        | text        | YES |     | 驳回/撤销理由（reject/revoke 必填）                   |
| trace_id      | varchar(64) | NO  |     | 追踪                                          |

约束：仅追加（UPDATE/DELETE 触发器拒绝）；`CHECK action IN ('submit','approve','reject','revoke','expire')`；approve 记录必须含 actor_id 且该 actor 具对应类型验证权限（应用 + 矩阵判定）。

### D3.14 `knowledge_reference` — 知识引用溯源（M7-03）

| 字段              | 类型          | 可空  | 键   | 说明                                                        |
| --------------- | ----------- | --- | --- | --------------------------------------------------------- |
| id              | bigint      | NO  | PK  |                                                           |
| entry_id        | bigint      | NO  | FK  | →knowledge_entry                                          |
| entry_version   | int         | NO  |     | 引用时的版本                                                    |
| evidence_level  | varchar(12) | NO  |     | 引用时的证据等级（审计快照）                                            |
| ref_scene       | varchar(16) | NO  |     | first_reply / followup / quote / pi / negotiate / insight |
| ref_target_type | varchar(16) | NO  |     | inquiry_draft / quotation / pi_contract / report          |
| ref_target_id   | bigint      | NO  |     | 引用产物 ID                                                   |
| is_commitment   | bool        | NO  |     | 是否承诺类（价格/交期/认证）引用——用于"未验证/过期引用=0"监控                       |
| was_expired     | bool        | NO  |     | 引用时是否已过期（应为 0；非 0 即告警）                                    |
| trace_id        | varchar(64) | NO  |     | 追踪                                                        |

约束：仅追加；索引 org+ref_target_type+ref_target_id、org+is_commitment+was_expired（监控查询）；指标"承诺类引用溯源率 100%"= 承诺类产物有引用记录的占比。

### D3.15 `work_calendar` — 工作日历与 SLA 计时基准（M6-06 页内）

| 字段             | 类型          | 可空  | 键       | 说明                                                           |
| -------------- | ----------- | --- | ------- | ------------------------------------------------------------ |
| id             | bigint      | NO  | PK      |                                                              |
| cal_date       | date        | NO  | UQ(org) | 日期（按 org 维护；多主体预留）                                           |
| day_type       | varchar(12) | NO  |         | work（工作日）/ rest（周休）/ holiday（法定假）/ makeup（调休补班，视同 work）      |
| tz             | varchar(40) | NO  |         | 时区（IANA，如 Asia/Shanghai）；同日期可按团队并存多行                         |
| team_scope     | varchar(32) | NO  |         | 适用团队/用户组标识（`default`=全组织回落）                                  |
| start_time     | time        | NO  |         | 工作时段起（默认 09:00）                                              |
| end_time       | time        | NO  |         | 工作时段止（默认 18:00）；start<end CHECK，允许午休（`lunch_break` jsonb 可空） |
| source         | varchar(16) | NO  |         | manual / imported（行政导入）/ fallback（自动回落，必须告警）                 |
| updated_by     | bigint      | YES | FK      | 维护人（行政/管理员）                                                  |
| effective_from | timestamptz | NO  |         | 版本生效时间（日历修改不回溯已产生的 SLA 判定，判定快照落 `funnel_event.payload`）      |

约束与实现要点：

- `UNIQUE(org_id, cal_date, tz, team_scope)`；`CHECK day_type IN ('work','rest','holiday','makeup')`；`CHECK end_time > start_time`；
- **纯函数库**（`libs/sla`，单测必覆盖）：`addWorkHours(t0, hours, ctx): t1`、`diffWorkHours(a, b, ctx): number`、`isWorkTime(t, ctx): bool`、`nextWorkInstant(t, ctx)`；跨日/跨月/跨节假日/调休补班/时区切换（含 DST）用例；
- **回落规则**：查询区间存在未维护年份 → 按"周一至周五 09:00–18:00（该 tz）"计算并**产生 M1-03-03 告警 + 飞书提醒**（`source=fallback` 不入库，仅运行时计算，避免污染真实日历）；
- **暂停（pause）语义**：红线挂起/客户明确延期/长假封盘登记为 `funnel_event(reason=pause_timing)`，投影器在计算 SLA 时扣除暂停区间并在明细标注"含暂停 X 小时"；恢复事件 `resume_timing`；
- 所有 SLA/停滞/预警/看板计时（`inquiry.stage_entered_at`、`first_response_at` 达标判定、`recycle_at`、审批 `due_at`）**必须调用本模块，禁止散落 `+24*3600e3` 之类自然时间常量**（Part B 加 lint 规则：业务域禁用裸毫秒常量）。

### D3.16 `quotation` — 报价单（版本链 + 成本构成 + 税则校验，M3-03-01/06，P1.1）

| 字段                     | 类型                     | 可空  | 键   | 说明                                                                                                                                                                                                                                       |
| ---------------------- | ---------------------- | --- | --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id / org_id            | bigint                 | NO  | PK  |                                                                                                                                                                                                                                          |
| inquiry_id             | bigint                 | NO  | FK  | →inquiry                                                                                                                                                                                                                                 |
| version                | int                    | NO  | UQ  | 版本链；**已批准版本不可覆盖**（改价即新版本）                                                                                                                                                                                                                |
| lines                  | jsonb                  | NO  |     | 品名/型号/HS 编码/规格/数量/单价/认证要求                                                                                                                                                                                                                |
| currency / incoterms   | varchar(8)/varchar(16) | NO  |     | 币种 / Incoterms 2020 + named place                                                                                                                                                                                                        |
| payment_terms          | varchar(32)            | NO  |     | 付款方式（联动付款风险矩阵档位）                                                                                                                                                                                                                         |
| leadtime_days          | int                    | NO  |     | 交期（承诺类，须 M7 已验证依据 + 人工审定）                                                                                                                                                                                                                |
| valid_until            | timestamptz            | NO  |     | 有效期（默认 15–30 天，到期自动失效标记 + 重报提示）                                                                                                                                                                                                          |
| moq / packing          | varchar/jsonb          | NO  |     | MOQ / 包装箱规                                                                                                                                                                                                                               |
| completeness           | jsonb                  | NO  |     | **要素完整性校验结果**（缺项清单，缺项禁止提审）                                                                                                                                                                                                               |
| approval_status        | varchar(16)            | NO  |     | draft / submitted / approved / rejected / locked                                                                                                                                                                                         |
| cost_snapshot          | jsonb                  | YES |     | **成本构成快照**：purchase_price_ex_tax / vat_rate / rebate_rate（HS 退税率，M7 引用+版本）/ rebate_amount / freight_insurance / duty_rate / duty_amount / commission / landed_cost / gross_margin / fx_rate_ref / computed_at；缺项即 `pending_pricing=true` |
| pending_pricing        | bool                   | NO  |     | **待核价标记**：为 true 时对外字段禁止渲染任何数字，AI 不得生成或补全价格/税率                                                                                                                                                                                           |
| tariff_check           | jsonb                  | YES |     | **税则与管制校验**：hs_code / destination / anti_dumping_hit / countervailing_hit / rate_ref（M7 条目+版本）/ sanction_hit / table_status（fresh·stale·missing）/ conclusion（pass·block_manual）/ checked_by                                              |
| internal_visible_scope | varchar(16)            | NO  |     | 核价与成本字段的可见性（RBAC 脱敏，默认 self/subtree，不含 sales_rep 同行）                                                                                                                                                                                     |

约束：`UNIQUE(org_id, inquiry_id, version)`；`CHECK approval_status IN (...)`；**`pending_pricing=true` 时 `lines[].unit_price` 为空或占位**（DB CHECK 或应用断言，违反即拒提交）；`tariff_check.conclusion='block_manual'` 时 `approval_status` 不可置 approved（门禁）；索引 org+approval_status、org+valid_until（失效扫描）。

### D3.17 `approval_flow` — 审批流实例（业务上级 + 会签，M3-03-03/07）

> 报价审批重构（迁移 0059）：会签不再按 `icap_user.duty_tag` 职能标签派单，改为产品类型驱动 + `quotation_signer` 指定账号 + 飞书提醒；`legal`/`tech` 会签取消，仅保留 finance（必签）/ product（非标加签）。

| 字段               | 类型          | 可空  | 键   | 说明                                                                                      |
| ---------------- | ----------- | --- | --- | --------------------------------------------------------------------------------------- |
| id               | bigint      | NO  | PK  |                                                                                         |
| doc_type         | varchar(16) | NO  |     | quotation / pi_contract / sample / credit / lost_review / term_change                   |
| doc_id           | bigint      | NO  |     | 单据 ID（+ 版本）                                                                             |
| doc_version      | int         | YES |     | 单据版本（批准即锁定该版本）                                                                          |
| node_kind        | varchar(12) | NO  |     | **supervisor（业务上级审批）/ countersign（会签）**                                               |
| signer_function  | varchar(12) | YES |     | node_kind=countersign 时必填：finance（所有报价必签）/ product（non_standard 非标加签）；supervisor 节点必为 NULL |
| level            | smallint    | NO  |     | 档位：0=self_decide（自决）/ 1=一级（sales_supervisor）/ 2=二级（sales_manager）/ 3=重大（gm；owner 可终审覆核） |
| route_reason     | varchar(64) | NO  |     | 路由依据快照（如 discount=12%>10%、amount≥USD50k、payment_risk=high、多档取最严）                        |
| assignee_id      | bigint      | YES | FK  | 处理人（会签节点取 `quotation_signer` 指定账号 + 无可用者时=升级目标 sales_manager→gm→owner）                   |
| status           | varchar(12) | NO  |     | pending / approved / rejected / escalated / upgraded_no_duty / voided                   |
| decided_at       | timestamptz | YES |     | 决策时刻（自决记录亦有值）                                                                           |
| comment          | text        | YES |     | 审批意见（驳回必填，回草稿）                                                                          |
| due_at           | timestamptz | NO  |     | 审批到期（**按 D3.15 工作日历计算，默认 ≤1 工作日**）；超时自动升级并留痕                                            |
| escalated_to     | bigint      | YES | FK  | 升级后处理人                                                                                  |
| trace_id         | varchar(64) | NO  |     | 追踪                                                                                      |

约束与判定：`CHECK node_kind IN ('supervisor','countersign')`；`CHECK (node_kind='countersign' AND signer_function IN ('finance','product')) OR (node_kind='supervisor' AND signer_function IS NULL)`；`CHECK status IN (...)`；

- **自决也生成记录**：命中自决阈值时由服务端插入 `level=0, node_kind='supervisor', assignee_id=submitter, status='approved', comment='within_threshold'`——下游门禁（PI 生成、对外发件、`deal_record` 校验）只认"存在批准记录"，缺记录即拦截；
- **阈值判定严格化**：折扣 ≤5% 自决、>5% 且 ≤10% 一级、>10% 或单票 ≥USD 50,000 或付款风险 high/extreme → 二级 + gm；**同时命中多档取最严档**（`level = max(命中档)`）；边界为闭区间按上式判定，配置落 `icap_setting`；
- **自批禁止**：`level>0` 且 `assignee_id=submitter` → 拒绝写入并改派上级（`status=escalated` 留痕）；
- **缺会签人**：`quotation_signer` 中无该职能启用账号 → 节点按 `sales_manager → gm → owner` 升级链指派且 `status=upgraded_no_duty` + 告警（不阻塞业务但必须留痕，验收项）；会签节点创建后经 `FeishuService.notifyUser` 推送提醒（尽力投递，未绑定/失败不阻断）；
- 索引 org+doc_type+doc_id、org+assignee_id+status（待办队列）、org+due_at（超时扫描）。

### D3.18 认证与会话表族（P1）

| 表                       | 字段清单                                                                                                                                             | 关键约束 / 说明                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `icap_role`             | id, org_id, code(9 角色), name, name_en, is_builtin, description, status                                                                           | `UNIQUE(org_id, code)`；`CHECK code IN (ops_specialist…system_admin)`；内置角色不可删（仅停用），删除内置角色即迁移校验失败                                    |
| `icap_user_role`        | id, org_id, user_id, role_code, granted_by, granted_at, expires_at                                                                               | `UNIQUE(org_id, user_id, role_code)`；**多角色并存 → 按 D3.2 判定式合成**；授予/撤销入审计；`expires_at` 支持临时授权（P2）                                     |
| `icap_session`          | id, org_id, user_id, token_hash, device_fp, ip, user_agent, created_at, last_seen_at, **idle_deadline, abs_deadline**, revoked_at, revoke_reason | `token_hash`（非明文）+ `UNIQUE(org_id, user_id) WHERE revoked_at IS NULL` 实现单点踢旧；登录/心跳/踢除事件写 `agent_audit_event`；过期判定以 DB 时间为准（不信任客户端） |
| `icap_password_reset`   | id, org_id, user_id, token_hash, temp_pwd_hash, channel(feishu_direct/oneshot_display), created_at, expires_at(=+24h), used_at, operator_id      | 临时密码只存哈希；一次性消费（`used_at` 非空即失效）；重置动作记操作人，**不记明文**                                                                                  |
| `icap_password_history` | id, org_id, user_id, password_hash, hash_algo, created_at                                                                                        | 滚动保留最近 5 条（超出删除最旧）；改密校验"≠最近 5 个历史口令"                                                                                               |
| `icap_setting`          | id, org_id, key, value(jsonb), category(auth/sla/guardrail/risk/dispatch), version, updated_by, updated_at                                       | `UNIQUE(org_id, key, version)` + 部分唯一索引保证单 active 版本；**参数越界回落默认并记 warnings**（与 rule_prompt 同纪律）                                    |
| `icap_user_closure`     | ancestor_id, descendant_id, depth, refreshed_at                                                                                                  | 由 `super_id` 递归展开（环保护、`depth ≤ 16`）；视图或物化表 + 变更后 5 分钟重建；`subtree` 范围过滤的唯一依据；重建记事件                                                  |
| `icap_role_permission_default` | org_id, role_code, capability, effect, scope, created_at                                                                                          | **角色权限默认基线快照**（迁移 0036）：`PK(org_id, role_code, capability)` + `FK role_code→icap_role.code`；`CHECK effect IN ('allow','deny')`、`CHECK scope IN ('self','team','department','company')`；供 M8-04「恢复默认设置」回灌。**与生效表 `icap_role_permission` 同步写入是新能力授予的强制纪律**（只写生效表会被回退抹掉，见 D3.2） |

### D3.19 采集与客户主数据表族（P1）

| 表                   | 字段清单                                                                                                                                                                                                                            | 关键约束 / 说明                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `collection_source` | id, org_id, channel_type, region(cn/sg), access_mode(api/imap/webhook/playwright), credential_ref(占位符), quota_rps, health(ok/degraded/down), last_pull_at, terms_note(平台条款摘要), owner_user_id                                    | 凭据仅存 KMS 密文引用（`credential_ref`），明文不落库；健康度与异常事件供 M1-01-02 重试/上报                                                                                        |
| `inquiry_raw`       | id, org_id, source_id, channel, external_ref, raw_subject, raw_body(text), attachments(jsonb), lang, received_at, fetched_at, triage_filter/triage_extract/triage_dedup(jsonb 结论), confidence, merged_into_inquiry_id, trace_id | **仅追加**（触发器拒绝 UPDATE/DELETE，纠错以补偿记录）；`fetched_at`（抓取）与 `received_at`（客户发出）分离，**SLA 锚点用有效询盘入库时刻**（`inquiry.created_at`）而非二者；`triage_filter` 内含 `category`（clean/噪声各类/`excluded_country`/`outside_target`/`blacklisted`）与 `countries`（归一后的 ISO-2 清单，M6-01-02 销售地区判定留痕）；`blacklisted` 为 M5-03 拉黑客户命中（M6-01-03）                            |
| `customer`          | id, org_id, company_name, country, region, type, level(ABCD/价值分层), credit_score, source_channel, owner_ref(投影), rfm(jsonb), aliases(jsonb), website, tax_no, merged_into_id, dedup_key_hash, admitted_at(NULL=未入册线索), admitted_by, admitted_source(diligence/manual/import), blacklist_state(blacklisted/released，NULL=从未拉黑), blacklisted_at, blacklisted_by, blacklist_reason, released_at, released_by, release_reason, embedding(vector), deleted_at      | `UNIQUE(org_id, dedup_key_hash) WHERE deleted_at IS NULL AND dedup_key_hash IS NOT NULL`（部分唯一，与 inquiry 同纪律）；合并走 `merged_into_id` 指针 + 可回滚合并日志，不做物理删除；黑名单列族（见迁移 0065）：`chk_cust_blacklist` 定值域，`chk_cust_blacklist_pair` 要求状态与对应的时间/原因配对（拉黑中必带 `blacklisted_at`+`blacklist_reason`，已解除必带 `released_at`+`release_reason`），`idx_customer_blacklisted` 为 `blacklisted` 部分索引；状态变更写 `agent_audit_event`（`tool_id='customer:blacklist'`）。入册列族（见迁移 0068）：M5-03 台账只收「背调通过」的客户——询盘过三道关仅建**查重锚点**（`admitted_at` 为空，③查重关与 M6-02 同单判定依赖 `customer.dedup_key_hash`/`inquiry.customer_id`，所以行必须存在），`diligence.review` 改判为 `approved`/`overridden` 时写 `admitted_at`+`admitted_source='diligence'` 完成入册（幂等，不刷新首次时刻），人工新增/批量导入落库即入册（`manual`/`import`）；`chk_cust_admitted_source` 定值域，`chk_cust_admitted_pair` 要求三列成组，`idx_customer_pending_admit` 服务「待背调确认」筛选 |
| `contact`           | id, org_id, customer_id, name, title, decision_role, email, phone, whatsapp, lang, tz, verify_state(jsonb 字段级：email/phone/wa 各 verification status·source·time), consent_state                                                  | 联系方式**字段级**验证状态（供 M2-01-07 与 M6-09 send.override 发件权限校验）；`UNIQUE(org_id, customer_id, lower(email)) WHERE deleted_at IS NULL AND email IS NOT NULL`                     |

### D3.20 沟通·草稿·队列表族（P1，指标事实源）

| 表               | 字段清单                                                                                                                                                                                                                                                                                                                                     | 关键约束 / 说明                                                                                                                                                                                                                              |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `message`       | id, org_id, inquiry_id, customer_id, contact_id, channel, external_msg_id, direction(in/out), msg_kind(first_reply/auto_receipt/followup2/followup3/quote_send/negotiate/other), body(text 密文可选), body_plain_ref, lang, sent_at, received_at, delivery_status(sent/bounced), read_at, last_touch_ref, sender_user_id, draft_id, trace_id | **触达类指标唯一事实源**（首响达标、3 次跟进覆盖率均从此表判定，**不新增 Activity/Task 表**）；`UNIQUE(org_id, channel, external_msg_id) WHERE external_msg_id IS NOT NULL`（幂等）；`msg_kind='auto_receipt'` **不计入首响**；发送成功回执缺失时 `delivery_status` 保持 pending 并参与 SLA 判定口径说明 |
| `inquiry_draft` | id, org_id, inquiry_id, kind(first_reply/followup2/followup3/quote_note), tier(info/commit), content_md, cited_knowledge(jsonb 引用条目+版本+证据等级), status(pending_review/approved/rejected/voided/sent), reviewer_id, reviewed_at, sent_message_id, last_touch_ref, model_ref, trace_id                                                       | `tier='commit'`（含价格/交期/认证承诺）→ 强制人工审定 + M7 门控校验（未验证/过期条目即拒）；`sent_message_id` 关联 `message` 形成"草稿→发送"闭环（覆盖率分子依据）                                                                                                                         |
| `review_queue`  | id, org_id, queue_type(low_confidence_triage/dedup_review/missing_elements/reject_appeal/level_fix/diligence_review/draft_review/countersign/pia_task/recycle_confirm/**escalate_leader**/**escalate_admin**/**region_review**), ref_type(inquiry/customer/raw/draft/deal/**collection_source**/**outbox_event**), ref_id, priority, assigned_role, assigned_user_id, **submitted_by_user_id**, created_at, due_at, closed_at, outcome(jsonb), sla_paused(bool)+pause_reason                        | 统一人工队列（M1 三工作台与 M4 预警共用）；`due_at` 由 D3.15 工作日历计算（如"人工复核 / 升级事项 ≤4 工作小时"）；`sla_paused` 支持暂停登记；关闭必须有 outcome（回流优化样本）；**升级链（M1-01-06 / M1-02-06）**：`escalate_leader` 由 `upperRole()` 取主角色同线最接近一档（专员→主管→部门经理，本线到顶回落 gm→owner）写入 `assigned_role`，`escalate_admin` 固定 `assigned_role='system_admin'`，`submitted_by_user_id` 记提交人（AI/系统自动入队为空）；工作台待办按 `assigned_role = ANY(本人角色) OR assigned_user_id = 本人` 路由；见迁移 0039（队列取值 + 提交人 + 能力）与 0040（ref_type 放宽到 varchar(32) 以容纳运维对象）；**`region_review`（M6-01-02）**由采集过滤的销售地区判定入队（目标清单非空而询盘国别不符，`priority=4`，见迁移 0064）                                                                                                                             |
| `workbench_task_config` | id, org_id, task_code, task_name, category(approval/operation), source_kind(approval_node/review_queue), source_ref, handler_roles(text[]), target_route, action_key, action_label, enabled, sort_order, note, created_at, updated_at, deleted_at | **工作台待办任务配置**（迁移 0032）：M1 三工作台的系统配置驱动待办行由此表生成（`source_kind='review_queue'` 映射队列类型、`'approval_node'` 映射 supervisor/countersign 节点）；`chk_wtc_ref` 强制 approval_node 只能取 supervisor/countersign、review_queue 必须填 source_ref；`handler_roles` 与 `assigned_role` 取交得出承接人，`target_route`+`action_key` 供前端“去处理”跳转；软删除（`deleted_at`）+ `enabled` 双控，`sort_order` 定面板内排序 |

### D3.21 治理·运行·集成表族（P1/P2）

| 表                 | 字段清单                                                                                                                                                                                                                      | 关键约束 / 说明                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `agent_policy`    | id, org_id, action, scope_pattern, effect(allow/ask/deny), is_hard_rule, matcher(jsonb OPA/Cedar), priority, updated_by, version                                                                                          | **`is_hard_rule=true` 不可被终端用户或 Agent 会话降级**（写入时校验 + 启动自检）；deny 与三态判定顺序固定；变更即时生效并留痕              |
| `data_snapshot`   | id, org_id, trace_id, round, table_name, row_pk, before(jsonb 密文), after(jsonb 密文), actor_id, batch_size, approver_id, created_at                                                                                         | 批量写阈值（默认 >50 行）需 `approver_id`；**整轮回滚以 trace_id+round 为单位**；快照密文存储（PII/成本不出域）                   |
| `consent_record`  | id, org_id, purpose, channel, subject_type(email/phone/wa), subject_hash, state(granted/revoked), source, evidence_ref, ts, expires_at                                                                                    | 退订按 `subject_hash`（HMAC-SHA256，密钥来自 KMS）生效，跨表一致；`state='revoked'` 时发件前置校验拦截（发送前发件权限校验联动）           |
| `outbox_event`    | id, org_id, topic, payload(jsonb), dedup_key, created_at, dispatched_at, attempts, last_error, status(pending/dispatched/failed/dead)                                                                                     | 与业务表**同事务**写入（禁止先写后发）；relay 投递 BullMQ，指数退避 + DLQ；保证"归属变更→投影同步""阶段事件→投影重放"最终一致；积压量入监控（B4）        |
| `pi_contract`（P2） | id, org_id, inquiry_id, type(PI/contract), quotation_id, quotation_version, doc_no, terms(jsonb 付款/交期/质保/索赔/不可抗力/管辖), bilingual_ref, governing_doc_ref, account_verify_state(pending/verified/flagged), file_ref, version | P1.1 仅人工上传归档（`file_ref` + 版本，AI 起草随 P2）；**收款账户变更需二次核验 + 会签**（防改账户诈骗）；`governing_doc_ref` 支撑赢单门禁 |
| `sample`（P2）      | id, org_id, inquiry_id, fee_tier(free_cod/paid/offset), approval_id, sample_pi_id, carrier, tracking_no, shipped_at, signed_at, feedback_at, feedback_result, cost, cost_currency                                         | 签收事件自动写回漏斗（S6→S7）；签收后 3 工作日/7 工作日跟进任务（M6-06 工作日历计时）；成本归集到客户/询盘（供样品 ROI）                             |

### D3.22 建表批次映射（消除"迁移时细化"悬空项）

| 批次   | 时点（Part E 工作包）              | 表                                                                                                                                                     |
| ---- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| M-01 | WP-02（P1.0 首周）              | icap_role, icap_user_role, icap_role_permission, icap_user, icap_session, icap_password_reset, icap_password_history, icap_setting, icap_user_closure |
| M-02 | WP-03（P1.0）                 | work_calendar, rule_prompt, collection_source, outbox_event, data_snapshot, agent_policy                                                              |
| M-03 | WP-04/05（P1.0）              | customer, contact, ownership, inquiry_raw, inquiry, funnel_event, review_queue                                                                        |
| M-04 | WP-12/12A/11（P1.1）          | message, inquiry_draft, background_report, knowledge_entry, knowledge_verification, knowledge_reference                                               |
| M-05 | WP-13（P1.1）                 | quotation, approval_flow, consent_record                                                                                                              |
| M-06 | WP-10/16（P1.0 摆渡 / P1.1 飞书） | ferry_task, feishu_event, agent_audit_event                                                                                                           |
| M-07 | WP-21/22/23/24/30/31（P2）    | pi_contract, sample, deal_record 赢单门禁列                                                                                                                |

> 每个批次在 Prisma migration 中**必须同时提交**：字段 CHECK、部分唯一索引、触发器（仅追加/投影保护）、RLS 策略与回滚脚本；未附带对应用例的迁移不可合并（Part B 门禁）。至此 **37 张自建表全部有明确字段口径**，其中 17 张给出逐字段字典（D3.1–D3.17），20 张给出字段清单 + 关键约束（D3.18–D3.21）。

## D4. 关键值域与状态机

| 表.字段                                                    | 值域                                                                                                       | 说明                                                                                                                                   |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `inquiry.funnel_stage`                                  | **S1→S2→S3→S4→S5→S6→S7→S8**；lost 终态                                                                      | 八级漏斗；S7 条件阶段；跳级仅 S6→S8/S5→S8；回退仅 S6→S5/S7→S6；lost 可从任意阶段进入                                                                           |
| `inquiry.level`                                         | A / B / C / D                                                                                            | A≥80 / B 60–79 / C 40–59 / D<40（五维加权评分）                                                                                              |
| `inquiry.filter_state`                                  | pass / review / reject                                                                                   | 三道关①过滤；review 转人工，reject 入废单库可申诉                                                                                                     |
| `inquiry.dedup_state`                                   | different / same_inquiry / review                                                                        | 三道关③查重；同客户同询盘合并，不同客户不合并，疑似不静默合并                                                                                                      |
| `background_report.review_status`                       | pending / approved / overridden                                                                          | 未 approved（确认可开发）不进入主动触达                                                                                                             |
| `inquiry_draft.status`                                  | pending_review → approved / rejected / voided                                                            | 无自动发送路径；承诺档（commit）受背调红线与知识门控约束                                                                                                      |
| `deal_record.outcome`                                   | won / lost                                                                                               | **won 门禁=成交确认凭证齐备**（客户回签 PI／PO／接受记录 + governing_doc_ref + 已批准版本一致 + 无未解除红线）；**won 即流程终点**，成交后的订单与收款事项不在本平台范围内（不建字段）；lost 须原因码 + 主管复核 |
| `close_evidence.kind` / `.validated_by`                 | 四类均可（pi_countersign·customer_po·acceptance_email·platform_order）/ 销售主管及以上、且必须是归属人的**严格上级**（不得自确认、不得同级确认） | 赢单唯一门禁依据；纯口头无记录不入库，IM 表态以截图归档计入 acceptance_email                                                                                     |
| `ownership.owner_person_id`                             | 归属唯一权威源                                                                                                  | `inquiry.owner_person_id` 为只读投影，不一致以 ownership 为准 + 对账告警                                                                             |
| `approval_flow.node_kind / level`                       | supervisor·countersign；0 self_decide / 1 / 2 / 3                                                         | 自决亦生成已批记录；多档命中取最严；`level>0` 禁止自批；countersign 须 signer_function + quotation_signer 指定账号派单                                                                           |
| `quotation.pending_pricing` / `tariff_check.conclusion` | true·false / pass·block_manual（+ table_status fresh·stale·missing）                                       | 待核价时对外不渲染数字、AI 禁生成价格；block_manual 不可置 approved；税表 stale/missing → 强制人工确认                                                             |
| `work_calendar.day_type`                                | work / rest / holiday / makeup                                                                           | SLA、停滞、预警、审批到期、公海回收计时的唯一基准；未维护年份回落"周一至五 9–18"并告警                                                                                     |
| `ownership.pool`                                        | public / private                                                                                         | 公海全员可见、私海范围内可见；保护期/回收独立于漏斗阶段                                                                                                         |
| `rule_prompt.rule_type`                                 | collect_filter/dedup/diligence/assign/pool/stage_timeout/send_perm                                       | 七类 prompt 规则（`rule_type` 七类枚举）；**第八类工作日历走 `work_calendar` 表（维护入口 M6-06 页内），不入 prompt**                                                                   |
| `time_unit`（rule_prompt 阈值字段 / `libs/sla`）              | work_hour / work_day / calendar_hour / calendar_day / realtime                                           | 每条限时规则显式声明单位；SLA 类默认 work_*；保护期=calendar_day、回收=calendar_hour、令牌与会话与安全项=calendar_hour、技术型=realtime                                   |
| `agent_audit_event.stage`                               | intent / plan / authorize / tool / output                                                                | 全链路五阶段留痕，仅追加                                                                                                                         |
| `ferry_task.status`                                     | pending → running → success / failed / dlq                                                               | 租约过期可重领；task_id+attempt 幂等                                                                                                           |
| `agent_policy.decision`                                 | allow / ask / deny                                                                                       | is_hard_rule=true 只能 deny/ask，业务不可降级                                                                                                 |
| `icap_role.code`                                        | 9 角色（含 system_admin；owner/gm 分设）                                                                         | 能力点由 icap_role_permission 授予；deny 优先                                                                                                 |
| `icap_role_permission.effect/scope`                     | allow/deny；self/subtree/org                                                                              | 后端逐请求复核；越范围 403；含 `knowledge.view/submit/edit/verify`                                                                                |
| `knowledge_entry.entry_type`                            | product / cert / faq / script / value_point / clause_tpl                                                 | 六类条目（M7-01/M7-05）；可扩展                                                                                                                |
| `knowledge_entry.evidence_level`                        | **verified / pending / unverified**（低置信视同 unverified）                                                    | 三级证据；承诺类仅 verified 可用（M7-02 系统门控）                                                                                                    |
| `knowledge_entry.status`                                | active / expired / archived / rejected                                                                   | 到期自动 expired 并推复检；expired 不可被引用                                                                                                      |
| `knowledge_verification.action`                         | submit / approve / reject / revoke / expire                                                              | 验证工作流；approve 须 knowledge.verify 权限且留验证人                                                                                             |
| `knowledge_reference.ref_scene`                         | first_reply / followup / quote / pi / negotiate / insight                                                | 引用场景；`is_commitment=true` 用于承诺类溯源与越权引用监控                                                                                             |

**八级漏斗状态机纪律（PRD 4.2）：** 阶段推进由业务事件驱动自动更新（自动更新率 ≥90%）；人工改阶段须填理由并留痕；同一客户多条询盘独立走漏斗；客户级 360°（M5-04）只读聚合；停滞 = 阶段内无有效动作超阈值（M6-06 配置）；公海回收/保护期到期独立于漏斗阶段计算。**阶段值只由 `funnel_event` 投影产生（D3.4 写路径保护三件套），业务接口无直写入口；每日对账 + 一键重放修复。**

**SLA 计时口径纪律：** 全系统所有限时（首响 A 级 ≤4 工作小时 / 其余 ≤24 工作小时、人工复核 ≤4 工作小时、分派 ≤1 工作小时、深调 ≤1 工作日、报价准备 ≤2 工作日、审批 ≤1 工作日、停滞 7/14 工作日、样品签收后 3/7 工作日跟进）统一：① 单位为**工作小时/工作日**，技术型时限（三道关 ≤5 分钟、快调 ≤60 秒、草稿 ≤5 分钟）为实时；② **口径例外（明确不套工作日历）**：安全型与技术型时限——密码重置令牌 24h、会话空闲 30 分钟/绝对 12 小时、登录锁定 15 分钟、看板延迟、摆渡一致性延迟；以及**业务窗口参数**——公海保护期（新分配 3–7 天/有沟通 30 天/有商机 60 天）与领取后 48 小时未首触回收（M6-05），按**自然日/自然小时**计（回收类以"是否发生有效沟通"为业务判据，不受节假日影响对客户更宽容），两类口径在 `rule_prompt` 配置项以 `time_unit ∈ {work_hour, work_day, calendar_hour, calendar_day, realtime}` 显式声明，禁止隐式假设；③ 首响类锚点=**有效询盘入库时刻**，阶段类锚点=**`stage_entered_at`**；④ 一律经 `libs/sla` 的 `work_calendar` 纯函数计算，**业务域禁止裸毫秒/小时常量**（lint 阻断）；⑤ 深调与首响**并行计时不叠加**，仅红线挂起可暂停（登记 pause/resume 事件）；⑥ 达标判定结果快照落 `funnel_event.payload`，日历后续修改不回溯已产生的判定。

**知识证据状态机纪律（M7-02/M7-04）：** 提交→待验证（pending）→已验证（verified）/驳回（rejected，附理由）；升 verified 必须有验证人 + 验证时间（DB CHECK 强制）；verified 条目到期自动置 expired 并推复检任务（联动 M1 预警），expired 不可被检索引用；版本链不可覆盖已引用版本，变更 100% 留痕；承诺类（价格/交期/认证）检索**仅召回 verified 且未过期条目**，绕过路径应为 0；每次引用写 `knowledge_reference`（知识ID+版本+证据等级+是否承诺类）；飞书 Wiki 等外部源入库默认 unverified，须经验证工作流升级。

## D5. 行级安全（RLS）与不可变审计

- 37 张自建表全部启用 RLS；隔离谓词 `org_id = current_org_id()`（读会话变量 `app.org_id`）。
- 应用必须用非属主角色 **`icap_app`** 连接（属主/超级用户绕过 RLS）；每会话先 `SET app.org_id = '1'`（事务内 `SET LOCAL`），否则查询返回 0 行。
- **专用写入角色**：`icap_projection`（仅可写 `inquiry.funnel_stage/stage_entered_at`）与 `icap_ownership_sync`（仅可写 `inquiry.owner_person_id`）为独立数据库账号，投影器与归属同步器使用专用连接池；`icap_app` **不具备**这两列的 UPDATE 权限（列级 `GRANT UPDATE(...)`），构成"应用误写不可能 + 触发器兜底"双层。
- `agent_audit_event`/`funnel_event`/`knowledge_verification`/`knowledge_reference`/`inquiry_raw` 由触发器拒绝 UPDATE/DELETE（仅追加）；`updated_at` 由 `trg_set_updated_at` 自动维护；**`trg_inquiry_projection_guard` 拒绝非投影账号变更投影列**（D3.4）。
- person/department 只读：GRANT 仅 SELECT 给 icap_app，不授 INSERT/UPDATE/DELETE。
- 知识条目写权限按能力点细分：`knowledge.view`（读）/`knowledge.submit`（提交待验证）/`knowledge.edit`（编辑条目）/`knowledge.verify`（验证/驳回，商品·认证=市场部经理，话术·模板=销售部经理）；未持 verify 能力者不得将条目置 verified（应用 + DB CHECK 双重约束）。

## D6. 向量与检索

- `inquiry.embedding`、`knowledge_entry.embedding` 为 `vector(1024)`（pgvector 0.8.7）；Prisma 声明 Unsupported，读写走原生 SQL。
- HNSW 索引余弦距离（`vector_cosine_ops`）；Prisma 无法表达 hnsw，`migrate diff` 误报 DROP 须手工删除。
- 全文检索 tsvector + pg_trgm（公司名别名/地址模糊匹配；知识条目多语言分词）；其余走 btree 组合索引。
- **M7 RAG 检索管线**：向量 + 全文混合召回 → 重排 → **证据三级过滤**（承诺类仅 `verified` + `active` + 未过期）→ 输出引用清单（知识ID+版本+证据等级）；命中不足时降级"仅内部参考/转人工"，禁止生成承诺；检索命中率/采纳率与"未验证·过期引用数（应 0）"纳入监控。

## D7. 使用约定

1. **连接身份**：业务代码一律用 `icap_app`，不用 postgres（属主绕过 RLS）；连接串见 `.env` 的 `ICAP_DATABASE_URL`，口令不入库。
2. **会话上下文**：每次取连接先 `SET app.org_id = '1'`。
3. **写入纪律**：审计/漏斗事件只追加；草稿恒 pending_review 不自动发送；硬规则策略不可改 allow；赢单门禁不通过禁止置 S8（**门禁=成交确认凭证齐备，且凭证验证人须销售主管及以上、不得为归属人本人；四类凭证均可但必须可归档留痕**）；撞单拦截 100%；**`inquiry.funnel_stage/stage_entered_at/owner_person_id` 为投影列，业务代码无写权限（列级 GRANT + 触发器双层，D3.4/D5）**；**唯一键一律使用部分唯一索引（`WHERE deleted_at IS NULL`），软删/归档不占位，同一外部业务键走"复活 + 新版本链"而非新建**（D3.3）；**所有限时计算经 `libs/sla` + `work_calendar`，禁止裸时间常量**（D4/D3.15）。
4. **PII**：敏感载荷存密文（payload_enc/before_enc/after_enc）；凭据/同意台账只存哈希或尾号，禁止明文落库；临时密码明文只出现一次（飞书直发本人），不落库/不进日志/不进审计。
5. **人事只读**：person/department 不写入、不改结构；person_ref 逻辑引用应用层校验。
6. **知识治理**：M7 为唯一知识主数据，M3 的商品库/条款模板库/价值点库**引用不复制**（禁止另建副本表）；承诺类生成只允许引用 `verified` 且未过期条目，绕过路径应为 0；每次引用必须写 `knowledge_reference`；升 verified 必带验证人+验证时间；到期自动失效并推复检；飞书 Wiki（M10-07）等外部源入库默认 `unverified`。
7. **迁移**：结构变更以 `packages/db/migrations` 为准；迁移前 pg_dump 备份；HNSW 手工维护。
8. **字典维护**：字段/约束/索引变更后重新反查生成数据字典（独立文档），版本递增，旧版保留。

---

# Part E — 分阶段实施计划（P1/P2/P3，逐条映射 PRD 功能）

> 严格对齐 PRD V1.4 第十章路线图与第六章优先级。M6/M7/M8 治理与知识能力 P1 起贯穿内建。每个工作包（WP）标注：覆盖 PRD 功能号、交付物、依赖、验收要点。

## E0. 长周期外部依赖与并行启动清单（P1.0 第 1 周即发起）

> 这些项**不受研发工时控制**，按周/月计；若不在 P1.0 并行启动，P1.1 的验收项（红线拦截、首响送达、真实数据出境、临时密码直发）必然落空。责任人为"研发对接人 + 业务/行政责任人"双签。

| #   | 依赖项                                           | 量级       | 影响 PRD/PDP 面                   | 启动时点    | 未就绪时的降级方案（不静默放行）                                               |
| --- | --------------------------------------------- | -------- | ------------------------------ | ------- | -------------------------------------------------------------- |
| D1  | 飞书企业自建应用创建 + 权限（im/contact/authen/卡片/事件长连接）审批 | 数天\~数周   | M10-01/02/03（P1）、M10-04/05（P2） | P1.0 W1 | 通知回落邮件+站内；临时密码走"一次性展示+线下转交"（M9-04 兜底）并告警                       |
| D2  | B2B 平台 API/账号授权（阿里国际站/MIC/环球资源）               | 数周       | M2 采集完整度、M8-01                 | P1.0 W1 | 首批仅邮箱+官网表单，平台渠道灰度启用；采集遵守平台条款与频率限制                              |
| D3  | 制裁/管制名单源与海关·资信数据（UN/OFAC/EU、中信保/邓白氏）签约开通      | 数周       | M3-01-02 合规筛查覆盖率 100%          | P1.0 W1 | **P1.1 上线门禁**：至少一家名单源可用才开红线拦截；未就绪期间以人工清单兜底并在报告明示覆盖局限           |
| D4  | 反倾销/目的国税则与退税率数据（M7 条目来源）                      | 数周\~数月   | M3-03-06 含税条款校验                | P1.0 W2 | `tariff_check.table_status=missing/stale` → 强制人工确认，禁止 AI 出数字   |
| D5  | 邮件通道：独立 IP 购买与预热、SPF/DKIM/DMARC 配置            | 2\~4 周预热 | M3-02-01/05 首响送达、防封号           | P1.0 W1 | 预热期限量发送（低频+小批量），未通过校验的域名不得发正式首响                                |
| D6  | 数据出境合规路径判定（安全评估/标准合同备案/保护认证三选一）               | 数月       | M8-03 摆渡、8.1 跨境架构              | P1.0 W1 | **P1 上线门禁**：结论未出前，新加坡节点仅处理脱敏样本联调，真实客户数据不启用出境链路                 |
| D7  | PIA 个人信息保护影响评估（法务/行政配合）                       | 数周       | 第七章跨境合规、M8-06 审计口径             | P1.0 W2 | **属 P1 上线门禁**；未出具结论不得对真实数据上线（Part C 门禁）                        |
| D8  | 等保定级与测评适用性确认（内部系统）                            | 数月       | 部署形态、网络准入                      | P1.0 W3 | 以"内网/VPN 准入 + 二级自评估"起步，不阻塞 P1 试点；对外可达形态变更即重新定级                 |
| D9  | ICP 备案                                        | 数月       | 对外公网服务时才适用                     | 判定后     | **当前判定：企业内部 + 内网/VPN 准入 → 不适用**；若开放外部/客户账号访问立即触发重新评估（含等保与出境范围） |

## E1. P1 — 首期（**P1.0 + P1.1 共 16 周 · ≈1105 人日 @7.5 FTE**）

> **分期理由**：P1 若不分段，19 个工作包（含身份、治理、知识库、护栏、飞书、跨境）压在同一期不可执行，且合规上线门禁项无法与底座分别验收。P1.0 交付**底座与最小链路**（无外部数据源也可完成联调），P1.1 交付**转化闭环与合规上线门禁**，两期各自可独立验收、可独立试点。

### E1.1 P1.0 — 底座与最小链路（8 周，≈505 人日）

**目标**：身份与权限（含判定式与加固）· 工作日历与 SLA 内核 · 数据底座与迁移 · 采集与三道关 · 漏斗事件溯源与投影写保护 · 主数据 · 摆渡与自检基线；**同时并行发起 E0 全部长周期依赖**。

| WP     | 工作包                 | 覆盖 PRD 功能号                           | 交付物                                                                                                                                  | 依赖             | 人日  | 验收要点（PRD 口径）                                                                                     |
| ------ | ------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | -------------- | --- | ------------------------------------------------------------------------------------------------ |
| WP-01  | 脚手架 + 治理基线          | M8 全量基线、M6 规则基线、Part B/C             | monorepo + GitHub Actions 单流水线 + Docker Compose 部署/回滚脚本 + 可观测 + Nginx 入口 + agent-core 骨架 + 安全基线（护栏/钩子/三态/注入/DLP/审计/软删除快照）            | 无              | 60  | 高危动作前置拦截 100%；非管理员访问设置 403；DB 自检不可用明确报错                                                          |
| WP-02  | 身份与登录（含口令与会话加固）     | M9-01/02/03/04/**05**(P1)、M8-04      | M-01 迁移（icap_* 9 表）+ auth 模块（**Argon2id/bcrypt≥12、失败锁定与 IP 限流、空闲 30min/绝对 12h 双超时、CSRF、二次因子验证码**）+ 登录/改密/角色跳转/重置前端                   | WP-01          | 85  | 未登录不可访问业务；哈希不落明文；首登强制改密不可跳过；四类角色跳转正确；单点踢旧；重置旧会话失效 + 临时密码 24h + 审计 100%；**锁定/双超时/CSRF/二次因子用例全通过** |
| WP-02A | 权限判定式与范围闭包          | PRD 3.2/3.3、M8-04                    | `authorize()` 纯函数 + `icap_user_closure` 闭包 + 中间件 + **≥40 例数据驱动用例矩阵（CI 阻断）** + 自决记录生成 + **`is_strict_superior()` 严格上级校验（自确认/同级确认拒绝）** | WP-02          | 45  | 多角色/deny 优先/scope 并集/默认拒绝 100% 通过；越范围 403 入审计；层级环保护单测通过；**同级确认与自确认用例各 ≥2 例全部被拒**                 |
| WP-03  | 工作日历与 SLA 内核        | **M6-06**（超时规则与页内工作日历）          | `work_calendar` 迁移 + `libs/sla` 纯函数（addWorkHours/diffWorkHours/pause）+ 回落告警 + M6-06 页内日历维护                                                  | WP-01          | 30  | 跨节假日/调休/DST 用例与人工核算一致；未维护年份 100% 告警；业务域裸时间常量 lint 阻断生效                                           |
| WP-04  | 全渠道采集 + 台账          | M2-01-01、M2-03、M2-04、M8-01、M2-02(手动) | ingest 模块 + 渠道适配器（邮件 IMAP/平台 API/官网 Webhook）+ collection_source/inquiry_raw（M-02 迁移）+ 手动新增                                           | WP-01          | 95  | 新渠道消息 ≤1 分钟入库；台账只读留痕；手动新增不绕过三道关；异常重试幂等                                                           |
| WP-05  | 三道关 + 分级 + 画像       | M2-01-02/03/04/06/07(P1)、M6-01/02    | triplegate 模块 + 三道关 Agent + 画像 Agent + inquiry/customer/contact + review_queue + 评分权重 + **部分唯一索引与同键复活流程（D3.3）**                      | WP-04          | 90  | 识别 ≥90%/召回 ≥95%；跨渠道合并 ≥95%；分级人工一致 ≥85%；每条结论附理由 + traceId；疑似不静默合并；**软删记录不阻塞同键复活**                 |
| WP-06  | 智能分派 + 公私海（归属权威源）   | M6-04/05、M2-01(归属)                   | assign 逻辑 + 分派匹配 Agent + ownership（**唯一权威**）+ 撞单拦截 + 保护期/回收（按工作日历）                                                                   | WP-05          | 45  | 撞单拦截 100%；兜底入公海；保护期/回收按配置 + 回收前提醒；**ownership→inquiry 投影同步一致**                                   |
| WP-07  | 漏斗事件溯源 + 投影写保护 + 对账 | M2-01-05、PRD 8.3                     | funnel_event + 投影器（专用 DB 角色）+ `trg_inquiry_projection_guard` + **每日对账与一键重放** + 停滞预警                                                  | WP-05/06、WP-03 | 50  | 业务接口无直写入口（用例证明）；自动更新率 ≥90%；对账差异 <0.1% 且 24h 内清零；跳级/回退留痕                                          |
| WP-08  | 三视角工作台（最小集）         | M1-01/02/03 队列与异常、M1-01-05/06、M1-02-05/06                    | workbench 模块 + 三视角前端（顶部统计/待处理队列/下属升级/今日新增/公海/异常/预警/规则全量）+ `POST /workbench/escalate`、`POST /workbench/collect`                                                                                               | WP-04…07       | 60  | 登录首屏即见本角色队列；队列状态延迟 ≤1 分钟；异常重试幂等                                                                  |
| WP-09  | 人员/客户主数据            | M5-01/02/03                          | identity-admin + customer 模块 + 人员表/工作统计 + 客户主数据/多源导入查重 + **报价会签人指定入口（quotation_signer，M9-11）**                                                           | WP-02A/05      | 40  | 人员在线延迟 ≤1 分钟；客户入库率 ≥98%；导入查重拦截重复建档；会签人指定仅 admin 且留痕                                        |
| WP-10  | 跨境摆渡基线 + DB 自检      | M8-03/07                             | ferry 模块 + ferry_task + OSS CRR + HTTPS 回调 + crawler-worker(新加坡)骨架 + 自检项（含投影/对账/日历健康度）                                               | WP-01/04       | 45  | 摆渡幂等防环、DLQ 可处理；出境清单 100% 入审计；**真实数据出境待 D6/D7 结论前仅脱敏样本**                                          |

**P1.0 里程碑验收**：未登录不可访问任何业务接口；权限判定式用例矩阵 100% 通过；跨节假日 SLA 与人工核算一致；漏斗 100% 由事件投影产生（无直写路径、对账可重放修复）；归属唯一源生效（ownership↔inquiry 一致）；采集到入库 ≤1 分钟；E0 十项依赖全部发起并有状态跟踪。

### E1.2 P1.1 — 转化闭环与合规上线门禁（8 周，≈600 人日）

**目标**：背调与合规筛查（名单源到位）· 知识门控首响 · 报价单与审批（含成本链与会签）· 知识库最小集 · 基础看板 · 安全护栏与风控闸门全量 · 飞书出站 · **外贸工具箱首批 5 项（M1-04-01…05，纯本地计算、不落库）** · **PIA 与出境路径文档定稿（上线门禁）**。

| WP     | 工作包                       | 覆盖 PRD 功能号                                 | 交付物                                                                                                                                                                                                                | 依赖                 | 人日  | 验收要点（PRD 口径）                                                                                                                                                   |
| ------ | ------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ | --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WP-11  | 背调 + 合规 + 审核              | M3-01-01/02/03/04(P1)、M6-03、M8-02          | diligence 模块 + 背调 Agent + 合规筛查（名单源 D3）+ background_report + 审核状态机 + 红线冻结与**首响计时挂起**                                                                                                                                | WP-06              | 80  | 快调 ≤60 秒且每条结论附来源；红线拦截 100%；未确认可开发不进入触达；筛查覆盖率 100%（名单源未到位时明示人工清单并告警）                                                                                            |
| WP-12A | **知识库最小集**                | **M7-01/02/03（P1）**                        | knowledge 模块（条目管理/多语言+附件/字段级来源/**税则·退税率条目类型**）+ 证据三级与验证工作流 + agent-core RAG 检索服务（向量+全文+重排+证据过滤）+ knowledge_entry/verification/reference 迁移 + 首批内容录入                                                                | WP-01/02/09        | 95  | 承诺类生成仅引用已验证知识（**绕过路径=0**）；未验证条目无验证人不得升已验证；每次引用可溯源（知识ID+版本+证据等级）；检索命中不足时降级不生成承诺                                                                                 |
| WP-12  | AI 首响（知识门控 + 人工审定）        | M3-02-01/05(P1)、M6-09（send.override）                      | followup 模块 + 首响 Agent + **M7 RAG 证据门控接入** + inquiry_draft + 发件权限校验 + 通道合规（D5 预热就绪）                                                                                                                                | WP-11、WP-12A、WP-03 | 50  | 首响草稿 100% 人工审定 + 执行前授权；承诺类强制审定且仅引用 M7 已验证知识；发件权限越权 100% 拦截；**首响达标按工作小时且锚点=有效询盘入库**；SPF/DKIM/DMARC 校验通过                                                         |
| WP-13  | **报价单 + 审批流 + 成本链 + 会签**  | M3-03-01/03/**06(P1 切片)**/**07(P1 财务·法务)** | quotation（含 `cost_snapshot`/`pending_pricing`/`tariff_check`）+ approval_flow（含 node_kind、自决记录、多档取最严、缺会签人升级）+ 要素完整性校验 + 核价脱敏 + 待办队列与超时升级                                                                            | WP-02A/12A/03      | 95  | 缺要素禁止提审；**缺成本项 0 例含 AI 生成数字**；已批准版本不可覆盖；自决单据 100% 有已批记录；`approver=submitter` 且非自决档 0 例；反倾销/税表过期一律转人工                                                           |
| WP-14  | 风控闸门 + 安全护栏全量             | M8-05/06                                   | 付款风险矩阵/折扣/大额/红线/高风险条款阈值配置与测试集；入站注入清洗、DLP、三态授权、审计回放与导出（**含权限判定式越权用例**）                                                                                                                                              | WP-02A/12          | 75  | 高危动作 100% 前置确认或拦截且不受多轮对话绕过；PII/凭据/成本 DLP 覆盖；测试集保存前 100% 跑通；审计可按 traceId 回放                                                                                     |
| WP-15  | 基础 BI 看板（PRD 9.1 口径）      | M4-01/02/03                                | analytics 模块 + 物化视图 + 漏斗/运营/销售图表 + **首响达标率、3 次跟进覆盖率、成交周期（中位+P90）口径实现** + 每日对账差异看板                                                                                                                                  | WP-07/12/03        | 55  | 看板延迟 ≤5 分钟；口径与 PRD 9.1 一致（抽查 100 条无偏差）；**不新增第二套触达事实表**                                                                                                         |
| WP-16  | 飞书应用 + 出站 + 临时密码直发 + 二次因子 | M10-01/02/03、M9-05(P1 验证码)                 | feishu 模块 + 企业自建应用 + 出站通知（群 Webhook/机器人私聊）+ 临时密码直发 + 敏感操作验证码下发 + feishu_event                                                                                                                                      | WP-02/09           | 40  | 出站端到端 ≤1 分钟、失败降级；临时密码直发管理员不见明文、未绑定走兜底；PII 全文出域=0；admin/gm 敏感操作 100% 需验证码                                                                                       |
| WP-17  | 规则补齐 + 合规文档定稿（上线门禁）       | M6-01/03、PRD 第七章跨境合规、PIPL/GDPR/PDPA        | 采集过滤与渠道背调规则上线；**PIA 评估报告、出境字段最小化清单与法定路径结论文档、员工告知与同意配套、等保自评基线**（与法务/行政联签）                                                                                                                                           | WP-10、E0 D6/D7/D8  | 45  | **PIA 结论已出具 + 出境路径已确认**方可对真实客户数据启用跨境链路；出境清单 100% 入审计；文档归档并纳入版本管理                                                                                               |
| WP-18  | **外贸工具箱（首批 5 项）**         | **M1-04、M1-04-01…05**                      | workbench 抽屉前端 + 只读计算过程：**首响 SLA 倒计时／赢单凭证 Checklist／报价版本 Diff／交期试算表／CBM 与柜型估算**；**不新增表、不新增角色与能力点**，结果只回填草稿字段，调用与结果入 `agent_audit_event`；M1-04-05 依赖商品库单件体积/毛净重（WP-12A），M1-04-04 依赖报价期时效口径参数（生产周期·航线时效）（附录 B-21 待定） | WP-03/07/12A/13    | 25  | **工具结果直接落库路径数=0**；倒计时与 `libs/sla`+M6-06 一致（跨节假日/调休/DST 用例）；Checklist 与 `chk_won_gate` 判定一致率 100%；缺体积·毛净重或 `cost_snapshot` stale/missing 时 100% 出「参数缺失/待核价」而非数字 |

> **人日口径（与 PRD 10.1 同步）**：本表 WP-11…WP-18 合计 560 人日，余 ≈40 为 P1.1 联调/QA 与并行缓冲，阶段合计 **≈600 人日**；P1.0 + P1.1 = **≈1105 人日**。工具箱属**非门禁项**，人力吃紧时可整包顺延（见附录 B-19 裁剪顺序）。

**P1.1（= 首期）里程碑验收（PRD 第十章 P1.1 列）**：全渠道统一入库、三道关可用、**首响 A 级 ≤4 工作小时 / 其余 ≤24 工作小时（按工作日历）**、撞单 0、漏斗自动更新 ≥90%、高危拦截 100%、未登录不可访问业务数据、飞书通知可达且临时密码直发管理员不见明文、**承诺类输出仅引用已验证知识（绕过路径 0）**、**缺成本项报价 0 例含 AI 数字**、自决留痕 100%、**PIA 与出境路径文档已签署**、**工具箱不落库且倒计时与工作日历一致（Checklist 与 `chk_won_gate` 一致率 100%）**。

## E2. P2 — 深化期（**≈10–12 周 · ≈795 人日 @7.5 FTE**；人日口径见 PRD 10.1）

> **与 P1.1 的边界**：报价单、审批流、成本快照、财务·法务会签、PI 人工上传归档已在 **P1.1（WP-13/WP-17）** 交付；P2 只做**深化与自动化**（版本链、AI 起草、技术会签、反倾销自动校验、赢单/输单门禁与 ERP 移交）。

| WP     | 工作包                       | 覆盖 PRD 功能号                             | 交付物                                                                                                                                    | 验收要点                                                                                                                                   |
| ------ | ------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| WP-21  | 跟进 SOP 引擎                 | M3-02-02/03/04、M7-05(价值点库)             | 二/三次跟进草稿（锚定 last_touch_ref + 时区窗口）+ SOP 引擎 + BullMQ 延迟任务                                                                               | 跟进覆盖 ≥95%；草稿 100% 锚定上次触达；仅生成草稿待审不自动发送                                                                                                  |
| WP-22  | 报价版本链深化 + PI/合同 AI 起草     | M3-03-01(深化)/02、M7-01(商品库)/M7-05(条款模板) | quotation 版本链与差异对比 + pi_contract AI 双语起草（引用 M7-05 条款模板）+ **收款账户变更二次核验与会签** + 反倾销/目的国税则自动校验（联动 M7 税则条目）                                 | 已批准版本不可覆盖；PI 收款账户变更 100% 双人复核；税表 stale/missing 时禁用自动生成并转人工                                                                             |
| WP-23  | 寄样全流程                     | M3-04-01/02/03                         | sample 模块 + 费用政策矩阵 + 审批 + 样品 PI + 物流跟踪 + 签收写回                                                                                          | 样品签收事件自动写回；超成本阈值升级审批                                                                                                                   |
| WP-24  | **赢单/输单门禁 + 赢单档案 ERP 移交** | M3-05-01/02/03（含 P1.1 停滞清单最小集演进）       | `close_evidence` 四类凭证归档（扫描件/截图/导出件）+ 严格上级验证与受托确认兜底 + 赢单/输单门禁 `chk_won_gate`（批次 M-07 增列）+ 输单原因码与复核工作台 + **赢单档案单向移交 ERP API**            | **won 仅需成交确认凭证齐备（凭证可归档 + 版本一致 + 无未解除红线 + 验证人为严格上级）**；无凭证置 won 的写入违例=0；输单 100% 原因码 + 复核；移交失败重试告警；**成交后的定金到账、尾款、发货与额度不在本平台登记（无字段、无工作台）** |
| WP-25  | 深度背调 + 高风险条款              | M3-01-04(深调)、M6-03 深化                  | 大额/O/A/远期 L/C 强制深调 + 高风险条款审批 + 付款风险矩阵联动                                                                                                | 高风险背调 + 审批 100%                                                                                                                        |
| WP-26  | 洞察/预警/报告 Agent            | M4-04/05/06                            | 市场洞察/预警建议/BI 报告 Agent + 建议卡（人工确认采纳）+ 周/月报 PDF                                                                                          | 洞察/建议 100% 附来源；建议未确认不产生业务动作；周/月报自动生成 100%                                                                                              |
| WP-27  | 客户 360° + 联系方式验证          | M5-04、M2-01-07(P2)                     | 360° 只读时间线（共用组件）+ 第三方验证 API                                                                                                            | 360° ≤2 秒且画像引用 M5-03 主数据实时一致                                                                                                           |
| WP-28  | 自助找回（OTP）                 | M9-04(P2)                              | 已验证邮箱/手机 OTP 自助找回                                                                                                                      | OTP 校验 + 旧会话失效                                                                                                                         |
| WP-29  | 飞书 OAuth + 卡片审批 + 回流      | M10-04/05/06                           | OAuth 登录（IdP）+ 交互卡片审批（服务端判定）+ 消息材料回流（长连接订阅）                                                                                            | OAuth 映射 100% 正确；卡片审批 100% 服务端判定；回流幂等 + 注入清洗                                                                                           |
| WP-30  | **知识维护时效 + 三库**           | **M7-04、M7-05（P2）**                    | 有效期/到期自动失效 + 复检任务（联动 M1 预警）+ 版本链留痕 + 知识健康度指标；话术库/价值点库/条款模板库上线并被 M3-02-04、M3-03-02、M3-03-04 引用                                          | 过期知识自动失效且**不可被引用**（引用数=0）；知识变更 100% 版本化留痕；三库引用与 M7 主数据实时一致（引用不复制）                                                                      |
| WP-30A | **外贸工具箱扩展（10 项）**         | **M1-04-06…15**（PRD 10.1 计 **45 人日**）  | 客户当地时间与作息 · 跟进节奏试算 · 公海捡漏雷达 · 交接清单生成 · 贸易术语换算 · 毛利反推（引用 `cost_snapshot`） · 单证一致性体检 · 发送前体检 · 目标拆解试算 · 样品费用试算；仍**不新增表与能力点**，复用各所属模块只读接口 | 落库路径数=0；试算类输出 100% 标注出处（`cost_snapshot` stale/missing 时出数字例数=0）；节奏试算不改变 SOP 实际排程（排程版本不变用例通过）；发送前体检仅提示、不替代发件权限校验（M6-09 send.override 事项）                 |

**P2 里程碑验收**：跟进覆盖 ≥95%、高风险背调 + 审批 100%、**赢单门禁全部生效（成交确认凭证齐备 + 验证人为归属人严格上级），无凭证置 won 违例=0**、样品签收自动写回、看板延迟 ≤5 分钟、飞书 OAuth 登录可用且卡片审批 100% 服务端判定、**过期知识引用数 0 + 三库引用与主数据一致**、全部 SLA 与预警以 `work_calendar` 工作小时/工作日计算（跨节假日顺延用例通过）、**工具箱扩展项全部只回填草稿（落库路径=0）且试算类输出 100% 带出处标注**。

## E3. P3 — 经营期（**≈8–12 周 · ≈350 人日 @7.5 FTE**）

| WP    | 工作包                  | 覆盖 PRD 功能号               | 交付物                                                                                                            | 验收要点                                          |
| ----- | -------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| WP-31 | 谈判助手                 | M3-03-04、M7-05(话术库)      | 价格底线护栏 + 让步策略 + 多语言话术（引用 M7-05）+ 谈判纪要沉淀                                                                        | 底线护栏系统强制；仅辅助不对外自动发送                           |
| WP-32 | 沟通质检                 | M3-02-06                 | AI 监控回复质量/违规话术 + 质检报告纳入 M4/人员统计                                                                                | 质检边界与管理层对齐                                    |
| WP-33 | 存量复检                 | M3-01-05                 | 老客户信用变化监测 + 定期复检提醒（成交每 6 个月/重大事件）                                                                              | 复检提醒覆盖                                        |
| WP-34 | 汇率与利润测算              | M3-03-05                 | 汇率服务多币种换算 + 利润测算（内部脱敏）                                                                                         | 不覆盖已批准版本                                      |
| WP-35 | 沉睡唤醒 + 公海分级深化        | M3-02-03(唤醒)、M6-05(分级公海) | 沉睡标记唤醒任务 + 分级公海（组/部门/全组织）                                                                                      | 唤醒成功率可度量                                      |
| WP-36 | ERP/CRM 集成深化         | M3-05-01(深化)、外部集成        | **赢单档案单向移交 ERP** + 外部 CRM 客户/联系人双向                                                                             | 集成边界：**仅赢单档案单向移交，成交后的收款与履约不在本平台**             |
| WP-37 | 私有化加固 + 安全运营 + 合规复评  | 第七章 NFR、M8-06 深化         | 私有化基线 + 安全运营效能看板 + **PIA 年度复评与等保整改复核（首次 PIA、出境路径判定、备案适用性结论属 P1.1 上线门禁，见 E0 D6–D8）**+ 可信 AI 对标 + 可选 TEE/BYOK/国密 | 审计可导出；安全运营可度量；复评结论与差异项闭环                      |
| WP-38 | 飞书深度集成（按需）           | M10-07                   | 原生审批/**Wiki 知识源导入 M7（入库默认未验证，受 M7-02 门控）**/会话式 Agent/只读镜像报表                                                    | 渠道非事实源；严禁双向同步当主数据；Wiki 内容不得绕过验证直接用于承诺         |
| WP-39 | **知识健康度与覆盖监控**       | **M7（P3 监控部分）**          | 知识健康度看板（覆盖率/过期占比/引用命中率/修正回流率）纳入 M4；缺口条目自动生成补录任务                                                                | 知识覆盖率与过期占比可度量；过期引用数保持 0                       |
| WP-40 | 名片与邮件截图转询盘（工具箱 P3 项） | M1-04-16                 | 图片 OCR → 结构化字段 → 过 M2 三道关入采集台账（来源标记 `manual_ocr`）+ 置信度阈值与人工处理队列（仅提示，不自动建档跟进）                                   | 低置信样例 100% 进人工队列、**静默入库=0**；入库后与常规渠道同经撞单与归属校验 |

**P3 里程碑验收**：转化率 +50%、洞察建议采纳可度量、审计可导出、安全运营可度量、知识健康度可度量。

## E4. 团队分工建议（全 TS 班底）

> 人力基线与 PRD 10.1 一致：**研发 7.5 FTE**（含 0.25 FTE 项目管理）→ P1 ≈1105 人日 / P2 ≈795 人日 / P3 ≈350 人日。业务侧角色（知识负责人、合规接口人）**不占研发 FTE**，但必须在上表工作包开工前指定到人，否则 WP-12A/WP-13/WP-17 无法验收。

| 角色            | 建议配置          | 职责                                                                             |
| ------------- | ------------- | ------------------------------------------------------------------------------ |
| 架构/技术负责人      | 1.0           | 总体架构、模块边界、契约治理、安全基线、演进决策、**判定式与投影写保护的评审归口**                                    |
| 后端（NestJS）    | 2.0           | icap-api 各模块、领域逻辑、Prisma/迁移（批次 M-01…M-07）、RLS、Outbox、RBAC、`libs/sla`           |
| AI 工程（TS）     | 1.0           | agent-core、Qoder Agent SDK 集成、12 Agent、**M7 RAG 检索与证据门控**/DLP/Eval/规则引擎        |
| 前端（React）     | 1.5           | web 三视角工作台、询盘/转化/看板/**知识库与验证工作台/报价与成本录入/成交凭证复核工作台**/设置页、tRPC 契约消费              |
| 采集/跨境         | 0.5           | crawler-worker（新加坡）、渠道适配器、OSS CRR 摆渡                                           |
| 测试/质量         | 0.75          | 测试金字塔、AI 评测集、安全用例、**权限判定式用例矩阵（≥40 例）/投影写保护与工作日历用例**、E2E、性能                     |
| DevOps/SRE    | 0.5           | CI/CD（GitHub Actions）、Docker Compose 部署与回滚脚本、可观测、KMS、备份与恢复演练                   |
| 项目管理          | 0.25          | 排期与阶段门禁（P1.0/P1.1 里程碑）、**E0 长周期依赖清单的跟进人**                                      |
| 知识负责人（业务侧）    | 兼职（≥0.5 人力投入） | M7 条目整理与录入、证据验证（商品/认证=市场部经理；话术/模板=销售部经理）、时效复检、三库维护——**系统只提供门控与流程，内容生产责任在业务侧**  |
| 合规/行政接口人（业务侧） | 兼职            | PIA 与数据出境路径材料、飞书应用审批对接、等保定级确认、员工告知同意文本、外部数据源与合规接口协调（E0 D1/D3/D6/D7/D8/D9 的责任人） |

---

# Part F — 验收、运行与回滚

## F1. 运行

- **数据库**：开发 = 本地 PostgreSQL 16.16 + pgvector 0.8.7，库 ICAP_pg；生产 = 阿里云 RDS PostgreSQL 16 + pgvector（同库名、同迁移链，扩展版本确认见附录 B-23）；SQL 迁移经 `packages/db`，口令从 `.env` 注入（UTF8）。
- **服务**：开发 `pnpm dev`（turborepo 并行起 web/icap-api/agent-core/worker）；**生产 = 阿里云 ECS 上的 Docker Compose（广州/新加坡各一套），升级走低峰停服窗口，回滚=改回上一镜像 tag**（见 B1/F3）。
- **验收脚本**：`packages/db/sql/verify.sql`（表存在性/RLS/约束/八级漏斗 CHECK/规则八类（7 prompt + 工作日历）/赢单门禁（`close_evidence` 凭证齐备 + 验证人层级断言）/审计仅追加/向量索引/权限矩阵/**知识证据三级 CHECK 与"无验证人不得 verified"约束/引用溯源表**/`ownership` 与 `inquiry.owner_person_id` 一致性/`trg_inquiry_projection_guard` 非授权直写被拒/**`close_evidence.validated_by` 与归属人的层级断言（自确认、同级确认样例各 ≥2 例应被拒）**/`work_calendar` 与 `libs/sla` 黄金用例/软删同键复活），整段事务内 ROLLBACK 无残留；`vector_ann.sql` 验证 HNSW 可用；`knowledge_gate.sql` 验证承诺类检索仅召回 verified 且未过期条目（构造未验证/过期样例应返回 0 行）。

## F2. 验收门禁（对齐 PRD 各模块验收要点 + 第九章指标）

- 功能：PRD 第六章各模块"验收要点"逐条纳入 E2E/集成测试（含 M7 知识库验收要点）。
- 指标：第九章指标体系（获客/转化/跟进/漏斗健康/风控/资产/AI 质量/安全/身份权限/飞书集成/规则治理/跨境/**知识治理**）纳入监控看板与 CI 阈值。
- 安全：高危前置拦截 100%、越范围访问=0、未检测技能加载=0、PII 全文出域=0、临时密码明文留存=0、审计/重置覆盖率 100%。
- **身份与授权**：权限判定式用例矩阵 ≥40 例全通过（任一 deny 即拒、scope 取最宽、空集拒绝）、`funnel_stage` 非投影写入=0、归属投影对账差异率 <0.1%、自决审批 100% 留痕、**无成交确认凭证而置 won 的例数=0**、认证加固（锁定/双超时/二次因子/CSRF）用例全通过、**凭证验证人越级别/自确认/同级确认违例=0（验证人须为归属人严格上级，owner 无上级时走受托确认人）**
- **合规（上线前置门禁）**：PIA 定稿、数据出境路径（安全评估/标准合同/认证三选一）已判定并留档、等保与 ICP 适用性结论书面确认、员工告知同意已签署——**四项未齐不得对外发布**。
- 知识：承诺类生成仅引用已验证知识（绕过路径=0）、过期知识引用数=0、引用溯源率 100%、无验证人升 verified=0、知识变更版本化留痕 100%、三库引用与 M7 主数据实时一致。
- **外贸工具箱**：工具结果直接落库的路径数 **=0**（只回填草稿或展示）；SLA 倒计时/交期试算与 `work_calendar`+M6-06 计算一致（跨节假日、调休、DST 用例）；赢单凭证 Checklist 与 `chk_won_gate` 判定一致率 100%；试算类输出（术语换算/毛利反推/目标拆解）100% 标注出处，`cost_snapshot` stale/missing 或参数缺失时出数字例数 **=0**；工具调用与结果 100% 入审计并可统计使用频次；**不新增数据表、角色、能力点与第二事实源**。

## F3. 回滚

- 迁移前全库 `pg_dump -Fc` 至 `_db_backup/`；回滚需停服 → `pg_restore --clean` → 回退代码与 schema，不可只回退代码。
- 业务级：软删除优先 + 批量阈值审批 + 任务级快照整轮回滚（data_snapshot）；报价/PI 版本链不可覆盖。
- 发布级：镜像按版本号 tag 并保留最近 5 个版本，**回滚 = 改回上一 tag 后 `docker compose up -d`（分钟级）**；升级前后跑健康检查与 `verify.sql` 断言，任一失败立即回滚；**不设金丝雀/蓝绿**（内部使用可接受分钟级停服，但代码回退不得早于数据库回退，见 B1 expand-contract 纪律）。

---

# 附录 A — PRD 模块-功能-开发映射总表

> 逐条覆盖 PRD V1.4 第六章全部功能编号（M1–M10），标注阶段、工作包与落点模块，确保每项功能可实现、可验收。优先级以 PRD 为准，**阶段口径以 PRD 第十章路线图为唯一权威**（两者表述不一致时以第十章为准并同步修订功能表）。
>
> **工作包编号规则**：P1.0 = WP-01…WP-10（WP-02A 为权限判定式与范围闭包专项包）；P1.1 = WP-11…WP-18；P2 = WP-21…WP-30（WP-30A 为外贸工具箱扩展包）；P3 = WP-31…WP-40。本表阶段列中 `P1` 表示跨 P1.0/P1.1，`P1.1` 表示首个可交付阶段即为 P1.1。

| PRD 功能号  | 功能                       | 阶段       | 工作包          | 部署单元/模块                                |
| -------- | ------------------------ | -------- | ------------ | -------------------------------------- |
| M1-01    | 市场工作台（原 marketing 今日工作台）  | P1       | WP-08        | web + workbench                        |
| M1-01-01 | 待处理询盘（三队列）               | P1       | WP-08        | workbench                              |
| M1-01-02 | 数据拉取异常（重试 / 提交系统管理员）     | P1       | WP-08/04     | workbench + ingest + review_queue      |
| M1-01-03 | 预警信息                     | P1       | WP-08/07     | workbench + 状态机                        |
| M1-01-04 | 规则提示（市场线全量）              | P1       | WP-08/01     | workbench + rule                       |
| M1-01-05 | 今日新增询盘 + 手动刷新采集        | P1       | WP-08/04     | workbench + ingest                     |
| M1-01-06 | 提交上级（专员→主管→部门经理）        | P1       | WP-08/02A    | workbench + rbac `upperRole()`         |
| M1-02    | 销售工作台（原 Sales 今日工作台）    | P1       | WP-08        | web + workbench                        |
| M1-02-01 | 待处理询盘（本人及下属）             | P1       | WP-08        | workbench                              |
| M1-02-02 | 公海询盘单（认领）                | P1       | WP-08/06     | workbench + ownership                  |
| M1-02-03 | 预警信息                     | P1       | WP-08/07     | workbench                              |
| M1-02-04 | 规则提示（销售线全量）              | P1       | WP-08        | workbench + rule                       |
| M1-02-05 | 今日新增派单（与待处理切换）          | P1       | WP-08/06     | workbench + ownership                  |
| M1-02-06 | 提交上级 + 异常提交系统管理员        | P1       | WP-08/02A    | workbench + rbac `upperRole()`         |
| M1-03    | admin 今日工作台（仅 system_admin） | P1       | WP-08        | web + workbench                        |
| M1-03-01 | 待处理任务（部门提交的升级工单）       | P1       | WP-08/01     | workbench + review_queue + workbench_task_config |
| M1-03-02 | 系统运行异常（采集/出站/摆渡死信）     | P1       | WP-08/10     | workbench + ingest + ferry             |
| M1-03-03 | 系统运营统计图表                 | P1       | WP-08/15     | workbench + analytics                  |
| M1-04    | 外贸工具箱（工作台抽屉，四条纪律）        | P1.1 起分批 | WP-18/30A/40 | web + workbench                        |
| M1-04-01 | 首响 SLA 倒计时               | P1.1     | WP-18/03     | workbench + libs/sla                   |
| M1-04-02 | 赢单凭证 Checklist           | P1.1     | WP-18/13     | workbench + deal                       |
| M1-04-03 | 报价版本 Diff                | P1.1     | WP-18/13     | workbench + quotation                  |
| M1-04-04 | 交期试算表                    | P1.1     | WP-18/03     | workbench + work_calendar              |
| M1-04-05 | CBM 与柜型估算                | P1.1     | WP-18/12A    | workbench + 商品库（M7-01）                 |
| M1-04-06 | 客户当地时间与作息                | P2       | WP-30A/03    | workbench + work_calendar              |
| M1-04-07 | 跟进节奏试算                   | P2       | WP-30A/21    | workbench + rule                       |
| M1-04-08 | 公海捡漏雷达                   | P2       | WP-30A/06    | workbench + ownership                  |
| M1-04-09 | 交接清单生成                   | P2       | WP-30A/06    | workbench + identity-admin             |
| M1-04-10 | 贸易术语换算                   | P2       | WP-30A/13    | workbench + quotation                  |
| M1-04-11 | 毛利反推                     | P2       | WP-30A/13    | workbench + cost_snapshot              |
| M1-04-12 | 单证一致性体检                  | P2       | WP-30A/24    | workbench + pi_contract                |
| M1-04-13 | 发送前体检                    | P2       | WP-30A/12A   | workbench + knowledge 门控               |
| M1-04-14 | 目标拆解试算                   | P2       | WP-30A/15    | workbench + analytics                  |
| M1-04-15 | 样品费用试算                   | P2       | WP-30A/23    | workbench + sample                     |
| M1-04-16 | 名片与邮件截图转询盘（OCR）          | P3       | WP-40/05     | web + ingest + triplegate              |
| M2-01    | 有效询盘列表                   | P1       | WP-05        | web + inquiry                          |
| M2-01-01 | 全渠道信息采集                  | P1       | WP-04        | ingest + crawler-worker                |
| M2-01-02 | 过滤-识别-查重三道关（AI）          | P1       | WP-05        | triplegate + agent-core                |
| M2-01-03 | 等待人工处理询盘                 | P1       | WP-05        | review_queue                           |
| M2-01-04 | 新客户画像与询盘结构化              | P1       | WP-05        | 画像 Agent + customer                    |
| M2-01-05 | 8 级漏斗跟踪与预警               | P1       | WP-07        | funnel_event + 状态机                     |
| M2-01-06 | 分级人工复核闭环                 | P1       | WP-05        | review_queue                           |
| M2-01-07 | 联系方式验证状态                 | P1/P2    | WP-05/27     | contact（P1 字段/P2 API）                  |
| M2-02    | 新增询盘（手动）                 | P1       | WP-04        | inquiry                                |
| M2-03    | 采集台账                     | P1       | WP-04        | inquiry_raw                            |
| M2-04    | 采集数据源                    | P1       | WP-04/01     | collection_source                      |
| M3-01-01 | 分渠道快速背调                  | P1       | WP-11        | diligence + 背调 Agent                   |
| M3-01-02 | 合规筛查                     | P1       | WP-11        | diligence                              |
| M3-01-03 | 背调报告                     | P1       | WP-11        | background_report                      |
| M3-01-04 | 触发与红线（风控）                | P1/P2    | WP-11/25     | diligence（P1 红线/P2 深度背调）               |
| M3-01-05 | 存量复检                     | P3       | WP-33        | diligence                              |
| M3-02-01 | 首响                       | P1       | WP-12        | followup + 首响 Agent + M7 RAG 门控        |
| M3-02-02 | 二次跟进                     | P1/P2    | WP-21        | followup（P2 SOP）                       |
| M3-02-03 | 三次跟进                     | P1/P2    | WP-21/35     | followup                               |
| M3-02-04 | 跟进 SOP 引擎                | P2       | WP-21        | followup + BullMQ + M7-05 价值点库         |
| M3-02-05 | 通道合规与防封号                 | P1       | WP-12        | followup + consent                     |
| M3-02-06 | 沟通质检                     | P3       | WP-32        | 质检 Agent                               |
| M3-03-01 | 结构化报价单（含成本构成）            | P1.1     | WP-13        | quotation + M7-01 商品库                  |
| M3-03-02 | PI/合同                    | P2       | WP-22        | pi_contract（P1.1 仅人工上传归档）              |
| M3-03-03 | 审批流（自决阈值 + 会签）         | P1.1     | WP-13        | approval_flow（node_kind）               |
| M3-03-04 | 谈判助手                     | P2/P3    | WP-31        | 谈判 Agent + M7-05 话术库                   |
| M3-03-05 | 汇率与利润测算                  | P2/P3    | WP-34        | quote                                  |
| M3-03-06 | 报价成本构成与税则校验（退税·关税·反倾销）   | P1.1     | WP-13        | quotation.cost_snapshot / tariff_check |
| M3-03-07 | 会签节点（财务必签·产品非标）         | P1.1     | WP-13        | approval_node + quotation_signer     |
| M3-04-01 | 样品管理与流程                  | P2       | WP-23        | sample                                 |
| M3-04-02 | 样品费用政策矩阵                 | P2       | WP-23        | sample                                 |
| M3-04-03 | 样品物流跟踪                   | P2       | WP-23        | sample                                 |
| M3-05-01 | won（成交确认凭证门禁，询盘级；成交后不登记） | P2       | WP-24        | deal_record（P1.1 停滞清单最小集）              |
| M3-05-02 | lost（原因码 + 复核）           | P1/P2    | WP-24        | deal_record                            |
| M3-05-03 | 赢单率/停滞预警                 | P1       | WP-15/07     | analytics + funnel_event               |
| M4-01    | 漏斗各阶段统计图表                | P1       | WP-15        | analytics                              |
| M4-02    | 市场运营统计图表                 | P1       | WP-15        | analytics                              |
| M4-03    | 销售业务统计图表                 | P1       | WP-15        | analytics                              |
| M4-04    | 市场洞察（Agent）              | P2       | WP-26        | 洞察 Agent                               |
| M4-05    | 预警与建议（Agent）             | P2       | WP-26        | 预警 Agent                               |
| M4-06    | 自动经营报告                   | P2       | WP-26        | BI 报告 Agent                            |
| M5-01    | 市场部人员管理                  | P1       | WP-09/02     | identity-admin                         |
| M5-02    | 销售部人员管理                  | P1       | WP-09/02     | identity-admin                         |
| M5-03    | 客户信息管理                   | P1       | WP-09        | customer                               |
| M5-04    | 客户 360° 视图               | P2       | WP-27        | customer（只读聚合）                         |
| M6-01    | 询盘采集、过滤规则                | P1       | WP-05/01     | rule_prompt(collect_filter)            |
| M6-02    | 身份归一/信息查重规则              | P1       | WP-05        | rule_prompt(dedup)                     |
| M6-03    | 背调规则                     | P1/P2    | WP-11/25     | rule_prompt(diligence)                 |
| M6-04    | 分派规则                     | P1       | WP-06        | rule_prompt(assign)                    |
| M6-05    | 询盘公私海规则                  | P1       | WP-06        | rule_prompt(pool)                      |
| M6-06    | 转化阶段超时规则                 | P1       | WP-03/07     | rule_prompt(stage_timeout) + libs/sla  |
| M6-09（事项） | 发送权限与越归属发件例外（原 M6-07 发件权限设置） | P1 | WP-12 | M6-09 approval_item(send.override) + 发送前校验（`send_perm` 仅作 rule_type 枚举） |
| M6-06（页内） | 工作日历与 SLA 计时口径（并入 M6-06 超时规则页） | P1 | WP-03 | work_calendar + libs/sla（M6-06-01/02/05） |
| M7-01    | 知识条目管理（商品库/认证/FAQ）       | P1       | WP-12A       | knowledge + 多语言/附件/字段级来源               |
| M7-02    | 证据分级与验证（三级 + 工作流 + 门控）   | P1       | WP-12A       | knowledge_verification + 系统门控          |
| M7-03    | RAG 检索服务（仅召回已验证 + 溯源）    | P1       | WP-12A       | agent-core rag + knowledge_reference   |
| M7-04    | 维护与时效（有效期/失效/复检/版本链）     | P1/P2    | WP-12A/30    | knowledge + worker（复检任务）               |
| M7-05    | 话术/价值点/条款模板三库            | P2       | WP-30        | knowledge（M3 引用不复制）                    |
| M7（监控）   | 知识健康度与覆盖监控               | P3       | WP-39        | analytics + knowledge                  |
| M8-01    | 询盘数据源配置                  | P1       | WP-01/04     | settings                               |
| M8-02    | 背调数据源配置                  | P1       | WP-11        | settings                               |
| M8-03    | 数据摆渡配置                   | P1       | WP-10        | ferry                                  |
| M8-04    | 权限设置（9 角色 + 受托确认人登记）     | P1       | WP-02/WP-02A | settings + RBAC                        |
| M8-05    | 风控设置                     | P1       | WP-01/14     | settings（闸门 + 测试集）                     |
| M8-06    | 安全护栏设置                   | P1       | WP-01        | guardrail + agent-core                 |
| M8-07    | DB 自检                    | P1       | WP-01        | dbcheck                                |
| M9-01    | 账号-密码                    | P1       | WP-02        | auth                                   |
| M9-02    | 跳转首页                     | P1       | WP-02        | auth                                   |
| M9-03    | 弱口令风险提示                  | P1       | WP-02        | auth                                   |
| M9-04    | 密码重置与找回                  | P1/P2    | WP-02/28     | auth（P1 重置/P2 OTP）                     |
| M9-05    | 登录防护与会话生命周期              | P1       | WP-02        | auth + icap_session + icap_setting     |
| M10-01   | 企业自建应用与身份映射              | P1       | WP-16        | feishu                                 |
| M10-02   | 出站通知                     | P1       | WP-16        | feishu                                 |
| M10-03   | 临时密码直发                   | P1       | WP-16/02     | feishu + auth                          |
| M10-04   | OAuth 登录（IdP）            | P2       | WP-29        | feishu + auth                          |
| M10-05   | 交互卡片审批                   | P2       | WP-29        | feishu + approval                      |
| M10-06   | 消息与材料回流 + 任务推送           | P2       | WP-29        | feishu + ingest                        |
| M10-07   | 深度集成（按需；Wiki 知识源入库 M7）   | P3       | WP-38        | feishu + knowledge                     |

# 附录 B — 开工前待确认（影响选型/排期）

1. 首发渠道组合（邮件 + 阿里国际站 + WhatsApp 是否够 MVP；展会名片 OCR 是否 P1）→ ingest 适配器优先级。

2. 既有外贸 ERP/CRM 对接接口口径（仅赢单档案单向移交）→ deal 集成深度。

3. 背调/资信数据商选型与预算（中信保/邓白氏/海关数据 API）→ agent-core 工具接入。

4. LLM 供应商与合规模型路由（数据出境）→ Model Router + AI 安全网关。

5. 折扣/大额审批阈值（5%/10%/USD 50k）、样品成本阈值（USD 200）、公海保护期/认领上限（3–7/30/60 天、50 个）是否匹配公司授权体系 → rule_prompt 种子。

6. 新加坡节点数据驻留/法人要求与出境字段最小化清单 → ferry/CRR 前缀与合规评估。

7. 飞书企业自建应用权限审批周期与机器人可见范围（全员/指定部门）→ M10 P1 上线时间。

8. 单点会话存储是否 P2 升级 Redis（起步 Redis 已承载）；是否引入 TEE/国密/BYOK。

9. 人员工作统计用于考评的边界与申诉机制（需管理层书面共识）。

10. 本地 ICAP_pg 是否需建 `icap_org` 表承载 org_id=1，或以常量 + RLS 会话变量承载（当前 org 表未预置）。

11. **知识库初始内容来源与验证责任人**：商品库/认证文件由谁整理、首批录入范围与完成时间（WP-12A 前置）；价格/交期/认证类条目的有效期与复检周期取值；验证权限责任人是否即为市场部经理（商品/认证）与销售部经理（话术/模板）。

12. **飞书 Wiki 存量文档迁移范围与批次**（M10-07/M7）：入库后默认"未验证"，需明确迁移批次、责任人及验证排期；是否允许 Wiki 内容直接进入承诺类生成（默认不允许）。

13. **知识检索与生成的口径**：承诺类"已验证"判定是否需双人复核；检索未命中时的降级话术（转人工/仅内部参考）由谁定义；知识修正回流的责任人与频率。

14. **会签责任人（报价审批重构后）**：财务（成本/退税/关税）与产品（非标规格/设计方案）会签人分别由谁指定（`quotation_signer`，M9-11 维护）？无该职能编制时是否由外部顾问或上级兼任，兼任人数与响应时限（缺指定账号运行时升级 sales_manager→gm→owner 并告警）。

15. **成交确认凭证的口径与验证人**：四类凭证（客户回签 PI／客户 PO／邮件或平台接受记录／平台下单页截图）**均可**，采信前提为可归档留痕（IM 表态以截图/导出件入库，纯口头无记录须补书面件）；验证人 = **销售主管及以上**（sales_supervisor／sales_manager／gm），**不设单证/商务专岗**；且**归属人不得自确认、不得同级确认**——验证人须为归属人在 `super_id` 树上的**严格上级**，归属人为层级顶端 owner 时由 `icap_user.delegated_confirmer_id` 登记的受托确认人兜底——落地见 D3.2 严格上级校验、D3.8 `close_evidence`、D4 值域、F1 verify.sql、F2 门禁。

16. **工作日历维护责任人（阻塞 WP-03）**：`work_calendar` 年度节假日与调休由谁录入、何时录入（P1.0 需≥当年+次年 1 月）；境外团队时区差异是否分日历（默认单日历 + 用户时区偏移）。

17. **A 级 ≤4 工作小时首响可行性**：按现有市场部/销售部排班与作息，4 工作小时是否可达？不可达时的降级方案（先 ≤8 工作小时 + P1.1 复核）需管理层书面确认。

18. **长周期依赖责任人指派（见 E0）**：D1 飞书应用、D2 B2B 平台 API、D3 制裁名单源、D4 税则/退税率数据、D5 邮件 IP 预热、D6 出境路径、D7 PIA、D8 等保、D9 ICP 备案判定——每项须指派唯一责任人与发起日期，否则 P1.1 上线门禁不可达。

19. **7.5 FTE 与 16 周排期假设**：实际可投入人力与技能结构（尤其 AI 工程与测试）是否与 PRD 10.1 估算一致？若 <7 FTE，优先裁剪 **WP-18/WP-30A（外贸工具箱）**、P1.1 的 WP-15（BI 看板范围）与 WP-16（飞书卡片范围）而非门禁项。

20. **老板与总经理的角色分设**：`icap_role.code` 中 `owner`（老板/股东）与 `gm`（总经理）为两个独立身份，**合计 9 角色（含 system_admin）**；内置种子数据 9 行，默认权限判定结果与合并口径时一致；分设目的是为后续治理权（角色授予终审、危险操作批准）与经营权（重大业务审批）差异化预留身份，不做代码分支特化。

21. **工具箱时效与商品参数来源（影响 WP-18）**：M1-04-04 交期试算需生产周期与航线时效参数；M1-04-05 柜型估算需商品库单件体积与毛净重——由 ERP/商品主数据提供，还是在 `rule_prompt` 新增一类口径参数由人工维护？未覆盖品类与航线的降级策略（只出「参数缺失」不出日期/柜型）是否可接受。

22. **工具箱计算位置与埋点**：默认**纯本地确定性计算、不经大模型、不出域**（避免为工具箱引入新的出境与 DLP 口径）；是否需要使用频次埋点供 M4 与培训使用；若后续要把「发送前体检」升级为 AI 建议，须单独走 M7 门控与出境评估，不在本期默认开启。

23. **RDS 的 pgvector 可用性（阻塞生产库选型）**：阿里云 RDS PostgreSQL 16 是否提供所需 pgvector 扩展版本、HNSW 索引类型与 `vector_cosine_ops` 支持（Part D6 的检索口径按 pgvector 0.8.7 + HNSW 编写）？若版本不满足或需白名单开通，回落方案为**PG 同样进 Docker Compose 自建**（`pgvector/pgvector:pg16`），并强制补齐：每日 `pg_dump -Fc` 落 OSS + 独立磁盘快照 + 季度恢复演练 + 容器重建不丢卷（数据目录 bind mount 到独立盘）。

24. **停服升级窗口（影响发布脚本与业务预期）**：可接受的单次停服时长与固定时段（建议 21:00–21:30 或周日）由谁批准？境外时区的市场部/销售部是否错峰在用（决定窗口选择）？公告机制：M10-01 飞书通知 + 登录页提示 + 维护页；**默认按"允许分钟级停服"编写部署方案，若管理层要求零停服则回到 K8s/蓝绿方案并重估 WP-01 人日**。

# 附录 C — 参考资料

- 《ICAP_PRD_V1.5.md》（本项目，唯一需求事实源；V1.4 已归档至 `归档文件/`）
- 《ICAP系统设计思维导图V1.4.pos》
- Qoder Agent SDK（TS 运行时）官方文档：docs.qoder.com/zh/cli/sdk
- 飞书开放平台文档（企业自建应用/消息/交互卡片/事件长连接/OAuth/Wiki）：https://open.feishu.cn/document/
- ICC《Incoterms 2020》《UCP600》；《个人信息保护法》；EU GDPR；新加坡 PDPA；OFAC SDN 名单

> 本 PDP V1.1 为技术方案与研发流程计划，依据 PRD V1.4 编制、2026-12-12 已同步至 PRD V1.5、2026-12-22 随模块编号整理升版至 PRD V2.1、2026-12-25 随术语归一同步至 PRD V2.2（本文只升编号，正文历史编号按开头对照表换算）；开发实施按 Part E 分阶段推进。

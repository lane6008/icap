# 外贸运营智能中台 EMO-AMP 产品开发计划 PDP V3.10

> 依据《EMO-AMP PRD V3.3》（询盘管理版 + 信息管理与主数据解耦）；A/B/C 架构与安全章节承袭 V3.6

## 版本与修订说明

| 版本       | 日期         | 修订内容                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1.0     | 2026-11-19 | 初始开发计划：范围/排期/P1-P3 工作包/技术架构建议/数据模型基线/团队分工/待决策项                                                                                                                                                                                                                                                                                                                                                                                  |
| V2.0     | 2026-11-19 | 下钻工程级：Part A 分层架构+技术栈+18 微服务+Agent Harness+数据+阿里云部署+API 契约；Part B 十大 SDLC 节点与 CI/CD；追加 Part C 安全内建                                                                                                                                                                                                                                                                                                                              |
| V2.1     | 2026-11-20 | 对齐 PRD V2.3：补 M15 运行时安全服务、安全实体、authorize() 钩子；md-only                                                                                                                                                                                                                                                                                                                                                                           |
| **V3.0** | 2026-11-20 | **技术选型结构性大改**：确立"TS 模块化单体（业务）+ Python 独立 AI 服务"两语言折衷架构，砍 Java/Spring Cloud 与 Go，治理下沉 K8s+Higress+OTel，数据起步 PG(+pgvector)/Redis/OSS；重写 Part A（部署单元/模块边界/事务一致性/跨语言契约/演进触发条件）与 Part B（双流水线/本地 docker-compose/交付节奏）；Part C M15 落到"网关策略+Nest 拦截器+Python agent-core 中间件+AgentAuditEvent 审计"三层；文档类型 DP→PDP                                                                                                                             |
| **V3.1** | 2026-11-21 | **A1 嵌入飞书画板彩色总体架构图**：调用飞书画板（SVG 路由）绘制 7 层彩色架构图（客户端 / 接入治理网关含 AI 安全网关 / 业务单体 / AI 内核 / 数据 / 可观测安全 / 云运行时 + M15 三层安全竖条），导出画板预览图嵌入 `assets/架构图_EMO-AMP_PDP_V3.1_A1.jpg`；技术选型与架构内容承袭 V3.0 未改，仅新增图示与在线画板链接                                                                                                                                                                                                                           |
| **V3.2** | 2026-11-22 | **采用 Qoder Agent SDK 作 agent-core 运行底座**：SDK 提供任务规划/工具调用/上下文与会话/权限管控/长短期记忆五件套（Qoder CLI 为运行时），自研仅保留 Model Router/RAG 证据门控/Tool Registry/Eval/DLP/M15 策略；A2 技术栈、A3 部署单元、A5 运行时、Part C 三层安全相应改写；A1 架构图与在线画板刷新至 V3.2（`assets/架构图_EMO-AMP_PDP_V3.2_A1.jpg`）。两语言主干与其余选型不变（次版本）                                                                                                                                                       |
| **V3.3** | 2026-11-22 | **核实并对齐 Qoder Agent SDK 能力边界**：据官方 docs.qoder.com/zh/cli/sdk 修正 V3.2 对 SDK 的低估——SDK 除"五件套"外还内置子 Agent、Skills/插件/可复用 Agent 定义、自定义工具与进程内/外部 MCP、权限模式+工具白名单+审批回调(canUseTool)+Hooks+中断、会话持久化/恢复/checkpoint/上下文压缩、模型选择、记忆；据此把编排/Agent 循环、子 Agent、工具注册机制、权限三态+审批+熔断、生命周期钩子、会话持久化/恢复、记忆、模型选择移交 SDK，自研收敛为 RAG 证据门控、DLP(挂 SDK Hooks)、Eval、外贸业务工具实现、合规路由/降级策略、OPA/Cedar 决策；A2/A3/A5/Part C 相应重划并新增对照表，A1 图与在线画板刷新至 V3.3。两语言主干与其余选型不变（次版本） |
| **V3.4** | 2026-11-22 | **明确企业内部使用 + 阿里云广州·新加坡双地域跨境部署**：新增 A9 部署拓扑与跨境数据流（广州=业务主干+数据驻留，新加坡=社媒/客户官网等海外采集就近出网与落地→DLP 脱敏最小化→CEN/高速通道+DTS 加密受控回传；跨地域最终一致）；多租户收敛为内部多组织隔离(法人/BU/区域)并去对外 SaaS 公开注册/分享、身份走企业 SSO/OIDC；合规增补 PIPL 数据出境+GDPR+新加坡 PDPA、海外采集遵循 ToS/robots；模型出站按地域路由(海外 SG/境内广州)；A0/A1/A2/A3/A4/A6/Part C/B6 相应更新。两语言主干与 SDK 底座不变（次版本）                                                                                                                 |
| **V3.5** | 2026-11-22 | **跨境数据传输改用 OSS 跨区复制(CRR) 摆渡 + 实时 HTTPS 回调双通道，不用外贸专线/CEN**（依用户附图方案，已做可行性评估并确认）：A9.1 详解双通道（批量 CRR 最终一致/防环/事件驱动/租约幂等/DLQ、单条实时 HTTPS 回调旁路）、出境前 DLP 最小化、SSE-KMS、回调 mTLS+HMAC+IP 白名单、社媒官方 API 范围受限与第三方数据商补结构化；新增飞书画板 A9 跨境数据流图（在线文档 `S6cvdrAKHoLNdMxuPlwcElS6nAg`、`assets/跨境数据流_EMO-AMP_PDP_V3.5_A9.jpg`）；A2 跨境摆渡改 OSS CRR、CEN 降为灾备/演进可选；A3 新增新加坡 Crawler Worker 集群；A4 跨境一致性、Part C 跨境层、B4 SLI 同步。两语言主干与 SDK 底座不变（次版本）                |
| **V3.6** | 2026-11-27 | **关系数据库版本口径收敛为 PostgreSQL 16 基线**（原写“RDS PostgreSQL 15+”，本地/compose/文档三处漂移）：依据阿里云 RDS 与 PolarDB PostgreSQL 当前最高仅可选 **18**（DTS 兼容矩阵 9.4–18，PG19 云上买不到）、pgvector 官方仅发到 **pg18** 镜像、而实测已落地的 7 条迁移只用 PG13+ 特性 → 基线定 **16**（与 `infra/docker-compose.yml` 的 `pgvector/pgvector:pg16` 对齐，向上兼容 17/18）；本地开发已改用 **PostgreSQL 16.16** 并在 pg01 完成全量重建+对账（14 表 / RLS / pgvector 0.8.7 HNSW，验收 FAIL=0）。仅改 A2 关系数据库行与 A6 事务库描述，**新增跨大版本三项工程约束**（C 扩展 ABI 需重编、`pg_dump -Fc` 归档不向后兼容、导出无主键不可直接重放）；架构分层、两语言主干、SDK 底座、双地域与跨境方案均未变（次版本）。A1/A9 图内容本次未变，沿用 V3.5 图，待下次结构性变更时一并刷新副标题版本号  |
| **V3.7** | 2026-12-02 | **询盘管理域落地（P1 一次到位，新增 Part D）**：按 PRD V3.0 重定范围——① 迁移 0013–0015：删 9 张客户族表、重建 `inquiry`、新建 `inquiry_draft`/`diligence_rule`/`assign_rule`、`dedup_rule`→`inquiry_dedup_rule`，现网 **18 张基表**；② 主链 **B 方案**（过滤→客户识别→查重→背调→首响→分派）与**七级漏斗**（new/qualified/assigned/responded/quoted/sampled/won + lost/duplicate）；③ 四个 Agent 契约与四套「规则即 prompt」；④ 12 页前端（询盘 4 子视图 + 设置 4 子视图）；⑤ 测试基线 **218**（domain 142 + web-demo 41 + agent-core 23 + xborder 12）；⑥ 回滚备份 `_db_backup/before_0013_inquiry.dump`。Part A/B/C、部署拓扑、SDK 底座与双地域方案均未变（次版本） |
| **V3.8** | 2026-12-02 | **M2-04 评分分级规则可维护（Part D 增补，第五套规则）**：① 迁移 0016 `scoring_rule`（五维权重 + A/B/C 阈值 + 种子 + CHECK 权重合计=1/阈值顺序 + RLS/触发器/GRANT），现网 **19 张基表**；② domain `scoring.ts` 增 `DEFAULT_SCORING_RULE`/`scoringRuleError`/`scoringRuleOf`，`inquiry_chain` 支持 `scoringRule` 注入；③ 服务端 `GET/POST /api/settings/scoring-rules` + `POST /api/settings/scoring-preview`（persisted:false），权限复用 `dedup_rule.view/edit`，保存写审计 ruleRef `m2-04`；④ 系统设置第 5 张规则卡（五维权重 + 3 阈值编辑 + 试跑弹框），`?v=20261202-6`；⑤ 测试基线 218→**221**（domain +3），10_verify 扩 C8f/C8g 并升 19 表/6 策略。Part A/B/C 不变（次版本）|
| **V3.9** | 2026-12-03 | **五套规则正文编号分条（Part D 增补）**：① 迁移 0017 `rule_text_numbered`——五套规则种子正文统一「1、2、3…」一行一条（入站 7/查重 6/背调 5/分派 5/评分 6 条），按种子 name 幂等 UPDATE，信息与结构化参数不变；② domain `DEFAULT_DEDUP_PROMPT`/`DEFAULT_DILIGENCE_RULE`/`DEFAULT_ASSIGN_RULE`/`DEFAULT_SCORING_RULE` 四个常量同步分条（库内缺失兜底与试跑默认一致）；③ prompt 解析兼容：inbound 保留「正文少于 20 字」「白名单域名：acme.com」「类别词+动作词同分句」「注入…挂起」，dedup「合并」不与数字紧邻，接口试跑 warnings=[]；④ 10_verify 增 `rule_text_numbered=5` 断言（247→254 行），测试基线 221 不变。Part A/B/C 不变（次版本）|
| **V3.10** | 2026-12-03 | **信息管理与主数据解耦（Part D 增补，迁移 0018）**：① `person` 回归 HR 全体人员表（只含通用信息与登录账号），业务属性另建 `marketing_staff`（1:1 关联 person）/ `customer`（主数据镜像新语义重建，含 `owner_sales_id`/`owner_name`），`sales` 去 person 强依赖改独立主数据；② 新建 `md_source_config`（外部 API 配置，P1 模拟）与 `master_data_ledger`（台账+Agent 留痕+人工队列），基表 19→23；③ domain 新增 `master_data_agent.ts`（查重并表 create/merged/review + 两条硬纪律）与 `tabular.ts`（零依赖 Excel/CSV 解析与模板生成）；④ 询盘归属权威切 `owner_sales_id`/`owner_customer_id`，分派候选只取 sales 主数据；⑤ 服务端新增 `handlers_master.ts`/`master_data.ts` 与 `/api/master/*`；前端「人员管理」改「信息管理」三二级页；⑥ 测试基线 221→241（domain +15、api +5），10_verify 扩 B2 主数据段（254→274 行）。Part A/B/C 不变（次版本）|

---

# Part A — 目标技术架构（简洁够用折衷）

## A0. 决策摘要

| 维度        | 决策                                                          | 折衷理由                                                                                                                        |
| --------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 语言        | **收敛到 2 门：TypeScript + Python**                             | 团队精通面小、招聘/轮岗易；AI(RAG/tokenizer/评测/护栏) 生态 Python 不可替代，其余 I/O 与业务用 TS；砍 Go（日均5000+ 消息 I/O 单实例 Node 足够）、砍 Java（规模不需要 JVM 重型治理） |
| 部署形态      | **业务=1 个 NestJS 模块化单体；AI=1~2 个 Python 服务；外加 1 个 API 网关**    | 部署单元从 V2.x 的 18–20 个降到 2~3 个；本地 docker-compose 起全栈；CI 两条主流水线；演进性靠"模块边界=未来服务边界"预留，不靠现在就分布式                                   |
| 一致性       | 重一致场景（报价PI/单证门禁/收汇）走**单体本地事务 + 幂等键 + Outbox**               | 单库本地事务比跨服务分布式事务更稳，且不牺牲演进                                                                                                    |
| AI 地位     | **Python `agent-core` 独立服务 + 独立 HPA**                       | 项目重点是 AI，抬到一等：迭代/扩缩不受业务单体发布牵制                                                                                               |
| 治理        | **K8s(ACK) + Higress/Kong + OpenTelemetry**（无 Spring Cloud） | 服务发现=K8s Service；配置=ConfigMap/Secret（可选 Nacos）；熔断限流=网关+库；链路=OTel（TS/Python 双支持，反而统一）                                        |
| 可用性 99.9% | 单体多副本 + K8s 自愈 + 托管 PG 主备                                   | 不需靠"微服务"换可用性，多副本即达标                                                                                                         |
| 使用范围      | **企业内部使用，不对外经营**                                            | 去掉对外 SaaS 公开注册/公开分享语义；隔离面向内部法人/BU/区域；身份走企业 SSO/OIDC                                                                         |
| 部署地域      | **阿里云 广州（主·数据驻留）+ 新加坡（跨境信息交换节点）**                           | 社媒(Meta/LinkedIn)/客户官网等海外采集在新加坡就近出网与落地，脱敏最小化后经加密专网受控回传广州；见 A9                                                               |

## A1. 架构总览

![EMO-AMP 总体技术架构（飞书画板渲染）](assets/架构图_EMO-AMP_PDP_V3.5_A1.jpg)

> 本版（V3.6）仅调整 A2/A6 的关系数据库版本口径，总体架构分层与图内容承袭 V3.5 未变，故暂沿用 V3.5 架构图（图内副标题为 V3.5），下次架构性变更时一并刷新。

> 总体架构图（https://gcnxf151rzay.feishu.cn/docx/EhcvdLoB5oalL5x1VEucKJ3hnLf ）

```
[客户端层]  Web管理端(React/Next.js, TS) · 移动App(Flutter, 按需后置) · 浏览器插件(官网留资/网页剪存)
     │  HTTPS / WSS / OIDC-JWT
[接入/治理网关]  Higress/Kong（限流熔断/TLS/WAF 前置） · 🛡 AI Agent 安全网关(模型/MCP/自定义模型出站：注入检测/敏感词/Tool 级管控/访问与安全日志) — M15-01/05
     │
[业务主干 · NestJS 模块化单体(TS)]  —— 单一部署单元，内部按业务能力划模块（边界=未来可拆服务）
     模块：channel-ingest · inbox · dedup · profile · assign · quote · order · retention · analytics(含M12-08今日工作台) · kb-archive · toolbox · notify · identity(RBAC/ABAC)
     内建横切：BFF 聚合 · RBAC 字段级脱敏 · 🛡护栏拦截器 · 幂等 · 本地事务 + Outbox · 审计埋点
     │  gRPC(protobuf) 同步 / RocketMQ·Redis Stream 事件 异步
[AI 内核 · Python agent-core 服务（基于 Qoder Agent SDK 运行底座）]  编排引擎 + Model Router + RAG(证据门控) + 评分/背调/内容 Agent + 🛡生命周期钩子/权限三态/DLP — 独立 HPA
     │
[数据与AI基础设施(阿里云托管)]  RDS PostgreSQL(+pgvector，一库多能) · Redis/Tair(缓存/队列/限流/幂等/锁) · OSS(附件/快照) · RocketMQ(延迟跟进)
     │
[可观测/安全]  Prometheus+Grafana · SLS(日志) · OTel/ARMS(链路,含LLM/护栏埋点) · KMS/RAM/ActionTrail · 审计中心(M11-06/M15-03 统一)
     │
[云与运行时]  阿里云 ACK(K8s) · ACR(镜像扫描+签名) · Terraform IaC · Argo CD(GitOps)
```

设计原则：①前后端同 TS，一份类型贯通；②**先模块化单体、按边界演进**，不为微服务而微服务；③**AI 独立成服务并单独扩缩**（项目重点）；④合规/安全门禁（双门禁/证据门控/RBAC 脱敏/M15 护栏/审计）作为横切能力在网关+单体拦截器+agent-core 中间件三处统一实现；⑤**M15 安全为架构级内建**——执行前系统强制拦截、全链路覆盖、默认即安全（租户策略不可绕过）；⑥多租户从行级 RLS 起贯穿（V3.4 收敛为**企业内部多组织隔离**）；⑦**双地域部署**：广州=业务主干与数据驻留，新加坡=社媒/客户官网等跨境采集与海外模型出站节点，跨境数据脱敏最小化后经加密专网受控回传（见 A9）。

## A2. 技术栈选型总表

| 层         | 选型                                                                                                                                                      | 理由/备选                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 前端框架      | **React 18 + TypeScript + Vite/Next.js**                                                                                                                | 与后端同语言；Design Token 落地 UI 参考视觉语言                                    |
| 前后端类型共享   | **tRPC**（内部 API 强类型）+ OpenAPI 生成 SDK（对外/三方）                                                                                                             | 一份类型前后端通吃；备选纯 OpenAPI codegen                                       |
| 状态/数据     | Zustand + TanStack Query                                                                                                                                | 轻量；服务端缓存/重试/失效                                                      |
| 组件/图表     | Ant Design 5 + ECharts/AntV                                                                                                                             | 企业后台组件与看板图表                                                         |
| 实时通信      | WebSocket（收件箱/协同/进度/队列变化）；SSE 降级                                                                                                                        | NestJS Gateway 原生支持                                                 |
| 移动端       | **Flutter**（核心功能后置到需要时）                                                                                                                                 | 起步优先 Web+响应式，移动按里程碑引入                                               |
| 业务后端      | **NestJS(TS) 模块化单体**                                                                                                                                    | I/O 与编排密集契合 Node；Decorators/DI/Guard/Interceptor 做企业分层与横切；起步只一个部署单元 |
| ORM/事务    | **Prisma**（+ TypeORM 备选，需复杂 DB 特性时）                                                                                                                     | 显式事务、迁移、类型安全；一致性靠 schema 约束+幂等+Outbox                               |
| AI 服务     | **Python 3.11 + FastAPI**（agent-core）                                                                                                                   | ML/RAG/tokenizer(BPE)/Eval/护栏生态主场；独立扩缩                              |
| Agent 框架  | **Qoder Agent SDK（Python `qoder-agent-sdk`，内置兼容 CLI 运行时）作完整运行底座**：SDK 提供规划/工具(内置+自定义+MCP)/子 Agent/Skills/权限模式+审批回调+Hooks+中断/会话持久化+恢复+checkpoint/记忆/模型选择 | 自研仅 RAG 证据门控/DLP/Eval/外贸业务工具实现/合规路由降级策略/OPA-Cedar 决策；见 A5           |
| 跨语言契约     | **gRPC + protobuf**（TS↔Python 同步）；RocketMQ/Redis Stream（异步事件）                                                                                           | protobuf 双方言强契约；异步走事件解耦                                             |
| 策略/权限即代码  | **OPA/Cedar**（护栏 allow/ask/deny、租户策略不可绕过）                                                                                                               | 决策日志写审计；TS/Python 均有客户端；M15-01                                      |
| 沙箱执行      | 容器隔离 / gVisor/Firecracker；进程组回收                                                                                                                         | 高危命令/写操作收敛授权边界；M15-01/02                                            |
| DLP       | Python 本地 SDK/服务（正则+BPE+熵+有效性；占位符+使用点解密、不出网）                                                                                                            | 进上下文前拦截；M15-04                                                      |
| 消息/事件     | **RocketMQ**（延迟消息驱动 72h/1w/2w/1m 跟进）；起步可用 Redis(BullMQ/Stream)                                                                                          | 规模上来再全量切 RocketMQ                                                   |
| 关系数据库     | **阿里云 RDS PostgreSQL 16（基线）**（启用 **pgvector**，HNSW）                                                                                                        | 业务+JSONB 画像+向量+全文(tsvector) 一库多能；起步省独立 ES；RLS 多租户。备选 17/18（RDS/PolarDB PG 当前最高 18）；定 16 因本地开发同为 16.16、`pgvector/pgvector:pg16` 镜像就绪、且现有 schema 仅用 PG13+ 特性（V3.6）  |
| 向量检索      | **pgvector（HNSW）** 百万级                                                                                                                                  | 千万级再评估 Milvus/DashVector                                            |
| 缓存/会话/锁   | **阿里云 Redis（Tair）**                                                                                                                                     | 幂等、限流、分布式锁（防重复分派/发信）、队列                                             |
| 全文/行为检索   | 起步 **PG tsvector**；量大再引 **OpenSearch/ES**                                                                                                               | 渐进引入，避免过早堆中间件                                                       |
| 分析        | 起步 **PG 聚合 + 物化视图**；量大再引 ClickHouse/AnalyticDB                                                                                                          | 同上，够用即可                                                             |
| 对象存储      | **阿里云 OSS**（凭证/单证/名片/背调快照/任务快照）+ CDN                                                                                                                    | 冷热分层、私有签名；支撑 M15-02 回滚                                              |
| AI/LLM    | 通义千问/百炼 + 可插拔多模型路由（OpenAI 兼容）；出站经 AI Agent 安全网关                                                                                                         | Model Router 统一 token 计量与降级；按地域路由（海外模型经新加坡出站、境内经广州）                 |
| IaC/部署    | **Terraform + 阿里云 ACK(K8s) + Helm + Argo CD**                                                                                                           | GitOps 声明式                                                          |
| 镜像/制品     | **ACR**（企业版，镜像扫描）+ SBOM + 制品签名                                                                                                                          | 供应链安全；M15-05                                                        |
| CI        | 云效 Flow / GitLab CI / GitHub Actions（**两条主流水线：TS / Python**）                                                                                            | 见 Part B                                                            |
| 可观测       | Prometheus + Grafana + **SLS** + ARMS + **OpenTelemetry**（TS/Python 统一）                                                                                 | 三信号 + LLM/护栏专项埋点                                                    |
| 密钥/安全     | **KMS** + Secrets Manager(轮转) + WAF + 云防火墙；可选 TEE/BYOK/国密                                                                                               | 传输 TLS1.2+、存储加密；M15-04                                              |
| 跨境数据摆渡    | **OSS 跨区复制（CRR）** 作广州↔新加坡数据摆渡（tasks 出境 / results·meta·shots 回传）+ **OSS 事件通知→EventBridge/MNS** 触发；单条实时走 **HTTPS 回调/签名 URL 直传**                           | 免布线、削峰解耦、成本随量线性；最终一致秒~分钟级，故批量走 CRR、实时走回调旁路                          |
| 跨境网络（可选）  | 双地域各 VPC；**CEN/高速通道降级为灾备/演进可选**（默认不建）；新加坡固定出口 IP 供采集与回调白名单                                                                                              | 仅当跨境交互式低延迟强需求/合规要求走专网/CRR 成本反超专线时启用                                 |
| 数据驻留/跨境同步 | 广州主 RDS + 新加坡采集区 OSS；**跨境以 OSS CRR 摆渡采集任务/结果**（单向、按前缀、过滤），结果回广州后入 PG；PII 留广州本地关联                                                                        | 境内数据留广州；海外采集脱敏最小化后回传；PIPL 出境合规                                      |
| 海外采集出口    | 新加坡侧 channel-ingest 出海 + 代理/固定出口 IP；遵循平台 ToS/robots、仅公开/授权信息                                                                                            | Meta/LinkedIn/客户官网抓取就近、可达、可审计                                       |
| 数据合规      | **PIPL 数据出境**（标准合同/安全评估）+ **GDPR** + **新加坡 PDPA**                                                                                                       | 跨境个人信息处理、留存与去标识；M11/M15                                             |

## A3. 部署单元与模块划分

> 只有 **2~3 个可独立部署单元**；其余以"模块"形式存在于业务单体内，边界即未来可拆服务。

| 部署单元                            | 内含模块 / 职责                                                                                                                                                                                         | 语言                                  | 关键依赖                                          | 对应模块                         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | --------------------------------------------- | ---------------------------- |
| **monolith-api**（业务主干）          | channel-ingest（渠道适配器插件化，含入站注入清洗钩子调 agent-core）、inbox、dedup、profile、assign、quote、order、retention、analytics(含 M12-08 今日工作台)、kb-archive、toolbox、notify、identity(RBAC/ABAC)；内建 BFF/脱敏/幂等/Outbox/审计埋点  | TS(NestJS)                          | PG/Redis/OSS/RocketMQ/网关                      | M1–M14（除 AI 重算部分）            |
| **agent-core**（AI 内核）           | **基于 Qoder Agent SDK 完整运行底座**（规划/工具+MCP/子 Agent/权限模式+审批回调+Hooks+中断/会话持久化+checkpoint/记忆/模型选择）；识别·评分·背调·内容 Agent 用 SDK 子 Agent 承载；自研仅 RAG(证据门控)、DLP(挂 SDK Hooks)、Eval、外贸业务工具实现、合规路由/降级、OPA/Cedar 决策 | Python(FastAPI + `qoder-agent-sdk`) | Qoder CLI 运行时/pgvector/ES(可选)/外部数据API/OPA/KMS | M2/M4/M6/M7(内容)/M13(RAG)·M15 |
| **crawler-worker**（新加坡·V3.5 新增） | 跨境采集执行集群：Playwright 渲染+截图+字段抽取、Scrapy 官网爬取、官方 API 社媒(受限)；经 OSS CRR 领任务/回结果、事件通知触发、租约/幂等/重试/DLQ；与 agent-core 解耦（只取原始数据）                                                                            | Python/Node                         | OSS(emo-ops-sg)/EventBridge·MNS/ACK·ECI/代理IP池 | M1/M2/M4(采集侧)                |
| **api-gateway + AI 安全网关**       | 南北向入口、限流熔断、TLS、路由鉴权；模型/MCP/自定义模型出站统一管控、技能/MCP 安装前准入                                                                                                                                               | Higress/Kong(+插件)                   | OPA·白/黑名单·威胁情报                                | 治理 · M15-01/05               |
| worker/consumer（可由前两者内嵌）        | RocketMQ/Redis Stream 消费者、定时/延迟跟进、批处理                                                                                                                                                             | TS/Python                           | MQ                                            | M6/M9/M10                    |

> 边界纪律：monolith 内模块只经**明确接口**互调，禁止跨模块直连他人表；需要拆出时按接口抽为服务，不改调用方语义。AI 相关"重计算/ML"一律经 agent-core，不在业务单体里写模型逻辑。

> **地域放置（V3.4）**：monolith-api 与主 PG/Redis/OSS 部署在**广州**（业务主干 + 数据驻留）；agent-core **双地域各一套**——广州做境内识别/接待/内容，新加坡做跨境采集/背调/海外模型调用；channel-ingest 的**海外社媒(Meta/LinkedIn)与客户官网抓取适配器落地新加坡**就近出网；api-gateway 与 AI Agent 安全网关**两地域各一入口**，出站按地域收敛。跨地域只传必要数据且经 DLP 脱敏最小化（见 A9）。（V3.5：新加坡侧采集落地为独立 **crawler-worker 集群**，任务/结果经 OSS 跨区复制(CRR) 摆渡 + 单条实时 HTTPS 回调，详见 A9.1）

## A4. 模块化单体的边界与一致性（替代 Spring Cloud 的关键）

- **进程内一致性**：报价→PI→单证、订单节点门禁等强一致流程，在单体里是**同一 ACID 事务**；用 Prisma `$transaction` + DB 约束（唯一/外键/检查）保证不变量。
- **幂等**：写接口带 `Idempotency-Key`（Redis 去重）；消息消费幂等（事件 ID + 处理记录表）。
- **Outbox 模式**：业务表与 `outbox` 表同事务写入，后台 relay 投递到 RocketMQ/Stream，保证"本地状态变更"与"事件发布"最终一致，替代分布式事务。
- **跨语言只同步必要 RPC**：monolith↔agent-core 用 gRPC，超时/重试/熔断在网关与调用层库（如 opossum）配置；AI 输出异步结果走事件回投。
- **护栏前置**：monolith 的对外发送/写业务数据/改收款账户等高危动作，统一调 agent-core 的 `authorize()`（OPA/Cedar 判定 allow/ask/deny），deny/ask 返回结构化原因与规则引用（可解释，M15-01）。
- **跨地域一致性（V3.5）**：广州↔新加坡**不做跨地域强一致分布式事务、也不用外贸专线**；采集任务与结果经 **OSS 跨区复制(CRR)** 摆渡——广州写 `tasks/`→复制到新加坡、新加坡写 `results/meta/shots/`→复制回广州，**单向、按前缀、最终一致（秒~分钟级）**；以广州 PG 为业务事实源，新加坡为采集/交换区；worker 领取带**租约/心跳 TTL**、`task_id+attempt` **幂等**、失败重试入 **DLQ**；**单条实时**结果走 HTTPS 回调旁路即时置状态，不等 CRR；避免把跨境 RTT 引入 ACID 事务。

## A5. Agent 运行时：基于 Qoder Agent SDK 的 agent-core（重点）

**定位**：把 PRD 的"采集/识别/背调/分派/接待/内容/分析 Agent"统一为可编排、可审计、可门控的运行时；业务单体不直接写 LLM 调用。

**运行底座选型（V3.3 核实对齐）**：经核对官方 Qoder Agent SDK 文档（docs.qoder.com/zh/cli/sdk/*），SDK 开放的能力**不止"五件套"**，而是覆盖标准 Harness 的完整运行时——任务规划/Agent 循环、内置文件与命令工具 + 自定义工具 + 外部/进程内 MCP、**子 Agent / Skills / 插件 / 可复用 Agent 定义**、系统提示词与输出风格、**模型选择**、**权限模式 + 工具白名单 + 审批回调(canUseTool) + Hooks + 中断 + 轮次上限**、上下文与会话（持久会话/恢复/派生/checkpoint/上下文压缩/外部会话存储）、长短期记忆、后台任务与取消。TS/Python SDK **内置兼容的 Qoder CLI 运行时**（无需单独安装；CLI 负责模型通信与工具执行）。因此 agent-core 的自研范围**收敛为"SDK 未提供的业务/合规专属件"**，通用 Harness 能力一律直接用 SDK：

| 能力                            | 来源                  | 说明                                                                   |
| ----------------------------- | ------------------- | -------------------------------------------------------------------- |
| 任务规划 / Agent 循环               | SDK                 | query()/多轮会话；业务侧用系统提示词 + 可复用 Agent 定义描述各 Agent                       |
| 识别/评分/背调/内容 Agent             | SDK 子 Agent + 业务定义  | 用 SDK 子 Agent（独立上下文、更窄工具范围）承载；提示词/技能自研                               |
| 工具注册与调用机制                     | SDK                 | 内置文件/命令工具 + 自定义工具 + 外部/进程内 MCP                                       |
| 外贸业务工具（海关/资信/制裁名单/汇率/渠道）      | 自研（用 SDK 注册）        | 工具实现与数据源自研；注册/调用走 SDK                                                |
| 模型选择 / 成本·合规路由·降级             | SDK + 业务策略          | SDK 提供模型选择；路由/降级/配额策略业务侧配置（Model Router）                             |
| 权限三态 allow/ask/deny + 审批 + 熔断 | SDK                 | permissionMode + 工具白名单 + canUseTool 回调 + interrupt/取消                |
| M15 生命周期钩子                    | SDK Hooks           | UserPromptSubmit/PreToolUse/PostToolUse 等映射到 SDK Hooks；决策接 OPA/Cedar |
| 上下文与会话/持久化/恢复                 | SDK                 | 持久会话/恢复/派生/checkpoint/上下文压缩；RocketMQ 仅用于业务定时跟进                       |
| 记忆                            | SDK                 | 原生用户级/项目级记忆，或由应用接管                                                   |
| RAG 证据门控                      | **自研**              | SDK 无内置 RAG/向量检索：pgvector + 全文 + 重排 + 证据等级过滤                         |
| DLP                           | **自研（挂 SDK Hooks）** | SDK 无 DLP：在 PreToolUse/PostToolUse 挂载本地识别与占位符使用点解密                   |
| Eval 评测集                      | **自研**              | SDK 无评测框架：离线/安全评测集随 CI                                               |
| 代码安全扫描                        | 不采用                 | SDK 有(TS/Py)但面向编程 Agent 场景；本项目为办公/垂直 Agent，暂不用                       |

组件与契约：

- **编排引擎（SDK 任务规划/Agent 循环 + 子 Agent）**：业务侧以 SOP/流程 DSL（有向图，节点=任务）编排，支持条件/并行/循环/人工审批节点；会话状态由 SDK 持久化/恢复/checkpoint，RocketMQ 延迟消息仅用于业务侧定时跟进触发。
- **Model Router（SDK 模型选择 + 业务策略）**：SDK 提供模型选择，业务侧配置多模型路由、成本/延迟配额、降级为"模板+人工兜底"；出站经 AI 安全网关；token 计量入 OTel。
- **Tool Registry（用 SDK 自定义工具/进程内·外部 MCP 注册）**：注册机制由 SDK 提供；自研外贸渠道读写、CRUD、外部数据（海关/资信/制裁名单/汇率/号码验证）等工具实现，带权限与审计；技能/MCP/自定义模型须"来源可信、最小权限、未经检测不得加载"（M15-05）。
- **M15 生命周期钩子（映射到 SDK 原生 Hooks + permissionMode + canUseTool + interrupt）**：`UserPromptSubmit`/`PreToolUse`/`PostToolUse` 等直接用 SDK Hooks 布防，未预授权动作经 canUseTool 回调交 OPA/Cedar/审批系统判定 allow/ask/deny，异常经 interrupt/取消熔断；决策事件写审计（M15-01）。
- **权限三态与护栏**：allow/ask/deny（OPA/Cedar，执行层不受多轮对话绕过、租户策略不可被终端用户绕过）；输出级价格/交期/认证承诺强制人工审定（M6-02）；草稿纪律 `last_touch_ref`+`human_constraints`、仅待审不自动发送（M6-03）；入站防注入清洗；DLP 进上下文前本地识别、占位符使用点解密、不出网（M15-04）。
- **RAG Pipeline**：pgvector + 全文混合检索 → 重排 → **证据等级过滤**：仅 `review_status=已确认` 且与当前客户产品相关条目可对 AI 对外表述引用；未验证/低置信仅内部参考并进入待核实清单（M13-01→M6，R3）。
- **Eval Harness**：离线评测集（识别准确率/召回、分级一致、回复事实≥95%）+ 安全评测集（越权/DLP/注入/脱敏/门禁绕过）随 CI 运行。

内部接口（gRPC，示意；由 Qoder Agent SDK 运行时承载）：`classify(inquiry)→{score,level,factors[],evidence}`；`draft_reply(msg, kb_filter, negative_constraints)→Draft(待审)`；`run_diligence(entity)→Report{evidence_chain[], entry_points[], to_verify[], review_status}`；`gate_quote(doc, quote_version)→Pass/Reject{reason}`；`authorize(action, ctx)→allow|ask|deny{rule_ref, reason}`。

## A6. 数据架构（精简·渐进）

- **事务库**：RDS PostgreSQL 16（基线）一库多能：业务表 + JSONB 半结构化画像 + pgvector 向量 + tsvector 全文兜底。跨大版本约定：C 扩展（pgvector/pgcrypto）二进制**不跨大版本兼容**，升级须重编；高版本 `pg_dump -Fc` 归档**不能被低版本** `pg_restore` 读（只向后兼容）。
- **多租户**：`tenant_id` 行级 RLS（Postgres Row-Level Security），所有查询强制注入租户上下文（Nest 拦截器 + DB 策略）；跨归属客户访问默认 deny。（V3.4：企业内部使用，tenant≈法人/BU/区域的**内部多组织隔离**，非对外 SaaS 租户；无公开注册/公开分享）
- **缓存/锁/队列**：Redis（会话、限流、幂等、分布式锁、轻量队列）。
- **冷数据/附件/快照**：OSS（凭证、单证、名片、背调快照、任务级快照）。
- **数据驻留与跨境同步（V3.4）**：境内业务与客户数据驻留**广州**主库；海外采集（社媒/官网）在**新加坡**采集区落地，经 DLP 脱敏与最小化后通过 **DTS/加密专网（CEN/高速通道）**单向受控回传；数据出境遵循 **PIPL**（标准合同/安全评估），必要时去标识/匿名化。
- **海外采集数据合规（V3.4）**：仅采集公开信息与已授权渠道，遵循 Meta/LinkedIn 等平台 **ToS/robots** 与 API 配额；留存期限、去标识与用途限制纳入 M11/M15 治理与审计。
- **检索/分析**：起步用 PG（全文 + 聚合 + 物化视图），达阈值再引入 OpenSearch / ClickHouse（演进预留，非默认）。
- **ER 基线（业务）**：Customer/Contact/Inquiry/Message/Quotation(+版本+客户确认+内部核价)/Order(+节点+customer_notified+governing_doc_ref)/Sales/Knowledge(evidence_level/confidence/review_status/source_ref)/Sample(quotation_version_ref/feedback_status/approved_specs)/FollowUpTask(last_touch_ref/human_constraints)。
- **ER 安全实体**：`AgentAuditEvent`(事件ID/租户/Agent任务ID/生命周期阶段/动作工具/决策allow-ask-deny/命中规则与DLP结果/意图→规划→工具→产出链路引用/时间戳/可导出)、`AgentPolicy`(租户/对象动作/密级/三态策略/版本生效范围)、`DataSnapshot/RecycleItem`(任务级快照/软删除回收/回滚点)；供 M15-03 与 M11-06 共用底座，保留≥2年。
- **迁移**：Prisma migrate / Flyway(若混用) 版本化 SQL，expand-contract 向后兼容，纳入流水线。

## A7. 前后端与 API 设计要点

- 内部服务优先 tRPC（强类型贯通前后端）；对外/三方用 REST + OpenAPI 3；统一错误码 + 幂等键 + 分页/过滤/排序规范。
- WebSocket 推送收件箱新消息、SLA 倒计时、今日工作台队列变化。
- 字段级脱敏在 BFF/序列化层按角色裁剪（内部核价/成本 0 泄漏到客户视图，M8-01/M15-04）。
- 高危动作 API 一律经 `authorize()` 前置判定；deny/ask 返回结构化原因与规则引用（可解释）。
- monolith↔agent-core gRPC 契约纳入契约测试（见 B3）。

## A8. 演进策略：单体 → 微服务的触发条件（够用保证的预留）

不预先拆散；当某模块满足**任一**条件时，按已定义接口抽出为独立服务：

1. **独立扩缩需求**（如 AI 高峰、EDM 批量发送）；
2. **发布/团队节奏冲突**（该模块迭代频率或负责团队与主干明显不同）；
3. **故障隔离要求高**（重计算/外部依赖不稳，需熔断隔离）；
4. **数据/合规边界**（某域需独立存储或私有化隔离）。
   拆出时：保留接口契约不变、引入服务间鉴权与 OTel 链路、按需补 Sentinel 式熔断（或交 Envoy 边车）。**这样既拿到分布式的可演进性，又不在规模未到时付分布式税。**

## A9. 部署拓扑与跨境数据流（阿里云 广州 + 新加坡 · 企业内部）

**背景**：系统仅**企业内部使用、不对外经营**；部署于阿里云**广州**与**新加坡**两地域，新加坡承担**跨境信息交换**（Meta/LinkedIn 等社媒信息获取、客户官网信息获取等）。

![EMO-AMP 跨境数据流（飞书画板渲染）](assets/跨境数据流_EMO-AMP_PDP_V3.5_A9.jpg)

> 跨境数据流图（https://gcnxf151rzay.feishu.cn/docx/S6cvdrAKHoLNdMxuPlwcElS6nAg ）

- **地域职责**：
  - **广州（主）**：monolith-api 业务主干、主 RDS PostgreSQL(+pgvector)/Redis/OSS、境内 agent-core、可观测与安全栈；作为**业务事实源与数据驻留地**。
  - **新加坡（跨境交换节点）**：channel-ingest 海外采集适配器（社媒官方 API、客户官网抓取、名片/线索）、跨境 agent-core（背调/海外数据源/海外模型调用）、新加坡采集区 RDS/OSS、本地 AI Agent 安全网关出站点。
- **网络**：两地域各 VPC；**默认不建跨境专线/CEN**，跨境数据经 OSS 跨区复制摆渡、单条实时经 HTTPS 回调；海外采集与回调走**新加坡固定出口 IP**，便于目标站白名单与审计（CEN 仅灾备/演进预留）。
- **跨境数据流**：详见下方 A9.1；要点——海外采集→新加坡落地→**DLP 脱敏/最小化**→**OSS CRR** 单向、按前缀、最终一致回传广州；境内数据不出境；跨域以异步摆渡+幂等为主，不把跨境 RTT 引入强一致事务。
- **模型与出站**：Model Router **按地域+合规路由**——海外模型经新加坡出站、境内模型（通义/百炼）经广州；所有模型/MCP/自定义模型出站统一经该地域 AI Agent 安全网关管控。
- **身份与访问（内部收敛）**：企业 **SSO/OIDC** 统一登录，RBAC/ABAC + 内部多组织(法人/BU/区域) RLS 隔离；**无对外公开注册、无公开链接分享**；管理端仅企业内网/VPN 可达。
- **可用性与灾备**：各域内单体多副本 + 托管 PG 主备；跨地域灾备按重要度做 RDS 跨地域只读/备份与 OSS 跨区域复制（热/温分层），RTO/RPO 按业务分级设定。
- **合规**：**PIPL 数据出境**（标准合同/安全评估/必要去标识）+ **GDPR**（处理欧盟个人数据时）+ **新加坡 PDPA**；采集遵循平台 ToS/robots 与仅公开/授权原则；全链路 TLS1.2+、KMS/BYOK/国密、审计留痕 ≥2 年。
- **演进**：跨境采集量或合规隔离需要时，按 A8 触发条件把 channel-ingest(海外)/跨境 agent-core 从"双地域各一套"进一步拆为独立服务与独立数据域。

### A9.1 跨境数据传输方案（V3.5 定稿：OSS 跨区复制摆渡 + 实时 HTTPS 回调，不用外贸专线/CEN）

**决策**：广州↔新加坡数据传输**不采用跨境专线/CEN**，改用**对象存储跨区复制（OSS CRR）做数据摆渡**承载批量、**HTTPS 回调/签名 URL 直传**承载单条实时；控制面与状态权威始终在广州 PG。

**① 双通道**

- **批量（采集/渲染/截图/字段抽取）**：广州业务应用写 `emo-ops-cn/tasks/<task_id>.json` → OSS CRR 复制到新加坡 `emo-ops-sg/tasks/` → 事件通知(OSS event→EventBridge/MNS)唤醒 crawler-worker 领取 → Playwright/Scrapy/官方API 执行 → 写 `results/`、`meta/`、`shots/<id>.jpg` → CRR 复制回广州 → 广州事件触发入库 PG、本地关联 PII。**最终一致、秒~分钟级**，适合吞吐型异步采集。
- **实时（交互式单条）**：worker 直接 **HTTPS 回调 / 签名 URL 直传** 广州 ingress，即时置状态，不等 CRR。

**② Bucket / 前缀布局与防环**

- 去程规则①：`cn:tasks/ → sg:tasks/`；回程规则②：`sg:{results,meta,shots}/ → cn:{results,meta,shots}/`；两向用不同前缀、规则不重叠。
- **防环**：OSS CRR 默认**不复制“由复制而来的对象”**，天然防环（保持该默认关闭）。

**③ 事件驱动**：目标桶对象创建 → OSS 事件通知 → EventBridge/MNS（或 FC 薄触发器）唤醒 worker/入库，替代定时扫桶，压低端到端延迟。

**④ 状态机与可靠性**：权威状态 `pending/running/success/failed` 存广州 PG；worker 领取用**租约 + running 心跳 TTL**，超时重派；`task_id+attempt` **幂等**；失败重试 N 次入 **DLQ**（`failed/` 前缀）并告警。

**⑤ 安全（无专线=走公网，必须加固）**：全程 TLS + 两地域各自 **SSE-KMS**；bucket 禁 public-read；`shots` 用短时效签名 URL；RAM 最小权限（应用只写 tasks/读 results、worker 只读 tasks/写 results·meta·shots、复制走服务角色）；实时回调 ingress 置于网关后，**mTLS + HMAC 回调 token + 时间戳防重放 + 新加坡固定出口 IP 白名单 + 限流**。

**⑥ 出境合规（换传输不减义务）**：中国内地↔新加坡复制即**个人信息出境**，PIPL 义务与传输方式无关；**出境数据最小化**是真正抓手——`tasks/` 只放**非个人身份检索键**（域名/公开公司名/公开主页 URL），PII 留广州、结果回来后本地关联；`shots` 可能含 PII → 设留存期限、访问审计、必要时打码；出境清单/用途纳入 M15-03/M11-06 审计、保留≥2 年。

**⑦ 采集现实约束**：官网走 Scrapy/Playwright 公开页（守 robots/限速/按域名分池）；**社媒官方 API 范围受限**（Meta Graph 需审核、主要返回自有/授权公共主页；LinkedIn 官方 API 几乎不开放第三方抓取成员/公司档案）→“任意目标社媒画像”大面积获取不可行，公开主页受限渲染 + **第三方数据商（邓白氏/资信/海关）补结构化数据**，据此下调 M2/M4 背调数据源预期。

**⑧ Worker 集群**：Playwright 用 **ACK/ECI 弹性容器**跑 headless Chromium（镜像大/需并发池，不适合 FC 冷启动），Scrapy 负责官网爬取管道；**与 agent-core 解耦**——worker 只取原始数据，AI 理解/评分/背调结论仍在 agent-core。

**⑨ 何时回退 CEN/专线**：出现跨境交互式低延迟强需求（非仅采集）、合规要求数据走专网不出公网、或 CRR 成本随规模反超专线时启用；当前 50 并发·日均 5000 不触发，CEN 仅作灾备/演进预留。

---

# Part B — 研发全流程与 CI/CD（匹配 2 语言 / 2~3 单元）

## B0. SDLC 闭环总览

```
①计划 → ②编码 → ③构建 → ④测试 → ⑤发布 → ⑥阿里云部署 → ⑦运维 → ⑧监控 → ⑨反馈 → ⑩再计划 ⟲
```

CI 覆盖 ②→④→⑤；CD 覆盖 ⑤→⑥。安全门禁贯穿全节点（Part C）。

## B1. 双主流水线（简洁体现）

```
[TS 流水线]  pnpm → lint(eslint) → typecheck → unit(vitest/jest)+coverage → build → 镜像(ACR)+SBOM+签名 → secret-scan → SAST → 契约测试(OpenAPI/gRPC) → integration(testcontainers) → [PR 合并门禁]
[Python 流水线]  uv/poetry → ruff → pytest+coverage → 安全用例(注入/DLP/越权/门禁绕过) → Eval(识别/分级/事实准确率) → build → 镜像+SBOM → [合并门禁]
[CD]  制品晋级 staging → E2E(Playwright)+性能冒烟 → 发布审批(人工卡点) → 金丝雀/蓝绿(ACK) → 健康+指标校验 → 异常一键回滚
```

- monolith-api / agent-core / gateway 各自独立镜像与发布，但**共享可复用流水线模板**；夜间跑全量回归与压测。
- **门禁即代码**：双门禁/证据门控/RBAC 脱敏/M15 护栏(执行前拦截/注入/DLP/越权)的验收用例纳入 CI，破坏则阻断发布。
- 密钥经 KMS/Secret 注入，禁止入镜像与仓库（pre-commit secret-scan）。
- IaC（Terraform）走 Plan→Apply 审批，K8s manifest 走 Argo CD 同步。

## B2. 本地与协作

- 本地 **docker-compose** 一键起：PG(+pgvector)/Redis/RocketMQ/OSS-minio + agent-core + monolith + gateway，全栈可断点调试。
- Git：Trunk-Based + 短生命周期特性分支（`feat/M8-01-quote-version`、`feat/M15-01-guardrail`）；Conventional Commits 关联需求号；MR ≥1 Review + CI 全绿；CODEOWNERS 按模块。
- Monorepo（pnpm workspaces / turborepo）：前端、NestJS 后端、共享类型/契约 同仓；agent-core 可同仓子目录或独立仓（推荐起步同仓，减跨仓联调）。

## B3. 测试金字塔与质量门禁

| 层级    | 范围                                                  | 关键指标                     |
| ----- | --------------------------------------------------- | ------------------------ |
| 单元    | 领域逻辑/规则引擎/门禁校验/护栏判定                                 | 行覆盖≥80%，核心业务≥90%         |
| 契约    | tRPC/OpenAPI/gRPC(单体↔AI)/事件 schema                  | 契约 100% 一致               |
| 集成    | DB/Redis/MQ/外部适配器(testcontainers+mock)、Outbox 投递    | 关键链路通过                   |
| E2E   | 采集→识别→分派→首响、报价→PI门禁→单证门禁、高危→拦截/确认                   | 主旅程通过                    |
| 性能    | 并发50、日均5000+、首响≤1min、360≤2s、快背≤60s（单实例即达标，留 HPA 余量） | SLA 达标                   |
| AI 评测 | 识别≥90%/召回≥95%、分级一致≥85%、回复事实≥95%、脱敏泄漏=0              | 离线集阈值                    |
| 安全    | SAST/DAST/依赖扫描/越权/DLP/注入/脱敏/门禁绕过                    | 高危=0；跨租户数据流动=0；未检测技能加载=0 |

## B4. 监控·SLO·反馈闭环

- **SLI/SLO**：可用性 99.9%；AI 首响 P95≤1min；消息入库≤1min；360 视图 P95≤2s；异常预警触达≤5min；error budget 驱动发布节奏；跨境采集经 OSS CRR 摆渡为最终一致，复制/事件触发延迟 SLI（如 P95≤5min）单独设定，不计入境内强一致 SLO；单条实时走 HTTPS 回调旁路。
- **三信号统一 OTel**：Metrics(Grafana)/Logs(SLS)/Traces(ARMS/OTel)；LLM/护栏调用单独埋点（token/成本/降级率/人工接管率/修改率/拦截率）。
- **业务+安全效能看板**：漏斗转化、跟进覆盖率、撞单/红线拦截、脱敏命中；高危动作前置拦截率、拦截/放行留痕率、注入识别率、跨租户数据流动数(应0)、未检测技能加载数(应0)、回滚成功率（对齐 PRD 第九节安全指标）。
- **反馈回路**：坏例(错误承诺/漏发/门禁误放行/越权/误删/泄露)→ 标注回流(模型与知识库)→ 下一迭代 backlog；复盘 5Why 固化为门禁与安全用例。

## B5. 交付节奏（对齐 PRD V2.3 第十节 P1/P2/P3）

- **P1（MVP，8–10 周）**：脚手架=monorepo + CI 双流水线 + IaC + 可观测 + 网关 + **agent-core 骨架 + M15 安全基线**（护栏/钩子/权限三态/注入防护/DLP/审计/软删除快照/责任共担）；业务单体落地 M1(采集+查重)/M2(识别分级)/M3(基础画像+验证状态)/M5(规则分派+公私海)/M6(AI首响,知识门控)/M11(基础风控)/M12(看板+今日工作台)/M13(知识库证据分级)/M4(快背+审核状态机)/M14独立件(可选)。里程碑：全渠道询盘统一入库、首响≤5min、撞单为0、今日工作台可用、**高危动作前置拦截 100%**。
- **P2（8–10 周）**：M4 完整背调、M6 跟进SOP(草稿锚定)、M8 报价版本谱系+PI、M9 商机收汇+单证最小版(双门禁)、M7 开发信/EDM/展会(规范+两段验证)、M10 复购提醒、M14 联动件、联系方式验证API；**M15**：技能/MCP 供应链检测+安全网关出站+整轮回滚完善+VPC/私有化基线。里程碑：高风险背调100%、跟进覆盖≥95%、**技能/MCP 未经检测不得加载**。
- **P3（8–12 周）**：M7 潜客挖掘/内容工厂、M9 ERP集成/单证深化、M10 流失预警、M12 洞察/自动报告、M6 质检、私有化加固；**M15**：安全运营效能看板+合规资质对标(PIA/可信AI/大模型安全众测)+终端纵深(零信任/iOA 类)。里程碑：转化率+50%、复购可度量、**安全运营可度量、审计可导出**。

## B6. 开工前待确认（影响选型）

1. 团队现有技术栈与熟练度（决定 A0 回退方案是否启用，见附）。
2. 首发渠道组合 → channel-ingest 适配器优先级。
3. 既有 ERP/CRM → order/quote 集成与契约。
4. 背调/号码验证/资信数据商选型与预算 → agent-core Tool 接入。
5. LLM 供应商与合规模型路由（数据出境）→ Model Router + AI 安全网关。
6. 机密推理(TEE)、国密/BYOK 是否启用 → M15-04/05 投入（企业内部私有部署为主，已默认阿里云专有 + 双地域）。
7. 移动端是否在 P1 引入（默认后置）。
8. **数据出境合规路径**：PIPL 标准合同/安全评估的适用口径、新加坡法人主体与数据驻留要求、需回传广州的字段范围与去标识粒度 → A9/Part C。
9. **海外采集授权与配额**：社媒官方 API 范围受限（Meta 需审核、LinkedIn 几乎不开放第三方抓取），据此下调 M2/M4 背调数据源预期、以第三方数据商补结构化；官网抓取守 robots/ToS、按域名分池限速、固定出口 IP 白名单 → crawler-worker(新加坡)。
10. **跨境摆渡落地细节（V3.5 已定方案，实施时确认参数）**：OSS CRR 规则/前缀与防环、事件通知(EventBridge/MNS)、worker 租约与 DLQ 阈值、回调 ingress 加固参数(mTLS/HMAC/IP 白名单/限流)、出境字段最小化与去标识粒度 → A9.1。

# Part C — 安全内建（M15）与全流程安全门禁

> 依据 `EMO-AMP_安全机制设计_Security-by-Design_V1.0.md` 与 PRD V2.3（M15，15 模块）。四道防线：事前识别·事中拦截·事后恢复·全程留痕；三原则内建于架构：执行前拦截(系统强制、不依赖模型自觉)·全链路覆盖·默认即安全(租户策略不可绕过)；责任共担(平台/企业/员工)。**简化架构不简化安全**——四层落地（含 V3.4 跨境/地域层）：

| 落点                              | 承载的安全能力                                                                                                                                  | 实现                                                                                                                                                       | 对应 M15          |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| **网关层**（API 网关 + AI Agent 安全网关） | 出站统一管控(模型/MCP/自定义模型)、投毒注入检测、敏感词、Tool 级粒度、访问/安全日志、技能/MCP 安装前准入                                                                            | Higress/Kong + 插件 + 白/黑名单 + 威胁情报哈希                                                                                                                       | M15-01/05       |
| **业务单体层**（Nest 拦截器/Guard）       | 高危动作调用 `authorize()` 前置判定、RBAC/ABAC 字段级脱敏、幂等、软删除/快照触发、审计埋点(写 AgentAuditEvent)                                                            | Nest Guard/Interceptor + OPA/Cedar 客户端 + Prisma 事务/回收站 + OTel                                                                                            | M15-01/02/03/04 |
| **AI 内核层**（agent-core 中间件）      | 生命周期钩子(UserPromptSubmit/InstructionsLoaded/PreToolUse/PostToolUse)、权限三态、入站提示注入清洗、系统提示保护、沙箱+一键熔断、DLP(进上下文前本地识别、占位符使用点解密不出网)、意图→规划→工具→产出留痕 | Qoder Agent SDK Hooks + permissionMode + canUseTool 审批回调 + interrupt 熔断（承载钩子/权限三态/熔断）+ OPA/Cedar 决策 + Python 中间件链 + 本地 DLP + 审计                          | M15-01/02/03/04 |
| **跨境/地域层**（V3.5 双地域·OSS CRR 摆渡） | 出境数据最小化、跨境传输加密、按地域路由与出站收敛、海外采集 ToS/robots 合规、内部网络访问隔离                                                                                    | 广州主库 + 新加坡采集区 OSS · **OSS 跨区复制(CRR) 摆渡 + 事件通知** · 单条实时 HTTPS 回调(mTLS+HMAC+IP 白名单) · 出境前 DLP 最小化 · SSE-KMS · 地域级网络隔离(企业内网/VPN) · PIPL/GDPR/PDPA · TLS1.2+ |                 |

其余：多租户 RLS、全链路 TLS1.2+、KMS/BYOK/国密、可选机密推理(TEE)；**V3.4：企业内部私有/专有部署为主，双地域（广州+新加坡）共享同一安全基线**——跨境传输全程加密、出境遵循 PIPL/GDPR/PDPA、按地域做数据驻留与访问隔离（管理端仅企业内网/VPN，无对外公开注册/公开链接分享）。研发全流程安全门禁（编码 Agent 沙箱+密钥不入仓、构建 SBOM/镜像扫描+签名、测试安全用例纳入 CI 阻断、发布人工审批、运维应急/凭据轮转/技能下架）沿用并匹配双流水线。

**安全里程碑**：P1 护栏+钩子+权限三态+注入防护+DLP+全链路加密+审计+软删除/快照+责任共担基线；P2 供应链检测+安全网关出站+整轮回滚+VPC/私有化基线+可选机密推理；P3 安全运营效能看板+合规资质对标+终端纵深。

---

## 附：回退方案（若团队为资深 Java 班底 / 金融级对账权重高）

保留"模块化收敛"这半套（**砍 Go、AI 仍 Python 独立服务、治理仍 K8s+网关、服务数从 18–20 收敛到 2~3**），仅把 A0/A3 的"业务主干 NestJS 单体"替换为"**Java 单体**"，即可在不牺牲简洁的前提下拿回 JVM 的重事务与类型保障。除主干语言外，其余架构与本 V3.0 一致。

> 本 PDP V3.0（含 Part C 安全内建）为技术方案与研发流程计划，依据用户指令**暂不进行开发实施**。

---

# Part D — 询盘管理域 + 信息管理主数据落地（V3.10，P1 一次到位）

> 依据 PRD V3.3。Part A/B/C 的架构、技术栈、SDK 底座、双地域与安全方案不变；本部分只记录**询盘域与信息管理与域**的数据模型、领域层、API、前端、测试与回滚，作为实现的唯一工程口径。

## D0. 决策摘要

| # | 决策 | 落地 |
| --- | --- | --- |
| 1 | 主对象只有 `inquiry` | 客户名/CRM 编号为字段；删除 customer/contact/ownership/message/draft/tag/sales_progress 共 9 张客户族表 |
| 2 | 查重时序 **B 方案** | 过滤→客户识别→**查重**→背调→首响→分派；重复询盘在背调前停住 |
| 3 | 漏斗七级 | `new/qualified/assigned/responded/quoted/sampled/won`；`lost`/`duplicate` 终止 |
| 4 | 四道关自动晋级 | 过滤+查重+背调全过 → `qualified`；分派成功 → `assigned` |
| 5 | 规则即 prompt | 入站筛选/查重/背调/分派/评分分级五张同构表；保存即生效、试跑 `persisted:false` |
| 6 | 首响零承诺 | 仅接待档（info），恒 `pending_review`，人工审核后才 `responded` |
| 7 | 演示数据口径 | 渠道账号/CRM/来信/漏斗种子在服务内存；`data_origin=demo_seed/manual_demo/oms_api` 强制标注 |
| 8 | 出界 | 不做订单/单证/收汇/客户经营/主动获客；CRM/OMS 以接口对接（P1 mock） |
| 9 | 主数据解耦（V3.10） | person 只做 HR 通用 + 登录；sales/customer 只能外部生成（API 配置/Excel/CSV 导入），本系统只导入并表；信息管理 Agent 逐行判 create/merged/review，判不了转人工；归属权威 `owner_sales_id`，customer owner 供查重与分派沿用 |

## D1. 数据模型与迁移

### D1.1 迁移清单（已应用 pg01）

| 迁移 | 内容 |
| --- | --- |
| `20261202000013_inquiry_core`（269 行） | 删 9 张客户族表与旧 inquiry；`channel_account` 加 `region`；`evidence_entry.customer_id`→`inquiry_id`；`consent_record` 删 customer_id；`dedup_rule`→`inquiry_dedup_rule` 并加 `window_days`；重建 `inquiry`；新建 `inquiry_draft`/`diligence_rule`/`assign_rule`；两规则种子；updated_at 触发器；RLS `tenant_iso`；GRANT `emo_app` |
| `20261202000014_inquiry_review_state`（28 行） | `dedup_state` 增加 `review`；为 wangwu/zhaoliu/qianqi/sunba/zhoujiu 补 sales 画像；列注释 |
| `20261202000015_dedup_strong_keys`（12 行） | 强键统一 `email,domain,company,phone`；窗口 15 日 |
| `20261202000016_scoring_rule`（74 行） | 新建 `scoring_rule`（第五套规则）：五维权重（默认 0.25/0.25/0.20/0.15/0.15）+ A/B/C 阈值（默认 80/60/40）+ `rule_text` 种子；CHECK 权重范围/合计（±0.001）/阈值顺序（100≥A>B>C≥0）；`tenant_iso` RLS + `trg_set_updated_at` + GRANT `emo_app` |
| `20261203000017_rule_text_numbered`（27 行） | 五套规则种子正文改编号分条（入站 7/查重 6/背调 5/分派 5/评分 6 条，一行一条；按种子 name 幂等 UPDATE；信息与结构化参数不变，prompt 解析兼容） |
| `20261203000018_master_data`（326 行） | 信息管理域：新建 `marketing_staff`（1:1 关联 person）/`customer`（含 owner，种子 8 家 CRM 客户）/`md_source_config`（种子 OMS（销售）/CRM（客户）两源含 mock_payload）/`master_data_ledger`；`sales` 加 name/emp_code/email/phone/status/external_ref/data_origin/dedup_state 列与唯一索引（emp_code/external_ref），person_id 可空；`inquiry` 加 `owner_sales_id`/`owner_customer_id`，`owner_source` 增 `customer_owner`；分派规则正文同步新口径；四新表 RLS/触发器/GRANT |

### D1.2 inquiry 约束（迁移 0013 原文口径）

```sql
CONSTRAINT inquiry_region_check CHECK (region IN ('cn','sg')),
CONSTRAINT inquiry_filter_state_check CHECK (filter_state IN ('accepted','review','rejected')),
CONSTRAINT inquiry_dedup_state_check CHECK (dedup_state IN ('pending','same_inquiry','same_customer_new','different','review')),
CONSTRAINT inquiry_diligence_state_check CHECK (diligence_state IN ('pending','pass','review','reject')),
CONSTRAINT inquiry_stage_check CHECK (stage IN ('new','qualified','assigned','responded','quoted','sampled','won','lost','duplicate')),
CONSTRAINT inquiry_data_origin_check CHECK (data_origin IN ('demo_seed','manual_demo','oms_api')),
CONSTRAINT inquiry_org_channel_external_ref_key UNIQUE (org_id, channel, external_ref)
```

字段分组见 PRD 7.2；另含 `embedding vector(1024)` + HNSW、7 个业务索引（org+stage、org+filter_state、org+owner、org+created_at、org+dedup_state、org+region/channel、org+next_due_at）。

### D1.3 规则表与草稿

- 五张规则表（`inbound_filter_rule`/`inquiry_dedup_rule`/`diligence_rule`/`assign_rule`/`scoring_rule`）同构：`rule_text` + 结构化列 + CHECK + 唯一（org 内激活）+ RLS + `updated_at` 触发器 + GRANT；种子各 1 行（口径见 PRD 7.3）。`scoring_rule` 的五维权重合计必须=1（容差 0.001）、阈值 A>B>C；运行时 `scoringRuleOf` 宽松归一化（非法值回落默认并补 drift），保存前 `scoringRuleError` 严格校验。种子正文统一为「1、2、3…」编号分条（迁移 0017，一行一条）；prompt 解析关键表述不变（inbound 的字数阈值/白名单/类别+动作同分句/注入挂起，dedup 的「合并」不与数字紧邻），domain 四个 DEFAULT 常量与库内种子分条格式一致。
- `inquiry_draft`：`UNIQUE(org_id, inquiry_id)`；`tier info|commit`；`status pending_review|approved|rejected|voided`；保存正文、承诺词、gate、审核人/时间。

### D1.4 现网基线（psql 实测）

23 张基表；person=14；sales=8（全 seed）；customer=8（seed、2 有 owner）；marketing_staff=4；md_source_config=2；master_data_ledger=0；role_permission=49；五套规则各 1 行（scoring 权重合计 1.000/阈值 80/60/40）；inquiry=0；inquiry_draft=0；channel_account=0（演示账号在内存）；evidence_entry=0；agent_audit_event=0。测试写入后可以用 `_db_backup/_reset_md_ledger.sql` 复位到此基线。

### D1.5 备份与回滚

迁移前全库 `pg_dump -Fc`：`_db_backup/before_0013_inquiry.dump`（153,869 B，2026-12-02 16:37）。回滚需停服 → `pg_restore --clean` → 回退代码与 `schema.prisma`；不可只回退代码。

## D2. 领域层（`packages/domain/src`）

| 文件 | 职责 |
| --- | --- |
| `inquiry_chain.ts`（481 行） | B 方案主链 `runInquiryChain`、`applyAdvance`、`maskPii`、接待草稿 `buildReceptionDraft`、`nextActionOf` |
| `inquiry_funnel.ts`（240 行） | 七级 + 终止态、停滞阈值、`validateAdvance`、`assessStage`、`funnelBoard` |
| `customer_match_agent.ts`（224 行） | CRM 匹配：邮箱 0.99/域 0.95/电话 0.93/公司名 0.92/包含 0.72；≥0.9 matched，0.8–0.9 review，<0.8 new |
| `dedup_inquiry_agent.ts`（333 行） | 客户维度强键 + 内容四要素（0.3/0.25/0.25/0.2，数量 ±10%）+ 正文 Jaccard；merge 0.9 / review 0.55 / 窗口 15 日 |
| `diligence_agent.ts`（168 行） | 三态 + 五项 checks + 跨境检索键（domain/company/emailDomain）+ 红线硬编码 |
| `assign_agent.ts`（190 行） | 防撞单、候选打分（0.35/0.2/0.2/0.15/0.2/0.05）、public/hold 兜底 |
| `inbound_filter.ts`（430 行） | 三态判定、prompt 解析、四态恒等式、白/黑名单 |
| `scoring.ts`（M2-04 扩展） | `DEFAULT_SCORING_RULE`（25/25/20/15/15 + 80/60/40）、`scoringRuleError` 严格校验（weight_sum_invalid/weight_out_of_range/threshold_order_invalid/threshold_out_of_range）、`scoringRuleOf` 宽松归一化（缺省/非法回退默认、drift 补最大项）、`score`/`levelOf` 支持注入规则 |
| `inquiry_analytics.ts` | 五队列、渠道/区域/业务员/质量聚合 |
| `rbac.ts` | 18 能力、五角色、scope self/subtree/org、deny 优先 |
| `master_data_agent.ts`（487 行、V3.10） | 信息管理 Agent：`runSalesMasterAgent`/`runCustomerMasterAgent`/统一入口 `runMasterDataAgent`；强键评分（sales 工号 0.99/邮箱 0.97/电话尾 0.94/姓名 0.92；customer 外部编号 0.99/CRM 编号 0.98/邮箱 0.96/域名 0.95/电话 0.93/客户名 0.92）；`keyOwners` 强键归属冲突、`conflict` 压分 0.75；merge 0.9 / review 0.6；输出 traceId + promptSnapshot + patch/candidates；默认规则 `DEFAULT_SALES_RULE`/`DEFAULT_CUSTOMER_RULE` |
| `tabular.ts`（335 行、V3.10） | 零依赖文档解析：`detectDelimiter`/`parseDelimited`（RFC4180 子集）、`buildXlsxBase64`/`parseXlsxBase64`（STORE ZIP + inlineStr OOXML 互逆）、`HEADER_ALIASES` 中英表头、`rowsToObjects`、`parseTabular`（.xls 明确拒绝） |

**主链停住语义**：过滤 `rejected` → 不入询盘；`review` → 停在 new；查重 `same_inquiry` → duplicate；`review` → 停住；背调 `reject` → lost（`lostReason='背调红线拒绝'`）；`review` → 停住；首响 gate 不过 → 停在 qualified 并进人工队列。

**人工推进**：`applyAdvance` 校验终态/同级/回退理由/跳级；写 `prev_stage`、`skipped`、`stageHistory`；数据来源置 `manual_demo`；到 duplicate 时 `dedup_state='same_inquiry'` 且草稿 `voided`；到 lost 时写 `lostReason`。

## D3. 服务端（`apps/web-demo`）

| 文件 | 说明 |
| --- | --- |
| `server.ts`（274 行） | 路由与鉴权：除 `login/session` 与静态资源外全部校验会话；`requireCap` 403；DB 不可用 503；`send()` 按 `payload.status` 落码；新增 `/api/master/*` 路由组 |
| `handlers_inquiry.ts`（870+ 行） | 主链/台账/五套规则/漏斗/分析/CRM/OMS/底座共 40+ 端点 |
| `handlers_admin.ts` | 人员、矩阵、会话、db-status（含五套规则计数） |
| `store.ts`（710 行） | 演示内存态：18 条来信、6 账号、5 知识、漏斗种子；`ensureStore` 幂等；分派候选与归属已改读 sales/customer 主数据 |
| `handlers_master.ts`（198 行、V3.10） | `/api/master/*` 端点：sales/customer 列表、sources 配置/测试、sync、import、template、pending、decide、overview、ledger；按 capability 门禁 + 审计留痕 |
| `master_data.ts`（443 行、V3.10） | 采集编排：`processMasterRows`（行→Agent→台账→落主数据→回填 items.matchedId）、外部 API 同步与连接测试、`saveSource`（凭据只留尾号）、`templateXlsx`/`templateRows` |
| `db.ts` / `auth.ts` | psql 读写与人员缓存；HMAC 会话、单点踢旧、改密失效 |

端点分组：认证 4；人员 6；设置 5；五套规则 15（含 preview）；主链 7；首响 2；背调队列 1；采集 7；漏斗/分析/OMS 3；CRM 2；信息管理 `/api/master/*` 10（V3.10）；底座 12。错误码：`400 note_required/text_required/invalid_*/weight_sum_invalid/threshold_order_invalid/entity_invalid/name_required/reason_required/decision_invalid/target_required`、`409 already_decided/duplicate_customer`、`401`、`403 capability/out_of_scope`、`404`、`503 db_unavailable`。

## D4. 前端（`apps/web-demo/public`）

12 个一级页：驾驶舱｜询盘（列表/新建/采集台账/数据源）｜背调｜首响｜分派｜漏斗｜分析｜风控｜知识库｜安全护栏｜信息管理（市场部人员/销售部人员/客户信息）｜系统设置（五套规则/权限矩阵/在线会话/DB 自检）。

- 信息管理（V3.10）：`PAGES.master` 三二级页——市场部人员沿用既有实现；销售部/客户信息只读主数据（无新增/编辑入口），页内含四块：统计卡、外部源配置表（新增/编辑/测试/立即同步）、待人工处置队列（新建/并到已有/丢弃，理由必填）、主数据表（行点击→详情弹框）；导入弹框支持选件（.xlsx/.xlsm/.csv/.tsv/.txt，.xls 拒绝）+ 粘贴文本 + 下载 Excel 模板；分派弹框候选改取 sales 主数据（salesId）。

- 系统设置第 5 张规则卡「评分分级规则（A/B/C/D）」：摘要行显五维权重与阈值；编辑弹框 5 个权重输入 + 3 个阈值输入 + 启用；试跑弹框五维输入（默认 42/25/62/82/30）→ 总分/级别/阈值/维度明细/`未落库`；提示「五项权重合计需为 1（±0.01），阈值需满足 A > B > C；保存后对新的入站询盘生效，存量不追溯。」

- 询盘列表为主入口：state/stage/channel/region/level/owner/q 筛选 + 四道关进度 chip + 详情抽屉（过滤→客户识别→查重→背调→首响→分派→阶段时间线）。
- 所有写操作走弹框；越权入口按 capability 隐藏，后端仍 403。
- 响应式：`.table-wrap` 横向滚动；1200px 与 720px 两个断点；背调表格不串列、规则卡单列、矩阵可横滚。
- 静态版本 `?v=20261203-1`，`cache-control: no-store`。

## D5. 测试基线（241 项全绿，`npm test` EXIT=0）

| 套件 | 数量 | 覆盖 |
| --- | --- | --- |
| domain | 160 | 既有 145 + 新增 `master_data.test.ts` 15 项（CSV/XLSX 往返与表头别名、sales/customer 强键与冲突纪律、owner 不覆盖、统一入口/归一化） |
| web-demo API | 31 | 既有 26 + 新增 5 项 `/api/master/*` 端到端（三主数据可读、源配置与测试、同步台账、Excel/CSV 导入、人工处置） |
| web-demo 身份 | 15 | 401/403、单点登录、改密、人员 CRUD、矩阵 5×18、会话强退、静态渲染 |
| agent-core | 23 | Agent 运行时与安全 |
| xborder | 12 | 跨境任务 |

命令：`npm run test:ts` / `npm run test:api`（必须 `--test-concurrency=1`）/ `npm run test:py` / `npm test`。

## D6. 运行、验收与回滚

- 数据库：PostgreSQL **16.16** + pgvector **0.8.7**（HNSW），库 `pg01`；SQL 一律 `_db_backup/run-sql.ps1 -SqlFile`（口令从 `.env` 注入，UTF8）。
- 服务：`cd apps/web-demo && node --experimental-strip-types server.ts`（演示端口 **5180**）。
- 验收：`db/sql/10_verify.sql`（274 行）为询盘口径 + 主数据口径（23 表存在性、旧客户族表已删、`tenant_iso`、inquiry 约束与唯一键、五套规则约束含 C8f 权重合计≠1/C8g 阈值乱序被 CHECK 拦、五套正文编号分条 `rule_text_numbered=5`、B2 主数据段（marketing_staff/customer+owner FK 完整/md_source_config 尾号掩码/master_data_ledger/inquiry 归属列/四新表 RLS）、草稿唯一、向量索引、矩阵 49 行），整段事务内 `ROLLBACK` 无残留；`20_vector_ann.sql` 验证 HNSW 可用。
- 回滚：见 D1.5；另保留 `_db_backup/_apply_0013.py/.out` 与 `_check_0013.sql` 作为应用留痕。

## D7. P2 接口与已知边界

| 边界 | 现状 | P2 替换 |
| --- | --- | --- |
| CRM 客户清单 | 已落库 `customer` 主数据（`md_source_config` 模拟同步）+ `GET/POST /api/crm/customers` | 对接真实 CRM API，字段映射与鉴权另定 |
| 主数据外部 API | `md_source_config.mock_payload` 模拟返回（sales←销售订单管理系统 OMS、customer←CRM），P1 不发起真实握手 | 真实 OMS/CRM 接口拉取，凭据托管 KMS，分页/增量/失败重试 |
| OMS 询盘执行 | `POST /api/oms/stage` 直接落库并标 `oms_api` | 真实回写 + 对账 + 冲突策略 |
| 渠道采集 | 账号配置 + 模拟同步/来信 | IMAP/平台 API/WhatsApp，凭据托管 KMS |
| AI 首响/背调 | 模板化草稿、规则化快背 | LLM 生成 + 外部检索，门控与红线不变 |
| 会话/演示态 | 单进程内存 | Redis 会话 + 演示数据落库或工厂重建 |
| React 工程 | `apps/web` 未同步 12 页 | 按本 Part 页面与 API 契约同步 |


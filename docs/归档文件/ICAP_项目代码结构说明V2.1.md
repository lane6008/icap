# ICAP 项目代码结构说明 V2.1

> 事实源口径：本文所有目录、文件名、数量、端口、类型名均取自仓库实际代码（2026-12-23 快照，`HEAD=7517a5c`）。
> 与 PRD / PDP / 思维导图描述不一致时，**以代码为准**，差异登记在 §14。
> 相关文档：设计规格 `docs/ICAP_SDD_V2.2.md`、数据字典 `docs/ICAP_DD_V2.2.xlsx`、需求 `docs/ICAP_PRD_V2.2.md`、用户手册 `docs/ICAP_UTM_V2.1.md`。

---

## 1. 一句话架构

ICAP（外贸询盘转化智能平台）是**单组织（RLS 隔离）的全 TypeScript Monorepo**：
一条 NestJS 模块化单体 API + 一套 React/AntD 声明式前端 + 一个纯函数领域层 + 一个 PostgreSQL 迁移包 + 两个独立部署的 Node 进程（AI Agent 底座、新加坡跨境采集 worker），
由 pnpm workspace + Turborepo 统一编排，CI 用「lint → typecheck → unit → build → 文档对齐门禁 → 数据库迁移校验」六道闸门把「文档 ↔ 代码 ↔ 实库」三者锁死。

```
浏览器 ── Nginx(SPA + /api 反代) ── icap-api(NestJS :3001) ── PostgreSQL 16 + pgvector(ICAP_pg)
                                          │
                                          ├── @icap/domain  纯函数业务规则（唯一真相源）
                                          ├── @icap/db      迁移 + 四角色连接池（RLS）
                                          ├── @icap/contracts  9 角色 / 错误码 / DTO
                                          ├── agent-core(:3002)  AI Agent 运行底座
                                          └── crawler-worker    新加坡前置区采集与审核
```

---

## 2. 技术栈

| 层 | 选型 | 出处 |
|---|---|---|
| 语言 | TypeScript 5.6，`target ES2022` / `module NodeNext`，`strict` + `noUncheckedIndexedAccess` | `tsconfig.base.json` |
| 包管理 | pnpm 10.32.1 workspace，`node-linker=isolated`、`shamefully-hoist=false` | `pnpm-workspace.yaml`、`.npmrc` |
| 任务编排 | Turborepo 2.2（`build/dev/lint/typecheck/test/test:cov/clean`） | `turbo.json` |
| 后端 | NestJS 10（Express 平台）+ Zod 校验 | `apps/icap-api/package.json` |
| 前端 | React 18 + Ant Design 5 + Vite 5 + react-router 6 + TanStack Query 5 + Zustand 5 + ECharts 5 | `apps/web/package.json` |
| 数据 | PostgreSQL 16 + pgvector；`pg` 裸 SQL 为主，Prisma 5 仅用于 schema 描述/生成 | `packages/db/` |
| 密码学 | `@node-rs/argon2`（主）+ `bcryptjs`（兼容） | `apps/icap-api/src/auth/password.ts` |
| 邮件采集 | `imapflow` + `mailparser` | `apps/icap-api/src/ingest/` |
| 运行时 | Node ≥ 20（`engines`），CI 与生产镜像用 22 | `package.json`、`.github/workflows/ci.yml` |

---

## 3. 仓库顶层布局

```
0-ICAP/
├── apps/                    可执行单元（4 个）
│   ├── icap-api/            NestJS 单体后端（:3001，全局前缀 /api）
│   ├── web/                 React 前端（Vite dev :5173 / Nginx 8080）
│   ├── agent-core/          AI Agent 运行底座（:3002，护栏 + 钩子 + 审计上下文）
│   └── crawler-worker/      新加坡前置区采集/审核 worker（跨境摆渡单条 + 批量）
├── packages/                共享库（3 个，只被 apps 依赖，不反向依赖）
│   ├── contracts/           跨进程契约：9 角色枚举、错误码、分页与通用 DTO
│   ├── domain/              领域层：22 个子域、104 个 .ts，纯函数 + 全套单测
│   └── db/                  迁移与连接：83 个 migration、Prisma schema、运维 SQL
├── infra/                   Dockerfile.{api,web,agent}、docker-compose、nginx、deploy/rollback
├── scripts/                 本地启停：restart_icap.ps1、run_api.cmd、run_web.cmd
├── docs/                    交付文档（SDD/DD/PRD/PDP/UTM、思维导图、流程图、专题说明、合规材料）
│   ├── compliance/          合规五篇（PIA 报告 / 出境最小化清单 / 员工告知同意 / 等保基线 / README）
│   └── 归档文件/            历史版本 19 件（PRD V1.0–V1.5、SDD V2.0、DD V2.0、导图 V1.x–V2.0-1、旧泳道图、简历 md 底稿）
├── diagrams/                图表生成器与中间产物（5 个时间戳目录，终稿复制到 docs/）
├── assets/                  架构图等静态素材
├── 参考资源/                外部参考（旧版本文档、UI 参考、行业知识 PDF/xlsx）
├── .selftest/               自检脚本 + 受版本控制的输出快照（351 个文件，详见 §11）
├── .github/workflows/ci.yml  三条 job：quality / security / integration
├── log/                     运行与自检日志（api.log、web.log、tasklog.md）
├── turbo.json  tsconfig.base.json  eslint.config.mjs  .prettierrc.json  .npmrc
└── .env（不入库） / .env.example（模板，入库）
```

---

## 4. 依赖方向与分层纪律

```
packages/contracts ──┐
                     ├──► apps/icap-api ──► packages/db ──► PostgreSQL（RLS）
packages/domain ─────┤
                     ├──► apps/agent-core        （+ contracts）
                     └──► apps/crawler-worker    （+ contracts、pg）

apps/web ── 不依赖任何 workspace 包（package.json 无 @icap/*），只镜像后端口径
```

依赖只允许从 apps → packages 单向流动，packages 之间不相互依赖（db 不引 domain，domain 不引 db）。

硬性纪律（违反即 lint / 门禁失败）：

1. **规则只写在 `@icap/domain`**。`classifyTransition`、`evaluateStageGate`、`decideAgentReview`、`authorize` 等是纯函数——只吃调用方取好的数据，不碰数据库、不 import `pg`/`@nestjs`。
2. **`apps/icap-api` 只做取数 + 编排 + 落库**，判定结果一律来自 domain；HTTP 层不复制业务规则。
3. **`apps/web` 不实现判定，甚至不 import workspace 包**（`package.json` 无 `@icap/*` 依赖），只做候选集收窄与中文提示镜像（`nav/specs/*.ts` 的 hint 注释里显式标注「后端口径」）。前后端口径不一致时以接口实际返回为准。
4. **时间常量禁止裸写**。`eslint.config.mjs` 内置本地插件（`plugins.icap`）的规则 **`icap/no-raw-time-constants`（error）**，SLA/限时计算必须走 `@icap/domain` 的 `sla`（`addWorkHours/diffWorkHours`）+ `work_calendar`；`domain/src/sla` 与 `api/src/auth` 各自文件豁免。
5. **术语与枚举中文映射单一来源**：前端全部走 `apps/web/src/pages/ops/labels.ts`（1368 行），页面禁止直出字段码与英文枚举。

---

## 5. packages/contracts —— 跨进程契约

单文件 `src/index.ts`（52 行），导出：

- `ROLES` / `Role`：**9 个角色**，`owner`、`gm`、`system_admin`、`ops_specialist`、`ops_supervisor`、`marketing_manager`、`sales_rep`、`sales_supervisor`、`sales_manager`（owner 与 gm 分设）。
- `ERROR_CODES` / `apiErrorSchema`：`UNAUTHENTICATED`、`FORBIDDEN_SCOPE`、`VALIDATION`、`CONFLICT`、`RATE_LIMITED`、`ACCOUNT_LOCKED`、`DB_UNAVAILABLE`、`AGENT_DENIED`、`GATE_BLOCKED`。
- `Pagination` 等通用 DTO 骨架。

> 边界说明：系统只有 9 个 role；`person`（人员档案）属全公司 HR 范畴，不在本系统建模。

---

## 6. packages/domain —— 领域层（唯一真相源）

22 个子目录、104 个 `.ts`（其中含 66 个仓库级单测的主要贡献者）。`src/index.ts` 统一再导出，`package.json` 另开放三个子路径以便按需引用：`.`、`./rbac`、`./sla`、`./funnel`。

| 子域 | 关键文件 | 职责 |
|---|---|---|
| `funnel/` | `state-machine.ts`、`stage-gate.ts`、`stage-timeout.ts`、`status.ts` | S1–S8 八级漏斗状态机（`ALLOWED_JUMP`/`ALLOWED_REGRESS` 白名单、S5 三档子阶段、退单、输单、事件链重放校验）；前进边凭证门；阶段超时；结果态解析 |
| `rbac/` | `authorize.ts`、`roles.ts` | 授权模型：`Scope = self \| team \| department \| company`，allow 取最宽 → 行级范围校验 → 空集默认拒绝；`scopeFromClass` + `rankScope` 职级收紧；`STANDALONE_ROLES` 独立职能岗与纯会签人最小面（`SIGNER_ONLY_API_PREFIXES` / `isSignerOnly()` / `signerScopeAllowed()`） |
| `inquiry/` | `scoring`、`dedup`、`dedup-rule`、`lead-level-rule`、`triplegate` | 询盘打分、去重、线索等级、三道关（AI 判定 + 规则 + 人工） |
| `collection/` | `channel-rules`、`schedule`、`scenario`、`gemini`、`accounts` | 渠道规则、自动采集间隔、场景、Gemini 解析、收信账户 |
| `compliance/` | `agent-review`、`crossborder`、`country` | 境外 Agent 审核放行判定（PII 仅指纯个人身份）、出境最小化、国别处理 |
| `ferry/` | `channel`、`task`、`dbcheck` | 跨境摆渡双通道（批量任务通道 + 单条实时 HMAC 直传）、租约与 DLQ 语义 |
| `diligence/` | `report`、`sanction` | 背调报告结构、制裁名单命中 |
| `quotation/` | `approval`、`cost`、`elements`、`preview`、`tariff` | 报价审批链、成本构成、要素、预览、关税 |
| `won/` | `pi`、`pi-pro`、`pi-office` | 赢单 PI 形式发票的三条生成路径（基础 / pro / office） |
| `assign/` | `rules`、`assign-rule`、`collision`、`lifecycle` | 分派规则、抢单冲突、线索生命周期与公海 |
| `approval/` | `approval`、`registry`、`enforcer-spec` | 审批台账模型、可注册审批定义、执行器规格 |
| `security/` | `dlp`、`injection`、`policy`、`riskgate`、`riskgate-items`、`snapshot` | DLP、注入防护、风控闸门项与阈值、快照 |
| `workbench/` | `warning.ts` | 超时预警与建议卡判定 |
| `analytics/` | `metrics`、`roi` | 指标口径、市场 ROI |
| `identity/` | `duty`、`presence`、`homeRoute`、`import` | 值班/在岗、登录跳转首页映射、人员导入 |
| `delegation/` | `delegation.ts` | 事件委托（规则已并入 M6-09 审批会签规则） |
| `followup/` | `draft.ts` | 跟单草稿与发送态 |
| `knowledge/` | `evidence.ts` | 知识库证据分层 |
| `toolbox/` | `toolbox.ts` | M8 外贸工具箱各工具定义 |
| `sla/` | `index.ts`、`week-rule.ts` | 工作日历/周规则下的小时推进（全站唯一时间权威） |
| `config/` | `mask.ts` | 配置掩码：对象数组内嵌敏感键的脱敏回显与合并回填 |

---

## 7. packages/db —— 迁移与连接

```
packages/db/
├── migrations/          93 个 .sql，按文件名顺序应用（0001_init → 0087_calendar_page_merged_into_sla_rule）
├── prisma/schema.prisma 表结构描述（供 prisma generate / 阅读）
├── sql/                 运维与校验：demo_seed.sql、verify.sql、check_comments.sql/.mjs、
│                        run_psql.mjs、apply_comments_via_dbeaver.sql、verify_comments_dbeaver.sql
└── src/                 client.ts（连接池工厂）、migrate.ts（迁移执行器）、index.ts
```

**四角色连接池**（`src/client.ts`），每次取连接先 `SET app.org_id`，否则 RLS 返回 0 行：

| 导出 | 数据库角色 | 用途 |
|---|---|---|
| `appPool` | `icap_app` | 业务读写，RLS 全生效 |
| `projectionPool` | `icap_projection` | 只持投影列的 UPDATE 权限（`funnel_stage` 等读模型） |
| `ownershipPool` | `icap_ownership_sync` | 归属同步专用列权限 |
| `ownerPool` | `postgres`（属主） | 迁移/测试清理等受信运维，禁止进业务请求路径 |

**迁移纪律**：`src/migrate.ts` 顺序应用、记录版本、单事务、失败回滚；命名 `NNNN_描述.sql`（同主号可加字母分支，如 `0004` / `0004b` / `0004c`）；采用 expand-contract（迁移必须向后兼容）。
权限授予直接写进迁移（如 `0008b_funnel_perms.sql`、`0043_market_funnel_advance.sql`、`0045_m6_m8_split.sql`、`0057_module_renumber_v2.sql`、`0077_module_renumber_v2_1.sql`）。

根脚本转发：`pnpm db:generate | db:migrate | db:deploy | db:verify`（→ `packages/db` 的 `db:*` 脚本，含 `db:migrate:comments`、`db:comments:check`）。

---

## 8. apps/icap-api —— 后端单体

`src/` 根级三文件：`main.ts`（`rawBody: true`、`setGlobalPrefix('api')`、`enableShutdownHooks()`、端口 `API_PORT ?? 3001`）、`app.module.ts`、`health.controller.ts`。

**规模**：30 个业务目录、113 个 `.ts`；`app.module.ts` 注册 **38 个控制器 / 42 个 provider**（含 3 个调度器与权限守卫）。

**请求前置链**（`app.module.ts` 的 `configure` + `middleware/auth-guard.middleware.ts` + `auth/permission.guard.ts`）：

```
会话校验（AuthGuardMiddleware，注入 req.user）
  → 纯会签人最小面（PermissionGuard 首步：isSignerOnly + signerScopeAllowed，只放行 /countersign/*）
  → 能力授予（PermissionGuard 读 @RequireCapability 元数据）
  → 行级范围（domain/rbac authorize：self/team/department/company）
  → 业务服务（判定调 @icap/domain）
未登录 401 UNAUTHENTICATED；越能力/越范围 403 FORBIDDEN_SCOPE 并结构化记审计（不记敏感明文）。
免登录白名单：/health、/auth/login、/auth/logout、/auth/forgot-password、/ingest/webhook、/sg-intake
（机器入站在控制器内做共享密钥 / HMAC 校验，rawBody 用于按原文验签）
```

**目录 → 职责**（与前端模块编号对应）：

| 目录 | 主要文件 | 职责 |
|---|---|---|
| `auth/` | controller / service / `bootstrap.ts` / `password.ts` / `permissions.ts` / `permission.guard.ts` / `capability.decorator.ts` / `permission-admin.*` / `system.controller.ts` | 会话与密码策略、能力点授予、在线权限矩阵（恢复默认）、初始账号 bootstrap |
| `ingest/` | controller / service / `adapters.ts` / **`ingest.scheduler.ts`** | 渠道采集入站（IMAP/Webhook/表单/社媒适配器）与自动采集间隔调度 |
| `triplegate/` | controller / service(1210 行) / `agent.ts` | 三道关：AI 判定 → 规则 → 人工审核 |
| `assign/` | controller / service / **`assign.scheduler.ts`** | 分派、公海、抢单超时回收调度 |
| `funnel/` | controller / service | **唯一改阶段路径**：提交带 reason 的 `funnel_event` 再投影（见 §10） |
| `workbench/` | controller / `workbench-task.*` service(1011 行) | 三视角工作台（market/sales/admin）今日队列与任务定义 |
| `diligence/` / `customer/` / `knowledge/` | controller + service | 背调执行与报告、客户主数据与准入、知识库 RAG |
| `followup/` / `quotation/` / `sample/` / `won/` | controller + service（`won/` 含 `pi-form.*`） | 跟单首响、报价与签批人、寄样凭证、赢单 PI（会签/批量生成） |
| `ferry/` | controller / service / **`ferry.scheduler.ts`** | 跨境摆渡控制面：领单、心跳、回调、DLQ 重放、统计 |
| `sg-intake/` | controller + service | 新加坡前置区回传入口（HMAC 原文验签，机器入站） |
| `guardrail/` / `compliance/` / `dbcheck/` | controller + service | AI 安全护栏、合规（出境/等保/PIA）、数据库体检 |
| `rules/` | `stage-timeout.*`、`dedup.*`、`lead-level.*`、`assign.*` | M6 规则设置模块的定义层（只定规则/流程/凭证，不回本页执行业务） |
| `system/` | `model-config.*`、`quotation-signer.*` | 模型路由配置、报价签署人登记 |
| `analytics/` / `advisory/` | controller + service | BI 指标接口、经营预警与建议 |
| `feishu/` / `delegation/` / `approval/` / `external-data/` / `toolbox/` | controller + service（`approval/` 含 `approval-registry.service.ts`） | 飞书通知与摘要、事件委托、审批台账与注册表、外部 BI 数据集导入、工具箱 |
| `identity/` | `identity.controller.ts`、`identity-admin.service.ts` | 角色兼任、在岗、组织归属 |

**事件溯源要点**（`funnel/funnel.service.ts`）：阶段列不可直写（触发器 `trg_inquiry_projection_guard` 拦截），必须 `INSERT funnel_event` → `reproject()`；校验顺序为 reason 必填 → `lost` 终态 → 角色阶段边界 → `classifyTransition` → 子阶段入口 → 凭证门。

---

## 9. apps/web —— 前端（配置驱动）

**路由极简**（`App.tsx`）：`/login`、`/change-password`、`/app/:moduleKey/:itemKey` → `FeaturePage`，其余全部重定向到 `/app/M1/today-marketing`；`AuthBoundary` 注册全局 401 软跳。

**三层布局**（`layout/AppLayout.tsx`）：一级窄图标主导航 → 二级左栏子导航 → 内容区。编号只显示在三个结构性位置（二级菜单顶部说明、页头说明、页头下功能点编号条）。越权直链两级回落：访问不可见一级模块 → 本人角色首页；访问同模块内不可见的二级页 → 本模块首个可见叶子。

**导航即事实源**（`nav/menu.ts`，1016 行）：严格映射《ICAP系统设计思维导图 V2.2》的 **11 模块 / 64 页 / 228 功能点 / 303 个合法编号**（与 SDD 声明值一致），数组顺序 = 编号顺序，禁止跳号插号。可见性三个维度：`roles`（白名单，缺省 = 全角色可见）、`denyRoles`（黑名单，优先级高于白名单与全开旁路之外的可见性；现用于把 M5 信息管理 / M6 规则设置 / M7 知识库 / M8 外贸工具箱 / M11 飞书集成对纯会签人收口，使其只访问 M1-04 会签人工作台）、`sysOnly`（仅系统管理员）；`viewOnly` 则给「可见不可操作」的角色。默认矩阵由 `nav/permMatrix.ts` 的 `buildDefaultMenu()` 生成，M9-03 权限设置可在线覆盖（`icap_setting key='permission.menu'`）。

| 模块 | 标题 | 模块 | 标题 |
|---|---|---|---|
| M1 | 今日工作台 | M7 | 知识库 |
| M2 | 市场询盘 | M8 | 外贸工具箱 |
| M3 | 销售转化 | M9 | 系统设置 |
| M4 | 经营看板 | M10 | 账户与安全 |
| M5 | 信息管理 | M11 | 飞书集成 |
| M6 | 规则设置 | | |

`MenuLeaf` 用声明字段决定渲染形态：`render`（workbench / toolbox / 各规则面板 / 权限页 / 背调 / 跟单 / BI 页…）、`view`（工作台三视角）、`tool`（工具箱页签）、`roles` / `sysOnly` / `viewOnly`（导航级可见性与只读）、`status`（`ready` = 后端接口已就绪，`planned` = 规划中）。

**页面规格表**（`nav/pages.ts` + `nav/specs/`）：`PAGE_SPECS` 以 `M<模块>/<叶子key>` 为键合并各模块规格——`inquiry.ts`(M2)、`conversion.ts`(M3)、`analytics.ts`(M4)、`master.ts`(M5)、`rules.ts`(M6)、`knowledge.ts`(M7)、`system.ts`(M9)、`account.ts`(M10/M11，含历史命名 `M9_ACCOUNT_SPECS`)；`shared.ts`（1202 行）放跨模块公共 `ActionDef` 与字段定义。未注册的叶子 = 后端未开放接口，沿用思维导图功能卡。

**OPS 组件族**（`pages/ops/`，页面级复用核心）：`OpsPage.tsx`（通用列表页，865 行）、`ActionModal.tsx`（弹窗表单，支持 `altSubmit` 第二提交按钮）、`ActionFormCard.tsx`（`defaultsFrom` 初值回显）、`DetailModal.tsx`、`SourcePullModal.tsx` / `CardPullModal.tsx`（页面级批量拉取）、各渠道专属配置弹窗（Email / Facebook / Instagram / LinkedIn / WhatsApp / Gemini / Ferry）、`labels.ts`（中文映射单一来源）、`cells.tsx`、`types.ts`（`FieldDef.type` 支持 text / textarea / number / date / select / multiselect / switch / json / password / file；`date` 用原生日期输入，表单值即 `YYYY-MM-DD` 字符串，不引入 dayjs；`readOnly` 将控件禁用但值仍随表单提交，用于行内「修改」锁死日期主键）。

**BI**（`bi/` + `pages/bi/`）：`EChart.tsx` 采用**回调 ref 初始化**（规避条件渲染导致的首屏空白），配 `ChartCard`、`KpiRow`、`PeriodBar`、`DataTable`、`theme/options/echarts/useBi`；页面 `BiOverview/Funnel/Operations/Sales`、`ExternalImportPage`、`MarketingRoiSection`。

**工作台**（`workbench/`）：`Workbench.tsx`（842 行，三视角同源 `/workbench/today?view=`）、`AdvisoryPanel.tsx`、`ToolboxDrawer.tsx`、`queueTargets.ts`。

**网络与会话**：`api.ts`（`credentials:'include'` 携带 HttpOnly `icap_session`，401 兜底清缓存并触发跳转）、`session.ts`（`/auth/me` 裸 fetch，返回角色、`permMenu` 在线覆盖、`homeRoutes`）、`authFlag.ts`（页签态）、`queryClient.ts`。登录/登出必须同步 `['me']` 缓存。

---

## 10. 状态机与门禁：代码落点速查

| 问题 | 看哪里 |
|---|---|
| 允许哪些跳级/回退 | `domain/funnel/state-machine.ts` 的 `ALLOWED_JUMP={'S6->S8','S5->S8'}`、`ALLOWED_REGRESS={'S6->S5','S7->S6'}` |
| 跃迁是否合法 | 同上 `classifyTransition()`；S5 三档 `classifySubTransition()`；退单 `classifyReturn()`；输单 `isTerminalLost()`；重放 `validateEventChain()` |
| 推进要哪些凭证 | `domain/funnel/stage-gate.ts` 的 `EDGE_EVIDENCE`（只拦前进边；回退/退单/输单不设门） |
| 在哪拦截 | `apps/icap-api/src/funnel/funnel.service.ts submitStageEvent()`：400 reason、409 `LOST_NOT_ALLOWED`/`ILLEGAL_TRANSITION`/`STAGE_GATE_MISSING`、403 `STAGE_OUT_OF_SCOPE` |
| 谁能提交 | `@RequireCapability('funnel:advance')` + 迁移授予的数据范围（sales_rep=self / supervisor=team / manager=department / 市场三角色=company 但服务层限 S1-S2 / 治理层 gm・owner・system_admin=company，其中 gm/owner 由 migration 0086 补齐） |
| 阶段最终怎么写 | `reproject()` 经 `projectionPool` 写投影列，业务角色无该列 UPDATE 权限 |

---

## 11. 测试与质量门禁

- **单元测试**：66 个 `*.test.ts`，Vitest（`pnpm test` / `test:cov`，turbo `dependsOn ^build`）。domain 覆盖最厚（状态机、凭证门、授权、摆渡、审核判定均有测试），api 侧覆盖服务层关键路径（analytics/assign/compliance/customer/diligence/feishu/funnel/ferry/followup/ingest/knowledge/quotation/toolbox/triplegate/won/workbench 等）。
- **静态检查**：`eslint.config.mjs`（typescript-eslint 扁平配置 + 本地插件规则 `icap/no-raw-time-constants`，`domain/src/sla`、`api/src/auth` 段落单独 `off` 豁免）、`prettier --write "**/*.{ts,tsx,js,json,md}"`（`.prettierrc.json`）。
- **`.selftest/`（351 文件）**：自检脚本 + **受版本控制的输出快照**（不带下划线前缀者为基线，只有 `_*` 被 gitignore）。核心门禁：
  - `doc_align_audit.mjs` —— 文档 ↔ 代码 13 维对齐（编号/路由/能力点/页面名/表列…），输出 `TOTAL_HITS=0` 为通过；
  - `pos_v2_1_align.mjs` —— 思维导图 V2.2 `.pos` ↔ `menu.ts` 深度校验（编号/标题/挂载/顺序/规划中标注）；
  - `dd_truth.mjs` + `verify_dd_align.py` —— DD xlsx ↔ 实库逐格对账（表列注释/FK/CHECK/索引/触发器/能力矩阵/菜单编号），CI 用 `DD_SKIP_VOLATILE=1` 跳过易变列；
  - `diagrams/2026-12-23T065103/diagram.gen.cjs` —— 8 级漏斗 13 泳道流程图生成器自检（文字溢出/节点重叠/标签碰撞）。
- **CI**（`.github/workflows/ci.yml`，push/PR 到 main、develop）：
  - `quality`：install → lint → typecheck → domain test:cov → build → 上述三个门禁脚本；
  - `security`：gitleaks 密钥扫描 + `npm audit`（SAST 为占位，待接 CodeQL/semgrep）；
  - `integration`：`pgvector/pgvector:pg16` 服务 → `db:deploy` 全量迁移 → `psql -f packages/db/sql/verify.sql` → DD 对账。

---

## 12. 运行与部署

**本地开发**

```powershell
pnpm install                      # 根目录，workspace 全装
copy .env.example .env            # 填真实凭据（.env 已 gitignore，禁止入库）
# 准备 PostgreSQL 16 + pgvector（库名 ICAP_pg）与 Redis
pnpm db:deploy                    # 应用全部迁移
pnpm --filter @icap/api run bootstrap   # 初始账号
pnpm dev                          # turbo 并行起持久进程：api(3001) / web(5173) / agent-core(3002) / crawler-worker
pnpm test                         # 全量单测
```

单进程启停脚本：`scripts/run_api.cmd`、`scripts/run_web.cmd`（`chcp 65001`，日志写 `log/api.log`、`log/web.log`，**故意不带 pause** 以免隐藏窗口留僵尸 cmd）；一键重启 `restart_icap.cmd` → `scripts/restart_icap.ps1`（日志 `log/restart.log`）。

**容器与发布**

- `infra/Dockerfile.api` / `.web` / `.agent`；`infra/docker-compose.yml` 起 `redis` + `icap-api` + `agent-core` + `web`（web 对外 8080→80，PG 以注释形式保留本地可选项，生产主库为 RDS 不进容器）。
- `infra/nginx.conf`：SPA 回退 + `/api/` 反代到 `icap-api:3001` + 安全头（`nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy`）。
- `infra/deploy.sh` / `infra/rollback.sh`：发布与回滚。新加坡采集节点用独立 compose（crawler-worker + OSS CRR）。

**环境变量分组**（见 `.env.example`）：`ICAP_ORG_ID`（RLS 键）；`DATABASE_URL_OWNER` / `ICAP_DATABASE_URL` / `ICAP_PROJECTION_URL` / `ICAP_OWNERSHIP_URL` 四连接；`PGSQL_*` 兼容 psql 脚本；`REDIS_URL`；`API_PORT` / `AGENT_CORE_PORT` / `WEB_PORT`；`LARK_APP_ID` / `LARK_APP_SECRET`；`OSS_CN_*` / `OSS_SG_*`；`LLM_BASE_URL` / `LLM_API_KEY`；`APP_ENCRYPTION_KEY` / `CONSENT_HMAC_KEY`。

---

## 13. 加一个功能该改哪里（标准落点）

1. **定契约**：新枚举/角色/错误码 → `packages/contracts/src/index.ts`。
2. **写规则**：业务判定与常量 → `packages/domain/src/<子域>/`（纯函数）+ 同目录 `*.test.ts`。
3. **改数据**：新增迁移 `packages/db/migrations/NNNN_描述.sql`（expand-contract，字段必须带中文注释；同步 `prisma/schema.prisma`；必要时 `sql/verify.sql` 加断言）。
4. **开接口**：`apps/icap-api/src/<模块>/<模块>.controller.ts` + `.service.ts`，加 `@RequireCapability('<cap>')`；能力点在迁移里按 role × scope 授予。
5. **挂页面**：`apps/web/src/nav/menu.ts` 按页面自上而下区块顺序补二级/三级编号与 `status` → `nav/specs/<模块>.ts` 写 `PageSpec`/`ActionDef`（字段与枚举对齐后端 DTO）→ 需要专用交互才新增 `pages/ops/` 组件。
6. **补文案**：新枚举/字段的中文名进 `pages/ops/labels.ts`，页面一律中文。
7. **过门禁**：依次跑 `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build`；若动了菜单/页面/接口/表结构，复跑 `node .selftest/doc_align_audit.mjs` 与 `node .selftest/pos_v2_1_align.mjs`（须 `TOTAL_HITS=0`），并同步更新 `docs/ICAP_SDD_V2.2.md` 与思维导图 `.pos`。

---

## 14. 已知差异与待办（代码为准）

| 项 | 现状 | 影响 |
|---|---|---|
| `funnel_event.event_type` 词表 | 服务层写 `advance/jump/regress`，`0004_inquiry.sql` 列注释写 `auto/manual/revive/revert/skip`，`demo_seed.sql` 写 `auto/won/move/migrate`；列为 `varchar(32)` 自由值且无 CHECK | 阅读注释会误判口径，建议统一词表并加 CHECK |
| CSRF | `main.ts` 注释说明安全头由入口 Nginx + 后续 WP-02 中间件补齐，当前只靠 HttpOnly cookie + 同源反代 | 生产上线前需补强制项 |
| CI SAST | `security` job 中 CodeQL/semgrep 为 `echo` 占位 | 高危不阻断 |
| `agent-core` | WP-01 阶段仅提供 `/health` 最小探针（三态授权 + 审计链路自检），Agent 编排/工具注册/RAG 检索随 WP-11/12 接入 | AI 能力实际由 api 侧 `triplegate/agent.ts`、`diligence`、`collection/gemini` 承担 |
| `crawler-worker` 渠道 | 采集渠道用 mock/占位；真实数据出境待 D6/D7 结论前仅脱敏样本联调 | 跨境链路以 fail-closed 为准 |
| 历史文档编号 | V2.0 及以前的旧编号不回改（旧文档正文保留原号），阅读时先按 SDD §3.2 换算表换算 | 读旧文档先换算 |

---

## 15. 配套文档与资产

| 路径 | 内容 |
|---|---|
| `docs/ICAP_SDD_V2.2.md` | 软件设计规格（含 §16 交付清单与门禁口径） |
| `docs/ICAP_DD_V2.2.xlsx` | 数据字典（表/列注释、FK、CHECK、索引，实库逐格对账基线） |
| `docs/ICAP_PRD_V2.2.md`、`docs/ICAP_PDP_V1.1.md` | 需求与产品定义（旧编号保留，顶部有 V1.4→V2.1 对照表） |
| `docs/ICAP_UTM_V2.1.md` | 用户培训手册 |
| `docs/ICAP系统设计思维导图V2.2.pos` | 功能模块树（与 `menu.ts` 双向校验） |
| `docs/ICAP_询盘转化8级漏斗_13泳道流程图V2.2.svg/.png` | 13 泳道流程图（生成器：`diagrams/2026-12-23T065103/diagram.gen.cjs`，标签描边用两层 `<text>` 以兼容 SVG1.1 渲染器） |
| `docs/工作台任务定义说明.md`、`docs/询盘转化主流程8漏斗.md`、`docs/新加坡采集审核与跨境摆渡详解_V1.0.md` | 专题说明 |
| `docs/compliance/` | PIA 报告、出境字段最小化清单、员工告知同意、等保自评基线 |
| `参考资源/`、`docs/归档文件/` | 外部参考与历史版本（非事实源，仅供追溯） |

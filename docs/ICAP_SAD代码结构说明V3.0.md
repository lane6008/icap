# ICAP SAD 代码结构说明 V3.0

| 项目 | 内容 |
|---|---|
| 文档名称 | ICAP SAD 代码结构说明（Software Architecture Document · 代码结构分册） |
| 文档编号 | ICAP-SAD-V3.0 |
| 文档版本 | **V3.0**（由归档的 V2.2 升版，与 PRD/SDD/DD/思维导图/13 泳道流程图同批统一 V3.0） |
| 编制日期 | 2026-12-23（V2.1）；2026-12-26（V2.2、V3.0） |
| 对齐基线 | 需求 `docs/ICAP_PRD_V3.0.md`、设计 `docs/ICAP_SDD_V3.0.md`、数据字典 `docs/ICAP_DD_V3.0.xlsx`、产品原则 `docs/ICAP_PDP_V1.1.md`（版本不变）、思维导图 `docs/ICAP系统设计思维导图V3.0.pos`、泳道流程图 `docs/ICAP_询盘转化8级漏斗_13泳道流程图V3.0.svg/.png` |
| 事实源口径 | 本文所有目录、文件名、数量、端口、类型名均取自仓库实际代码与本地实库（2026-12-26 快照，`HEAD=b70a3b3` 加当前工作区；菜单事实源 `apps/web/src/nav/menu.ts`，库结构事实源实库 `ICAP_pg` + `packages/db/migrations`） |
| 历史追溯 | 原 V2.2 版已原样归档至 `docs/归档文件/ICAP_SAD代码结构说明V2.2.md`；更早 V2.1 版见 `docs/归档文件/ICAP_项目代码结构说明V2.1.md`，均不再维护 |

> 编号口径（V3.0）：PRD V3.0 正文已全量采用现行导航编号（仅其「修订记录」「编号口径对照」两节保留历史号），`menu.ts` 与 SDD §3.4 是编号唯一事实源；PDP V1.1 正文与 `docs/归档文件/` 内历史文档仍保留当时旧编号，阅读时按 SDD §3.2/§3.3 对照表换算。本文已列入 `.selftest/doc_align_audit.mjs` M 维辅助文档严格校验清单（非法编号=0、漂移候选=0）。

---

## 1. 一句话架构

ICAP（外贸询盘转化智能平台）是**单组织（RLS 隔离）的全 TypeScript Monorepo**：
一条 NestJS 模块化单体 API + 一套 React/AntD 声明式前端 + 一个纯函数领域层 + 一个 PostgreSQL 迁移包 + 两个独立部署的 Node 进程（AI Agent 底座、新加坡跨境采集 worker），
由 pnpm workspace + Turborepo 统一编排，CI 用「lint → typecheck → unit → build → 文档对齐门禁 → 数据库迁移与 DD 校验」闸门把「文档 ↔ 代码 ↔ 实库」三者锁死。

```
浏览器 ── Nginx(SPA + /api 反代) ── icap-api(NestJS :3001) ── PostgreSQL 16 + pgvector(ICAP_pg)
                                          │
                                          ├── @icap/domain  纯函数业务规则（唯一判定真相源，23 个子域）
                                          ├── @icap/db      93 个迁移 + 四角色连接池（RLS）
                                          ├── @icap/contracts  10 角色（含 signer）/ 9 个错误码 / DTO
                                          ├── agent-core(:3002)  AI Agent 运行底座（护栏 + 钩子 + 审计上下文）
                                          └── crawler-worker    新加坡前置区采集与跨境摆渡 worker
```

---

## 2. 技术栈

| 层 | 选型 | 出处 |
|---|---|---|
| 语言 | TypeScript 5.6，`target ES2022` / `module NodeNext`，`strict` + `noUncheckedIndexedAccess` | `tsconfig.base.json` |
| 包管理 | pnpm 10.32.1 workspace，`node-linker=isolated`、`shamefully-hoist=false` | `pnpm-workspace.yaml`、`.npmrc` |
| 任务编排 | Turborepo 2.2（`build/dev/lint/typecheck/test/test:cov/clean`，默认 `envMode=strict`） | `turbo.json` |
| 后端 | NestJS 10（Express 平台）+ Zod 校验 | `apps/icap-api/package.json` |
| 前端 | React 18 + Ant Design 5 + Vite 5 + react-router 6 + TanStack Query 5 + Zustand 5 + ECharts 5 | `apps/web/package.json` |
| 数据 | PostgreSQL 16 + pgvector；`pg` 裸 SQL 为主，Prisma 5 仅用于 schema 描述/生成（运行期查询不依赖 Prisma Client） | `packages/db/` |
| 密码学 | `@node-rs/argon2`（主）+ `bcryptjs`（兼容） | `apps/icap-api/src/auth/password.ts` |
| 邮件采集 | `imapflow` + `mailparser` | `apps/icap-api/src/ingest/` |
| 运行时 | Node ≥ 20（`engines`），CI 与生产镜像用 22 | `package.json`、`.github/workflows/ci.yml` |

---

## 3. 仓库顶层布局

```
0-ICAP/
├── apps/                    可执行单元（4 个）
│   ├── icap-api/            NestJS 单体后端（:3001，全局前缀 /api；src 含 31 个子目录、119 个 .ts）
│   ├── web/                 React 前端（Vite dev :5173 / Nginx 8080；src 共 107 个源文件）
│   ├── agent-core/          AI Agent 运行底座（:3002，guardrails / hooks / server / index）
│   └── crawler-worker/      新加坡前置区采集/审核 worker（agent / pipeline / store，跨境摆渡单条 + 批量）
├── packages/                共享库（3 个，只被 apps 依赖，不反向依赖）
│   ├── contracts/           跨进程契约：10 角色枚举、9 个错误码、分页与通用 DTO（单文件 src/index.ts）
│   ├── domain/              领域层：23 个子域、109 个 .ts（含 44 个测试文件），纯函数 + 全套单测
│   └── db/                  迁移与连接：93 个 migration、Prisma schema、7 个运维 SQL/脚本、3 个连接源码
├── infra/                   Dockerfile.{api,web,agent}、docker-compose.yml、nginx.conf、deploy.sh、rollback.sh（7 件）
├── scripts/                 本地启停：restart_icap.ps1、run_api.cmd、run_web.cmd
├── docs/                    主交付件（PRD V3.0 / SDD V3.0 / DD V3.0 / 本 SAD V3.0 / 思维导图 V3.0 / 泳道流程图 V3.0；PDP V1.1 与 UTM V2.1 版本不变）
│   ├── compliance/          合规材料（PIA 报告 / 出境最小化清单 / 员工告知同意 / 等保基线 / README）
│   └── 归档文件/            历史版本归档（当前 32 件，含已归档的 V2.2 七件套、PRD/SDD/DD V2.1 与本文旧版 ICAP_项目代码结构说明V2.1.md）
├── diagrams/                图表生成器与中间产物（5 个时间戳目录，终稿 SVG/PNG 复制到 docs/）
├── assets/                  架构图等静态素材
├── 参考资源/                外部参考（PRD/PDP 早期参考稿、EOAP 资料、UI 参考、行业知识 PDF/xlsx）
├── .selftest/               自检脚本 + 基线数据与回执快照（如 schema_dump.json、dd_aux.json、api_inventory.out.txt 等，供门禁直接读取）
├── .github/workflows/ci.yml  三条 job：quality / security / integration
├── log/                     运行与自检日志（api.log、web.log、tasklog.md 等；*.log 不入库）
├── restart_icap.cmd / apply_comments.cmd / 根级 turbo.json、tsconfig.base.json、eslint.config.mjs、.prettierrc.json、.npmrc
└── .env（不入库） / .env.example（模板，入库，28 个变量键）
```

全仓 `apps/` 与 `packages/` 下共有 **349 个 `*.ts` / `*.tsx` 源文件（78,327 行，含 72 个 `*.test.ts` 测试文件）**。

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

1. **规则只写在 `@icap/domain`**。`classifyTransition`、`evaluateStageGate`、`authorize` 等是纯函数——只吃调用方取好的数据，不碰数据库、不 import `pg` / `@nestjs` / `fs`，不读环境变量。
2. **`apps/icap-api` 只做取数 + 编排 + 落库**，判定结果一律来自 domain；HTTP 层不复制业务规则（服务层内做凭证查询与 SQL 事务）。
3. **`apps/web` 不实现判定，甚至不 import workspace 包**（`package.json` 无 `@icap/*` 依赖），只做候选集收窄与中文提示镜像（`nav/specs/*.ts` 的 hint 注释显式标注「后端口径」）。前后端口径不一致时以接口实际返回为准。
4. **时间常量禁止裸写**。`eslint.config.mjs` 内置本地插件规则 **`icap/no-raw-time-constants`（error）**，SLA/限时计算必须走 `@icap/domain` 的 `sla`（`addWorkHours` / `diffWorkHours`）+ `work_calendar`；豁免范围：`domain/src/sla`、`api/src/auth` 以及 `**/*.test.ts`、`**/*.spec.ts`。
5. **术语与枚举中文映射单一来源**：前端全部走 `apps/web/src/pages/ops/labels.ts`（1399 行），页面禁止直出字段码与英文枚举；「丢单」中文词已统一为「输单」（英文枚举 `lost` 不变）。

---

## 5. packages/contracts —— 跨进程契约

单文件 `src/index.ts`（53 行），导出：

- `ROLES` / `Role` / `roleSchema`：**10 个角色**——`owner`、`gm`、`system_admin`、`ops_specialist`、`ops_supervisor`、`marketing_manager`、`sales_rep`、`sales_supervisor`、`sales_manager`、`signer`（`owner` 与 `gm` 分设；`signer` 为会签独立职能岗）。
- `ERROR_CODES` / `ErrorCode` / `apiErrorSchema`：`UNAUTHENTICATED`、`FORBIDDEN_SCOPE`、`VALIDATION`、`CONFLICT`、`RATE_LIMITED`、`ACCOUNT_LOCKED`、`DB_UNAVAILABLE`、`AGENT_DENIED`、`GATE_BLOCKED`（共 **9 个**错误码）。
- `Pagination`、`Paged<T>`、`ApiError` 等通用 DTO 骨架。

> 边界说明：系统内置 **10 个 `role`**（9 个业务角色 + 独立职能岗 `signer`），实库 `icap_role` 恰为 10 行（`packages/db/sql/verify.sql` 已断言 `count(*) = 10`）。`signer` 属 `STANDALONE_ROLES`：既不可被他人兼任、自己也不兼任他人。`person`（人员档案）表虽在库中，但人员主数据按 HR 范畴理解，非第 11 个系统角色。

---

## 6. packages/domain —— 领域层（唯一判定真相源）

**23 个子目录、109 个 `.ts`**（其中 **44 个测试文件**、724 个测试用例）。`src/index.ts` 统一再导出；`package.json` 的 `exports` 共开放 **4 个子路径**：`.`、`./rbac`（→ `rbac/authorize.ts`）、`./sla`（→ `sla/index.ts`）、`./funnel`（→ `funnel/state-machine.ts`）。

| 子域 | 关键文件 | 职责 |
|---|---|---|
| `funnel/` | `state-machine.ts`、`stage-gate.ts`、`stage-timeout.ts`、`status.ts` | S1–S8 八级漏斗状态机（跳级/回退白名单、S5 三档子阶段、退单、输单、事件链重放校验）；前进边凭证门；阶段超时；结果态解析与输单中文口径 |
| `rbac/` | `authorize.ts`、`roles.ts` | 授权模型：`Scope = self \| team \| department \| company`，allow 取最宽 → 行级范围校验 → 空集默认拒绝；`scopeFromClass` 职级收紧；`STANDALONE_ROLES`（`signer`）与纯会签人最小面（`SIGNER_ONLY_API_PREFIXES = ['countersign']` / `isSignerOnly()` / `signerScopeAllowed()`） |
| `inquiry/` | `scoring.ts`、`dedup.ts`、`dedup-rule.ts`、`lead-level-rule.ts`、`triplegate.ts` | 询盘打分、查重归一、线索等级、三道关（AI 信号 + 规则 + 人工） |
| `collection/` | `channel-rules.ts`、`schedule.ts`、`scenario.ts`、`gemini.ts`、`accounts.ts`、`index.ts` | 渠道规则、自动采集间隔、场景、Gemini 解析、收信账户规则 |
| `compliance/` | `agent-review.ts`、`crossborder.ts`、`country.ts` | 境外 Agent 审核放行判定（PII 仅指纯个人身份）、出境最小化、国别归一与信号采集 |
| `ferry/` | `channel.ts`、`task.ts`、`dbcheck.ts` | 跨境摆渡双通道（批量任务通道 + 单条实时 HMAC 直传）、租约/DLQ 语义与出境字段清单（`EXPORTABLE_FIELDS`） |
| `diligence/` | `report.ts`、`sanction.ts` | 背调报告结构、触达门（`evaluateOutreach` 并行不叠加）、制裁名单命中 |
| `quotation/` | `approval.ts`、`cost.ts`、`elements.ts`、`preview.ts`、`tariff.ts`、`quote-pro.ts` | 报价审批链、成本构成、要素、预览、关税与专业版报价计算 |
| `won/` | `pi.ts`、`pi-pro.ts`、`pi-office.ts` | 赢单 PI 形式发票的三条生成路径（基础 / pro / office） |
| `assign/` | `rules.ts`、`assign-rule.ts`、`collision.ts`、`lifecycle.ts` | 分派规则、抢单冲突、线索生命周期与公私海（`ownership.sea` 权威口径） |
| `approval/` | `approval.ts`、`registry.ts`、`enforcer-spec.ts` | 审批台账模型、可注册审批定义、执行器规格 |
| `security/` | `dlp.ts`、`injection.ts`、`policy.ts`、`riskgate.ts`、`riskgate-items.ts`、`snapshot.ts` | DLP 防泄漏、注入防护、安全策略、风控闸门项与阈值、熔断/快照 |
| `customer/` | `contact-verification.ts` | **联系方式验证状态判定**（自 `inquiry` 拆出独立子域，支撑客户联系方式验证规则） |
| `workbench/` | `warning.ts` | 超时预警与建议卡判定 |
| `analytics/` | `metrics.ts`、`roi.ts` | BI 指标口径、市场 ROI |
| `identity/` | `duty.ts`、`presence.ts`、`homeRoute.ts`、`import.ts`、`session-timeout.ts` | 值班/在岗与心跳 TTL、角色默认首页映射（`DEFAULT_HOME_ROUTES` / `resolveHomeRoute`）、人员导入、会话空闲超时 |
| `delegation/` | `delegation.ts` | 委托代行规则（界面并入 `M6-09` 审批会签规则台账行内操作） |
| `followup/` | `draft.ts` | 跟单草稿与发送态 |
| `knowledge/` | `evidence.ts` | 知识库证据分层与检索门控 |
| `toolbox/` | `toolbox.ts` | 外贸工具箱各计算工具纯逻辑 |
| `feishu/` | `digest.ts` | 飞书通知摘要拼装 |
| `sla/` | `index.ts`、`week-rule.ts` | 工作日历/周规则下的小时推进（全站唯一时间权威） |
| `config/` | `mask.ts` | 配置掩码：敏感键整键剥除不回显、留空即不改的合并回填 |

---

## 7. packages/db —— 迁移与连接

```
packages/db/
├── migrations/          93 个 .sql（0001_init.sql → 0087_calendar_page_merged_into_sla_rule.sql），按文件名顺序应用
├── prisma/schema.prisma 表结构描述（供 prisma generate / 阅读）
├── sql/                 7 个运维与校验文件：demo_seed.sql、verify.sql、check_comments.sql / check_comments.mjs、
│                        run_psql.mjs、apply_comments_via_dbeaver.sql、verify_comments_dbeaver.sql
└── src/                 client.ts（四角色连接池工厂）、migrate.ts（迁移执行器）、index.ts
```

**实库规模（`ICAP_pg` 实测，与 DD V3.0 / SDD §7 一致）**：

- 迁移记录表 `icap_schema_migrations` 实记 **93 条**；业务表 **57 张**（表注释 56 条，`icap_schema_migrations` 无表注释）。
- 列 **944 个**（列注释 840 条）；外键 **38**、CHECK **146**、唯一约束 **12**、索引 **194**、触发器 **45**；不使用 PG enum / domain，取值域一律 `varchar + CHECK`。
- 权限数据：`icap_role` 10 行；能力点定义/授权涉及 distinct 能力码 **85 个**；默认权限矩阵 `icap_role_permission_default` **343 行**，在线权限表 `icap_role_permission` 当前 **344 行**（在线覆盖由权限页维护，可由恢复默认重置）。
- 库内 `icap_setting(key='module.numbering')` 快照版本为 `V2.2`，规模声明 `l2_pages=64`、`l3_features=228`（`verify.sql` 第 34 段专门断言 migration 0087 口径；V3.0 仅做文档升版，未改写该库内历史快照）。

**四角色连接池**（`src/client.ts` 导出，每次取连接先 `SET app.org_id`，否则 RLS 返回 0 行）：

| 导出 | 数据库角色（环境变量） | 用途 |
|---|---|---|
| `appPool` | `icap_app`（`ICAP_DATABASE_URL`） | 业务读写，RLS 全生效 |
| `projectionPool` | `icap_projection`（`ICAP_PROJECTION_URL`） | 只持投影列的 UPDATE 权限（`funnel_stage` 等读模型） |
| `ownershipPool` | `icap_ownership_sync`（`ICAP_OWNERSHIP_URL`） | 归属同步专用列权限 |
| `ownerPool` | `postgres` 属主（`DATABASE_URL_OWNER`） | 迁移/测试清理等受信运维，禁止进业务请求路径 |

**迁移纪律**：`src/migrate.ts` 顺序应用、记录版本、单事务、失败回滚；命名 `NNNN_描述.sql`（同主号可加字母分支，如 `0004b`）；采用 expand-contract（迁移向后兼容，已执行的历史迁移不回改）。权限授予与库注释修订直接写进迁移（如 `0077_module_renumber_v2_1.sql`、`0084` 联系方式验证状态、`0085_term_lost_cn_shudan.sql` 输单术语、`0086_gm_owner_funnel_advance.sql` 治理层补授 `funnel:advance`、`0087_calendar_page_merged_into_sla_rule.sql` 工作日历并入超时规则）。

根脚本转发：`pnpm db:generate | db:migrate | db:deploy | db:verify`（→ `packages/db` 的 `db:*` 脚本，另含 `db:migrate:comments`、`db:comments:check`）。

---

## 8. apps/icap-api —— 后端单体

`src/` 根级三文件：`main.ts`（`rawBody: true`、`setGlobalPrefix('api')`、`enableShutdownHooks()`、端口 `API_PORT ?? 3001`，CSRF/安全头注释说明由入口 Nginx 与后续中间件补全）、`app.module.ts`、`health.controller.ts`。

**规模**：**31 个业务子目录、119 个 `.ts`（含 26 个测试文件）**；`app.module.ts` 注册 **39 个控制器 / 43 个 provider**（含 `IngestScheduler`、`AssignScheduler`、`FerryScheduler` 三个调度器、`PermissionGuard` 与 `ApprovalRegistryService`）。`.controller.ts` 文件实测也是 **39 个**，`api_inventory.out.txt` 记录 **261 条路由**（SDD §9.2 路由表逐行对齐源码）。

**请求前置链**（`app.module.ts` 的 `configure` + `middleware/auth-guard.middleware.ts` + 控制器 `@UseGuards(PermissionGuard)`）：

```
AuthGuardMiddleware（forRoutes('*')：校验 HttpOnly icap_session 会话，注入 req.user）
  → PermissionGuard 首步：纯会签人最小面（isSignerOnly + signerScopeAllowed，只放行首段路径为 countersign 的端点）
  → PermissionGuard 能力判定：读 @RequireCapability 元数据，查能力授予与 scope（未声明装饰器的自助/读接口在登录态或服务层校验）
  → 业务服务（行级范围 authorize + 业务判定调 @icap/domain + 事务落库）
未登录 401 UNAUTHENTICATED；纯会签人越界请求 403 + 审计 authz_deny(reason='signer_scope')；越能力/越范围 403 FORBIDDEN_SCOPE 并结构化记审计（不记敏感明文）。
免登录白名单：/health、/auth/login、/auth/logout、/auth/forgot-password、/ingest/webhook、/sg-intake
（机器入站在控制器内做共享密钥 / HMAC 校验，rawBody 用于按原文验签）
```

**目录 → 职责**（31 个子目录全覆盖；括号内页号为对应前端入口）：

| 目录 | 主要文件 | 职责 |
|---|---|---|
| `auth/` | `auth.controller.ts` / `auth.service.ts` / `bootstrap.ts` / `password.ts` / `permissions.ts` / `permission.guard.ts` / `capability.decorator.ts` / `permission-admin.controller.ts` / `permission-admin.service.ts` / `system.controller.ts` / `dto.ts` | 会话与密码策略、能力点授予、在线权限矩阵与恢复默认（`M9-03`）、系统参数与初始账号 bootstrap |
| `middleware/` | `auth-guard.middleware.ts` | 全局会话前置中间件，解析会话写入 `req.user` |
| `ingest/` | controller / service / `adapters.ts` / `ingest.scheduler.ts` | 渠道采集入站（IMAP / Webhook / 表单 / 社媒适配器）与自动采集间隔调度 |
| `triplegate/` | `triplegate.controller.ts` / `triplegate.service.ts` / `agent.ts` | 三道关（来件过滤 → 要素识别 → 查重与 ABCD 分级）与 AI 信号调用 |
| `assign/` | controller / service / `assign.scheduler.ts` | 公海/私海分派（`POST /api/assign/claim-self/:id` 行内认领等）、抢单超时回收调度 |
| `funnel/` | `funnel.controller.ts` / `funnel.service.ts` | **唯一改阶段路径**：提交带 reason 的 `funnel_event` 再投影（见 §10） |
| `workbench/` | `workbench.controller.ts` / `workbench.service.ts` / `workbench-task.controller.ts` / `workbench-task.service.ts` | **2 个控制器**：今日工作台队列（market/sales/admin 三视角 `/workbench/*`）与任务定义配置（`/system/workbench-tasks`，`M9-04`） |
| `sla/` | `calendar.controller.ts` / `calendar.service.ts` | 工作日历与计时后端（前缀 `/calendar`）：日历增删查、每周工作日规则、SLA 截止试算；**服务 `M6-06` 页内日历与节假日标定**（不在 `rules/` 下） |
| `rules/` | `assign.*`、`dedup.*`、`lead-level.*`、`stage-timeout.*`（各 controller + service） | `M6` 定义层中的规则配置接口（采集过滤/查重/线索等级/阶段超时等），只定规则不回本页执行业务 |
| `countersign/` | `countersign-mine.controller.ts` / `countersign-mine.service.ts` | `M1-04` 会签工作台接口：`GET /countersign/my`（待会签/已会签）、`POST /countersign/decide`（放行/否决）；纯会签人唯一放行的 API 前缀 |
| `diligence/` / `customer/` / `knowledge/` | controller + service | 背调执行与报告、客户主数据与准入、知识库检索与维护 |
| `followup/` / `quotation/` / `sample/` | controller + service | 跟单首响与草稿、报价与审批、寄样凭证 |
| `won/` | `won.controller.ts` / `won.service.ts` / `pi-form.controller.ts` / `pi-form.service.ts` | 业务赢单正式端点 `/won/checklist`、`/won/confirm`、`GET /won/pi/:inquiryId`（挂 `won:confirm`，先强制归档 PI ≤5MB 再提交 S8 漏斗事件）与 PI 生成、四方并行会签（`pi.countersign`）节点决策；注意 `auth/system.controller.ts` 的 `/system/won-confirm` 仅为 WP-02A 权限演示桩（只返回 `{ ok: true }`，不落 PI 不改阶段），前端赢单不调用 |
| `ferry/` | `ferry.controller.ts` / `ferry.service.ts` / `ferry.scheduler.ts` | 跨境摆渡控制面：领单、心跳、回调、DLQ 重放、统计 |
| `sg-intake/` | controller + service | 新加坡前置区回传入口（HMAC 原文验签，机器入站） |
| `guardrail/` / `compliance/` / `dbcheck/` | controller + service | AI 安全护栏与风控闸门项（`M6-07` 风控设置支撑）、跨境合规与境外审核（`M6-08` 境外审核规则支撑）、数据库体检 |
| `system/` | `model-config.*`、`quotation-signer.*` | 模型路由配置（`M9-10`）、报价签署人登记 |
| `analytics/` / `advisory/` | controller + service | BI 指标接口（`M4` 看板）、经营预警与建议（`M4-06`） |
| `feishu/` / `delegation/` / `approval/` / `external-data/` / `toolbox/` | controller + service（`approval/` 含 `approval-registry.service.ts`） | 飞书身份映射与通知摘要、委托代行、审批会签台账（`M6-09` 主后端，`approval-registry` 提供内置事项注册表）、外部 BI 数据集导入、外贸工具箱接口 |
| `identity/` | `identity.controller.ts`、`identity-admin.service.ts` | 人员角色分配（`normalizeRoleAssignment` 归一 + `assertManages` 部门线可管范围校验；`signer` 由独立角色约束不参与兼任）、在岗与心跳、角色首页映射读写 |

> 角色绑定口径（V3.0 代码核查）：身份页前端表单（`nav/specs/shared.ts`）只提交主角色单选 `role`（无 `concurrentRoles` 字段）；后端 `identity-admin.service.ts` 的 `requestedRoles` / `normalizeRoleAssignment` **兼容保留** `concurrentRoles` 入参归一（`MAX_CONCURRENT_ROLES=2`、同部门线更低层级 ≤2、owner/gm/system_admin 不限线，`STANDALONE_ROLES=['signer']` 不可兼任）。M5-04 其他管理人员入池登记时会 `INSERT icap_user_role ... 'signer' ON CONFLICT DO NOTHING` 补授 `signer` 且**保留主角色**（叠加主角色后 `isSignerOnly()` 为 false，不触发最小面）。仅当用户角色集**只有 `signer` 一人**时触发纯会签人最小面：前端只见 `M1-04` 与 `M10`，后端 `PermissionGuard` 按 `SIGNER_ONLY_API_PREFIXES=['countersign']` 只放行首段为 `countersign` 的端点；运行期 `authorize` 按角色集合取并集且 deny 优先。

**事件溯源要点**（`funnel/funnel.service.ts`）：阶段列不可直写（触发器 `trg_inquiry_projection_guard` 拦截），必须 `INSERT funnel_event` → `reproject()`；校验顺序为 reason 必填 → `lost` 终态拦截 → 角色阶段边界（`FULL_STAGE_ROLES` 含 owner/gm/system_admin）→ `classifyTransition` → 子阶段入口 → 凭证门。

---

## 9. apps/web —— 前端（配置驱动）

`src/` 共 **107 个源文件**（76 个 `.tsx`、30 个 `.ts`、1 个样式文件），分布为：根级 6 件、`layout/` 2、`nav/` 14、`workbench/` 4、`bi/` 9、`pages/` 52（根级 12 + `ops/` 33 + `rules/` 1 + `bi/` 6）、`demo/` 20，`pages/` 下分根级页面组件与 `ops/`（33 个文件）、`rules/`（`RuleKit.tsx`）、`bi/` 三组。

**路由（`App.tsx`）**：

| 路由 | 组件 / 行为 |
|---|---|
| `/login`、`/change-password` | `LoginPage`、`ChangePasswordPage`（登录后 `mustChangePassword` 优先跳改密，否则按 `homeRouteFor(user, homeRoutes)` 跳角色首页） |
| `/app`（`AppLayout` 索引）与 `/`、`*` | `<Navigate to="/app/M1/today-marketing">` 兜底；`AppLayout` 挂载时若无 `moduleKey` 且已有 `user`，再按 `homeRouteFor(user)` 落到本人角色首页 |
| `/app/:moduleKey` | `ModuleRedirect` → 该模块 `items[0]`；模块 key 不存在 → `/app/M1/today-marketing` |
| `/app/:moduleKey/:itemKey` | `FeaturePage`（按 `MenuLeaf.render` / `PAGE_SPECS` 渲染） |

`AuthBoundary` 注册全局 401 软跳 `/login`。**角色默认首页**（`LoginPage.tsx` `ROLE_HOME` 与 domain `DEFAULT_HOME_ROUTES` 一致，`M9-08` 可在线覆盖）：`owner` / `gm` → `/app/M4/overview`（经营总览）；`system_admin` → `/app/M1/today-admin`；市场线三角色 → `/app/M1/today-marketing`；销售线三角色 → `/app/M1/today-sales`；`signer` → `/app/M1/signer-workbench`（会签人工作台）。

**三层布局与角色可见性**（`layout/AppLayout.tsx` + `nav/permMatrix.ts`）：一级窄图标主导航 → 二级左栏子导航 → 内容区。越权两级回落：一级模块不可见 → 本人 `homeRouteFor(user)`；同模块内二级页不可见 → 本模块首个可见叶子（`fallback`），无可见叶子再回落 `homeRouteFor(user)`。

**导航即事实源**（`nav/menu.ts`，**1016 行**）：严格映射《ICAP系统设计思维导图 V3.0》的 **11 模块 / 64 页 / 228 功能点 / 303 个合法编号**（与 SDD §3.4、DD「模块与页面索引 / 三级功能点」sheet、库内 `module.numbering` 快照的 64/228 规模一致（快照 version 字段仍为 `V2.2`）），数组顺序 = 编号顺序，禁止跳号插号。

- 可见性字段：`roles`（白名单，缺省 = 全角色可见）、`denyRoles`（黑名单，优先级高于白名单与「缺省全开」；`M5` 信息管理、`M6` 规则设置、`M7` 知识库、`M8` 外贸工具箱、`M11` 飞书集成五个一级模块标 `denyRoles: ['signer']`，使纯会签人只见 `M1-04` 会签人工作台与 `M10` 本人账户自助）、`sysOnly`（仅系统管理员）、`viewOnly`（可见不可操作）。`M1-01/02/03` 按 `roles` 分流，不含 `signer`；`M1-04` 标 `roles: ['signer']`（`owner`/`gm` 经全开旁路可见）。
- 默认矩阵由 `nav/permMatrix.ts` 的 `buildDefaultMenu()` 生成，`M9-03` 权限设置可在线覆盖（`icap_setting key='permission.menu'`，会话接口下发 `permMenu`）。

| 模块 | 标题 | 二级页数 | 二级页面（编号 + 标题） |
|---|---|---|---|
| `M1` | 今日工作台 | 4 | `M1-01` 市场工作台、`M1-02` 销售工作台、`M1-03` 系统管理工作台、`M1-04` 会签人工作台 |
| `M2` | 市场询盘 | 3 | `M2-01` 有效询盘列表、`M2-02` 采集台账、`M2-03` 采集数据源 |
| `M3` | 销售转化 | 7 | `M3-01` 转化漏斗、`M3-02` 分派、`M3-03` 背调、`M3-04` 跟单、`M3-05` 报价、`M3-06` 寄样、`M3-07` 赢单 |
| `M4` | 经营看板 | 7 | `M4-01` 经营总览、`M4-02` 漏斗统计、`M4-03` 运营统计、`M4-04` 销售统计、`M4-05` 市场洞察、`M4-06` 经营预警与建议、`M4-07` 资料导入 |
| `M5` | 信息管理 | 4 | `M5-01` 市场部人员、`M5-02` 销售部人员、`M5-03` 客户信息、`M5-04` 其他管理人员 |
| `M6` | 规则设置 | **9** | `M6-01` 采集过滤规则、`M6-02` 查重归一规则、`M6-03` 线索等级规则、`M6-04` 背调规则、`M6-05` 分派规则、`M6-06` 超时规则、`M6-07` 风控设置、`M6-08` 境外审核规则、`M6-09` 审批会签规则 |
| `M7` | 知识库 | 4 | `M7-01` 知识条目、`M7-02` 证据分级验证、`M7-03` 知识检索、`M7-04` 维护与时效 |
| `M8` | 外贸工具箱 | 10 | `M8-01` 首响 SLA 倒计时、`M8-02` 赢单凭证清单、`M8-03` 报价版本对比、`M8-04` 交期试算表、`M8-05` CBM 与柜型估算、`M8-06` 入站注入安全检测、`M8-07` 出境数据防泄漏扫描、`M8-08` 客户当地时间与作息、`M8-09` 贸易术语换算、`M8-10` 毛利反推 |
| `M9` | 系统设置 | 10 | `M9-01` 数据源配置、`M9-02` 数据摆渡设置、`M9-03` 权限设置、`M9-04` 工作台任务定义、`M9-05` 安全护栏、`M9-06` 数据库自检、`M9-07` 跨境合规门禁、`M9-08` 角色化跳转首页、`M9-09` 登录防护与会话、`M9-10` 模型选择配置 |
| `M10` | 账户与安全 | 2 | `M10-01` 修改登录名、`M10-02` 密码修改 |
| `M11` | 飞书集成 | 4 | `M11-01` 应用与身份映射、`M11-02` 出站通知、`M11-03` 临时密码直发、`M11-04` 扫码登录 |

> `M6` 现行页序说明（migration 0087）：原工作日历独立页已取消，节假日标定、每周工作日设置、SLA 截止试算与工作日历行内修改全部并入 `M6-06` 超时规则页内（功能点 `M6-06-01` 至 `M6-06-05` 共 5 项）；其后的风控设置、境外审核规则、审批会签规则依次落为 `M6-07`、`M6-08`、`M6-09`（其中 `M6-09` 规则页面对全业务角色可见，但 `denyRoles` 仍对纯会签人收口）。

**规划中（`status: 'planned'`）条目**：**5 个二级页**（`M4-05`、`M8-08`、`M8-09`、`M8-10`、`M11-04`，整页功能点全为规划中）与 **13 个功能点**（`M3-04-04`、`M3-04-06`、`M3-06-03`、`M3-06-04`、`M3-07-05`、`M4-05-01`、`M4-05-02`、`M8-08-01`、`M8-09-01`、`M8-10-01`、`M9-09-03`、`M9-09-04`、`M11-04-01`）。SDD §15.3 与 UTM §4.16 由 `doc_align_audit` J 段核对清单完整一致。

`MenuLeaf` 用声明字段决定渲染形态：`render`（workbench / toolbox / approval-items / 各规则面板 / 权限页 / 背调 / 跟单 / BI 页…）、`view`（工作台三视角）、`tool`（工具箱页签）、`roles` / `denyRoles` / `sysOnly` / `viewOnly`、`status`（`ready` / `planned`）。

**页面规格表**（`nav/pages.ts` + `nav/specs/`，共 10 个文件）：`PAGE_SPECS` 以 `M<模块号>/<叶子key>` 为键合并各模块规格——`workbench.ts`（工作台模块辅助规格）、`inquiry.ts`（M2）、`conversion.ts`（M3）、`analytics.ts`（M4）、`master.ts`（M5）、`rules.ts`（M6，工作日历列表规格 `LIST_CALENDAR` 在 `shared.ts`，7 个业务列不设固定 `width` 以均分剩余宽度）、`knowledge.ts`（M7）、`system.ts`（M9）、`account.ts`（M10/M11，含历史命名 `M9_ACCOUNT_SPECS`）；`shared.ts`（**1203 行**）放跨模块公共 `ActionDef` 与字段定义。未注册 `PAGE_SPECS` 的叶子 = 后端未开放接口，沿用功能卡渲染。

**页面与 OPS 组件族**：

- `pages/` 根级：`FeaturePage.tsx`（统一分发器）、`PermissionMatrixPage.tsx`（权限矩阵）、`ApprovalItemsPanel.tsx`（审批会签事项面板，`render='approval-items'` 挂在 `M6-09`）、`FilterRulesPanel.tsx` / `DedupRulesPanel.tsx` / `LeadLevelRulesPanel.tsx` / `DiligenceRulesPanel.tsx` / `AssignRulesPanel.tsx`（`M6` 各规则面板）、`LoginPage.tsx`、`ChangePasswordPage.tsx`、`DataView.tsx`、`Panels.tsx`。
- `pages/rules/RuleKit.tsx`：规则面板公共组件。
- `pages/ops/`（33 个文件）：`OpsPage.tsx`（通用列表页，865 行，`tableLayout="fixed"`）、`ActionModal.tsx`（弹窗表单，支持 `altSubmit` 第二提交按钮）、`ActionFormCard.tsx`（`defaultsFrom` 初值回显）、`DetailModal.tsx`、`SourcePullModal.tsx` / `CardPullModal.tsx`（页面级批量拉取），以及专用业务弹窗/面板——渠道配置（`EmailConfigModal` / `FacebookConfigModal` / `InstagramConfigModal` / `LinkedinConfigModal` / `WhatsAppConfigModal` / `GeminiConfigModal` / `FerryConfigModal`）、业务操作（`ApprovalEnforcerModal`、`ContactVerifyModal`、`CountersignAuthModal`、`DelegationManageModal`、`DiligencePage`、`DiligenceRunModal`、`FollowupDraftModal`、`FollowupPage`、`InquiryBrief`、`KnowledgeAttachmentModal`、`PiStudioModal`、`QuotationStudioModal`、`RiskGateItemModal`、`SampleVoucherModal`、`SignerRegistryModal`、`WonGatePanel`、`JsonFieldEditor`），以及基础设施 `labels.ts`（中文映射 1399 行）、`cells.tsx`、`types.ts`。
- `FieldDef.type`（`pages/ops/types.ts`）支持 `text` / `textarea` / `number` / `date` / `select` / `multiselect` / `switch` / `json` / `password` / `file`：`date` 用原生日期输入（表单值即 `YYYY-MM-DD` 字符串，不引入 dayjs）；`readOnly` 将控件禁用但值仍随表单提交（用于行内「修改」锁死日历日期主键）。

**BI**（`bi/` + `pages/bi/`）：`EChart.tsx` 采用回调 ref 初始化（规避条件渲染导致的首屏空白），配 `ChartCard`、`KpiRow`、`PeriodBar`、`DataTable`、`theme` / `options` / `echarts` / `useBi`；页面覆盖经营总览/漏斗/运营/销售四张看板、外部资料导入与 `MarketingRoiSection`。

**工作台**（`workbench/` 目录，注意**不在 `pages/workbench/` 下**）：`workbench/Workbench.tsx`（**894 行**，三视角同源 `/workbench/today?view=`）、同目录 `AdvisoryPanel.tsx`、`ToolboxDrawer.tsx`、`queueTargets.ts`。

**网络与会话**：`api.ts`（`credentials: 'include'` 携带 HttpOnly `icap_session`，401 兜底清缓存并触发跳转）、`session.ts`（`/auth/me` 裸 fetch，返回角色、`permMenu` 在线覆盖、`homeRoutes`）、`authFlag.ts`（页签态）、`queryClient.ts`。登录/登出必须同步 `['me']` 缓存。

### 9.1 SOP 表 2 改进本地演示层（`demo/sop/`，20 个文件，纯前端 Mock）

- **目录构成**：`apps/web/src/demo/sop/` 共 **20 个文件**——`SopDemoSlot.tsx`（插槽分发）、`store.ts`（zustand + localStorage 持久化）、`rules.ts`（纯函数规则，配 `apps/web/tests/sop-demo.test.ts` 单测）、`fixtures.ts`（初始演示数据）、`labels.ts`、`types.ts`、`components/` 3 件公共组件、`panels/` 11 个业务面板。
- **挂载方式**：`pages/FeaturePage.tsx` 在统一页面组件尾部渲染 `<SopDemoSlot itemCode={item.code} readOnly={readOnly} />`；插槽按 `itemCode` 挂载到 **12 个二级页**（11 个面板）：`M1-02`（工作台演示）、`M1-04`（审批中心演示）、`M3-03`（背调）、`M3-04`（跟单首回）、`M3-05`（报价毛利与让步）、`M3-06`（寄样与反馈）、`M3-07`（PI/赢单演示）、`M6-03`（线索分级规则）、`M6-06`（超时排期）、`M6-09`（审批参数）、`M7-01` 与 `M7-02`（共用知识演示面板）。未命中上述 `itemCode` 时插槽返回 `null`，原业务组件照常挂载且不受影响。
- **Mock 边界（重要）**：演示状态全部保存在浏览器 localStorage（key `icap_sop_demo_v1`），支持审批中心重置为初始 fixtures；**不写 PostgreSQL 任何正式业务表、不发真实邮件/WhatsApp/飞书消息、不调用 `/won/confirm` 或 `/funnel/event` 等正式接口、不在 `menu.ts` 占用任何编号**。演示页内的「赢单确认」「审批放行」只改本地 Store 状态。当页面 `readOnly` 时演示区同步只读（禁止演示内编辑动作，仍可重置/查看）。因此它是佳兴 SOP 表 2 的 **22 项改进理念交互演示层**，不是已落库的正式业务实现，在 SDD §5/§15.4 与 PRD §6.12 均按同一边界说明。

---

## 10. 状态机与门禁：代码落点速查

| 问题 | 看哪里 |
|---|---|
| 允许哪些跳级/回退 | `domain/funnel/state-machine.ts` 的 `ALLOWED_JUMP = {'S6->S8', 'S5->S8'}`、`ALLOWED_REGRESS = {'S6->S5', 'S7->S6'}` |
| 跃迁是否合法 | 同上 `classifyTransition()`；S5 三档 `classifySubTransition()`；退单 `classifyReturn()`；输单 `isTerminalLost()`；事件链重放 `validateEventChain()` |
| 推进要哪些凭证 | `domain/funnel/stage-gate.ts` 的 `EDGE_EVIDENCE`（只拦前进边；回退/退单/输单不设门；触达门 `diligence/report.ts` 只认 `approved`，阶段门认 `approved` 与 `overridden`） |
| 在哪拦截 | `apps/icap-api/src/funnel/funnel.service.ts` 的 `submitStageEvent()`：400 缺 reason、409 `LOST_NOT_ALLOWED` / `ILLEGAL_TRANSITION` / `STAGE_GATE_MISSING`、403 `STAGE_OUT_OF_SCOPE` |
| 谁能提交 | `@RequireCapability('funnel:advance')` + 迁移授予的数据范围（`sales_rep` = self / supervisor = team / manager = department / 市场三角色 = company 但服务层限 S1–S2 / 治理层 gm・owner・system_admin = company；其中 `gm`/`owner` 由 migration `0086` 补齐授予） |
| 阶段最终怎么写 | `reproject()` 经 `projectionPool` 写投影列，业务角色无该列 UPDATE 权限（触发器 `trg_inquiry_projection_guard` 双保险） |
| 报价审批与会签阈值 | `quotation.service.ts` 实时读 `M6-09` 台账 `quotation.tier`（默认折扣 5%/10%、USD 50,000、高/极高风险付款、含税升档）建 1 个 `supervisor` 节点（`gm` 或 `sales_supervisor`）或 `self` 留痕，会签读 `quotation.countersign.*` 启停（finance 必签、product 仅非标加签）；`won/pi-form.service.ts` 读 `pi.countersign` 决定 PI 是否触发 finance/legal/product/gm 四方并行会签 |
| 赢单提交硬闸 | `apps/icap-api/src/won/won.service.ts` `confirm()`：`#savePi`（强制非空、图片/PDF base64 ≤5MB、覆盖归档 `won_pi_record`）→ `funnel.submitStageEvent`（`won:confirm` 能力 + 状态机/角色边界 + `stage-gate` 前进凭证）；前端 `WonGatePanel` 6 项 Checklist 中 3 项硬编码 false 且仅作展示不阻断 |
| 工作日历计时 | `domain/sla/index.ts` + `week-rule.ts` 纯函数计算；数据来自 `work_calendar` 与周规则设置；服务接口在 `api/src/sla/calendar.*`；前端维护落点在 `M6-06` 页内 |

---

## 11. 测试与质量门禁

- **单元测试（Vitest）**：全仓共 **72 个 `*.test.ts`**——`domain` **44 个**测试文件（**724 个用例**，脱库纯函数测试，`pnpm --filter @icap/domain run test` / `test:cov`，V3.0 本轮实测 44 文件 / 724 用例全过）；`web` 新增 **1 个**测试文件 `apps/web/tests/sop-demo.test.ts`（**16 个用例**，覆盖 SOP 纯函数规则 8 例与跨页 Store 联动 8 例，命令 `pnpm --filter @icap/web exec vitest run tests/sop-demo.test.ts`，V3.0 本轮实测 16 用例全过）；`agent-core` **1 个**测试文件（`apps/agent-core/src/guardrails.test.ts`，护栏判定单测）；`api` **26 个**测试文件（历史基线 **216 个用例**，覆盖 analytics/assign/compliance/customer/diligence/feishu/funnel/ferry/followup/ingest/knowledge/quotation/toolbox/triplegate/won/workbench 等服务层路径，需连接实库并注入 `.env` 环境变量——turbo 默认 `envMode=strict` 不透传未声明变量，注入方式见 §12；V2.2 基线注入后实测 216 用例全过，V3.0 本轮为避免向本地库写入测试数据未重跑该需实库套件）。文件数合计 44 + 26 + 1 + 1 = **72 个**。
- **静态检查**：`eslint.config.mjs`（typescript-eslint 扁平配置 + 本地插件规则 `icap/no-raw-time-constants`）、`prettier`（`.prettierrc.json`）、`pnpm typecheck`（`tsc --noEmit`）。
- **`.selftest/` 核心门禁与事实采集脚本**：
  - `doc_align_audit.mjs` —— 文档 ↔ 代码 13 维对齐（A 菜单基线、B SDD §3.4、C SDD §5、D UTM §9.2、E `.pos`、F 控制器路由、G/H 权限与表列、I 规模数字、J 规划中清单、K 生成物 mtime 新鲜度、L 文档路由串、M 辅助文档编号严格校验）。本 SAD 列入 M 段 `AUX` 列表，`mode='strict'`，要求 `非法=0 漂移候选=0` 且全文 `TOTAL_HITS=0`（`DRIFT?` 虽不阻断门禁，本文按零候选编写）。**注意**：本地改完 `menu.ts` 后必须同步刷新 `.pos`、DD xlsx、`dd_aux.json`、`schema_dump.json`（K 段比 mtime），CI 环境跳过 K 段 mtime 判定。
  - `pos_v2_1_align.mjs` —— 思维导图 V3.0 `.pos` ↔ `menu.ts` 六维深度校验（编号集合/标题全等/挂载/同级顺序/规划中标注/V3.0 版本标注，零豁免通过；文件名保留 `v2_1` 历史命名）。
  - `code_refs_check.mjs` —— 源码与 `packages/db/sql` 中的 `M` 编号合法性检查（默认不扫 `docs`；加 `--docs` 扫 docs 时跳过 `docs/归档文件/` 目录，并跳过各文档的「修订记录 / 版本记录 / 编号口径对照」历史小节与退役编号溯源说明行（故复跑 `illegal=0`）；PDP V1.1 为 LEGACY 仅统计不阻断）。
  - `calendar_inline_selfcheck.mjs` —— `M6-06` 页内日历合并与行内修改回归（PASS=44）；`signer_scope_selfcheck.mjs` —— 纯会签人最小访问面接口级回归。
  - `dd_truth.mjs` + `verify_dd_align.py` —— DD V3.0 xlsx ↔ 实库逐格对账（表列注释 / FK / CHECK / 索引 / 触发器 / 能力矩阵 / 菜单编号，共 13 个 sheet），CI 用 `DD_SKIP_VOLATILE=1` 跳过易变列。
  - 事实采集探针：`api_inventory.mjs`（生成 `api_inventory.out.txt`，路由数事实源）、`perm_inventory.mjs`（生成 `perm_inventory.out.txt`，能力点数事实源）、`schema_dump` 生成脚本（生成 `schema_dump.json` 与 `dd_aux.json`）。
  - `diagrams/2026-12-23T065103/diagram.gen.cjs` —— 8 级漏斗 13 泳道流程图生成器自检（文字溢出/节点重叠/标签碰撞，`diagram.check.txt` 为 0 警告回执）。
- **CI**（`.github/workflows/ci.yml`，push/PR 到 main、develop）：
  - `quality`：install → lint → typecheck → domain `test:cov` → build → `node .selftest/doc_align_audit.mjs` → `node .selftest/pos_v2_1_align.mjs` → `node diagrams/2026-12-23T065103/diagram.gen.cjs`（CI 只跑 domain 单测，不跑需实库的 api 单测）。
  - `security`：gitleaks 密钥扫描 + `npm audit --omit=dev || true`（SAST 为 echo 占位，待接 CodeQL/semgrep）。
  - `integration`：`pgvector/pgvector:pg16` 服务 → `db:deploy` 全量迁移 → `psql -f packages/db/sql/verify.sql` → `dd_truth.mjs` + `verify_dd_align.py`（`DD_SKIP_VOLATILE=1`）。

---

## 12. 运行与部署

**本地开发**

```powershell
pnpm install                      # 根目录，workspace 全装
copy .env.example .env            # 填真实凭据（.env 已 gitignore，禁止入库）
# 准备 PostgreSQL 16 + pgvector（库名 ICAP_pg）与 Redis
pnpm db:deploy                    # 应用全部迁移（0001..0087 共 93 个）
pnpm --filter @icap/api run bootstrap   # 初始账号
pnpm dev                          # turbo 并行起持久进程：api(3001) / web(5173) / agent-core(3002) / crawler-worker
# 单测：domain 可直接跑；api 需先在当前 shell 注入 .env 环境变量后再执行（绕开 turbo strict envMode）
Get-Content .env | ForEach-Object { if ($_ -match '^([A-Z0-9_]+)=(.*)$') { [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2].Trim('"'), 'Process') } }
pnpm --filter @icap/api run test
```

单进程启停脚本：`scripts/run_api.cmd`、`scripts/run_web.cmd`（`chcp 65001`，日志写 `log/api.log`、`log/web.log`，**故意不带 pause** 以免隐藏窗口留僵尸 cmd）；一键重启根目录 `restart_icap.cmd` → `scripts/restart_icap.ps1`（日志 `log/restart.log`）。

**容器与发布**

- `infra/Dockerfile.api` / `.web` / `.agent`；`infra/docker-compose.yml` 起 `redis` + `icap-api` + `agent-core` + `web`（web 对外 8080→80，PG 以注释形式保留本地可选项，生产主库为 RDS 不进容器）。
- `infra/nginx.conf`：SPA 回退 + `/api/` 反代到 `icap-api:3001` + 安全头（`nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy`）。
- `infra/deploy.sh` / `infra/rollback.sh`：发布与回滚。新加坡采集节点独立部署（crawler-worker + OSS CRR）。

**环境变量分组**（见 `.env.example`）：`ICAP_ORG_ID`（RLS 键）；`DATABASE_URL_OWNER` / `ICAP_DATABASE_URL` / `ICAP_PROJECTION_URL` / `ICAP_OWNERSHIP_URL` 四连接；`PGSQL_*` 兼容 psql 脚本；`REDIS_URL`；`API_PORT` / `AGENT_CORE_PORT` / `WEB_PORT`；`LARK_APP_ID` / `LARK_APP_SECRET`；`OSS_CN_*` / `OSS_SG_*`；`LLM_BASE_URL` / `LLM_API_KEY`；`APP_ENCRYPTION_KEY` / `CONSENT_HMAC_KEY`。

---

## 13. 加一个功能该改哪里（标准落点）

1. **定契约**：新角色/错误码/通用 DTO → `packages/contracts/src/index.ts`（改动角色集必须同步 `domain/rbac/roles.ts`、实库角色迁移、`verify.sql` 与 SDD/PRD）。
2. **写规则**：业务判定与时间常量 → `packages/domain/src/<子域>/`（纯函数）+ 同目录 `*.test.ts`（不要跨包引 `db`）。
3. **改数据**：新增迁移 `packages/db/migrations/NNNN_描述.sql`（当前最新主号为 **0087**，下一个新迁移从 `0088` 起编；expand-contract、字段必须带中文注释、权限授予一并写入；同步 `prisma/schema.prisma`、`sql/verify.sql` 断言），并刷新 DD V3.0 与 `schema_dump.json` / `dd_aux.json`。
4. **开接口**：`apps/icap-api/src/<模块>/<模块>.controller.ts` + `.service.ts`，挂 `@UseGuards(PermissionGuard)` 与 `@RequireCapability('<cap>')`，注册进 `app.module.ts`；重跑 `node .selftest/api_inventory.mjs` 并同步 SDD §9.2/§9.3。
5. **挂页面**：`apps/web/src/nav/menu.ts` 按页面自上而下区块顺序补编号与 `status`（不跳号）→ `nav/specs/<模块>.ts`（或 `shared.ts`）写 `PageSpec` / `ActionDef`（字段与枚举对齐后端 DTO）→ 需要专用交互才新增 `pages/ops/` 组件并在 `FeaturePage.tsx` 挂 `render`。
6. **补文案**：新枚举/字段的中文名进 `pages/ops/labels.ts`，页面一律中文（输单不用旧词）。
7. **过门禁与文档**：依次跑 `pnpm lint`、`pnpm typecheck`、domain 单测（以及注入 `.env` 后的 api 单测）、`pnpm build`；若动了菜单/页面/接口/表结构，刷新思维导图 `.pos`、DD、相关 `.out.txt` 与快照 mtime，复跑 `node .selftest/doc_align_audit.mjs`（须 `TOTAL_HITS=0`）、`node .selftest/pos_v2_1_align.mjs`、`node .selftest/code_refs_check.mjs`，并同步更新 `docs/ICAP_SDD_V3.0.md` 与本文对应章节的规模数字。

---

## 14. 已知差异与待办（代码为准）

| 项 | 现状 | 影响 / 处理口径 |
|---|---|---|
| `funnel_event.event_type` 词表 | 服务层写 `advance/jump/regress`，早期迁移列注释写 `auto/manual/revive/revert/skip`，`demo_seed.sql` 写 `auto/won/move/migrate`；列为 `varchar(32)` 自由值且无 CHECK | 阅读注释会误判口径，建议后续统一词表并加 CHECK |
| CSRF / 安全头 | `main.ts` 注释说明由入口 Nginx + 后续 WP-02 中间件补齐，当前主要靠 HttpOnly cookie + 同源反代 | 生产上线前需补强制项 |
| CI SAST | `security` job 中 CodeQL/semgrep 为 `echo` 占位，`npm audit` 带 `|| true` | 高危漏洞不阻断流水线 |
| `agent-core` 实现深度 | WP-01 阶段仅提供 `/health` 最小探针（内部自检 `authorizeAction` 三态授权与 `AgentRunContext` 审计链路），Agent 编排/工具注册/RAG 检索未在该进程内展开 | AI 判定实际由 api 侧 `triplegate/agent.ts`、`diligence`、domain `collection/gemini.ts` 承担；与 SDD §10.1 目标态描述区分阅读 |
| `crawler-worker` 渠道 | `src/` 为 `agent.ts` / `index.ts` / `pipeline.ts` / `store.ts` 骨架，采集渠道部分用 mock/占位 | 跨境链路以 fail-closed 与脱敏样本联调为准 |
| api 单测环境耦合 | 26 个 api 测试文件中部分套件直接连本地 `ICAP_pg`，turbo `envMode=strict` 不透传 `.env` | 本地跑 api 测试须先注入 `.env`；CI `quality` 刻意只跑 domain `test:cov`，集成验证交给 `integration` job |
| 赢单 Checklist 未接项 | `WON_GATE_ITEMS` 中付款条款确认、定金到账、出运计划 3 项硬编码 false，且服务端不调用 6 项 Checklist 做拦截；服务端亦不逐单硬编码 `isStrictSuperior` | 赢单硬闸以 `won:confirm` 能力范围 + 必传 PI 文件与 reason + 阶段状态机/凭证门为准；定金/尾款/出运履约按边界归 ERP（见 SDD §6.7/§15.4） |
| 身份兼任前后端差异 | 身份页前端弹窗仅单选主角色；后端保留 `concurrentRoles` 兼容归一 | 存量多角色账号仍按角色集合并集 + deny 优先计算权限 |
| SOP 演示未落库 | `demo/sop/` 的 22 项 SOP 改进仅存浏览器 localStorage | 仅作方案评审与交互演示，不可当作已上线业务规则；正式落地需另立迁移与服务端接口 |
| 历史文档编号 | `docs/归档文件/` 内历史文档与 PDP V1.1 正文保留当时旧编号；PRD V3.0 正文已换算现行编号（仅「修订记录」「编号口径对照」保留旧号）；库内 `agent_audit_event` 等留痕表保留历史文本 | 阅读旧文档先按 SDD §3.2 与 PRD 顶部对照表换算；`code_refs_check` 跳过归档目录与 PRD 历史小节，PDP V1.1 按 LEGACY 处理 |

---

## 15. 配套文档与资产

| 路径 | 内容与版本 |
|---|---|
| `docs/ICAP_SAD代码结构说明V3.0.md` | **本文**（代码结构分册，版本 **V3.0**；纳入 `doc_align_audit.mjs` M 维严格编号校验） |
| `docs/归档文件/ICAP_SAD代码结构说明V2.2.md`、`docs/归档文件/ICAP_项目代码结构说明V2.1.md` | 本文 V2.2 与 V2.1 原文归档（仅供追溯，勿再引用其旧统计数字） |
| `docs/ICAP_SDD_V3.0.md` | 系统总体设计说明（版本 **V3.0**，含 §3.4 功能点清单、§6 核心机制修正、§7 数据规模、§8 RBAC 与会话真值、§9.2 控制器清单、§15.4 未完全落地项与 §16 交付/版本记录） |
| `docs/ICAP_DD_V3.0.xlsx` | 数据字典（版本 **V3.0**，13 个 sheet：说明 / 表清单 / 字段明细 / CHECK 取值域 / 外键 / 唯一约束 / 索引 / 触发器 / 物化视图 / 角色 / 能力点矩阵 / 模块与页面索引 / 三级功能点），实库逐格对账基线（本轮复核 `hits=0`） |
| `docs/ICAP_PRD_V3.0.md`、`docs/ICAP_PDP_V1.1.md` | 产品需求文档（版本 **V3.0**，正文全部采用现行编号并附历史对照表）与产品设计原则（版本保持 **V1.1** 不变，正文沿用旧编号按 LEGACY 统计） |
| `docs/ICAP_UTM_V2.1.md` | 用户培训手册（版本 **V2.1** 不变，菜单/页面口径随现行同步，`doc_align_audit` D/J/L 段校验） |
| `docs/ICAP系统设计思维导图V3.0.pos` | 功能模块树 V3.0（303 个编号节点与 `menu.ts` 双向全等校验零豁免通过，用户手工说明节点原样保留） |
| `docs/ICAP_询盘转化8级漏斗_13泳道流程图V3.0.svg` / `.png` | 13 泳道流程图 V3.0（AI + 10 系统角色，`signer` 拆财务/法务/产品三职能泳道；71 节点 / 90 连线 / 69 标签 / 11 批注；报价单节点审批、PI 并行会签在赢单前、lost 终态与软删重采 revive 口径已对齐代码；生成器 `diagrams/2026-12-23T065103/diagram.gen.cjs` 自检 `warnings=0`） |
| `docs/归档文件/工作台任务定义说明.md`、`docs/询盘转化主流程8漏斗.md`、`docs/新加坡采集审核与跨境摆渡详解_V1.0.md` | 专题说明（工作台任务定义说明已归档至 `docs/归档文件/` 且路径同步入门禁，三份均在 M 维辅助文档校验清单内） |
| `docs/compliance/` | PIA 报告、出境字段最小化清单、员工告知同意、等保自评基线（同样在 M 维校验清单内） |
| `apps/web/src/demo/sop/`、`apps/web/tests/sop-demo.test.ts` | SOP 表 2 改进纯前端本地 Mock 演示层（20 源文件 + 16 用例测试，localStorage `icap_sop_demo_v1`，不占菜单编号不落库） |
| `参考资源/`、`docs/归档文件/` | 外部参考与历史版本（非事实源，仅供追溯） |

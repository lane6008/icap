# ICAP 系统总体设计说明 V2.0

**ICAP System Design Description V2.0**

| 项目 | 内容 |
| --- | --- |
| 文档编号 | ICAP-SDD-V2.0 |
| 系统名称 | ICAP · 外贸询盘转化智能平台（Inquiry Conversion Agent Platform） |
| 版本 | V2.0 |
| 编制日期 | 2026-12-17 |
| 编号口径 | 模块编号 V2.0（一级 M1..M11 = 应用左侧一级导航顺序） |
| 唯一事实源 | 功能结构：`apps/web/src/nav/menu.ts`；数据结构：PostgreSQL 实库 `ICAP_pg`（migration 至 0057）；接口：`apps/icap-api/src/**/*.controller.ts` |
| 同批交付 | `docs/ICAP系统设计思维导图V2.0.pos`、`ICAP_DD_V2.0.xlsx`、`packages/db/migrations/0057_module_renumber_v2.sql` |
| 取代/关联 | 关联 `docs/ICAP_PRD_V1.5.md`（需求）、`docs/ICAP_PDP_V1.0.md`（产品设计原则）；本文档是**实现态**的总体设计说明 |

> 本文档描述"系统当前实际实现的样子"，而非"计划要做成什么样子"。凡标注**（规划中）**的条目，是菜单/规格中已占位但代码尚未实现的功能点，在 §15.3 汇总。所有数字（表数、列数、路由数、能力点数）均由 `.selftest/` 下的探针脚本从实库与源码扫描得出，可重跑复核，见 §16.2。

---

## 目录

1. [引言](#1-引言)
2. [系统概述](#2-系统概述)
3. [模块编号体系（V2.0）](#3-模块编号体系v20)
4. [总体技术架构](#4-总体技术架构)
5. [功能模块详细设计（M1..M11）](#5-功能模块详细设计m1m11)
6. [核心业务流程与状态机](#6-核心业务流程与状态机)
7. [数据架构设计](#7-数据架构设计)
8. [权限与安全设计](#8-权限与安全设计)
9. [接口设计](#9-接口设计)
10. [AI 能力与 Agent 治理设计](#10-ai-能力与-agent-治理设计)
11. [跨境合规设计](#11-跨境合规设计)
12. [部署与运维设计](#12-部署与运维设计)
13. [质量保障设计](#13-质量保障设计)
14. [术语与定义](#14-术语与定义)
15. [与需求/设计原则文档的差异及遗留项](#15-与需求设计原则文档的差异及遗留项)
16. [附录](#16-附录)

---

## 1. 引言

### 1.1 目的

本文档给出 ICAP 平台的完整、详细、可验证的总体设计说明，覆盖：

- **功能**：11 个一级模块、60 个二级页面、98 个三级功能点的逐一说明；
- **结构**：Monorepo 工程结构、四层运行结构、模块-服务-数据-接口的映射关系；
- **流程**：询盘转化 8 级漏斗状态机、阶段跃迁凭证门、三道关、审批与会签、跨境摆渡、规则变更等关键流程；
- **定义**：领域概念、状态取值、权限能力点、术语表；
- **技术架构**：语言/框架/中间件/部署拓扑/安全与合规控制点。

读者为后续开发者、运维人员、审计与合规人员，以及接手该项目的工程团队。

### 1.2 范围

**在范围内**：从"各渠道询盘进入系统"到"赢单/丢单结论落库"的完整业务链，及其支撑的采集、背调、知识、规则、看板、账户、集成、合规、治理能力。

**不在范围内**：订单履约、生产、发货、报关、收汇等 ERP 环节。`won`（赢单）即本平台流程终点，后续由 ERP 承接（见 §2.3）。

### 1.3 参考文档

| 文档 | 用途 |
| --- | --- |
| `docs/ICAP_PRD_V1.5.md` | 需求与业务口径来源（沿用旧模块编号） |
| `docs/ICAP_PDP_V1.0.md` | 产品设计原则与纪律（E/A/D 系列条款） |
| `docs/ICAP系统设计思维导图V2.0.pos` | 与本文同批生成的功能结构图 |
| `docs/对PRD_V1.5补充说明.docx`、`docs/工作台任务定义说明.md`、`docs/询盘转化主流程8漏斗.md`、`docs/新加坡采集审核与跨境摆渡详解_V1.0.md` | 专项补充说明 |
| `docs/compliance/*` | 合规基线、出境字段清单、安全与隐私说明 |
| `ICAP_DD_V2.0.xlsx` | 与本文同批导出的数据字典 |
| `docs/ICAP_UTM_V2.0.md` | 用户培训手册（仅描述用户可见行为与应对方法，实现细节以本文与数据字典为准） |
| `参考资源/外贸询盘渠道 × 背调实务知识文档.pdf` | 背调分层与渠道实务的业务知识来源 |

### 1.4 编号与呈现约定（项目纪律）

以下四条是本项目自 V1.x 起执行并在 V2.0 固化的纪律，文档与代码同时遵守：

1. **页面中文优先**：任何面向用户的页面、列表、下拉、提示语一律展示中文名，不直接输出数据库字段码或枚举英文值；字段码→中文的映射集中在 `apps/web/src/pages/ops/labels.ts` 与各 spec 的 `options` 中。
2. **说明不以 Alert 承载**：页面内的规则解释、口径说明写在列表 `note`、区块说明文案中，不使用蓝色 Alert 提示框（该样式保留给真正的异常与阻断态）。
3. **重构三原则**：页面/模块合并遵循"去重归并 + 不明确则保留"，且**只改呈现层与编号，不改业务语义**；语义有歧义时保留原页面与原实现。
4. **M6 只定规则**：规则设置模块只定义"规则、流程、凭证"，业务动作不在本页执行；业务人员在业务流程页照规则执行，执行结果不回 M6 页操作。

---

## 2. 系统概述

### 2.1 定位

ICAP 是面向**出口工贸企业与跨境 B2B 卖家**的询盘转化智能平台，把"多渠道采集 → 过滤/识别/查重 → 分级分派 → 背调取证 → 首响与跟进 → 报价审批 → 寄样 → 赢单确认"这一条主流程，做成**有凭证、有门控、有留痕、可回放**的闭环系统。

三条产品主张决定了全部设计：

- **AI 辅助而非 AI 决策**：AI 负责抽取、判重、取证、写草稿；对外可见的一切结论（合格、可开发、发送、报价、赢单）必须由具备相应能力点的人工确认。
- **阶段不可直写**：漏斗阶段是业务动作的结果投影，只能通过事件流推进，且向前推进必须齐备上一阶段的成果凭证（§6.2）。
- **治理内建**：权限、审计、快照回滚、熔断、出境白名单、规则版本链是系统组件，不是外挂流程。

### 2.2 业务覆盖与岗位

| 岗位群 | 角色（§8.1） | 主要使用模块 |
| --- | --- | --- |
| 市场部 | `marketing_manager`、`ops_supervisor`、`ops_specialist` | M1-01、M2、M6-01/02、M7、M9-01 |
| 销售部 | `sales_manager`、`sales_supervisor`、`sales_rep` | M1-02、M3、M6-03~06、M8 |
| 治理与决策 | `gm`、`owner` | M4、M6-08/09、M9-05/07、M3-07 代确认 |
| 系统管理 | `system_admin` | M1-03、M9、M11、异常兜底 |

市场部与销售部在系统里是**两条独立的部门线**（M5-01 / M5-02），M9-03 权限矩阵按部门线分别授予能力点；`system_admin` 与业务岗分设，可见系统配置但不进入业务私海内容。

### 2.3 系统边界

```
        ┌──────────────────────────── ICAP 边界内 ────────────────────────────┐
渠道 ──▶ 采集 ──▶ 三道关 ──▶ 有效询盘 ──▶ 分派 ──▶ 背调 ──▶ 跟进 ──▶ 报价 ──▶ 寄样 ──▶ 赢单/丢单
        │        (M2)          (M2/M3)     (M3-02)  (M3-03)  (M3-04)  (M3-05)  (M3-06)  (M3-07)
        ├─ 知识(M7) 供 AI 引用   ├─ 规则(M6) 供判定   ├─ 看板(M4) 供复盘   ├─ 治理(M9) 供管控
        └──────────────────────────────────────────────────────────────────────┘
                                     │ 仅传非个人检索键
                                     ▼
                     新加坡采集/背调取证节点（OSS CRR + HTTPS 实时摆渡）
        ┌──────────────────────────── ICAP 边界外 ────────────────────────────┐
        ERP：订单 / 生产 / 发货 / 报关 / 收汇        飞书：企业协作通道（非事实源）
        └──────────────────────────────────────────────────────────────────────┘
```

### 2.4 部署形态

| 节点 | 位置 | 承载 | 数据 |
| --- | --- | --- | --- |
| 主服务节点 | 阿里云 ECS（广州，1~2 台） | web + icap-api + agent-core + crawler-worker（境内侧）+ Redis | 业务主库 RDS PostgreSQL 16（含 PII） |
| 采集前置节点 | 阿里云 ECS（新加坡，1 台） | crawler-worker（境外渠道采集与 Agent 初审） | 仅落 SG OSS（原始件/截图），PII 不回传 |

跨节点只经两种通道：OSS 跨区域复制（批量，去程 `tasks/`、回程 `results|meta|shots/`）与 HTTPS 实时回调。两者都受 §11 的出境字段白名单约束。

---

## 3. 模块编号体系（V2.0）

### 3.1 编号规则

| 层级 | 形式 | 规则 | 出现位置 |
| --- | --- | --- | --- |
| 一级模块 | `M1` … `M11` | 等于应用左侧一级导航的**排列顺序**，连续无跳号；顺序变更即重新编号 | 一级导航、本文档章节、思维导图分支 |
| 二级页面 | `M<模块>-<页面>` 两位数补零 | 等于该模块二级导航的排列顺序 | 二级导航徽标、页面 `<h1>` 前缀、浏览器标签页标题、`PAGE_SPECS` 键 |
| 三级功能点 | `M<模块>-<页面>-<功能>` | 页面内功能点/板块的排列顺序 | 页内区块标题、spec 的 `features`、思维导图末级 |

11 个一级模块：**M1 今日工作台 / M2 市场询盘 / M3 销售转化 / M4 经营看板 / M5 信息管理 / M6 规则设置 / M7 知识库 / M8 外贸工具箱 / M9 系统设置 / M10 账户与安全 / M11 飞书集成**。

编号的**唯一事实源**是 `apps/web/src/nav/menu.ts` 中 `MENU: MenuModule[]` 的数组顺序：`MenuModule.code` 给出一级号，`MenuLeaf.code` 给出二级号，`Feature.code` 给出三级号。页面渲染、导航徽标、标题、库注释、数据字典、思维导图全部从该结构取值，不允许各处硬编码，因此不会漂移。

### 3.2 V1.4 → V2.0 对照

V1.4 的编号按"设计时的开发批次"排列，与最终导航顺序不一致（外贸工具箱曾编号 M11、系统设置 M8、账户与安全 M9、飞书集成 M10）。V2.0 改为**按导航顺序连续编号**，因此发生一次轮换：

| 模块 | V1.4 编号 | V2.0 编号 | 说明 |
| --- | --- | --- | --- |
| 今日工作台 | M1 | **M1** | 模块号不变；页内序号按导航顺序连续重排 |
| 市场询盘 | M2 | **M2** | 同上 |
| 销售转化 | M3 | **M3** | 模块号不变；页面重排为 漏斗→分派→背调→跟单→报价→寄样→赢单 |
| 经营看板 | M4 | **M4** | 独立一级模块（不在工作台之下） |
| 信息管理 | M5 | **M5** | 人员/客户主数据 |
| 规则设置 | M6 | **M6** | 业务口规则；新增 M6-08 风控设置、M6-09 境外审核规则 |
| 知识库 | M7 | **M7** | 唯一知识主数据 |
| 外贸工具箱 | **M11** | **M8** | 轮换：上移至知识库之后 |
| 系统设置 | **M8** | **M9** | 轮换：下移至工具箱之后；页内新增 M9-08/M9-09 |
| 账户与安全 | **M9** | **M10** | 轮换；登录防护与会话生命周期改归 M9-09 |
| 飞书集成 | **M10** | **M11** | 轮换至末位 |

模块内页面级的主要映射（影响路由与库注释的部分）：

| V1.4 页面编号/路由 | V2.0 页面编号/路由 | 备注 |
| --- | --- | --- |
| M3-01 背调（`/app/M3/diligence`） | M3-01 转化漏斗（路由保留 `/app/M3/diligence`） | 页面语义改为漏斗视图；URL 不改，避免历史链接与工作台跳转失效 |
| M3-03 背调（`/app/M3/diligence-detail`） | M3-03 背调 | 承接原"背调报告"语义 |
| M8-05 风控闸门 | **M6-08** 风控设置 | 业务口规则，归 M6 |
| M9-05 安全护栏 | **M9-05** 安全护栏（编号巧合一致） | 模块号由 M9→M9 是因为原 M8 系统设置整体变为 M9 |
| M11-03 临时密码直发 | **M11-03** 临时密码直发 | 同上 |
| M8-01 数据源配置 / M8-03 摆渡设置 | **M9-01** / **M9-02** | 系统设置整体平移 |

### 3.3 编号一致性落库与校验

- **落库**：`packages/db/migrations/0057_module_renumber_v2.sql` 完成五件事 —— ① 修正 `workbench_task_config.target_route` 中的旧路由；② 清除按旧路由持久化的 `icap_setting(key='permission.menu')`；③ 清除含旧路由的 `icap_setting(key='home.route_by_role')`；④ 用 20 条显式 `COMMENT ON TABLE/COLUMN/INDEX` 重写库内注释中的模块编号；⑤ 写入口径权威记录 `icap_setting(key='module.numbering')`（JSON，含 version / rule / modules 映射 / rotated_from）。
- **历史不回改**：migration 0001..0056、PRD V1.5、PDP V1.0、compliance 文档保留旧编号；可追溯性由本文档 §3.2 对照表承担。
- **校验器**（防漂移三道静态门，见 §16.2）：`v2_route_check.mjs`（菜单/路由/规格双向覆盖）、`code_refs_check.mjs`（源码中出现的每个 `Mx-yy` 都必须属于合法编号集合）、`dup_code_check.mjs`（无重复编号）。当前结果：非法编号 0、真实重复 0、越界路由 0。

---

## 4. 总体技术架构

### 4.1 工程结构（pnpm workspace + turbo，全 TypeScript）

```
icap/
├── apps/
│   ├── web/            @icap/web        React 18 + Vite 5 + antd 5 + @tanstack/react-query 前端 SPA
│   ├── icap-api/       @icap/api        NestJS 10 REST API（30 控制器 / 208 路由）
│   ├── agent-core/     @icap/agent-core Agent 运行时：意图→规划→授权→工具→产出 + 护栏 + 审计
│   └── crawler-worker/ @icap/crawler-worker 渠道采集适配器（IMAP / LinkedIn / Facebook / Instagram / WhatsApp / 官网表单 / 名片）
├── packages/
│   ├── domain/         @icap/domain     业务纯逻辑（19 个领域目录，无 IO、可 100% 单测）
│   ├── db/             @icap/db         手写 pg 迁移（0001..0057）+ 三套账号连接池 + 迁移执行器
│   └── contracts/      @icap/contracts  跨包类型契约
├── infra/              Dockerfile.{web,api,agent} / docker-compose.yml / nginx.conf / deploy.sh / rollback.sh
├── docs/               PRD / PDP / SDD / 合规 / 思维导图
├── scripts/            restart_icap.ps1 / run_api.cmd / run_web.cmd
├── .selftest/          探针与自检脚本（事实采集、回归校验、迁移复核）
└── turbo.json / pnpm-workspace.yaml / eslint.config.mjs / .env(.example)
```

依赖方向严格单向，杜绝环依赖：

```
web / icap-api / agent-core / crawler-worker  ──▶  @icap/domain  ──▶  @icap/contracts
                    │                                   ▲
                    └──────▶  @icap/db  ────────────────┘（domain 不引用 db）
```

`@icap/domain` 不 import `pg`、不 import `fs`、不读环境变量，因此业务判定可以完全脱离数据库与网络做单元测试；所有副作用（读写库、调外部 API、OSS/飞书）留在 apps 层。

### 4.2 运行分层

| 层 | 位置 | 职责 | 关键约束 |
| --- | --- | --- | --- |
| 呈现层 | `apps/web` | 导航、列表、弹窗、BI 图表；把接口数据渲染为中文界面 | 不写业务判定；页面结构由 `nav/menu.ts` + `nav/specs/*` 驱动 |
| 接口层 | `apps/icap-api/**/​*.controller.ts` | 路由、入参 zod 校验、能力点声明、HTTP 语义 | 控制器不含业务规则，只做编排 |
| 服务层 | `apps/icap-api/**/​*.service.ts` | 取数、事务、写库、调 domain 判定、发 outbox | 权限裁决与凭证查询在此完成 |
| 领域层 | `packages/domain/src/*` | 状态机、门控、阈值、授权判定、规则校验、掩码合并 | 纯函数，无 IO，禁裸时间常量 |
| 数据层 | `packages/db` + PostgreSQL 16 | 表/约束/触发器/索引、RLS 风格的 org 隔离、三账号权限 | 迁移即事实；列注释即数据字典 |
| 异步层 | Redis + BullMQ + `outbox_event` | 事务性事件外发、重试退避、DLQ、会话与限流 | 禁止"先写库后发消息"，必须同事务写 outbox |

HTTP 请求主链路：

```
浏览器 ──HTTP──▶ nginx ──▶ icap-api
   请求: auth-guard（会话校验/双超时） → permission.guard（capability + scope + 行上下文）
        → controller（zod 入参） → service（取数 + domain 判定 + 事务） → pg
   响应: 统一 JSON（{ data } / { error: { code, message(中文) } }），阶段门失败返回 409 + 中文原因
异步: service 同事务写 outbox_event → relay → BullMQ → crawler-worker / agent-core / feishu notify
```

### 4.3 技术栈清单

| 领域 | 选型 | 版本 |
| --- | --- | --- |
| 语言/运行时 | TypeScript / Node.js | TS 5.6.3，Node ≥ 20 |
| 包管理与任务编排 | pnpm workspace + turbo | pnpm 10.32.1，turbo 2.2.3 |
| 前端 | React 18.3.1、react-router-dom 6.26、antd 5.21、@tanstack/react-query 5.59、zustand 5、echarts 5.5、Vite 5.4 | 见 `apps/web/package.json` |
| 后端 | NestJS 10.4（common/core/platform-express）、zod 3.23、reflect-metadata、rxjs 7.8 | 见 `apps/icap-api/package.json` |
| 安全原语 | @node-rs/argon2 2.0（口令哈希）、bcryptjs 2.4（兼容位） | argon2 为实际使用 |
| 邮件采集 | imapflow 2.12、mailparser 3.15 | 用于邮箱渠道拉取与解析 |
| 数据库 | PostgreSQL 16 + pgvector（RDS），驱动 node-postgres | 49 表 / 715 列 / 35 外键 / 98 CHECK / 155 索引 / 37 触发器 |
| 缓存与队列 | Redis 7（appendonly）+ BullMQ | 会话、限流、幂等、异步任务 |
| 对象存储 | 阿里云 OSS（广州 + 新加坡，CRR 跨区域复制） | 附件、快照、摆渡载荷 |
| 质量 | ESLint 9 + typescript-eslint 8、Prettier 3.3、Vitest 2.1 | 含自定义规则 `icap/no-raw-time-constants` |
| 部署 | Docker Compose + nginx + deploy.sh / rollback.sh | 见 `infra/` |
| CI | GitHub Actions（`.github/workflows/ci.yml`） | lint → typecheck → build → test |

### 4.4 配置与环境

运行配置来自 `.env`（模板 `.env.example`，真实文件禁止入库）：组织隔离键 `ICAP_ORG_ID`；四套数据库连接串（`DATABASE_URL_OWNER` 迁移/DDL、`ICAP_DATABASE_URL` 业务运行、`ICAP_PROJECTION_URL` 投影器、`ICAP_OWNERSHIP_URL` 归属同步）；`REDIS_URL`；端口 `API_PORT=3001` / `AGENT_CORE_PORT=3002` / `WEB_PORT=5173`；飞书 `LARK_APP_ID`/`LARK_APP_SECRET`；OSS 双区域四元组；`LLM_BASE_URL`/`LLM_API_KEY`；密钥 `APP_ENCRYPTION_KEY`、`CONSENT_HMAC_KEY`。

纪律：数据源口令等敏感配置**明文不落库**，只存 KMS 引用；接口侧对敏感键**整键剥除不回显**（不是打星号），前端凭 `secretsSet` 显示"已录入，留空即不改"（统一由 `packages/domain/src/config/mask.ts` 实现，见 §8.7）。

---

## 5. 功能模块详细设计（M1..M11）

每个模块给出：定位、页面清单（编号 / 路由 / 标题 / 呈现形态）、三级功能点、实现落点（控制器、数据表、能力点）。路由统一为 `/app/<模块>/<页面 key>`。

呈现形态四类的含义：

| 形态 | 说明 | 代码位置 |
| --- | --- | --- |
| 工作台页 | 真实交互页，按身份分流，含待办队列与工具箱抽屉 | `apps/web/src/workbench/Workbench.tsx` |
| BI 页 | ECharts 图表页，只读 | `apps/web/src/pages/bi/*` |
| 专用页 | 有独立交互逻辑的页面（背调、跟单、报价、面板、权限矩阵等） | `apps/web/src/pages/*`、`pages/ops/*` |
| 规格页（OpsPage） | 由 `PAGE_SPECS[key]` 声明式驱动：列表 + 筛选 + 行操作 + 弹窗，无需单独写页面组件 | `apps/web/src/pages/ops/OpsPage.tsx` + `nav/specs/*` |

### 5.1 M1 今日工作台

**定位**：一线人员的唯一日常入口。三块工作台按身份分流，看待办、处理待办、异常升级；经理/主管在各自部门工作台内看下属升级与"待我处理"事项。

**页面**：

| 编号 | 路由 | 页面 | 形态 | 可见性 |
| --- | --- | --- | --- | --- |
| M1-01 | `/app/M1/today-marketing` | 市场工作台 | 工作台页 | 市场部门线 |
| M1-02 | `/app/M1/today-sales` | 销售工作台 | 工作台页 | 销售部门线 |
| M1-03 | `/app/M1/today-admin` | admin 工作台 | 工作台页 | `system_admin`（`sysOnly`） |

**三级功能点**：

- M1-01-01 待处理询盘：过滤 / 查重 / 分派三队列
- M1-01-02 数据拉取异常：手动重试 / 提交系统管理员
- M1-01-03 预警信息：首响 / 跟进超时
- M1-01-04 规则提示：市场部运营相关规则全量
- M1-01-05 今日新增询盘线索 + 手动刷新采集
- M1-01-06 提交上级：一线 → 运营主管 → 市场部经理
- M1-02-01 待处理询盘：本人及下属跟进队列
- M1-02-02 公海询盘单：列表可认领
- M1-02-03 预警信息：首响 / 跟进 / 阶段停滞超时
- M1-02-04 规则提示：销售部运营相关规则全量
- M1-02-05 今日新增派单（今日新增 / 待处理切换）
- M1-02-06 提交上级 + 背调/出站异常提交系统管理员
- M1-03-01 待处理任务：部门人员提交的问题（升级工单）
- M1-03-02 系统运行异常：采集/出站失败、摆渡死信与通道告警
- M1-03-03 系统运行统计数据图表

**实现落点**：

- 接口：`GET /workbench/today`（聚合当日待办）、`GET /workbench/stream`（SSE 增量）、`POST /workbench/escalate`（升级）、`POST /workbench/collect`（手动拉取）、`POST /workbench/retry/:refId`、`POST /workbench/source/:id/health`
- 表：`review_queue`（统一人工处理队列，三视角共用）、`workbench_task_config`（待办种类）、`inquiry`、`funnel_event`、`escalation` 语义由 `review_queue` 承担、`agent_audit_event`
- 能力点：`workbench:view`（scope 含 self/team/department/company）、`escalation:create`、`inquiry:ingest`、`collection:retry`、`source:health`
- **待办种类不写死在前端**：由 M9-04 `workbench_task_config` 在线维护（`task_code` / `task_name` / `category` / `source_kind` / `handler_roles` / `target_route` / `action_key` / `enabled`），前端 `workbench/queueTargets.ts` 据 `target_route` 生成跳转；当前 8 条启用 + 1 条停用。
- 超时预警数据来自 §6.4 的阶段超时扫描；`admin 工作台`的系统异常项来自 `ferry_task` 死信（DLQ）、`feishu_event` 失败、`collection_source` 健康态。

### 5.2 M2 市场询盘

**定位**：全渠道询盘进入系统的唯一入口，承担采集、三道关（过滤/识别/查重）、ABCD 分级、采集台账与数据源管理。

| 编号 | 路由 | 页面 | 形态 |
| --- | --- | --- | --- |
| M2-01 | `/app/M2/list` | 有效询盘列表 | 规格页（OpsPage） |
| M2-02 | `/app/M2/ledger` | 采集台账 | 规格页 |
| M2-03 | `/app/M2/sources` | 采集数据源 | 规格页 |

**功能点**：M2-01-01 全渠道信息采集（自动/手动）；M2-01-02 过滤-识别-查重三道关（AI）；M2-01-03 等待人工处理询盘；M2-01-04 新客户画像与询盘结构化；M2-01-05 8 级漏斗跟踪与预警；M2-01-06 分级人工复核闭环；M2-01-07 联系方式验证状态；M2-02-01 手动新增询盘（过三道关）/ 主动拉取渠道；M2-02-02 台账主要字段与改判；M2-03-01 数据源选择（参与采集开关/自动采集间隔）与运行状态。

**实现落点**：

- 接口：`POST /triplegate/process/:rawId`、`POST /triplegate/manual`、`POST /triplegate/raw/:rawId/adjudicate`（人工改判）、`POST /triplegate/raw/:rawId/to-manual`、`GET /triplegate/inquiries`；`POST /ingest/webhook/:channel`、`/ingest/manual`、`/ingest/pull/:channel`、`/ingest/card/parse`、`/ingest/card/ingest`、`GET /ingest/raw(/:id)`、`/ingest/sources` 及其注册/健康/计划维护；`GET /inquiries` 系列列表接口
- 表：`inquiry_raw`（采集台账，**仅追加**）、`inquiry`（有效询盘主对象）、`contact`、`customer`、`collection_source`、`funnel_event`
- 能力点：`inquiry:view`、`inquiry:qualify`、`inquiry:ingest`、`inquiry:edit`、`source:health`、`channel:edit`、`channel:plan`
- 关键纪律：原始件只在 `inquiry_raw` 留痕（`icap_app` 仅 SELECT/INSERT，触发器 `trg_inquiry_raw_append_only` 拒绝 UPDATE/DELETE），三道关后**可改的结论落在 `inquiry`**；人工改判写 `adjudicate` 接口并留 `trace_id`，不静默合并疑似重复（走 review 队列）。

### 5.3 M3 销售转化

**定位**：漏斗执行的主体模块，页面顺序即业务顺序：转化漏斗 → 分派 → 背调 → 跟单 → 报价 → 寄样 → 赢单。

| 编号 | 路由 | 页面 | 形态 |
| --- | --- | --- | --- |
| M3-01 | `/app/M3/diligence` | 转化漏斗 | 专用页 `DiligencePage.tsx` |
| M3-02 | `/app/M3/assign-sea` | 分派 | 规格页 |
| M3-03 | `/app/M3/diligence-detail` | 背调 | 专用页（背调报告与审核状态机） |
| M3-04 | `/app/M3/followup` | 跟单 | 专用页 `FollowupPage.tsx` |
| M3-05 | `/app/M3/quotation` | 报价 | 规格页 |
| M3-06 | `/app/M3/sample` | 寄样 | 规格页 |
| M3-07 | `/app/M3/won` | 赢单 | 规格页 |

**功能点**：M3-01-01 分渠道客户快速背调；M3-01-02 合规筛查（制裁/管制/高风险国）；M3-01-03 触发与红线（风控）；M3-01-04 存量复检（规划中）；M3-02-01 智能分派/改派/释放回公海；M3-02-02 公海队列与超时回收扫描；M3-03-01 背调报告（证据链·审核状态机）；M3-04-01~03 首响/二次跟进/三次跟进（AI 草稿-审核-发送）；M3-04-04 跟进标准流程引擎（72 小时/1 周/2 周/1 月）（规划中）；M3-04-05 通道合规与防封号（SPF/DKIM/DMARC）；M3-04-06 沟通质检（规划中）；M3-05-01 结构化报价单（要素校验/版本链/核价脱敏）；M3-05-02 PI/合同（一期人工上传归档）（规划中）；M3-05-03 审批流（折扣/金额/付款风险三维门禁）；M3-05-04 成本构成与税则校验；M3-05-05 会签节点（财务必签·产品非标加签）；M3-06-01 样品登记（说明 + 凭证上传/查看）；M3-06-02 样品费用政策矩阵（规划中）；M3-06-03 样品物流跟踪（规划中）；M3-07-01 赢单（凭证齐备·主管及以上确认）；M3-07-02 丢单（原因码·主管复核·可唤醒）；M3-07-03 赢单率/停滞预警。

**实现落点**：

- 接口：`POST /assign/inquiry/:id`、`/assign/manual/:id`、`GET /assign/candidates`、`POST /assign/claim/:id`、`/assign/reassign/:id`、`/assign/release/:id`、`/assign/return/:id`、`GET /assign/public`、`POST /assign/recycle-sweep`；`POST /diligence/run`、`/diligence/gate`、`GET /diligence/pending|reports|by-inquiry/:id|:id`、`POST /diligence/:id/review`；`POST/GET /followup/*`（草稿、回执、撰写、预览、待处理、审定、发送、例外、许可）；`POST/GET /quotation/*`（创建、提交、批准、驳回、会签决策、修订、成本）；`POST/GET /sample*`、`GET /sample/:id/voucher`；`POST /funnel/event/:inquiryId`、`GET /funnel/events/:inquiryId`、`POST /funnel/reconcile`、`/funnel/reproject/:inquiryId`；`POST /system/won-confirm`
- 表：`inquiry`、`funnel_event`、`ownership`、`assign_rule`、`assign_profile`、`background_report`、`inquiry_draft`、`consent_record`、`send_exception`、`quotation`、`approval_node`、`sample_record`、`risk_gate_config`、`knowledge_reference`
- 能力点：`funnel:advance`、`funnel:reconcile`、`assign:execute`、`ownership:claim`、`ownership:manage`、`publicsea:manage`、`diligence:run/view/review`、`background:view`、`draft:create/view/approve/approve_commit/send/exception`、`message:send`、`consent:manage`、`quotation:create/submit/approve/view`、`countersign:decide`、`sample:manage/view`、`won:confirm`、`review:handle/approve`
- 关键纪律：**各阶段工作分别落在对应二级页面行内跳转执行**，漏斗页不代替执行；背调未"确认可开发"不得主动触达（触达门，§6.3）；AI 草稿 100% 人工审定后方可发送，承诺类（`tier=commit`）须主管及以上且只能引用已验证知识；赢单必须由严格上级或授权代确认人确认，不得自确认。

### 5.4 M4 经营看板

**定位**：独立一级模块的只读 BI 层（不在今日工作台下），按需求 9.1 口径提供总览、漏斗、运营、销售、洞察与预警。

| 编号 | 路由 | 页面 | 形态 |
| --- | --- | --- | --- |
| M4-01 | `/app/M4/overview` | 经营总览 | BI 页 |
| M4-02 | `/app/M4/funnel` | 漏斗统计 | BI 页 |
| M4-03 | `/app/M4/operations` | 运营统计 | BI 页 |
| M4-04 | `/app/M4/sales` | 销售统计 | BI 页 |
| M4-05 | `/app/M4/insight` | 市场洞察 | BI 页（智能体，规划中） |
| M4-06 | `/app/M4/advisory` | 预警与建议 | 规格页 |

**功能点**：M4-01-01 经营总览图表化关键指标；M4-02-01 询盘线索漏斗各阶段统计图表；M4-03-01 主要市场运营数据统计图表；M4-04-01 主要销售业务数据统计图表；M4-05-01 市场洞察（智能体）（规划中）；M4-05-02 自动经营报告（规划中）；M4-06-01 预警与建议（智能体）。

**实现落点**：

- 接口：`GET /analytics/overview|funnel|channels|people|sales|recon`、`POST /analytics/refresh`；`GET /advisory`、`POST /advisory/generate|:id/adopt|:id/dismiss`
- 表：`mv_funnel_stage`（物化视图，派生聚合）、`inquiry`、`funnel_event`、`advisory`、`review_queue`；`recon` 对账口径比对 `funnel_event` 折叠结果与 `inquiry` 投影列
- 能力点：`analytics:view`（部分角色 deny，见 §8.2）、`analytics:refresh`（仅 `system_admin`）、`advisory:view`、`advisory:decide`、`dashboard:view`
- 关键纪律：BI **不承载业务操作**；`advisory` 是"建议卡"，规则扫描生成，**人工采纳后才执行**改派/回收/入队等动作，未采纳不产生任何业务动作；看板刷新延迟不超过 5 分钟（由 `mv_funnel_stage` + `POST /analytics/refresh` 控制）。

### 5.5 M5 信息管理

**定位**：人员主数据与客户主数据管理（含客户 360° 行内视图）。

| 编号 | 路由 | 页面 | 形态 |
| --- | --- | --- | --- |
| M5-01 | `/app/M5/marketing-staff` | 市场部人员 | 规格页 |
| M5-02 | `/app/M5/sales-staff` | 销售部人员 | 规格页 |
| M5-03 | `/app/M5/customers` | 客户信息 | 规格页（含 360°/时间线） |

**功能点**：M5-01-01 市场部人员管理；M5-02-01 销售部人员管理；M5-03-01 客户信息管理；M5-03-02 客户黑名单（行内**一颗「拉黑/解除」按钮**：文字与配色不随状态变，只按当前状态弹不同表单——未拉黑/已解除弹「拉黑原因」写 `PATCH /customer/:id/blacklist`，已拉黑弹「解除原因」写 `/customer/:id/unblacklist`；列表「黑名单」列只标已拉黑/已解除，从未拉黑不写字而显示空值破折号，可按状态筛选）；M5-03-03 客户入册闸门（迁移 0068）：台账只收「背调通过」的客户——`diligence.review` 改判为「通过 / 红线人工放行」时自动入册（`admitted_source=diligence`），人工新增/批量导入落库即入册（`manual`/`import`）；询盘过三道关只建「查重锚点」（已识别但未入册），列表默认不列，需将「入册状态」筛选为「待背调确认」才可见。

**实现落点**：

- 接口：`GET /identity/users|persons`、`POST /identity/persons/:personId/enroll`、`POST /identity/users`、`PATCH /identity/users/:id`、`DELETE /identity/users/:id`、`PATCH /identity/users/:id/status`、`GET /identity/users/:id/stats`；`POST /customer/import|create`、`GET /customer/list|:id/detail|:id/timeline`、`PATCH /customer/:id`、`PATCH /customer/:id/blacklist|:id/unblacklist`、`DELETE /customer/:id`、`POST /customer/merge`
- 表：`icap_user`、`icap_user_role`、`icap_user_closure`、`person`、`department`、`customer`、`contact`、`ownership`、`inquiry`
- 能力点：`identity:user:view/manage`、`identity:stats:view`、`customer:view/import/merge/blacklist`、`data:import`
- 关键纪律：`person` / `department` 是**人事行政只读源**（应用账号仅 SELECT），ICAP 自建 `icap_user` 作为认证、状态与汇报层级的唯一落点，经 `person_id` 只读引用 `person`；受托确认人自 0063 起不在身份页维护，改由 M6-10「审批与委托规则」台账的 won.confirm 委托行登记联动写回 `icap_user.delegated_confirmer_id`（该列退役为派生快照）；客户归属的**权威源在 `ownership`**，`customer.owner_ref` 与 `inquiry.owner_person_id` 均为只读投影；客户合并用指针不物理删除；客户黑名单（自 0065）为**客户级硬口径**：`blacklist_state` ∈ `blacklisted|released`（NULL=从未拉黑），拉黑与解除都必须填原因并写 `agent_audit_event`（`tool_id='customer:blacklist'`），已拉黑客户的新询盘一律在①过滤关拦为废单（见 M6-01-03），但只拦新件——存量询盘、归属、报价与跟进一律不回改。

### 5.6 M6 规则设置

**定位**：业务口规则中心——只回答"业务怎么判、怎么流转"：阈值、口径、名单、节奏、日历。实施人为市场部经理/销售部经理，变更审核与会签归治理层。

| 编号 | 路由 | 页面 | 形态 |
| --- | --- | --- | --- |
| M6-01 | `/app/M6/collection` | 采集过滤规则 | 专用面板 `FilterRulesPanel.tsx` |
| M6-02 | `/app/M6/dedup` | 查重归一规则 | 专用面板 `DedupRulesPanel.tsx` |
| M6-03 | `/app/M6/diligence-rule` | 背调规则（通过与不通过判定门槛 + 判定纪律；原分渠道背调方案已下线，迁至 M3 发起背调表单逐单选择 plan/dataSources/redlineList） | 专用面板 `DiligenceRulesPanel.tsx` |
| M6-04 | `/app/M6/assign-rule` | 分派规则 | 专用面板 `AssignRulesPanel.tsx` |
| M6-05 | `/app/M6/sla-rule` | 超时规则 | 规格页 |
| M6-06 | `/app/M6/lead-level` | 线索等级规则（导航插在 M6-02 与 M6-03 之间，编号复用退役空号） | 专用面板 `LeadLevelRulesPanel.tsx` |
| M6-07 | `/app/M6/calendar` | 工作日历 | 规格页 |
| M6-08 | `/app/M6/risk` | 风控设置 | 规格页（含 `RiskGateItemModal`） |
| M6-09 | `/app/M6/agent-rule` | 境外审核规则 | 规格页 |
| M6-10 | `/app/M6/approval-delegation` | 审批与委托规则 | 规格页（添加审批/委托事项弹窗 + 三段台账列表，行内详情/修改） |

**功能点**：M6-01-01 询盘采集过滤规则（四类特征阈值可配置；**不含采集节奏**，全局 `maxRateRps` 已于 0066 移除）；M6-01-02 销售地区过滤（剔除国家命中→①过滤关拦截入废单可申诉；目标清单非空且国别不符→放行但转人工复核 `region_review`；清单为空不参与判定）；M6-01-03 拉黑客户过滤（M5-03 拉黑后的硬口径，不参与 M6-01 配置、不可关闭）；M6-02-01 身份归一/查重规则（可配置）；M6-03-01 背调规则（分渠道配置 + 通过判定门槛）；M6-04-01 分派规则（智能匹配与兜底）；M6-04-02 询盘公私海规则（保护期/上限/回收）；M6-04-03 定向规则（按地域/产品线/语种/渠道命中，可固定目标人、限定小组、设**资深组别门槛**（`assign_rule.min_seniority` 1~5，NULL=不限）；仅销售部经理及其上级（总经理/老板/系统管理员）可在线维护，市场部经理只读）；M6-05-01 转化阶段超时规则；M6-06-01 线索等级规则（三道关②识别的询盘分级五维权重 + ABCD 分级阈值标准，可配置，存 `icap_setting(key='lead.level.rule')`，保存即生效并被分级链实时读取；导航位置插在 M6-02 与 M6-03 之间，编号复用退役的 M6-06 空号）；M6-07-01 工作日历与 SLA 计时口径；M6-08-01 风控设置（阈值列表 + 审批变更 + 动作授权试算）；M6-09-01 境外审核规则（规则项 + 变更申请审核会签）；M6-10-01 审批与委托事项台账（唯一执行规则定义入口，0072：内置 15 项审批/会签行各持结构化 `{when,then}` 定义（`then` 取自固定动作枚举），手工新建必须绑定尚未占用的执行点（纯说明行已退役）；所有事项均可委托、事项不写死，未设委托的行委托状态显示「—」；全员可见，部门经理及以上可添加/修改）。

**实现落点**：

- 接口：`GET/PATCH /rules/assign`、`PATCH /rules/assign/directed`（定向规则整份保存，`rule:edit` + 销售部经理及上级）、`/rules/dedup`、`/rules/lead-level`（GET 回显 / PATCH 保存，M6-06 线索等级规则，`rule:view`/`rule:edit`）、`GET /rules/stage-timeout`、`PATCH /rules/stage-timeout/:stage`；`GET/POST /compliance/rules/*`（collection、diligence、diligence-verdict、sg-agent-review 及 propose）、`GET/POST /compliance/rule-changes(/:id/review|/:id/countersign)`；`GET /delegations`（原 M6-06「事件委托」已退役并入 M6-10，旧表归档只读，写端点已下线）；`GET /approval`、`GET /approval/options`、`GET /approval/enforcer-candidates`、`GET /approval/:id`（M6-10，登录态即可读、不挂能力点——全员可见；enforcer-candidates 列出全部已接线执行点（带中文名 + `kind`，已被内置行占用者标注「已内置」）供新建下拉绑定；前端按「事项类型」kind 联动过滤（审批 10 / 会签 5 分开列，不同时展示）），`POST /approval`、`PATCH /approval/:id`（M6-10，`rule:edit`——部门经理及以上可改；非委托新建必须带 `enforcerKey`（未绑 400、已占用 409、与所选事项类型 kind 不一致 400），内置行 `rulesJson` 经 `normalizeEnforcerDefinition` 校验并落为结构化 `{when,then}`（旧扁平形状向后兼容），写留 `agent_audit_event`）；`GET/POST/DELETE /calendar*`、`GET/PATCH /calendar/week-rule`；`GET/POST /guardrail/risk-gate*`、`/guardrail/risk-gate/change/:id/approve|reject`
- 表：`compliance_rule`（M6-01/03 载体，jsonb + active + 版本）、`assign_rule`、`assign_profile`、`risk_gate_config`、`rule_change_request`、`event_delegation`（原 M6-06 载体，0071 起存量已并入 `approval_item` 台账委托行、退役归档只读；旧表 `send_exception` 同样退役）、`approval_item`（M6-10 载体，0070：单表三段式台账 审批/会签/委托，内置 15 行种子，委托行锚定事项自动命名；0071：新增 `enforcer_key`/`rules`/`mandatory`/`ref_type`/`ref_id` 列，成为审批规则与委托事项的唯一定义入口，执行链实时读取；0072：将 15 内置行 `rules` 重构为结构化 `{when,then}` 并回填，新增 `chk_ai_rules_shape`（rules 必为对象且 when 对象/then ∈ 9 动作枚举）与 `chk_ai_bind_enforcer`（非委托行必须带 enforcer_key，纯说明行退役）两条 CHECK，成为唯一执行规则定义入口）、`work_calendar`、`agent_policy`
- 能力点：`rule:view/edit/approve`、`delegation:view/manage`、`calendar:view/edit`、`risk_gate:view/edit`、`agent_policy:edit`、`channel:edit`、`setting:edit`
- 规则治理总则（四条）：**规则即 prompt**（同一份配置既驱动 AI 判定也驱动人工口径）、**版本化**（修订生成新版本，不覆盖已生效版本）、**可试算**（新规则先在测试集上跑一遍看命中）、**留痕可回放**（每次变更走 `rule_change_request`：申请人 → 审核（不得自审）→ 会签（不得与审核同人）→ 生效写回 `compliance_rule`）。
- **本页只定规则/定流程/定凭证，业务执行不回本页**：例如 M6-05 只定义各阶段时限，超时后的实际动作在 M1/M3/M4 发生；M6-08 只定义风控阈值与动作授权，报价校验在 M3-05 执行。
- 合规强制项（`authorizedAccountsOnly`、`honorPlatformTerms`、`dataMinimization`）由 domain 校验把关，**UI 与接口均不可关闭**；制裁/出口管制/高风险国命中红线时不得判"通过"。
- **采集节奏只有一个入口**：频率/间隔的定义在数据源侧 `collection_source.config.pullIntervalMin`（每渠道独立，由 `IngestScheduler` / `FerryScheduler` 消费，M2-03 业务侧与 M9-01 配置侧均按此编辑）；M6-01 不再提供全局 `maxRateRps` 开关（与逐渠道口径重复且无执行点，0066 退役），不得重新添回。

### 5.7 M7 知识库

**定位**：全平台唯一知识主数据。证据分级 + 检索门控 + 引用溯源，未经验证的知识 AI 不得引用。

| 编号 | 路由 | 页面 | 功能点 |
| --- | --- | --- | --- |
| M7-01 | `/app/M7/entries` | 知识条目 | M7-01-01 知识条目管理（一期） |
| M7-02 | `/app/M7/evidence` | 证据分级验证 | M7-02-01 证据分级与验证（一期） |
| M7-03 | `/app/M7/rag` | 知识检索 | M7-03-01 知识检索服务（一期） |
| M7-04 | `/app/M7/maintenance` | 维护与时效 | M7-04-01 维护与时效（一期/二期） |

**实现落点**：接口 `POST /knowledge/entries`、`PATCH /knowledge/entries/:id`、`GET /knowledge/entries(/pending|:id)`、`POST /knowledge/entries/:id/verify`、`POST /knowledge/search`；表 `knowledge_entry`、`knowledge_verification`、`knowledge_reference`；能力点 `knowledge:view/edit/submit/verify`。

关键纪律：多语言 + 结构化字段 + **字段级来源时间戳** + 附件 + **版本链（修订不覆盖已批准）**；DB CHECK 保证"无验证人不得置 verified"；M3 的商品库/模板库**只引用不复制**；每次检索或写进草稿/报价都在 `knowledge_reference` 留痕，可回溯到条目版本与当时的证据等级。

### 5.8 M8 外贸工具箱

**定位**：外贸业务常用工具，**只读计算与文本安全检测**——结果只回填草稿或仅展示，不写业务库、不改单据。

| 编号 | 路由 | 页面 | 功能点 |
| --- | --- | --- | --- |
| M8-01 | `/app/M8/first-response` | 首响 SLA 倒计时 | M8-01-01 |
| M8-02 | `/app/M8/won-checklist` | 赢单凭证清单 | M8-02-01 |
| M8-03 | `/app/M8/quotation-diff` | 报价版本对比 | M8-03-01 |
| M8-04 | `/app/M8/lead-time` | 交期试算表 | M8-04-01 |
| M8-05 | `/app/M8/container` | CBM 与柜型估算 | M8-05-01 |
| M8-06 | `/app/M8/inbound-scan` | 入站注入安全检测 | M8-06-01 |
| M8-07 | `/app/M8/outbound-scan` | 出境数据防泄漏扫描 | M8-07-01 |
| M8-08 | `/app/M8/local-time` | 客户当地时间与作息 | M8-08-01（规划中） |
| M8-09 | `/app/M8/incoterms` | 贸易术语换算 | M8-09-01 只换算不核价（规划中） |
| M8-10 | `/app/M8/margin` | 毛利反推 | M8-10-01 标注成本快照时间戳（规划中） |

**实现落点**：接口 `POST /toolbox/first-response|won-checklist|quotation-diff|lead-time|container|inbound-scan|outbound-scan`；能力点 `workbench:view`、`won:confirm`、`quotation:view`、`guardrail:scan`；纯逻辑在 `packages/domain/src/toolbox`、`security/injection.ts`、`security/dlp.ts`。

安全检测的两个方向：入站（客户来件/网页表单进入 AI 前做提示注入检测，命中即隔离并留审计）、出境（摆渡前做 DLP 扫描，白名单外字段一律阻断）。工具箱页**永不改变单据状态**，M8-02 的清单结果只告诉用户还缺哪张凭证。

### 5.9 M9 系统设置

**定位**：运维口——只回答"软件怎么连、谁能看、怎么跑"。实施人为系统管理员，所有变更写审计。

| 编号 | 路由 | 页面 | 功能点 |
| --- | --- | --- | --- |
| M9-01 | `/app/M9/sources` | 数据源配置 | M9-01-01 询盘数据源配置 |
| M9-02 | `/app/M9/ferry` | 数据摆渡设置 | M9-02-01 数据摆渡设置 |
| M9-03 | `/app/M9/permission` | 权限设置 | M9-03-01 权限设置（角色 × 能力 × 数据范围） |
| M9-04 | `/app/M9/workbench-task` | 工作台任务定义 | M9-04-01 待办种类可维护 |
| M9-05 | `/app/M9/guardrail` | 安全护栏 | M9-05-01 策略列表 + 快照审批回滚 + 熔断 |
| M9-06 | `/app/M9/dbcheck` | 数据库自检 | M9-06-01 逐项列表 + 仅问题项 + 处理入口 + 导出报告 |
| M9-07 | `/app/M9/compliance` | 跨境合规门禁 | M9-07-01 三要素联签 + 出境字段清单 |
| M9-08 | `/app/M9/home-jump` | 角色化跳转首页 | M9-08-01 登录成功按角色跳首页（可逐角色配置） |
| M9-09 | `/app/M9/session` | 登录防护与会话 | M9-09-01 心跳检测/在线判定窗口（二次因子待二期） |

**实现落点**：

- 接口：`GET /system/settings`；`GET/PUT /system/permission(/capabilities|/menu)`、`POST /system/permission/reset`；`GET/POST/PATCH/DELETE /system/workbench-tasks(/:id)`；`GET/PATCH /ferry/channel`、`POST /ferry/enqueue|collect/:sourceId|probe/:sourceId|claim|heartbeat|callback|dlq/:id/requeue`、`GET /ferry/tasks|dlq|stats`；`POST /guardrail/authorize|policies|circuit-breaker|snapshot`、`GET /guardrail/policies|snapshots|risk-gate`、`POST /guardrail/snapshot/:id/approve|rollback`、`GET /guardrail/audit/export`；`GET /dbcheck*`；`GET /compliance/gate(/items)`、`POST /compliance/gate/attest`、`GET /compliance/export-manifest(/rows)`；`GET/PATCH /identity/presence-config`、`GET /identity/home-routes(/options)`、`PATCH /identity/home-routes/:role`
- 表：`collection_source`、`icap_setting`（含 `ferry.channel`、`permission.menu`、`home.route_by_role`、`module.numbering`、口令与登录护栏策略）、`ferry_task`、`icap_role`、`icap_role_permission`、`icap_role_permission_default`、`workbench_task_config`、`agent_policy`、`agent_audit_event`、`data_snapshot`、`compliance_gate`、`icap_session`、`icap_verify_challenge`
- 能力点：`setting:edit`、`role:edit`、`user:edit`、`ferry:manage/callback`、`guardrail:edit/scan`、`snapshot:rollback`、`circuit_breaker:engage`、`audit:view/export`、`dbcheck:view`、`compliance:manage`、`password:reset`
- 关键纪律：权限矩阵以数据库 `icap_role_permission` 为**后端唯一权威**（前端 `nav/permMatrix.ts` 只用于呈现与预演）；"恢复默认设置"从 `icap_role_permission_default` 安装期冻结的基线整体回退；摆渡通道配置存 `icap_setting(key='ferry.channel')`（org 级单行，36 字段），不存 `collection_source`；破坏性批量操作必须先前镜像快照、超阈值须审批、支持整轮回滚。

### 5.10 M10 账户与安全

**定位**：本人自助的账户安全页（登录防护与会话生命周期已归 M9-09）。

| 编号 | 路由 | 页面 | 功能点 |
| --- | --- | --- | --- |
| M10-01 | `/app/M10/username` | 修改登录名 | M10-01-01 修改登录名（校验当前密码） |
| M10-02 | `/app/M10/change-password` | 密码修改 | M10-02-01 旧密码 + 两次新密码 + 弱口令提示 + 飞书通知 |

**实现落点**：接口 `POST /auth/change-username`、`/auth/change-password`（另有 `/auth/login|logout|me|forgot-password`）；表 `icap_user`、`icap_password_history`、`icap_password_reset`、`icap_session`；口令哈希用 argon2；历史口令禁止复用最近 5 条（策略键 `password.policy.rejectRecentHistory`）；改密成功后经飞书私聊通知本人。

### 5.11 M11 飞书集成

**定位**：企业协作通道集成。护栏：**飞书 = 渠道非事实源**，写动作一律回 ICAP 鉴权；出站仅摘要 + 回链，客户 PII 全文不出域。

| 编号 | 路由 | 页面 | 功能点 |
| --- | --- | --- | --- |
| M11-01 | `/app/M11/identity` | 应用与身份映射 | M11-01-01 企业自建应用与身份映射（一期） |
| M11-02 | `/app/M11/notify` | 出站通知 | M11-02-01 出站通知（一期） |
| M11-03 | `/app/M11/temp-password` | 临时密码直发 | M11-03-01 管理员/上级重置直发 |
| M11-04 | `/app/M11/oauth` | 扫码登录 | M11-04-01 扫码/免登（统一身份，二期）（规划中） |

**实现落点**：接口 `POST /feishu/bind`、`/feishu/notify/user|group`、`POST/GET /feishu/events`、`POST /feishu/password/reset`、`POST /feishu/verify/issue|verify`；表 `feishu_event`、`icap_user`（飞书身份映射）、`icap_password_reset`、`icap_verify_challenge`；能力点 `feishu:bind`、`notify:send`、`notify:log:view`、`password:reset`。

留痕纪律：`feishu_event` 出站/入站均记账，**只存脱敏摘要与回链**，不含客户 PII 全文与明文口令；`dedupe_key` 保证事件幂等；一次性验证码仅存哈希、短 TTL、单次消费、限尝试次数。

## 6. 核心业务流程与状态机

### 6.1 采集与三道关（M2-01-02）

任何进入平台的原始件（自动采集、手动录入、展会名片、飞书转发）先落 `inquiry_raw`（仅追加），再过三道关，结论写 `inquiry`。

```
原始件 → ① 过滤（噪声/套价/货代/钓鱼）→ ② 识别（要素抽取 + 采购阶段 + ABCD 分级）→ ③ 查重（身份归一 + 去重）
            │                              │                                        │
        高危 ≥ reject                  抽取置信 < review 或要素 < 2            疑似 / 命中他人私海
            ↓                              ↓                                        ↓
        rejected（废单，可申诉）        review（转人工队列）                    review（不静默合并）
                                                    全部通过 → accepted（进有效询盘列表 + 画像）
```

纯逻辑位于 `packages/domain/src/inquiry/triplegate.ts`（`runTripgate`）+ `scoring.ts`（五维打分定级）+ `dedup.ts` / `dedup-rule.ts`（阈值与自动合并开关，规则可配）+ `packages/domain/src/compliance/country.ts`（国别归一与信号采集，M6-01-02 销售地区判定依据）。默认阈值：过滤拦截 `reject=0.85`、存疑 `review=0.5`；识别复核阈值 `0.6`；查重阈值为领域默认且可在 M6-02 覆盖。每关输出置信度 + 中文理由，总决策返回 `disposition` ∈ `rejected|review|accepted` 与 `traceId`（串联全链路留痕）。①过滤关判定次序为「拉黑 → 剔除国 → 噪声 reject → 噪声 review → 非目标国 → clean」；拉黑命中只认强键精确相等（`dedup_key_hash` 相等、联系人邮箱归一后相等、公司名 `normalizeCompanyName` 归一后相等），**不拿 `scoreIdentitySimilarity` 的模糊相似结果拦人**（误杀代价高于误放），命中即 `category='blacklisted'`、置信度 1、不建客户而 `inquiry_raw` 仍留痕；国别只认结构化线索（显式国别字段、正文带标签写法 `Country:/国家：/Ship to:/Destination:`、邮箱 ccTLD 兜底），**不扫正文自由提及**，无线索时不判定也不拦截（无证据不判）。

### 6.2 8 级漏斗状态机与阶段跃迁凭证门（M3 / M2-01-05）

**主链**：S1 询盘采集 → S2 询盘审核 → S3 线索分派 → S4 背调 → S5 商机跟进 → S6 报价 → S7 寄样 → S8 赢单；`lost` 为终态（不是阶段）。S5 内含三档子阶段：S5-1 首响 → S5-2 二次跟进 → S5-3 三次跟进。

| 跃迁类型 | 允许边 | 判定函数 |
| --- | --- | --- |
| 逐级推进 advance | 仅相邻 +1 | `classifyTransition` |
| 跳级 jump | 仅 `S6→S8`、`S5→S8` | 同上（显式白名单） |
| 回退 regress | 仅 `S6→S5`（落入 S5-3）、`S7→S6` | 同上 |
| 退单 return | 仅 `S4~S7 → S3`，且必须由退单动作写入（普通推进接口不可借此跳回） | `classifyReturn` |
| 子阶段推进 | 仅相邻 S5-1→2→3（不跳档不回退）；进 S5 时只可落 S5-1/S5-2（自 S6 回退例外，只落 S5-3） | `classifySubTransition` / `isSubStageEntryAllowed` |
| 丢单 lost | S1~S7 自动或人工均可；S8 仅限销售人员手动（成交前一刻丢单），自动一律拒 | `isTerminalLost` |
| 复活 revive | 丢单可唤醒（人工） | 事件写入 |

**阶段不可直写**：`funnel_event` 是阶段状态的**唯一事实源**（事件溯源，仅追加，UPDATE/DELETE 被 `deny_audit_mutation` 触发器拒绝，授权仅 SELECT+INSERT；纠正只能追加补偿事件）；`inquiry.funnel_stage` / `stage_entered_at` 是由事件折叠出的**只读投影**（`foldProjection`，无事件回落 S1）。对账用 `validateEventChain` 重放整条事件流（首条应为 S1 入库，其后每条 `from` = 上一条 `to`），发现不连贯即告警；`POST /funnel/reconcile` / `POST /funnel/reproject/:inquiryId` **修投影不修事实**。历史事件允许无子阶段字段（阶段体系调整前写入），避免旧链被判非法。

**阶段跃迁前置门**（`packages/domain/src/funnel/stage-gate.ts`，只校前进边，回退/退单/丢单不设门）：

| 前进边 | 要求凭证 | 凭证事实来源 |
| --- | --- | --- |
| S3→S4 | 无（进入背调本身就是取证动作） | — |
| S4→S5 | 背调已出结论 + 首响已实际发出 | `background_report.review_status ∈ approved/overridden`；`inquiry_draft: kind=first_response` 且 `sent_at` 非空 |
| S5→S6 | 报价单已批准 | `quotation` 存在 `approved` 版本 |
| S6→S7 | 寄样已登记 | `sample_record` 存在 |
| S7→S8 / S6→S8 | 报价单已批准 | 同上 |
| S5→S8（跳级） | 首响已发出 + 报价已批准 | 跳级不走寄样，故不要求寄样 |

缺凭证时接口返回 **409 + 中文原因**，一次性列出全部缺失项（避免"一次只报一个"反复打回）。凭证布尔由服务层查好后传入（`apps/icap-api/src/funnel/funnel.service.ts`），domain 保持无 IO。两个口径的差别需注意：`isDiligenceCleared` 判"阶段能不能往下走"（认 `approved` 与 `overridden`），而触达门只认 `approved`——改判放行的线索可以进跟进，但真正发件仍要再过一道触达门（fail-closed）。

### 6.3 背调结论与触达门（M3-03 / M3-04-05）

背调报告是 8 层证据链 + 绿/黄/红判定 + 合规筛查的结构化对象，带人工审核状态机：

```
pending（背调进行中） → escalated（等上级判定） → approved（确认可开发）
                                          ↘ rejected（不可开发）
                                          ↘ overridden（人工改判放行，视为红线已解除）
```

`evaluateOutreach`（`packages/domain/src/diligence/report.ts`）的并行不叠加规则：

| 情形 | 可否主动触达 | 首响计时 | 说明 |
| --- | --- | --- | --- |
| 红线（light=red） | 否 | **挂起** | 冻结，拦截触达并挂起首响计时，待人工审批解除 |
| pending / escalated（非红线） | 否 | 照走 | 只拦触达，不静默改阶段 |
| rejected | 否 | 照走 | 结论已定，是否继续跟进由人工决定 |
| overridden | 否 | 恢复 | 放行只解除挂起与阶段门，发不发仍留给人工 |
| approved 且无红线 | 是 | 照走 | 唯一可发件态 |

红线与合规筛查（制裁/管制/高风险国）是**硬规则**：命中即不得判"通过"，不可被任何规则配置关闭；名单覆盖非全量时一律不给绿灯；任何情形不自动确认可开发。

### 6.4 SLA 计时与阶段超时（M6-05 / M6-07）

- **唯一数据侧**：`work_calendar` 定义工作日/节假日/半天；缺日期时应用层回落周一至周五 09:00–18:00 并告警 `source=fallback`（不入库）；周规则可在 M6-07 调整。
- **计时口径**：一律按**工作小时**折算，1 工作日 = 9 工作小时（`WORK_HOURS_PER_WORK_DAY=9`，与 7/14 工作日 = 63/126 工作小时一致）；禁止裸自然时间常量（自定义 ESLint 规则 `icap/no-raw-time-constants`）。基础设施类时限（摆渡租约、会话超时）按自然秒计算，**不套工作日历**。
- **规则键**：9 档 = `S2, S3, S4, S5-1, S5-2, S5-3, S6, S7, S8`；S1 不设档（只有"已采集"一个结果值，无状态消费该档），S5 主阶段本身不计时、由三档子阶段承接。规则键 = **还没执行的下一步环节**（当前状态是结果值，由 `resolvePendingStageKey` 派生）。
- **两个字段**：`complete`（自进入当前阶段 `stage_entered_at` 起须完成的时限，null=不设限）、`warn`（距完成时间短于该值即预警，null=不预警）；单位可选 `work_hours` / `work_days`，阈值上限 365（防误填导致永不超时）。结果分级：`ok / warning / breached`。
- 超时实例进入 M1 预警与 M4-06 建议，**不自动改阶段**；写接口 `PATCH /rules/stage-timeout/:stage`（`rule:edit`）。

### 6.5 分派与公私海（M3-02 / M6-04）

```
有效询盘 → 定向规则命中？ ──是→ 直接锁定目标人/候选组（可叠加资深组别门槛；assign_rule 优先于通用匹配）
              ↓ 否
        通用匹配：区域/产品线/语言/资深级 + 负载上限（assign_profile）
              ↓
        无人可派 / 均满 → 公海队列 → 销售认领（claim）
              ↓
        保护期内未跟进 → 超时回收扫描（recycle-sweep）→ 退回公海（退单回 S3）
```

归属变更只经 `ownership`（唯一权威源），同事务写 `outbox_event` 驱动 `inquiry.owner_person_id` 与 `customer.owner_ref` 两个投影同步；回收需 `publicsea:manage` / `ownership:manage`，回收确认作为 M1 待办（`recycle_confirm`）派给主管及以上。分派只处理已合格线索，目标级未命中时兜底到部门级，**不跨部门线强派**。

### 6.6 报价审批与会签（M3-05-03 / M3-05-05）

> 报价审批重构（迁移 0059）：取消 `icap_user.duty_tag` 职能标签派单机制，会签改为「产品类型驱动 + `quotation_signer` 指定账号 + 飞书提醒」模型。

```
创建草稿（选产品类型 product_type：standard 标准品 / non_standard 非标）→ 要素校验（必填/单位/税则/成本快照）→ 提交 submit
   → 档位判定（三维门禁：折扣 / 金额 / 付款风险，阈值来自 M6-08 risk_gate_config，仍为预定价格政策与审批授权范围）
   → approval_node：业务上级 supervisor（严格上级，不得自审；self 档自动生成已批留痕节点 approver=self、reason=阈值内自决）
   → approval_node：会签 countersign（signer_function=finance 对所有报价必签；product 仅 non_standard 加签；
        assignee_user_id 取 quotation_signer 中该职能且 enabled 的指定账号，不得与审核同人）
   → pending_review（终批由会签全部通过触发，self 档亦须财务会签通过后才终批，非提交即批准）
   → approved（全节点通过，生成新版本，取代不覆盖）→ 方可对外发送（再过发件白名单与例外校验）
   → rejected → revise（修订版本，保留审批链）
```

审批 SLA 按工作日历推算；核价信息对外脱敏；成本构成取报价时快照并带时间戳（M8-10 毛利反推必须标注快照时刻）；M8-03 只做版本对比不改单据。两个审批节点对应 M1 两类待办：`quot_approval`（上级审批）与 `quot_countersign`（会签）。会签节点创建后经 `FeishuService.notifyUser` 向被指定账号推送会签提醒（尽力投递，未绑定/失败降级为仅系统内待办，不阻断审批）。缺指定账号时按 `sales_manager → gm → owner` 升级链派单并留 `escalated` 告警。`legal`/`tech` 会签已彻底取消，新模型仅保留 finance（必签）+ product（非标加签）两类。会签人指定在 M9-11 系统设置维护（复用 `setting:edit`，仅 system_admin）。

### 6.7 赢单与丢单（M3-07）

- **赢单**：凭证齐备（已批报价必选，按路径检查寄样/首响）+ **主管及以上确认**；确认人必须是严格上级（`isStrictSuperior`：在下级闭包内且非本人），不得自确认、不得同级确认；无严格上级时由 `icap_user.delegated_confirmer` 指向的代确认人兼容（M5 设置）；接口 `POST /system/won-confirm`（`won:confirm`）。
- **丢单**：任意阶段可标 `lost`（S8 仅限手动），必带**原因码**，主管复核；`lost` 可唤醒回原阶段（revive 事件）。
- 赢单即流程终点，履约不写入本平台；M8-02 赢单凭证清单只展示"还缺哪张凭证"。

### 6.8 跨境摆渡（M9-02）

```
广州 enqueue → ferry_task(pending) → SG worker claim（租约 + 心跳）→ running
   → 新加坡采集/背调取证 → Agent 初审（M6-09 规则）→ 合格结果写 sg_review_staging
   → callback 回传（仅非个人检索键）→ success / failed（重试至 maxAttempts 耗尽入 dead=DLQ）
```

关键纪律（`packages/domain/src/ferry/task.ts`）：

- **幂等**：`task_id + attempt` 为幂等键，重复领取/回传不产生第二条事实；
- **防环**：去程前缀 `tasks/`，回程前缀 `results/`、`meta/`、`shots/`，互不相同 → OSS CRR 不会复制回程对象而构成循环；
- **状态机**：`pending → running → success/failed`，failed 重试耗尽入 `dead`（DLQ，带归因与 `POST /ferry/dlq/:id/requeue` 重新入队）；
- **租约与退避**：`LEASE_TTL_MS=90_000`、`RETRY_BACKOFF_BASE_MS=30_000`、`DEFAULT_MAX_ATTEMPTS=3`（基础设施时限，自然毫秒）；
- **出境最小化**：仅企业域名 / 公开企业名称 / 公开主页 URL 三项可出境，**PII 一律拒绝出境（留广州）**；出境前必过 DLP 扫描与 M9-07 门禁；
- **业务场景**（询盘采集 / 背调采集）只影响 `task_id` 与去程子前缀，不改变防环与最小化纪律；原始对象留在 SG OSS（`oss_key`），不摆渡回主库。

### 6.9 规则变更三步（M6 通用）

```
申请人 propose → rule_change_request(pending)
  → 审核 review（不得自审）→ approved / rejected
  → 会签 countersign（不得与审核同人）→ 生效写回 compliance_rule / risk_gate_config
```

未完成"审核 + 会签"的变更**不生效**；风控闸门配置额外要求"仅测试集全通过的版本方可生效"；历史版本保留，可回放对比。变更审核与会签归属治理层（总经理/老板/系统管理员），不由规则实施人自采。

### 6.10 知识验证与引用门控（M7）

提交 → 待验证 → 已验证 / 驳回（驳回必附理由），`knowledge_verification` 留痕。AI 侧约束：草稿生成、报价背书、洞察回答**只能检索 verified 条目**（证据等级不足则拒答而不臆造）；每次引用在 `knowledge_reference` 记录"条目 + 版本 + 当时证据等级"，使任一份已发草稿可追溯到当时依据的知识快照。

### 6.11 会话、二次因子与登录防护（M9-09 / M10）

双超时：**空闲 30 分钟**、**绝对 12 小时**；同账号单点登录踢旧会话；`GET /auth/me` 为前端会话恢复入口；`POST /identity/heartbeat` 维护在线判定窗口（presence-config 可配）。敏感操作可要求一次性验证码：经飞书私聊下发，`icap_verify_challenge` 仅存哈希 + 短 TTL + 单次消费 + 限尝试次数（二次因子完整能力二期交付，页面已标"待二期开发"）。登录护栏（失败锁定、弱口令名单、历史口令复用限制）存 `icap_setting`，在 `/auth/login`、`/auth/forgot-password` 执行。

### 6.12 快照、熔断与审计（M9-05）

- **前镜像快照**：破坏性批量操作先写 `data_snapshot`（行前镜像）；超阈值触发审批；支持整轮回滚与单项回滚（`POST /guardrail/snapshot/:id/approve|rollback`）。
- **熔断**：`POST /guardrail/circuit-breaker` 一键停止 Agent 自动动作，仅 `circuit_breaker:engage` 持有者可触发。
- **审计**：`agent_audit_event` 记录"意图 → 规划 → 授权 → 工具 → 产出"五段，**仅追加**（UPDATE/DELETE 被触发器拒绝，业务账号仅 SELECT+INSERT），保留不少于 2 年，`trace_id` 串联一次请求内所有副作用；导出走 `GET /guardrail/audit/export`。

### 6.13 异步一致性（Outbox）

所有需要"写完库再通知/再排队"的场景，必须在**同一事务**内写 `outbox_event`，禁止先写后发；relay 从表内取未发事件投递 BullMQ，指数退避重试，耗尽入 DLQ。该机制覆盖：归属同步、飞书通知、摆渡入队、采集计划刷新、BI 物化视图刷新提醒。

## 7. 数据架构设计

### 7.1 体量与口径（实库导出，migration 0057 后）

| 指标 | 值 | 说明 |
| --- | --- | --- |
| 业务表 | **49** | `public` schema，全部带 `org_id` 隔离键 |
| 列 | **715** | 其中 **628** 列带中文注释（覆盖率约 88%） |
| 主键 | 49 | 每表一主键 |
| 唯一约束 | 12 | 不含主键索引 |
| 外键 | 35 | 仅用于强一致性关系；弱引用（如投影列）故意不加 |
| CHECK 约束 | **98** | **取值域的唯一表达形式**（系统不使用 PG enum/domain） |
| 索引 | 155 | 含主键/唯一/查询索引 |
| 触发器 | 37 | 主要为 `set_updated_at()`，以及仅追加保护类触发器 |
| 物化视图 | 1 | `mv_funnel_stage`（`pg_views` 查不到，需按 `relkind='m'` 查） |
| PG enum / domain | **0 / 0** | 枚举一律用 `varchar + CHECK`，避免变更锁与驱动兼容问题 |

详细到列的定义见同批交付的 `ICAP_DD_V2.0.xlsx`（13 个 sheet：说明 / 表清单 49 行 / 字段明细 715 行 / CHECK 取值域 98 行（其中 75 行为枚举取值域）/ 外键 35 / 唯一约束 12 / 索引 155 / 触发器 37 / 物化视图 / 角色 9 / 能力点矩阵 83×9 / 模块与页面索引 / 三级功能点 98）。

### 7.2 表分组（49 表）

| 域 | 表（列数） | 归属模块 |
| --- | --- | --- |
| 身份与组织（8） | `icap_user`(22)、`icap_user_role`(6)、`icap_user_closure`(6)、`icap_role`(8)、`icap_role_permission`(8)、`icap_role_permission_default`(6)、`person`(12)、`department`(8) | M5 / M9-03 / M10 |
| 认证与会话（5） | `icap_session`(10)、`icap_password_history`(5)、`icap_password_reset`(8)、`icap_verify_challenge`(11)、`icap_setting`(7) | M9-09 / M10 |
| 采集与询盘（6） | `collection_source`(18)、`inquiry_raw`(18)、`inquiry`(23)、`contact`(17)、`customer`(29)、`ownership`(15) | M2 / M5-03 |
| 漏斗（1 + 1 物化视图） | `funnel_event`(13)、`mv_funnel_stage`(5 列) | M2-01-05 / M4 |
| 背调与境外审核（3） | `background_report`(31)、`agent_review_log`(14)、`sg_review_staging`(22) | M3-01 / M3-03 / M6-09 |
| 转化单据（6） | `inquiry_draft`(32)、`consent_record`(12)、`send_exception`(11，已退役归档)、`quotation`(35)、`approval_node`(17)、`sample_record`(13) | M3-04 ~ M3-07 / M6-06 |
| 规则（7） | `compliance_rule`(9)、`assign_rule`(12)、`assign_profile`(13)、`risk_gate_config`(11)、`rule_change_request`(17)、`work_calendar`(13)、`event_delegation`(14) | M6 |
| 知识（3） | `knowledge_entry`(25)、`knowledge_verification`(9)、`knowledge_reference`(11) | M7 |
| 治理与审计（7） | `agent_policy`(15)、`agent_audit_event`(13)、`data_snapshot`(18)、`compliance_gate`(10)、`review_queue`(17)、`advisory`(21)、`workbench_task_config`(17) | M1 / M4-06 / M9 |
| 集成与摆渡（2） | `feishu_event`(19)、`ferry_task`(24) | M9-02 / M11 |
| 横切与元（2） | `outbox_event`(10)、`icap_schema_migrations`(2) | 横切 |

### 7.3 设计纪律

1. **组织隔离**：所有业务表带 `org_id`（当前单组织，恒为 1），所有查询显式拼条件；`compliance_gate.org_id` 唯一（单组织一行）。
2. **事实源与投影分离**：写只写权威源，读可走投影。三组典型：`funnel_event`→`inquiry.funnel_stage`；`ownership`→`inquiry.owner_person_id` / `customer.owner_ref`；`person`/`department`（人事只读源）→`icap_user`。投影由服务层/同步器写入，不允许业务代码直改投影列。
3. **仅追加留痕**：`inquiry_raw`、`funnel_event`、`agent_audit_event`、`agent_review_log`、`rule_change_request` 类表由触发器拒绝 UPDATE/DELETE（如 `trg_inquiry_raw_append_only`、`deny_audit_mutation`），业务账号仅授 SELECT（+ INSERT）；纠错靠追加补偿事件/追加新记录。
4. **软删与不物理删除**：`inquiry`、`customer` 等主体用 `deleted_at` 软删；客户合并用指针（merged_into）保留可追溯链；唯一约束在"未删除集合"内建立（部分唯一索引）。
5. **版本链而非覆盖**：`knowledge_entry`、`quotation`、`compliance_rule`、`risk_gate_config`、`agent_policy` 均版本化，**修订不覆盖已批准版本**。
6. **取值域用 CHECK**：98 条 CHECK 定义枚举集合与范围，与 domain 层常量双向校对；新增取值必须同时改 domain 与迁移。
7. **时间戳与触发器**：37 个触发器主要是 `set_updated_at()` BEFORE UPDATE；时间列统一 `timestamptz`，展示按组织默认时区（`icap_setting(key='org.default').timezone = Asia/Shanghai`）。
8. **口令与凭据**：口令存 argon2 哈希；数据源口令只存 KMS 引用；飞书凭据占位符化托管；`icap_verify_challenge` 只存哈希。
9. **许可与可删性**：`consent_record` 支撑"承诺类内容与群发"的前置校验与即时停止；采集侧 `dataMinimization` 为合规强制项，保证可按客户删除。
10. **物化视图定位**：`mv_funnel_stage`（5 列：org_id / stage / stock / first_at / last_entered_at）是**派生聚合而非第二事实源**，仅由 `inquiry` 聚合，`REFRESH CONCURRENTLY` 依赖 `(org_id, stage)` 唯一索引支撑，看板延迟 ≤ 5 分钟；`POST /analytics/refresh` 主动刷新。

### 7.4 三套数据库账号

| 账号 | 用途 | 权限 | 使用方 |
| --- | --- | --- | --- |
| `<owner>` | 迁移与 DDL | 表拥有者，全部权限 | `pnpm db:migrate`、自测脚本（`DATABASE_URL_OWNER`） |
| `icap_app` | 业务运行 | 按表粒度授权；仅追加表只有 SELECT+INSERT；`person`/`department` 只 SELECT | `icap-api`、`agent-core`（`ICAP_DATABASE_URL`） |
| `icap_projection` / `icap_ownership_sync` | 投影与归属同步 | 列级 UPDATE（仅投影列） | 同步器（`ICAP_PROJECTION_URL` / `ICAP_OWNERSHIP_URL`） |

把"能改什么"下沉到数据库账号层，是与应用层 RBAC 正交的第二道防线：即使接口层缺陷越权，账号也无权修改仅追加表或人事表。

### 7.5 迁移执行器

`packages/db/src/migrate.ts`：按文件名排序执行 `packages/db/migrations/*.sql`；每个迁移在**单事务**内完成并写入 `icap_schema_migrations(version)`；version = 文件名去扩展名（如 `0057_module_renumber_v2`）；**无 checksum**，因此已应用的迁移不会重跑（`--only` 仍会 skip）；需要重跑时先删除记账行（参考 `.selftest/reapply_0057.mjs`）。

---

## 8. 权限与安全设计

### 8.1 角色（9 个系统内置，不开放自建）

| # | code | 中文名 | 职责 | 绑定用户数 |
| --- | --- | --- | --- | --- |
| 1 | `owner` | 老板/股东 | 全局视角与授权，赢单代确认人来源 | 1 |
| 2 | `gm` | 总经理 | 全局经营视角、最高业务审批、敏感操作 | 1 |
| 3 | `system_admin` | 系统管理员 | 系统设置/角色权限/职责标签/Agent 策略，不含业务私海内容 | 3 |
| 4 | `ops_specialist` | 运营专员 | 知识维护/数据导入/渠道配置执行 | 7 |
| 5 | `ops_supervisor` | 运营主管 | 知识验证/规则校准/审核 | 3 |
| 6 | `marketing_manager` | 市场经理 | 询盘合格/分派/渠道与规则 | 3 |
| 7 | `sales_rep` | 销售专员 | 自私海跟进、首响、报价、赢单发起 | 4 |
| 8 | `sales_supervisor` | 销售主管 | 团队范围、折扣审批、首响兜底 | 2 |
| 9 | `sales_manager` | 销售经理 | 部门范围审批与看板 | 3 |

用户-角色绑定在 `icap_user_role`：**一人 = 1 个主角色 + 至多 2 个兼任**；兼任角色必须与主角色同部门线且层级更低（`ROLE_LEVEL` 与 `concurrentRoleOptions()` 在 `packages/domain/src/rbac/roles.ts` 中作唯一权威定义）；运行时权限取并集且 deny 优先。

### 8.2 能力点（83 个，实库 `icap_role_permission` 全量）

列结构：`role_code × capability × effect(allow|deny) × scope(self|team|department|company)`；接口侧用 `@RequireCapability('...')` 装饰器声明所需能力，由 `permission.guard.ts` 统一裁决。

| capability | allow | deny | 已授予 scope 集合 |
| --- | --- | --- | --- |
| advisory:decide | 5 | 0 | company,department |
| advisory:view | 8 | 0 | company,department,team |
| agent_policy:edit | 1 | 0 | company |
| analytics:refresh | 1 | 0 | company |
| analytics:view | 6 | 1 | company,department,self,team |
| assign:execute | 3 | 0 | company,team |
| audit:export | 3 | 0 | company |
| audit:view | 1 | 0 | company |
| background:view | 2 | 0 | company,self |
| calendar:edit | 3 | 0 | company |
| calendar:view | 4 | 0 | company |
| channel:edit | 1 | 0 | company |
| channel:plan | 5 | 0 | company |
| circuit_breaker:engage | 1 | 0 | company |
| collection:retry | 4 | 0 | company |
| compliance:manage | 3 | 3 | company,department,self |
| consent:manage | 4 | 0 | company,self,team |
| countersign:decide | 5 | 0 | company,department,team |
| customer:import | 6 | 0 | company,department |
| customer:merge | 4 | 0 | company |
| customer:view | 9 | 0 | company,self,team |
| dashboard:view | 4 | 0 | company,department |
| data:import | 2 | 0 | company |
| dbcheck:view | 1 | 0 | company |
| diligence:review | 5 | 0 | company,department,team |
| diligence:run | 4 | 0 | company,department,self,team |
| diligence:view | 6 | 0 | company,department,self,team |
| draft:approve | 3 | 0 | company,self,team |
| draft:approve_commit | 5 | 0 | company,department,team |
| draft:create | 2 | 0 | company,self |
| draft:exception | 4 | 0 | company,department,team |
| draft:send | 2 | 0 | company,self |
| draft:view | 6 | 0 | company,department,self,team |
| escalation:create | 9 | 0 | company,department,self,team |
| feishu:bind | 1 | 0 | company |
| ferry:callback | 1 | 0 | company |
| ferry:manage | 1 | 0 | company |
| funnel:advance | 7 | 0 | company,department,self,team |
| funnel:reconcile | 1 | 0 | company |
| guardrail:edit | 1 | 1 | company |
| guardrail:scan | 9 | 0 | company |
| identity:delegate:manage | 1 | 0 | company |
| identity:stats:view | 4 | 0 | company,department,team |
| identity:user:manage | 3 | 0 | company |
| identity:user:view | 9 | 0 | company |
| inquiry:assign | 2 | 0 | company |
| inquiry:edit | 2 | 0 | company,self |
| inquiry:ingest | 4 | 0 | company |
| inquiry:qualify | 7 | 0 | company,department,self,team |
| inquiry:view | 9 | 0 | company,department,self,team |
| knowledge:edit | 4 | 0 | company |
| knowledge:submit | 3 | 0 | company |
| knowledge:verify | 4 | 0 | company |
| knowledge:view | 8 | 0 | company |
| message:send | 2 | 0 | company,self |
| notify:log:view | 3 | 0 | company |
| notify:send | 3 | 0 | company |
| ownership:claim | 2 | 0 | company,self |
| ownership:manage | 3 | 0 | company,team |
| password:reset | 5 | 1 | company,department,self |
| publicsea:manage | 3 | 0 | company |
| quotation:approve | 5 | 0 | company,department,team |
| quotation:create | 3 | 0 | company,self,team |
| quotation:submit | 4 | 0 | company,department,self,team |
| quotation:view | 6 | 0 | company,department,self,team |
| review:approve | 2 | 0 | company |
| review:handle | 4 | 0 | company |
| risk_gate:edit | 4 | 1 | company |
| risk_gate:view | 5 | 0 | company |
| role:edit | 1 | 0 | company |
| rule:approve | 3 | 0 | company |
| rule:edit | 5 | 0 | company |
| rule:view | 5 | 0 | company |
| sample:manage | 4 | 0 | company,department,self,team |
| sample:view | 6 | 0 | company,department,self,team |
| setting:edit | 1 | 0 | company |
| snapshot:rollback | 1 | 0 | company |
| source:health | 3 | 0 | company |
| user:edit | 1 | 0 | company |
| won:confirm | 4 | 1 | company,self,team |
| workbench:view | 9 | 0 | company,department,self,team |

角色粒度：`gm` 35、`owner` 33、`system_admin` 83（全能力，但不含业务私海行内容）、`sales_manager` 41+1deny、`marketing_manager` 31、`sales_supervisor` 31+1deny、`sales_rep` 27+6deny、`ops_supervisor` 16、`ops_specialist` 15。

### 8.3 全部 deny 规则（8 条，均为职责分离约束）

| 角色 | 禁止能力 | scope | 设计理由 |
| --- | --- | --- | --- |
| `sales_rep` | `analytics:view` | self | 一线不看经营看板 |
| `sales_rep` | `compliance:manage` | self | 合规门禁不由执行岗管理 |
| `sales_rep` | `guardrail:edit` | company | 安全护栏不得由业务岗改动 |
| `sales_rep` | `password:reset` | self | 不能重置他人口令 |
| `sales_rep` | `risk_gate:edit` | company | 风控阈值不由销售自定 |
| `sales_rep` | `won:confirm` | self | **不得自确认赢单** |
| `sales_manager` | `compliance:manage` | department | 合规联签归治理层 |
| `sales_supervisor` | `compliance:manage` | department | 同上 |

deny 不可被 allow 覆盖（即使兼任角色有 allow）。

### 8.4 判定式（`packages/domain/src/rbac/authorize.ts`，全系统唯一权威）

```
能力并集（多角色取并集，支持 '*' 通配）
  → 任一 deny 即拒（deny 优先，不可被 allow 覆盖）
  → 取最宽 allow，但每条先按职级收紧：clamp(role 授予 scope, rankScope)
  → 逐档校验行范围（company 恒过 / department 比 ownerDeptId / team 比 ownerTeamId 或下级闭包 / self 比 ownerId）
  → 无匹配或超范围 → 拒（默认拒绝）
```

两条正交轴：**role 定职能**（能不能做）、**person.class 定范围**（能做多大）。`scopeFromClass(class)`：0/1→company，2→department，3→team，≥4→self，null→不收紧；`class` 沿 `super_id` 汇报链单调递增，因此是组织树深度的等价表达。行范围与下属集合来自 `icap_user_closure`（team/department 范围展开依据，变更后重建）。

### 8.5 认证与会话配置（实库值）

| 配置 | 来处 | 值 |
| --- | --- | --- |
| 会话空闲超时 / 绝对超时 | `icap_setting(key='login.guard')` | 30 分钟 / 12 小时 |
| 失败锁定 | 同上 | 最多 5 次，锁定 15 分钟 |
| 口令策略 | `icap_setting(key='password.policy')` | 最小 10 位、拒绝弱口令字典、不复用最近 5 条 |
| 临时密码 | 同上 | 12 位，24 小时内有效 |
| 组织默认时区 | `icap_setting(key='org.default')` | `Asia/Shanghai`，orgId=1 |

全部运行时配置共 6 个键：`ferry.channel`、`funnel.stage_timeout`、`login.guard`、`module.numbering`、`org.default`、`password.policy`。

### 8.6 Agent 动作授权与安全护栏

`agent_policy` 定义工具级三态 `allow / ask / deny`，支持通配工具名与版本化；硬规则（如禁止自动确认开发、禁止绕人工审定发件）**不可被降级**。`agent_audit_event` 记录意图→规划→授权→工具→产出五段，仅追加、保留 ≥ 2 年。

### 8.7 配置掩码与文本安全

- **敏感配置掩码**（`packages/domain/src/config/mask.ts`）：敏感键集 `DEFAULT_SECRET_CONFIG_KEYS`（appSecret/accessToken/refreshToken/password/clientSecret/pageAccessToken/verifyToken/apiKey），摆渡额外并入 `FERRY_ALL_SECRET_KEYS`；**原值落库但接口侧整键剥除不回显**（不是打星号），前端据 `secretsSet` 显示"已录入，留空即不改"；提交空串视为未修改；对象数组按 `account/id/name` 稳定标识回填。消费方：`ingest.service.ts`（M9-01）、`ferry.service.ts`（M9-02，存 `icap_setting(key='ferry.channel')`）。
- **入站注入检测**（`security/injection.ts`）：客户来件/网页文本进入 LLM 前扫描提示注入特征，命中即隔离并审计。
- **出境防泄漏**（`security/dlp.ts`）：摆渡前比对 §11.2 白名单，超出即阻断。
- **风控闸门**（`security/riskgate.ts` / `riskgate-items.ts`）：折扣/金额/付款条款/红线/批量阈值分档判定，规则项可列表维护（M6-08）。
- **快照与熔断**（`security/snapshot.ts`）：见 §6.12。

## 9. 接口设计

### 9.1 通用约定

- 基础路径：`http://<host>:3001`（生产经 nginx 反代），所有控制器挂在 `API_PREFIX` 下；存活检查 `GET /health`（无鉴权）。
- 入参校验：zod；错误返回 `{ error: { code, message } }`，`message` 一律中文可读（供页面直接展示）。
- 能力声明：路由用 `@RequireCapability('<capability>')` 声明，由 `permission.guard.ts` 统一裁决（无声明则仅需登录会话）。
- 阶段门/凭证门失败返回 **409**；权限不足 403；入参不合法 400；资源不存在 404。
- 幂等：摆渡领取/回传以 `task_id + attempt`；飞书事件以 `dedupe_key`；三道关以 `traceId`。

### 9.2 控制器清单（30 个 / 208 路由，以控制器源码为唯一事实源）

标注格式：`方法 路径 → 处理函数 [能力点]`。未标能力点的路由仅需登录会话或由外部回调鉴权。

**认证与账户（M10 / M9-09）**

- AuthController `/auth`：`POST /login → login`· `POST /logout → logout`· `GET /me → me`· `POST /change-password → changePassword`· `POST /change-username → changeUsername`· `POST /forgot-password → forgotPassword`

**今日工作台（M1）**

- WorkbenchController `/workbench`：`GET /today → today [workbench:view]`· `POST /escalate → escalate [escalation:create]`· `POST /collect → collect [inquiry:ingest]`· `POST /retry/:refId → retry [collection:retry]`· `POST /source/:id/health → health [collection:retry]`· `GET /stream → stream [workbench:view]`
- WorkbenchTaskController `/system/workbench-tasks`（M9-04）：`GET / → list [setting:edit]`· `POST / → create [setting:edit]`· `PATCH /:id → update [setting:edit]`· `DELETE /:id → remove [setting:edit]`

**市场询盘（M2）**

- TripgateController `/triplegate`：`POST /process/:rawId → process [inquiry:qualify]`· `POST /manual → manual [inquiry:ingest]`· `POST /raw/:rawId/adjudicate → adjudicate [inquiry:qualify]`· `POST /raw/:rawId/to-manual → transferToManual [inquiry:qualify]`· `GET /inquiries → list [inquiry:view]`
- IngestController `/ingest`：`POST /webhook/:channel → webhook`（渠道回调，签名鉴权）· `POST /manual → manual [inquiry:ingest]`· `POST /pull/:channel → pull [inquiry:ingest]`· `GET /sources → listSources [source:health]`· `POST /sources → registerSource [channel:edit]`· `POST /sources/:id/health → sourceHealth [channel:edit]`· `PATCH /sources/plan → updateSourcesPlan [channel:plan]`· `PATCH /sources/:id → updateSource [channel:edit]`· `PATCH /sources/:id/plan → updateSourcePlan [channel:plan]`· `GET /sources/scenario/:scenario → listScenarioSources [diligence:view]`· `POST /card/parse → parseCards [inquiry:ingest]`· `POST /card/ingest → ingestCards [inquiry:ingest]`· `GET /raw → listRaw [inquiry:view]`· `GET /raw/:id → getRaw [inquiry:view]`

**销售转化（M3）**

- AssignController `/assign`：`POST /inquiry/:id → assignOne [assign:execute]`· `POST /manual/:id → manualAssign [assign:execute]`· `GET /candidates → candidates [inquiry:view]`· `POST /claim/:id → claim [ownership:claim]`· `POST /reassign/:id → reassign [ownership:manage]`· `POST /release/:id → release [ownership:manage]`· `POST /return/:id → returnToPublic [ownership:manage]`· `GET /public → listPublic [inquiry:view]`· `POST /recycle-sweep → sweep [ownership:manage]`
- DiligenceController `/diligence`：`POST /run → run [diligence:run]`· `GET /pending → pending [diligence:view]`· `GET /reports → reports [diligence:view]`· `GET /by-inquiry/:id → byInquiry [diligence:view]`· `POST /gate → gate [diligence:view]`· `GET /:id → get [diligence:view]`· `POST /:id/review → review [diligence:review]`
- FollowupController `/followup`：`POST /drafts → create [draft:create]`· `POST /receipts → receipt [draft:create]`· `GET /channel-accounts → channelAccounts [draft:view]`· `POST /compose → compose [draft:send]`· `GET /draft-preview → draftPreview [draft:view]`· `GET /pending-inquiries → pendingInquiries [draft:view]`· `GET /drafts/pending → pending [draft:view]`· `GET /drafts/:id → get [draft:view]`· `POST /drafts/:id/review → review [draft:approve]`· `POST /drafts/:id/send → send [draft:send]`· `POST /consent → consent [consent:manage]`（发件白名单例外的四个 `/exceptions` 端点已随 0063 下线，改由 `DelegationController` 承载）
- QuotationController `/quotation`：`POST / → create [quotation:create]`· `POST /:id/submit → submit [quotation:submit]`· `POST /:id/approve → approve [quotation:approve]`· `POST /:id/reject → reject [quotation:approve]`· `POST /nodes/:id/decide → decide [countersign:decide]`· `POST /:id/revise → revise [quotation:create]`· `GET /pending-inquiries → pendingInquiries [quotation:view]`· `GET /draft-preview → draftPreview [quotation:view]`· `GET /:id → get [quotation:view]`· `GET /:id/cost → cost [quotation:view]`
- SampleController `/sample`：`POST / → create [sample:manage]`· `GET / → list [sample:view]`· `GET /:id/voucher → voucher [sample:view]`
- FunnelController `/funnel`：`POST /event/:inquiryId → submitEvent [funnel:advance]`· `GET /events/:inquiryId → listEvents [inquiry:view]`· `POST /reconcile → reconcile [funnel:reconcile]`· `POST /reproject/:inquiryId → reproject [funnel:reconcile]`

**信息管理（M5）**

- CustomerController `/customer`：`POST /import → importCustomers [customer:import]`· `POST /create → create [customer:import]`· `GET /list → list [customer:view]`· `PATCH /:id → update [customer:merge]`· `DELETE /:id → remove [customer:merge]`· `POST /merge → merge [customer:merge]`· `GET /:id/timeline → timeline [customer:view]`· `GET /:id/detail → detail360 [customer:view]`
- IdentityController `/identity`（兼 M9-08/M9-09）：`GET /users → listUsers [identity:user:view]`· `GET /persons → listPersons [identity:user:view]`· `POST /persons/:personId/enroll → enrollPerson [identity:user:manage]`· `POST /users → createUser [identity:user:manage]`· `PATCH /users/:id → updateUser [identity:user:manage]`· `DELETE /users/:id → deleteUser [identity:user:manage]`· `PATCH /users/:id/status → setStatus [identity:user:manage]`· `POST /heartbeat → heartbeat`· `GET /presence-config → presenceConfig [setting:edit]`· `PATCH /presence-config → savePresenceConfig [setting:edit]`· `GET /home-routes → listHomeRoutes`· `GET /home-routes/options → homeRouteOptions`· `PATCH /home-routes/:role → saveHomeRoute [setting:edit]`· `GET /users/:id/stats → workStats [identity:stats:view]`

**经营看板（M4）**

- AnalyticsController `/analytics`：`GET /overview → overview [analytics:view]`· `GET /funnel → funnel [analytics:view]`· `GET /channels → channels [analytics:view]`· `GET /people → people [analytics:view]`· `GET /sales → sales [analytics:view]`· `GET /recon → recon [analytics:view]`· `POST /refresh → refresh [analytics:refresh]`
- AdvisoryController `/advisory`：`GET / → list [advisory:view]`· `POST /generate → generate [advisory:decide]`· `POST /:id/adopt → adopt [advisory:decide]`· `POST /:id/dismiss → dismiss [advisory:decide]`

**规则设置（M6）**

- AssignRuleController `/rules`：`GET /assign → view [rule:view]`· `PATCH /assign → save [rule:edit]`· `PATCH /assign/directed → saveDirected [rule:edit + 销售部经理及上级]`
- DedupRuleController `/rules`：`GET /dedup → view [rule:view]`· `PATCH /dedup → save [rule:edit]`
- StageTimeoutController `/rules`：`GET /stage-timeout → list [rule:view]`· `PATCH /stage-timeout/:stage → save [rule:edit]`
- CalendarController `/calendar`：`GET / → list [calendar:view]`· `POST / → upsert [calendar:edit]`· `DELETE /:day → remove [calendar:edit]`· `GET /week-rule → weekRule [calendar:view]`· `PATCH /week-rule → saveWeekRule [calendar:edit]`· `POST /deadline → deadline`（服务层计算，无独立能力声明）
- DelegationController `/delegations`（M6-06 已退役，0071 存量并入 M6-10 台账）：`GET / → list [delegation:view]`（旧表 `event_delegation` 归档只读，仅供对账查询）；`POST`/`PATCH`/`DELETE` 写端点已下线（登记/改期/撤销统一收归 M6-10 ApprovalService，唯一定义入口）
- ApprovalController `/approval`（M6-10，唯一执行规则定义入口）：`GET / → list`、`GET /options → options`、`GET /enforcer-candidates → enforcerCandidates`、`GET /:id → detail`（均不挂能力点，登录态即可——全员可见；列表行随行下发 `enforcer_spec` 结构化视图与 `action_text` 中文动作）· `POST / → create [rule:edit]`· `PATCH /:id → update [rule:edit]`（写操作留 `agent_audit_event`，`tool_id='approval.manage'`；委托行 kind 缺省按 targetItemId 推断，行类型不可改；非委托新建必须绑定尚未占用的 `enforcerKey`（未绑 400、已占用 409，纯说明行已退役）；内置行 `rulesJson` 经 `normalizeEnforcerDefinition` 校验并落为结构化 `{when,then}`（旧扁平形状向后兼容），保存即被执行链实时读取（ApprovalRegistry 每次 `definitionFor`/`triggerFor`/`actionSpecFor`/`countersignTrigger` 实时查库不缓存，fail-closed 回词表默认）；合规强制行（mandatory=true）动作锁定、停用被服务层 + DB CHECK 拦下）

**知识库（M7）**

- KnowledgeController `/knowledge`：`POST /entries → create [knowledge:edit]`· `PATCH /entries/:id → revise [knowledge:edit]`· `GET /entries/pending → pending [knowledge:verify]`· `GET /entries → list [knowledge:view]`· `GET /entries/:id → get [knowledge:view]`· `POST /entries/:id/verify → verify [knowledge:verify]`· `POST /search → search [knowledge:view]`

**外贸工具箱（M8）**

- ToolboxController `/toolbox`：`POST /first-response → firstResponse [workbench:view]`· `POST /won-checklist → wonChecklist [won:confirm]`· `POST /quotation-diff → quotationDiff [quotation:view]`· `POST /lead-time → leadTime [workbench:view]`· `POST /container → container [workbench:view]`· `POST /inbound-scan → inboundScan [guardrail:scan]`· `POST /outbound-scan → outboundScan [guardrail:scan]`

**系统设置与治理（M9）**

- SystemController `/system`：`GET /settings → settings [setting:edit]`· `POST /won-confirm → confirm [won:confirm]`（赢单确认入口，凭证与严格上级校验在服务层）
- ModelConfigController `/system/models`（M9-10 模型选择配置，见 §10.5）：`GET / → list`（登录态，敏感项掩码不回显）· `GET /options → options`（provider 候选）· `PATCH /:agentCode → update [setting:edit]`（按 Agent 保存所选大模型，`apiKey` 留空=不改）
- QuotationSignerController `/system/signers`（M9-11 报价会签人指定，见 §6.6）：`GET / → list`（登录态可读，含停用项）· `GET /options → options`（finance/product 候选）· `POST / → create [setting:edit]`· `PATCH /:id → update [setting:edit]`· `DELETE /:id → remove [setting:edit]`（按职能指定 icap_user 会签账号）
- PermissionAdminController `/system/permission`：`GET / → matrix [setting:edit]`· `PUT /capabilities → saveCapabilities [setting:edit]`· `PUT /menu → saveMenu [setting:edit]`· `POST /reset → reset [setting:edit]`
- FerryController `/ferry`：`POST /enqueue → enqueue [ferry:manage]`· `POST /collect/:sourceId → collect [ferry:manage]`· `POST /probe/:sourceId → probe [ferry:manage]`· `POST /claim → claim [ferry:callback]`· `POST /heartbeat → heartbeat [ferry:callback]`· `POST /callback → callback [ferry:callback]`· `GET /dlq → listDlq [ferry:manage]`· `GET /tasks → listTasks [ferry:manage]`· `GET /channel → getChannel [ferry:manage]`· `PATCH /channel → saveChannel [ferry:manage]`· `POST /dlq/:id/requeue → requeue [ferry:manage]`· `GET /stats → stats [ferry:manage]`
- GuardrailController `/guardrail`：`POST /authorize → authorize [guardrail:edit]`· `POST /policies → savePolicy [guardrail:edit]`· `GET /policies → listPolicies [guardrail:edit]`· `GET /snapshots → listSnapshots [guardrail:edit]`· `GET /risk-gate/items → listRiskGateItems [risk_gate:view]`· `POST /risk-gate/change → proposeRiskGateChange [risk_gate:edit]`· `POST /risk-gate/change/:id/approve → approveRiskGateChange [risk_gate:edit]`· `POST /risk-gate/change/:id/reject → rejectRiskGateChange [risk_gate:edit]`· `GET /risk-gate → getRiskGate [risk_gate:view]`· `POST /circuit-breaker → breaker [circuit_breaker:engage]`· `POST /snapshot → createSnapshot [guardrail:edit]`· `POST /snapshot/:id/approve → approve [snapshot:rollback]`· `POST /snapshot/:id/rollback → rollback [snapshot:rollback]`· `GET /audit/export → exportAudit [audit:export]`
- DbcheckController `/dbcheck`：`GET / → run [dbcheck:view]`· `GET /summary → summary [dbcheck:view]`· `GET /checks → checks [dbcheck:view]`· `GET /stats → stats [dbcheck:view]`· `GET /report → report [dbcheck:view]`
- ComplianceController `/compliance`：`GET /gate → gate [compliance:manage]`· `GET /gate/items → gateItems [compliance:manage]`· `POST /gate/attest → attest [compliance:manage]`· `GET /rules → rules [rule:view]`· `POST /rules/collection → saveCollection [rule:edit]`· `GET /rules/diligence-verdict → diligenceVerdict [rule:view]`· `POST /rules/diligence-verdict → saveDiligenceVerdict [rule:edit]`· `GET /export-manifest → manifest [compliance:manage]`· `GET /export-manifest/rows → manifestRows [compliance:manage]`· `GET /rules/sg-agent-review → agentRule [rule:view]`· `GET /rules/sg-agent-review/items → agentRuleItems [rule:view]`· `POST /rules/sg-agent-review/propose → proposeAgentRule [rule:edit]`· `GET /rule-changes → ruleChanges [rule:view]`· `POST /rule-changes/:id/review → reviewRuleChange [rule:approve]`· `POST /rule-changes/:id/countersign → countersignRuleChange [rule:approve]`

**飞书集成（M11）**

- FeishuController `/feishu`：`POST /notify/user → notifyUser [notify:send]`· `POST /notify/group → notifyGroup [notify:send]`· `POST /bind → bind [feishu:bind]`· `POST /events → inbound [notify:send]`（事件回流）· `GET /events → events [notify:log:view]`· `POST /password/reset → reset [password:reset]`· `POST /verify/issue → issue`（二次因子下发）· `POST /verify/verify → verify`（二次因子校验）

**境外前置区（新加坡侧）**

- SgIntakeController `/sg-intake`：`POST /inquiry → inquiry`、`POST /diligence → diligence`（两个入口均为新加坡节点专用回调，凭摆渡签名鉴权而非会话）

**横切**

- HealthController `/`：`GET /health → health`（存活检查，无鉴权）

### 9.3 路由能力点分布小结

全部 208 路由中：声明能力点的共 192 条，覆盖 §8.2 的 83 个能力点；未声明能力点的共 **16 条**，分三类 —— 会话与自助类（`/auth/*` 6 条、`/identity/heartbeat`、`/identity/home-routes` 与其 `/options` 共 3 条读接口）、外部回调类（`/ingest/webhook/:channel`、`/calendar/deadline`、`/sg-intake/inquiry`、`/sg-intake/diligence`、`/feishu/verify/issue`、`/feishu/verify/verify`）、存活检查（`/health`）。除会话类与存活检查外，其余回调均凭签名/一次性凭据鉴权；业务写接口全部带能力点声明，因此“写接口必鉴权”可静态证明（扫描器：`.selftest/api_inventory.mjs`，未声明清单：`.selftest/nocap.txt`）。

## 10. AI 能力与 Agent 治理设计

### 10.1 组件划分

| 组件 | 职责 | 关键约束 |
| --- | --- | --- |
| `apps/agent-core` | Agent 运行时：意图识别 → 规划 → 工具授权 → 执行 → 产出，全程写 `agent_audit_event` | 默认端口 3002；写动作必须回 ICAP 鉴权；`ask` 态转人工 |
| `apps/crawler-worker` | 渠道采集适配器：邮件 IMAP、LinkedIn、Facebook、Instagram、WhatsApp、官网表单、展会名片 | 仅使用已授权账号；遵守平台条款；采集节奏受数据源侧 `collection_source.config.pullIntervalMin`（逐渠道）约束 |
| `packages/domain` | 确定性判定：三道关阈值、分级、查重、阶段门、触达门、授权判定、风控、熔断/快照、DLP/注入 | 无 IO，可 100% 单测；LLM 只供信号，不下结论 |
| Model Router（`LLM_BASE_URL`） | 统一模型接入；出域流量经 AI 安全网关 | 本阶段允许占位；不依赖单一厂商；**按 Agent 的模型选择在 M9-10 维护，见 §10.5** |

### 10.2 AI 使用面与人工门（12 类业务 Agent）

系统把询盘到赢单全流程中的重复动作交给 Agent、把关键决策留给人（人机协同）。PRD 第五章定义的 12 类业务 Agent 及其作用、使用页、人工门与当前形态集中如下（`agent_code` 与 M9-10 模型选择配置、`agent_audit_event` 留痕同源）：

| Agent（`agent_code`） | 作用 | 使用页 | 人工门 | 当前形态 |
| --- | --- | --- | --- | --- |
| 三道关（`tripgate`） | 来件过滤 / 要素识别 / 查重与 ABCD 分级 | M2-01、M2-02 | 低置信自动转人工队列；分级可人工改判 | domain 确定性判定为主，LLM 供信号 |
| 画像（`profile`） | 客户与联系人结构化画像抽取 | M2、M5 | 关键字段人工校正 | 规则 + LLM 抽取 |
| 背调（`diligence`） | 背调取证与绿/黄/红分层判定 | M3-01、M3-03 | 审核状态机；任何情形不自动确认可开发 | RAG 证据门控 + 规则 |
| 分派匹配（`assign_match`） | 按销售画像（区域/产品线/语言/资深级/负载）自动分派 | M3-02 | 主管可改派 / 释放回公海 | 规则匹配（`assign.scheduler` 兜底） |
| 首响/跟进草稿（`first_followup`） | 首响与多轮跟进草稿生成 | M3-04 | **100% 人工审定后方可发送**；承诺类（`tier=commit`）须主管及以上且只能引用已验证知识 | LLM 生成（占位） |
| 报价辅助（`quotation`） | 结构化报价要素与说明 | M3 | 报价走审批链 | 规则 + LLM |
| PI/合同（`pi_contract`） | 形式发票 / 合同条款生成辅助 | M3 | 承诺类须主管审定 | LLM 生成（占位） |
| 谈判助手（`negotiation`） | 议价与谈判话术建议 | M3 | 采纳才落地 | LLM 生成（占位） |
| 寄样跟进（`sample_followup`） | 寄样节点跟进与提醒 | M3 | 人工执行寄样 | 规则 + LLM |
| 市场洞察（`market_insight`） | 市场洞察与自动报告 | M4-05 | — | 规划中 |
| 预警建议（`advisory`） | 阶段超时预警与建议生成 | M4-06 | 采纳才执行，未采纳无动作 | 规则驱动 |
| BI 报告（`bi_report`） | 经营看板与 BI 报告生成 | M4 | 人工判读 | 规划中 |

> 另：境外（region=sg）采集初审 Agent（A 询盘 / B 背调规则）在 M6-09 治理、落 `sg_review_staging`，判不了的按口径舍弃（询盘）/ 剔除字段（背调），仅含代表公司的身份信息——详见 §11 与 `docs/新加坡采集审核与跨境摆渡详解`。

### 10.3 留痕字段

`agent_review_log`：每条保留/舍弃的理由、被剔除字段、模型与提示版本、置信度；**不存原文（仅存输入哈希）**。`agent_audit_event`：意图/规划/授权/工具/产出五段 + `trace_id`。`knowledge_reference`：条目版本与当时证据等级。因此任何一次 AI 判定可回放：给定 `trace_id` 可重建“当时看到了什么、引用了哪版知识、哪条规则、哪个模型提示版本、谁审定发出去的”。

### 10.4 提示注入与安全默认值

入站（`security/injection.ts`）：对来件/网页文本做注入特征检测，命中则隔离并审计，不进入提示模板。出境（`security/dlp.ts`）：比对白名单。工具层：`agent_policy` 的 allow/ask/deny 三态 + 硬规则不可降级 + 超阈批量需审批 + 一键熔断（§6.12）。

### 10.5 模型选择与路由配置（M9-10）

**动机**：不同工作对模型能力、成本、合规的要求不同（判定类要稳定低温度、文案类要生成力、背调类要较强推理），故按 12 类业务 Agent 分别选择所用大模型，并在「系统设置 → 模型选择配置」（M9-10）在线维护。

- **存储**：表 `agent_model_config`（迁移 0058），一行一类 Agent，字段 `agent_code`（幂等锚，运行时按此读取）/ `agent_name` / `provider`（`qwen` / `bailian` / `openai_compatible` / `gemini` / `custom`，DB CHECK）/ `model` / `base_url` / `temperature` / `max_tokens` / `timeout_sec` / `fallback_model` / `enabled` / `note`。
- **敏感项**：`apiKey` 落 `config` jsonb，复用 `domain/src/config/mask.ts`——接口整键剥除不回显、提交留空=不改；未单独配置则运行时回落全局 `LLM_API_KEY`（`base_url` 同理回落 `LLM_BASE_URL`）。
- **接口与权限**：`ModelConfigController /system/models`：`GET /`（列表，敏感项已掩码）、`GET /options`（provider 候选）、`PATCH /:agentCode`（保存，`@RequireCapability('setting:edit')`）；页面仅 `system_admin` 可见可写（`sysOnly` + 行操作 `adminOnly`），写动作入审计。
- **路由与降级**：出域模型/MCP 调用统一经 AI 安全网关、按地域路由（海外经新加坡、境内经广州）；`fallback_model` 为空时降级为「模板 + 人工兜底」（§10.1 Model Router 口径）。
- **当前阶段**：`agent-core` 为占位实现，本阶段交付到「配置可维护 + 可读回」为止；运行时接入后由 Model Router 按 `agent_code` 读取本表生效，业务单体不直接写 LLM 调用（见 §10.1）。

---

## 11. 跨境合规设计

### 11.1 上线门禁（M9-07）

`compliance_gate` 单组织一行，三要素齐备方可持续对**真实客户数据**启用跨境链路：

1. **PIA 已出具并签署**（`piaApproved`）；
2. **出境路径已确认**（`exportPathConfirmed`）；
3. **法定路径三选一**（`lawfulBasis`）：`security_assessment`（国家网信办安全评估）/ `standard_contract`（个人信息出境标准合同备案）/ `certification`（个人信息保护认证）。

未齐备则 `evaluateCrossBorderGate` 返回 `mode='sample_only'`（仅脉样样本联调）并附**拒绝原因列表**，绝不静默放行真实数据出境。页面入口：`GET /compliance/gate(/items)` + `POST /compliance/gate/attest`（`compliance:manage`）。

### 11.2 出境字段白名单

| 字段代码 | 中文名 | 出境 |
| --- | --- | --- |
| `domain` | 企业域名 | 允许 |
| `publicCompanyName` | 公开企业名称 | 允许 |
| `publicProfileUrl` | 公开主页链接 | 允许 |
| 姓名/邮箱/电话/地址/聊天原文/护照号等 PII | — | **禁止**（留广州主库） |

清单与 `packages/domain/src/ferry/task.ts` 的 `EXPORTABLE_FIELDS` 同源；`GET /compliance/export-manifest(/rows)` 导出可读清单；页面一律展示中文名（`EXPORTABLE_FIELD_LABEL`），不直出字段码。

### 11.3 双向流动与法域

- **出境（穗 → SG）**：仅去程任务指令（含非个人检索键），受 PIPL 约束，必过门禁 + DLP；
- **进境（SG → 穗）**：仅回传审核合格结论（`sg_review_staging`：询盘/背调）、结果/元数据/截图引用；新加坡侧受 PDPA 约束，原始件留 SG OSS，不摆渡回主库；
- **硬红线**：制裁/出口管制/高风险国筛查为强制项，命中不得判“通过”，不可被关闭（domain 层常量与 UI 均不提供开关）；
- **采集侧强制项**：`authorizedAccountsOnly`、`honorPlatformTerms`、`dataMinimization`（+ 可删除）为合规强制，不可关闭；
- **触达侧**：承诺类内容与群发需 `consent_record` 前置校验，撑回即刻停止触达；通道合规（SPF/DKIM/DMARC）影响 M3-04-05 判定。

详见 `docs/compliance/` 与 `docs/新加坡采集审核与跨境摆渡详解_V1.0.md`（这些文档仍用旧编号，对照见 §3.2）。

---

## 12. 部署与运维设计

### 12.1 本地/单机栈（`infra/docker-compose.yml`）

| 服务 | 镜像/构建 | 端口 | 说明 |
| --- | --- | --- | --- |
| `redis` | redis:7-alpine | 6379 | `--appendonly yes`，healthcheck `redis-cli ping` |
| `icap-api` | `infra/Dockerfile.api` | 3001 | `env_file: ../.env`，`depends_on: redis(healthy)`，`restart: unless-stopped` |
| `agent-core` | `infra/Dockerfile.agent` | 3002 | 同上 |
| `web` | `infra/Dockerfile.web` | 8080→80 | nginx 静态 + 反代（`infra/nginx.conf`） |
| `postgres` | 注释位（pgvector/pgvector:pg16） | 5432 | 本地无独立 PG 时启用；**生产主库为 RDS PostgreSQL 16，不进容器** |

### 12.2 发布与回退

`infra/deploy.sh`（构建镜像 → 健康检查 → 切流）与 `infra/rollback.sh`（回到上一版本镜像）；新加坡采集节点单独一份 compose（crawler-worker + OSS CRR 配置）。开发环境重启：`restart_icap.cmd` / `scripts/restart_icap.ps1`（分别拉起 icap-api 与 web，日志落 `log/api.log`、`log/web.log`）。

### 12.3 运维可观测

- **M9-06 数据库自检**：逐项检查表/约束/索引/种子数据/权限基线，输出“仅问题项 + 处理入口 + 导出报告”（`GET /dbcheck*`）；
- **M1-03 admin 工作台**：采集/出站失败、摆渡死信（DLQ）、通道告警集中处理；
- **M9-02 摆渡统计**：`GET /ferry/stats`（积压/成功/失败/死信）；
- **审计导出**：`GET /guardrail/audit/export`；
- **回归探针**：`.selftest/` 下大量自检脚本，可随时重跑比对实库与页面一致性（清单见 §16.2）。

### 12.4 备份与保留策略

主库：RDS 自动备份 + 逻辑备份（迁移前必手动备份）；OSS：脉样/快照/原始件按区域保留；审计表：`agent_audit_event` 保留不少于 2 年且仅追加；软删：不物理删除，保证可追溯与可恢复。

---

## 13. 质量保障设计

### 13.1 四道静态/动态门

| 门 | 命令 | 当前结果 |
| --- | --- | --- |
| 类型 | `pnpm typecheck` | 10/10 工程成功 |
| 构建 | `pnpm build` | 7/7 成功（web vite 3696 modules） |
| 代码质量 | `pnpm lint` | 0 errors（仅 4 个历史 unused-disable warning） |
| 单元/集成测试 | `pnpm test`（或 `node .selftest/run_api_tests.mjs`） | @icap/api 21 文件 / 183 测试全绿 |

> 说明：`pnpm test` 经 turbo 非交互 shell 执行时不加载 `.env`，会报 `SASL: ... client password must be a string`（非代码缺陷）；需先导出环境变量或改用 `.selftest/run_api_tests.mjs`。

CI：`.github/workflows/ci.yml` 跑 lint → typecheck → build → test。代码风格：Prettier（`.prettierrc.json`）+ ESLint 9 flat config（`eslint.config.mjs`），含自定义规则 `icap/no-raw-time-constants`（禁止裸时间常量，强制走工作日历）。

### 13.2 测试分层

- **domain 单测**（与源码同目录 `*.test.ts`）：状态机、阶段门、触达门、三道关、查重、授权判定、风控项、摆渡幂等/防环、合规门禁、快照/熔断；因 domain 无 IO，可脱库运行；
- **api 测试**（vitest）：控制器与服务层真实库行为（需 `.env` 与实库）；
- **页面/流程自检**（`.selftest/*.mjs`）：每个模块均有对应自检（如 `diligence_*`、`followup_*`、`ferry_selfcheck`、`guardrail_list_selfcheck`、`timeline_selfcheck`、`workbench_timeout_selfcheck`）；
- **浏览器抽检**（可选）：通过 Browser 代理核实渲染结果（历史成果存 `.selftest/v_*.png`）。

### 13.3 已知风险与建议

1. `package.json` 的 `clean` 脚本含 `rm -rf node_modules`，在 Windows/PowerShell 下不可用且具破坏性，建议改为跨平台实现或移除；
2. M3-01 页面语义已改为“转化漏斗”，但路由 key 仍为 `diligence`（按“不明确则保留”原则未改 URL，避免历史链接与工作台跳转失效），后续若变更需同步 `workbench_task_config.target_route` 与 `home.route_by_role`；
3. 历史文档（PRD V1.5 / PDP V1.0 / migration 0001..0056）保留旧编号，引用时必须叠加 §3.2 对照表；
4. `person` 表无表级注释（其余 48 表均有），已列入下次迁移补齐项。

---

## 14. 术语与定义

| 术语 | 定义 |
| --- | --- |
| 询盘（inquiry） | 从渠道获得的潜在采购意向；`inquiry_raw` 是原始件，`inquiry` 是过三道关后的有效主对象 |
| 三道关 | 过滤 → 识别 → 查重的入库强制关口，结论为 accepted / review / rejected |
| 废单 | 过滤拦截件，保留可申诉；申诉成立则回写为有效询盘 |
| 有效询盘 | 通过三道关并可在 M2-01 查看、可分派的询盘 |
| 8 级漏斗 | S1 询盘采集、S2 询盘审核、S3 线索分派、S4 背调、S5 商机跟进、S6 报价、S7 寄样、S8 赢单 |
| 子阶段 | S5 内部的 S5-1 首响 / S5-2 二次跟进 / S5-3 三次跟进（仅相邻推进） |
| 阶段跃迁前置门 | 前进边必须齐备上一阶段成果凭证的判定（§6.2） |
| 触达门 | 判定“能否主动发件”的门，只认 `approved`（红线未解除一律拦） |
| 凭证 | 支撑阶段结论的单据：背调报告、已发草稿、已批报价、寄样记录、赢单确认 |
| 私海 / 公海 | 已归属某销售的询盘集 / 未归属可认领队列；权威关系存 `ownership` |
| 回收 | 保护期内未有效跟进则退回公海（可伴退单回 S3） |
| 背调 | 多渠道取证的客户判断，输出 8 层证据链 + 绿/黄/红 + 合规筛查 |
| 红线 | 制裁/管制/高风险国/支付异常等强制阻断项，命中不得判“通过” |
| 承诺类内容 | 草稿中构成价格/交期/质保等法律意义承诺的内容（`tier=commit`），需更高级审定 |
| 知识主数据 | `knowledge_entry` 为全平台唯一知识源，带证据等级与验证人，AI 只能引用 verified |
| 能力点（capability） | 形如 `inquiry:view` 的权限最小单位，由控制器声明、后端裁决 |
| scope | 数据范围 self/team/department/company；与 `person.class` 推导的职级范围取窄 |
| 严格上级 | 在下级闭包内且非本人（用于赢单确认、审批、会签不得同人） |
| 会签（countersign） | 职能维度的并列审批节点（finance 必签 / product 非标加签），按 `quotation_signer` 指定账号派单、飞书提醒 |
| 摆渡（ferry） | 广州 ↔ 新加坡之间的任务化数据传输机制（OSS CRR + HTTPS 回调） |
| DLQ | 死信队列，重试耗尽的摆渡任务集 |
| PIA | 个人信息保护影响评估（门禁三要素之一） |
| Outbox | 与业务变更同事务写入的事件表，由 relay 投递队列 |
| 熔断 | 一键停止 Agent 自动动作的开关 |
| 快照 | 破坏性批量操作的前镜像记录，支持审批与回滚 |
| trace_id | 串联一次请求/一次 AI 判定全部副作用的全链路标识 |
| 规划中 | 菜单/规格已占位但代码尚未实现的条目 |

---

## 15. 与需求/设计原则文档的差异及遗留项

### 15.1 编号口径差异

PRD V1.5 与 PDP V1.0 按开发批次编号模块，与本 SDD 的导航顺序编号不一致。影响范固仅限“编号字符串”，不改变业务语义；映射见 §3.2。引用旧文档时必须叠加对照表阅读。

### 15.2 结构调整（去重归并）

- **审核三问归位**：“规则、流程、凭证”三个层面统一归 M6（只定规则），业务执行留在 M3/M2 对应页；风控设置（M6-08）与境外审核规则（M6-09）从原系统设置模块上提为业务规则。
- **经营看板独立**：BI 不再是今日工作台的子页，而是 M4 一级模块（含 M4-06 预警与建议）。
- **账户自助与系统治理分家**：M10 只留本人自助（改登录名/改密码），登录防护与会话生命周期归 M9-09。
- **工具箱上移**：M8 紧跟知识库，定位收敛为“只读计算 + 文本安全检测”，不写业务库。

### 15.3 规划中（未实现）条目清单

| 编号 | 条目 | 状态 |
| --- | --- | --- |
| M3-01-04 | 存量复检 | 规划中 |
| M3-04-04 | 跟进标准流程引擎（72 小时 / 1 周 / 2 周 / 1 月） | 规划中 |
| M3-04-06 | 沟通质检 | 规划中 |
| M3-05-02 | PI / 合同（一期人工上传归档） | 规划中 |
| M3-06-02 | 样品费用政策矩阵 | 规划中 |
| M3-06-03 | 样品物流跟踪 | 规划中 |
| M4-05-01 / M4-05-02 | 市场洞察（智能体）/ 自动经营报告 | 规划中 |
| M8-08 / M8-09 / M8-10 | 客户当地时间与作息 / 贸易术语换算 / 毛利反推 | 规划中 |
| M9-09 | 二次因子验证码完整能力 | 待二期开发 |
| M11-04 | 扫码 / 免登登录（统一身份） | 二期 |

---

## 16. 附录

### 16.1 交付清单

| 文件 | 内容 |
| --- | --- |
| `docs/ICAP_SDD_V2.0.md` | 本文档 |
| `docs/ICAP系统设计思维导图V2.0.pos` | 258 节点（5 个一级分支 / 60 页面 / 98 功能点） |
| `docs/ICAP_DD_V2.0.xlsx` | 数据字典，13 sheet：说明 / 表清单 / 字段明细 / CHECK 取值域 / 外键 / 唯一约束 / 索引 / 触发器 / 物化视图 / 角色 / 能力点矩阵 / 模块与页面索引 / 三级功能点 |
| `docs/简历_独立项目经验简介.md` | 基于本文档与数据字典派生的独立项目经验简介（精简版 / 标准版 / 量化指标 / 电梯陈述） |
| `docs/ICAP_UTM_V2.0.md` | 用户培训手册（1124 行，9 章：快速上手 / 岗位日常 / 机制集中说明 16 节 / 分模块指引 60 页 / 8 个场景实操 / 报错速查 / FAQ / 附录） |
| `packages/db/migrations/0057_module_renumber_v2.sql` | 编号口径与新路由对齐落库 |

### 16.2 事实来源与自检脚本（`.selftest/`）

| 脚本 | 作用 | 产出 |
| --- | --- | --- |
| `dump_schema.mjs` | 从实库导出完整 schema | `schema_dump.json`、`comments_with_codes.txt` |
| `table_inventory.mjs` | 表清单与列数/注释摘要 | `table_inventory.out.txt` |
| `matview_check.mjs` | 物化视图与旧编号注释复核 | `matview_check.out.txt` |
| `api_inventory.mjs` | 扫描控制器源码得路由与能力点 | `api_inventory.out.txt`（269 行）、`nocap.txt` |
| `perm_inventory.mjs` / `deny_detail.mjs` | 角色/能力点/deny/取值分布/设置键 | `perm_inventory.out.txt`、`deny_detail.out.txt` |
| `v2_route_check.mjs` | 菜单-路由-PAGE_SPECS 一致性 | `v2_route_check.out.txt` |
| `code_refs_check.mjs` / `dup_code_check.mjs` | 源码中编号合法性与重复 | 对应 `*.out.txt` |
| `gen_comment_renumber.mjs` / `verify_renumber.mjs` / `reapply_0057.mjs` | 注释重写与迁移复核 | `comment_renumber.sql`、`verify_renumber.out.txt` |
| `gen_mindmap_v2.mjs` | 由 menu.ts 生成 V2.0 思维导图 | `docs/ICAP系统设计思维导图V2.0.pos`、`log/_mindmap_v2_tree.txt` |
| `dd_data.mjs` | 角色/能力点矩阵/菜单编号/物化视图/取值域释义导出 | `dd_aux.json`、`dd_pages.txt` |
| `gen_dd_xlsx.py` / `verify_dd_xlsx.py` | 由 `schema_dump.json` + `dd_aux.json` 生成并回读校验数据字典 | `docs/ICAP_DD_V2.0.xlsx`、`dd_verify.txt` |
| `utm_check.mjs` | 培训手册行数、罕见/扩展汉字、可疑错字、模块编号合法性、页面索引行数 | 控制台回执 |
| `utm_singles.mjs` | 只出现一次的 CJK 字符清单（转写错字启发式） | `utm_singles.txt` |
| `utm_quotes.mjs` | 手册引用的每条界面提示原文必须能在源码/配套文档中查到（模板句登记来源） | 控制台回执 |
| `run_api_tests.mjs` | 注入 .env 后跑 api 测试 | 测试输出 |

### 16.3 版本记录

| 版本 | 日期 | 变更 |
| --- | --- | --- |
| V2.0 | 2026-12-17 | 首版全量总体设计说明；按 V2.0 模块编号（一级 M1..M11 = 导航顺序）重写功能结构；同步交付思维导图 V2.0、数据字典 V2.0、migration 0057 |
| V2.0a | 2026-12-18 | 新增同批交付物 `docs/ICAP_UTM_V2.0.md`（用户培训手册）入 §1.3 / §16.1 / §16.2；§14 术语表「阱断项」修正为「阻断项」 |
| （前序） | — | 项目此前无独立 SDD 文档；需求与设计原则分别由 PRD V1.5、PDP V1.0 承载 |

---

**文档结束。** 如需按模块拆分为子文档、补充时序图或导出 PDF/DOCX，可在此基线上直接派生。

> 依据库：`pg01`（PostgreSQL 16.16, compiled by Visual C++ build 1944, 64-bit）· 采集时间 2026-12-07 · 与 `emo-amp/db/prisma/migrations` 0001–0020 实建结构一致。
> 本字典由 `pg_catalog` 实时反查生成，非人工撰写清单：字段、类型、默认值、可空、约束、索引、RLS 策略、触发器均为库内当前状态。

## 版本与修订说明

| 版本 | 日期 | 修订内容 |
| --- | --- | --- |
| V1.0 | 2026-11-27 | 首版。随 `pg01` 在 PostgreSQL 16.16 上重建完成，全量反查迁移 0001–0007 的 14 张表生成。 |
| V2.0 | 2026-12-07 | 全量重生成：反查迁移 0001–0020 现网 23 张表。相较 V1.0，删除 0013 已废弃的 `customer/contact/ownership/draft` 客户实体族，新增询盘主链（`inquiry` 扩至 52 列、`inquiry_draft`、`channel_account`）、五套规则（`inbound_filter_rule`/`inquiry_dedup_rule`/`scoring_rule`/`diligence_rule`/`assign_rule`）、身份权限（`role_permission`、person 五角色）、信息管理主数据（`master_data_ledger`/`md_source_config`、`customer` 主数据镜像、`marketing_staff`、`sales` 主数据化）与合规 `consent_record`；漏斗口径升级为七级 stage。 |

## 一、数据库环境

| 项 | 内容 |
| --- | --- |
| 数据库实例 | PostgreSQL 16.16, compiled by Visual C++ build 1944, 64-bit |
| 数据库 / 属主 | pg01 / postgres |
| 字符集 / 排序规则 | UTF8 / Chinese (Simplified)_China.936 |
| 时区 | Asia/Shanghai |
| 扩展 | pgcrypto 1.3、plpgsql 1.0、vector 0.8.7 |
| Schema | public（23 张表） |
| 应用连接角色 | `emo_app`（非属主、NOSUPERUSER / NOINHERIT），每个会话必须先 `SET app.org_id`；未设置时按策略不可见任何行 |

## 二、数据表说明表（总览）

> 按业务域排列；规模为采集时刻的真实 `count(*)` 与字段/索引/约束数。

| # | 表名 | 中文名 | 所属模块 | 规模（行 / 字段 / 索引 / 约束） | RLS | 职责说明 |
| :--: | --- | --- | --- | :--: | :--: | --- |
| 1 | `org` | 租户/组织（法人·BU） | 组织与身份 | 1 / 8 / 2 / 2 | 是 | 租户根节点：组织编码、名称、数据驻留地域（cn-gz / sg）与部门树根。所有业务表按 org_id 做行级隔离；本表以 id 作为隔离键。 |
| 2 | `department` | 部门树 | 组织与身份 | 12 / 8 / 4 / 5 | 是 | 三层部门树（1=公司、2=部门、3=组），parent_id 自引用；沿用原系统 12 行数据，为 M5 分派提供组织边界与区域（region）标记。 |
| 3 | `person` | 员工账号 | 组织与身份 | 14 / 18 / 7 / 7 | 是 | 员工登录账号主表（原 person 14 行保留，明文口令改为 pgcrypto bcrypt）；承载 M16-02 五角色、上下级汇报线、改密策略与登录信息。 |
| 4 | `marketing_staff` | 市场部人员业务属性 | 组织与身份 | 4 / 15 / 3 / 7 | 是 | 与 person 1:1 的市场部人员业务扩展（岗位/负责渠道/负责区域/待办容量）；HR 通用信息仍在 person，本表只补业务属性。 |
| 5 | `sales` | 业务员主数据（分派候选） | 组织与身份 | 12 / 25 / 7 / 11 | 是 | M5 分派候选池 = 销售部人员主数据（外部 HR/CRM 生成，本系统只做导入并表）：语种/区域/产品线 + 负载 + 资深 + 历史转化率。 |
| 6 | `role_permission` | 角色权限矩阵 | 组织与身份 | 49 / 8 / 3 / 5 | 是 | M16-02 能力点授权矩阵：capability 为系统能力点，effect=allow/deny（deny 优先不可绕过），scope 决定生效范围（self/subtree/org）。 |
| 7 | `customer` | 客户主数据镜像 | 信息管理（主数据） | 8 / 24 / 6 / 12 | 是 | 外部 CRM 客户主数据镜像（本系统只导入并表，不作客户经营实体）：用于询盘客户识别/查重与分派 owner 沿用；含归属业务员与并表结论。 |
| 8 | `master_data_ledger` | 主数据采集台账 | 信息管理（主数据） | 21 / 23 / 4 / 7 | 是 | 外部 API 同步与文档导入的每一行留痕：raw/normalized 双快照，Agent 判 created/merged 落库、review 转人工、discarded 须人工确认，含命中键与 prompt 快照。 |
| 9 | `md_source_config` | 主数据外部源配置 | 信息管理（主数据） | 2 / 20 / 3 / 8 | 是 | 外部源端点/凭据尾号/字段映射/同步频率配置；P1 不发起真实握手，mock_payload 即模拟返回。 |
| 10 | `channel_account` | 渠道接入账号 | M1 全渠道采集 | 0 / 19 / 3 / 9 | 是 | M1 渠道接入账号：授权状态/频控/预热阶段/独立 IP/凭据登记是 M11-05 通道合规与发送判定依据；region 标采集执行地（cn 广州 / sg 新加坡）。 |
| 11 | `inquiry` | 询盘（P1 唯一主对象） | M2 询盘识别与主链 | 0 / 52 / 12 / 17 | 是 | 询盘主表：四道关状态（过滤/客户识别/查重/背调）+ 七级漏斗 stage + 归属与分派留痕 + handled_by 处理人快照；客户名与 CRM 编号为字段，不设客户实体表；embedding 支撑相似询盘与语义去重。 |
| 12 | `inquiry_draft` | 首响草稿 | M6 AI 首响与跟进 | 0 / 14 / 2 / 7 | 是 | 一条询盘一份首响草稿：恒 pending_review 不自动发送；分接待档 info 与承诺档 commit；重复询盘判出后置 voided 留审计。 |
| 13 | `evidence_entry` | 知识证据条目 | M13 知识库与证据分级 | 0 / 13 / 3 / 6 | 是 | 可对外引用的知识条目及证据等级：仅 is_confirmed=true 且等级 confirmed/multi 且置信度达标者允许被 AI 对外承诺；embedding 支撑 RAG 召回。 |
| 14 | `inbound_filter_rule` | 入站筛选规则 | 五套规则（M1-13） | 1 / 15 / 3 / 8 | 是 | 入站过滤规则：rule_text 作为筛选 Agent 的用户 prompt，其余列为可执行参数（四态判定口径）；保存即生效。 |
| 15 | `inquiry_dedup_rule` | 询盘查重规则 | 五套规则（M5 查重） | 1 / 12 / 3 / 9 | 是 | 查重规则：rule_text 即查重 Agent 的 prompt；窗口默认 15 天，客户维度（强键）与内容维度（相似度阈值）独立判定。 |
| 16 | `scoring_rule` | 评分分级规则 | 五套规则（M2 分级） | 1 / 16 / 2 / 7 | 是 | 评分分级规则：rule_text 即评分 Agent 的 prompt；五维权重与 A/B/C/D 阈值为可执行参数，保存即生效。 |
| 17 | `diligence_rule` | 背调规则 | 五套规则（M4 背调） | 1 / 13 / 2 / 5 | 是 | 背调规则：rule_text 即背调 Agent 的 prompt；红线词命中即 reject 且不可被 prompt 豁免。 |
| 18 | `assign_rule` | 分派规则 | 五套规则（M5 分派） | 1 / 13 / 2 / 8 | 是 | 分派规则：rule_text 即分派 Agent 的 prompt；语言/区域/产品线/负载/等级为可执行参数，防撞单为硬约束。 |
| 19 | `crossborder_task` | 跨境任务 | A9 跨境控制面（广州） | 0 / 16 / 4 / 6 | 是 | 广州侧权威任务状态机：对外 task_uid（UUID）幂等键、出境检索键最小化（仅非 PII）、租约心跳、重试上限与 DLQ、回程结果 OSS 引用、applied_attempt 保证重复回调不二次生效。 |
| 20 | `agent_policy` | 智能体权限策略 | M15 运行时安全 | 11 / 10 / 2 / 6 | 是 | 动作×作用域的策略表：allow/ask/deny 三态，is_hard_rule=true 的规则系统强制、业务不可降级为 allow；matcher 承载 OPA/Cedar 条件表达式。 |
| 21 | `agent_audit_event` | 智能体审计事件 | M15 运行时安全 | 0 / 10 / 3 / 4 | 是 | 全链路审计（意图→规划→授权→工具→产出）仅追加表：UPDATE/DELETE 被触发器 deny_audit_mutation() 拒绝，保留期 ≥ 2 年。 |
| 22 | `data_snapshot` | 数据快照与回滚 | M15 运行时安全 | 0 / 9 / 3 / 3 | 是 | 变更前后快照：按 trace_id + round 支持整轮回滚；批量变更超阈值时必须记录审批人（approved_by）。 |
| 23 | `consent_record` | 同意台账（GDPR/PIPL） | M11 合规 | 0 / 9 / 3 / 5 | 是 | M11-04 同意与退订台账：退订按目的地址哈希生效，禁止对未同意用途营销/事务消息越权发送。 |

合计 23 张表、370 个字段、86 个索引、164 条约束、24 条 RLS 策略；当前数据行合计 139 行。

## 三、表间关系（外键）

| 子表 | 外键列 | 父表 | 更新 / 删除规则 |
| --- | --- | --- | --- |
| `agent_audit_event` | org_id | `org` | ON UPDATE CASCADE / ON DELETE RESTRICT |
| `agent_policy` | org_id | `org` | ON UPDATE CASCADE / ON DELETE SET NULL |
| `assign_rule` | org_id | `org` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `assign_rule` | updated_by | `person` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `channel_account` | org_id | `org` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `consent_record` | org_id | `org` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `crossborder_task` | org_id | `org` | ON UPDATE CASCADE / ON DELETE RESTRICT |
| `customer` | merged_into_id | `customer` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `customer` | org_id | `org` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `customer` | owner_sales_id | `sales` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `customer` | updated_by | `person` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `data_snapshot` | org_id | `org` | ON UPDATE CASCADE / ON DELETE RESTRICT |
| `department` | org_id | `org` | ON UPDATE CASCADE / ON DELETE RESTRICT |
| `department` | parent_id | `department` | ON UPDATE CASCADE / ON DELETE SET NULL |
| `diligence_rule` | org_id | `org` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `diligence_rule` | updated_by | `person` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `evidence_entry` | org_id | `org` | ON UPDATE CASCADE / ON DELETE RESTRICT |
| `inbound_filter_rule` | org_id | `org` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `inbound_filter_rule` | updated_by | `person` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `inquiry` | assigned_by_person_id | `person` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `inquiry` | channel_account_id | `channel_account` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `inquiry` | org_id | `org` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `inquiry` | owner_customer_id | `customer` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `inquiry` | owner_person_id | `person` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `inquiry` | owner_sales_id | `sales` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `inquiry_dedup_rule` | org_id | `org` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `inquiry_dedup_rule` | updated_by | `person` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `inquiry_draft` | inquiry_id | `inquiry` | ON UPDATE NO ACTION / ON DELETE CASCADE |
| `inquiry_draft` | org_id | `org` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `inquiry_draft` | reviewed_by | `person` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `marketing_staff` | org_id | `org` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `marketing_staff` | person_id | `person` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `marketing_staff` | updated_by | `person` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `master_data_ledger` | decided_by | `person` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `master_data_ledger` | org_id | `org` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `md_source_config` | org_id | `org` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `md_source_config` | updated_by | `person` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `person` | dept_id | `department` | ON UPDATE CASCADE / ON DELETE RESTRICT |
| `person` | org_id | `org` | ON UPDATE CASCADE / ON DELETE RESTRICT |
| `person` | super_id | `person` | ON UPDATE CASCADE / ON DELETE SET NULL |
| `role_permission` | org_id | `org` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `sales` | merged_into_id | `sales` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `sales` | org_id | `org` | ON UPDATE CASCADE / ON DELETE RESTRICT |
| `sales` | person_id | `person` | ON UPDATE CASCADE / ON DELETE RESTRICT |
| `sales` | updated_by | `person` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `scoring_rule` | org_id | `org` | ON UPDATE NO ACTION / ON DELETE NO ACTION |
| `scoring_rule` | updated_by | `person` | ON UPDATE NO ACTION / ON DELETE NO ACTION |

## 四、逐表数据字典

### 4.1 租户/组织（法人·BU） — `org`

- **模块**：组织与身份
- **职责**：租户根节点：组织编码、名称、数据驻留地域（cn-gz / sg）与部门树根。所有业务表按 org_id 做行级隔离；本表以 id 作为隔离键。
- **规模**：1 行 / 8 字段 / 2 索引 / 2 约束
- **行级安全**：已启用（`tenant_iso` ALL）
- **要点**：租户是「内部多组织」语义（法人/BU/区域），不是对外 SaaS 租户：无公开注册与公开分享。库内 org.code 真值为 gz-hq。

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `code` | varchar(64) | NO |  | UQ | 组织编码，全局唯一（如 gz-hq） |
| `name` | varchar(200) | NO |  |  | 组织名称 |
| `region` | varchar(32) | NO | 'cn-gz' |  | 数据驻留地域：cn-gz / sg（PDP V3.5 双地域） |
| `root_dept_id` | int | YES |  |  | 该租户的部门树根节点（department.id） |
| `is_active` | bool | NO | true |  | 是否启用 |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `org_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `org_code_key` | UNIQUE | `UNIQUE (code)` |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `org_code_key` | `CREATE UNIQUE INDEX org_code_key ON public.org USING btree (code)` |
| `org_pkey` | `CREATE UNIQUE INDEX org_pkey ON public.org USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.org FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.2 部门树 — `department`

- **模块**：组织与身份
- **职责**：三层部门树（1=公司、2=部门、3=组），parent_id 自引用；沿用原系统 12 行数据，为 M5 分派提供组织边界与区域（region）标记。
- **规模**：12 行 / 8 字段 / 4 索引 / 5 约束
- **行级安全**：已启用（`tenant_iso` ALL）
- **要点**：原系统 12 行部门数据（含 id 13/14 的两行）原样保留，未重排 id；组织归属由迁移 0001 按销售部子树推导。

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `name` | varchar(100) | NO |  | UQ（组合） | 部门名称 |
| `level` | int | NO |  |  | 层级：1=公司 2=部门 3=组（沿用原数据语义） |
| `parent_id` | int | YES |  | UQ（组合）·FK→department | 上级部门（自引用，根节点为 NULL） |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |
| `org_id` | int | NO |  | UQ（组合）·FK→org | 所属租户（RLS 隔离键） |
| `region` | varchar(32) | YES |  |  | 区域/BU 标记，供 M5 分派规则匹配 |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `department_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `department_org_id_parent_id_name_key` | UNIQUE | `UNIQUE (org_id, parent_id, name)` |
| `department_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id) ON UPDATE CASCADE ON DELETE RESTRICT` |
| `department_parent_id_fkey` | FOREIGN KEY | `FOREIGN KEY (parent_id) REFERENCES department(id) ON UPDATE CASCADE ON DELETE SET NULL` |
| `department_level_check` | CHECK | CHECK（level >= 1） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `department_org_id_idx` | `CREATE INDEX department_org_id_idx ON public.department USING btree (org_id)` |
| `department_org_id_parent_id_name_key` | `CREATE UNIQUE INDEX department_org_id_parent_id_name_key ON public.department USING btree (org_id, parent_id, name)` |
| `department_parent_id_idx` | `CREATE INDEX department_parent_id_idx ON public.department USING btree (parent_id)` |
| `department_pkey` | `CREATE UNIQUE INDEX department_pkey ON public.department USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.department FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.3 员工账号 — `person`

- **模块**：组织与身份
- **职责**：员工登录账号主表（原 person 14 行保留，明文口令改为 pgcrypto bcrypt）；承载 M16-02 五角色、上下级汇报线、改密策略与登录信息。
- **规模**：14 行 / 18 字段 / 7 索引 / 7 约束
- **行级安全**：已启用（`tenant_iso` ALL）
- **要点**：password_hash 由 bcrypt（pgcrypto crypt）生成，校验方式是 `crypt(输入, hash) = hash`；14 行原始账号已全部改造完成。字段序号 3 空缺为历史删除列留下的 attnum 间隙，不影响使用。

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `username` | varchar(50) | NO |  | UQ（组合） | 登录名，租户内唯一 |
| `real_name` | varchar(50) | YES |  |  | 姓名 |
| `class` | int | NO |  |  | 用户级别（原字段保留）：数字越小级别越高，0=admin 1=总经理 2=一级部门经理 |
| `job` | varchar(100) | YES |  |  | 职务 |
| `dept_id` | int | NO |  | FK→department | 所属部门 |
| `super_id` | int | YES |  | FK→person | 直属上级（自引用，汇报线） |
| `phone` | varchar(20) | YES |  |  | 联系电话 |
| `email` | varchar(100) | YES |  |  | 邮箱（租户内非空值唯一，见部分唯一索引 person_org_email_key） |
| `status` | int | NO | 1 |  | 状态（原字段保留）：1=在职 0=离职；离职触发客户交接（M5） |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |
| `org_id` | int | NO |  | UQ（组合）·FK→org | 所属租户（RLS 隔离键） |
| `role` | varchar(32) | NO | 'ops_specialist' |  | M16-02 五角色：system_admin 系统管理员 / gm 总经理 / marketing_manager 市场部经理 / ops_supervisor 运营主管 / ops_specialist 运营专员 |
| `password_hash` | text | NO |  |  | bcrypt 口令（pgcrypto crypt）；明文列已删除 |
| `last_login_at` | timestamptz | YES |  |  | 最近登录时间 |
| `pwd_changed_at` | timestamptz | YES |  |  | M16-01：NULL=从未改过初始口令（首次登录提示改密，可跳过）；非 NULL=用户已自行改密 |
| `must_change_password` | bool | NO | false |  | M16-01：管理员重置口令后置 true，下次登录强制改密 |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `person_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `person_org_id_username_key` | UNIQUE | `UNIQUE (org_id, username)` |
| `person_dept_id_fkey` | FOREIGN KEY | `FOREIGN KEY (dept_id) REFERENCES department(id) ON UPDATE CASCADE ON DELETE RESTRICT` |
| `person_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id) ON UPDATE CASCADE ON DELETE RESTRICT` |
| `person_super_id_fkey` | FOREIGN KEY | `FOREIGN KEY (super_id) REFERENCES person(id) ON UPDATE CASCADE ON DELETE SET NULL` |
| `person_role_check` | CHECK | CHECK（role 取值 ∈ {system_admin, gm, marketing_manager, ops_supervisor, ops_specialist}） |
| `person_status_check` | CHECK | CHECK（status 取值 ∈ {0, 1}） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `person_dept_id_idx` | `CREATE INDEX person_dept_id_idx ON public.person USING btree (dept_id)` |
| `person_org_email_key` | `CREATE UNIQUE INDEX person_org_email_key ON public.person USING btree (org_id, email) WHERE (NULLIF((email)::text, ''::text) IS NOT NULL)` |
| `person_org_id_idx` | `CREATE INDEX person_org_id_idx ON public.person USING btree (org_id)` |
| `person_org_id_role_idx` | `CREATE INDEX person_org_id_role_idx ON public.person USING btree (org_id, role)` |
| `person_org_id_username_key` | `CREATE UNIQUE INDEX person_org_id_username_key ON public.person USING btree (org_id, username)` |
| `person_pkey` | `CREATE UNIQUE INDEX person_pkey ON public.person USING btree (id)` |
| `person_super_id_idx` | `CREATE INDEX person_super_id_idx ON public.person USING btree (super_id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.person FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.4 市场部人员业务属性 — `marketing_staff`

- **模块**：组织与身份
- **职责**：与 person 1:1 的市场部人员业务扩展（岗位/负责渠道/负责区域/待办容量）；HR 通用信息仍在 person，本表只补业务属性。
- **规模**：4 行 / 15 字段 / 3 索引 / 7 约束
- **行级安全**：已启用（`tenant_iso` ALL）

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | NO |  | FK→org | 所属租户（RLS 隔离键） |
| `person_id` | int | NO |  | UQ·FK→person | 关联 person（本系统登录人员）；person 由 HR 维护，本系统只读其通用字段 |
| `post` | varchar(64) | NO | '' |  | 岗位 |
| `channels` | text[] | NO | '{}' |  | 负责渠道数组 |
| `regions` | text[] | NO | '{}' |  | 负责区域数组 |
| `max_load` | int | NO | 50 |  | 待办容量上限 |
| `current_load` | int | NO | 0 |  | 当前待办数 |
| `is_active` | bool | NO | true |  | 是否启用 |
| `data_origin` | varchar(16) | NO | 'manual' |  | 数据来源标记 |
| `external_ref` | varchar(128) | YES |  |  | 外部系统主键/来源引用 |
| `remark` | text | NO | '' |  | 备注 |
| `updated_by` | int | YES |  | FK→person | 最后修改人（person.id） |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `marketing_staff_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `marketing_staff_person_key` | UNIQUE | `UNIQUE (person_id)` |
| `marketing_staff_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id)` |
| `marketing_staff_person_id_fkey` | FOREIGN KEY | `FOREIGN KEY (person_id) REFERENCES person(id)` |
| `marketing_staff_updated_by_fkey` | FOREIGN KEY | `FOREIGN KEY (updated_by) REFERENCES person(id)` |
| `marketing_staff_load_check` | CHECK | CHECK（max_load > 0 AND current_load >= 0） |
| `marketing_staff_origin_check` | CHECK | CHECK（data_origin 取值 ∈ {manual, external_api, import, seed}） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `marketing_staff_org_idx` | `CREATE INDEX marketing_staff_org_idx ON public.marketing_staff USING btree (org_id)` |
| `marketing_staff_person_key` | `CREATE UNIQUE INDEX marketing_staff_person_key ON public.marketing_staff USING btree (person_id)` |
| `marketing_staff_pkey` | `CREATE UNIQUE INDEX marketing_staff_pkey ON public.marketing_staff USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.marketing_staff FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.5 业务员主数据（分派候选） — `sales`

- **模块**：组织与身份
- **职责**：M5 分派候选池 = 销售部人员主数据（外部 HR/CRM 生成，本系统只做导入并表）：语种/区域/产品线 + 负载 + 资深 + 历史转化率。
- **规模**：12 行 / 25 字段 / 7 索引 / 11 约束
- **行级安全**：已启用（`tenant_iso` ALL）

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | NO |  | FK→org | 所属租户（RLS 隔离键） |
| `person_id` | int | YES |  | UQ·FK→person | 可选映射到登录账号（销售部人员默认不是本系统登录人员）；为空不影响分派 |
| `languages` | text[] | NO | '{}' |  | 可服务语种（数组，M5 匹配维度） |
| `regions` | text[] | NO | '{}' |  | 负责区域（数组） |
| `product_lines` | text[] | NO | '{}' |  | 负责产品线（数组） |
| `is_senior` | bool | NO | false |  | 是否资深（资深可承接更高价值线索） |
| `conversion_rate` | numeric(6,4) | NO | 0 |  | 历史转化率 0..1（分派打分因子） |
| `current_load` | int | NO | 0 |  | 当前在跟客户数（负载） |
| `max_load` | int | NO | 20 |  | 负载上限（超过不再分派） |
| `is_online` | bool | NO | true |  | 是否在线/可接单 |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |
| `name` | varchar(100) | NO | '' |  | 业务员姓名 |
| `emp_code` | varchar(64) | YES |  |  | 外部员工编码（租户内非空唯一） |
| `email` | varchar(160) | YES |  |  | 邮箱 |
| `phone` | varchar(64) | YES |  |  | 电话 |
| `status` | varchar(16) | NO | 'active' |  | 在职状态：active \| inactive |
| `source_system` | varchar(64) | NO | '' |  | 来源系统标识 |
| `external_ref` | varchar(128) | YES |  |  | 外部系统主键/来源引用 |
| `data_origin` | varchar(16) | NO | 'seed' |  | external_api 外部接口同步 / import 文档导入 / seed 现网种子 / manual 人工登记 |
| `dedup_state` | varchar(12) | NO | 'new' |  | 信息管理 Agent 并表结论：new 新建 / merged 命中并表 / review 无法判定转人工 |
| `merged_into_id` | int | YES |  | FK→sales | 并表去向（指向被并入记录 id） |
| `remark` | text | NO | '' |  | 备注 |
| `updated_by` | int | YES |  | FK→person | 最后修改人（person.id） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `sales_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `sales_person_id_key` | UNIQUE | `UNIQUE (person_id)` |
| `sales_merged_into_id_fkey` | FOREIGN KEY | `FOREIGN KEY (merged_into_id) REFERENCES sales(id)` |
| `sales_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id) ON UPDATE CASCADE ON DELETE RESTRICT` |
| `sales_person_id_fkey` | FOREIGN KEY | `FOREIGN KEY (person_id) REFERENCES person(id) ON UPDATE CASCADE ON DELETE RESTRICT` |
| `sales_updated_by_fkey` | FOREIGN KEY | `FOREIGN KEY (updated_by) REFERENCES person(id)` |
| `sales_dedup_state_check` | CHECK | CHECK（dedup_state 取值 ∈ {new, merged, review}） |
| `sales_load_check` | CHECK | CHECK（current_load >= 0 AND max_load > 0） |
| `sales_origin_check` | CHECK | CHECK（data_origin 取值 ∈ {external_api, import, seed, manual}） |
| `sales_rate_check` | CHECK | CHECK（conversion_rate >= 0::numeric AND conversion_rate <= 1::numeric） |
| `sales_status_check` | CHECK | CHECK（status 取值 ∈ {active, inactive}） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `sales_org_emp_code_key` | `CREATE UNIQUE INDEX sales_org_emp_code_key ON public.sales USING btree (org_id, emp_code) WHERE (emp_code IS NOT NULL)` |
| `sales_org_external_ref_key` | `CREATE UNIQUE INDEX sales_org_external_ref_key ON public.sales USING btree (org_id, external_ref) WHERE (external_ref IS NOT NULL)` |
| `sales_org_id_idx` | `CREATE INDEX sales_org_id_idx ON public.sales USING btree (org_id)` |
| `sales_org_name_idx` | `CREATE INDEX sales_org_name_idx ON public.sales USING btree (org_id, name)` |
| `sales_org_status_idx` | `CREATE INDEX sales_org_status_idx ON public.sales USING btree (org_id, status)` |
| `sales_person_id_key` | `CREATE UNIQUE INDEX sales_person_id_key ON public.sales USING btree (person_id)` |
| `sales_pkey` | `CREATE UNIQUE INDEX sales_pkey ON public.sales USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.sales FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.6 角色权限矩阵 — `role_permission`

- **模块**：组织与身份
- **职责**：M16-02 能力点授权矩阵：capability 为系统能力点，effect=allow/deny（deny 优先不可绕过），scope 决定生效范围（self/subtree/org）。
- **规模**：49 行 / 8 字段 / 3 索引 / 5 约束
- **行级安全**：已启用（`tenant_iso` ALL）

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | NO |  | UQ（组合）·FK→org | 所属租户（RLS 隔离键） |
| `role_code` | varchar(32) | NO |  | UQ（组合） | 角色编码（对应 person.role） |
| `capability` | varchar(64) | NO |  | UQ（组合） | 系统能力点（如 lead.ingest / pipeline.advance） |
| `effect` | varchar(8) | NO | 'allow' |  | allow 授予 / deny 显式拒绝；deny 优先，不可被前端隐藏绕过 |
| `scope` | varchar(16) | NO | 'self' |  | 生效范围：self 仅本人 / subtree 本人+全部层级下级 / org 全租户 |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `role_permission_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `role_permission_org_id_role_code_capability_key` | UNIQUE | `UNIQUE (org_id, role_code, capability)` |
| `role_permission_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id)` |
| `role_permission_effect_check` | CHECK | CHECK（effect 取值 ∈ {allow, deny}） |
| `role_permission_scope_check` | CHECK | CHECK（scope 取值 ∈ {self, subtree, org}） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `role_permission_org_id_role_code_capability_key` | `CREATE UNIQUE INDEX role_permission_org_id_role_code_capability_key ON public.role_permission USING btree (org_id, role_code, capability)` |
| `role_permission_org_id_role_code_idx` | `CREATE INDEX role_permission_org_id_role_code_idx ON public.role_permission USING btree (org_id, role_code)` |
| `role_permission_pkey` | `CREATE UNIQUE INDEX role_permission_pkey ON public.role_permission USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.role_permission FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.7 客户主数据镜像 — `customer`

- **模块**：信息管理（主数据）
- **职责**：外部 CRM 客户主数据镜像（本系统只导入并表，不作客户经营实体）：用于询盘客户识别/查重与分派 owner 沿用；含归属业务员与并表结论。
- **规模**：8 行 / 24 字段 / 6 索引 / 12 约束
- **行级安全**：已启用（`tenant_iso` ALL）

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | NO |  | UQ（组合）·FK→org | 所属租户（RLS 隔离键） |
| `customer_code` | varchar(64) | YES |  |  | CRM 客户编码 |
| `name` | varchar(200) | NO |  |  | 名称（同租户内唯一） |
| `aliases` | text[] | NO | '{}' |  | 客户别名数组（查重键） |
| `domains` | text[] | NO | '{}' |  | 域名数组 |
| `emails` | text[] | NO | '{}' |  | 邮箱数组 |
| `phones` | text[] | NO | '{}' |  | 电话数组 |
| `country` | varchar(8) | NO | '' |  | 国家/地区 |
| `region` | varchar(16) | NO | '' |  | 地域/区域标记 |
| `product_lines` | text[] | NO | '{}' |  | 客户关注产品线数组 |
| `owner_sales_id` | int | YES |  | FK→sales | 业务人员归属，指向 sales(id)；老客户命中即沿用该负责人（防撞单第一优先） |
| `owner_name` | varchar(100) | NO | '' |  | 外部系统给出的负责人姓名快照（尚未并到 sales 主数据时仍可展示与人工比对） |
| `pool` | varchar(8) | NO | 'public' |  | 公海/私海：public \| private |
| `status` | varchar(16) | NO | 'active' |  | 客户状态：active \| inactive |
| `source_system` | varchar(64) | NO | '' |  | 来源系统标识 |
| `external_ref` | varchar(128) | YES |  | UQ（组合） | 外部系统主键/来源引用 |
| `data_origin` | varchar(16) | NO | 'seed' |  | 数据来源标记 |
| `dedup_state` | varchar(12) | NO | 'new' |  | 并表结论：new 新建 \| merged 命中并表 \| review 转人工 |
| `merged_into_id` | int | YES |  | FK→customer | 并表去向（指向被并入记录 id） |
| `remark` | text | NO | '' |  | 备注 |
| `updated_by` | int | YES |  | FK→person | 最后修改人（person.id） |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `customer_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `customer_org_external_ref_key` | UNIQUE | `UNIQUE (org_id, external_ref)` |
| `customer_merged_into_id_fkey` | FOREIGN KEY | `FOREIGN KEY (merged_into_id) REFERENCES customer(id)` |
| `customer_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id)` |
| `customer_owner_sales_id_fkey` | FOREIGN KEY | `FOREIGN KEY (owner_sales_id) REFERENCES sales(id)` |
| `customer_updated_by_fkey` | FOREIGN KEY | `FOREIGN KEY (updated_by) REFERENCES person(id)` |
| `customer_dedup_state_check` | CHECK | CHECK（dedup_state 取值 ∈ {new, merged, review}） |
| `customer_name_check` | CHECK | CHECK（name <> ''） |
| `customer_origin_check` | CHECK | CHECK（data_origin 取值 ∈ {external_api, import, seed, manual}） |
| `customer_pool_check` | CHECK | CHECK（pool 取值 ∈ {public, private}） |
| `customer_pool_owner_check` | CHECK | CHECK（pool = 'public' OR owner_sales_id IS NOT NULL） |
| `customer_status_check` | CHECK | CHECK（status 取值 ∈ {active, inactive}） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `customer_org_code_idx` | `CREATE INDEX customer_org_code_idx ON public.customer USING btree (org_id, customer_code)` |
| `customer_org_external_ref_key` | `CREATE UNIQUE INDEX customer_org_external_ref_key ON public.customer USING btree (org_id, external_ref)` |
| `customer_org_name_idx` | `CREATE INDEX customer_org_name_idx ON public.customer USING btree (org_id, name)` |
| `customer_org_owner_idx` | `CREATE INDEX customer_org_owner_idx ON public.customer USING btree (org_id, owner_sales_id)` |
| `customer_org_status_idx` | `CREATE INDEX customer_org_status_idx ON public.customer USING btree (org_id, status)` |
| `customer_pkey` | `CREATE UNIQUE INDEX customer_pkey ON public.customer USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.customer FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.8 主数据采集台账 — `master_data_ledger`

- **模块**：信息管理（主数据）
- **职责**：外部 API 同步与文档导入的每一行留痕：raw/normalized 双快照，Agent 判 created/merged 落库、review 转人工、discarded 须人工确认，含命中键与 prompt 快照。
- **规模**：21 行 / 23 字段 / 4 索引 / 7 约束
- **行级安全**：已启用（`tenant_iso` ALL）
- **要点**：主数据采集的每一行都留痕，state=discarded 必须人工确认，agent_trace 与 prompt_snapshot 保证判定可复现。

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | bigint | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | NO |  | FK→org | 所属租户（RLS 隔离键） |
| `entity_type` | varchar(16) | NO |  |  | 实体类型 |
| `batch_id` | varchar(64) | NO |  |  | 采集批次号 |
| `source_kind` | varchar(16) | NO |  |  | 来源类型：api 接口同步 \| import 文档导入 |
| `source_name` | varchar(120) | NO | '' |  | 来源名称 |
| `external_ref` | varchar(128) | NO | '' |  | 外部系统主键/来源引用 |
| `raw` | jsonb | NO | '{}' |  | 原始行 JSON（导入/接口原样） |
| `normalized` | jsonb | NO | '{}' |  | 归一化后 JSON |
| `state` | varchar(12) | NO | 'pending' |  | pending 待处理 / created 已新建写入 / merged 已并表更新 / review 无法判定转人工 / discarded 人工确认丢弃 / error 解析或写入失败 |
| `matched_id` | int | YES |  |  | 命中的主数据记录 id |
| `confidence` | numeric(6,4) | YES |  |  | 置信度 |
| `hit_keys` | text[] | NO | '{}' |  | 命中的强键数组 |
| `reasons` | text[] | NO | '{}' |  | 判定理由数组 |
| `warnings` | text[] | NO | '{}' |  | 解析告警数组 |
| `agent_trace` | varchar(64) | NO | '' |  | 信息管理 Agent 链路号 |
| `prompt_snapshot` | text | NO | '' |  | 当次生效的信息管理规则正文（即 prompt），与 trace 同源可复现 |
| `error` | text | NO | '' |  | 解析/写入错误信息 |
| `decided_by` | int | YES |  | FK→person | 人工判定人（person.id） |
| `decided_at` | timestamptz | YES |  |  | 人工判定时间 |
| `decision_note` | text | NO | '' |  | 人工判定备注 |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `master_data_ledger_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `master_data_ledger_decided_by_fkey` | FOREIGN KEY | `FOREIGN KEY (decided_by) REFERENCES person(id)` |
| `master_data_ledger_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id)` |
| `md_ledger_confidence_check` | CHECK | CHECK（confidence IS NULL OR confidence >= 0::numeric AND confidence <= 1::numeric） |
| `md_ledger_entity_check` | CHECK | CHECK（entity_type 取值 ∈ {sales, customer}） |
| `md_ledger_source_check` | CHECK | CHECK（source_kind 取值 ∈ {external_api, import, manual}） |
| `md_ledger_state_check` | CHECK | CHECK（state 取值 ∈ {pending, created, merged, review, discarded, error}） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `master_data_ledger_pkey` | `CREATE UNIQUE INDEX master_data_ledger_pkey ON public.master_data_ledger USING btree (id)` |
| `md_ledger_org_batch_idx` | `CREATE INDEX md_ledger_org_batch_idx ON public.master_data_ledger USING btree (org_id, batch_id)` |
| `md_ledger_org_created_idx` | `CREATE INDEX md_ledger_org_created_idx ON public.master_data_ledger USING btree (org_id, created_at DESC)` |
| `md_ledger_org_entity_state_idx` | `CREATE INDEX md_ledger_org_entity_state_idx ON public.master_data_ledger USING btree (org_id, entity_type, state)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.master_data_ledger FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.9 主数据外部源配置 — `md_source_config`

- **模块**：信息管理（主数据）
- **职责**：外部源端点/凭据尾号/字段映射/同步频率配置；P1 不发起真实握手，mock_payload 即模拟返回。
- **规模**：2 行 / 20 字段 / 3 索引 / 8 约束
- **行级安全**：已启用（`tenant_iso` ALL）

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | NO |  | UQ（组合）·FK→org | 所属租户（RLS 隔离键） |
| `entity_type` | varchar(16) | NO |  |  | 实体类型 |
| `name` | varchar(100) | NO |  | UQ（组合） | 名称（同租户内唯一） |
| `system_name` | varchar(100) | NO | '' |  | 外部系统名称 |
| `endpoint` | varchar(400) | NO | '' |  | 接口端点 URL |
| `auth_mode` | varchar(12) | NO | 'token' |  | 鉴权方式：token \| basic \| none |
| `credential_set` | bool | NO | false |  | 是否已登记凭据（不存明文） |
| `credential_hint` | varchar(16) | YES |  |  | 凭据尾号掩码；明文口令/密钥不入库、不回显 |
| `field_map` | jsonb | NO | '{}' |  | 外部字段名（含中文表头）→ 本表列的映射，文档导入与 API 同步共用 |
| `mock_payload` | jsonb | NO | '[]' |  | 模拟返回样例（P1 不发起真实握手） |
| `sync_enabled` | bool | NO | true |  | 是否启用定时同步 |
| `sync_interval_minutes` | int | NO | 60 |  | 同步间隔（分钟） |
| `last_sync_at` | timestamptz | YES |  |  | 最近同步时间 |
| `last_result` | varchar(64) | NO | '' |  | 最近同步结果 |
| `status` | varchar(16) | NO | 'pending' |  | 状态 |
| `is_active` | bool | NO | true |  | 是否启用 |
| `updated_by` | int | YES |  | FK→person | 最后修改人（person.id） |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `md_source_config_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `md_source_org_name_key` | UNIQUE | `UNIQUE (org_id, name)` |
| `md_source_config_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id)` |
| `md_source_config_updated_by_fkey` | FOREIGN KEY | `FOREIGN KEY (updated_by) REFERENCES person(id)` |
| `md_source_auth_check` | CHECK | CHECK（auth_mode 取值 ∈ {none, token, basic, aksk}） |
| `md_source_entity_check` | CHECK | CHECK（entity_type 取值 ∈ {sales, customer}） |
| `md_source_interval_check` | CHECK | CHECK（sync_interval_minutes > 0） |
| `md_source_status_check` | CHECK | CHECK（status 取值 ∈ {connected, pending, error}） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `md_source_config_pkey` | `CREATE UNIQUE INDEX md_source_config_pkey ON public.md_source_config USING btree (id)` |
| `md_source_org_entity_idx` | `CREATE INDEX md_source_org_entity_idx ON public.md_source_config USING btree (org_id, entity_type)` |
| `md_source_org_name_key` | `CREATE UNIQUE INDEX md_source_org_name_key ON public.md_source_config USING btree (org_id, name)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.md_source_config FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.10 渠道接入账号 — `channel_account`

- **模块**：M1 全渠道采集
- **职责**：M1 渠道接入账号：授权状态/频控/预热阶段/独立 IP/凭据登记是 M11-05 通道合规与发送判定依据；region 标采集执行地（cn 广州 / sg 新加坡）。
- **规模**：0 行 / 19 字段 / 3 索引 / 9 约束
- **行级安全**：已启用（`tenant_iso` ALL）

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | NO |  | UQ（组合）·FK→org | 所属租户（RLS 隔离键） |
| `channel` | varchar(16) | NO |  | UQ（组合） | 渠道 |
| `name` | varchar(100) | NO |  | UQ（组合） | 名称（同租户内唯一） |
| `status` | varchar(16) | NO | 'pending_auth' |  | 接入状态：connected \| pending_auth \| disconnected |
| `authorized` | bool | NO | false |  | 是否已授权 |
| `rate_limit_per_min` | int | NO | 60 |  | 每分钟发送上限（频控） |
| `sent_last_minute` | int | NO | 0 |  | 近一分钟已发送数 |
| `warmup_stage` | int | NO | 2 |  | 邮箱/社媒预热阶段 0..5，升温不足时发送判定为 ask 需人工 |
| `dedicated_ip` | bool | NO | false |  | 是否独立 IP |
| `last_sync_at` | timestamptz | YES |  |  | 最近同步时间 |
| `inbound_count` | int | NO | 0 |  | 已采集来信数 |
| `failed_count` | int | NO | 0 |  | 采集失败数 |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |
| `config` | jsonb | NO | '{}' |  | M1 手动接入参数（非敏感）：邮件 IMAP/SMTP、B2B 平台/账号、官网 Webhook 路径、WhatsApp/社媒标识 |
| `credential_set` | bool | NO | false |  | 密钥/Token 是否已登记；不存明文，生产由 KMS 托管 |
| `credential_hint` | varchar(32) | YES |  |  | 凭据掩码提示（如尾号），用于前端显示“已配置”，不可还原密钥 |
| `region` | varchar(8) | NO | 'cn' |  | 采集执行地：cn=广州节点，sg=新加坡节点（官网/社媒/海外邮箱一律 sg） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `channel_account_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `channel_account_org_id_channel_name_key` | UNIQUE | `UNIQUE (org_id, channel, name)` |
| `channel_account_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id)` |
| `channel_account_channel_check` | CHECK | CHECK（channel 取值 ∈ {email, b2b, website, whatsapp, social}） |
| `channel_account_count_check` | CHECK | CHECK（inbound_count >= 0 AND failed_count >= 0） |
| `channel_account_rate_check` | CHECK | CHECK（rate_limit_per_min >= 0 AND sent_last_minute >= 0） |
| `channel_account_region_check` | CHECK | CHECK（region 取值 ∈ {cn, sg}） |
| `channel_account_status_check` | CHECK | CHECK（status 取值 ∈ {connected, pending_auth, disconnected, p2}） |
| `channel_account_warmup_check` | CHECK | CHECK（warmup_stage >= 0 AND warmup_stage <= 5） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `channel_account_org_id_channel_name_key` | `CREATE UNIQUE INDEX channel_account_org_id_channel_name_key ON public.channel_account USING btree (org_id, channel, name)` |
| `channel_account_org_id_status_idx` | `CREATE INDEX channel_account_org_id_status_idx ON public.channel_account USING btree (org_id, status)` |
| `channel_account_pkey` | `CREATE UNIQUE INDEX channel_account_pkey ON public.channel_account USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.channel_account FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.11 询盘（P1 唯一主对象） — `inquiry`

- **模块**：M2 询盘识别与主链
- **职责**：询盘主表：四道关状态（过滤/客户识别/查重/背调）+ 七级漏斗 stage + 归属与分派留痕 + handled_by 处理人快照；客户名与 CRM 编号为字段，不设客户实体表；embedding 支撑相似询盘与语义去重。
- **规模**：0 行 / 52 字段 / 12 索引 / 17 约束
- **行级安全**：已启用（`tenant_iso` ALL）
- **要点**：迁移 0013 起询盘为唯一主对象，客户实体表已删除，客户名与 CRM 编号退化为字段（customer_name / crm_customer_id）；stage 为七级漏斗，lost/duplicate 为终止态不计入漏斗分母。

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | bigint | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | NO |  | UQ（组合）·FK→org | 所属租户（RLS 隔离键） |
| `region` | varchar(8) | NO | 'cn' |  | 地域/区域标记 |
| `channel` | varchar(16) | NO |  | UQ（组合） | 渠道 |
| `channel_account_id` | int | YES |  | FK→channel_account | — |
| `external_ref` | varchar(128) | NO |  | UQ（组合） | 渠道内唯一标识（邮件 Message-ID / 平台询盘号 / 表单提交号），与 channel 组成本租户幂等键 |
| `subject` | varchar(300) | YES |  |  | 邮件/询盘主题 |
| `display_text` | text | NO | '' |  | DLP 脱敏后的展示正文；原始正文不入库（敏感不出域） |
| `raw_length` | int | NO | 0 |  | 原文长度（原文不入库，仅留长度） |
| `dlp_types` | text[] | NO | '{}' |  | 命中的 DLP 敏感类型数组 |
| `lang` | varchar(16) | YES |  |  | 来询语言（ISO 代码） |
| `elements` | jsonb | YES |  |  | 结构化要素 JSON（产品/数量/规格/目的港/认证/交期/付款/预算） |
| `score` | numeric(5,2) | NO | 0 |  | 综合评分 0..100（五维加权，DC 分级依据） |
| `level` | varchar(2) | NO | 'D' |  | 线索分级：A \| B \| C \| D |
| `breakdown` | jsonb | YES |  |  | 五维分项 JSON 快照，保证分级结果人工可审定（可解释性） |
| `is_noise` | bool | NO | false |  | 是否噪音（推广/钓鱼/无关） |
| `filter_state` | varchar(12) | NO | 'accepted' |  | 入站过滤四态：accepted \| review \| rejected |
| `filter_reason` | text | YES |  |  | 过滤判定理由 |
| `filter_matched` | text[] | NO | '{}' |  | 命中的过滤规则/噪声类别数组 |
| `filter_rule_name` | varchar(100) | YES |  |  | 生效的入站筛选规则名 |
| `filter_trace` | varchar(64) | YES |  |  | 过滤 Agent 链路号 |
| `customer_name` | varchar(200) | YES |  |  | 客户名（字段，不设客户实体） |
| `crm_customer_id` | varchar(64) | YES |  |  | CRM 客户编号（外部主数据引用） |
| `customer_match` | jsonb | YES |  |  | {mode:matched\|new, confidence, reasons[], traceId} 客户识别 Agent 的判定留痕 |
| `dedup_state` | varchar(24) | NO | 'pending' |  | pending\|review（疑似重复待人工确认）\|same_inquiry（同客户同一次）\|same_customer_new（同客户新询盘）\|different（不同客户） |
| `dedup_reason` | text | YES |  |  | 查重判定理由 |
| `dedup_matched_ids` | bigint[] | NO | '{}' |  | 近 window_days 日内命中的询盘 id（重复判定证据链） |
| `dedup_trace` | varchar(64) | YES |  |  | 查重 Agent 链路号 |
| `diligence_state` | varchar(12) | NO | 'pending' |  | 背调状态：pending → 确认可开发 / 复核 / 红线拒绝 |
| `diligence_risk` | varchar(12) | YES |  |  | 背调风险等级 |
| `diligence_trace` | varchar(64) | YES |  |  | 背调 Agent 链路号 |
| `first_draft_id` | bigint | YES |  |  | 首响草稿 id（inquiry_draft.id）；恒 pending_review，不自动发送 |
| `first_response_at` | timestamptz | YES |  |  | 首次响应时间（24h 首响时效考核） |
| `owner_person_id` | int | YES |  | FK→person | 历史列/操作人快照（归属改用 owner_sales_id） |
| `owner_source` | varchar(12) | YES |  |  | 分派方式：assign 自动打分 / customer_owner 沿用客户主数据负责人 / manual 人工指派 / ingest 入库自带；与 assigned_by_* 联合构成完整分派留痕 |
| `assigned_at` | timestamptz | YES |  |  | 最近一次分派（自动或人工）时间；P2 起由询盘落库管道写入 |
| `assign_trace` | varchar(64) | YES |  |  | 分派 Agent 链路号 |
| `stage` | varchar(16) | NO | 'new' |  | new→qualified→assigned→responded→quoted→sampled→won；lost 终止态不计漏斗分母；duplicate 重复不入漏斗 |
| `stage_entered_at` | timestamptz | NO | now() |  | 进入当前漏斗阶段的时间 |
| `prev_stage` | varchar(16) | YES |  |  | 回退前阶段（reach 累计到达口径用） |
| `next_action` | varchar(200) | YES |  |  | 下一步建议动作 |
| `next_due_at` | timestamptz | YES |  |  | 下次应触达/处理时点 |
| `data_origin` | varchar(16) | NO | 'demo_seed' |  | 数据来源：demo_seed \| manual_demo \| oms_api |
| `skipped` | bool | NO | false |  | 是否跳级推进（留痕） |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |
| `embedding` | vector(1024) | YES |  |  | 询盘文本向量 vector(1024)：相似询盘/语义去重（HNSW 余弦） |
| `owner_sales_id` | int | YES |  | FK→sales | 归属业务人员，指向 sales(id)（分派唯一口径）；owner_person_id 退化为历史列/操作人快照 |
| `owner_customer_id` | int | YES |  | FK→customer | 客户识别命中的 customer(id)，分派 owner 沿用与防撞单从此取值 |
| `assigned_by_person_id` | int | YES |  | FK→person | 人工指派/改派的操作人（person id）；自动分派为 NULL |
| `assigned_by_name` | varchar(64) | YES |  |  | 操作人姓名快照（real_name，缺省回退 username）；离职后仍可读出当时是谁派的 |
| `handled_by` | jsonb | NO | '[]' |  | 运营处理留痕数组 [{person_id,name,action,at}]；name 为 real_name 姓名快照，列表处理人列按姓名去重展示 |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `inquiry_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `inquiry_org_channel_external_ref_key` | UNIQUE | `UNIQUE (org_id, channel, external_ref)` |
| `inquiry_assigned_by_person_id_fkey` | FOREIGN KEY | `FOREIGN KEY (assigned_by_person_id) REFERENCES person(id)` |
| `inquiry_channel_account_id_fkey` | FOREIGN KEY | `FOREIGN KEY (channel_account_id) REFERENCES channel_account(id)` |
| `inquiry_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id)` |
| `inquiry_owner_customer_id_fkey` | FOREIGN KEY | `FOREIGN KEY (owner_customer_id) REFERENCES customer(id)` |
| `inquiry_owner_person_id_fkey` | FOREIGN KEY | `FOREIGN KEY (owner_person_id) REFERENCES person(id)` |
| `inquiry_owner_sales_id_fkey` | FOREIGN KEY | `FOREIGN KEY (owner_sales_id) REFERENCES sales(id)` |
| `inquiry_data_origin_check` | CHECK | CHECK（data_origin 取值 ∈ {demo_seed, manual_demo, oms_api}） |
| `inquiry_dedup_state_check` | CHECK | CHECK（dedup_state 取值 ∈ {pending, review, same_inquiry, same_customer_new, different}） |
| `inquiry_diligence_state_check` | CHECK | CHECK（diligence_state 取值 ∈ {pending, pass, review, reject}） |
| `inquiry_filter_state_check` | CHECK | CHECK（filter_state 取值 ∈ {accepted, review, rejected}） |
| `inquiry_level_check` | CHECK | CHECK（level 取值 ∈ {A, B, C, D}） |
| `inquiry_owner_source_check` | CHECK | CHECK（owner_source IS NULL OR (owner_source = ANY ({'assign', 'customer_owner', 'manual', 'ingest'}[]))） |
| `inquiry_prev_stage_check` | CHECK | CHECK（prev_stage IS NULL OR (prev_stage = ANY ({'new', 'qualified', 'assigned', 'responded', 'quoted', 'sampled', 'won', 'lost', 'duplicate'}[]))） |
| `inquiry_region_check` | CHECK | CHECK（region 取值 ∈ {cn, sg}） |
| `inquiry_stage_check` | CHECK | CHECK（stage 取值 ∈ {new, qualified, assigned, responded, quoted, sampled, won, lost, duplicate}） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `inquiry_embedding_hnsw` | `CREATE INDEX inquiry_embedding_hnsw ON public.inquiry USING hnsw (embedding vector_cosine_ops)` |
| `inquiry_org_assigned_by_idx` | `CREATE INDEX inquiry_org_assigned_by_idx ON public.inquiry USING btree (org_id, assigned_by_person_id)` |
| `inquiry_org_channel_external_ref_key` | `CREATE UNIQUE INDEX inquiry_org_channel_external_ref_key ON public.inquiry USING btree (org_id, channel, external_ref)` |
| `inquiry_org_created_idx` | `CREATE INDEX inquiry_org_created_idx ON public.inquiry USING btree (org_id, created_at DESC)` |
| `inquiry_org_customer_idx` | `CREATE INDEX inquiry_org_customer_idx ON public.inquiry USING btree (org_id, customer_name)` |
| `inquiry_org_dedup_idx` | `CREATE INDEX inquiry_org_dedup_idx ON public.inquiry USING btree (org_id, dedup_state)` |
| `inquiry_org_filter_idx` | `CREATE INDEX inquiry_org_filter_idx ON public.inquiry USING btree (org_id, filter_state)` |
| `inquiry_org_owner_cust_idx` | `CREATE INDEX inquiry_org_owner_cust_idx ON public.inquiry USING btree (org_id, owner_customer_id)` |
| `inquiry_org_owner_idx` | `CREATE INDEX inquiry_org_owner_idx ON public.inquiry USING btree (org_id, owner_person_id)` |
| `inquiry_org_sales_idx` | `CREATE INDEX inquiry_org_sales_idx ON public.inquiry USING btree (org_id, owner_sales_id)` |
| `inquiry_org_stage_idx` | `CREATE INDEX inquiry_org_stage_idx ON public.inquiry USING btree (org_id, stage)` |
| `inquiry_pkey` | `CREATE UNIQUE INDEX inquiry_pkey ON public.inquiry USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.inquiry FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.12 首响草稿 — `inquiry_draft`

- **模块**：M6 AI 首响与跟进
- **职责**：一条询盘一份首响草稿：恒 pending_review 不自动发送；分接待档 info 与承诺档 commit；重复询盘判出后置 voided 留审计。
- **规模**：0 行 / 14 字段 / 2 索引 / 7 约束
- **行级安全**：已启用（`tenant_iso` ALL）
- **要点**：status 恒为 pending_review、不自动发送，是「AI 不自动外发」这一硬规则的数据库级落点；承诺档受背调红线约束。

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | bigint | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | NO |  | UQ（组合）·FK→org | 所属租户（RLS 隔离键） |
| `inquiry_id` | bigint | NO |  | UQ（组合）·FK→inquiry | — |
| `tier` | varchar(8) | NO | 'info' |  | 首响档位：info 接待档 \| commit 承诺档 |
| `subject` | varchar(300) | YES |  |  | 草稿主题 |
| `body` | text | NO | '' |  | 草稿正文（发送前恒需人工审核） |
| `status` | varchar(16) | NO | 'pending_review' |  | 状态：pending_review \| approved \| rejected \| voided |
| `claim_hits` | text[] | NO | '{}' |  | 命中的对外承诺类型（价格/交期/认证/付款） |
| `evidence_refs` | text[] | NO | '{}' |  | 引用的知识证据 id 数组 |
| `gate` | jsonb | YES |  |  | 门禁判定结果 JSON（gateFirstResponse） |
| `reviewed_by` | int | YES |  | FK→person | 审核人 person.id |
| `reviewed_at` | timestamptz | YES |  |  | 审核时间 |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `inquiry_draft_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `inquiry_draft_org_inquiry_key` | UNIQUE | `UNIQUE (org_id, inquiry_id)` |
| `inquiry_draft_inquiry_id_fkey` | FOREIGN KEY | `FOREIGN KEY (inquiry_id) REFERENCES inquiry(id) ON DELETE CASCADE` |
| `inquiry_draft_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id)` |
| `inquiry_draft_reviewed_by_fkey` | FOREIGN KEY | `FOREIGN KEY (reviewed_by) REFERENCES person(id)` |
| `inquiry_draft_status_check` | CHECK | CHECK（status 取值 ∈ {pending_review, approved, rejected, voided}） |
| `inquiry_draft_tier_check` | CHECK | CHECK（tier 取值 ∈ {info, commit}） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `inquiry_draft_org_inquiry_key` | `CREATE UNIQUE INDEX inquiry_draft_org_inquiry_key ON public.inquiry_draft USING btree (org_id, inquiry_id)` |
| `inquiry_draft_pkey` | `CREATE UNIQUE INDEX inquiry_draft_pkey ON public.inquiry_draft USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.inquiry_draft FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.13 知识证据条目 — `evidence_entry`

- **模块**：M13 知识库与证据分级
- **职责**：可对外引用的知识条目及证据等级：仅 is_confirmed=true 且等级 confirmed/multi 且置信度达标者允许被 AI 对外承诺；embedding 支撑 RAG 召回。
- **规模**：0 行 / 13 字段 / 3 索引 / 6 约束
- **行级安全**：已启用（`tenant_iso` ALL）
- **要点**：证据门控是 M13 的核心约束：等级不足、未确认或置信度不达标的条目不得进入对外话术。

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | NO |  | FK→org | 所属租户（RLS 隔离键） |
| `topic` | varchar(32) | NO |  |  | 主题：price \| leadtime \| cert \| spec \| company |
| `claim` | text | NO |  |  | 知识陈述/结论正文 |
| `evidence_level` | varchar(16) | NO | 'unverified' |  | 证据等级：single_field \| multi \| confirmed \| unverified |
| `confidence` | numeric(4,3) | NO | 0 |  | 置信度 |
| `source_refs` | text[] | NO | '{}' |  | 来源引用数组（链接/单证号/通话记录等） |
| `review_status` | varchar(16) | NO | 'pending' |  | 审核状态：pending \| approved \| rejected |
| `is_confirmed` | bool | NO | false |  | 是否已确认：仅 confirmed 且等级/置信度达标者可被 AI 对外引用 |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |
| `embedding` | vector(1024) | YES |  |  | 知识条目向量（M13 RAG 召回，召回结果仍受证据门控约束） |
| `inquiry_id` | bigint | YES |  |  | 关联询盘（NULL 表示与具体客户无关的通用知识） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `evidence_entry_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `evidence_entry_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id) ON UPDATE CASCADE ON DELETE RESTRICT` |
| `evidence_conf_check` | CHECK | CHECK（confidence >= 0::numeric AND confidence <= 1::numeric） |
| `evidence_level_check` | CHECK | CHECK（evidence_level 取值 ∈ {single_field, multi, confirmed, unverified}） |
| `evidence_review_check` | CHECK | CHECK（review_status 取值 ∈ {pending, approved, rejected}） |
| `evidence_topic_check` | CHECK | CHECK（topic 取值 ∈ {price, leadtime, cert, spec, company}） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `evidence_embedding_hnsw` | `CREATE INDEX evidence_embedding_hnsw ON public.evidence_entry USING hnsw (embedding vector_cosine_ops)` |
| `evidence_entry_org_id_topic_is_confirmed_idx` | `CREATE INDEX evidence_entry_org_id_topic_is_confirmed_idx ON public.evidence_entry USING btree (org_id, topic, is_confirmed)` |
| `evidence_entry_pkey` | `CREATE UNIQUE INDEX evidence_entry_pkey ON public.evidence_entry USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.evidence_entry FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.14 入站筛选规则 — `inbound_filter_rule`

- **模块**：五套规则（M1-13）
- **职责**：入站过滤规则：rule_text 作为筛选 Agent 的用户 prompt，其余列为可执行参数（四态判定口径）；保存即生效。
- **规模**：1 行 / 15 字段 / 3 索引 / 8 约束
- **行级安全**：已启用（`tenant_iso` ALL）

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | NO |  | UQ（组合）·FK→org | 所属租户（RLS 隔离键） |
| `name` | varchar(100) | NO |  | UQ（组合） | 名称（同租户内唯一） |
| `rule_text` | text | NO | '' |  | 用户 prompt 原文，可写「正文少于 30 字筛掉」「货代转人工」「白名单域名：a.com」；非法值回落默认并在解析结果里留 warnings |
| `min_text_length` | int | NO | 20 |  | 正文最小长度（低于判为噪声） |
| `require_contact` | bool | NO | true |  | 是否要求含联系方式 |
| `hold_injection` | bool | NO | true |  | true=疑似提示注入的文本先挂起转人工，false=直接进入上下文（解析结果会告警） |
| `reject_categories` | text[] | NO | '{}' |  | 命中即判为「已筛掉」的噪声类别：spam\|freight_forwarder\|phishing |
| `review_categories` | text[] | NO | '{}' |  | 命中即判为「无法确定，需人工确认」的噪声类别，与 reject_categories 互斥 |
| `whitelist_domains` | text[] | NO | '{}' |  | 白名单域名（直接通过） |
| `blacklist_domains` | text[] | NO | '{}' |  | 黑名单域名（直接筛掉） |
| `is_active` | bool | NO | true |  | 是否启用 |
| `updated_by` | int | YES |  | FK→person | 最后修改人（person.id） |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `inbound_filter_rule_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `inbound_filter_rule_org_id_name_key` | UNIQUE | `UNIQUE (org_id, name)` |
| `inbound_filter_rule_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id)` |
| `inbound_filter_rule_updated_by_fkey` | FOREIGN KEY | `FOREIGN KEY (updated_by) REFERENCES person(id)` |
| `inbound_filter_rule_categories_check` | CHECK | CHECK（reject_categories <@ {'spam', 'freight_forwarder', 'phishing'} AND review_categories <@ {'spam', 'freight_forwarder', 'phishing'}） |
| `inbound_filter_rule_disjoint_check` | CHECK | CHECK（NOT reject_categories && review_categories） |
| `inbound_filter_rule_min_len_check` | CHECK | CHECK（min_text_length >= 0 AND min_text_length <= 5000） |
| `inbound_filter_rule_shape_check` | CHECK | CHECK（inbound_domains_shape_ok(whitelist_domains) AND inbound_domains_shape_ok(blacklist_domains)） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `inbound_filter_rule_org_id_is_active_idx` | `CREATE INDEX inbound_filter_rule_org_id_is_active_idx ON public.inbound_filter_rule USING btree (org_id, is_active)` |
| `inbound_filter_rule_org_id_name_key` | `CREATE UNIQUE INDEX inbound_filter_rule_org_id_name_key ON public.inbound_filter_rule USING btree (org_id, name)` |
| `inbound_filter_rule_pkey` | `CREATE UNIQUE INDEX inbound_filter_rule_pkey ON public.inbound_filter_rule USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.inbound_filter_rule FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.15 询盘查重规则 — `inquiry_dedup_rule`

- **模块**：五套规则（M5 查重）
- **职责**：查重规则：rule_text 即查重 Agent 的 prompt；窗口默认 15 天，客户维度（强键）与内容维度（相似度阈值）独立判定。
- **规模**：1 行 / 12 字段 / 3 索引 / 9 约束
- **行级安全**：已启用（`tenant_iso` ALL）

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | NO |  | UQ（组合）·FK→org | 所属租户（RLS 隔离键） |
| `name` | varchar(100) | NO |  | UQ（组合） | 名称（同租户内唯一） |
| `rule_text` | text | NO | '' |  | 用户 prompt 原文，Agent 解析其中的阈值、强键与纪律约束；非法值回落默认并留 warnings |
| `merge_threshold` | numeric(4,3) | NO | 0.900 |  | 同客户且内容相似度 ≥ 该值 → same_inquiry（重复询盘，不重复分派） |
| `review_threshold` | numeric(4,3) | NO | 0.550 |  | 同客户且相似度 ≥ 该值 → 疑似重复，转人工确认 |
| `strong_keys` | text[] | NO | '{}' |  | 客户维度强键：email\|domain\|company\|phone，任一命中即视为同一客户（公共邮箱域不算 domain 强键） |
| `is_active` | bool | NO | true |  | 是否启用 |
| `updated_by` | int | YES |  | FK→person | 最后修改人（person.id） |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |
| `window_days` | int | NO | 15 |  | 查重比对窗口（天）：只与近 N 日的询盘比对，默认 15 |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `dedup_rule_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `dedup_rule_org_id_name_key` | UNIQUE | `UNIQUE (org_id, name)` |
| `dedup_rule_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id)` |
| `dedup_rule_updated_by_fkey` | FOREIGN KEY | `FOREIGN KEY (updated_by) REFERENCES person(id)` |
| `dedup_rule_merge_check` | CHECK | CHECK（merge_threshold >= 0::numeric AND merge_threshold <= 1::numeric） |
| `dedup_rule_order_check` | CHECK | CHECK（review_threshold <= merge_threshold） |
| `dedup_rule_review_check` | CHECK | CHECK（review_threshold >= 0::numeric AND review_threshold <= 1::numeric） |
| `dedup_rule_strong_keys_check` | CHECK | CHECK（strong_keys <@ {'email', 'phone', 'company', 'domain'}） |
| `inquiry_dedup_rule_window_check` | CHECK | CHECK（window_days >= 1 AND window_days <= 90） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `dedup_rule_org_id_is_active_idx` | `CREATE INDEX dedup_rule_org_id_is_active_idx ON public.inquiry_dedup_rule USING btree (org_id, is_active)` |
| `dedup_rule_org_id_name_key` | `CREATE UNIQUE INDEX dedup_rule_org_id_name_key ON public.inquiry_dedup_rule USING btree (org_id, name)` |
| `dedup_rule_pkey` | `CREATE UNIQUE INDEX dedup_rule_pkey ON public.inquiry_dedup_rule USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.inquiry_dedup_rule FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.16 评分分级规则 — `scoring_rule`

- **模块**：五套规则（M2 分级）
- **职责**：评分分级规则：rule_text 即评分 Agent 的 prompt；五维权重与 A/B/C/D 阈值为可执行参数，保存即生效。
- **规模**：1 行 / 16 字段 / 2 索引 / 7 约束
- **行级安全**：已启用（`tenant_iso` ALL）

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | NO |  | UQ（组合）·FK→org | 所属租户（RLS 隔离键） |
| `name` | varchar(100) | NO |  | UQ（组合） | 名称（同租户内唯一） |
| `rule_text` | text | NO | '' |  | 规则正文（即对应 Agent 的 prompt，保存即生效） |
| `weight_background` | numeric(4,3) | NO | 0.250 |  | 客户背景实力权重：CRM 命中给高分（0..1，五项合计 1） |
| `weight_completeness` | numeric(4,3) | NO | 0.250 |  | 需求完整度权重：产品/数量/规格/目的港/认证/交期/付款/预算 8 要素覆盖比例 |
| `weight_urgency` | numeric(4,3) | NO | 0.200 |  | 采购紧急度权重：按采购阶段（决策/意向/比价/其他）取值 |
| `weight_match` | numeric(4,3) | NO | 0.150 |  | 产品匹配度权重：是否命中我方产品线 |
| `weight_history` | numeric(4,3) | NO | 0.150 |  | 历史互动权重：老客户/有历史往来给高分 |
| `threshold_a` | int | NO | 80 |  | A 级阈值（>=）：优先响应并优先分给资深业务员 |
| `threshold_b` | int | NO | 60 |  | B 级阈值（>=）：正常跟进 |
| `threshold_c` | int | NO | 40 |  | C 级阈值（>=）：补全需求要素后跟进；低于 C 为 D 级 |
| `is_active` | bool | NO | true |  | 是否启用 |
| `updated_by` | int | YES |  | FK→person | 最后修改人（person.id） |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `scoring_rule_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `scoring_rule_org_name_key` | UNIQUE | `UNIQUE (org_id, name)` |
| `scoring_rule_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id)` |
| `scoring_rule_updated_by_fkey` | FOREIGN KEY | `FOREIGN KEY (updated_by) REFERENCES person(id)` |
| `scoring_rule_threshold_check` | CHECK | CHECK（threshold_a <= 100 AND threshold_a > threshold_b AND threshold_b > threshold_c AND threshold_c >= 0） |
| `scoring_rule_weights_range` | CHECK | CHECK（weight_background >= 0::numeric AND weight_background <= 1::numeric AND weight_completeness >= 0::numeric AND weight_completeness <= 1::numeric AND weight_urgency >= 0::numeric AND weight_urgency <= 1::numeric AND weight_match >= 0::numeric AND weight_match <= 1::numeric AND weight_history >= 0::numeric AND weight_history <= 1::numeric） |
| `scoring_rule_weights_sum` | CHECK | CHECK（abs(weight_background + weight_completeness + weight_urgency + weight_match + weight_history - 1::numeric) <= 0.001） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `scoring_rule_org_name_key` | `CREATE UNIQUE INDEX scoring_rule_org_name_key ON public.scoring_rule USING btree (org_id, name)` |
| `scoring_rule_pkey` | `CREATE UNIQUE INDEX scoring_rule_pkey ON public.scoring_rule USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.scoring_rule FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.17 背调规则 — `diligence_rule`

- **模块**：五套规则（M4 背调）
- **职责**：背调规则：rule_text 即背调 Agent 的 prompt；红线词命中即 reject 且不可被 prompt 豁免。
- **规模**：1 行 / 13 字段 / 2 索引 / 5 约束
- **行级安全**：已启用（`tenant_iso` ALL）

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | NO |  | UQ（组合）·FK→org | 所属租户（RLS 隔离键） |
| `name` | varchar(100) | NO |  | UQ（组合） | 名称（同租户内唯一） |
| `rule_text` | text | NO | '' |  | 规则正文（即对应 Agent 的 prompt，保存即生效） |
| `require_domain` | bool | NO | true |  | 是否要求有官网域名 |
| `require_contact` | bool | NO | true |  | 是否要求有有效联系方式 |
| `min_evidence` | varchar(16) | NO | 'unverified' |  | 最低证据等级门槛 |
| `redline_keywords` | text[] | NO | ARRAY['sanction', 'embargo', 'fraud', 'fraudulent'] |  | 红线关键词（制裁/禁运/欺诈）：命中直接 reject，prompt 不能放开 |
| `review_keywords` | text[] | NO | ARRAY['freight forwarder', 'trading agent'] |  | 转人工复核关键词 |
| `is_active` | bool | NO | true |  | 是否启用 |
| `updated_by` | int | YES |  | FK→person | 最后修改人（person.id） |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `diligence_rule_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `diligence_rule_org_name_key` | UNIQUE | `UNIQUE (org_id, name)` |
| `diligence_rule_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id)` |
| `diligence_rule_updated_by_fkey` | FOREIGN KEY | `FOREIGN KEY (updated_by) REFERENCES person(id)` |
| `diligence_rule_evidence_check` | CHECK | CHECK（min_evidence 取值 ∈ {unverified, single_field, multi, confirmed}） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `diligence_rule_org_name_key` | `CREATE UNIQUE INDEX diligence_rule_org_name_key ON public.diligence_rule USING btree (org_id, name)` |
| `diligence_rule_pkey` | `CREATE UNIQUE INDEX diligence_rule_pkey ON public.diligence_rule USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.diligence_rule FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.18 分派规则 — `assign_rule`

- **模块**：五套规则（M5 分派）
- **职责**：分派规则：rule_text 即分派 Agent 的 prompt；语言/区域/产品线/负载/等级为可执行参数，防撞单为硬约束。
- **规模**：1 行 / 13 字段 / 2 索引 / 8 约束
- **行级安全**：已启用（`tenant_iso` ALL）

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | NO |  | UQ（组合）·FK→org | 所属租户（RLS 隔离键） |
| `name` | varchar(100) | NO |  | UQ（组合） | 名称（同租户内唯一） |
| `rule_text` | text | NO | '' |  | 规则正文（即对应 Agent 的 prompt，保存即生效） |
| `prefer_level` | varchar(2) | NO | 'A' |  | 优先分派的线索等级 |
| `max_load` | int | NO | 20 |  | 负载上限 |
| `require_lang_match` | bool | NO | false |  | 是否强制语种匹配 |
| `protect_days` | int | NO | 3 |  | 保护期天数 |
| `fallback` | varchar(16) | NO | 'public' |  | 无匹配时兜底（public 进公海） |
| `is_active` | bool | NO | true |  | 是否启用 |
| `updated_by` | int | YES |  | FK→person | 最后修改人（person.id） |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `assign_rule_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `assign_rule_org_name_key` | UNIQUE | `UNIQUE (org_id, name)` |
| `assign_rule_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id)` |
| `assign_rule_updated_by_fkey` | FOREIGN KEY | `FOREIGN KEY (updated_by) REFERENCES person(id)` |
| `assign_rule_fallback_check` | CHECK | CHECK（fallback 取值 ∈ {public, supervisor, hold}） |
| `assign_rule_level_check` | CHECK | CHECK（prefer_level 取值 ∈ {A, B, C, D}） |
| `assign_rule_load_check` | CHECK | CHECK（max_load >= 0 AND max_load <= 200） |
| `assign_rule_protect_check` | CHECK | CHECK（protect_days >= 0 AND protect_days <= 180） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `assign_rule_org_name_key` | `CREATE UNIQUE INDEX assign_rule_org_name_key ON public.assign_rule USING btree (org_id, name)` |
| `assign_rule_pkey` | `CREATE UNIQUE INDEX assign_rule_pkey ON public.assign_rule USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.assign_rule FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.19 跨境任务 — `crossborder_task`

- **模块**：A9 跨境控制面（广州）
- **职责**：广州侧权威任务状态机：对外 task_uid（UUID）幂等键、出境检索键最小化（仅非 PII）、租约心跳、重试上限与 DLQ、回程结果 OSS 引用、applied_attempt 保证重复回调不二次生效。
- **规模**：0 行 / 16 字段 / 4 索引 / 6 约束
- **行级安全**：已启用（`tenant_iso` ALL）
- **要点**：本表是广州侧的权威状态机；新加坡侧 worker 只消费任务与回传结果，不直接改本表之外的状态。

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `task_uid` | uuid | NO | gen_random_uuid() | UQ | 对外 task_id（UUID）：CRR 摆渡与回调的幂等键，全局唯一 |
| `org_id` | int | NO |  | FK→org | 所属租户（RLS 隔离键） |
| `type` | varchar(16) | NO |  |  | 任务类型：crawl（采集）\| enrich（补全）\| verify（境外背调） |
| `outbound_keys` | jsonb | NO |  |  | 仅允许 domain/public_company_name/public_homepage_url 等非 PII 键（出境前 DLP 兜底） |
| `status` | varchar(12) | NO | 'pending' |  | 状态：pending \| running \| success \| failed \| dlq |
| `attempt` | int | NO | 0 |  | 已尝试次数（≤ max_attempts） |
| `max_attempts` | int | NO | 3 |  | 最大尝试次数（默认 3，超限入 DLQ） |
| `worker_id` | varchar(64) | YES |  |  | 领取任务的 worker 标识（新加坡侧） |
| `lease_until` | timestamptz | YES |  |  | 租约到期时间：过期未心跳可被其他 worker 重领 |
| `heartbeat_at` | timestamptz | YES |  |  | 最近心跳时间 |
| `result_ref` | text | YES |  |  | 回程结果在 OSS 的 object key |
| `applied_attempt` | int | YES |  |  | 已生效的尝试号：重复回调/重复消费不再二次生效（幂等） |
| `last_error` | text | YES |  |  | 最近一次失败原因 |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `crossborder_task_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `crossborder_task_task_uid_key` | UNIQUE | `UNIQUE (task_uid)` |
| `crossborder_task_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id) ON UPDATE CASCADE ON DELETE RESTRICT` |
| `xtask_attempt_check` | CHECK | CHECK（attempt >= 0 AND max_attempts >= 1 AND attempt <= max_attempts） |
| `xtask_status_check` | CHECK | CHECK（status 取值 ∈ {pending, running, success, failed, dlq}） |
| `xtask_type_check` | CHECK | CHECK（type 取值 ∈ {crawl, enrich, verify}） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `crossborder_task_org_id_status_idx` | `CREATE INDEX crossborder_task_org_id_status_idx ON public.crossborder_task USING btree (org_id, status)` |
| `crossborder_task_pkey` | `CREATE UNIQUE INDEX crossborder_task_pkey ON public.crossborder_task USING btree (id)` |
| `crossborder_task_status_lease_until_idx` | `CREATE INDEX crossborder_task_status_lease_until_idx ON public.crossborder_task USING btree (status, lease_until)` |
| `crossborder_task_task_uid_key` | `CREATE UNIQUE INDEX crossborder_task_task_uid_key ON public.crossborder_task USING btree (task_uid)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.crossborder_task FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.20 智能体权限策略 — `agent_policy`

- **模块**：M15 运行时安全
- **职责**：动作×作用域的策略表：allow/ask/deny 三态，is_hard_rule=true 的规则系统强制、业务不可降级为 allow；matcher 承载 OPA/Cedar 条件表达式。
- **规模**：11 行 / 10 字段 / 2 索引 / 6 约束
- **行级安全**：已启用（`tenant_iso` ALL）
- **要点**：11 条策略中 6 条为硬规则（is_hard_rule=true），覆盖不可逆/高外发风险动作。

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | YES |  | FK→org | 所属租户；NULL 表示 global 作用域策略 |
| `action` | varchar(64) | NO |  | UQ（组合） | 动作标识（如 email.send / order.update / file.delete） |
| `decision` | varchar(8) | NO |  |  | 决策三态：allow \| ask \| deny |
| `is_hard_rule` | bool | NO | false |  | 是否硬规则：true 时系统强制、业务不可降级（CHECK 限制只能 deny/ask） |
| `scope` | varchar(8) | NO | 'org' | UQ（组合） | 作用域：org \| global |
| `matcher` | jsonb | YES |  |  | 匹配条件（OPA/Cedar 表达式，JSON） |
| `priority` | int | NO | 0 |  | 优先级（数值大者优先） |
| `note` | text | YES |  |  | 备注/规则说明 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `agent_policy_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `agent_policy_action_scope_key` | UNIQUE | `UNIQUE (action, scope)` |
| `agent_policy_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id) ON UPDATE CASCADE ON DELETE SET NULL` |
| `agent_policy_decision_check` | CHECK | CHECK（decision 取值 ∈ {allow, ask, deny}） |
| `agent_policy_hard_check` | CHECK | CHECK（is_hard_rule = false OR (decision = ANY ({'deny', 'ask'}[]))） |
| `agent_policy_scope_check` | CHECK | CHECK（scope 取值 ∈ {org, global}） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `agent_policy_action_scope_key` | `CREATE UNIQUE INDEX agent_policy_action_scope_key ON public.agent_policy USING btree (action, scope)` |
| `agent_policy_pkey` | `CREATE UNIQUE INDEX agent_policy_pkey ON public.agent_policy USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.agent_policy FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

### 4.21 智能体审计事件 — `agent_audit_event`

- **模块**：M15 运行时安全
- **职责**：全链路审计（意图→规划→授权→工具→产出）仅追加表：UPDATE/DELETE 被触发器 deny_audit_mutation() 拒绝，保留期 ≥ 2 年。
- **规模**：0 行 / 10 字段 / 3 索引 / 4 约束
- **行级安全**：已启用（`audit_append` INSERT；`audit_read` SELECT）

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | bigint | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `trace_id` | varchar(64) | NO |  |  | 链路追踪号：一次 agent 任务贯穿全阶段 |
| `org_id` | int | NO |  | FK→org | 所属租户（RLS 隔离键） |
| `actor` | varchar(64) | NO |  |  | 操作者标识（用户/服务/Agent） |
| `stage` | varchar(16) | NO |  |  | 生命周期阶段：intent \| plan \| authorize \| tool \| output |
| `action` | varchar(128) | NO |  |  | 具体动作 |
| `decision` | varchar(8) | YES |  |  | 授权决策：allow \| ask \| deny（可为空） |
| `is_hard_rule` | bool | NO | false |  | 是否命中硬规则 |
| `payload_enc` | bytea | YES |  |  | 载荷密文（DLP 处理后的入参/产出快照） |
| `created_at` | timestamptz | NO | now() |  | 记录时间（保留 ≥ 2 年） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `agent_audit_event_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `agent_audit_event_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id) ON UPDATE CASCADE ON DELETE RESTRICT` |
| `audit_decision_check` | CHECK | CHECK（decision IS NULL OR (decision = ANY ({'allow', 'ask', 'deny'}[]))） |
| `audit_stage_check` | CHECK | CHECK（stage 取值 ∈ {intent, plan, authorize, tool, output}） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `agent_audit_event_org_id_created_at_idx` | `CREATE INDEX agent_audit_event_org_id_created_at_idx ON public.agent_audit_event USING btree (org_id, created_at)` |
| `agent_audit_event_pkey` | `CREATE UNIQUE INDEX agent_audit_event_pkey ON public.agent_audit_event USING btree (id)` |
| `agent_audit_event_trace_id_created_at_idx` | `CREATE INDEX agent_audit_event_trace_id_created_at_idx ON public.agent_audit_event USING btree (trace_id, created_at)` |

**触发器**

- `audit_append_only` — `CREATE TRIGGER audit_append_only BEFORE DELETE OR UPDATE ON public.agent_audit_event FOR EACH ROW EXECUTE FUNCTION deny_audit_mutation()`

### 4.22 数据快照与回滚 — `data_snapshot`

- **模块**：M15 运行时安全
- **职责**：变更前后快照：按 trace_id + round 支持整轮回滚；批量变更超阈值时必须记录审批人（approved_by）。
- **规模**：0 行 / 9 字段 / 3 索引 / 3 约束
- **行级安全**：已启用（`tenant_iso` ALL）

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `trace_id` | varchar(64) | NO |  |  | 关联审计链路号 |
| `org_id` | int | NO |  | FK→org | 所属租户（RLS 隔离键） |
| `entity` | varchar(64) | NO |  |  | 实体名（表名/模型名） |
| `round` | int | NO |  |  | 逻辑轮次：整轮回滚按 trace_id + round 定位 |
| `before_enc` | bytea | YES |  |  | 变更前快照密文 |
| `after_enc` | bytea | YES |  |  | 变更后快照密文 |
| `approved_by` | varchar(64) | YES |  |  | 审批人（批量变更超阈值时必须记录） |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `data_snapshot_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `data_snapshot_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id) ON UPDATE CASCADE ON DELETE RESTRICT` |
| `snapshot_round_check` | CHECK | CHECK（round >= 0） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `data_snapshot_org_id_entity_created_at_idx` | `CREATE INDEX data_snapshot_org_id_entity_created_at_idx ON public.data_snapshot USING btree (org_id, entity, created_at)` |
| `data_snapshot_pkey` | `CREATE UNIQUE INDEX data_snapshot_pkey ON public.data_snapshot USING btree (id)` |
| `data_snapshot_trace_id_round_idx` | `CREATE INDEX data_snapshot_trace_id_round_idx ON public.data_snapshot USING btree (trace_id, round)` |

### 4.23 同意台账（GDPR/PIPL） — `consent_record`

- **模块**：M11 合规
- **职责**：M11-04 同意与退订台账：退订按目的地址哈希生效，禁止对未同意用途营销/事务消息越权发送。
- **规模**：0 行 / 9 字段 / 3 索引 / 5 约束
- **行级安全**：已启用（`tenant_iso` ALL）

**字段**

| 字段 | 类型 | 可空 | 默认值 | 键 | 说明 |
| --- | --- | :--: | --- | --- | --- |
| `id` | int | NO | 自增（BY DEFAULT） | PK（自增） | 主键（自增标识） |
| `org_id` | int | NO |  | UQ（组合）·FK→org | 所属租户（RLS 隔离键） |
| `channel` | varchar(16) | NO |  | UQ（组合） | 渠道 |
| `value_hash` | varchar(64) | NO |  | UQ（组合） | 目的地址（邮箱/手机号）HMAC 哈希 |
| `status` | varchar(16) | NO |  |  | 状态 |
| `purposes` | text[] | NO | '{}' |  | 同意用途数组 |
| `source` | varchar(64) | YES |  |  | 同意来源 |
| `created_at` | timestamptz | NO | now() |  | 创建时间 |
| `updated_at` | timestamptz | NO | now() |  | 更新时间（触发器自动维护） |

**约束**

| 约束名 | 类型 | 定义 |
| --- | --- | --- |
| `consent_record_pkey` | PRIMARY KEY | `PRIMARY KEY (id)` |
| `consent_record_org_id_channel_value_hash_key` | UNIQUE | `UNIQUE (org_id, channel, value_hash)` |
| `consent_record_org_id_fkey` | FOREIGN KEY | `FOREIGN KEY (org_id) REFERENCES org(id)` |
| `consent_record_channel_check` | CHECK | CHECK（channel 取值 ∈ {email, b2b, website, whatsapp, social}） |
| `consent_record_status_check` | CHECK | CHECK（status 取值 ∈ {subscribed, unsubscribed}） |

**索引**

| 索引名 | 定义 |
| --- | --- |
| `consent_record_org_id_channel_value_hash_key` | `CREATE UNIQUE INDEX consent_record_org_id_channel_value_hash_key ON public.consent_record USING btree (org_id, channel, value_hash)` |
| `consent_record_org_id_status_idx` | `CREATE INDEX consent_record_org_id_status_idx ON public.consent_record USING btree (org_id, status)` |
| `consent_record_pkey` | `CREATE UNIQUE INDEX consent_record_pkey ON public.consent_record USING btree (id)` |

**触发器**

- `trg_set_updated_at` — `CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.consent_record FOR EACH ROW EXECUTE FUNCTION set_updated_at()`

## 五、关键值域与状态机

| 表.字段 | 值域 | 说明 |
| --- | --- | --- |
| `inquiry.level` | A / B / C / D | 线索分级；由 `score`（0–100）与五维分项 `breakdown` 决定 |
| `inquiry.stage` | new → qualified → assigned → responded → quoted → sampled → won | 七级漏斗；`lost` 终止需理由、`duplicate` 重复不入漏斗分母；`prev_stage` 支撑 reach 累计到达口径 |
| `inquiry.filter_state` | accepted / review / rejected | 入站过滤四态判定；review 转人工 |
| `inquiry.dedup_state` | pending / review / same_inquiry / same_customer_new / different | 客户维度与内容维度解耦查重；review 疑似重复转人工 |
| `inquiry.diligence_state` | pending → 确认可开发 / 复核 / 红线拒绝 | 背调状态机；未确认可开发不得进入首响承诺档与开发信 |
| `inquiry_draft.tier` / `status` | info / commit；pending_review → approved / rejected / voided | 无自动发送路径；承诺档受背调红线约束 |
| `evidence_entry.evidence_level` | single_field / multi / confirmed / unverified | 仅 confirmed/multi 且已确认、置信度达标者可对外引用 |
| `master_data_ledger.state` | pending / created / merged / review / discarded / error | 主数据采集每行判定；discarded 须人工确认 |
| `crossborder_task.status` | pending → running → success / failed / dlq | 租约 `lease_until` 过期可重领；`applied_attempt` 保证幂等 |
| `agent_policy.decision` | allow / ask / deny | 硬规则（`is_hard_rule`）只能 deny/ask，业务不可降级 |
| `agent_audit_event.stage` | intent / plan / authorize / tool / output | 全链路五阶段留痕，仅追加 |
| `person.role` | system_admin / gm / marketing_manager / ops_supervisor / ops_specialist | M16-02 五角色；能力点由 `role_permission` 授予 |
| `role_permission.effect` / `scope` | allow / deny；self / subtree / org | deny 优先不可绕过；scope 决定生效范围 |

## 六、行级安全（RLS）与不可变审计

- 23 张表全部启用 RLS，共 24 条策略；除 `agent_audit_event`（INSERT/SELECT 分离）与 `agent_policy`（允许 global 行）外，均为 `tenant_iso` 全操作策略。
- 隔离谓词：`org_id = current_org_id()`（`org` 表为 `id = current_org_id()`；`agent_policy` 额外放行 `org_id IS NULL` 的全局行）。
- `current_org_id()` 读取会话变量 `app.org_id`；应用必须使用非属主角色 `emo_app` 连接，属主与超级用户默认绕过 RLS。
- `agent_audit_event` 由触发器 `audit_append_only`（函数 `deny_audit_mutation()`）拒绝 UPDATE/DELETE，实现「审计不可篡改」。
- `updated_at` 由触发器 `trg_set_updated_at`（函数 `set_updated_at()`）在 UPDATE 时自动维护，共 21 张表受管。

## 七、向量与检索

- `inquiry.embedding`、`evidence_entry.embedding` 均为 `vector(1024)`（pgvector 0.8.7），Prisma 侧声明为 Unsupported，读写走原生 SQL。
- 两个 HNSW 索引使用余弦距离：`inquiry_embedding_hnsw`、`evidence_embedding_hnsw`（`vector_cosine_ops`）；Prisma 5.20 无法表达 hnsw，`migrate diff` 会误报 DROP，须手工删除。
- 部分索引（带 WHERE 条件）：`person_org_email_key`（email 非空唯一）、`sales_org_emp_code_key`（emp_code 非空唯一）、`sales_org_external_ref_key`（external_ref 非空唯一）。
- 其余检索走 btree 组合索引（如 `inquiry_org_stage_idx`、`inquiry_org_filter_idx`、`inquiry_org_dedup_idx`、`customer_org_owner_idx`）。

## 八、使用约定

1. **连接身份**：业务代码一律使用 `emo_app`，不要用 `postgres`（属主绕过 RLS）；连接串见 `.env` 的 `EMO_DATABASE_URL`，口令不入库。
2. **会话上下文**：每次取连接先 `SET app.org_id = '<org id>'`（事务内可用 `SET LOCAL`），否则查询返回 0 行。
3. **写入纪律**：`agent_audit_event` 只追加；`inquiry_draft` 恒 pending_review 不自动发送；硬规则策略不可改为 allow。
4. **PII**：`inquiry.display_text` 为 DLP 脱敏后正文（原文不入库）、`agent_audit_event.payload_enc`/`data_snapshot.before_enc/after_enc` 存密文；`consent_record` 与 `md_source_config`/`channel_account` 只存哈希或凭据尾号，禁止明文落库。
5. **迁移**：结构变更以 `emo-amp/db/prisma/migrations` 为准（0001–0020 已应用）；注意 Prisma 5.20 无法表达 hnsw，`migrate diff` 误报的两条 DROP INDEX 必须手工删除。
6. **本字典的维护**：字段/约束/索引发生变更后重新反查生成，版本号递增，旧版本保留。

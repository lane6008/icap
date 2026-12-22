// 导航文案中文化：eyebrow 装饰英文 + specs/menu 展示文案里的非外贸英文。
// 逐条断言命中，未命中即报错，避免静默漏改。
import { readFileSync, writeFileSync } from 'node:fs';

const DIR = 'e:/0-Qoder/0-ICAP/apps/web/src/nav/';

/** eyebrow 英文原值 → 中文（模块级只用功能号；叶子级标注所属模块） */
const EYEBROW = {
  WORKBENCH: 'M1',
  'WORKBENCH \u00B7 MARKETING': 'M1 \u00B7 今日工作台',
  'WORKBENCH \u00B7 SALES': 'M1 \u00B7 今日工作台',
  'WORKBENCH \u00B7 ADMIN': 'M1 \u00B7 今日工作台',
  TOOLBOX: 'M1 \u00B7 今日工作台',
  INQUIRIES: 'M2',
  'INQUIRY LIST': 'M2 \u00B7 市场询盘',
  'NEW INQUIRY': 'M2 \u00B7 市场询盘',
  'RAW LEDGER': 'M2 \u00B7 市场询盘',
  SOURCES: 'M2 \u00B7 市场询盘',
  CONVERSION: 'M3',
  DILIGENCE: 'M3 \u00B7 销售转化',
  'FOLLOW-UP': 'M3 \u00B7 销售转化',
  QUOTATION: 'M3 \u00B7 销售转化',
  SAMPLE: 'M3 \u00B7 销售转化',
  'WON / LOST': 'M3 \u00B7 销售转化',
  ANALYTICS: 'M4',
  FUNNEL: 'M4 \u00B7 经营看板',
  OPERATIONS: 'M4 \u00B7 经营看板',
  SALES: 'M4 \u00B7 经营看板',
  INSIGHT: 'M4 \u00B7 经营看板',
  'MASTER DATA': 'M5',
  'MARKETING STAFF': 'M5 \u00B7 信息管理',
  'SALES STAFF': 'M5 \u00B7 信息管理',
  CUSTOMERS: 'M5 \u00B7 信息管理',
  'CUSTOMER 360\u00B0': 'M5 \u00B7 信息管理',
  RULES: 'M6',
  COLLECTION: 'M6 \u00B7 规则设置',
  DEDUPLICATION: 'M6 \u00B7 规则设置',
  'DILIGENCE RULES': 'M6 \u00B7 规则设置',
  ASSIGNMENT: 'M6 \u00B7 规则设置',
  'PUBLIC / PRIVATE SEA': 'M6 \u00B7 规则设置',
  'SLA RULES': 'M6 \u00B7 规则设置',
  'SEND PERMISSION': 'M6 \u00B7 规则设置',
  'WORK CALENDAR': 'M6 \u00B7 规则设置',
  KNOWLEDGE: 'M7',
  ENTRIES: 'M7 \u00B7 知识库',
  EVIDENCE: 'M7 \u00B7 知识库',
  'RAG SEARCH': 'M7 \u00B7 知识库',
  MAINTENANCE: 'M7 \u00B7 知识库',
  SYSTEM: 'M9',
  'DATA SOURCES': 'M9 \u00B7 系统设置',
  FERRY: 'M9 \u00B7 系统设置',
  RBAC: 'M9 \u00B7 系统设置',
  'RISK GATE': 'M9 \u00B7 系统设置',
  GUARDRAIL: 'M9 \u00B7 系统设置',
  'DB CHECK': 'M9 \u00B7 系统设置',
  'CROSS-BORDER': 'M9 \u00B7 系统设置',
  ACCOUNT: 'M10',
  LOGIN: 'M10 \u00B7 账户与安全',
  'ROLE REDIRECT': 'M10 \u00B7 账户与安全',
  'WEAK PASSWORD': 'M10 \u00B7 账户与安全',
  RESET: 'M10 \u00B7 账户与安全',
  SESSION: 'M10 \u00B7 账户与安全',
  FEISHU: 'M11',
  'IDENTITY MAP': 'M11 \u00B7 飞书集成',
  OUTBOUND: 'M11 \u00B7 飞书集成',
  'TEMP PASSWORD': 'M11 \u00B7 飞书集成',
  OAUTH: 'M11 \u00B7 飞书集成',
};

/** 精确串替换：[文件, 原文, 新文, 期望次数] */
const REPS = [
  // ── menu.ts ──
  ['menu.ts', "eyebrow: string; // 英文小标题", "eyebrow: string; // 页眉小标题（模块归属）", 1],
  ['menu.ts', "title: 'BI 看板'", "title: '经营看板'", 1],
  ["menu.ts", "desc: '按 PRD 9.1 口径的漏斗 / 运营 / 销售统计与对账看板。'", "desc: '按需求文档 9.1 口径的漏斗 / 运营 / 销售统计与对账看板。'", 1],
  ['menu.ts', "title: '规则提示：Marketing 需掌握规则'", "title: '规则提示：市场岗需掌握规则'", 1],
  ['menu.ts', "title: '赢单凭证 Checklist'", "title: '赢单凭证清单'", 1],
  ['menu.ts', "title: '报价版本 Diff'", "title: '报价版本对比'", 1],
  ['menu.ts', "title: '毛利反推（标注 cost_snapshot 时间戳）'", "title: '毛利反推（标注成本快照时间戳）'", 1],
  ['menu.ts', "title: '跟进 SOP 引擎（72h/1周/2周/1月）'", "title: '跟进标准流程引擎（72小时 / 1周 / 2周 / 1月）'", 1],
  ['menu.ts', "title: 'won（凭证齐备·主管及以上确认）'", "title: '赢单（凭证齐备·主管及以上确认）'", 1],
  ['menu.ts', "title: 'lost（原因码·主管复核·可唤醒）'", "title: '丢单（原因码·主管复核·可唤醒）'", 1],
  ['menu.ts', "desc: '成交周期（中位 + P90）、赢单率（分母含复核后 lost）。'", "desc: '成交周期（中位数 + 90 分位）、赢单率（分母含复核后丢单）。'", 1],
  ['menu.ts', "desc: 'Agent 驱动的市场洞察、预警与建议、自动经营报告。'", "desc: '智能体驱动的市场洞察、预警与建议、自动经营报告。'", 1],
  ['menu.ts', "title: '市场洞察（Agent）'", "title: '市场洞察（智能体）'", 1],
  ['menu.ts', "title: '预警与建议（Agent）'", "title: '预警与建议（智能体）'", 1],
  ['menu.ts', "desc: '人员表、分派画像、在线状态、工作统计、duty_tag 维护。'", "desc: '人员表、分派画像、在线状态、工作统计、职能标签维护。'", 1],
  ['menu.ts', "desc: '规则即 prompt · 版本 · 试算 · 留痕可回放。'", "desc: '规则即提示词 · 版本 · 试算 · 留痕可回放。'", 1],
  ['menu.ts', "desc: '商品库 / 认证 / FAQ，多语言 + 附件 + 字段级来源。'", "desc: '商品库 / 认证 / 常见问题，多语言 + 附件 + 字段级来源。'", 1],
  ['menu.ts', "title: 'RAG 检索'", "title: '知识检索'", 1],
  ['menu.ts', "title: 'RAG 检索服务（P1）'", "title: '知识检索服务（一期）'", 1],
  ['menu.ts', "title: '知识条目管理（P1）'", "title: '知识条目管理（一期）'", 1],
  ['menu.ts', "title: '证据分级与验证（P1）'", "title: '证据分级与验证（一期）'", 1],
  ['menu.ts', "title: '维护与时效（P1/P2）'", "title: '维护与时效（一期/二期）'", 1],
  ['menu.ts', "desc: '数据源、摆渡、权限矩阵、风控护栏、DB 自检与合规门禁。'", "desc: '数据源、摆渡、权限矩阵、风控护栏、数据库自检与合规门禁。'", 1],
  ['menu.ts', "desc: 'M7 唯一知识主数据，证据分级 + RAG 门控 + 引用溯源。'", "desc: 'M7 唯一知识主数据，证据分级 + 检索门控 + 引用溯源。'", 1],
  ['menu.ts', "desc: 'M9-02 新加坡→广州摆渡任务、幂等防环、DLQ、出境清单。'", "desc: 'M9-02 新加坡→广州摆渡任务、幂等防环、死信队列、出境清单。'", 1],
  ['menu.ts', "desc: 'M9-03 9 角色 × 能力 × scope 权限矩阵。'", "desc: 'M9-03 9 角色 × 能力 × 数据范围 权限矩阵。'", 1],
  ['menu.ts', "title: '权限设置（角色×能力×scope）'", "title: '权限设置（角色 × 能力 × 数据范围）'", 1],
  ['menu.ts', "desc: 'M9-05 注入检测清洗、DLP 脱敏、动作三态授权 + 全链路审计。'", "desc: 'M9-05 注入检测清洗、数据防泄漏脱敏、动作三态授权 + 全链路审计。'", 1],
  ['menu.ts', "title: 'DB 自检'", "title: '数据库自检'", 2],
  ['menu.ts', "desc: 'M10-01 账号密码登录：盐值 hash、随机初始密码、首登强制改密（改密前会话仅放行改密页）。'", "desc: 'M10-01 账号密码登录：盐值哈希、随机初始密码、首登强制改密（改密前会话仅放行改密页）。'", 1],
  ['menu.ts', "title: '账号-密码（盐值 hash / 初始密码 / 首登强制改密）'", "title: '账号-密码（盐值哈希 / 初始密码 / 首登强制改密）'", 1],
  ['menu.ts', "desc: 'M10-02 市场→M1-01，销售→M1-02，gm/owner→M4，admin→M1-03。'", "desc: 'M10-02 市场→市场工作台，销售→销售工作台，总经理/老板→经营看板，管理员→管理员工作台。'", 1],
  ['menu.ts', "desc: 'M11-03 管理员/主管重置，飞书私聊直发本人，重置后旧会话失效；P2 自助找回。'", "desc: 'M11-03 管理员/主管重置，飞书私聊直发本人，重置后旧会话失效；二期自助找回。'", 1],
  ['menu.ts', "title: '密码重置与找回（飞书直发 / P2 自助）'", "title: '密码重置与找回（飞书直发 / 二期自助）'", 1],
  ['menu.ts', "desc: 'M9-09 HttpOnly 会话 cookie + CSRF、会话生命周期与登出失效；登录频控锁定 P2。'", "desc: 'M9-09 安全会话令牌 + 跨站请求防护、会话生命周期与登出失效；登录频控锁定为二期。'", 1],
  ['menu.ts', "title: '登录防护与会话生命周期（P1/P2）'", "title: '登录防护与会话生命周期（一期/二期）'", 1],
  ['menu.ts', "desc: 'M11-01 open_id ↔ ICAP 用户一一对应，最小权限。'", "desc: 'M11-01 飞书用户标识 ↔ ICAP 账号一一对应，最小权限。'", 1],
  ['menu.ts', "title: '企业自建应用与身份映射（P1）'", "title: '企业自建应用与身份映射（一期）'", 1],
  ['menu.ts', "desc: 'M11-02 群 Webhook + 机器人私聊，仅摘要 + 回链、PII 不出域。'", "desc: 'M11-02 群机器人 + 私聊通知，仅摘要 + 回链、个人信息不出域。'", 1],
  ['menu.ts', "title: '出站通知（P1）'", "title: '出站通知（一期）'", 1],
  ['menu.ts', "title: 'OAuth 登录'", "title: '扫码登录'", 1],
  ['menu.ts', "title: 'OAuth 登录（IdP，P2）'", "title: '扫码 / 免登登录（统一身份，二期）'", 1],
  ['menu.ts', "title: 'PI / 合同（P1 人工上传归档）'", "title: 'PI / 合同（一期人工上传归档）'", 1],
  ['menu.ts', "title: '成本构成与税则校验（P1 成本链）'", "title: '成本构成与税则校验（一期成本链）'", 1],
  ['menu.ts', "title: '职能会签节点（P1 财务·法务）'", "title: '职能会签节点（一期财务·法务）'", 1],
  ['menu.ts', "desc: 'M6-07 唯一 SLA 计时基准（day_type / 时段 / 团队范围）。'", "desc: 'M6-07 唯一 SLA 计时基准（日期类型 / 时段 / 团队范围）。'", 1],
  ['menu.ts', "desc: 'M9-06 连接 / 身份表 / 权限矩阵 / 规则版本 / 投影对账 / 日历健康度。'", "desc: 'M9-06 连接 / 身份表 / 权限矩阵 / 规则版本 / 投影对账 / 日历健康度。'", 1],
  ['menu.ts', "desc: 'PIA / 出境路径 / 法定路径三要素门禁，未联签默认关闭。'", "desc: '个人信息保护评估 / 出境路径 / 法定路径三要素门禁，未联签默认关闭。'", 1],

  // ── specs/account.ts ──
  ['specs/account.ts', "note: 'GET /auth/me · 用户与角色'", "note: '当前登录账号与角色'", 1],
  ['specs/account.ts', "note: 'GET /auth/me · 角色决定首页跳转'", "note: '读取当前账号角色，据此决定首页跳转'", 1],
  ['specs/account.ts', "note: 'GET /auth/me · HttpOnly 会话 cookie'", "note: '读取当前会话状态与安全令牌'", 1],
  ['specs/account.ts', "note: '登录成功按角色跳转首页：owner/gm→BI 看板；system_admin→admin 工作台；销售角色→销售工作台；市场/运营角色→市场工作台。'", "note: '登录成功按角色跳转首页：总经理/老板→经营看板；系统管理员→管理员工作台；销售角色→销售工作台；市场/运营角色→市场工作台。'", 1],
  ['specs/account.ts', "note: '管理员/主管重置后由飞书私聊直发本人，管理员不见明文；自助找回为 P2。'", "note: '管理员/主管重置后由飞书私聊直发本人，管理员不见明文；自助找回为二期。'", 1],
  ['specs/account.ts', "when: '入站事件幂等留痕（P1 回流骨架），仅存摘要'", "when: '入站事件幂等留痕（一期回流骨架），仅存摘要'", 1],
  ['specs/account.ts', "label: '群 Webhook 通知'", "label: '群机器人通知'", 1],
  ['specs/account.ts', "label: '群 Webhook'", "label: '群机器人'", 1],
  ['specs/account.ts', "when: '仅摘要 + 回链；禁止携带客户明文与 PII'", "when: '仅摘要 + 回链；禁止携带客户明文与个人信息'", 1],
  ['specs/account.ts', "when: '飞书用户标识与 ICAP 用户一一对应；留空即解除绑定'", "when: '飞书用户标识与 ICAP 账号一一对应；留空即解除绑定'", 1],

  // ── specs/analytics.ts ──
  ['specs/analytics.ts', "note: 'GET /analytics/funnel · 各阶段存量 / 流量 / 转化率 / 流失'", "note: '各阶段存量 / 流量 / 转化率 / 流失'", 1],
  ['specs/analytics.ts', "note: 'GET /analytics/sales · 运营口径聚合'", "note: '运营口径聚合数据'", 1],
  ['specs/analytics.ts', "note: 'GET /analytics/recon · 投影 vs 事件流回放差异'", "note: '阶段投影与事件流回放的差异对账'", 1],
  ['specs/analytics.ts', "note: 'GET /analytics/sales · 赢单率分母含复核后 lost；成交周期中位 + P90'", "note: '赢单率分母含复核后丢单；成交周期取中位数 + 90 分位'", 1],

  // ── specs/conversion.ts ──
  ['specs/conversion.ts', "note: 'GET /diligence/pending · 红线优先排序；红线不得直接批准'", "note: '待背调队列；红线优先排序，红线不得直接批准'", 1],
  ['specs/conversion.ts', "when: '红线须改判（overridden）并留理由；改判无因会被拒'", "when: '红线须改判覆盖并留理由；改判无因会被拒'", 1],
  ['specs/conversion.ts', "placeholder: 'en / zh'", "placeholder: '语种代码，如 en / zh'", 1],
  ['specs/conversion.ts', "note: 'GET /followup/drafts/pending · 承诺类须销售主管及以上审定'", "note: '待审草稿队列；承诺类须销售主管及以上审定'", 1],
  ['specs/conversion.ts', "label: '报价要素 JSON'", "label: '报价要素明细'", 1],
  ['specs/conversion.ts', "label: '金额 USD'", "label: '金额（美元）'", 2],
  ['specs/conversion.ts', "title: '报价单（按 ID 查询后操作）'", "title: '报价单（按编号查询后操作）'", 1],
  ['specs/conversion.ts', "note: '报价无列表接口：输入报价单 ID 查询，再执行提交/批准/驳回/修订'", "note: '报价无列表接口：输入报价单编号查询，再执行提交 / 批准 / 驳回 / 修订'", 1],
  ['specs/conversion.ts', "when: '已批准版本不可覆盖，另起 version+1'", "when: '已批准版本不可覆盖，另起新版本（版本号 +1）'", 1],
  ['specs/conversion.ts', "label: '要素 JSON'", "label: '要素明细'", 1],
  ['specs/conversion.ts', "note: 'GET /triplegate/inquiries · 赢单/丢单均通过漏斗事件提交，阶段不可直写'", "note: '赢单 / 丢单均通过漏斗事件提交，阶段不可直写'", 1],

  // ── specs/inquiry.ts ──
  ['specs/inquiry.ts', "note: 'GET /triplegate/inquiries · 列表只展示主要字段与当前状态；完整内容走「事件时间轴」与操作弹窗'", "note: '列表只展示主要字段与当前状态；完整内容走「事件时间轴」与操作弹窗'", 1],
  ['specs/inquiry.ts', "note: '采集台账是原始数据列表（inquiry_raw 仅追加留痕）：", "note: '采集台账是原始数据列表（仅追加留痕）：", 1],

  // ── specs/knowledge.ts ──
  ['specs/knowledge.ts', "placeholder: 'zh / en'", "placeholder: '语种代码，如 zh / en'", 1],
  ['specs/knowledge.ts', "label: '字段级结构 JSON（可选）'", "label: '字段级结构明细（可选）'", 1],
  ['specs/knowledge.ts', "when: '修订生成新版本（version+1）；已验证条目变更后须重新提交验证'", "when: '修订生成新版本（版本号 +1）；已验证条目变更后须重新提交验证'", 1],
  ['specs/knowledge.ts', "note: 'GET /knowledge/entries · 只展示主要字段与证据分级；完整内容走「查看条目」弹窗'", "note: '只展示主要字段与证据分级；完整内容走「查看条目」弹窗'", 1],
  ['specs/knowledge.ts', "note: 'GET /knowledge/entries/pending · 证据分级为待处理的条目，按提交时间升序'", "note: '证据分级为待处理的条目，按提交时间升序'", 1],
  ['specs/knowledge.ts', "note: 'GET /knowledge/entries · 关注 valid_until 到期与版本链；到期条目不得被承诺类引用'", "note: '关注有效期到期与版本链；到期条目不得被承诺类引用'", 1],
  ['specs/knowledge.ts', "label: 'RAG 检索'", "label: '知识检索'", 1],

  // ── specs/master.ts ──
  ['specs/master.ts', "label: '客户行 JSON 数组'", "label: '客户行列表'", 1],
  ['specs/master.ts', "note: 'GET /customer/list · 只展示主要字段与等级；完整生命周期走「360° 时间线」弹窗'", "note: '只展示主要字段与等级；完整生命周期走「360° 时间线」弹窗'", 1],
  ['specs/master.ts', "note: '按客户 ID 查询全生命周期时间线（询盘 / 报价 / 归属变更）；查询为只读，合并仲裁在「客户信息」页执行。'", "note: '按客户编号查询全生命周期时间线（询盘 / 报价 / 归属变更）；查询为只读，合并仲裁在「客户信息」页执行。'", 1],
  ['specs/master.ts', "note: 'GET /customer/:id/timeline'", "note: '按上方客户编号查询该客户的全生命周期时间线'", 1],

  // ── specs/rules.ts ──
  ['specs/rules.ts', "label: '分渠道规则 JSON'", "label: '分渠道规则明细'", 1],
  ['specs/rules.ts', "plan 取 quick / deep'", "方案取 quick（快速背调）/ deep（深度背调）'", 1],
  ['specs/rules.ts', "note: 'GET /triplegate/inquiries · 归属与阶段以行内状态为准'", "note: '归属与阶段以行内状态为准'", 1],
  ['specs/rules.ts', "note: 'GET /assign/public · 认领受负载上限约束，撞单（他人私海）会被拦截'", "note: '公海询盘队列；认领受负载上限约束，撞单（他人私海）会被拦截'", 1],
  ['specs/rules.ts', "when: '按工具配置 allow / ask / deny；硬规则不可降级'", "when: '按工具配置放行 / 需确认 / 拒绝；硬规则不可降级'", 1],
  ['specs/rules.ts', "placeholder: 'send.customer.others'", "placeholder: '如 send.customer.others（向他人客户发件）'", 1],
  ['specs/rules.ts', "placeholder: 'followup.send'", "placeholder: '如 followup.send（跟进发件）'", 1],
  ['specs/rules.ts', "note: 'GET /compliance/rules · 采集过滤 + 分渠道背调（含是否生效）'", "note: '采集过滤 + 分渠道背调（含是否生效）'", 1],
  ['specs/rules.ts', "note: 'GET /guardrail/policies · 工具 / 决策 / 是否硬规则'", "note: '工具 / 决策 / 是否硬规则'", 1],

  // ── specs/shared.ts ──
  ['specs/shared.ts', "placeholder: 'en / zh'", "placeholder: '语种代码，如 en / zh'", 1],
  ['specs/shared.ts', "when: '登记采集渠道与接入方式，凭据只存 KMS 引用'", "when: '登记采集渠道与接入方式，凭据只存密钥服务引用'", 1],
  ['specs/shared.ts', "hint: '仅填 KMS 引用，禁止填明文密钥'", "hint: '仅填密钥服务引用，禁止填明文密钥'", 1],
  ['specs/shared.ts', "label: '限流（req/s）'", "label: '限流（次/秒）'", 1],
  ['specs/shared.ts', "label: '限流(req/s)'", "label: '限流（次/秒）'", 1],
  ['specs/shared.ts', "note: 'GET /ingest/sources · 渠道配置、限流与健康度'", "note: '渠道配置、限流与健康度'", 1],
  ['specs/shared.ts', "同渠道原始 ID 复用既有询盘", "同渠道原始编号复用既有询盘", 1],
  ['specs/shared.ts', "note: 'GET /ingest/raw · 只列原始信息主要字段与三道关的最终结果；", "note: '只列原始信息主要字段与三道关的最终结果；", 1],
  ['specs/shared.ts', "note: 'GET /identity/users · 角色、职能标签与在线状态'", "note: '角色、职能标签与在线状态'", 1],
  ['specs/shared.ts', "when: '置为非 active 会立即撤销该账号在途会话'", "when: '置为停用状态会立即撤销该账号在途会话'", 1],
  ['specs/shared.ts', "hint: '建议一人一角色：叠加多角色会因 deny 优先导致部分能力 403'", "hint: '建议一人一角色：叠加多角色会因拒绝规则优先导致部分能力不可用'", 1],
  ['specs/shared.ts', "note: 'GET /feishu/events · 仅存摘要 + 回链，不落明文与 PII'", "note: '仅存摘要 + 回链，不落明文与个人信息'", 1],
  ['specs/shared.ts', "when: '验证跨节假日/调休的截止时间；未维护年份会返回 fallbackYears 告警'", "when: '验证跨节假日 / 调休的截止时间；未维护年份会返回缺失年份告警'", 1],

  // ── specs/system.ts ──
  ['specs/system.ts', "同 taskId+attempt 幂等", "同任务编号 + 重试次数幂等", 1],
  ['specs/system.ts', "label: '出境清单 JSON（可选）'", "label: '出境清单明细（可选）'", 1],
  ['specs/system.ts', "title: '死信队列 DLQ'", "title: '死信队列（DLQ）'", 1],
  ['specs/system.ts', "note: 'GET /ferry/dlq · 仅状态为死信的任务；重放前先确认失败原因'", "note: '仅状态为死信的任务；重放前先确认失败原因'", 1],
  ['specs/system.ts', "label: '阈值 JSON'", "label: '阈值明细'", 1],
  ['specs/system.ts', "when: '按当前策略与闸门返回 allow / ask / deny；硬规则不可降级'", "when: '按当前策略与闸门返回放行 / 需确认 / 拒绝；硬规则不可降级'", 1],
  ['specs/system.ts', "when: '按工具配置 allow / ask / deny；硬规则不可降级'", "when: '按工具配置放行 / 需确认 / 拒绝；硬规则不可降级'", 1],
  ['specs/system.ts', "placeholder: 'quotation.approve'", "placeholder: '如 quotation.approve（报价审批）'", 1],
  ['specs/system.ts', "label: '出口 DLP 扫描'", "label: '出境数据防泄漏扫描'", 1],
  ['specs/system.ts', "when: '命中敏感信息即脱敏或拦截，PII 不出域'", "when: '命中敏感信息即脱敏或拦截，个人信息不出域'", 1],
  ['specs/system.ts', "placeholder: 'quotation.batch_approve'", "placeholder: '如 quotation.batch_approve（报价批量审批）'", 1],
  ['specs/system.ts', "label: '关联对象 JSON（可选）'", "label: '关联对象明细（可选）'", 1],
  ['specs/system.ts', "label: '载荷 JSON（可选）'", "label: '载荷明细（可选）'", 1],
  ['specs/system.ts', "when: 'PIA / 出境路径 / 法定路径三要素齐备才放行；未联签默认关闭真实数据出境'", "when: '个人信息保护评估 / 出境路径 / 法定路径三要素齐备才放行；未联签默认关闭真实数据出境'", 1],
  ['specs/system.ts', "note: 'GET /ferry/stats · 待处理 / 执行中 / 成功 / 失败 / 死信'", "note: '待处理 / 执行中 / 成功 / 失败 / 死信'", 1],
  ['specs/system.ts', "note: '权限矩阵（9 角色 × 能力 × scope）为代码内置并由迁移维护，无在线配置接口；本页提供账号开通与角色查看。'", "note: '权限矩阵（9 角色 × 能力 × 数据范围）为代码内置并由迁移维护，无在线配置接口；本页提供账号开通与角色查看。'", 1],
  ['specs/system.ts', "note: 'GET /guardrail/risk-gate · 未配置时回落默认'", "note: '未配置时回落默认阈值'", 1],
  ['specs/system.ts', "note: 'GET /guardrail/policies'", "note: '当前生效的动作策略清单'", 1],
  ['specs/system.ts', "title: '审计导出（traceId 回放）'", "title: '审计导出（按链路追踪号回放）'", 1],
  ['specs/system.ts', "note: 'GET /guardrail/audit/export · 留存 ≥ 2 年'", "note: '审计导出记录留存 ≥ 2 年'", 1],
  ['specs/system.ts', "note: 'DB 自检为只读体检，无写操作；失败/告警项可直接看「仅问题项」。'", "note: '数据库自检为只读体检，无写操作；失败 / 告警项可直接看「仅问题项」。'", 1],
  ['specs/system.ts', "note: 'GET /dbcheck · overall + 各项 checks'", "note: '总体结论 + 各项检查明细'", 1],
  ['specs/system.ts', "note: 'GET /dbcheck/summary'", "note: '仅列出失败与告警项'", 1],
  ['specs/system.ts', "note: 'GET /compliance/gate · 放行 / 回落 + 原因'", "note: '放行 / 回落状态与原因'", 1],
  ['specs/system.ts', "note: 'GET /compliance/export-manifest · 白名单 + 法定路径'", "note: '出境字段白名单 + 法定路径'", 1],
  ['specs/system.ts', "title: 'DB 自检'", "title: '数据库自检'", 0],
];

const cache = new Map();
const load = (f) => {
  if (!cache.has(f)) cache.set(f, readFileSync(DIR + f, 'utf8'));
  return cache.get(f);
};
const save = (f) => writeFileSync(DIR + f, cache.get(f), 'utf8');

let miss = 0;
for (const [f, oldS, newS, expect] of REPS) {
  const src = load(f);
  let n = 0;
  let idx = 0;
  while ((idx = src.indexOf(oldS, idx)) !== -1) {
    idx += oldS.length;
    n++;
  }
  if (n !== expect) {
    console.log(`MISS ${f} expect=${expect} got=${n} :: ${oldS.slice(0, 70)}`);
    miss++;
    continue;
  }
  cache.set(f, src.split(oldS).join(newS));
}

// eyebrow：按行解析原值查表替换
for (const f of ['menu.ts']) {
  const lines = load(f).split('\n');
  let changed = 0;
  const out = lines.map((line) => {
    const m = line.match(/^(\s*eyebrow: )'([^']*)'(,?)$/);
    if (!m) return line;
    const zh = EYEBROW[m[2]];
    if (!zh) {
      console.log(`EYEBROW-UNMAPPED ${m[2]}`);
      miss++;
      return line;
    }
    changed++;
    return `${m[1]}'${zh}'${m[3]}`;
  });
  cache.set(f, out.join('\n'));
  console.log(`eyebrow replaced in ${f}: ${changed}`);
}

if (miss) {
  console.log(`ABORT: ${miss} 处未命中，未写盘`);
  process.exit(1);
}
for (const f of new Set(REPS.map((r) => r[0]))) save(f);
console.log('OK 全部命中并写盘');

// ICAP 功能菜单三层结构 —— 严格映射《ICAP系统设计思维导图 V1.4》功能模块 M1–M10 与 PRD 功能号。
// 一级 = modules（左侧窄图标主导航）；二级 = items（次级左栏子导航）；内容区 = features（L3 功能点卡片）。
// status: 'ready' = 后端接口已就绪（对应 controller 已在跑）；'planned' = 规划中/待接入（P2/P3）。
export type Status = 'ready' | 'planned';
export type WorkbenchView = 'marketing' | 'sales' | 'admin';

export interface Feature {
  code: string; // PRD/思维导图功能号
  title: string;
  status: Status;
}

export interface MenuLeaf {
  key: string;
  title: string;
  eyebrow: string; // 页眉小标题（模块归属）
  desc: string; // 一句说明
  status: Status;
  render?: 'workbench' | 'toolbox' | 'filter-rules' | 'permission'; // 内容区特殊渲染（复用已有真实 UI / 权限矩阵编辑器）；
  /**
   * render='workbench' 时的固定视角：marketing 市场工作台 / sales 销售工作台 / admin 系统管理员工作台。
   * 三视角由后端 /workbench/today?view= 同源给出，admin 视角后端另按角色 403 兜底（非 system_admin 不可读）。
   */
  view?: WorkbenchView;
  roles?: string[]; // 二级导航按角色可见性：缺省=全角色可见；给出则仅这些角色可见（与 user.roles 求交集）
  sysOnly?: boolean; // 仅系统管理员可见：凌驾于 system_admin/gm/owner 全开旁路之上（后端能力点也只授 system_admin 的页面用）
  viewOnly?: string[]; // 这些角色「可见但不可操作」（只读渲染，隐藏写操作）；system_admin/gm/owner 不受限
  features: Feature[];
}

export interface MenuModule {
  key: string;
  title: string; // 二级左栏子导航标题 + 顶部白条模块名
  navTitle?: string; // 一级窄图标导航显示文字（缺省回落到 title）
  eyebrow: string;
  icon: string; // AppLayout 内映射到 @ant-design/icons
  desc: string;
  roles?: string[]; // 一级导航按角色可见性：缺省=全角色可见；给出则仅这些角色可见（system_admin/gm/owner 始终旁路可见）
  items: MenuLeaf[];
}

export const MENU: MenuModule[] = [
  {
    key: 'M1',
    title: '今日工作台',
    navTitle: '工作台',
    eyebrow: 'M1',
    icon: 'dashboard',
    desc: '三块工作台按身份分流：市场工作台（市场部人员）、销售工作台（销售部人员）、admin工作台（仅系统管理员）；经理/主管在各自部门工作台内看下属升级与待我处理事项。',
    items: [
      {
        key: 'today-marketing',
        title: '市场工作台',
        eyebrow: 'M1 · 今日工作台',
        desc: '市场/运营视角：顶部统计 + 今日新增询盘（含手动刷新采集）+ 三道关待处理队列 + 异常提交 + 超时预警 + 市场线规则全量；市场部经理/运营主管另见「下属升级待处理」。市场部人员登录即落本页。',
        status: 'ready',
        render: 'workbench',
        view: 'marketing',
        // owner / gm 由全开旁路可见，无需列入
        roles: ['marketing_manager', 'ops_supervisor', 'ops_specialist'],
        features: [
          { code: 'M1-01-01', title: '待处理询盘：过滤 / 查重 / 分派三队列', status: 'ready' },
          { code: 'M1-01-02', title: '数据拉取异常：手动重试 / 提交系统管理员', status: 'ready' },
          { code: 'M1-01-03', title: '预警信息：首响 / 跟进超时', status: 'ready' },
          { code: 'M1-01-04', title: '规则提示：市场部运营相关规则全量', status: 'ready' },
          { code: 'M1-01-05', title: '今日新增询盘线索 + 手动刷新采集', status: 'ready' },
          { code: 'M1-01-06', title: '提交上级：一线→运营主管→市场部经理', status: 'ready' },
        ],
      },
      {
        key: 'today-sales',
        title: '销售工作台',
        eyebrow: 'M1 · 今日工作台',
        desc: '销售视角：顶部统计 + 今日新增派单（与待处理可切换）+ 公海列表 + 背调/出站异常提交 + 超时预警 + 销售线规则全量；销售主管/经理另见下属升级与待审核队列。销售部人员登录即落本页。',
        status: 'ready',
        render: 'workbench',
        view: 'sales',
        // owner / gm 由全开旁路可见，无需列入
        roles: ['sales_rep', 'sales_supervisor', 'sales_manager'],
        features: [
          { code: 'M1-02-01', title: '待处理询盘：本人及下属跟进队列', status: 'ready' },
          { code: 'M1-02-02', title: '公海询盘单：列表可认领', status: 'ready' },
          { code: 'M1-02-03', title: '预警信息：首响 / 跟进 / 阶段停滞超时', status: 'ready' },
          { code: 'M1-02-04', title: '规则提示：销售部运营相关规则全量', status: 'ready' },
          { code: 'M1-02-05', title: '今日新增派单（今日新增 / 待处理切换）', status: 'ready' },
          { code: 'M1-02-06', title: '提交上级 + 背调/出站异常提交系统管理员', status: 'ready' },
        ],
      },
      {
        key: 'today-admin',
        title: 'admin工作台',
        eyebrow: 'M1 · 今日工作台',
        desc: '仅系统管理员：市场/销售部人员提交的问题、系统运行报错与异常预警、系统运行统计（含跨境摆渡运维）。其他管理岗不在此看审批——经理/主管的待审批待办已并入各自部门工作台。',
        status: 'ready',
        render: 'workbench',
        view: 'admin',
        roles: ['system_admin'],
        sysOnly: true, // 凌驾 gm/owner 全开旁路：业务审批已下沉部门工作台，本块只归系统管理员
        features: [
          { code: 'M1-03-01', title: '待处理任务：部门人员提交的问题（升级工单）', status: 'ready' },
          { code: 'M1-03-02', title: '系统运行异常：采集/出站失败、摆渡死信与通道告警', status: 'ready' },
          { code: 'M1-03-03', title: '系统运营统计数据图表', status: 'ready' },
        ],
      },
      {
        key: 'toolbox',
        title: '外贸工具箱',
        eyebrow: 'M1 · 今日工作台',
        desc: '首批 5 项只读计算工具，结果仅回填草稿或展示、不落业务库。',
        status: 'ready',
        render: 'toolbox',
        features: [
          { code: 'M1-04-01', title: '首响 SLA 倒计时', status: 'ready' },
          { code: 'M1-04-02', title: '赢单凭证清单', status: 'ready' },
          { code: 'M1-04-03', title: '报价版本对比', status: 'ready' },
          { code: 'M1-04-04', title: '交期试算表', status: 'ready' },
          { code: 'M1-04-05', title: 'CBM 与柜型估算', status: 'ready' },
          { code: 'M1-04-06', title: '客户当地时间与作息', status: 'planned' },
          { code: 'M1-04-10', title: '贸易术语换算（只换算不核价）', status: 'planned' },
          { code: 'M1-04-11', title: '毛利反推（标注成本快照时间戳）', status: 'planned' },
        ],
      },
    ],
  },
  {
    key: 'M2',
    title: '市场询盘',
    eyebrow: 'M2',
    icon: 'inbox',
    desc: '全渠道采集入库、三道关分级、采集台账与数据源管理。',
    roles: ['marketing_manager', 'ops_supervisor', 'ops_specialist'], // 销售部人员不可见
    items: [
      {
        key: 'list',
        title: '有效询盘列表',
        eyebrow: 'M2 · 市场询盘',
        desc: '采集→三道关→分级→分派的有效询盘台账与漏斗跟踪。',
        status: 'ready',
        features: [
          { code: 'M2-01-01', title: '全渠道信息采集：自动 / 手动', status: 'ready' },
          { code: 'M2-01-02', title: '过滤-识别-查重三道关（AI）', status: 'ready' },
          { code: 'M2-01-03', title: '等待人工处理询盘', status: 'ready' },
          { code: 'M2-01-04', title: '新客户画像与询盘结构化', status: 'ready' },
          { code: 'M2-01-05', title: '8 级漏斗跟踪与预警', status: 'ready' },
          { code: 'M2-01-06', title: '分级人工复核闭环', status: 'ready' },
          { code: 'M2-01-07', title: '联系方式验证状态', status: 'ready' },
        ],
      },
      {
        key: 'create',
        title: '新增询盘',
        eyebrow: 'M2 · 市场询盘',
        desc: '手动新增询盘，同样强制过过滤 / 识别 / 查重三道关。',
        status: 'ready',
        features: [{ code: 'M2-02', title: '手动新增（过三道关）', status: 'ready' }],
      },
      {
        key: 'ledger',
        title: '采集台账',
        eyebrow: 'M2 · 市场询盘',
        desc: '原始询盘留痕不可删除；列表只展原始主要字段与三道关结果，可看详情与改判。',
        status: 'ready',
        features: [{ code: 'M2-03', title: '台账主要字段与改判', status: 'ready' }],
      },
      {
        key: 'sources',
        title: '采集数据源',
        eyebrow: 'M2 · 市场询盘',
        desc: '各渠道采集源配置与健康度、重试状态。',
        status: 'ready',
        features: [{ code: 'M2-04', title: '数据源列表与说明', status: 'ready' }],
      },
    ],
  },
  {
    key: 'M3',
    title: '销售转化',
    eyebrow: 'M3',
    icon: 'funnel',
    desc: '背调合规、AI 首响与跟进、报价审批、寄样与赢单。',
    roles: ['sales_manager', 'sales_supervisor', 'sales_rep'], // 市场/运营人员不可见
    items: [
      {
        key: 'diligence',
        title: '背调',
        eyebrow: 'M3 · 销售转化',
        desc: '分渠道快调 + 合规筛查 + 证据链报告 + 红线冻结。',
        status: 'ready',
        features: [
          { code: 'M3-01-01', title: '分渠道客户快速背调', status: 'ready' },
          { code: 'M3-01-02', title: '合规筛查（制裁/管制/高风险国）', status: 'ready' },
          { code: 'M3-01-03', title: '背调报告（证据链·审核状态机）', status: 'ready' },
          { code: 'M3-01-04', title: '触发与红线（风控）', status: 'ready' },
          { code: 'M3-01-05', title: '存量复检', status: 'planned' },
        ],
      },
      {
        key: 'followup',
        title: '跟单',
        eyebrow: 'M3 · 销售转化',
        desc: '首响 / 二次 / 三次跟进，AI 草稿 + 人工审定发送。',
        status: 'ready',
        features: [
          { code: 'M3-02-01', title: '首响（AI 草稿-审核发送）', status: 'ready' },
          { code: 'M3-02-02', title: '二次跟进（AI 草稿-审核发送）', status: 'ready' },
          { code: 'M3-02-03', title: '三次跟进（AI 草稿-审核发送）', status: 'ready' },
          { code: 'M3-02-04', title: '跟进标准流程引擎（72小时 / 1周 / 2周 / 1月）', status: 'planned' },
          { code: 'M3-02-05', title: '通道合规与防封号（SPF/DKIM/DMARC）', status: 'ready' },
          { code: 'M3-02-06', title: '沟通质检', status: 'planned' },
        ],
      },
      {
        key: 'quotation',
        title: '报价',
        eyebrow: 'M3 · 销售转化',
        desc: '结构化报价 + 成本链 + 版本链 + 三维审批门禁 + 职能会签。',
        status: 'ready',
        features: [
          { code: 'M3-03-01', title: '结构化报价单（要素校验/版本链/核价脱敏）', status: 'ready' },
          { code: 'M3-03-02', title: 'PI / 合同（一期人工上传归档）', status: 'planned' },
          { code: 'M3-03-03', title: '审批流（折扣/金额/付款风险三维门禁）', status: 'ready' },
          { code: 'M3-03-06', title: '成本构成与税则校验（一期成本链）', status: 'ready' },
          { code: 'M3-03-07', title: '职能会签节点（一期财务·法务）', status: 'ready' },
        ],
      },
      {
        key: 'sample',
        title: '寄样',
        eyebrow: 'M3 · 销售转化',
        desc: '样品管理与费用政策矩阵、物流跟踪。',
        status: 'planned',
        features: [
          { code: 'M3-04-01', title: '样品管理与流程', status: 'planned' },
          { code: 'M3-04-02', title: '样品费用政策矩阵', status: 'planned' },
          { code: 'M3-04-03', title: '样品物流跟踪', status: 'planned' },
        ],
      },
      {
        key: 'won',
        title: '赢单',
        eyebrow: 'M3 · 销售转化',
        desc: '赢单凭证齐备确认（严格上级）；丢单原因码 + 主管复核可唤醒。',
        status: 'ready',
        features: [
          { code: 'M3-05-01', title: '赢单（凭证齐备·主管及以上确认）', status: 'ready' },
          { code: 'M3-05-02', title: '丢单（原因码·主管复核·可唤醒）', status: 'ready' },
          { code: 'M3-05-03', title: '赢单率 / 停滞预警', status: 'ready' },
        ],
      },
    ],
  },
  {
    key: 'M4',
    title: '经营看板',
    eyebrow: 'M4',
    icon: 'chart',
    desc: 'BI 看板：按需求文档 9.1 口径的漏斗 / 运营 / 销售统计与对账看板（不在今日工作台下，独立一级模块）。',
    roles: ['marketing_manager', 'sales_manager'], // 仅两部门经理 + owner/gm（全开旁路）；运营/销售主管与一线岗不可见
    items: [
      {
        key: 'funnel',
        title: '漏斗统计',
        eyebrow: 'M4 · 经营看板',
        desc: '8 级漏斗各阶段存量、流量、转化率、流失。',
        status: 'ready',
        features: [{ code: 'M4-01', title: '询盘线索漏斗各阶段统计图表', status: 'ready' }],
      },
      {
        key: 'operations',
        title: '运营统计',
        eyebrow: 'M4 · 经营看板',
        desc: '首响达标率、跟进覆盖率、对账差异看板。',
        status: 'ready',
        roles: ['marketing_manager'], // 运营统计只给市场部经理（+ 旁路三角色）
        features: [{ code: 'M4-02', title: '主要市场运营数据统计图表', status: 'ready' }],
      },
      {
        key: 'sales',
        title: '销售统计',
        eyebrow: 'M4 · 经营看板',
        desc: '成交周期（中位数 + 90 分位）、赢单率（分母含复核后丢单）。',
        status: 'ready',
        roles: ['sales_manager'], // 销售统计只给销售部经理（+ 旁路三角色）
        features: [{ code: 'M4-03', title: '主要销售业务数据统计图表', status: 'ready' }],
      },
      {
        key: 'insight',
        title: '市场洞察',
        eyebrow: 'M4 · 经营看板',
        desc: '智能体驱动的市场洞察、预警与建议、自动经营报告。',
        status: 'planned',
        features: [
          { code: 'M4-04', title: '市场洞察（智能体）', status: 'planned' },
          { code: 'M4-06', title: '自动经营报告', status: 'planned' },
        ],
      },
      {
        key: 'advisory',
        title: '预警与建议',
        eyebrow: 'M4 · 经营看板',
        desc: '规则扫描生成建议卡；人工确认采纳后才执行业务动作，采纳/忽略均留痕。',
        status: 'ready',
        features: [{ code: 'M4-05', title: '预警与建议（智能体）', status: 'ready' }],
      },
    ],
  },
  {
    key: 'M5',
    title: '信息管理',
    eyebrow: 'M5',
    icon: 'team',
    desc: '人员主数据与客户主数据（含行内 360° 数据）。',
    items: [
      {
        key: 'marketing-staff',
        title: '市场部人员',
        eyebrow: 'M5 · 信息管理',
        desc: '人员表、在线状态、工作统计（仅辅助考评不自动处罚）。',
        status: 'ready',
        viewOnly: ['ops_supervisor', 'ops_specialist', 'sales_manager', 'sales_supervisor', 'sales_rep'], // 仅 marketing_manager + 高层三角色可操作，其余只读
        features: [{ code: 'M5-01', title: '市场部人员管理', status: 'ready' }],
      },
      {
        key: 'sales-staff',
        title: '销售部人员',
        eyebrow: 'M5 · 信息管理',
        desc: '人员表、分派画像、在线状态、工作统计、职能标签维护。',
        status: 'ready',
        viewOnly: ['marketing_manager', 'ops_supervisor', 'ops_specialist', 'sales_supervisor', 'sales_rep'], // 仅 sales_manager + 高层三角色可操作，其余只读
        features: [{ code: 'M5-02', title: '销售部人员管理', status: 'ready' }],
      },
      {
        key: 'customers',
        title: '客户信息',
        eyebrow: 'M5 · 信息管理',
        desc: '画像-等级，多源导入（Excel/CSV/vCard）过查重 + 错误报告。',
        status: 'ready',
        viewOnly: ['marketing_manager', 'ops_supervisor', 'ops_specialist'], // 市场/运营人员可见不可操作
        features: [{ code: 'M5-03', title: '客户信息管理', status: 'ready' }],
      },
    ],
  },
  {
    key: 'M6',
    title: '规则设置',
    eyebrow: 'M6',
    icon: 'control',
    desc: '规则即提示词 · 版本 · 试算 · 留痕可回放。',
    roles: ['marketing_manager', 'sales_manager'], // 仅经理及以上（一线岗/主管不可见）
    items: [
      {
        key: 'collection',
        title: '采集过滤规则',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-01 采集过滤（合规强制项不可关）+ 销售地区（目标/剔除国家）维护。',
        status: 'ready',
        render: 'filter-rules',
        features: [{ code: 'M6-01', title: '询盘采集过滤规则（可配置）', status: 'ready' }],
      },
      {
        key: 'dedup',
        title: '查重归一规则',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-02 身份归一 / 信息查重规则。',
        status: 'planned',
        features: [{ code: 'M6-02', title: '询盘身份归一 / 查重规则', status: 'planned' }],
      },
      {
        key: 'diligence-rule',
        title: '背调规则',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-03 分渠道背调方案配置。',
        status: 'ready',
        features: [{ code: 'M6-03', title: '背调规则（不同渠道不同配置）', status: 'ready' }],
      },
      {
        key: 'assign-rule',
        title: '分派规则',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-04 智能匹配与兜底入公海。',
        status: 'ready',
        features: [{ code: 'M6-04', title: '分派规则（智能匹配与兜底）', status: 'ready' }],
      },
      {
        key: 'sea-rule',
        title: '公私海规则',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-05 保护期 / 认领上限 / 回收参数化。',
        status: 'ready',
        features: [{ code: 'M6-05', title: '询盘公私海规则', status: 'ready' }],
      },
      {
        key: 'sla-rule',
        title: '超时规则',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-06 阶段超时（8 级漏斗 + 跟进子流程），按 M6-08 工作日历计时。',
        status: 'ready',
        features: [{ code: 'M6-06', title: '转化阶段超时规则', status: 'ready' }],
      },
      {
        key: 'send-perm',
        title: '发件权限',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-07 阻断私自联系他人客户。',
        status: 'ready',
        features: [{ code: 'M6-07', title: '发件权限设置', status: 'ready' }],
      },
      {
        key: 'calendar',
        title: '工作日历',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-08 唯一 SLA 计时基准（日期类型 / 时段 / 团队范围）。',
        status: 'ready',
        features: [{ code: 'M6-08', title: '工作日历与 SLA 计时口径', status: 'ready' }],
      },
    ],
  },
  {
    key: 'M7',
    title: '知识库',
    eyebrow: 'M7',
    icon: 'book',
    desc: 'M7 唯一知识主数据，证据分级 + 检索门控 + 引用溯源。',
    items: [
      {
        key: 'entries',
        title: '知识条目',
        eyebrow: 'M7 · 知识库',
        desc: '商品库 / 认证 / 常见问题，多语言 + 附件 + 字段级来源。',
        status: 'ready',
        features: [{ code: 'M7-01', title: '知识条目管理（一期）', status: 'ready' }],
      },
      {
        key: 'evidence',
        title: '证据分级验证',
        eyebrow: 'M7 · 知识库',
        desc: '已验证 / 待验证 / 未验证 + 验证工作流 + 系统门控。',
        status: 'ready',
        features: [{ code: 'M7-02', title: '证据分级与验证（一期）', status: 'ready' }],
      },
      {
        key: 'rag',
        title: '知识检索',
        eyebrow: 'M7 · 知识库',
        desc: '向量检索，承诺类仅引用已验证且未过期，输出附引用溯源。',
        status: 'ready',
        features: [{ code: 'M7-03', title: '知识检索服务（一期）', status: 'ready' }],
      },
      {
        key: 'maintenance',
        title: '维护与时效',
        eyebrow: 'M7 · 知识库',
        desc: '有效期 / 到期失效 / 复检提示 / 版本链 / 健康度监控。',
        status: 'ready',
        features: [{ code: 'M7-04', title: '维护与时效（一期/二期）', status: 'ready' }],
      },
    ],
  },
  {
    key: 'M8',
    title: '系统设置',
    eyebrow: 'M8',
    icon: 'setting',
    desc: '数据源、数据摆渡设置、权限矩阵、风控护栏、数据库自检与合规门禁。',
    roles: ['marketing_manager', 'sales_manager'], // 仅经理及以上（一线岗/主管不可见；system_admin 旁路全可见）
    items: [
      {
        key: 'sources',
        title: '数据源配置',
        eyebrow: 'M8 · 系统设置',
        desc: 'M8-01 采集数据源接口参数（广州 / 新加坡）。',
        status: 'ready',
        features: [{ code: 'M8-01', title: '询盘数据源配置', status: 'ready' }],
      },
      {
        key: 'ferry',
        title: '数据摆渡设置',
        eyebrow: 'M8 · 系统设置',
        desc: 'M8-03 新加坡→广州摆渡通道配置与任务台账（采集全自动下发，人工只做通道自测）、幂等防环、死信队列、出境清单。',
        status: 'ready',
        sysOnly: true, // ferry:manage 只授 system_admin；待处置死信与摆渡统计统一在其 admin工作台呈现
        features: [{ code: 'M8-03', title: '数据摆渡设置', status: 'ready' }],
      },
      {
        key: 'permission',
        title: '权限设置',
        eyebrow: 'M8 · 系统设置',
        desc: 'M8-04 角色 × 功能 双视角权限矩阵：逐角色 / 逐功能设置可见与可操作，含菜单页面与后端能力点。以当前实现为默认，支持恢复默认设置。',
        status: 'ready',
        render: 'permission',
        features: [{ code: 'M8-04', title: '权限设置（角色 × 能力 × 数据范围）', status: 'ready' }],
      },
      {
        key: 'workbench-task',
        title: '工作台任务定义',
        eyebrow: 'M8 · 系统设置',
        desc: 'M8-08 维护工作台（市场/销售/admin 三视角）中需审批 / 需操作的业务：定义展示名、类别、数据来源、处理角色、处理入口，支持启停与增删。',
        status: 'ready',
        features: [{ code: 'M8-08', title: '工作台任务定义（可维护）', status: 'ready' }],
      },
      {
        key: 'risk',
        title: '风控设置',
        eyebrow: 'M8 · 系统设置',
        desc: 'M8-05 风险闸门阈值配置与测试集（保存前跑通才生效）。',
        status: 'ready',
        features: [{ code: 'M8-05', title: '风控设置（风险闸门与测试）', status: 'ready' }],
      },
      {
        key: 'guardrail',
        title: '安全护栏',
        eyebrow: 'M8 · 系统设置',
        desc: 'M8-06 注入检测清洗、数据防泄漏脱敏、动作三态授权 + 全链路审计。',
        status: 'ready',
        features: [{ code: 'M8-06', title: '安全护栏设置与测试', status: 'ready' }],
      },
      {
        key: 'dbcheck',
        title: '数据库自检',
        eyebrow: 'M8 · 系统设置',
        desc: 'M8-07 连接 / 身份表 / 权限矩阵 / 规则版本 / 投影对账 / 日历健康度。',
        status: 'ready',
        features: [{ code: 'M8-07', title: '数据库自检', status: 'ready' }],
      },
      {
        key: 'compliance',
        title: '跨境合规门禁',
        eyebrow: 'M8 · 系统设置',
        desc: '个人信息保护评估 / 出境路径 / 法定路径三要素门禁，未联签默认关闭。',
        status: 'ready',
        features: [{ code: 'M6-01', title: '合规规则与出境清单', status: 'ready' }],
      },
    ],
  },
  {
    key: 'M9',
    title: '账户与安全',
    eyebrow: 'M9',
    icon: 'lock',
    desc: '登录认证、首登强制改密、角色化跳转、密码重置找回与会话生命周期防护。',
    items: [
      {
        key: 'login',
        title: '登录与认证',
        eyebrow: 'M9 · 账户与安全',
        desc: 'M9-01 账号密码登录：盐值哈希、随机初始密码、首登强制改密（改密前会话仅放行改密页）。',
        status: 'ready',
        features: [{ code: 'M9-01', title: '账号-密码（盐值哈希 / 初始密码 / 首登强制改密）', status: 'ready' }],
      },
      {
        key: 'home-jump',
        title: '角色化跳转首页',
        eyebrow: 'M9 · 账户与安全',
        desc: 'M9-02 市场→市场工作台，销售→销售工作台，系统管理员→admin工作台，老板/总经理→BI 看板（M4）。',
        status: 'ready',
        features: [{ code: 'M9-02', title: '登录成功按角色跳转对应首页', status: 'ready' }],
      },
      {
        key: 'password',
        title: '弱口令提示',
        eyebrow: 'M9 · 账户与安全',
        desc: 'M9-03 改密时后端校验弱口令并风险提示。',
        status: 'ready',
        features: [{ code: 'M9-03', title: '弱口令风险提示', status: 'ready' }],
      },
      {
        key: 'reset',
        title: '密码重置与找回',
        eyebrow: 'M9 · 账户与安全',
        desc: 'M9-04 管理员/主管重置，飞书私聊直发本人，重置后旧会话失效；二期自助找回。',
        status: 'planned',
        features: [{ code: 'M9-04', title: '密码重置与找回（飞书直发 / 二期自助）', status: 'planned' }],
      },
      {
        key: 'session',
        title: '登录防护与会话',
        eyebrow: 'M9 · 账户与安全',
        desc: 'M9-05 安全会话令牌 + 跨站请求防护、会话生命周期与登出失效；登录频控锁定为二期。',
        status: 'ready',
        features: [{ code: 'M9-05', title: '登录防护与会话生命周期（一期/二期）', status: 'ready' }],
      },
    ],
  },
  {
    key: 'M10',
    title: '飞书集成',
    eyebrow: 'M10',
    icon: 'send',
    desc: '企业自建应用身份映射、出站通知、临时密码直发与事件回流。',
    items: [
      {
        key: 'identity',
        title: '应用与身份映射',
        eyebrow: 'M10 · 飞书集成',
        desc: 'M10-01 飞书用户标识 ↔ ICAP 账号一一对应，最小权限。',
        status: 'ready',
        features: [{ code: 'M10-01', title: '企业自建应用与身份映射（一期）', status: 'ready' }],
      },
      {
        key: 'notify',
        title: '出站通知',
        eyebrow: 'M10 · 飞书集成',
        desc: 'M10-02 群机器人 + 私聊通知，仅摘要 + 回链、个人信息不出域。',
        status: 'ready',
        features: [{ code: 'M10-02', title: '出站通知（一期）', status: 'ready' }],
      },
      {
        key: 'temp-password',
        title: '临时密码直发',
        eyebrow: 'M10 · 飞书集成',
        desc: 'M10-03 飞书私聊直发本人，管理员不见明文。',
        status: 'ready',
        features: [{ code: 'M10-03', title: '临时密码直发（M9-04 通道）', status: 'ready' }],
      },
      {
        key: 'oauth',
        title: '扫码登录',
        eyebrow: 'M10 · 飞书集成',
        desc: 'M10-04 扫码 / 免登，自管口令退役。',
        status: 'planned',
        features: [{ code: 'M10-04', title: '扫码 / 免登登录（统一身份，二期）', status: 'planned' }],
      },
    ],
  },
];

export function findModule(key: string | undefined): MenuModule | undefined {
  return MENU.find((m) => m.key === key);
}

export function findItem(moduleKey: string | undefined, itemKey: string | undefined): MenuLeaf | undefined {
  return findModule(moduleKey)?.items.find((i) => i.key === itemKey);
}

// ICAP 功能菜单三层结构 —— 严格映射《ICAP系统设计思维导图 V1.4》功能模块 M1–M11 与 PRD 功能号。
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
  render?: 'workbench' | 'toolbox' | 'filter-rules' | 'dedup-rules' | 'diligence-rules' | 'assign-rules' | 'permission' | 'diligence' | 'followup' | 'bi-overview' | 'bi-funnel' | 'bi-operations' | 'bi-sales'; // 内容区特殊渲染（复用已有真实 UI / 权限矩阵编辑器 / 背调工作台 / 规则面板 / 跟单工作台 / M4 BI 图表页）；
  /**
   * render='workbench' 时的固定视角：marketing 市场工作台 / sales 销售工作台 / admin 系统管理员工作台。
   * 三视角由后端 /workbench/today?view= 同源给出，admin 视角后端另按角色 403 兜底（非 system_admin 不可读）。
   */
  view?: WorkbenchView;
  /**
   * render='toolbox' 时展示哪个工具（与后端 /toolbox/* 端点段同名，如 first-response）；
   * 缺省 = 展示全部工具页签（抽屉形态）。
   */
  tool?: string;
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
        key: 'ledger',
        title: '采集台账',
        eyebrow: 'M2 · 市场询盘',
        desc: '原始询盘留痕不可删除；列表只展原始主要字段与三道关结果，可看详情与改判；手动新增询盘 / 主动拉取渠道入口在本页。',
        status: 'ready',
        features: [
          { code: 'M2-02', title: '手动新增询盘（过三道关）/ 主动拉取渠道', status: 'ready' },
          { code: 'M2-03', title: '台账主要字段与改判', status: 'ready' },
        ],
      },
      {
        key: 'sources',
        title: '采集数据源',
        eyebrow: 'M2 · 市场询盘',
        desc: '数据源接入与参数配置由系统管理员在「系统设置 → 数据源配置」维护；本页查看各源状态，并决定从哪些数据源拉取询盘数据。',
        status: 'ready',
        features: [{ code: 'M2-04', title: '数据源选择（参与采集开关 / 自动采集间隔）与运行状态', status: 'ready' }],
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
        title: '转化漏斗',
        eyebrow: 'M3 · 销售转化',
        desc: '销售人员使用的本人线索列表：只列本人有权查看的询盘（含公海）；行内可认领（已派单虚化）/ 退单（写理由确认，回公海待分派）/ 看事件时间轴，各阶段工作（背调 / 跟进 / 报价 / 寄样 / 赢单）跳到对应二级页面执行；页内不再挂背调操作与数据源。',
        status: 'ready',
        features: [
          { code: 'M3-01-01', title: '分渠道客户快速背调', status: 'ready' },
          { code: 'M3-01-02', title: '合规筛查（制裁/管制/高风险国）', status: 'ready' },
          { code: 'M3-01-04', title: '触发与红线（风控）', status: 'ready' },
          { code: 'M3-01-05', title: '存量复检', status: 'planned' },
        ],
      },
      {
        key: 'assign-sea',
        title: '分派',
        eyebrow: 'M3 · 销售转化',
        desc: 'M3-06 业务操作页（仅销售部主管及以上可见可操作）：智能分派 / 改派 / 释放回公海 / 超时回收扫描 + 待分派与公海列表；销售专员的公海认领入口在「转化漏斗」行内「认领」；规则口径（认领上限 / 保护期 / 释放与提醒）在「规则设置 → 分派规则」。',
        status: 'ready',
        roles: ['sales_manager', 'sales_supervisor'],
        features: [
          { code: 'M3-06-01', title: '智能分派 / 改派 / 释放回公海', status: 'ready' },
          { code: 'M3-06-02', title: '公海队列与超时回收扫描', status: 'ready' },
        ],
      },
      {
        key: 'diligence-detail',
        title: '背调',
        eyebrow: 'M3 · 销售转化',
        desc: '背调工作台（上下两区）：上区「本条线索」——从「转化漏斗」行内点「背调」跳过来定位该询盘，已背调则回显报告与状态（待确认 / 已背调 / 背调不通过 / 上级审核中 / 已改判）并可「改判」（结论四选一：通过 / 不通过 / 提交上级审核 / 红线人工放行，理由必填留痕）或「重新发起背调」，未背调则直接发起；下区「已背调的询盘线索」列表看背调结果，行内可查询盘详情 / 背调报告 / 改判 / 重新背调（行内改判即对该行最新一份报告提交结论，与上区共用同一弹窗）。背调采集只手动发起（选数据源 → 取证 → 生成报告），失败渠道可单独重试；选源弹窗内可在「其他数据源」补充目标网址（选证据层与取证地，一次最多 10 条，只随本次报告留痕不新增数据源配置）；触达门属发件前校验，在「跟单」页自动回显并在发送时硬拦（背调页不做）。',
        status: 'ready',
        render: 'diligence',
        features: [{ code: 'M3-01-03', title: '背调报告（证据链·审核状态机）', status: 'ready' }],
      },
      {
        key: 'followup',
        title: '跟单',
        eyebrow: 'M3 · 销售转化',
        desc: '跟单工作台（上下三区）：上区「本条线索」——从「转化漏斗」行内点「跟进」跳过来自动弹出 AI 草稿弹窗（按该询盘待执行环节生成首响 / 二次 / 三次跟进草稿 → 可改写 → 发送；一个通道常配多个发件身份（多企业邮箱 / 多 WhatsApp 号 / 多主页），弹窗内需在「发件账号」下拉里选定用哪个身份发出，默认取已启用清单首个）；中区「待跟进询盘列表」列本人可见、下一步落在 S5 三档的询盘，并用「可否主动触达」列直接标出行级判定与原因；下区「待审定草稿」保留主管审定与授权发送（含「发件账号」列供核对身份），另有自动回执 / 通道许可 / 发件白名单例外。发件前必须先过触达门（背调未确认可开发或命中红线 → 不得主动触达）：页面不设手动校验按钮，判定随草稿生成自动回显，发件时由服务端逐项硬拦（审定状态 → 触达门 → 发件归属 → 通道合规）并留痕。',
        status: 'ready',
        render: 'followup',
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
        desc: '待报价询盘待办列表（待出单 / 待会签）+ 结构化报价 + 成本链 + 版本链 + 三维审批门禁 + 职能会签。',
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
        desc: '按询盘手动登记寄样说明并上传寄样凭证（图片 / PDF），凭证随记录留档可随时查看；样品费用政策矩阵与物流跟踪待二期。',
        status: 'ready',
        features: [
          { code: 'M3-04-01', title: '样品登记（寄样说明 + 寄样凭证上传 / 查看）', status: 'ready' },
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
        key: 'overview',
        title: '经营总览',
        eyebrow: 'M4 · 经营看板',
        desc: 'KPI 指标卡 · 漏斗周趋势 · 分级/渠道/目的国分布 · 客户 RFM 散点 · 核心指标一览表（本期/上期/环比）。',
        status: 'ready',
        render: 'bi-overview', // 无 item 级 roles = 两部门经理 + owner/gm 旁路可见
        features: [{ code: 'M4-01', title: '经营总览图表化关键指标', status: 'ready' }],
      },
      {
        key: 'funnel',
        title: '漏斗统计',
        eyebrow: 'M4 · 经营看板',
        desc: '8 级漏斗存量/流量对比、阶段转化率与累计到达、每日进入趋势、停留时长、流失分布、健康度雷达。',
        status: 'ready',
        render: 'bi-funnel',
        features: [{ code: 'M4-01', title: '询盘线索漏斗各阶段统计图表', status: 'ready' }],
      },
      {
        key: 'operations',
        title: '运营统计',
        eyebrow: 'M4 · 经营看板',
        desc: '渠道线索量 vs 有效率、三道关拦截、采集源健康、入库趋势、查重合并、归属流转、待办队列分布。',
        status: 'ready',
        roles: ['marketing_manager'], // 运营统计只给市场部经理（+ 旁路三角色）
        render: 'bi-operations',
        features: [{ code: 'M4-02', title: '主要市场运营数据统计图表', status: 'ready' }],
      },
      {
        key: 'sales',
        title: '销售统计',
        eyebrow: 'M4 · 经营看板',
        desc: '首响达标/跟进覆盖/赢单率 KPI、人员多维雷达与排行、负载、首响工时分布、报价金额直方、审批时效、背调灯色。',
        status: 'ready',
        roles: ['sales_manager'], // 销售统计只给销售部经理（+ 旁路三角色）
        render: 'bi-sales',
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
    desc: '业务口：只放「业务怎么判、怎么流转」的规则 —— 阈值、口径、名单、节奏、日历；实施人为市场部经理 / 销售部经理，变更审核与会签归治理层（总经理 / 老板 / 系统管理员）。',
    roles: ['marketing_manager', 'sales_manager'], // 仅经理及以上（一线岗/主管不可见）
    items: [
      {
        key: 'collection',
        title: '采集过滤规则',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-01 采集过滤：四类特征阈值与采集频率可修改，合规强制项不可关；另维护销售地区（目标 / 剔除国家）。',
        status: 'ready',
        render: 'filter-rules',
        features: [{ code: 'M6-01', title: '询盘采集过滤规则（可配置）', status: 'ready' }],
      },
      {
        key: 'dedup',
        title: '查重归一规则',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-02 查重归一：比对时间窗、实体归一阈值与强键权重、自动合并开关、同单判定均可配置；判定纪律后端恒定执行。',
        status: 'ready',
        render: 'dedup-rules',
        features: [{ code: 'M6-02', title: '询盘身份归一 / 查重规则（可配置）', status: 'ready' }],
      },
      {
        key: 'diligence-rule',
        title: '背调规则',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-03 背调规则：分渠道背调方案（快/深调、数据源、红线清单）与判「通过」的灯色门槛均可在线修改，保存即生效并留审计。',
        status: 'ready',
        render: 'diligence-rules',
        features: [{ code: 'M6-03', title: '背调规则（不同渠道不同配置）', status: 'ready' }],
      },
      {
        key: 'assign-rule',
        title: '分派规则',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-04 + M6-05 合并：认领上限 / 三档保护期 / 首触释放 / 回收提醒可在线修改，保存即生效并留审计；执行入口见「销售转化 → 分派」。',
        status: 'ready',
        render: 'assign-rules',
        features: [
          { code: 'M6-04', title: '分派规则（智能匹配与兜底，可配置）', status: 'ready' },
          { code: 'M6-05', title: '询盘公私海规则（保护期/上限/回收，可配置）', status: 'ready' },
        ],
      },
      {
        key: 'sla-rule',
        title: '超时规则',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-06 阶段超时（8 级漏斗 + S5 首响 / 二次跟进 / 三次跟进三档），按 M6-08 工作日历计时。',
        status: 'ready',
        features: [{ code: 'M6-06', title: '转化阶段超时规则', status: 'ready' }],
      },
      {
        key: 'send-perm',
        title: '发件权限',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-07 阻断私自联系他人客户（越归属发件白名单例外）：已登记例外列表可查，行内支持修改（有效期 / 理由）与取消（取消即恢复拦截）；动作策略唯一入口在「系统设置 → 安全护栏」。',
        status: 'ready',
        features: [{ code: 'M6-07', title: '发件权限设置', status: 'ready' }],
      },
      {
        key: 'calendar',
        title: '工作日历',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-08 唯一 SLA 计时基准：先设每周工作日 / 休息日与上下班时间，再逐日维护节假日 / 调休（具体日期优先于每周规则）。',
        status: 'ready',
        features: [{ code: 'M6-08', title: '工作日历与 SLA 计时口径', status: 'ready' }],
      },
      {
        key: 'risk',
        title: '风控设置',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-09 风控闸门阈值（折扣 / 大额 / 付款风险）与红线清单：逐项列出 项目 / 闸门阈值 / 状态；修改须提交审批（不得自审），审批通过后自动跑测试集，全部通过才生效。',
        status: 'ready',
        features: [{ code: 'M6-09', title: '风控设置（闸门阈值列表 + 审批变更 + 动作授权试算）', status: 'ready' }],
      },
      {
        key: 'agent-rule',
        title: '境外审核规则',
        eyebrow: 'M6 · 规则设置',
        desc: 'M6-10 境外 Agent 审核规则（当前生效逐项）+ 变更申请 / 审核 / 会签列表；合规强制项不可关闭。',
        status: 'ready',
        features: [{ code: 'M6-10', title: '境外审核规则（规则项 + 变更申请审核会签）', status: 'ready' }],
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
    key: 'M11',
    title: '外贸工具箱',
    eyebrow: 'M11',
    icon: 'toolbox',
    desc: '外贸业务常用工具：只读计算与展示（结果仅回填草稿或展示、不落业务库），以及文本安全检测（入站注入安全检测 / 出境数据防泄漏扫描）。',
    items: [
      {
        key: 'first-response',
        title: '首响 SLA 倒计时',
        eyebrow: 'M11 · 外贸工具箱',
        desc: '按工作日历口径试算该询盘的首响剩余工作小时与超时状态；只读计算，不写入业务库。',
        status: 'ready',
        render: 'toolbox',
        tool: 'first-response',
        features: [{ code: 'M11-01-01', title: '首响 SLA 倒计时', status: 'ready' }],
      },
      {
        key: 'won-checklist',
        title: '赢单凭证清单',
        eyebrow: 'M11 · 外贸工具箱',
        desc: '按赢单闸门同一口径列出凭证齐备情况与缺项；只读计算，不写入业务库。',
        status: 'ready',
        render: 'toolbox',
        tool: 'won-checklist',
        features: [{ code: 'M11-01-02', title: '赢单凭证清单', status: 'ready' }],
      },
      {
        key: 'quotation-diff',
        title: '报价版本对比',
        eyebrow: 'M11 · 外贸工具箱',
        desc: '对比当前报价版本与上一版本的字段变更与价格方向；只读计算，不写入业务库。',
        status: 'ready',
        render: 'toolbox',
        tool: 'quotation-diff',
        features: [{ code: 'M11-01-03', title: '报价版本对比', status: 'ready' }],
      },
      {
        key: 'lead-time',
        title: '交期试算表',
        eyebrow: 'M11 · 外贸工具箱',
        desc: '按下单确认日 + 生产周期 + 运输周期试算预计发货与到货日期；缺参数给提示，不臆造日期。',
        status: 'ready',
        render: 'toolbox',
        tool: 'lead-time',
        features: [{ code: 'M11-01-04', title: '交期试算表', status: 'ready' }],
      },
      {
        key: 'container',
        title: 'CBM 与柜型估算',
        eyebrow: 'M11 · 外贸工具箱',
        desc: '按箱规与箱数估算总体积、总毛重与推荐柜型；只读计算，不写入业务库。',
        status: 'ready',
        render: 'toolbox',
        tool: 'container',
        features: [{ code: 'M11-01-05', title: 'CBM 与柜型估算', status: 'ready' }],
      },
      {
        key: 'inbound-scan',
        title: '入站注入安全检测',
        eyebrow: 'M11 · 外贸工具箱',
        desc: '粘贴一段文本，检测其中是否含试图操纵 AI 的指令（注入 / 越狱 / 套取系统提示词）；高危拒绝、中危清洗后放行，全程留痕。',
        status: 'ready',
        render: 'toolbox',
        tool: 'inbound-scan',
        features: [{ code: 'M11-01-07', title: '入站注入安全检测', status: 'ready' }],
      },
      {
        key: 'outbound-scan',
        title: '出境数据防泄漏扫描',
        eyebrow: 'M11 · 外贸工具箱',
        desc: '粘贴准备外发的文本，检测凭据密钥、核价成本与个人信息：凭据 / 成本直接拦截，个人信息脱敏后放行。',
        status: 'ready',
        render: 'toolbox',
        tool: 'outbound-scan',
        features: [{ code: 'M11-01-08', title: '出境数据防泄漏扫描', status: 'ready' }],
      },
      {
        key: 'local-time',
        title: '客户当地时间与作息',
        eyebrow: 'M11 · 外贸工具箱',
        desc: '按客户所在时区换算当地时间与作息窗口。',
        status: 'planned',
        features: [{ code: 'M11-01-06', title: '客户当地时间与作息', status: 'planned' }],
      },
      {
        key: 'incoterms',
        title: '贸易术语换算',
        eyebrow: 'M11 · 外贸工具箱',
        desc: '贸易术语换算（只换算不核价）。',
        status: 'planned',
        features: [{ code: 'M11-01-10', title: '贸易术语换算（只换算不核价）', status: 'planned' }],
      },
      {
        key: 'margin',
        title: '毛利反推',
        eyebrow: 'M11 · 外贸工具箱',
        desc: '按目标毛利反推报价（标注成本快照时间戳）。',
        status: 'planned',
        features: [{ code: 'M11-01-11', title: '毛利反推（标注成本快照时间戳）', status: 'planned' }],
      },
    ],
  },
  {
    key: 'M8',
    title: '系统设置',
    eyebrow: 'M8',
    icon: 'setting',
    desc: '运维口：只放「软件怎么连、谁能看、怎么跑」—— 数据源接入、数据摆渡、权限矩阵、工作台任务定义、安全护栏、数据库自检、跨境合规门禁与登录防护；实施人为系统管理员。',
    roles: ['system_admin'], // 运维口：仅系统管理员（gm / owner 走全开旁路可见）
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
        key: 'guardrail',
        title: '安全护栏',
        eyebrow: 'M8 · 系统设置',
        desc: 'M8-06 安全护栏：逐项列出 动作策略 / 批量动作快照 / 审计留痕，行内可直接修改策略、审批放行与整轮回滚；一键熔断为页面级操作；入站注入安全检测与出境防泄漏扫描已移至「外贸工具箱」供业务人员使用。',
        status: 'ready',
        features: [{ code: 'M8-06', title: '安全护栏（策略列表 + 快照审批回滚 + 熔断）', status: 'ready' }],
      },
      {
        key: 'dbcheck',
        title: '数据库自检',
        eyebrow: 'M8 · 系统设置',
        desc: 'M8-07 只读体检：逐项列出 检查项目 / 结论 / 明细 / 处理入口 / 指标，并单列「仅失败 / 告警项」；任一项失败即整体判定为降级；可一键导出文本报告存档或交给运维。',
        status: 'ready',
        sysOnly: true, // dbcheck:view 只授 system_admin（其他管理岗进来只会拿到 403）
        features: [{ code: 'M8-07', title: '数据库自检（逐项列表 + 仅问题项 + 处理入口 + 导出报告）', status: 'ready' }],
      },
      {
        key: 'compliance',
        title: '跨境合规门禁',
        eyebrow: 'M8 · 系统设置',
        desc: 'M8-09 门禁三要素（行内联签，未联签默认关闭）+ 出境字段最小化清单；境外 Agent 审核规则及其变更会签见「规则设置 → 境外审核规则」。',
        status: 'ready',
        roles: ['system_admin', 'gm', 'owner'], // compliance:manage 能力持有者（销售链显式 deny）
        features: [{ code: 'M8-09', title: '跨境合规门禁（三要素联签 + 出境字段清单）', status: 'ready' }],
      },
      {
        key: 'home-jump',
        title: '角色化跳转首页',
        eyebrow: 'M8 · 系统设置',
        desc: 'M8-10 登录成功按角色跳转首页（默认：老板/总经理→经营看板，系统管理员→admin工作台，销售线→销售工作台，市场/运营线→市场工作台）；本页面逐角色列出并可修改。',
        status: 'ready',
        features: [{ code: 'M8-10', title: '登录成功按角色跳转对应首页（可逐角色配置）', status: 'ready' }],
      },
      {
        key: 'session',
        title: '登录防护与会话',
        eyebrow: 'M8 · 系统设置',
        desc: 'M8-11 会话心跳检测（刷新在线状态）与在线判定窗口设置（多久无心跳判离线，默认 90 秒）；敏感操作二次因子验证码待二期开发；登录失败锁定与会话超时为内置策略。',
        status: 'ready',
        features: [{ code: 'M8-11', title: '登录防护与会话生命周期（心跳检测 / 在线判定窗口；二次因子验证码待二期开发）', status: 'ready' }],
      },
    ],
  },
  {
    key: 'M9',
    title: '账户与安全',
    eyebrow: 'M9',
    icon: 'lock',
    desc: '本人自助：修改登录名、密码修改（旧密码 + 两次新密码 + 弱口令提示，改后飞书私聊通知本人）；忘记密码在登录页自助找回。',
    items: [
      {
        key: 'username',
        title: '修改登录名',
        eyebrow: 'M9 · 账户与安全',
        desc: 'M9-01 本人自助修改登录名：校验当前密码，新登录名在组织内唯一。',
        status: 'ready',
        features: [{ code: 'M9-01', title: '修改登录名（本人自助，校验当前密码）', status: 'ready' }],
      },
      {
        key: 'change-password',
        title: '密码修改',
        eyebrow: 'M9 · 账户与安全',
        desc: 'M9-02 输入旧密码 + 两次新密码（含弱口令提示）；成功后旧会话全部失效，并经飞书私聊通知本人。',
        status: 'ready',
        features: [{ code: 'M9-02', title: '密码修改（旧密码 + 两次新密码 + 弱口令提示 + 飞书通知）', status: 'ready' }],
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
        sysOnly: true, // feishu:bind 只授 system_admin（其他管理岗进来只会拿到 403）；账号/角色维护另见 M5 与 M8 权限设置
        features: [{ code: 'M10-01', title: '企业自建应用与身份映射（一期）', status: 'ready' }],
      },
      {
        key: 'notify',
        title: '出站通知',
        eyebrow: 'M10 · 飞书集成',
        desc: 'M10-02 群机器人 + 私聊通知，仅摘要 + 回链、个人信息不出域。',
        status: 'ready',
        roles: ['system_admin', 'gm', 'owner'], // notify:send 持有者
        features: [{ code: 'M10-02', title: '出站通知（一期）', status: 'ready' }],
      },
      {
        key: 'temp-password',
        title: '临时密码直发',
        eyebrow: 'M10 · 飞书集成',
        desc: 'M10-03 管理员/上级重置入口：飞书私聊直发本人，管理员不见明文；员工本人自助找回在登录页。',
        status: 'ready',
        roles: ['system_admin', 'gm', 'owner', 'marketing_manager', 'sales_manager'], // password:reset 持有者（sales_rep 为显式 deny，不列）
        features: [{ code: 'M10-03', title: '临时密码直发（管理员/上级重置）', status: 'ready' }],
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

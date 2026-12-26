// ICAP 功能菜单三层结构 —— 严格映射《ICAP系统设计思维导图 V2.1》功能模块 M1–M11。
// 一级 = modules（左侧窄图标主导航）；二级 = items（次级左栏子导航）；内容区 = features（L3 功能点）。
// 编号口径（V2.1 起，唯一权威）：
//  · 本数组的**顺序**即一级导航顺序，模块编号 M1…M11 依此连续编排，不允许跳号与插号；
//  · 二级页面编号 = `M<模块>-<页面序号>`（页面序号取本数组 items 顺序，两位）；
//  · 三级功能点编号 = `M<模块>-<页面序号>-<功能序号>`（功能序号取 features 顺序，两位），
//    features 必须按页面内容区**自上而下的实际区块排布顺序**逐个列出（统计区 / 操作按钮区 / 列表卡片 / 只读面板 / 规则小节），
//    一个可见区块占一个三级号，不得只给页面留一个笼统功能点；
//  · 编号在页面上的出现位置（共三处）：二级菜单顶部说明文字开头放一级模块编号、页头说明文字开头放二级页面编号、
//    页头下「功能点编号条」放本页全部三级功能点编号；
//    二级导航项、页面大标题、浏览器标签一律不带编号。编号本身仍从本数组取值，不允许硬编码。
// status: 'ready' = 后端接口已就绪（对应 controller 已在跑）；'planned' = 规划中/待接入（P2/P3）。
export type Status = 'ready' | 'planned';
export type WorkbenchView = 'marketing' | 'sales' | 'admin';

export interface Feature {
  code: string; // 三级功能点编号 M<模块>-<页面>-<功能>
  title: string;
  status: Status;
}

export interface MenuLeaf {
  key: string;
  code: string; // 二级页面编号 M<模块>-<页面>
  title: string;
  desc: string; // 一句说明（渲染时在开头拼上本叶子 code，故文本内不要再写编号）
  status: Status;
  render?: 'workbench' | 'toolbox' | 'filter-rules' | 'dedup-rules' | 'lead-level-rules' | 'diligence-rules' | 'assign-rules' | 'permission' | 'diligence' | 'followup' | 'approval-items' | 'bi-overview' | 'bi-funnel' | 'bi-operations' | 'bi-sales' | 'external-import'; // 内容区特殊渲染（复用已有真实 UI / 权限矩阵编辑器 / 背调工作台 / 规则面板 / 跟单工作台 / 审批分组台账 / BI 图表页）；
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
  /**
   * 二级导航角色黑名单：列出的角色一律不可见，优先级高于 roles 白名单与「缺省=全角色可见」。
   * 用于「模块对多数角色开放，但个别角色须收口」的场景（如 signer 只允许访问 M1-04），
   * 避免为排除一个角色而给其余 9 个角色逐个写白名单。
   */
  denyRoles?: string[];
  sysOnly?: boolean; // 仅系统管理员可见：凌驾于 system_admin/gm/owner 全开旁路之上（后端能力点也只授 system_admin 的页面用）
  viewOnly?: string[]; // 这些角色「可见但不可操作」（只读渲染，隐藏写操作）；system_admin/gm/owner 不受限
  features: Feature[];
}

export interface MenuModule {
  key: string;
  title: string; // 二级左栏子导航标题 + 顶部白条模块名
  navTitle?: string; // 一级窄图标导航显示文字（缺省回落到 title）
  icon: string; // AppLayout 内映射到 @ant-design/icons
  desc: string;
  roles?: string[]; // 一级导航按角色可见性：缺省=全角色可见；给出则仅这些角色可见（system_admin/gm/owner 始终旁路可见）
  /** 一级导航角色黑名单：列出的角色一律不可见（口径同 MenuLeaf.denyRoles）。 */
  denyRoles?: string[];
  items: MenuLeaf[];
}

export const MENU: MenuModule[] = [
  {
    key: 'M1',
    title: '今日工作台',
    navTitle: '工作台',
    icon: 'dashboard',
    desc: '四块工作台按身份分流：市场工作台（市场部人员）、销售工作台（销售部人员）、系统管理工作台（仅系统管理员）、会签人工作台（仅会签人）；经理/主管在各自部门工作台内看下属升级与待我处理事项，会签人在会签人工作台处理待办会签。',
    items: [
      {
        key: 'today-marketing',
        code: 'M1-01',
        title: '市场工作台',
        desc: '市场/运营视角：顶部统计 + 今日新增询盘（含手动刷新采集）+ 三道关待处理队列 + 异常提交 + 超时预警 + 智能预警建议 + 市场线规则全量；市场部经理/运营主管另见「下属升级待处理」。市场部人员登录即落本页。',
        status: 'ready',
        render: 'workbench',
        view: 'marketing',
        // owner / gm 由全开旁路可见，无需列入
        roles: ['marketing_manager', 'ops_supervisor', 'ops_specialist'],
        features: [
          { code: 'M1-01-01', title: '顶部统计卡（今日待办计数）', status: 'ready' },
          { code: 'M1-01-02', title: '待处理队列（过滤 / 查重 / 分派）', status: 'ready' },
          { code: 'M1-01-03', title: '今日新增询盘线索（含手动刷新采集）', status: 'ready' },
          { code: 'M1-01-04', title: '下属提交待我处理', status: 'ready' },
          { code: 'M1-01-05', title: '预警信息（即将超时 / 已超时）', status: 'ready' },
          { code: 'M1-01-06', title: '提交上级：一线→运营主管→市场部经理', status: 'ready' },
          { code: 'M1-01-07', title: '智能预警建议（采纳 / 忽略留痕）', status: 'ready' },
          { code: 'M1-01-08', title: '数据/事件异常（手动重试 / 提交系统管理员）', status: 'ready' },
          { code: 'M1-01-09', title: '本线规则（当前生效，全量）', status: 'ready' },
        ],
      },
      {
        key: 'today-sales',
        code: 'M1-02',
        title: '销售工作台',
        desc: '销售视角：顶部统计 + 今日新增派单（与待处理可切换）+ 公海列表 + 背调/出站异常提交 + 超时预警 + 智能预警建议 + 销售线规则全量；销售主管/经理另见下属升级与待审核队列。销售部人员登录即落本页。',
        status: 'ready',
        render: 'workbench',
        view: 'sales',
        // owner / gm 由全开旁路可见，无需列入
        roles: ['sales_rep', 'sales_supervisor', 'sales_manager'],
        features: [
          { code: 'M1-02-01', title: '顶部统计卡（今日待办计数）', status: 'ready' },
          { code: 'M1-02-02', title: '我的询盘队列（待处理 / 今日新增 / 公海可认领切换）', status: 'ready' },
          { code: 'M1-02-03', title: '待处理询盘：本人及下属跟进队列', status: 'ready' },
          { code: 'M1-02-04', title: '公海询盘单（行内认领）', status: 'ready' },
          { code: 'M1-02-05', title: '下属提交待我处理与待审核队列', status: 'ready' },
          { code: 'M1-02-06', title: '提交上级 / 背调·出站异常提交系统管理员', status: 'ready' },
          { code: 'M1-02-07', title: '预警信息（首响 / 跟进 / 阶段停滞超时）', status: 'ready' },
          { code: 'M1-02-08', title: '智能预警建议（采纳 / 忽略留痕）', status: 'ready' },
          { code: 'M1-02-09', title: '数据/事件异常（手动重试 / 提交系统管理员）', status: 'ready' },
          { code: 'M1-02-10', title: '本线规则（当前生效，全量）', status: 'ready' },
        ],
      },
      {
        key: 'today-admin',
        code: 'M1-03',
        title: '系统管理工作台',
        desc: '仅系统管理员：市场/销售部人员提交的问题、系统运行报错与异常预警、系统运行统计（含跨境摆渡运维）。其他管理岗不在此看审批——经理/主管的待审批待办已并入各自部门工作台。',
        status: 'ready',
        render: 'workbench',
        view: 'admin',
        roles: ['system_admin'],
        sysOnly: true, // 凌驾 gm/owner 全开旁路：业务审批已下沉部门工作台，本块只归系统管理员
        features: [
          { code: 'M1-03-01', title: '顶部统计卡（系统运行计数）', status: 'ready' },
          { code: 'M1-03-02', title: '部门提交待处理（升级工单）', status: 'ready' },
          { code: 'M1-03-03', title: '预警信息（即将超时 / 已超时）', status: 'ready' },
          { code: 'M1-03-04', title: '智能预警建议（运营级待确认卡，采纳 / 忽略留痕）', status: 'ready' },
          { code: 'M1-03-05', title: '数据/事件异常（采集 / 出站失败、通道告警）', status: 'ready' },
          { code: 'M1-03-06', title: '规则提示（系统运行相关）', status: 'ready' },
          { code: 'M1-03-07', title: '跨境摆渡运维（死信与异常任务处置）', status: 'ready' },
        ],
      },
      {
        key: 'signer-workbench',
        code: 'M1-04',
        title: '会签人工作台',
        desc: '仅会签人（财务 / 法务 / 产品职能岗，PI 另含总经理）：上方「待会签」列出指派给本人的报价 / PI 会签节点（PI 按财务/法务/产品/总经理四方并行），行内直接「放行 / 否决」（否决理由必填，后端按被指人硬校验）；下方「已会签」列本人已处理的会签记录（含结论 / 时间 / 理由，只读留痕）。会签人登录即落本页。',
        status: 'ready',
        // owner / gm 由全开旁路可见，无需列入；会签人仅见本页（M1 其余三块叶子按 roles 分流已不含 signer）
        roles: ['signer'],
        features: [
          { code: 'M1-04-01', title: '待会签列表（报价 / PI 会签节点 · 行内放行 / 否决）', status: 'ready' },
          { code: 'M1-04-02', title: '已会签列表（本人已处理记录 · 结论 / 时间 / 理由，只读）', status: 'ready' },
        ],
      },
    ],
  },
  {
    key: 'M2',
    title: '市场询盘',
    icon: 'inbox',
    desc: '全渠道采集入库、三道关分级、采集台账与数据源管理。',
    roles: ['marketing_manager', 'ops_supervisor', 'ops_specialist'], // 销售部人员不可见
    items: [
      {
        key: 'list',
        code: 'M2-01',
        title: '有效询盘列表',
        desc: '采集→三道关→分级→分派的有效询盘台账与漏斗跟踪。',
        status: 'ready',
        features: [
          { code: 'M2-01-01', title: '有效询盘列表（过三道关后 · 当前状态列）', status: 'ready' },
          { code: 'M2-01-02', title: '行内改判 / 询盘详情 / 事件时间轴', status: 'ready' },
          { code: 'M2-01-03', title: '漏斗对账修复（投影 vs 事件回放）', status: 'ready' },
          { code: 'M2-01-04', title: '8 级漏斗跟踪与预警', status: 'ready' },
          { code: 'M2-01-05', title: '分级人工复核闭环', status: 'ready' },
          { code: 'M2-01-06', title: '新客户画像与询盘结构化', status: 'ready' },
        ],
      },
      {
        key: 'ledger',
        code: 'M2-02',
        title: '采集台账',
        desc: '原始询盘留痕不可删除；列表只展原始主要字段与三道关结果，可看详情与改判；手动新增询盘 / 主动拉取渠道入口在本页。',
        status: 'ready',
        features: [
          { code: 'M2-02-01', title: '手动新增询盘（过三道关）', status: 'ready' },
          { code: 'M2-02-02', title: '主动拉取渠道', status: 'ready' },
          { code: 'M2-02-03', title: '采集台账列表（原始主要字段 + 三道关结果 · 行内改判 / 详情）', status: 'ready' },
        ],
      },
      {
        key: 'sources',
        code: 'M2-03',
        title: '采集数据源',
        desc: '数据源接入与参数配置由系统管理员在「系统设置 → 数据源配置」维护；本页查看各源运行状态，并用行内无框文字「启/停」启用或停用某个数据源（当前启用点击改停用，当前停用点击改启用），以决定从哪些数据源拉取询盘数据。',
        status: 'ready',
        features: [
          { code: 'M2-03-01', title: '手动全量拉取', status: 'ready' },
          { code: 'M2-03-02', title: '手动选择渠道拉取', status: 'ready' },
          { code: 'M2-03-03', title: '采集数据源列表（行内启停 / 手动拉取 / 测试摆渡）', status: 'ready' },
        ],
      },
    ],
  },
  {
    key: 'M3',
    title: '销售转化',
    icon: 'funnel',
    desc: '转化漏斗、分派、背调、跟单、报价、寄样与赢单。',
    roles: ['sales_manager', 'sales_supervisor', 'sales_rep'], // 市场/运营人员不可见
    items: [
      {
        key: 'diligence',
        code: 'M3-01',
        title: '转化漏斗',
        desc: '销售人员使用的本人线索列表：只列本人有权查看的询盘（含公海）；行内可认领（已派单虚化）/ 退单/回收（写理由确认，主动退回公海待分派，与超时被动回收同结果）/ 改派（跳「分派」页弹开改派表单，带入原归属人并选新归属人）/ 看事件时间轴，各阶段工作（背调 / 跟进 / 报价 / 寄样 / 赢单）跳到对应二级页面执行；页内不再挂背调操作与数据源。',
        status: 'ready',
        features: [
          { code: 'M3-01-01', title: '询盘线索列表（本人权限范围，含公海）', status: 'ready' },
          { code: 'M3-01-02', title: '行内认领（已派单虚化）', status: 'ready' },
          { code: 'M3-01-03', title: '行内退单 / 回收到公海（理由必填留痕）', status: 'ready' },
          { code: 'M3-01-04', title: '行内改派（跳「分派」页弹改派表单）', status: 'ready' },
          { code: 'M3-01-05', title: '行内事件时间轴与询盘详情', status: 'ready' },
          { code: 'M3-01-06', title: '各阶段入口跳转（背调 / 跟进 / 报价 / 寄样 / 赢单）', status: 'ready' },
        ],
      },
      {
        key: 'assign-sea',
        code: 'M3-02',
        title: '分派',
        desc: '业务操作页（仅销售部主管及以上可见可操作）：一个询盘线索列表顶部卡片式页签切换「公海 / 私海」显示——公海行内「认领」（行内确认即归入本人私海，受本人负载上限约束）与「分派」（先选部门再选归属人），私海行内「改派」（同样先选部门再选人）与「回收到公海」（确认留痕），两个页签均可行内看询盘详情与事件时间轴；另有超时回收扫描手动入口；销售专员的公海认领入口在「转化漏斗」行内「认领」；规则口径（认领上限 / 保护期 / 回收与提醒）在「规则设置 → 分派规则」。',
        status: 'ready',
        roles: ['sales_manager', 'sales_supervisor'],
        features: [
          { code: 'M3-02-01', title: '公海列表与私海列表切换显示（行内：认领 / 分派 / 改派 / 回收到公海）', status: 'ready' },
          { code: 'M3-02-02', title: '执行回收扫描', status: 'ready' },
        ],
      },
      {
        key: 'diligence-detail',
        code: 'M3-03',
        title: '背调',
        desc: '背调工作台（上下两区）：上区「本条线索」——从「转化漏斗」行内点「背调」跳过来定位该询盘，已背调则回显报告与状态（待确认 / 已背调 / 背调不通过 / 上级审核中 / 已改判）并可「改判」（结论四选一：通过 / 不通过 / 提交上级审核 / 红线人工放行，理由必填留痕），未背调则直接发起；下区「已背调的询盘线索」列表看背调结果，行内可查询盘详情 / 背调报告 / 改判 / 重新背调（行内改判即对该行最新一份报告提交结论，与上区共用同一弹窗）。背调采集只手动发起（选数据源 → 取证 → 生成报告），失败渠道可单独重试；选源弹窗内可逐单选择背调方案（快/深调）、背调数据源（取证维度）与红线清单（背调规则页原「分渠道背调方案」已下线迁入本表单，逐单生效）；选源弹窗内可在「其他数据源」补充目标网址（选证据层与取证地，一次最多 10 条，只随本次报告留痕不新增数据源配置）；触达门属发件前校验，在「跟单」页自动回显并在发送时硬拦（背调页不做）。改判为「通过」或「红线人工放行」即视同确认可开发，该客户自动入册「客户信息」（M5-03）台账；不通过 / 送上级不入册。',
        status: 'ready',
        render: 'diligence',
        features: [
          { code: 'M3-03-01', title: '本条线索背调状态与报告回显（灯色 / 红线 / 证据链）', status: 'ready' },
          { code: 'M3-03-02', title: '发起背调（选数据源 → 取证 → 生成报告，失败渠道单独重试）', status: 'ready' },
          { code: 'M3-03-03', title: '改判（通过 / 不通过 / 提交上级审核 / 红线人工放行，理由必填留痕）', status: 'ready' },
          { code: 'M3-03-04', title: '背调方案逐单选择（快/深调 · 数据源 · 红线清单 · 补充目标网址）', status: 'ready' },
          { code: 'M3-03-05', title: '已背调的询盘线索列表（详情 / 报告 / 改判 / 重新背调）', status: 'ready' },
        ],
      },
      {
        key: 'followup',
        code: 'M3-04',
        title: '跟单',
        desc: '跟单工作台（上下三区）：上区「本条线索」——从「转化漏斗」行内点「跟进」跳过来自动弹出 AI 草稿弹窗（按该询盘待执行环节生成首响 / 二次 / 三次跟进草稿 → 可改写 → 发送；一个通道常配多个发件身份（多企业邮箱 / 多 WhatsApp 号 / 多主页），弹窗内需在「发件账号」下拉里选定用哪个身份发出，默认取已启用清单首个）；中区「待跟进询盘列表」列本人可见、下一步落在 S5 三档的询盘，并用「可否主动触达」列直接标出行级判定与原因；下区「待审定草稿」保留主管审定与授权发送（含「发件账号」列供核对身份），另有自动回执 / 通道许可 / 发件白名单例外。发件前必须先过触达门（背调未确认可开发或命中红线 → 不得主动触达）：页面不设手动校验按钮，判定随草稿生成自动回显，发件时由服务端逐项硬拦（审定状态 → 触达门 → 发件归属 → 通道合规）并留痕。',
        status: 'ready',
        render: 'followup',
        features: [
          { code: 'M3-04-01', title: '首响（AI 草稿-审核发送）', status: 'ready' },
          { code: 'M3-04-02', title: '二次跟进（AI 草稿-审核发送）', status: 'ready' },
          { code: 'M3-04-03', title: '三次跟进（AI 草稿-审核发送）', status: 'ready' },
          { code: 'M3-04-04', title: '跟进标准流程引擎（72小时 / 1周 / 2周 / 1月）', status: 'planned' },
          { code: 'M3-04-05', title: '通道合规与防封号（SPF/DKIM/DMARC）', status: 'ready' },
          { code: 'M3-04-06', title: '沟通质检', status: 'planned' },
          { code: 'M3-04-07', title: '待跟进询盘列表（可否主动触达列 · 行级判定与原因）', status: 'ready' },
          { code: 'M3-04-08', title: '待审定草稿（主管审定与授权发送 · 发件账号核对）', status: 'ready' },
          { code: 'M3-04-09', title: '自动回执 / 通道许可 / 发件白名单例外', status: 'ready' },
          { code: 'M3-04-10', title: '触达门自动回显与发送前服务端硬拦', status: 'ready' },
          { code: 'M3-04-11', title: '联系方式验证状态（触达反馈回流与人工核验）', status: 'ready' },
        ],
      },
      {
        key: 'quotation',
        code: 'M3-05',
        title: '报价',
        desc: '待报价询盘待办列表（待出单 / 待会签）+ 已报价商机列表（标品/非标 · 看报价单 / 重新报价）+ 结构化报价 + 成本链 + 版本链 + 三维审批门禁 + 财务/产品会签。',
        status: 'ready',
        features: [
          { code: 'M3-05-01', title: '待报价询盘列表（待出单 / 待会签 · 新建 / 修改 / 取消 / 会签决定）', status: 'ready' },
          { code: 'M3-05-02', title: '已报价询盘列表（报价单 / 重新报价 / 会签决定）', status: 'ready' },
          { code: 'M3-05-03', title: '报价单查询与操作（提交 / 批准 / 驳回 / 另起新版本 / 成本链脱敏）', status: 'ready' },
          { code: 'M3-05-04', title: '结构化报价单（要素校验 / 版本链 / 核价脱敏）', status: 'ready' },
          { code: 'M3-05-05', title: '成本构成与税则校验（一期成本链）', status: 'ready' },
          { code: 'M3-05-06', title: '审批流（折扣 / 金额 / 付款风险三维门禁）', status: 'ready' },
          { code: 'M3-05-07', title: '会签节点（财务必签 · 非标加签产品）', status: 'ready' },
        ],
      },
      {
        key: 'sample',
        code: 'M3-06',
        title: '寄样',
        desc: '按询盘手动登记寄样说明并上传寄样凭证（图片 / PDF），凭证随记录留档可随时查看；样品费用政策矩阵与物流跟踪待二期。',
        status: 'ready',
        features: [
          { code: 'M3-06-01', title: '样品登记（寄样说明 + 寄样凭证上传）', status: 'ready' },
          { code: 'M3-06-02', title: '寄样记录列表（按登记时间倒序 · 查看凭证）', status: 'ready' },
          { code: 'M3-06-03', title: '样品费用政策矩阵', status: 'planned' },
          { code: 'M3-06-04', title: '样品物流跟踪', status: 'planned' },
        ],
      },
      {
        key: 'won',
        code: 'M3-07',
        title: '赢单',
        desc: '行内「PI修改」打开 PI 制作表单（Agent 按最近报价与询盘要素填写初稿，归属人审核后保存草稿或提交会签；M3-01 转化漏斗点「赢单」亦跳转本页自动弹开 PI 表单）；下方「PI 制作与会签」列表跟踪会签进度与决定（财务/法务/产品/总经理四方并行，全部放行生效、任一否决整单退回；触发门槛与会签人委托实时读 M6-09「PI会签」项）。PI 会签通过后仍须上传 PI/合同签署件由严格上级「确认赢单」（赢单门禁校验已并入「确认赢单」表单内，打开即查并支持先归档 PI 再校验）；输单原因码 + 主管复核可唤醒。',
        status: 'ready',
        features: [
          { code: 'M3-07-01', title: '可赢单询盘列表（PI修改 / 确认赢单 / 标记输单 / 推进回退 / 事件时间轴）', status: 'ready' },
          { code: 'M3-07-02', title: '赢单门禁（凭证齐备 · 严格上级确认）', status: 'ready' },
          { code: 'M3-07-03', title: '输单（原因码 · 主管复核 · 可唤醒）', status: 'ready' },
          { code: 'M3-07-04', title: 'PI 制作与会签（Agent 初稿 · 归属人提交 · 财务/法务/产品/总经理四方会签）', status: 'ready' },
          { code: 'M3-07-05', title: '赢单率 / 停滞预警', status: 'planned' },
        ],
      },
    ],
  },
  {
    key: 'M4',
    title: '经营看板',
    icon: 'chart',
    desc: 'BI 看板：按需求文档 9.1 口径的漏斗 / 运营 / 销售统计与对账看板（不在今日工作台下，独立一级模块）。',
    roles: ['marketing_manager', 'sales_manager'], // 仅两部门经理 + owner/gm（全开旁路）；运营/销售主管与一线岗不可见
    items: [
      {
        key: 'overview',
        code: 'M4-01',
        title: '经营总览',
        desc: 'KPI 指标卡 · 漏斗周趋势 · 分级/渠道/目的国分布 · 客户 RFM 散点 · 市场媒体投放 ROI 分析 · 核心指标一览表。',
        status: 'ready',
        render: 'bi-overview', // 无 item 级 roles = 两部门经理 + owner/gm 旁路可见
        features: [
          { code: 'M4-01-01', title: '统计周期筛选', status: 'ready' },
          { code: 'M4-01-02', title: 'KPI 指标卡', status: 'ready' },
          { code: 'M4-01-03', title: '漏斗周趋势与存量分布', status: 'ready' },
          { code: 'M4-01-04', title: '询盘分级 / 渠道 / 目的国分布', status: 'ready' },
          { code: 'M4-01-05', title: '客户价值分层与 RFM 散点', status: 'ready' },
          { code: 'M4-01-06', title: '市场媒体投放 ROI 分析', status: 'ready' },
          { code: 'M4-01-07', title: '核心指标一览表', status: 'ready' },
        ],
      },
      {
        key: 'funnel',
        code: 'M4-02',
        title: '漏斗统计',
        desc: '8 级漏斗存量/流量对比、阶段转化率与累计到达、每日进入趋势、停留时长、流失分布、健康度雷达。',
        status: 'ready',
        render: 'bi-funnel',
        features: [
          { code: 'M4-02-01', title: '统计周期筛选', status: 'ready' },
          { code: 'M4-02-02', title: '存量 vs 期内进入流量', status: 'ready' },
          { code: 'M4-02-03', title: '漏斗存量图（S1→S8）', status: 'ready' },
          { code: 'M4-02-04', title: '阶段转化率 / 累计到达', status: 'ready' },
          { code: 'M4-02-05', title: '每日按阶段进入量', status: 'ready' },
          { code: 'M4-02-06', title: '流失原因分布', status: 'ready' },
          { code: 'M4-02-07', title: '漏斗健康度雷达', status: 'ready' },
          { code: 'M4-02-08', title: '阶段明细表', status: 'ready' },
        ],
      },
      {
        key: 'operations',
        code: 'M4-03',
        title: '运营统计',
        desc: '渠道线索量 vs 有效率、三道关拦截、采集源健康、市场媒体投放 ROI 分析、查重合并、归属流转、待办队列分布。',
        status: 'ready',
        roles: ['marketing_manager'], // 运营统计只给市场部经理（+ 旁路三角色）
        render: 'bi-operations',
        features: [
          { code: 'M4-03-01', title: '统计周期筛选', status: 'ready' },
          { code: 'M4-03-02', title: 'KPI 指标卡', status: 'ready' },
          { code: 'M4-03-03', title: '渠道线索量 vs 有效率', status: 'ready' },
          { code: 'M4-03-04', title: '三道关判定分布与拦截类别', status: 'ready' },
          { code: 'M4-03-05', title: '查重合并率', status: 'ready' },
          { code: 'M4-03-06', title: '采集源健康与接入方式', status: 'ready' },
          { code: 'M4-03-07', title: '每日采集入库趋势', status: 'ready' },
          { code: 'M4-03-08', title: '归属来源结构', status: 'ready' },
          { code: 'M4-03-09', title: '待办队列分布与优先级', status: 'ready' },
          { code: 'M4-03-10', title: '市场媒体投放 ROI 分析', status: 'ready' },
          { code: 'M4-03-11', title: '渠道运营明细', status: 'ready' },
          { code: 'M4-03-12', title: '投影对账差异明细', status: 'ready' },
        ],
      },
      {
        key: 'sales',
        code: 'M4-04',
        title: '销售统计',
        desc: '首响达标/跟进覆盖/赢单率 KPI、人员多维雷达与排行、负载、首响工时分布、报价金额直方、审批时效、背调灯色。',
        status: 'ready',
        roles: ['sales_manager'], // 销售统计只给销售部经理（+ 旁路三角色）
        render: 'bi-sales',
        features: [
          { code: 'M4-04-01', title: '统计周期筛选', status: 'ready' },
          { code: 'M4-04-02', title: 'KPI 指标卡（首响达标 / 跟进覆盖 / 赢单率）', status: 'ready' },
          { code: 'M4-04-03', title: '人员多维雷达', status: 'ready' },
          { code: 'M4-04-04', title: '人员赢单率排行', status: 'ready' },
          { code: 'M4-04-05', title: '持有量 vs 负载上限', status: 'ready' },
          { code: 'M4-04-06', title: '首响工作小时分布', status: 'ready' },
          { code: 'M4-04-07', title: '成交周期趋势', status: 'ready' },
          { code: 'M4-04-08', title: '报价金额分箱与报价状态', status: 'ready' },
          { code: 'M4-04-09', title: '审批档结构与 Incoterm 结构', status: 'ready' },
          { code: 'M4-04-10', title: '背调灯色与背调方案', status: 'ready' },
          { code: 'M4-04-11', title: '报价审批时效明细', status: 'ready' },
          { code: 'M4-04-12', title: '成交周期 / 报价金额明细', status: 'ready' },
          { code: 'M4-04-13', title: '人员明细表', status: 'ready' },
        ],
      },
      {
        key: 'insight',
        code: 'M4-05',
        title: '市场洞察',
        desc: '智能体驱动的市场洞察、预警与建议、自动经营报告。',
        status: 'planned',
        features: [
          { code: 'M4-05-01', title: '市场洞察（智能体）', status: 'planned' },
          { code: 'M4-05-02', title: '自动经营报告', status: 'planned' },
        ],
      },
      {
        key: 'advisory',
        code: 'M4-06',
        title: '经营预警与建议',
        desc: '面向公司管理层的经营问题预警：规则扫描全公司口径的营收与赢单趋势、毛利与折扣健康度、渠道产出与 ROI、客户集中度与流失；采纳仅确认知悉并留痕。',
        status: 'ready',
        features: [
          { code: 'M4-06-01', title: '立即扫描生成建议卡', status: 'ready' },
          { code: 'M4-06-02', title: '经营预警建议卡列表（确认采纳 / 忽略留痕）', status: 'ready' },
        ],
      },
      {
        key: 'external-import',
        code: 'M4-07',
        title: '资料导入',
        desc: '导入本系统之外的外部资料（海关贸易、行业研究、竞品价格、渠道投放、展会数据等表格与文档），表格自动解析行列供 BI 看板汇总调用；页面下方为导入的外部资料列表。导入的资料独立存放、不纳入知识库，仅供 BI 模块调用。',
        status: 'ready',
        render: 'external-import',
        features: [
          { code: 'M4-07-01', title: '导入统计（已导入资料 / 表格数据集 / 外部数据总行数 / 文档资料）', status: 'ready' },
          { code: 'M4-07-02', title: '导入外部资料（6 类资料 · 表格自动解析行列 / 文档原件归档）', status: 'ready' },
          { code: 'M4-07-03', title: '导入的外部资料列表（筛选 / 查看数据 / 详情，仅供 BI 调用）', status: 'ready' },
        ],
      },
    ],
  },
  {
    key: 'M5',
    title: '信息管理',
    icon: 'team',
    desc: '人员主数据与客户主数据（含行内 360° 数据）。',
    // 会签人不看主数据（用户 2026-12-26 定：纯会签账号登录后只访问 M1-04）
    denyRoles: ['signer'],
    items: [
      {
        key: 'marketing-staff',
        code: 'M5-01',
        title: '市场部人员',
        desc: '人员表、在线状态。',
        status: 'ready',
        viewOnly: ['ops_supervisor', 'ops_specialist', 'sales_manager', 'sales_supervisor', 'sales_rep'], // 仅 marketing_manager + 高层三角色可操作，其余只读
        features: [
          { code: 'M5-01-01', title: '市场部花名册（person 主数据 · 行内添加到系统）', status: 'ready' },
          { code: 'M5-01-02', title: '市场部人员列表（角色 / 在线状态 / 修改 / 启停 / 删除）', status: 'ready' },
        ],
      },
      {
        key: 'sales-staff',
        code: 'M5-02',
        title: '销售部人员',
        desc: '人员表、分派画像、在线状态。',
        status: 'ready',
        viewOnly: ['marketing_manager', 'ops_supervisor', 'ops_specialist', 'sales_supervisor', 'sales_rep'], // 仅 sales_manager + 高层三角色可操作，其余只读
        features: [
          { code: 'M5-02-01', title: '销售部花名册（person 主数据 · 行内添加到系统）', status: 'ready' },
          { code: 'M5-02-02', title: '销售部人员列表（角色 / 在线状态 / 分派画像 / 修改 / 启停 / 删除）', status: 'ready' },
        ],
      },
      {
        key: 'customers',
        code: 'M5-03',
        title: '客户信息',
        desc: '画像-等级，多源导入（Excel/CSV/vCard）过查重 + 错误报告；入册闸门=背调通过（三道关放行的新客先以「待背调确认」线索存在，默认不列）；行内「拉黑/解除」按钮（按当前状态弹拉黑或解除表单，拉黑后该客户新询盘被采集过滤拦为废单）。',
        status: 'ready',
        viewOnly: ['marketing_manager', 'ops_supervisor', 'ops_specialist'], // 市场/运营人员可见不可操作
        features: [
          { code: 'M5-03-01', title: '新增客户', status: 'ready' },
          { code: 'M5-03-02', title: '批量导入客户（Excel/CSV/vCard 过查重 + 错误报告）', status: 'ready' },
          { code: 'M5-03-03', title: '客户主数据列表（修改 / 拉黑 / 合并 / 删除 / 360° 数据）', status: 'ready' },
          { code: 'M5-03-04', title: '客户入册闸门（背调通过才进台账）', status: 'ready' },
        ],
      },
      {
        key: 'signers',
        code: 'M5-04',
        title: '其他管理人员',
        desc: '管理层人员池：添加人员统一先选部门，再从人员档案（person 表）选择该部门下人员（已在池人员不再重复出现），加入经理 / 主管 / 总监等管理层人员（不再按会签职能分类）；本页人员即 M6-09「审批会签规则」行内「人员指定」（审批人 / 会签人）下拉可选的候选池。添加即自动开通/关联系统账号（会签人角色），可登录会签工作台处理本人待会签。',
        status: 'ready',
        sysOnly: true, // 写需 setting:edit（仅 system_admin），原「会签人登记」页整体迁入
        features: [
          { code: 'M5-04-01', title: '添加管理层人员（先选部门再选人员，登记即开通账号）', status: 'ready' },
          { code: 'M5-04-02', title: '管理人员列表（启停 / 修改 / 删除 · 供 M6-09 人员指定候选）', status: 'ready' },
        ],
      },
    ],
  },
  {
    key: 'M6',
    title: '规则设置',
    icon: 'control',
    desc: '业务口：只放「业务怎么判、怎么流转」的规则 —— 阈值、口径、名单、节奏、日历；本页只定规则 / 定流程 / 定凭证，业务执行不回本页；实施人为市场部经理 / 销售部经理，变更审核与会签归治理层（总经理 / 老板 / 系统管理员）。',
    // 模块对全员开放（用户 2026-12-21 定：M6-09 审批会签规则全员可见）；既有规则页 M6-01…M6-08 在叶子级限定两经理可见。
    // 例外（用户 2026-12-26 定）：纯会签人不在此范围，只访问 M1-04，故本模块对 signer 收口（M6-09 的「全员可见」不再涵盖会签人）。
    denyRoles: ['signer'],
    items: [
      {
        key: 'collection',
        code: 'M6-01',
        title: '采集过滤规则',
        desc: '采集过滤：四类特征阈值可修改，合规强制项不可关（采集节奏不在本页，由 M2-03 数据源逐渠道设「自动采集间隔时长」）；另维护销售地区（按地区→国家两级选取剔除项与目标市场），已拉黑客户的新询盘一律拦截。',
        status: 'ready',
        roles: ['marketing_manager', 'sales_manager'],
        render: 'filter-rules',
        features: [
          { code: 'M6-01-01', title: '采集过滤阈值（四类特征，可配置）', status: 'ready' },
          { code: 'M6-01-02', title: '销售地区 · 剔除与目标国家（两级选取）', status: 'ready' },
          { code: 'M6-01-03', title: '客户黑名单 · 拉黑客户过滤（硬口径，名单在 M5-03 维护）', status: 'ready' },
          { code: 'M6-01-04', title: '合规强制项（只读，不可关闭）', status: 'ready' },
        ],
      },
      {
        key: 'dedup',
        code: 'M6-02',
        title: '查重归一规则',
        desc: '查重归一：比对时间窗、实体归一阈值与强键权重、自动合并开关、同单判定均可配置；判定纪律后端恒定执行。',
        status: 'ready',
        roles: ['marketing_manager', 'sales_manager'],
        render: 'dedup-rules',
        features: [
          { code: 'M6-02-01', title: '比对时间窗（可配置）', status: 'ready' },
          { code: 'M6-02-02', title: '合并判定阈值（可配置）', status: 'ready' },
          { code: 'M6-02-03', title: '强键权重（可配置）', status: 'ready' },
          { code: 'M6-02-04', title: '同单判定（可配置）', status: 'ready' },
          { code: 'M6-02-05', title: '判定纪律（只读）', status: 'ready' },
        ],
      },
      {
        key: 'lead-level',
        code: 'M6-03',
        title: '线索等级规则',
        desc: '线索等级规则：三道关②识别的询盘分级标准——五维打分权重（客户背景 / 需求完整度 / 采购紧急度 / 产品匹配度 / 历史互动）与分值 → ABCD 等级阈值标准均可在线修改，保存即生效并留审计；分级判定口径（加权总分、按分落级）后端恒定执行。',
        status: 'ready',
        roles: ['marketing_manager', 'sales_manager'],
        render: 'lead-level-rules',
        features: [
          { code: 'M6-03-01', title: '五维打分权重（可配置）', status: 'ready' },
          { code: 'M6-03-02', title: 'ABCD 等级标准（可配置）', status: 'ready' },
          { code: 'M6-03-03', title: '判定纪律（只读）', status: 'ready' },
        ],
      },
      {
        key: 'diligence-rule',
        code: 'M6-04',
        title: '背调规则',
        desc: '背调规则：判「通过」的灯色门槛（已验证证据层数下限、待核实项上限、高风险付款/国家拦截开关）可在线修改，保存即生效并留审计；判定纪律后端恒定执行。原「分渠道背调方案（快/深调、背调数据源、红线清单）」已下线，改由「销售转化 → 背调」发起背调表单逐单选择填写。',
        status: 'ready',
        roles: ['marketing_manager', 'sales_manager'],
        render: 'diligence-rules',
        features: [
          { code: 'M6-04-01', title: '通过与不通过判定规则（灯色阈值可配置）', status: 'ready' },
          { code: 'M6-04-02', title: '判定纪律（只读）', status: 'ready' },
        ],
      },
      {
        key: 'assign-rule',
        code: 'M6-05',
        title: '分派规则',
        desc: '分派与公私海规则（原分派规则 / 公私海规则已合并）：认领上限 / 三档保护期 / 首触释放 / 回收提醒可在线修改，保存即生效并留审计；定向规则（按区域 / 产品线 / 语种 / 渠道固定到销售或小组，可叠加资深组别门槛）在本页整表维护，仅销售部经理及其上级可改，市场部经理只读；执行入口见「销售转化 → 分派」。',
        status: 'ready',
        roles: ['marketing_manager', 'sales_manager'],
        render: 'assign-rules',
        features: [
          { code: 'M6-05-01', title: '认领上限与回收提醒（可配置）', status: 'ready' },
          { code: 'M6-05-02', title: '公海保护期（可配置）', status: 'ready' },
          { code: 'M6-05-03', title: '定向规则（区域/产品线/语种/渠道→固定人或组 + 资深组别门槛，可配置）', status: 'ready' },
          { code: 'M6-05-04', title: '判定纪律（只读）', status: 'ready' },
        ],
      },
      {
        key: 'sla-rule',
        code: 'M6-06',
        title: '超时规则',
        desc: '阶段超时（8 级漏斗 + S5 首响 / 二次跟进 / 三次跟进三档）与 SLA 唯一计时基准——工作日历同页维护：先标定节假日 / 调休（具体日期优先），再设每周工作日与上下班时间。',
        status: 'ready',
        roles: ['marketing_manager', 'sales_manager'],
        features: [
          { code: 'M6-06-01', title: '节假日标定（选日期标定日类型 / 单日时段）', status: 'ready' },
          { code: 'M6-06-02', title: '每周工作日与上下班时间设置', status: 'ready' },
          { code: 'M6-06-03', title: 'SLA 截止试算（按工作日历口径）', status: 'ready' },
          { code: 'M6-06-04', title: '漏斗阶段与跟进环节超时阈值（行内修改）', status: 'ready' },
          { code: 'M6-06-05', title: '工作日历列表（具体日期优先于每周规则 · 行内修改 / 删除）', status: 'ready' },
        ],
      },
      {
        key: 'risk',
        code: 'M6-07',
        title: '风控设置',
        desc: '风控闸门阈值（折扣 / 大额 / 付款风险）与红线清单：逐项列出 项目 / 闸门阈值 / 状态；修改须提交审批（不得自审），审批通过后自动跑测试集，全部通过才生效。',
        status: 'ready',
        roles: ['marketing_manager', 'sales_manager'],
        features: [
          { code: 'M6-07-01', title: '风控闸门阈值列表（折扣 / 大额 / 付款风险 + 红线清单）', status: 'ready' },
          { code: 'M6-07-02', title: '阈值变更审批（修改 / 审批通过 / 驳回，不得自审）', status: 'ready' },
          { code: 'M6-07-03', title: '动作授权试算（行内）', status: 'ready' },
        ],
      },
      {
        key: 'agent-rule',
        code: 'M6-08',
        title: '境外审核规则',
        desc: '境外 Agent 审核规则（当前生效逐项）+ 变更申请 / 审核 / 会签列表；合规强制项不可关闭。',
        status: 'ready',
        roles: ['marketing_manager', 'sales_manager'],
        features: [
          { code: 'M6-08-01', title: '提交规则变更申请', status: 'ready' },
          { code: 'M6-08-02', title: '境外 Agent 审核规则（当前生效，只读）', status: 'ready' },
          { code: 'M6-08-03', title: '规则变更申请列表（审核 / 会签）', status: 'ready' },
        ],
      },
      {
        key: 'approval-delegation',
        code: 'M6-09',
        title: '审批会签规则',
        desc: '全系统审批 / 会签 / 委托事项台账：事项全部系统内置（不再提供「添加审批 / 添加会签」入口，只在列表行内修改），顶部不再设「添加委托事项」按钮，委托统一走列表行内「委托/取消」。列表按 S1-S8 漏斗阶段 + 跨阶段治理分组展开，展开子行为该阶段的审批 / 会签事项（子表单形式）；行内操作：启/停、详情、人员指定、委托/取消（「启/停」为无框文字钮，点击即反向切换启停状态，合规强制项不可停用）。人员指定＝指定/修改审批人（审批行）或会签人（会签行），统一先选部门再选人员（切换部门保留已选人员，可跨部门多选），候选均从 M5-04「其他管理人员」已有人员中选择。行内「委托/取消」：该行无生效委托时点击沿用原委托单弹框表单（锁定当前行事项，先选部门再选委托人/受托人，填有效期与委托原因后登记生效）；该行有生效委托时点击，同一委托弹框表单可修改已有委托（委托人/受托人/有效期/原因/备注），也可取消已有委托（多条生效委托可切换逐条处理，取消后记录保留为已撤销，也可继续新增一条）。所有审批、会签项人员均可委托（事项不写死）；「委托」列展示生效受托人姓名（多个用顿号连接），未设置委托的行显示「—」。本页是审批规则与委托事项的唯一定义入口：报价档位/会签、PI会签、草稿审定、发送门、成交确认、公海回收确认、提交上级、背调复核、三道关改判、风控阈值变更等执行点均实时读取本台账，停用内置行则执行点跳过该闸门并告警留痕，合规强制行不可停用。全部人员可见，部门经理及以上可修改。',
        status: 'ready',
        viewOnly: ['sales_rep', 'sales_supervisor', 'ops_supervisor', 'ops_specialist'],
        render: 'approval-items',
        features: [
          { code: 'M6-09-01', title: '审批与会签事项列表（按 S1-S8 分组展开 · 行内启停 / 详情 / 人员指定 / 委托取消）', status: 'ready' },
        ],
      },
    ],
  },
  {
    key: 'M7',
    title: '知识库',
    icon: 'book',
    desc: '唯一知识主数据，证据分级 + 检索门控 + 引用溯源。',
    // 会签人不看知识库（口径同 M5）
    denyRoles: ['signer'],
    items: [
      {
        key: 'entries',
        code: 'M7-01',
        title: '知识条目',
        desc: '商品库 / 认证 / 常见问题，多语言 + 附件 + 字段级来源。',
        status: 'ready',
        features: [
          { code: 'M7-01-01', title: '新建知识条目', status: 'ready' },
          { code: 'M7-01-02', title: '知识条目列表（查看附件 / 修订 / 验证 / 查看条目）', status: 'ready' },
        ],
      },
      {
        key: 'evidence',
        code: 'M7-02',
        title: '证据分级验证',
        desc: '已验证 / 待验证 / 未验证 + 验证工作流 + 系统门控。',
        status: 'ready',
        features: [
          { code: 'M7-02-01', title: '待验证队列（按提交时间升序）', status: 'ready' },
          { code: 'M7-02-02', title: '行内验证与查看条目', status: 'ready' },
        ],
      },
      {
        key: 'rag',
        code: 'M7-03',
        title: '知识检索',
        desc: '向量检索，承诺类仅引用已验证且未过期，输出附引用溯源。',
        status: 'ready',
        features: [{ code: 'M7-03-01', title: '知识检索服务（一期）', status: 'ready' }],
      },
      {
        key: 'maintenance',
        code: 'M7-04',
        title: '维护与时效',
        desc: '有效期 / 到期失效 / 复检提示 / 版本链 / 健康度监控。',
        status: 'ready',
        features: [
          { code: 'M7-04-01', title: '时效与版本列表（到期失效 / 版本链）', status: 'ready' },
          { code: 'M7-04-02', title: '条目修订与验证（含查看附件）', status: 'ready' },
        ],
      },
    ],
  },
  {
    key: 'M8',
    title: '外贸工具箱',
    icon: 'toolbox',
    desc: '外贸业务常用工具：只读计算与展示（结果仅回填草稿或展示、不落业务库），以及文本安全检测（入站注入安全检测 / 出境数据防泄漏扫描）。',
    // 会签人不使用工具箱（后端同口径由 SIGNER_ONLY_API_PREFIXES 按端点前缀兜底）
    denyRoles: ['signer'],
    items: [
      {
        key: 'first-response',
        code: 'M8-01',
        title: '首响 SLA 倒计时',
        desc: '按工作日历口径试算该询盘的首响剩余工作小时与超时状态；只读计算，不写入业务库。',
        status: 'ready',
        render: 'toolbox',
        tool: 'first-response',
        features: [{ code: 'M8-01-01', title: '首响 SLA 倒计时', status: 'ready' }],
      },
      {
        key: 'won-checklist',
        code: 'M8-02',
        title: '赢单凭证清单',
        desc: '按赢单闸门同一口径列出凭证齐备情况与缺项；只读计算，不写入业务库。',
        status: 'ready',
        render: 'toolbox',
        tool: 'won-checklist',
        features: [{ code: 'M8-02-01', title: '赢单凭证清单', status: 'ready' }],
      },
      {
        key: 'quotation-diff',
        code: 'M8-03',
        title: '报价版本对比',
        desc: '对比当前报价版本与上一版本的字段变更与价格方向；只读计算，不写入业务库。',
        status: 'ready',
        render: 'toolbox',
        tool: 'quotation-diff',
        features: [{ code: 'M8-03-01', title: '报价版本对比', status: 'ready' }],
      },
      {
        key: 'lead-time',
        code: 'M8-04',
        title: '交期试算表',
        desc: '按下单确认日 + 生产周期 + 运输周期试算预计发货与到货日期；缺参数给提示，不臆造日期。',
        status: 'ready',
        render: 'toolbox',
        tool: 'lead-time',
        features: [{ code: 'M8-04-01', title: '交期试算表', status: 'ready' }],
      },
      {
        key: 'container',
        code: 'M8-05',
        title: 'CBM 与柜型估算',
        desc: '按箱规与箱数估算总体积、总毛重与推荐柜型；只读计算，不写入业务库。',
        status: 'ready',
        render: 'toolbox',
        tool: 'container',
        features: [{ code: 'M8-05-01', title: 'CBM 与柜型估算', status: 'ready' }],
      },
      {
        key: 'inbound-scan',
        code: 'M8-06',
        title: '入站注入安全检测',
        desc: '粘贴一段文本，检测其中是否含试图操纵 AI 的指令（注入 / 越狱 / 套取系统提示词）；高危拒绝、中危清洗后放行，全程留痕。',
        status: 'ready',
        render: 'toolbox',
        tool: 'inbound-scan',
        features: [{ code: 'M8-06-01', title: '入站注入安全检测', status: 'ready' }],
      },
      {
        key: 'outbound-scan',
        code: 'M8-07',
        title: '出境数据防泄漏扫描',
        desc: '粘贴准备外发的文本，检测凭据密钥、核价成本与个人信息：凭据 / 成本直接拦截，个人信息脱敏后放行。',
        status: 'ready',
        render: 'toolbox',
        tool: 'outbound-scan',
        features: [{ code: 'M8-07-01', title: '出境数据防泄漏扫描', status: 'ready' }],
      },
      {
        key: 'local-time',
        code: 'M8-08',
        title: '客户当地时间与作息',
        desc: '按客户所在时区换算当地时间与作息窗口。',
        status: 'planned',
        features: [{ code: 'M8-08-01', title: '客户当地时间与作息', status: 'planned' }],
      },
      {
        key: 'incoterms',
        code: 'M8-09',
        title: '贸易术语换算',
        desc: '贸易术语换算（只换算不核价）。',
        status: 'planned',
        features: [{ code: 'M8-09-01', title: '贸易术语换算（只换算不核价）', status: 'planned' }],
      },
      {
        key: 'margin',
        code: 'M8-10',
        title: '毛利反推',
        desc: '按目标毛利反推报价（标注成本快照时间戳）。',
        status: 'planned',
        features: [{ code: 'M8-10-01', title: '毛利反推（标注成本快照时间戳）', status: 'planned' }],
      },
    ],
  },
  {
    key: 'M9',
    title: '系统设置',
    icon: 'setting',
    desc: '运维口：只放「软件怎么连、谁能看、怎么跑」—— 数据源接入、数据摆渡、权限矩阵、工作台任务定义、安全护栏、数据库自检、跨境合规门禁与登录防护；实施人为系统管理员。',
    roles: ['system_admin'], // 运维口：仅系统管理员（gm / owner 走全开旁路可见）
    items: [
      {
        key: 'sources',
        code: 'M9-01',
        title: '数据源配置',
        desc: '采集数据源接口参数（广州 / 新加坡），含询盘采集源与背调专用源（如 Gemini 联网搜索、海关数据）。',
        status: 'ready',
        features: [
          { code: 'M9-01-01', title: '新增数据源', status: 'ready' },
          { code: 'M9-01-02', title: '采集数据源列表（修改配置 / 手动拉取 / 测试摆渡 / 更新健康度）', status: 'ready' },
        ],
      },
      {
        key: 'ferry',
        code: 'M9-02',
        title: '数据摆渡设置',
        desc: '新加坡→广州摆渡通道配置与任务台账（采集全自动下发，人工只做通道自测）、幂等防环、死信队列、出境清单。',
        status: 'ready',
        sysOnly: true, // ferry:manage 只授 system_admin；待处置死信与摆渡统计统一在其 admin工作台呈现
        features: [
          { code: 'M9-02-01', title: '摆渡任务统计（待处理 / 执行中 / 已成功 / 失败 / 死信）', status: 'ready' },
          { code: 'M9-02-02', title: '测试摆渡（通道自测）', status: 'ready' },
          { code: 'M9-02-03', title: '摆渡通道配置（广州 ⇄ 新加坡 · 行内修改）', status: 'ready' },
          { code: 'M9-02-04', title: '摆渡任务台账（只读观测）', status: 'ready' },
          { code: 'M9-02-05', title: '死信队列（DLQ · 行内重放）', status: 'ready' },
        ],
      },
      {
        key: 'permission',
        code: 'M9-03',
        title: '权限设置',
        desc: '角色 × 功能 双视角权限矩阵：逐角色 / 逐功能设置可见与可操作，含菜单页面与后端能力点。以当前实现为默认，支持恢复默认设置。',
        status: 'ready',
        render: 'permission',
        features: [
          { code: 'M9-03-01', title: '菜单与页面（可见 / 可操作）', status: 'ready' },
          { code: 'M9-03-02', title: '后端能力点（可操作）', status: 'ready' },
          { code: 'M9-03-03', title: '菜单与页面 × 角色矩阵', status: 'ready' },
          { code: 'M9-03-04', title: '后端能力点 × 角色矩阵', status: 'ready' },
        ],
      },
      {
        key: 'workbench-task',
        code: 'M9-04',
        title: '工作台任务定义',
        desc: '维护工作台（市场/销售/admin 三视角）中需审批 / 需操作的业务：定义展示名、类别、数据来源、处理角色、处理入口，支持启停与增删。',
        status: 'ready',
        features: [
          { code: 'M9-04-01', title: '新增任务定义', status: 'ready' },
          { code: 'M9-04-02', title: '工作台任务定义列表（编辑 / 删除 / 启停）', status: 'ready' },
        ],
      },
      {
        key: 'guardrail',
        code: 'M9-05',
        title: '安全护栏',
        desc: '安全护栏：逐项列出 动作策略 / 批量动作快照 / 审计留痕，行内可直接修改策略、审批放行与整轮回滚；一键熔断为页面级操作；入站注入安全检测与出境防泄漏扫描已移至「外贸工具箱」供业务人员使用。',
        status: 'ready',
        features: [
          { code: 'M9-05-01', title: '新增动作策略', status: 'ready' },
          { code: 'M9-05-02', title: '批量动作留快照', status: 'ready' },
          { code: 'M9-05-03', title: '一键熔断 / 解除', status: 'ready' },
          { code: 'M9-05-04', title: '动作策略列表（行内修改）', status: 'ready' },
          { code: 'M9-05-05', title: '批量动作快照（审批放行 / 整轮回滚）', status: 'ready' },
          { code: 'M9-05-06', title: '护栏审计留痕', status: 'ready' },
        ],
      },
      {
        key: 'dbcheck',
        code: 'M9-06',
        title: '数据库自检',
        desc: '只读体检：逐项列出 检查项目 / 结论 / 明细 / 处理入口 / 指标，并单列「仅失败 / 告警项」；任一项失败即整体判定为降级；可一键导出文本报告存档或交给运维。',
        status: 'ready',
        sysOnly: true, // dbcheck:view 只授 system_admin（其他管理岗进来只会拿到 403）
        features: [
          { code: 'M9-06-01', title: '自检结果统计（检查项 / 通过 / 告警 / 失败）', status: 'ready' },
          { code: 'M9-06-02', title: '导出自检报告', status: 'ready' },
          { code: 'M9-06-03', title: '自检项明细（结论 / 明细 / 处理入口 / 指标）', status: 'ready' },
          { code: 'M9-06-04', title: '仅失败 / 告警项', status: 'ready' },
        ],
      },
      {
        key: 'compliance',
        code: 'M9-07',
        title: '跨境合规门禁',
        desc: '门禁三要素（行内联签，未联签默认关闭）+ 出境字段最小化清单；境外 Agent 审核规则及其变更会签见「规则设置 → 境外审核规则」。',
        status: 'ready',
        roles: ['system_admin', 'gm', 'owner'], // compliance:manage 能力持有者（销售链显式 deny）
        features: [
          { code: 'M9-07-01', title: '跨境门禁三要素（行内联签回写）', status: 'ready' },
          { code: 'M9-07-02', title: '出境字段最小化清单', status: 'ready' },
        ],
      },
      {
        key: 'home-jump',
        code: 'M9-08',
        title: '角色化跳转首页',
        desc: '登录成功按角色跳转首页（默认：老板/总经理→经营看板，系统管理员→admin工作台，销售线→销售工作台，市场/运营线→市场工作台）；本页面逐角色列出并可修改。',
        status: 'ready',
        features: [{ code: 'M9-08-01', title: '登录成功按角色跳转对应首页（可逐角色配置）', status: 'ready' }],
      },
      {
        key: 'session',
        code: 'M9-09',
        title: '登录防护与会话',
        desc: '在线判定窗口设置（1~60 分钟判离线，默认 5 分钟）、退回登录页时间设置（无操作空闲 10~60 分钟，默认 15 分钟）与会话心跳检测；敏感操作二次因子验证码待二期开发；登录失败锁定为内置策略。',
        status: 'ready',
        features: [
          { code: 'M9-09-01', title: '在线判定窗口设置', status: 'ready' },
          { code: 'M9-09-02', title: '会话心跳（刷新在线状态）', status: 'ready' },
          { code: 'M9-09-03', title: '下发验证码（二期）', status: 'planned' },
          { code: 'M9-09-04', title: '校验验证码（二期）', status: 'planned' },
        ],
      },
      {
        key: 'model-selection',
        code: 'M9-10',
        title: '模型选择配置',
        desc: '为 12 类业务 Agent 分别设置所用大模型（提供商 / 模型名 / 采样参数 / 降级备选 / 启停）；API Key 掩码维护、留空即不改、未配置则回落全局 LLM 配置；agent 运行时接入后按此选择生效。',
        status: 'ready',
        sysOnly: true, // 写需 setting:edit（仅 system_admin）
        features: [
          { code: 'M9-10-01', title: '业务 Agent → 大模型选择列表（12 类）', status: 'ready' },
          { code: 'M9-10-02', title: '模型参数配置（提供商 / 模型名 / 采样参数 / 降级备选 / 启停）', status: 'ready' },
          { code: 'M9-10-03', title: 'API Key 掩码维护（留空即不改，未配置回落全局 LLM 配置）', status: 'ready' },
        ],
      },
    ],
  },
  {
    key: 'M10',
    title: '账户与安全',
    icon: 'lock',
    desc: '本人自助：修改登录名、密码修改（旧密码 + 两次新密码 + 弱口令提示，改后飞书私聊通知本人）；忘记密码在登录页自助找回。',
    items: [
      {
        key: 'username',
        code: 'M10-01',
        title: '修改登录名',
        desc: '本人自助修改登录名：校验当前密码，新登录名在组织内唯一。',
        status: 'ready',
        features: [{ code: 'M10-01-01', title: '修改登录名（本人自助，校验当前密码）', status: 'ready' }],
      },
      {
        key: 'change-password',
        code: 'M10-02',
        title: '密码修改',
        desc: '输入旧密码 + 两次新密码（含弱口令提示）；成功后旧会话全部失效，并经飞书私聊通知本人。',
        status: 'ready',
        features: [
          { code: 'M10-02-01', title: '密码修改表单（旧密码 + 两次新密码 + 弱口令提示）', status: 'ready' },
          { code: 'M10-02-02', title: '改后旧会话全部失效并飞书私聊通知本人', status: 'ready' },
        ],
      },
    ],
  },
  {
    key: 'M11',
    title: '飞书集成',
    icon: 'send',
    desc: '企业自建应用身份映射、出站通知、临时密码直发与事件回流。',
    // 会签人不看集成运维页（含扫码登录 M11-04 占位页）
    denyRoles: ['signer'],
    items: [
      {
        key: 'identity',
        code: 'M11-01',
        title: '应用与身份映射',
        desc: '飞书用户标识 ↔ ICAP 账号一一对应，最小权限。',
        status: 'ready',
        sysOnly: true, // feishu:bind 只授 system_admin（其他管理岗进来只会拿到 403）；账号/角色维护另见 M5 与 M9 权限设置
        features: [
          { code: 'M11-01-01', title: '绑定 / 解除飞书账号', status: 'ready' },
          { code: 'M11-01-02', title: '人员列表（角色与在线状态 · 详情 / 修改 / 启停 / 删除 / 工作统计）', status: 'ready' },
        ],
      },
      {
        key: 'notify',
        code: 'M11-02',
        title: '出站通知',
        desc: '群机器人 + 私聊通知，仅摘要 + 回链、个人信息不出域。',
        status: 'ready',
        roles: ['system_admin', 'gm', 'owner'], // notify:send 持有者
        features: [
          { code: 'M11-02-01', title: '私聊通知', status: 'ready' },
          { code: 'M11-02-02', title: '群机器人通知', status: 'ready' },
          { code: 'M11-02-03', title: '登记入站事件', status: 'ready' },
          { code: 'M11-02-04', title: '飞书事件留痕列表（仅摘要 + 回链）', status: 'ready' },
        ],
      },
      {
        key: 'temp-password',
        code: 'M11-03',
        title: '临时密码直发',
        desc: '管理员/上级重置入口：飞书私聊直发本人，管理员不见明文；员工本人自助找回在登录页。',
        status: 'ready',
        roles: ['system_admin', 'gm', 'owner', 'marketing_manager', 'sales_manager'], // password:reset 持有者（sales_rep 为显式 deny，不列）
        features: [{ code: 'M11-03-01', title: '临时密码直发（管理员/上级重置）', status: 'ready' }],
      },
      {
        key: 'oauth',
        code: 'M11-04',
        title: '扫码登录',
        desc: '扫码 / 免登，自管口令退役。',
        status: 'planned',
        features: [{ code: 'M11-04-01', title: '扫码 / 免登登录（统一身份，二期）', status: 'planned' }],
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

// 操作型页面规格类型：页面 = 「需要做什么操作」+「列表（仅主要字段 + 当前状态）」+「只读展示面板」。
// 设计纪律：
//  - 页面重心是操作：每个操作按钮都对应一个真实后端写接口，提交走弹窗表单（必要时二次确认）。
//  - 列表只展示主要字段与当前进行状态，细节交给「查看详情」弹窗，避免整屏原始字段。
//  - BI 看板类页面仅展示（raw 面板），不挂操作。

export type FieldType = 'text' | 'textarea' | 'number' | 'date' | 'select' | 'multiselect' | 'switch' | 'json' | 'password' | 'file';

/** type='json' 时的结构化子字段定义：界面只展示中文标签，提交给后端的仍是原英文键与编码值。 */
export interface JsonSubFieldDef {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'select' | 'textarea';
  required?: boolean;
  placeholder?: string;
  options?: string[];
  optionLabels?: Record<string, string>;
}

/**
 * 下拉候选动态取自一个只读 GET（用于「先选对象再发起动作」这类联动，避免把候选值写死在规格里）。
 * 接口需返回对象数组；候选默认取全部行，可用 filter 缩范围（如只留境外数据源）。
 */
export interface OptionsFromDef {
  /** 只读列表接口路径（如 /ingest/sources）。 */
  path: string;
  /** 选项值字段（默认 id）。 */
  valueKey?: string;
  /** 选项文本字段（默认 label）。 */
  labelKey?: string;
  /** 行级过滤：返回 false 的行不进候选。第二参数为当前表单值，用于「先选 A 再选 B」的联动过滤（如通道 → 发件账号）。 */
  filter?: (row: Record<string, unknown>, values: Record<string, unknown>) => boolean;
  /**
   * 本字段候选所依赖的其它字段名（仅与 filter 联动使用）：这些字段一变，
   * ActionModal 会把已不在新候选内的旧值就地清掉（如切通道后残留的上一通道发件账号），避免脏值提交后被后端拦下。
   */
  dependsOn?: string[];
  /** 自定义选项文本（如拼上渠道名）；缺省用 labelKey。 */
  label?: (row: Record<string, unknown>) => string;
  /** 按 value 去重（部门下拉复用人员接口行时用，避免同部门重复出现）。 */
  dedupe?: boolean;
  /** 部门级联：本人员字段依赖的「部门筛选字段」表单名（部门字段通常配 noSubmit + dedupe）。未选部门时本下拉不出候选。 */
  deptField?: string;
  /** 候选行里的部门键名（缺省 'deptId'；snake_case 接口可传 'dept_id'），与 deptField 的表单值比对。 */
  deptKey?: string;
}

export interface FieldDef {
  name: string;
  label: string;
  type?: FieldType;
  options?: string[];
  /** 下拉选项的展示中文；未给则按字段名从 ops/labels.ts 自动取中文（提交仍为原码值）。 */
  optionLabels?: Record<string, string>;
  /** 下拉候选改读接口（与 options 互斥，优先取 optionsFrom）；仅对 select/multiselect 生效。 */
  optionsFrom?: OptionsFromDef;
  /**
   * 候选联动：按当前表单其它字段的值算出可选项（如「兼任角色」只列主食用的下属角色）。
   * 仅对 select/multiselect 生效；优先级低于 optionsFrom。选中不在候选内的项由前端就地拦截。
   */
  optionsFor?: (values: Record<string, unknown>) => string[];
  /** optionsFor 值域不符时的自定义中文报错（缺省用通用提示）。 */
  optionsForMessage?: string;
  /** multiselect 最多可选个数（超出前端直接拦，如兼任角色 ≤2）。 */
  maxSelected?: number;
  /** multiselect 清空为空数组时视为「未填写」不提交（用于「留空=不改」类可选覆盖字段）。 */
  skipEmptyArray?: boolean;
  /** 纯前端级联筛选字段（如「先选部门」的部门下拉）：参与渲染与校验，但 buildPayload 不提交给后端。 */
  noSubmit?: boolean;
  /** select 候选 value 统一为字符串时，提交前把选中值转回数值（如 managerUserId / userId / toPersonId）。 */
  valueAsNumber?: boolean;
  required?: boolean;
  placeholder?: string;
  /** type='json' 的结构化录入方式：fields 固定子字段 / kv 键值对 / rows 行式对象数组 / tags 编号标签；缺省 fields。 */
  jsonMode?: 'fields' | 'kv' | 'rows' | 'tags';
  /** type='json' 配合 jsonMode='fields' | 'rows' 使用的中文字段子定义（key 仍为提交给后端的原键名）。 */
  jsonFields?: JsonSubFieldDef[];
  /** 表单下方的一句填写口径（如「仅填 KMS 引用，不填明文密钥」）。 */
  hint?: string;
  defaultValue?: unknown;
  /** 值为空时仍提交 null（用于「撤销/清空」语义，如清空受托确认人）。 */
  emptyAsNull?: boolean;
  /**
   * 确认字段：必须与该字段的值完全一致（如「确认新密码」与「新密码」），且**不提交**到后端。
   * 校验失败时的提示取 sameAsMessage（缺省「两次输入不一致」）。
   */
  sameAs?: string;
  sameAsMessage?: string;
  /**
   * 禁止浏览器 / 密码管理器自动填充（仅 type='password' 生效）：用于「校验当前密码」这类身份验证字段，
   * 必须由本人手动输入，避免已保存的密码被直接带进表单。
   */
  noAutofill?: boolean;
  /**
   * type='file' 的可选接受类型（antd Upload accept）；缺省接受图片与 PDF。
   * 表单值为 `{ name, mime, data }`（data 为 base64，不含 data: 前缀），提交时整体放进请求体同名字段。
   */
  accept?: string;
  /** type='file' 的单文件大小上限（MB，缺省 5）。 */
  maxSizeMB?: number;
  /**
   * 字段级可见白名单：不在表内则该字段**既不渲染也不提交**（缺省=能打开本弹窗即可填）。
   * 与 ActionDef.roles 同口径：system_admin/gm/owner 走全开旁路。用于「受托确认人」这类后端仅授管理员的字段——
   * 若只靠表单预填回传，部门经理改其他字段会吃 403，故须在字段级收窄。
   */
  roles?: string[];
  /** 字段级仅 system_admin 可见可填，**不受全开旁路影响**（对应后端仅授 system_admin 的能力点，如 identity:delegate:manage）。 */
  adminOnly?: boolean;
  /**
   * 只读展示：控件禁用但仍随表单提交（如行内「修改」弹窗里的日期——它是主键，改日期须走删除后重建，故锁死）。
   * 与 `required` 可共存：预填值仍在，校验自然通过。
   */
  readOnly?: boolean;
}

export type HttpMethod = 'POST' | 'PATCH' | 'DELETE';

/** 一个可执行操作 = 按钮 + 弹窗表单 + 真实写接口。 */
export interface ActionDef {
  key: string;
  /** 按钮文字，用动词开头（如「执行背调」「审定」「发送」）。 */
  label: string;
  /** 一句话说明「什么时候该做这个操作」，渲染在按钮旁。 */
  when?: string;
  method?: HttpMethod;
  /** 写接口路径；`:xxx` 占位符按 表单字段 → 行字段 → rowIdKey 顺序取值。 */
  path: string;
  fields?: FieldDef[];
  submitText?: string;
  /**
   * 页面内表单的初值来源（只读 GET）：返回对象里与字段同名的键会预填进表单。
   * 用于「在线判定窗口」这类需先回显当前配置再改的设置项；保存成功后自动重拉回显（不整表清空）。
   * 行操作可用 `:xxx` 行占位符（如 /quotation/draft-preview?inquiryId=:inquiry_id）按行取初值；
   * 行里缺任一占位符所需字段则不查（弹窗保持空表单，不拿空值打接口）。
   */
  defaultsFrom?: string;
  /**
   * 二期功能占位：给出后，页面级按钮点击只提示该文案（如「待二期开发」），
   * **不打开弹窗、不调任何接口**；按钮保持可点，用于明确告知用户该功能尚未开放。
   */
  comingSoon?: string;
  /**
   * 页面级导出：给出后，按钮点击不弹窗、不写库，直接 GET 该只读接口，
   * 接口需返回 `{ filename, text }`，前端把 text 下载为文本文件（如数据库自检报告）。
   */
  exportPath?: string;
  /** 提交成功提示（缺省「{label}已执行」；后端响应体带 message 时优先取后端文案）。 */
  successText?: string;
  /**
   * 提交成功后自动关闭弹窗（并刷新列表），不内嵌展示「执行结果」区块。
   * 缺省 false = 弹窗保留、底部展示只读结果（适合 revise / 会签等需回读结果的写操作）。
   * 适合「取消 / 作废」这类终态、无后续结果要看的操作，避免确认后弹窗仍挂在屏幕上。
   */
  closeOnSuccess?: boolean;
  /**
   * 弹窗内的第二个提交按钮（与主提交共用同一表单）：用于「同一表单、两种结论」的操作，
   * 如改判弹框的「确认改判」与「提交上级审核」。给出后弹窗底部渲染 取消 + 主提交 + 本按钮。
   */
  altSubmit?: {
    /** 按钮文字（动词开头）。 */
    text: string;
    /** 提交时覆盖的表单字段值（如 { to: 'escalate' }）。 */
    overrides?: Record<string, unknown>;
    /** 覆盖写接口路径（缺省同 action.path）。 */
    path?: string;
    /** 提交成功提示（缺省「{label}已执行」）。 */
    successText?: string;
    /** 结果区块标题（缺省同 action.resultTitle）。 */
    resultTitle?: string;
  };
  danger?: boolean;
  /** 提交前在弹窗内展示的确认文案（不可逆/对外动作必填）。 */
  confirm?: string;
  /** 行操作：路径 `:id` 取该行的哪个字段（默认 id）。 */
  rowIdKey?: string;
  /**
   * 弹窗内展示的只读详情 GET 路径（`:xxx` 占位符按行字段/行主键填充）。
   * 用于「改判」这类需要先读原文再下结论的操作：不关弹窗就能看到询盘单详情。
   */
  detailPath?: string;
  /** 详情区块标题（配合 detailPath）。 */
  detailTitle?: string;
  /** 弹窗顶部的「操作对象」摘要行（直接复用列表列定义，含 status/labels 渲染）。 */
  rowLabel?: ColumnDef[];
  /** 行操作：把行字段预填进同名表单字段（如合并时 sourceId=当前行 id）。 */
  rowDefaults?: Record<string, string>;
  /** 这些字段改走 query 参数而非 body（如 /ingest/pull/:channel?sourceId=）。 */
  queryFields?: string[];
  /**
   * 这些表单字段提交时嵌套进 body 的 `config` 对象（渠道专属参数统一入 collection_source.config jsonb）；
   * 其余字段仍按原样平铺到 body 顶层（对应 collection_source 既有列）。仅影响请求体形状，不影响回显。
   */
  configFields?: string[];
  /** 以该字段的值作为整个请求体（用于整体替换型接口，如背调规则映射）。 */
  bodyField?: string;
  resultTitle?: string;
  /**
   * M3-07「确认赢单」表单内嵌赢单门禁校验面板：打开即自动查询当前询盘门禁，
   * 支持只读刷新与「归档当前所选 PI 并校验」（调用 /won/checklist），结果仅作核对展示，不据此禁用主提交。
   */
  wonGateCheck?: boolean;
  /** 可执行该操作的角色白名单；缺省=可见即可操作。system_admin/gm/owner 始终旁路可见（见 OpsPage canRun）。 */
  roles?: string[];
  /**
   * 仅 system_admin 可见可操作，**且不受 full-access 旁路影响**。
   * 用于后端能力点只授 system_admin 的操作（如 ferry:manage：测试摆渡/通道配置/死信重放），
   * 避免 gm/owner 看得到按钮却吃 403。
   */
  adminOnly?: boolean;
  /**
   * 只认 roles 白名单，**不受 full-access（system_admin/gm/owner）旁路影响**；须与 roles 同时给出。
   * 用于后端能力点未授 gm/owner 的操作（如 identity:user:manage：账号改角色 / 启停 / 删除 / 开通），
   * 避免治理层看得到按钮却吃 403。
   */
  noFullAccess?: boolean;
  /** 行级可见谓词：返回 false 则该行不渲染此按钮（用于花名册“仅待添加行显示添加到系统”）。 */
  rowVisible?: (row: Record<string, unknown>) => boolean;
  /**
   * 行级禁用谓词：返回 true 则该行仍渲染按钮但虚化不可点（悬停给 disabledHint）。
   * 用于「已分派线索的改判 / 分派」这类需明示但不可操作的口径；后端仍有同口径硬拦截。
   */
  rowDisabled?: (row: Record<string, unknown>) => boolean;
  /** 按钮虚化时悬停提示（说明为何不可操作）。 */
  disabledHint?: string;
  /**
   * 行内直接执行：渲染无框文字按钮（Button type="link"），点击不弹窗直接调写接口，
   * 按 resultToast 反馈成功/失败并刷新列表。用于「手动拉取」这类无参数即触发动作；
   * 启停切换统一用 label='启/停' + directNoConfirm=true（当前启用点变停用、当前停用点变启用）。
   */
  direct?: boolean;
  /** direct 文字按钮的二次确认文案（缺省「确认执行该操作？」；directNoConfirm=true 时不弹确认）。 */
  confirmText?: string;
  /** direct 文字按钮免二次确认：为 true 时不套 Popconfirm，点击即直接执行（撤销 = 再点一次）。 */
  directNoConfirm?: boolean;
  /** direct 动作：拼到 URL 的 query 参数名 → 取值行字段。 */
  directQuery?: Record<string, string>;
  /** direct 动作：请求体随行取值（如采集计划开关 `{ enabled: false }`）；缺省为空体。 */
  directBody?: (row: Record<string, unknown>) => Record<string, unknown>;
  /** direct 动作成功后据响应体生成提示（row 为操作前的行，可用于判断本次切换方向）；缺省则通用「{label}已执行」。 */
  resultToast?: (data: unknown, row?: Record<string, unknown>) => { type: 'success' | 'error' | 'warning'; text: string };
  /**
   * 行操作跳转：点击不弹窗、不调接口，直接跳到站内另一个页面（二级菜单页），
   * 并带 `focus=<行字段值>` 深链供目标页定位该行。用于「转化漏斗列表 → 各阶段二级页面操作」。
   * 额外给 `act=<目标行操作 key>` 时，目标页会按 focus 定位到该行并自动打开该 key 对应的行操作弹窗
   *（如「报价」跳到报价页并弹开该询盘的「新建报价单」表单）；不给 act 则仅定位不弹窗。
   * `act` 也可命中目标页的「页面级操作」（非行操作）：此时用 `fill` 携带预填值——`fill` 为
   * 「目标表单字段名 → 本行字段名」映射，会拼成 `f_<字段名>` 传给目标页自动开弹窗并预填（如「改派」跳到分派页弹开改派表单并带入询盘编号 / 原归属人）。
   */
  goto?: { path: string; focusKey?: string; act?: string; fill?: Record<string, string> };
  /**
   * 行操作只读弹窗：点击打开详情弹窗（GET path，占位符按行字段填充）。
   * 与列表的 detail / details 同源，区别是排在行操作序列里（顺序可控，如「详情 → 认领 → 退单 → 事件时间轴 → …」）。
   */
  openDetail?: { title: string; path: string };
  /**
   * 自定义行操作弹窗组件键（不走通用 ActionModal/direct）。如展会名片的
   * 'card-pull'：拖拉上传本地图片 → mock 解析提取字段 → 可编辑 → 确认采集 → 成功/失败结果。
   * RowOps 命中时渲染普通按钮，点击回调 onComponent 交由 OpsPage 打开对应组件。
   */
  component?:
    | 'card-pull'
    | 'email-config'
    | 'facebook-config'
    | 'instagram-config'
    | 'linkedin-config'
    | 'whatsapp-config'
    | 'ferry-config'
    | 'gemini-config'
    | 'customs-config'
    | 'risk-gate-item'
    | 'sample-voucher'
    /** M6-09 唯一执行规则定义：按执行点动态渲染结构化触发条件 + 动作枚举的修改弹窗（0072）。 */
    | 'approval-enforcer'
    /** M5-04 其他管理人员（人员直接下拉查自 person 表，部门自动带出、飞书账号选填；登记即开通 signer 账号）。 */
    | 'signer-registry'
    /** M6-09 添加会签（候选取自 M5-04 已登记人员池，不分系统内外）。 */
    | 'countersign-auth'
    /** M7-01 知识条目多媒体附件查看（图片 / 音视频 / 文档预览与下载）。 */
    | 'knowledge-attachment'
    /** M2-03 页面级「手动全量 / 选择渠道」批量拉取：一个组件按 action.key 分 all/select 两模式。 */
    | 'source-pull'
    /** M3-07 专业 PI 与大货单制作工作台：明细行编辑 + 大货要素填写 + 同源纸面预览 + Word/Excel 标准文档下载。 */
    | 'pi-studio'
    /** M3-05 专业外贸报价单工作台：报价单生成与多行明细、同源纸面预览、保存提审与 Word/Excel 下载。 */
    | 'quotation-studio'
    /** M5-03 客户行「联系方式核验」：四态验证状态列表与人工核验登记弹窗（M3-04-11 同组件复用）。 */
    | 'contact-verify';
}

/** 列表搜索栏一个字段：name=query 参数名；text=模糊包含，select=精确（带下拉候选）。 */
export interface ListSearchField {
  name: string;
  label: string;
  kind?: 'text' | 'select';
  options?: string[];
  optionLabels?: Record<string, string>;
}

export interface ColumnDef {
  key: string;
  label: string;
  /** 渲染为状态 Tag（当前进行状态）。 */
  status?: boolean;
  /** 状态值 → 本列专用中文标签（优先于全局字典，避开同名值跨模块歧义）。 */
  labels?: Record<string, string>;
  /**
   * 配色取自同行的另一个字段（如「超时预警」列按等级字段 stage_timeout_level 着色）：
   * 给出后本列按文本渲染，不走码值映射；空值仍渲染为「–」。
   */
  toneKey?: string;
  /** 列宽建议值：固定表格布局下按此分配，总宽恒等于容器宽度（一屏显示全列，不产生横向滚动）。 */
  width?: number;
  /** 已废弃：列内容一律自动分行，不再截断省略号（保留字段仅为兼容既有列表定义）。 */
  ellipsis?: boolean;
}

/** 行详情入口：path 的占位符按行字段取值；rowVisible 缺该行所需字段时（如原始件编号为空）不渲染，避免打开错对象。 */
export interface DetailEntryDef {
  label: string;
  path: string;
  rowVisible?: (row: Record<string, unknown>) => boolean;
}

export interface ListDef {
  title: string;
  note?: string;
  /** GET 列表接口；可含 `:id`（配合 needsId 走按 ID 查询）。 */
  path: string;
  query?: Record<string, string | number>;
  /** 多种模糊查询：列表顶部搜索栏字段（text 走 ILIKE 包含，select 走精确），提交为对应 query 参数名。 */
  search?: ListSearchField[];
  columns: ColumnDef[];
  /** 行内操作（弹窗）。 */
  rowActions?: ActionDef[];
  /** 行「查看详情」弹窗（GET，`:id` 由行主键替换；占位符也可直接写行字段名，如 `:raw_id`）。 */
  detail?: DetailEntryDef;
  /** 额外的行详情入口（同一行可开多个只读弹窗，如「详情」+「事件时间轴」）；与 detail 一起按序渲染。 */
  details?: DetailEntryDef[];
  /** 无列表接口时：输入 ID 后查询单条/单组数据再操作。 */
  needsId?: string;
  /** 行主键字段（默认 id）。 */
  idKey?: string;
  emptyText?: string;
  /** 每页行数（缺省 10）：行数较多的配置/任务列表需调大，避免末行被翻到第 2 页而看不到。 */
  pageSize?: number;
  /**
   * 列表顶部卡片式页签切换（如 M3-02「公海 / 私海」）：选中的 value 作为 query 参数（param）下发给接口，
   * 切换即重查同一列表（列与行操作不变，行级差异由 rowActions 的 rowVisible 按行字段控制）。
   * 初始值取深链 `f_<param>`（如「转化漏斗」行内改派跳过来直接落在私海页签），否则用 default。
   */
  segmented?: { param: string; options: { value: string; label: string }[]; default?: string };
}

/** 只读展示面板（BI 统计、自检报告、门禁状态等非操作型内容）。 */
export interface RawPanelDef {
  title: string;
  note?: string;
  path: string;
  query?: Record<string, string | number>;
  /** 提供则进入「输入 ID 查询」模式。 */
  idLabel?: string;
}

/** 顶部统计方框的单格（从接口返回对象里按 key 取数）。 */
export interface StatCardDef {
  key: string;
  label: string;
  /** 数字色调：danger=有值即红（死信/失败），warn=有值即橙（待处理），ok=有值即绿；缺省中性。 */
  tone?: 'danger' | 'warn' | 'ok';
}

/** 页面顶部统计区：一个只读 GET 接口 → 一排方框数字。 */
export interface StatCardsDef {
  path: string;
  query?: Record<string, string | number>;
  items: StatCardDef[];
}

export interface PageSpec {
  /** 页面级操作（「需要做什么」区块）。 */
  actions?: ActionDef[];
  /**
   * 页面内直接渲染的表单（不出触发按钮、不弹窗）：用于「本人自助」类只有一个表单的页面
   * （如 M10 修改登录名 / 密码修改）——页面即表单，填完直接提交。与 actions 二选一使用。
   */
  forms?: ActionDef[];
  /** 页面内表单横向并排渲染（每列占半宽，窄屏自动折行）；用于两个并列设置表单左右放置。 */
  formsInline?: boolean;
  /**
   * 页面级操作不渲染「需要做什么操作」卡片，只在列表上方留一排按钮（说明文字收进按钮悬停提示）。
   * 用于页面级只剩一个低频兜底动作的页面（如 M2 有效询盘列表只留「漏斗对账修复」）。
   */
  actionsInline?: boolean;
  lists?: ListDef[];
  raw?: RawPanelDef[];
  /** 页面顶部统计方框数（如摆渡任务的 待处理/执行中/成功/失败/死信）。 */
  stats?: StatCardsDef;
  /**
   * 页面口径说明（仅留档，**页面不再渲染**）：功能说明一律走页头浅色文字（菜单 desc），
   * 不要再用蓝框 Alert + 文字重复一遍。需要让用户看到的口径请写进菜单项 desc。
   */
  note?: string;
}

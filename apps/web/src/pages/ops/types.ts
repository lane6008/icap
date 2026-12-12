// 操作型页面规格类型：页面 = 「需要做什么操作」+「列表（仅主要字段 + 当前状态）」+「只读展示面板」。
// 设计纪律：
//  - 页面重心是操作：每个操作按钮都对应一个真实后端写接口，提交走弹窗表单（必要时二次确认）。
//  - 列表只展示主要字段与当前进行状态，细节交给「查看详情」弹窗，避免整屏原始字段。
//  - BI 看板类页面仅展示（raw 面板），不挂操作。

export type FieldType = 'text' | 'textarea' | 'number' | 'select' | 'multiselect' | 'switch' | 'json';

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
  /** 行级过滤：返回 false 的行不进候选。 */
  filter?: (row: Record<string, unknown>) => boolean;
  /** 自定义选项文本（如拼上渠道名）；缺省用 labelKey。 */
  label?: (row: Record<string, unknown>) => string;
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
  /** multiselect 最多可选个数（超出前端直接拦，如兼任角色 ≤2）。 */
  maxSelected?: number;
  required?: boolean;
  placeholder?: string;
  /** 表单下方的一句填写口径（如「仅填 KMS 引用，不填明文密钥」）。 */
  hint?: string;
  defaultValue?: unknown;
  /** 值为空时仍提交 null（用于「撤销/清空」语义，如清空 duty_tag）。 */
  emptyAsNull?: boolean;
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
  /** 可执行该操作的角色白名单；缺省=可见即可操作。system_admin/gm/owner 始终旁路可见（见 OpsPage canRun）。 */
  roles?: string[];
  /**
   * 仅 system_admin 可见可操作，**且不受 full-access 旁路影响**。
   * 用于后端能力点只授 system_admin 的操作（如 ferry:manage：测试摆渡/通道配置/死信重放），
   * 避免 gm/owner 看得到按钮却吃 403。
   */
  adminOnly?: boolean;
  /** 行级可见谓词：返回 false 则该行不渲染此按钮（用于花名册“仅待添加行显示添加到系统”）。 */
  rowVisible?: (row: Record<string, unknown>) => boolean;
  /**
   * 行内直接执行：点击不弹窗，（可选 Popconfirm 确认后）直接调写接口，
   * 按 resultToast 反馈成功/失败并刷新列表。用于「手动拉取」这类无参数即触发动作。
   */
  direct?: boolean;
  /** direct 动作的二次确认文案；给出则用 Popconfirm 包裹按钮。 */
  confirmText?: string;
  /** direct 动作：拼到 URL 的 query 参数名 → 取值行字段。 */
  directQuery?: Record<string, string>;
  /** direct 动作成功后据响应体生成提示；缺省则通用「{label}已执行」。 */
  resultToast?: (data: unknown) => { type: 'success' | 'error' | 'warning'; text: string };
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
    | 'diligence-run';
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
  width?: number;
  ellipsis?: boolean;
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
  /** 行「查看详情」弹窗（GET，`:id` 由行主键替换）。 */
  detail?: { label: string; path: string };
  /** 无列表接口时：输入 ID 后查询单条/单组数据再操作。 */
  needsId?: string;
  /** 行主键字段（默认 id）。 */
  idKey?: string;
  emptyText?: string;
  /** 每页行数（缺省 10）：行数较多的配置/任务列表需调大，避免末行被翻到第 2 页而看不到。 */
  pageSize?: number;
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
  lists?: ListDef[];
  raw?: RawPanelDef[];
  /** 页面顶部统计方框数（如摆渡任务的 待处理/执行中/成功/失败/死信）。 */
  stats?: StatCardsDef;
  /** 页面顶部的一句口径说明（如「该模块规则配置接口尚未开放」）。 */
  note?: string;
}

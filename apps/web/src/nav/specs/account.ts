// M10 账户与安全（本人自助：修改登录名 / 密码修改）+ M9 登录防护与会话 + M11 飞书集成。
// 同一动作只保留一个入口：本人改密在 M10/change-password，管理员/上级重置在 M11/temp-password（飞书私聊直发）；
// 员工本人忘记密码走登录页自助找回（POST /auth/forgot-password），账户与安全菜单不再保留该入口。
import type { ActionDef, ListDef, PageSpec } from '../../pages/ops/types.js';
import { MENU } from '../menu.js';
import { LIST_FEISHU_EVENTS, LIST_USERS, USER_DEPT_OPTIONS, USER_OPTIONS } from './shared.js';

const LINK_ROUTE_PAIRS = MENU.flatMap((m) =>
  m.items.map((i) => ({ value: `/app/${m.key}/${i.key}`, label: `${m.title} · ${i.title}` })),
);
const LINK_ROUTE_OPTS = LINK_ROUTE_PAIRS.map((r) => r.value);
const LINK_ROUTE_LABELS: Record<string, string> = Object.fromEntries(LINK_ROUTE_PAIRS.map((r) => [r.value, r.label]));

const ACT_CHANGE_USERNAME: ActionDef = {
  key: 'change-username',
  label: '修改登录名',
  when: '本人自助修改：需校验当前密码，新登录名在组织内唯一；修改后请用新登录名登录（当前会话不失效）。',
  path: '/auth/change-username',
  fields: [
    {
      name: 'newUsername',
      label: '新登录名',
      required: true,
      placeholder: '如 zhangsan01',
      hint: '3–32 位，仅可含字母、数字、点、下划线与连字符；组织内唯一',
    },
    {
      name: 'currentPassword',
      label: '当前密码',
      type: 'password',
      required: true,
      // 身份验证字段：不接受浏览器 / 密码管理器自动带入，必须本人手动输入
      noAutofill: true,
      placeholder: '请手动输入当前登录密码',
      hint: '为确认是本人操作，请手动输入当前登录密码（系统不会自动带入已保存的密码）',
    },
  ],
  submitText: '确认修改',
  successText: '登录名已修改成功，下次请用新登录名登录（当前会话仍有效）',
};

const ACT_CHANGE_PASSWORD: ActionDef = {
  key: 'change-password',
  label: '修改密码',
  when: '输入旧密码 + 两次新密码；系统按弱口令策略校验并提示风险。修改成功后旧会话全部失效，需用新密码重新登录。',
  path: '/auth/change-password',
  confirm: '修改成功后当前会话立即失效，需用新密码重新登录；系统会经飞书私聊向您本人发送「密码已修改」通知（不含密码明文）。请确认无误后再提交。',
  fields: [
    { name: 'currentPassword', label: '旧密码', type: 'password', required: true },
    {
      name: 'newPassword',
      label: '新密码',
      type: 'password',
      required: true,
      hint: '弱口令提示：至少 6 位；不得命中弱口令字典；不得与临时密码相同；不得复用最近 5 个历史密码。不符合会被拒绝并提示具体风险。',
    },
    {
      name: 'confirmPassword',
      label: '确认新密码',
      type: 'password',
      required: true,
      sameAs: 'newPassword',
      sameAsMessage: '两次输入的新密码不一致',
      hint: '需与「新密码」完全一致',
    },
  ],
  submitText: '确认改密',
  successText: '密码已修改成功，原有会话已全部退出，请用新密码重新登录',
};

const ACT_HEARTBEAT: ActionDef = {
  key: 'heartbeat',
  label: '会话心跳',
  when: '刷新在线状态；仅需会话，无需额外能力',
  path: '/identity/heartbeat',
  closeOnSuccess: true, // 后端只返 {ok:true}：在线状态由列表轮询反映，无需留在弹窗看结果
  submitText: '发送心跳',
};

const ACT_VERIFY_ISSUE: ActionDef = {
  key: 'verify-issue',
  label: '下发验证码',
  when: '敏感操作二次因子验证码下发：待二期开发',
  path: '/feishu/verify/issue',
  // 二期功能：点击只提示，不开弹窗、不调接口（后端端点保留但前端不提供入口）
  comingSoon: '待二期开发',
  fields: [{ name: 'purpose', label: '用途', required: true, placeholder: '如：报价审批' }],
  submitText: '下发',
};

const ACT_VERIFY_VERIFY: ActionDef = {
  key: 'verify-verify',
  label: '校验验证码',
  when: '验证码校验与单次消费：待二期开发',
  path: '/feishu/verify/verify',
  comingSoon: '待二期开发',
  fields: [
    { name: 'purpose', label: '用途', required: true, placeholder: '如：报价审批' },
    { name: 'code', label: '验证码', required: true },
  ],
  submitText: '校验',
};

// 会话空闲超时（无操作退回登录页）与在线判定窗口设置：页面内表单，进页面回显当前值后直接改；
// 后端写接口需 setting:edit（仅 system_admin），故 adminOnly 避免 gm/owner 看到表单却吃 403。
const ACT_SESSION_IDLE_TIMEOUT: ActionDef = {
  key: 'session-idle-timeout',
  label: '退回登录页时间设置（会话空闲超时）',
  when: '超过该时长没有任何页面操作（请求）即会话失效退回登录页；每次操作会自动刷新计时。登录满 12 小时的绝对有效期不变。',
  method: 'PATCH',
  path: '/identity/session-idle-config',
  defaultsFrom: '/identity/session-idle-config',
  adminOnly: true,
  fields: [
    {
      name: 'idleMinutes',
      label: '无操作退回登录页时间（分钟）',
      type: 'number',
      required: true,
      hint: '可填 10~60 的整数分钟，默认 15 分钟。保存后对当前所有在线会话即时生效。',
    },
  ],
  submitText: '保存设置',
  successText: '退回登录页时间已保存，即时生效',
};

const ACT_PRESENCE_TTL: ActionDef = {
  key: 'presence-ttl',
  label: '在线判定窗口设置',
  when: '超过该时长没有活动即判为离线；仅决定人员列表的在线/离线状态灯，不影响登录会话有效期。',
  method: 'PATCH',
  path: '/identity/presence-config',
  defaultsFrom: '/identity/presence-config',
  adminOnly: true,
  fields: [
    {
      name: 'ttlMinutes',
      label: '在线判定窗口（分钟）',
      type: 'number',
      required: true,
      hint: '可填 1~60 的整数分钟，默认 5 分钟。保存后人员列表在线状态按新窗口即时判定。',
    },
  ],
  submitText: '保存设置',
  successText: '在线判定窗口已保存，人员列表在线状态按新窗口判定',
};

const ACT_RESET_PASSWORD: ActionDef = {
  key: 'reset-password',
  label: '重置密码并飞书直发',
  when: '临时密码私聊直发本人，管理员不见明文；重置后旧会话失效',
  path: '/feishu/password/reset',
  danger: true,
  confirm: '重置后该账号旧会话立即失效，且临时密码仅通过飞书私聊发给本人。确认重置？',
  fields: [
    { name: 'userDeptId', label: '所在部门', type: 'select', noSubmit: true, required: true, optionsFrom: USER_DEPT_OPTIONS, placeholder: '请先选择部门' },
    { name: 'userId', label: '选择人员', type: 'select', valueAsNumber: true, required: true, optionsFrom: { ...USER_OPTIONS, deptField: 'userDeptId' }, placeholder: '先选部门，再选要重置密码的人员' },
  ],
  submitText: '重置并直发',
};

const ACT_FEISHU_BIND: ActionDef = {
  key: 'bind',
  label: '绑定 / 解除飞书账号',
  when: '飞书用户标识与 ICAP 账号一一对应；留空即解除绑定',
  path: '/feishu/bind',
  fields: [
    { name: 'userDeptId', label: '所在部门', type: 'select', noSubmit: true, required: true, optionsFrom: USER_DEPT_OPTIONS, placeholder: '请先选择部门' },
    { name: 'userId', label: '选择人员', type: 'select', valueAsNumber: true, required: true, optionsFrom: { ...USER_OPTIONS, deptField: 'userDeptId' }, placeholder: '先选部门，再选人员' },
    { name: 'openId', label: '飞书用户标识', emptyAsNull: true, hint: '留空 = 解除绑定' },
  ],
  submitText: '保存绑定',
};

const ACT_NOTIFY_USER: ActionDef = {
  key: 'notify-user',
  label: '私聊通知',
  when: '仅摘要 + 回链，个人信息不出域；未绑定飞书账号会明确降级',
  path: '/feishu/notify/user',
  fields: [
    { name: 'userDeptId', label: '所在部门', type: 'select', noSubmit: true, required: true, optionsFrom: USER_DEPT_OPTIONS, placeholder: '请先选择部门' },
    { name: 'userId', label: '选择人员', type: 'select', valueAsNumber: true, required: true, optionsFrom: { ...USER_OPTIONS, deptField: 'userDeptId' }, placeholder: '先选部门，再选接收人员' },
    { name: 'title', label: '标题', required: true },
    { name: 'body', label: '正文摘要', type: 'textarea', required: true },
    { name: 'link', label: '跳转页面（可选）', type: 'select', options: LINK_ROUTE_OPTS, optionLabels: LINK_ROUTE_LABELS, placeholder: '请选择通知消息附带的回链页面' },
    { name: 'traceId', label: '链路追踪号（可选）' },
  ],
  submitText: '发送',
};

const ACT_NOTIFY_GROUP: ActionDef = {
  key: 'notify-group',
  label: '群机器人通知',
  when: '仅摘要 + 回链；禁止携带客户明文与个人信息',
  path: '/feishu/notify/group',
  fields: [
    { name: 'webhookUrl', label: '群机器人', required: true },
    { name: 'title', label: '标题', required: true },
    { name: 'body', label: '正文摘要', type: 'textarea', required: true },
    { name: 'link', label: '回链' },
  ],
  submitText: '发送',
};

const ACT_FEISHU_INBOUND: ActionDef = {
  key: 'inbound-event',
  label: '登记入站事件',
  when: '入站事件幂等留痕（一期回流骨架），仅存摘要',
  path: '/feishu/events',
  fields: [
    { name: 'eventId', label: '事件编号' },
    { name: 'messageId', label: '消息编号' },
    { name: 'openId', label: '飞书用户标识' },
    { name: 'text', label: '文本', type: 'textarea' },
  ],
  submitText: '登记',
};

export const M10_SPECS: Record<string, PageSpec> = {
  'M10/username': {
    note: '登录名由本人自助修改：需校验当前密码，新登录名在组织内唯一。忘记密码请在登录页自助找回（临时密码经飞书私聊直发本人）。',
    // 本人自助表单直接放在页面上（不再「按钮 + 弹窗」）：页面即表单，填完直接提交
    forms: [ACT_CHANGE_USERNAME],
  },
  'M10/change-password': {
    note: '修改密码需输入旧密码并两次输入新密码；系统按弱口令策略校验并提示风险。修改成功后旧会话全部失效、需用新密码重新登录，并经飞书私聊向本人发送「密码已修改」通知（不含密码明文）。忘记密码请在登录页自助找回。',
    forms: [ACT_CHANGE_PASSWORD],
  },
};

// ── M9-08 角色化跳转首页：角色 → 登录落地页（可改）─────────────────────────────
// 写接口需 setting:edit（仅 system_admin），故 adminOnly 避免 gm/owner 看到按钮却吃 403；列表本身登录即可看。
const ACT_EDIT_HOME_ROUTE: ActionDef = {
  key: 'edit-home-route',
  label: '修改',
  when: '选择该角色登录成功后跳转的首页；保存后下次登录生效',
  method: 'PATCH',
  path: '/identity/home-routes/:role',
  rowIdKey: 'role',
  adminOnly: true,
  fields: [
    {
      name: 'route',
      label: '跳转首页',
      type: 'select',
      required: true,
      optionsFrom: { path: '/identity/home-routes/options', valueKey: 'route', labelKey: 'label' },
      hint: '请确保该角色有权查看所选页面（菜单可见性在「权限设置」维护）。',
    },
  ],
  rowDefaults: { route: 'route' },
  submitText: '保存',
  closeOnSuccess: true, // 后端只回显刚存的 role→route：本表「跳转首页」列刷新即见，successText 已说明下次登录生效
  successText: '该角色的登录跳转首页已保存，下次登录生效',
};

const LIST_HOME_ROUTES: ListDef = {
  title: '角色 → 登录跳转首页',
  note: '一人多角色（含兼任）时，按 老板 > 总经理 > 系统管理员 > 销售线 > 市场线 的优先级取靠前角色的首页；修改后下次登录生效。',
  path: '/identity/home-routes',
  idKey: 'role',
  columns: [
    { key: 'role', label: '角色', width: 150 },
    { key: 'route_label', label: '跳转首页' },
    { key: 'is_default', label: '来源', width: 120, labels: { true: '系统默认', false: '已自定义' } },
  ],
  rowActions: [ACT_EDIT_HOME_ROUTE],
  pageSize: 10,
};

/** 登录防护相关叶子已归入系统设置（M9）：角色化跳转首页、登录防护与会话。 */
export const M9_ACCOUNT_SPECS: Record<string, PageSpec> = {
  'M9/home-jump': {
    note: '登录成功按角色跳转首页：老板/总经理→经营看板（M4）；系统管理员→系统管理工作台；销售角色→销售工作台；市场/运营角色→市场工作台。多角色（含兼任）按 老板/总经理 > 系统管理员 > 销售线 > 市场线 的优先级取首页；本列表可逐角色改。',
    lists: [LIST_HOME_ROUTES],
  },
  'M9/session': {
    note: '会话生命周期防护：开放在线判定窗口（1~60 分钟，默认 5 分钟）与退回登录页时间（无操作空闲 10~60 分钟，默认 15 分钟）设置，并提供手动会话心跳（刷新在线状态）；敏感操作二次因子验证码（下发 / 校验）待二期开发。',
    forms: [ACT_PRESENCE_TTL, ACT_SESSION_IDLE_TIMEOUT],
    formsInline: true,
    actions: [ACT_HEARTBEAT, ACT_VERIFY_ISSUE, ACT_VERIFY_VERIFY],
  },
};

export const M11_SPECS: Record<string, PageSpec> = {
  'M11/identity': {
    actions: [ACT_FEISHU_BIND],
    lists: [LIST_USERS],
  },
  'M11/notify': {
    actions: [ACT_NOTIFY_USER, ACT_NOTIFY_GROUP, ACT_FEISHU_INBOUND],
    lists: [LIST_FEISHU_EVENTS],
  },
  'M11/temp-password': {
    note: '临时密码仅通过飞书私聊直发本人，管理员与系统日志均不见明文；本页即管理员/上级为他人重置的唯一入口。员工本人忘记密码请在登录页自助找回。',
    actions: [ACT_RESET_PASSWORD],
  },
};

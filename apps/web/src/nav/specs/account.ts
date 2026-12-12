// M9 账户与安全 + M10 飞书集成：改密 / 会话心跳 / 二次因子验证码 / open_id 绑定 / 出站通知 / 临时密码直发。
import type { ActionDef, PageSpec } from '../../pages/ops/types.js';
import { LIST_FEISHU_EVENTS, LIST_USERS } from './shared.js';

const ACT_CHANGE_PASSWORD: ActionDef = {
  key: 'change-password',
  label: '修改密码',
  when: '后端校验弱口令并风险提示；首登未改密前会话仅放行改密',
  path: '/auth/change-password',
  fields: [
    { name: 'currentPassword', label: '当前密码', required: true },
    { name: 'newPassword', label: '新密码', required: true, hint: '弱口令会被拒绝并提示风险' },
  ],
  submitText: '确认改密',
};

const ACT_HEARTBEAT: ActionDef = {
  key: 'heartbeat',
  label: '会话心跳',
  when: '刷新在线状态；仅需会话，无需额外能力',
  path: '/identity/heartbeat',
  submitText: '发送心跳',
};

const ACT_VERIFY_ISSUE: ActionDef = {
  key: 'verify-issue',
  label: '下发验证码',
  when: '敏感操作二次因子；验证码飞书私聊发给本人',
  path: '/feishu/verify/issue',
  fields: [{ name: 'purpose', label: '用途', required: true, placeholder: '如 quotation.approve（报价审批）' }],
  submitText: '下发',
};

const ACT_VERIFY_VERIFY: ActionDef = {
  key: 'verify-verify',
  label: '校验验证码',
  when: '校验通过即单次消费，不可复用',
  path: '/feishu/verify/verify',
  fields: [
    { name: 'purpose', label: '用途', required: true, placeholder: '如 quotation.approve（报价审批）' },
    { name: 'code', label: '验证码', required: true },
  ],
  submitText: '校验',
};

const ACT_RESET_PASSWORD: ActionDef = {
  key: 'reset-password',
  label: '重置密码并飞书直发',
  when: '临时密码私聊直发本人，管理员不见明文；重置后旧会话失效',
  path: '/feishu/password/reset',
  danger: true,
  confirm: '重置后该账号旧会话立即失效，且临时密码仅通过飞书私聊发给本人。确认重置？',
  fields: [{ name: 'userId', label: '用户编号', type: 'number', required: true }],
  submitText: '重置并直发',
};

const ACT_FEISHU_BIND: ActionDef = {
  key: 'bind',
  label: '绑定 / 解除飞书账号',
  when: '飞书用户标识与 ICAP 账号一一对应；留空即解除绑定',
  path: '/feishu/bind',
  fields: [
    { name: 'userId', label: '用户编号', type: 'number', required: true },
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
    { name: 'userId', label: '用户编号', type: 'number', required: true },
    { name: 'title', label: '标题', required: true },
    { name: 'body', label: '正文摘要', type: 'textarea', required: true },
    { name: 'link', label: '回链', placeholder: '如 /app/M3/quotation（报价页）' },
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

export const M9_SPECS: Record<string, PageSpec> = {
  'M9/login': {
    note: '登录本身在登录页完成；此处提供当前会话核验与改密入口。',
    actions: [ACT_CHANGE_PASSWORD],
    raw: [{ title: '当前会话', note: '当前登录账号与角色', path: '/auth/me' }],
  },
  'M9/home-jump': {
    note: '登录成功按角色跳转首页：总经理/老板→经营看板；系统管理员→管理员工作台；销售角色→销售工作台；市场/运营角色→市场工作台。',
    raw: [{ title: '当前用户与角色', note: '读取当前账号角色，据此决定首页跳转', path: '/auth/me' }],
  },
  'M9/password': {
    note: '改密时后端校验弱口令并给出风险提示；此处可直接验证提示是否生效。',
    actions: [ACT_CHANGE_PASSWORD],
  },
  'M9/reset': {
    note: '管理员/主管重置后由飞书私聊直发本人，管理员不见明文；自助找回为二期。',
    actions: [ACT_RESET_PASSWORD],
  },
  'M9/session': {
    actions: [ACT_HEARTBEAT, ACT_VERIFY_ISSUE, ACT_VERIFY_VERIFY],
    raw: [{ title: '当前会话', note: '读取当前会话状态与安全令牌', path: '/auth/me' }],
  },
};

export const M10_SPECS: Record<string, PageSpec> = {
  'M10/identity': {
    actions: [ACT_FEISHU_BIND],
    lists: [LIST_USERS],
  },
  'M10/notify': {
    actions: [ACT_NOTIFY_USER, ACT_NOTIFY_GROUP, ACT_FEISHU_INBOUND],
    lists: [LIST_FEISHU_EVENTS],
  },
  'M10/temp-password': {
    note: '临时密码仅通过飞书私聊直发本人，管理员与系统日志均不见明文。',
    actions: [ACT_RESET_PASSWORD],
  },
};

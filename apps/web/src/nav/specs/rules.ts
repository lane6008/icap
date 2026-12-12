// M6 规则设置：规则配置接口尚未全部开放，凡已开放的写接口一律做成操作弹窗；未开放的用 note 说明口径，不展示演示端点。
import type { ActionDef, ListDef, PageSpec } from '../../pages/ops/types.js';
import {
  ACT_ASSIGN_ROW,
  ACT_CALENDAR_UPSERT,
  ACT_CLAIM_ROW,
  ACT_REASSIGN_ROW,
  ACT_RELEASE_ROW,
  ACT_SLA_DEADLINE,
  AUTHZ,
  INQUIRY_COLUMNS,
  LIST_CALENDAR,
} from './shared.js';

// ── 背调规则（M6-03）─────────────────────────────
const ACT_SAVE_DILIGENCE_RULES: ActionDef = {
  key: 'save-diligence-rules',
  label: '上线分渠道背调规则',
  when: '按渠道配置方案/数据源/红线清单；空表不会静默清空既有规则，仅返回告警',
  path: '/compliance/rules/diligence',
  bodyField: 'rules',
  fields: [
    {
      name: 'rules',
      label: '分渠道规则明细',
      type: 'json',
      required: true,
      hint: '如 {"alibaba":{"plan":"quick","dataSources":["ofac","eu"],"redlineList":"default"}}；方案取 quick（快速背调）/ deep（深度背调）',
    },
  ],
  submitText: '校验并上线',
  resultTitle: '上线结果（含告警）',
};

// ── 分派规则（M6-04）─────────────────────────────
const ACT_ASSIGN_BY_ID: ActionDef = {
  key: 'assign-by-id',
  label: '按询盘编号分派',
  when: '按区域/产品线/语言智能匹配；无可用候选人自动入公海',
  path: '/assign/inquiry/:id',
  fields: [{ name: 'id', label: '询盘编号', type: 'number', required: true }],
  submitText: '执行分派',
};

const ACT_REASSIGN_BY_ID: ActionDef = {
  key: 'reassign-by-id',
  label: '按询盘编号改派',
  when: '主管把询盘改派给指定人员；归属与投影同事务同步',
  path: '/assign/reassign/:id',
  fields: [
    { name: 'id', label: '询盘编号', type: 'number', required: true },
    { name: 'toPersonId', label: '目标人员编号', type: 'number', required: true },
  ],
  submitText: '改派',
};

const ACT_RELEASE_BY_ID: ActionDef = {
  key: 'release-by-id',
  label: '按询盘编号释放回公海',
  path: '/assign/release/:id',
  danger: true,
  confirm: '释放后该询盘回到公海，可被他人认领。确认释放？',
  fields: [{ name: 'id', label: '询盘编号', type: 'number', required: true }],
  submitText: '释放',
};

const LIST_ASSIGNABLE: ListDef = {
  title: '有效询盘（分派 / 改派 / 释放）',
  note: '归属与阶段以行内状态为准',
  path: '/triplegate/inquiries',
  query: { limit: 50 },
  columns: INQUIRY_COLUMNS,
  detail: { label: '事件时间轴', path: '/funnel/events/:id' },
  rowActions: [ACT_ASSIGN_ROW, ACT_REASSIGN_ROW, ACT_RELEASE_ROW],
};

// ── 公私海规则（M6-05）─────────────────────────────
const ACT_RECYCLE_SWEEP: ActionDef = {
  key: 'recycle-sweep',
  label: '执行回收扫描',
  when: '按保护期与超时口径扫描应回收询盘；生产由定时任务触发，此处为手动入口',
  path: '/assign/recycle-sweep',
  submitText: '执行扫描',
  resultTitle: '扫描结果（回收 / 提醒）',
};

const LIST_PUBLIC_SEA: ListDef = {
  title: '公海询盘（可认领）',
  note: '公海询盘队列；认领受负载上限约束，撞单（他人私海）会被拦截',
  path: '/assign/public',
  query: { limit: 50 },
  columns: [
    { key: 'id', label: '询盘编号', width: 80 },
    { key: 'channel', label: '渠道', width: 110 },
    { key: 'level', label: '等级', status: true, width: 80 },
    { key: 'customer_id', label: '客户编号', width: 80 },
    { key: 'sla_due_at', label: '首响截止', width: 150 },
    { key: 'created_at', label: '入库时间', width: 150 },
  ],
  rowActions: [ACT_CLAIM_ROW],
  emptyText: '公海暂无询盘',
};

// ── 发件权限（M6-07）─────────────────────────────
const ACT_SAVE_SEND_POLICY: ActionDef = {
  key: 'save-policy',
  label: '保存动作策略',
  when: '按工具配置放行 / 需确认 / 拒绝；硬规则不可降级',
  path: '/guardrail/policies',
  fields: [
    { name: 'code', label: '策略编码', required: true, placeholder: '如 send.customer.others（向他人客户发件）' },
    { name: 'tool', label: '工具标识', required: true, placeholder: '如 followup.send（跟进发件）' },
    { name: 'decision', label: '决策', type: 'select', options: AUTHZ, required: true },
    { name: 'isHardRule', label: '硬规则（不可降级）', type: 'switch' },
    { name: 'note', label: '说明', type: 'textarea' },
  ],
  submitText: '保存策略',
};

const ACT_SEND_EXCEPTION: ActionDef = {
  key: 'send-exception',
  label: '登记发件白名单例外',
  when: '越归属发件须主管审批并留痕；无例外时阻断私自联系他人客户',
  path: '/followup/exceptions',
  fields: [
    { name: 'customerId', label: '客户编号', type: 'number', required: true },
    { name: 'personId', label: '被授权人编号', type: 'number', required: true },
    { name: 'until', label: '有效期至', placeholder: '2026-12-31' },
    { name: 'reason', label: '理由', type: 'textarea' },
  ],
  submitText: '登记例外',
};

export const M6_SPECS: Record<string, PageSpec> = {
  'M6/diligence-rule': {
    actions: [ACT_SAVE_DILIGENCE_RULES],
    raw: [
      {
        title: '当前已上线规则',
        note: '采集过滤 + 分渠道背调（含是否生效）',
        path: '/compliance/rules',
      },
    ],
  },
  'M6/assign-rule': {
    note: '分派规则（智能匹配与兜底入公海）的参数配置接口尚未开放；本页提供分派 / 改派 / 释放的实际执行入口。',
    actions: [ACT_ASSIGN_BY_ID, ACT_REASSIGN_BY_ID, ACT_RELEASE_BY_ID],
    lists: [LIST_ASSIGNABLE],
  },
  'M6/sea-rule': {
    note: '公私海参数（保护期 / 认领上限 / 回收阈值）配置接口尚未开放；本页提供回收扫描与公海认领入口。',
    actions: [ACT_RECYCLE_SWEEP],
    lists: [LIST_PUBLIC_SEA],
  },
  'M6/sla-rule': {
    note: '阶段超时阈值配置接口尚未开放；SLA 计时的唯一基准是工作日历，可在此试算截止时间并核对日历。',
    actions: [ACT_SLA_DEADLINE],
    lists: [LIST_CALENDAR],
  },
  'M6/send-perm': {
    actions: [ACT_SAVE_SEND_POLICY, ACT_SEND_EXCEPTION],
    raw: [
      {
        title: '生效中的动作策略',
        note: '工具 / 决策 / 是否硬规则',
        path: '/guardrail/policies',
      },
    ],
  },
  'M6/calendar': {
    actions: [ACT_CALENDAR_UPSERT, ACT_SLA_DEADLINE],
    lists: [LIST_CALENDAR],
  },
};

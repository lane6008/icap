// M7 知识库：条目新建/修订 + 证据分级验证工作流 + RAG 检索（承诺类仅引用已验证且未过期）。
import type { ActionDef, ListDef, PageSpec } from '../../pages/ops/types.js';
import { KNOWLEDGE_TYPES } from './shared.js';

const ACT_CREATE_ENTRY: ActionDef = {
  key: 'create-entry',
  label: '新建知识条目',
  when: '新建即为未验证；须提交验证后才可被承诺类话术引用',
  path: '/knowledge/entries',
  fields: [
    { name: 'type', label: '类型', type: 'select', options: KNOWLEDGE_TYPES, required: true },
    { name: 'title', label: '标题', required: true },
    { name: 'lang', label: '语言', placeholder: '语种代码，如 zh / en', defaultValue: 'zh' },
    { name: 'content', label: '正文', type: 'textarea' },
    { name: 'source', label: '来源', placeholder: '如 供应商报价单 2026-12' },
    { name: 'confidence', label: '置信度（0–1）', type: 'number' },
    { name: 'validUntil', label: '有效期至', placeholder: '2027-06-30' },
    { name: 'fields', label: '字段级结构明细（可选）', type: 'json', hint: '如 {"spec":"30ml 玻璃瓶","moq":5000}' },
  ],
  submitText: '创建条目',
};

const ACT_REVISE_ROW: ActionDef = {
  key: 'revise',
  label: '修订',
  when: '修订生成新版本（版本号 +1）；已验证条目变更后须重新提交验证',
  path: '/knowledge/entries/:id',
  method: 'PATCH',
  fields: [
    { name: 'title', label: '标题' },
    { name: 'content', label: '正文', type: 'textarea' },
    { name: 'source', label: '来源' },
    { name: 'validUntil', label: '有效期至', placeholder: '2027-06-30' },
  ],
  submitText: '保存修订',
};

const ACT_VERIFY_ROW: ActionDef = {
  key: 'verify',
  label: '验证',
  when: '提交 / 通过 / 驳回；承诺类仅授权角色可批准，驳回须留理由',
  path: '/knowledge/entries/:id/verify',
  fields: [
    { name: 'action', label: '动作', type: 'select', options: ['submit', 'approve', 'reject'], required: true },
    { name: 'reason', label: '理由（驳回必填）', type: 'textarea' },
  ],
  submitText: '提交验证',
};

const LIST_ENTRIES: ListDef = {
  title: '知识条目',
  note: '只展示主要字段与证据分级；完整内容走「查看条目」弹窗',
  path: '/knowledge/entries',
  columns: [
    { key: 'id', label: '条目编号', width: 80 },
    { key: 'type', label: '类型', status: true, width: 120 },
    { key: 'title', label: '标题', ellipsis: true },
    { key: 'lang', label: '语言', width: 70 },
    { key: 'evidence_tier', label: '证据分级', status: true, width: 100 },
    { key: 'version', label: '版本', width: 70 },
    { key: 'status', label: '状态', status: true, width: 90 },
    { key: 'valid_until', label: '有效期至', width: 120 },
    { key: 'updated_at', label: '更新时间', width: 150 },
  ],
  detail: { label: '查看条目', path: '/knowledge/entries/:id' },
  rowActions: [ACT_REVISE_ROW, ACT_VERIFY_ROW],
  emptyText: '暂无知识条目',
};

const LIST_PENDING: ListDef = {
  title: '待验证队列',
  note: '证据分级为待处理的条目，按提交时间升序',
  path: '/knowledge/entries/pending',
  columns: [
    { key: 'id', label: '条目编号', width: 80 },
    { key: 'type', label: '类型', status: true, width: 120 },
    { key: 'title', label: '标题', ellipsis: true },
    { key: 'evidence_tier', label: '证据分级', status: true, width: 100 },
    { key: 'source', label: '来源', ellipsis: true },
    { key: 'updated_at', label: '提交时间', width: 150 },
  ],
  detail: { label: '查看条目', path: '/knowledge/entries/:id' },
  rowActions: [ACT_VERIFY_ROW],
  emptyText: '没有待验证条目',
};

const LIST_MAINTENANCE: ListDef = {
  title: '时效与版本',
  note: '关注有效期到期与版本链；到期条目不得被承诺类引用',
  path: '/knowledge/entries',
  columns: [
    { key: 'id', label: '条目编号', width: 80 },
    { key: 'title', label: '标题', ellipsis: true },
    { key: 'type', label: '类型', status: true, width: 120 },
    { key: 'evidence_tier', label: '证据分级', status: true, width: 100 },
    { key: 'version', label: '版本', width: 70 },
    { key: 'valid_until', label: '有效期至', width: 120 },
    { key: 'updated_at', label: '更新时间', width: 150 },
  ],
  detail: { label: '查看条目', path: '/knowledge/entries/:id' },
  rowActions: [ACT_REVISE_ROW, ACT_VERIFY_ROW],
};

const ACT_RAG_SEARCH: ActionDef = {
  key: 'rag-search',
  label: '知识检索',
  when: '承诺类检索仅返回已验证且未过期条目；结果附引用溯源',
  path: '/knowledge/search',
  fields: [
    { name: 'query', label: '检索词', required: true },
    { name: 'commitment', label: '承诺类检索（仅已验证）', type: 'switch' },
    { name: 'type', label: '类型', type: 'select', options: KNOWLEDGE_TYPES },
    { name: 'limit', label: '条数', type: 'number', defaultValue: 10 },
  ],
  submitText: '检索',
  resultTitle: '检索结果（含引用溯源）',
};

export const M7_SPECS: Record<string, PageSpec> = {
  'M7/entries': {
    actions: [ACT_CREATE_ENTRY],
    lists: [LIST_ENTRIES],
  },
  'M7/evidence': {
    lists: [LIST_PENDING],
  },
  'M7/rag': {
    note: '检索为只读查询，不落业务库；承诺类话术引用前请确认证据分级为已验证。',
    actions: [ACT_RAG_SEARCH],
  },
  'M7/maintenance': {
    lists: [LIST_MAINTENANCE],
  },
};

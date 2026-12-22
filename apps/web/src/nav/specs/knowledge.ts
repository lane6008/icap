// M7 知识库：条目新建/修订 + 证据分级验证工作流 + RAG 检索（承诺类仅引用已验证且未过期）。
import type { ActionDef, ListDef, PageSpec } from '../../pages/ops/types.js';
import { KNOWLEDGE_TYPES } from './shared.js';

const ACT_CREATE_ENTRY: ActionDef = {
  key: 'create-entry',
  label: '新建知识条目',
  when: '新建即为未验证；须提交验证后才可被承诺类话术引用',
  path: '/knowledge/entries',
  closeOnSuccess: true, // 后端只回 {id, evidenceTier}：新建条目连同证据等级就是列表的一行，刷新即可见，不必留在弹窗
  fields: [
    { name: 'type', label: '类型', type: 'select', options: KNOWLEDGE_TYPES, required: true },
    { name: 'title', label: '标题', required: true },
    {
      name: 'lang',
      label: '语言',
      type: 'select',
      options: ['zh', 'en', 'de', 'es', 'fr', 'ru', 'pt', 'ja'],
      optionLabels: { zh: '中文', en: '英语', de: '德语', es: '西班牙语', fr: '法语', ru: '俄语', pt: '葡萄牙语', ja: '日语' },
      defaultValue: 'zh',
    },
    { name: 'content', label: '正文', type: 'textarea' },
    { name: 'source', label: '来源', placeholder: '如 供应商报价单 2026-12' },
    { name: 'confidence', label: '置信度（0–1）', type: 'number' },
    { name: 'validUntil', label: '有效期至', placeholder: '2027-06-30' },
    { name: 'fields', label: '参数明细（可选）', type: 'json', jsonMode: 'kv', hint: '按「参数名称 + 参数内容」逐项填写，例如参数名称填「容量」、参数内容填「30 毫升」' },
    {
      name: 'attachment',
      label: '多媒体附件',
      type: 'file',
      accept: 'image/*,video/*,audio/*,application/pdf',
      maxSizeMB: 10,
      hint: '可选：上传图片 / 音频 / 视频 / PDF，单个 ≤10MB；随条目一同归档，可在行内「查看附件」预览下载',
    },
  ],
  submitText: '创建条目',
};

// M7-01 行内「查看附件」：只读弹窗（component='knowledge-attachment'），列出本条目附件并按类型预览 / 下载。
const ACT_VIEW_ATTACHMENTS: ActionDef = {
  key: 'view-attachments',
  label: '查看附件',
  when: '查看该条目归档的多媒体附件（图片 / 音视频 / PDF），支持预览与下载',
  path: '/knowledge/entries/:id/attachments/0',
  component: 'knowledge-attachment',
};

const ACT_REVISE_ROW: ActionDef = {
  key: 'revise',
  label: '修订',
  when: '修订生成新版本（版本号 +1）；已验证条目变更后须重新提交验证',
  path: '/knowledge/entries/:id',
  method: 'PATCH',
  closeOnSuccess: true, // 后端只回 {id, version}：新版本号列内可见，保存后直接关窗刷新条目列表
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
  closeOnSuccess: true, // 后端只回 {evidenceTier}：验证后的证据等级就是条目列表的一列，刷新即见最新分级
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
  rowActions: [ACT_VIEW_ATTACHMENTS, ACT_REVISE_ROW, ACT_VERIFY_ROW],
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
  rowActions: [ACT_VIEW_ATTACHMENTS, ACT_REVISE_ROW, ACT_VERIFY_ROW],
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

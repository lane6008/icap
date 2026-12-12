// M5 信息管理：人员主数据（账号/角色/职能标签）+ 客户主数据（导入查重 / 增删改 / 合并仲裁 / 行内 360°）。
import type { ActionDef, ListDef, PageSpec } from '../../pages/ops/types.js';
import { CHANNELS, LEVELS, makeListPersons, makeListUsers } from './shared.js';

const VALUE_TIERS = ['strategic', 'key', 'normal', 'watch'];
const VALUE_TIER_LABELS: Record<string, string> = { strategic: '战略', key: '重点', normal: '常规', watch: '观察' };

const ACT_CREATE_CUSTOMER: ActionDef = {
  key: 'create',
  label: '新增客户',
  when: '手动录入单个客户主数据（批量导入走下方「批量导入客户」）',
  path: '/customer/create',
  roles: ['sales_rep', 'sales_supervisor', 'sales_manager'], // 客户归销售部：全员可新增（后端 customer:import）
  fields: [
    { name: 'companyName', label: '公司名', required: true },
    { name: 'country', label: '国家', placeholder: '如 US / CN' },
    { name: 'region', label: '区域' },
    { name: 'type', label: '客户类型', placeholder: '制造商/贸易商/终端…' },
    { name: 'level', label: '等级', type: 'select', options: LEVELS },
    { name: 'valueTier', label: '价值档', type: 'select', options: VALUE_TIERS, optionLabels: VALUE_TIER_LABELS },
    { name: 'sourceChannel', label: '来源渠道', type: 'select', options: CHANNELS, defaultValue: 'manual' },
    { name: 'website', label: '官网' },
  ],
  submitText: '建档',
};

const ACT_EDIT_CUSTOMER_ROW: ActionDef = {
  key: 'edit',
  label: '修改',
  when: '仅改传入字段（留空=不改）；归属/等级为派生只读不在此改',
  path: '/customer/:id',
  method: 'PATCH',
  roles: ['sales_manager'], // 仅销售部经理可改（后端 customer:merge）
  rowDefaults: { companyName: 'company_name', country: 'country', region: 'region', type: 'type', level: 'level', valueTier: 'value_tier', website: 'website' },
  rowLabel: [
    { key: 'id', label: '客户编号' },
    { key: 'company_name', label: '公司名', ellipsis: true },
  ],
  fields: [
    { name: 'companyName', label: '公司名', required: true },
    { name: 'country', label: '国家' },
    { name: 'region', label: '区域' },
    { name: 'type', label: '客户类型' },
    { name: 'level', label: '等级', type: 'select', options: LEVELS },
    { name: 'valueTier', label: '价值档', type: 'select', options: VALUE_TIERS, optionLabels: VALUE_TIER_LABELS },
    { name: 'website', label: '官网' },
  ],
  submitText: '保存修改',
};

const ACT_DELETE_CUSTOMER_ROW: ActionDef = {
  key: 'delete',
  label: '删除',
  method: 'DELETE',
  path: '/customer/:id',
  roles: ['sales_manager'], // 仅销售部经理可删（后端 customer:merge）
  danger: true,
  confirm: '删除为软删（列表不再展示，已有归属/询盘不受影响）；如需归并到其他客户请用「合并」。确认删除？',
  submitText: '删除',
};

const ACT_IMPORT_CUSTOMERS: ActionDef = {
  key: 'import',
  label: '批量导入客户',
  when: 'Excel/CSV/vCard 解析后统一行结构提交；逐行过查重并返回错误报告',
  path: '/customer/import',
  roles: ['sales_rep', 'sales_supervisor', 'sales_manager'], // 销售部全员可导入（后端 customer:import）
  fields: [
    {
      name: 'rows',
      label: '客户行列表',
      type: 'json',
      required: true,
      hint: '如 [{"companyName":"Acme Glass","email":"buyer@acme.com","country":"US"}]',
    },
    { name: 'sourceChannel', label: '来源渠道', type: 'select', options: CHANNELS, defaultValue: 'manual' },
  ],
  submitText: '导入并查重',
  resultTitle: '导入报告（新增 / 重复 / 无效）',
};

const ACT_MERGE_ROW: ActionDef = {
  key: 'merge',
  label: '合并到其他客户',
  when: '指针式合并（可回滚、不物理删）；询盘与归属同步改指目标客户',
  path: '/customer/merge',
  roles: ['sales_manager'], // 仅销售部经理可合并（后端 customer:merge）
  rowDefaults: { sourceId: 'id' },
  danger: true,
  confirm: '合并后当前客户将并入目标客户，且不再出现在客户列表。确认合并？',
  fields: [
    { name: 'sourceId', label: '被合并客户编号（当前行）', type: 'number', required: true },
    { name: 'targetId', label: '目标客户编号', type: 'number', required: true, hint: '须 ≠ 被合并客户' },
  ],
  submitText: '执行合并',
};

const LIST_CUSTOMERS: ListDef = {
  title: '客户主数据',
  note: '只展示主要字段与等级；完整信息（联系人/归属/询盘/报价/背调/许可）走「360° 数据」弹窗',
  path: '/customer/list',
  query: { limit: 50 },
  search: [
    { name: 'q', label: '公司名（模糊）' },
    { name: 'country', label: '国家（模糊）' },
    { name: 'region', label: '区域（模糊）' },
    { name: 'level', label: '等级', kind: 'select', options: LEVELS },
    { name: 'valueTier', label: '价值档', kind: 'select', options: VALUE_TIERS, optionLabels: VALUE_TIER_LABELS },
    { name: 'sourceChannel', label: '来源', kind: 'select', options: CHANNELS },
  ],
  columns: [
    { key: 'id', label: '客户编号', width: 80 },
    { key: 'company_name', label: '公司名', ellipsis: true },
    { key: 'country', label: '国家', width: 90 },
    { key: 'region', label: '区域', width: 80 },
    { key: 'level', label: '等级', status: true, width: 80 },
    { key: 'value_tier', label: '价值档', status: true, width: 90 },
    { key: 'source_channel', label: '来源', width: 110 },
    { key: 'owner_ref', label: '归属人', width: 90 },
    { key: 'created_at', label: '建档时间', width: 150 },
  ],
  detail: { label: '360° 数据', path: '/customer/:id/detail' },
  rowActions: [ACT_EDIT_CUSTOMER_ROW, ACT_MERGE_ROW, ACT_DELETE_CUSTOMER_ROW],
  emptyText: '暂无客户，可先新增/导入或等待询盘过三道关后自动建档',
};

const STAFF_NOTE =
  '人员基本信息以只读 person 表为唯一来源，本系统不录入也不修改姓名/邮箱/电话；下方“人员列表”仅维护账号、角色、职能标签与启停/删除。未入系统的人员在上方花名册点「添加到系统」。';

export const M5_SPECS: Record<string, PageSpec> = {
  'M5/marketing-staff': {
    note: STAFF_NOTE,
    lists: [makeListPersons('marketing'), makeListUsers('marketing')],
  },
  'M5/sales-staff': {
    note: STAFF_NOTE,
    lists: [makeListPersons('sales'), makeListUsers('sales')],
  },
  'M5/customers': {
    actions: [ACT_CREATE_CUSTOMER, ACT_IMPORT_CUSTOMERS],
    lists: [LIST_CUSTOMERS],
  },
};

// M2 市场询盘：采集入库 → 三道关 → 分级分派 → 台账与数据源。
import type { PageSpec } from '../../pages/ops/types.js';
import {
  ACT_ADVANCE_STAGE,
  ACT_ASSIGN_ROW,
  ACT_DILIGENCE_ROW,
  ACT_MANUAL_INQUIRY,
  ACT_PULL_CHANNEL,
  ACT_RECONCILE,
  ACT_REGISTER_SOURCE,
  INQUIRY_COLUMNS,
  LIST_LEDGER,
  LIST_SOURCES,
} from './shared.js';

export const M2_SPECS: Record<string, PageSpec> = {
  'M2/list': {
    actions: [ACT_MANUAL_INQUIRY, ACT_RECONCILE],
    lists: [
      {
        title: '有效询盘（过三道关后）',
        note: '列表只展示主要字段与当前状态；完整内容走「事件时间轴」与操作弹窗',
        path: '/triplegate/inquiries',
        query: { limit: 50 },
        columns: INQUIRY_COLUMNS,
        detail: { label: '事件时间轴', path: '/funnel/events/:id' },
        rowActions: [ACT_ADVANCE_STAGE, ACT_ASSIGN_ROW, ACT_DILIGENCE_ROW],
      },
    ],
  },
  'M2/create': {
    actions: [ACT_MANUAL_INQUIRY, ACT_PULL_CHANNEL],
    lists: [LIST_LEDGER],
  },
  'M2/ledger': {
    note: '采集台账是原始数据列表（仅追加留痕）：列表只展原始信息主要字段与三道关最终结果，详情看全字段，改判必填原因，不可删除。',
    actions: [ACT_MANUAL_INQUIRY, ACT_PULL_CHANNEL],
    lists: [LIST_LEDGER],
  },
  'M2/sources': {
    actions: [ACT_REGISTER_SOURCE, ACT_PULL_CHANNEL],
    lists: [LIST_SOURCES],
  },
};

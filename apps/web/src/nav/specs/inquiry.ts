// M2 市场询盘：采集入库 → 三道关 → 分级分派 → 台账与数据源。
import type { ActionDef, ColumnDef, ListDef, PageSpec } from '../../pages/ops/types.js';
import { valueLabel } from '../../pages/ops/labels.js';
import {
  ACT_ADJUDICATE_INQUIRY,
  ACT_MANUAL_INQUIRY,
  ACT_PULL_CHANNEL,
  ACT_RECONCILE,
  INQUIRY_COLUMNS,
  LIST_LEDGER,
  LIST_SOURCES,
} from './shared.js';

/**
 * M2-01 列：在通用列的「编号」后插入「主题」（取原始件主题），便于市场部按内容识别线索；
 * 并去掉「分派人」（分派由 Agent 自动匹配，责任人看「归属人」列即可）。
 * 「当前状态」列显示结果值（S2待审核 / S3待分派 / S5已二次跟进 …），「超时预警」列显示阶段名；
 * 这两列按用户要求排在「入库时间」之后、操作列之前（操作列由列表组件追加在全部数据列之后）。
 * 「主题」必须显式给 width：固定布局下未给 width 的列会被其余列挤成 0（文字逐字竖排）。
 */
const M2_BASE_COLUMNS: ColumnDef[] = [
  ...INQUIRY_COLUMNS.slice(0, 1),
  { key: 'subject', label: '主题', width: 200 },
  ...INQUIRY_COLUMNS.slice(1).filter((c) => c.key !== 'assigner'),
];
/** 排在数据列末尾（紧贴操作列之前）的列：当前状态、超时预警。 */
const M2_TAIL_KEYS = ['current_status', 'stage_timeout'];
const M2_INQUIRY_COLUMNS: ColumnDef[] = [
  ...M2_BASE_COLUMNS.filter((c) => !M2_TAIL_KEYS.includes(c.key)),
  ...M2_BASE_COLUMNS.filter((c) => M2_TAIL_KEYS.includes(c.key)),
];

/**
 * M2-04 数据源选择（业务口）：数据源的接入方式、凭据与渠道参数由系统管理员在「系统设置 → 数据源配置」维护；
 * 业务人员在本页只决定「从哪些数据源拉取询盘数据」——是否参与询盘采集 + 自动采集间隔。
 * 写接口走业务口批量 PATCH /ingest/sources/plan（channel:plan），一次可对多个数据源套用同一套设置，
 * 不触碰凭据 / 接入方式 / 区域 / 限流 / 健康度。
 */
const ACT_SELECT_SOURCE: ActionDef = {
  key: 'select-source',
  label: '数据源选择',
  method: 'PATCH',
  path: '/ingest/sources/plan',
  when: '配置由系统管理员在「系统设置 → 数据源配置」维护；本页只决定从哪些数据源拉取询盘数据',
  fields: [
    {
      name: 'ids',
      label: '数据源（可多选）',
      type: 'multiselect',
      required: true,
      optionsFrom: {
        path: '/ingest/sources?scenario=inquiry_collect',
        valueKey: 'id',
        label: (row) =>
          `${String(row.label ?? '')}（${valueLabel('channel_type', row.channel_type)}｜${row.region === 'sg' ? '新加坡前置区' : '广州本地'}｜${row.enabled ? '已启用' : '已停用'}）`,
      },
      hint: '可一次勾选多个数据源，统一套用下方采集设置；只列可参与询盘采集的数据源，背调取证专用源不在此列',
    },
    {
      name: 'enabled',
      label: '参与询盘采集',
      type: 'switch',
      defaultValue: true,
      hint: '开 = 该数据源参与询盘采集（按下方间隔定时自动拉取，也可手动拉取）；关 = 暂停采集',
    },
    {
      name: 'pullIntervalMin',
      label: '自动采集间隔时长（分）',
      type: 'number',
      placeholder: '留空 = 不改',
      hint: '定时自动采集的间隔时长；每个数据源单独设置',
    },
  ],
  submitText: '保存采集选择',
  resultTitle: '数据源采集设置结果',
  // channel:plan 只授市场部经理 / 运营主管（另有系统管理员 / gm / owner），运营专员无此能力 → 不出按钮，避免看得到点不动
  roles: ['marketing_manager', 'ops_supervisor'],
};

/**
 * M2 采集数据源：与 M8-01 同一张列表，但行内不开放「修改配置」与「更新健康度」（配置与健康度属运维口，
 * 由系统管理员在「系统设置 → 数据源配置」维护），只保留手动拉取 / 展会名片采集等运行类操作；
 * 业务口「从哪些数据源拉取」由页面级「数据源选择」决定。
 * 口径：M2 是询盘采集业务口，只列参与「询盘数据采集」的数据源；背调取证专用源（如 Gemini 联网搜索，
 * scenarios 只有 background_check）不参与询盘采集、不在本页出现，其配置仍在 M8 维护、背调选源在 M3。
 */
const M2_LIST_SOURCES: ListDef = {
  ...LIST_SOURCES,
  query: { scenario: 'inquiry_collect' },
  note: '数据源的接入方式、凭据与渠道参数由系统管理员在「系统设置 → 数据源配置」维护；本页供业务人员查看各数据源状态，并决定从哪些数据源拉取询盘数据（页面级「数据源选择」：参与采集开关 + 自动采集间隔）。本页只列参与询盘采集的数据源，背调取证专用源（如 Gemini 联网搜索）不在此列。采集不需人工发起：境外源按所设间隔定时自动摆渡，背调取证在 M3 发起时自动联动；行内「手动拉取」可随时补拉一次',
  rowActions: (LIST_SOURCES.rowActions ?? []).filter((a) => a.label !== '修改配置' && a.label !== '更新健康度'),
};

export const M2_SPECS: Record<string, PageSpec> = {
  'M2/list': {
    actions: [ACT_RECONCILE],
    // 本页页面级只剩「漏斗对账修复」一个低频兜底动作：不占「需要做什么操作」栏，只在列表上方留按钮
    actionsInline: true,
    lists: [
      {
        title: '有效询盘与待审核判断（过三道关后）',
        note: '当前状态列显示结果值（S1已采集 / S2已入库 / S2待审核 / S2审核未通过 / S3已分派 / S3待分派 / S4已背调 / S4待背调 / S4背调未通过 / S5已首响 / S5已二次跟进 / S5已三次跟进 / S5已丢单 / S6已报价 / S7已寄样 / S8已成交 / S8已丢单），超时预警列显示阶段名；审核方式三态：AI判定 / 转人工 / 改判——转人工为待审核状态，由 Agent 在判定不了时自动挂起并落人工判断队列（≤4 工作小时），不需要人工发起；改判为人工判定后的状态（记录审核人）；行操作：详情（原文与三道关结论）/ 改判——转人工（待审核）行的「改判」可操作，其余已分派线索的「改判」按钮虚化不可点（悬停可见原因）；改判弹框内可分别更正三道关结论，自己无法判定时选「提交上级判定」；本页不提供分派操作：分派主链路由 Agent 按销售业务画像（区域 / 产品线 / 语言 / 资深级 / 当前负载）自动匹配，未落到人的线索入公海，由销售部在「销售转化 → 分派与公海」认领 / 改派 / 释放；阶段推进/回退不在本页操作（市场部只维护 S1 入库 / S2 合格，S3 起由销售部在 M3「转化漏斗」推进；阶段投影错乱用页面级「漏斗对账修复」）；背调属销售转化（M3），本页不提供发起入口；手动新增询盘 / 主动拉取渠道的入口在「采集台账」页',
        path: '/triplegate/inquiries',
        // includeReview=1：把「转人工·待审核判断」（status=review）一并列出，否则挂起后该单会从列表消失
        query: { limit: 50, includeReview: 1 },
        columns: M2_INQUIRY_COLUMNS,
        detail: { label: '详情', path: '/ingest/raw/:raw_id', rowVisible: (row) => row.raw_id != null },
        details: [{ label: '事件时间轴', path: '/funnel/events/:id' }],
        rowActions: [ACT_ADJUDICATE_INQUIRY],
      },
    ],
  },
  'M2/ledger': {
    actions: [ACT_MANUAL_INQUIRY, ACT_PULL_CHANNEL],
    lists: [LIST_LEDGER],
  },
  'M2/sources': {
    actions: [ACT_SELECT_SOURCE, ACT_PULL_CHANNEL],
    lists: [M2_LIST_SOURCES],
  },
};

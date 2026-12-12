// M3 销售转化：背调审核 → 跟单草稿审定发送 → 报价审批会签 → 赢单/丢单。
import type { ActionDef, PageSpec } from '../../pages/ops/types.js';
import {
  ACT_ADVANCE_STAGE,
  CHANNELS,
  CONSENT_STATES,
  DRAFT_KINDS,
  INQUIRY_COLUMNS,
  PAYMENT_RISKS,
  STAGES,
} from './shared.js';

const ACT_WON: ActionDef = {
  key: 'won',
  label: '确认赢单',
  when: '凭证齐备后由严格上级确认；自确认会被拒',
  path: '/funnel/event/:id',
  fields: [
    { name: 'toStage', label: '目标阶段', type: 'select', options: ['S8'], required: true, defaultValue: 'S8' },
    { name: 'reason', label: '确认理由', type: 'textarea', required: true },
  ],
  submitText: '确认赢单',
};

const ACT_LOST: ActionDef = {
  key: 'lost',
  label: '标记丢单',
  when: '须填原因；主管复核后可唤醒',
  path: '/funnel/event/:id',
  danger: true,
  fields: [
    { name: 'toStage', label: '目标阶段', type: 'select', options: ['lost'], required: true, defaultValue: 'lost' },
    { name: 'reason', label: '丢单原因', type: 'textarea', required: true },
  ],
  submitText: '标记丢单',
};

export const M3_SPECS: Record<string, PageSpec> = {
  'M3/diligence': {
    actions: [
      {
        key: 'run',
        label: '执行背调',
        when: '先选背调数据源再单次手动发起（背调采集不允许定时自动）；分渠道快调 + 合规筛查，命中红线自动冻结并挂起首响钟',
        path: '/diligence/run',
        component: 'diligence-run',
      },
      {
        key: 'gate',
        label: '触达门校验',
        when: '发件前确认该客户当前是否允许主动触达',
        path: '/diligence/gate',
        fields: [
          { name: 'inquiryId', label: '询盘编号', type: 'number' },
          { name: 'customerId', label: '客户编号', type: 'number' },
        ],
        submitText: '校验',
      },
    ],
    lists: [
      {
        title: '背调可用数据源（已关联「背调采集」场景）',
        note: '只读视图：上面的「执行背调」弹窗内勾选此处列出的源即可取证（「区域」列标明该源在广州本地还是新加坡前置区采集，后者由系统自动下发取证指令并异步回传）。要增减候选源请到 系统设置 → 数据源配置 的业务场景勾选',
        path: '/ingest/sources/scenario/background_check',
        columns: [
          { key: 'id', label: '编号', width: 70 },
          { key: 'label', label: '名称' },
          { key: 'channel_type', label: '渠道', width: 130 },
          { key: 'region', label: '区域', width: 70 },
          { key: 'access_mode', label: '接入方式', width: 100 },
          { key: 'health', label: '健康度', status: true, width: 90 },
          { key: 'enabled', label: '启用', status: true, width: 70, labels: { true: '启用', false: '停用' } },
        ],
        emptyText: '暂无关联背调场景的数据源',
      },
      {
        title: '待人工审核背调报告',
        note: '待背调队列；红线优先排序，红线不得直接批准',
        path: '/diligence/pending',
        columns: [
          { key: 'id', label: '报告编号', width: 80 },
          { key: 'customer_id', label: '客户编号', width: 80 },
          { key: 'inquiry_id', label: '询盘编号', width: 80 },
          { key: 'light', label: '风险灯', status: true, width: 80 },
          { key: 'redline', label: '红线', status: true, width: 70 },
          { key: 'scheme', label: '方案', status: true, width: 80 },
          { key: 'review_status', label: '审核状态', status: true, width: 100 },
          { key: 'coverage', label: '名单覆盖', status: true, width: 100 },
          { key: 'created_at', label: '生成时间', width: 150 },
        ],
        detail: { label: '查看报告', path: '/diligence/:id' },
        rowActions: [
          {
            key: 'review',
            label: '审核确认',
            when: '红线须改判覆盖并留理由；改判无因会被拒',
            path: '/diligence/:id/review',
            fields: [
              { name: 'to', label: '审核结论', type: 'select', options: ['approved', 'overridden'], required: true },
              { name: 'reason', label: '理由（改判必填）', type: 'textarea' },
            ],
            submitText: '提交审核',
          },
        ],
      },
    ],
  },

  'M3/followup': {
    actions: [
      {
        key: 'draft',
        label: '生成首响/跟进草稿',
        when: 'AI 生成草稿落待审；承诺类仅引用已验证知识，否则自动降级为信息类',
        path: '/followup/drafts',
        fields: [
          { name: 'inquiryId', label: '询盘编号', type: 'number', required: true },
          { name: 'kind', label: '类型', type: 'select', options: DRAFT_KINDS },
          { name: 'channel', label: '通道', type: 'select', options: CHANNELS },
          { name: 'lang', label: '语言', placeholder: '语种代码，如 en / zh' },
          { name: 'subject', label: '主题' },
          { name: 'body', label: '正文（留空由模板生成）', type: 'textarea' },
        ],
        submitText: '生成草稿',
      },
      {
        key: 'receipt',
        label: '发送自动回执',
        when: '即时发送、不经人工审定，且不计入首响',
        path: '/followup/receipts',
        fields: [
          { name: 'inquiryId', label: '询盘编号', type: 'number', required: true },
          { name: 'channel', label: '通道', type: 'select', options: CHANNELS },
          { name: 'body', label: '回执正文', type: 'textarea' },
        ],
        submitText: '发送回执',
      },
      {
        key: 'consent',
        label: '登记通道许可',
        when: '无许可或已撤回的通道不得发送',
        path: '/followup/consent',
        fields: [
          { name: 'customerId', label: '客户编号', type: 'number' },
          { name: 'contactId', label: '联系人编号', type: 'number' },
          { name: 'channel', label: '通道', type: 'select', options: CHANNELS, required: true },
          { name: 'state', label: '许可状态', type: 'select', options: CONSENT_STATES, required: true },
          { name: 'source', label: '来源' },
          { name: 'evidence', label: '证据' },
        ],
        submitText: '登记',
      },
      {
        key: 'exception',
        label: '登记发件白名单例外',
        when: '越归属发件须主管审批并留痕',
        path: '/followup/exceptions',
        fields: [
          { name: 'customerId', label: '客户编号', type: 'number', required: true },
          { name: 'personId', label: '被授权人编号', type: 'number', required: true },
          { name: 'until', label: '有效期至', placeholder: '2026-12-31' },
          { name: 'reason', label: '理由', type: 'textarea' },
        ],
        submitText: '登记例外',
      },
    ],
    lists: [
      {
        title: '待审定草稿',
        note: '待审草稿队列；承诺类须销售主管及以上审定',
        path: '/followup/drafts/pending',
        columns: [
          { key: 'id', label: '草稿编号', width: 80 },
          { key: 'inquiry_id', label: '询盘编号', width: 80 },
          { key: 'channel', label: '通道', width: 110 },
          { key: 'kind', label: '类型', status: true, width: 120 },
          { key: 'tier', label: '承诺级别', status: true, width: 90 },
          { key: 'created_at', label: '生成时间', width: 150 },
        ],
        detail: { label: '查看草稿', path: '/followup/drafts/:id' },
        rowActions: [
          {
            key: 'review',
            label: '审定',
            when: '承诺类须主管及以上；驳回/作废须理由',
            path: '/followup/drafts/:id/review',
            fields: [
              { name: 'to', label: '审定结论', type: 'select', options: ['approved', 'rejected', 'voided'], required: true },
              { name: 'reason', label: '理由（驳回/作废必填）', type: 'textarea' },
            ],
            submitText: '提交审定',
          },
          {
            key: 'send',
            label: '发送',
            when: '执行前 100% 门控：背调放行 + 归属授权 + 通道合规',
            path: '/followup/drafts/:id/send',
            danger: true,
            confirm: '发送将真实触达客户且不可撤回。确认发送？',
            submitText: '确认发送',
          },
        ],
      },
    ],
  },

  'M3/quotation': {
    actions: [
      {
        key: 'create',
        label: '新建报价单',
        when: '缺成本项时报价不出现任何数字；含税/大额/高风险自动升审批档',
        path: '/quotation',
        fields: [
          { name: 'inquiryId', label: '询盘编号', type: 'number', required: true },
          { name: 'elements', label: '报价要素明细', type: 'json', required: true, hint: '15 项要素，缺项禁止提审；如 {"product":"玻璃化妆品瓶 30ml","qty":5000,"incoterm":"FOB"}' },
          { name: 'currency', label: '币种', defaultValue: 'USD' },
          { name: 'amountUsd', label: '金额（美元）', type: 'number' },
          { name: 'discountRate', label: '折扣率（0–1）', type: 'number' },
          { name: 'paymentRisk', label: '付款风险', type: 'select', options: PAYMENT_RISKS },
        ],
        submitText: '创建草稿',
      },
      {
        key: 'decide',
        label: '会签决定',
        when: '财务/法务/技术职能会签节点；否决则整单驳回',
        path: '/quotation/nodes/:id/decide',
        fields: [
          { name: 'id', label: '会签节点编号', type: 'number', required: true },
          { name: 'to', label: '决定', type: 'select', options: ['approved', 'rejected'], required: true },
          { name: 'reason', label: '理由', type: 'textarea' },
        ],
        submitText: '提交决定',
      },
    ],
    lists: [
      {
        title: '报价单（按编号查询后操作）',
        note: '报价无列表接口：输入报价单编号查询，再执行提交 / 批准 / 驳回 / 修订',
        path: '/quotation/:id',
        needsId: '报价单编号',
        columns: [],
        detail: { label: '成本链（脱敏）', path: '/quotation/:id/cost' },
        rowActions: [
          {
            key: 'submit',
            label: '提交审批',
            when: '缺要素禁止提审；自决档自动生成已批记录',
            path: '/quotation/:id/submit',
            submitText: '提交',
          },
          { key: 'approve', label: '批准', when: '非自决须严格上级；同级/自确认会被拒', path: '/quotation/:id/approve', submitText: '批准' },
          {
            key: 'reject',
            label: '驳回',
            when: '驳回回草稿，须填理由',
            path: '/quotation/:id/reject',
            danger: true,
            fields: [{ name: 'reason', label: '驳回理由', type: 'textarea', required: true }],
            submitText: '驳回',
          },
          {
            key: 'revise',
            label: '另起新版本',
            when: '已批准版本不可覆盖，另起新版本（版本号 +1）',
            path: '/quotation/:id/revise',
            fields: [
              { name: 'elements', label: '要素明细', type: 'json' },
              { name: 'amountUsd', label: '金额（美元）', type: 'number' },
              { name: 'discountRate', label: '折扣率（0–1）', type: 'number' },
            ],
            submitText: '生成新版本',
          },
        ],
      },
    ],
  },

  'M3/won': {
    actions: [
      {
        key: 'checklist',
        label: '赢单门禁校验',
        when: '核对报价已批、背调已放行等凭证齐备情况',
        path: '/toolbox/won-checklist',
        fields: [{ name: 'inquiryId', label: '询盘编号', type: 'number', required: true }],
        submitText: '校验',
      },
      {
        key: 'won',
        label: '确认赢单（按询盘编号）',
        when: '凭证齐备后由严格上级确认',
        path: '/funnel/event/:inquiryId',
        fields: [
          { name: 'inquiryId', label: '询盘编号', type: 'number', required: true },
          { name: 'toStage', label: '目标阶段', type: 'select', options: ['S8'], required: true, defaultValue: 'S8' },
          { name: 'reason', label: '确认理由', type: 'textarea', required: true },
        ],
        submitText: '确认赢单',
      },
      {
        key: 'lost',
        label: '标记丢单（按询盘编号）',
        when: '须填原因，主管复核后可唤醒',
        path: '/funnel/event/:inquiryId',
        danger: true,
        fields: [
          { name: 'inquiryId', label: '询盘编号', type: 'number', required: true },
          { name: 'toStage', label: '目标阶段', type: 'select', options: ['lost'], required: true, defaultValue: 'lost' },
          { name: 'reason', label: '丢单原因', type: 'textarea', required: true },
        ],
        submitText: '标记丢单',
      },
    ],
    lists: [
      {
        title: '有效询盘（按阶段操作）',
        note: '赢单 / 丢单均通过漏斗事件提交，阶段不可直写',
        path: '/triplegate/inquiries',
        query: { limit: 50 },
        columns: INQUIRY_COLUMNS,
        detail: { label: '事件时间轴', path: '/funnel/events/:id' },
        rowActions: [ACT_WON, ACT_LOST, ACT_ADVANCE_STAGE],
      },
    ],
  },
};

export { STAGES };

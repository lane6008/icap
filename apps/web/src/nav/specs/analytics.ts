// M4 BI 看板：funnel / operations / sales / overview 四页已改由 FeaturePage 的 `render: 'bi-*'` 分支接管（图表化组件），
//   此处不再声明 raw 面板。唯一保留声明式规格的是 M4/advisory（M4-06 人机协同操作页，非纯统计看板）。
import type { PageSpec } from '../../pages/ops/types.js';

export const M4_SPECS: Record<string, PageSpec> = {
  'M4/advisory': {
    note: '经营预警智能体面向公司管理层，按规则扫描全公司口径的营收与赢单趋势、毛利与折扣健康度、渠道产出与 ROI、客户集中度与流失，每张卡附指标值/阈值/来源。经营级卡为趋势与结构预警，采纳仅确认知悉并留痕，不针对单个询盘执行业务动作；询盘/人员级的首响超时、阶段超时、负载失衡建议已迁入 M1 工作台面板。',
    actions: [
      {
        key: 'advisory-generate',
        label: '立即扫描生成建议卡',
        when: '发现异常趋势时手动触发一轮全量规则扫描；同对象同类已有未决卡会自动去重',
        method: 'POST',
        path: '/advisory/generate',
        confirm: '仅扫描生成建议卡，不会对业务数据做任何写操作；采纳需逐卡人工确认。',
        submitText: '开始扫描',
        resultTitle: '扫描结果',
      },
    ],
    lists: [
      {
        title: '经营预警建议卡',
        note: '待确认优先、置信度降序；面向公司管理层的经营问题预警，点「采纳」仅确认知悉并留痕',
        path: '/advisory',
        query: { audience: 'management' },
        columns: [
          { key: 'id', label: '编号', width: 64 },
          { key: 'kind', label: '预警类型', width: 132, labels: { revenue_trend: '营收与赢单趋势', margin_health: '毛利与折扣健康度', channel_roi: '渠道产出与ROI', customer_concentration: '客户集中度与流失' } },
          { key: 'ref_label', label: '对象', width: 200, ellipsis: true },
          { key: 'title', label: '预警标题', ellipsis: true },
          { key: 'suggested_action', label: '建议动作', width: 96 },
          { key: 'confidence', label: '置信度', width: 72 },
          { key: 'status', label: '状态', status: true, width: 84, labels: { pending: '待确认', adopted: '已采纳', dismissed: '已忽略' } },
          { key: 'decided_by_name', label: '决策人', width: 84 },
          { key: 'decided_at', label: '决策时间', width: 150 },
        ],
        rowActions: [
          {
            key: 'advisory-adopt',
            label: '确认采纳',
            when: '仅在建议卡状态为待确认时可用；采纳后立即真实执行',
            method: 'POST',
            path: '/advisory/:id/adopt',
            fields: [
              { name: 'note', label: '采纳备注（选填）', type: 'textarea', placeholder: '一句话说明采纳依据，随卡留痕' },
            ],
            confirm: '经营级卡为全公司趋势/结构预警，采纳仅确认知悉并留痕（不针对单个询盘改派/回收/入队）。如需落地评审，请在对应 BI / 规则页推进。此操作留痕不可撤，请确认证据充分。',
            submitText: '确认采纳并留痕',
            detailPath: '/advisory?status=pending&audience=management&limit=200',
            detailTitle: '待确认建议卡证据参考',
          },
          {
            key: 'advisory-dismiss',
            label: '忽略',
            danger: true,
            method: 'POST',
            path: '/advisory/:id/dismiss',
            closeOnSuccess: true, // 后端只返 {id, status:'dismissed'}：忽略后卡片从待确认列表消失即可，无结果可回读
            fields: [
              { name: 'reason', label: '忽略理由', type: 'textarea', required: true, placeholder: '为什么不采纳（如：客户在休假、数据口径临时异常），作为智能体优化样本留痕' },
            ],
            confirm: '忽略不会执行任何动作，但会永久留痕；理由将用于预警规则优化。',
            submitText: '确认忽略',
          },
        ],
      },
    ],
  },
};

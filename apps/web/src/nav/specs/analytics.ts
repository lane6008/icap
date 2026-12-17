// M4 BI 看板：funnel / operations / sales / overview 四页已改由 FeaturePage 的 `render: 'bi-*'` 分支接管（图表化组件），
//   此处不再声明 raw 面板。唯一保留声明式规格的是 M4/advisory（M4-05 人机协同操作页，非纯统计看板）。
import type { PageSpec } from '../../pages/ops/types.js';

export const M4_SPECS: Record<string, PageSpec> = {
  'M4/advisory': {
    note: '预警智能体按规则扫描生成建议卡（首响超时/阶段超时/负载失衡/赢单率异常/渠道质量），每张卡附证据与来源。未确认采纳不产生任何业务动作；采纳/忽略均留痕可追。',
    actions: [
      {
        key: 'advisory-generate',
        label: '立即扫描生成建议卡',
        when: '发现异常趋势时手动触发一轮全量规则扫描；同对象同类已有未决卡会自动去重',
        method: 'POST',
        path: '/advisory/generate',
        confirm: '仅扫描生成建议卡，不会对询盘做任何改派/回收/入队操作；采纳需逐卡人工确认。',
        submitText: '开始扫描',
        resultTitle: '扫描结果',
      },
    ],
    lists: [
      {
        title: '建议卡列表',
        note: '待确认优先、置信度降序；点「采纳」才执行对应动作，点「忽略」必须填理由',
        path: '/advisory',
        columns: [
          { key: 'id', label: '编号', width: 64 },
          { key: 'kind', label: '预警类型', width: 108, labels: { sla_breach: '首响超时', stage_stall: '阶段超时', load_imbalance: '负载失衡', win_rate_drop: '赢单率异常', channel_quality: '渠道质量下滑' } },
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
            confirm: '采纳后系统立即执行对应业务动作：改派/回收直接变更询盘归属（走分派权威链路并写审计）；催跟进/规则评审/价格评审则生成人工队列任务。此操作留痕不可撤，请确认证据充分。',
            submitText: '确认采纳并执行',
            detailPath: '/advisory?status=pending&limit=200',
            detailTitle: '待确认建议卡证据参考',
          },
          {
            key: 'advisory-dismiss',
            label: '忽略',
            danger: true,
            method: 'POST',
            path: '/advisory/:id/dismiss',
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

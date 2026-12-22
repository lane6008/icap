// M1 工作台「智能预警建议」面板（原 M4-06 询盘/人员级运营建议迁入 M1）。
// 只读消费 /advisory?audience=workbench 的待确认建议卡（首响超时 / 阶段超时 / 负载失衡），
// 采纳/忽略沿用 M4-06 后端端点（advisory:decide）；采纳即真实执行改派 / 回收 / 入队并刷新工作台。
// 无 advisory:view 角色（如销售专员）不发请求、不渲染本面板；无 advisory:decide 角色只见卡不显按钮。
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Input, Modal, Popconfirm, Space, Table, Tag, Typography, message } from 'antd';
import { apiGet, apiPost } from '../api.js';
import { errText } from '../pages/ops/cells.js';
import { valueLabel } from '../pages/ops/labels.js';

interface AdvisoryCard {
  id: number;
  kind: string;
  ref_label: string;
  title: string;
  suggested_action: string;
  confidence: string | number;
}

const KIND_CN: Record<string, string> = {
  sla_breach: '首响超时',
  stage_stall: '阶段超时',
  load_imbalance: '负载失衡',
};

export function AdvisoryPanel({ canDecide }: { canDecide: boolean }): React.ReactElement | null {
  const queryClient = useQueryClient();
  const [dismissCtx, setDismissCtx] = useState<{ id: number; title: string } | null>(null);
  const [reason, setReason] = useState('');

  const q = useQuery({
    queryKey: ['workbench-advisory'],
    queryFn: () => apiGet<AdvisoryCard[]>('/advisory?status=pending&audience=workbench&limit=50'),
    retry: false,
  });

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['workbench-advisory'] });
    void queryClient.invalidateQueries({ queryKey: ['workbench'] });
  };

  const adopt = useMutation({
    mutationFn: (id: number) => apiPost(`/advisory/${id}/adopt`, {}),
    onSuccess: () => {
      message.success('已采纳并执行对应动作');
      refresh();
    },
    onError: (e: unknown) => message.error(errText(e)),
  });
  const dismiss = useMutation({
    mutationFn: (input: { id: number; reason: string }) => apiPost(`/advisory/${input.id}/dismiss`, { reason: input.reason }),
    onSuccess: () => {
      message.success('已忽略并留痕');
      setDismissCtx(null);
      setReason('');
      refresh();
    },
    onError: (e: unknown) => message.error(errText(e)),
  });

  // 无权查看（后端 403）或无数据：一线岗不渲染本面板，避免空壳与越权探测。
  if (q.isError) return null;
  const rows = Array.isArray(q.data) ? q.data : [];

  return (
    <Card
      className="wb-panel"
      size="small"
      title="智能预警建议（待确认）"
      loading={q.isLoading}
      extra={<Typography.Text type="secondary">首响 / 阶段 / 负载异常 · 采纳才执行</Typography.Text>}
    >
      {rows.length === 0 ? (
        <Alert type="success" showIcon message="暂无待确认的运营预警" />
      ) : (
        <Table<AdvisoryCard>
          size="small"
          rowKey="id"
          dataSource={rows}
          pagination={false}
          scroll={{ y: 260 }}
          columns={[
            { title: '类型', dataIndex: 'kind', width: 96, render: (v: string) => KIND_CN[v] ?? valueLabel('kind', v) },
            { title: '对象', dataIndex: 'ref_label', width: 180, ellipsis: true },
            { title: '预警标题', dataIndex: 'title' },
            { title: '建议动作', dataIndex: 'suggested_action', width: 96, render: (v: string) => valueLabel('suggested_action', v) },
            {
              title: '置信度',
              dataIndex: 'confidence',
              width: 80,
              render: (v: string | number) => {
                const n = Number(v);
                return Number.isFinite(n) ? <Tag>{Math.round(n * 100)}%</Tag> : '—';
              },
            },
            ...(canDecide
              ? [
                  {
                    title: '操作',
                    key: '__op',
                    width: 140,
                    render: (_: unknown, r: AdvisoryCard) => (
                      <Space size={0}>
                        <Popconfirm
                          title="采纳并执行"
                          description="采纳后立即执行对应动作（改派 / 回收 / 生成人工队列任务），此操作留痕不可撤。确认？"
                          okText="采纳"
                          cancelText="取消"
                          onConfirm={() => adopt.mutate(r.id)}
                        >
                          <Button type="link" size="small" loading={adopt.isPending}>
                            采纳
                          </Button>
                        </Popconfirm>
                        <Button
                          type="link"
                          size="small"
                          danger
                          onClick={() => {
                            setDismissCtx({ id: r.id, title: r.title });
                            setReason('');
                          }}
                        >
                          忽略
                        </Button>
                      </Space>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}
      <Modal
        open={dismissCtx != null}
        title="忽略建议（须填理由）"
        okText="确认忽略"
        okButtonProps={{ danger: true, disabled: reason.trim().length === 0 }}
        onCancel={() => setDismissCtx(null)}
        onOk={() => {
          if (dismissCtx) dismiss.mutate({ id: dismissCtx.id, reason: reason.trim() });
        }}
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          {dismissCtx?.title}
        </Typography.Paragraph>
        <Typography.Paragraph style={{ margin: '8px 0 4px' }}>忽略理由（用于预警规则优化样本，留痕不可撤）</Typography.Paragraph>
        <Input.TextArea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          placeholder="例：客户在休假、数据口径临时异常"
        />
      </Modal>
    </Card>
  );
}

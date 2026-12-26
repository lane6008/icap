import { useState } from 'react';
import { Button, Card, Empty, Form, Input, Modal, Space, Table, Tag, Typography, message } from 'antd';
import { DEMO_PERSON_ROSTER, APPROVAL_KIND_LABELS, APPROVAL_NODE_STATUS_LABELS, APPROVAL_STATUS_LABELS, labelOf } from '../labels.js';
import { useSopDemoStore } from '../store.js';
import type { ApprovalItemDemo } from '../types.js';
import { DeptPersonSelect, DemoModal } from './Common.js';

export function ApprovalCenterPanel({ readOnly }: { readOnly?: boolean }) {
  const approvals = useSopDemoStore((s) => s.approvals);
  const activeApproverKey = useSopDemoStore((s) => s.activeApproverKey);
  const setActiveApproverKey = useSopDemoStore((s) => s.setActiveApproverKey);
  const decideApprovalNode = useSopDemoStore((s) => s.decideApprovalNode);
  const [rejectTarget, setRejectTarget] = useState<{ itemId: string; personKey: string } | null>(null);
  const [opinion, setOpinion] = useState('');
  const [detailItem, setDetailItem] = useState<ApprovalItemDemo | null>(null);

  const handleDecide = (item: ApprovalItemDemo, decision: 'approved' | 'rejected'): void => {
    if (decision === 'rejected') {
      setRejectTarget({ itemId: item.id, personKey: activeApproverKey });
      setOpinion('');
      return;
    }
    const res = decideApprovalNode(item.id, activeApproverKey, decision, '同意（演示签核）');
    if (res.ok) message.success(res.message);
    else message.warning(res.message);
  };

  const columns = [
    { title: '演示事项', dataIndex: 'kind', width: 150, render: (v: string) => labelOf(APPROVAL_KIND_LABELS, v) },
    { title: '标题与内容摘要', dataIndex: 'title', render: (_: unknown, r: ApprovalItemDemo) => (
      <div>
        <div style={{ fontWeight: 600 }}>{r.title}</div>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.summary}</Typography.Text>
      </div>
    ) },
    { title: '提交人', dataIndex: 'submitterName', width: 150 },
    { title: '整体状态', dataIndex: 'status', width: 110, render: (v: string) => {
      const color = v === 'approved' ? 'green' : v === 'rejected' ? 'red' : 'orange';
      return <Tag color={color}>{labelOf(APPROVAL_STATUS_LABELS, v)}</Tag>;
    } },
    {
      title: '节点进度',
      key: 'nodes',
      width: 220,
      render: (_: unknown, r: ApprovalItemDemo) => (
        <Space wrap size={[4, 4]}>
          {r.nodes.map((n) => (
            <Tag key={n.key} color={n.status === 'approved' ? 'green' : n.status === 'rejected' ? 'red' : 'default'}>
              {n.roleLabel}·{labelOf(APPROVAL_NODE_STATUS_LABELS, n.status)}
            </Tag>
          ))}
        </Space>
      ),
    },
    {
      title: '操作',
      key: 'ops',
      width: 190,
      render: (_: unknown, r: ApprovalItemDemo) => {
        const selfAudit = r.submitterKey === activeApproverKey;
        const myNode = r.nodes.find((n) => n.key === activeApproverKey);
        const disabledReason = r.status !== 'pending'
          ? ''
          : selfAudit
            ? '禁自审：当前身份为提交人本人'
            : !myNode
              ? `当前身份不在本单节点中（需切换到节点职能）`
              : myNode.status !== 'pending'
                ? '您负责的节点已处理'
                : '';
        return (
          <Space wrap>
            <Button type="link" size="small" onClick={() => setDetailItem(r)}>详情</Button>
            {!readOnly && r.status === 'pending' ? (
              <>
                <Button type="link" size="small" disabled={Boolean(disabledReason)} title={disabledReason} onClick={() => handleDecide(r, 'approved')}>放行</Button>
                <Button type="link" size="small" danger disabled={Boolean(disabledReason)} title={disabledReason} onClick={() => handleDecide(r, 'rejected')}>否决</Button>
              </>
            ) : null}
          </Space>
        );
      },
    },
  ];

  return (
    <div>
      <Card size="small" style={{ marginBottom: 12, background: '#fafafa' }}>
        <Space wrap align="center">
          <Typography.Text strong>当前演示审批身份：</Typography.Text>
          <DeptPersonSelect value={activeApproverKey} onChange={setActiveApproverKey} />
          {!readOnly ? (
            <Button size="small" onClick={() => {
              const nextItem = approvals.find((it) => it.status === 'pending' && it.nodes.some((n) => n.status === 'pending' && n.key !== activeApproverKey && n.key !== it.submitterKey));
              const nextNode = nextItem?.nodes.find((n) => n.status === 'pending' && n.key !== activeApproverKey && n.key !== nextItem.submitterKey);
              if (nextNode) {
                setActiveApproverKey(nextNode.key);
                message.success(`已切换演示审批身份为：${nextNode.signerName}，可直接审批「${nextItem?.title ?? ''}」`);
              } else {
                message.warning('当前没有需要其他身份处理的待签节点');
              }
            }}>切换下一待签人</Button>
          ) : null}
          {(() => {
            const p = DEMO_PERSON_ROSTER.find((x) => x.key === activeApproverKey);
            return p ? <Typography.Text type="secondary">（{p.dept} · {p.roleLabel}）</Typography.Text> : null;
          })()}
        </Space>
        <div>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            切换上方部门与人员即可免重登模拟不同审批人；点「放行 / 否决」时若与提交人相同或在非本人节点，按钮已自动禁用并提示原因。
          </Typography.Text>
        </div>
      </Card>
      <Table<ApprovalItemDemo>
        rowKey="id"
        size="small"
        columns={columns}
        dataSource={approvals}
        pagination={{ pageSize: 8, hideOnSinglePage: true }}
        locale={{ emptyText: <Empty description="暂无演示审批单。可在报价、寄样、PI 或背调演示区提交审批。" /> }}
      />

      <DemoModal title={detailItem?.title ?? '演示审批详情'} open={Boolean(detailItem)} onClose={() => setDetailItem(null)} width={860}>
        {detailItem ? (
          <div>
            <Typography.Paragraph><strong>业务背景：</strong>{detailItem.caseLabel}</Typography.Paragraph>
            <Typography.Paragraph><strong>事项摘要：</strong>{detailItem.summary}</Typography.Paragraph>
            <Typography.Paragraph><strong>让步交换条件：</strong>{detailItem.concessionSummary || '本事项无让步交换条件'}</Typography.Paragraph>
            <Typography.Paragraph><strong>提交人：</strong>{detailItem.submitterName}</Typography.Paragraph>
            <Card size="small" title="审批与会签节点明细" style={{ marginTop: 12 }}>
              {detailItem.nodes.map((n) => (
                <div key={n.key} style={{ padding: '8px 0', borderBottom: '1px solid #f0f0f0' }}>
                  <Space wrap>
                    <Tag color={n.status === 'approved' ? 'green' : n.status === 'rejected' ? 'red' : 'default'}>{labelOf(APPROVAL_NODE_STATUS_LABELS, n.status)}</Tag>
                    <span>{n.signerName}（{n.roleLabel}）</span>
                    <Typography.Text type="secondary">意见：{n.opinion || '—'}</Typography.Text>
                  </Space>
                </div>
              ))}
            </Card>
          </div>
        ) : null}
      </DemoModal>

      <Modal
        title="否决理由（必填留痕）"
        open={Boolean(rejectTarget)}
        centered
        destroyOnHidden
        styles={{ body: { maxHeight: '72vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 8 } }}
        onCancel={() => setRejectTarget(null)}
        onOk={() => {
          if (!rejectTarget) return;
          const res = decideApprovalNode(rejectTarget.itemId, rejectTarget.personKey, 'rejected', opinion);
          if (!res.ok) {
            message.warning(res.message);
            return;
          }
          message.success(res.message);
          setRejectTarget(null);
        }}
      >
        <Form layout="vertical">
          <Form.Item label="否决原因" required>
            <Input.TextArea rows={3} value={opinion} onChange={(e) => setOpinion(e.target.value)} placeholder="请填写中文否决理由，例如：让步交换条件不足以覆盖 8% 折扣让利" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}

export function OpenApprovalCenterButton({ readOnly, label }: { readOnly?: boolean; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="small" type="primary" ghost onClick={() => setOpen(true)}>{label ?? '打开演示审批中心'}</Button>
      <DemoModal title="演示审批与会签中心（跨业务页共用）" open={open} onClose={() => setOpen(false)} width={1160}>
        <ApprovalCenterPanel readOnly={readOnly} />
      </DemoModal>
    </>
  );
}

// 详情弹窗：列表只展示主要字段与状态，完整内容（证据链 / 时间轴 / 成本链 / 报告）按需在弹窗内查看。
import { useQuery } from '@tanstack/react-query';
import { Alert, Modal, Typography } from 'antd';
import { apiGet } from '../../api.js';
import { DataView } from '../DataView.js';
import { InquiryBrief } from './InquiryBrief.js';
import { errText } from './cells.js';

export interface DetailModalProps {
  title: string;
  /** 已替换好占位符的 GET 路径。 */
  path: string;
  open: boolean;
  onClose: () => void;
}

export function DetailModal({ title, path, open, onClose }: DetailModalProps) {
  // 原始件详情（/ingest/raw/:id）走专用可读版式：原文 + 三道关结论 + 人工复核轨迹，其余回落通用 DataView
  const isRawBrief = path.startsWith('/ingest/raw/');
  const q = useQuery({
    queryKey: ['ops-detail', path],
    queryFn: () => apiGet(path),
    enabled: open && path !== '',
    retry: false,
  });

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={880}
      title={title}
      centered
      destroyOnHidden
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 8 } }}
    >
      {q.isLoading ? (
        <Typography.Text type="secondary">加载中…</Typography.Text>
      ) : q.isError ? (
        <Alert type="warning" showIcon message={errText(q.error)} />
      ) : isRawBrief ? (
        <InquiryBrief data={q.data} />
      ) : (
        <DataView data={q.data} />
      )}
    </Modal>
  );
}

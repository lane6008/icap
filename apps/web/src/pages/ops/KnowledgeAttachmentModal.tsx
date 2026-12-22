// 知识条目多媒体附件查看弹窗（行操作 component='knowledge-attachment' / M7-01）。
// 先读条目详情拿附件元数据（不含 base64），逐个附件「预览」时才按索引单独读取内容：
// 图片直接预览、音频 / 视频用原生控件播放、PDF 用内联框架，其余给下载按钮；附件内容不落本地磁盘。
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, List, Modal, Space, Tag, Typography } from 'antd';
import { DownloadOutlined, EyeOutlined } from '@ant-design/icons';
import { apiGet } from '../../api.js';
import { errText } from './cells.js';

interface AttachmentMeta {
  index: number;
  name: string;
  mime: string;
  size: number;
  hasData: boolean;
}

interface EntryDetail {
  id: number;
  title: string;
  attachments: AttachmentMeta[];
}

interface AttachmentView {
  index: number;
  name: string;
  mime: string;
  size: number;
  data: string;
}

/** 单个附件：点「预览」按索引拉 base64，按类型渲染；始终给下载。 */
function AttachmentRow({ entryId, meta }: { entryId: number; meta: AttachmentMeta }): React.ReactElement {
  const [show, setShow] = useState(false);
  const q = useQuery({
    queryKey: ['ops', 'knowledge-attachment', entryId, meta.index],
    queryFn: () => apiGet<AttachmentView>(`/knowledge/entries/${entryId}/attachments/${meta.index}`),
    enabled: show && meta.hasData,
    retry: false,
  });
  const v = q.data;
  const dataUrl = v ? `data:${v.mime};base64,${v.data}` : '';
  const kind = meta.mime.startsWith('image/') ? 'image' : meta.mime.startsWith('video/') ? 'video' : meta.mime.startsWith('audio/') ? 'audio' : meta.mime === 'application/pdf' ? 'pdf' : 'other';
  return (
    <List.Item
      actions={[
        meta.hasData ? (
          <Button key="p" size="small" type="link" icon={<EyeOutlined />} onClick={() => setShow((s) => !s)}>
            {show ? '收起' : '预览'}
          </Button>
        ) : null,
        meta.hasData ? (
          <Button key="d" size="small" type="link" icon={<DownloadOutlined />} href={dataUrl || undefined} download={meta.name || undefined}>
            下载
          </Button>
        ) : null,
      ].filter(Boolean)}
    >
      <Space direction="vertical" size={6} style={{ width: '100%' }}>
        <Space size={8} wrap>
          <Typography.Text>{meta.name || '（未命名附件）'}</Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {meta.mime}，{(meta.size / 1024).toFixed(1)} KB
          </Typography.Text>
          {!meta.hasData ? <Tag>外部引用</Tag> : null}
        </Space>
        {show && q.isLoading ? <Typography.Text type="secondary">加载中…</Typography.Text> : null}
        {show && q.isError ? <Alert type="error" showIcon message={errText(q.error)} /> : null}
        {show && v ? (
          <div>
            {kind === 'image' ? <img src={dataUrl} alt={meta.name} style={{ maxWidth: '100%', borderRadius: 4 }} /> : null}
            {kind === 'video' ? <video src={dataUrl} controls style={{ maxWidth: '100%', borderRadius: 4 }} /> : null}
            {kind === 'audio' ? <audio src={dataUrl} controls style={{ width: '100%' }} /> : null}
            {kind === 'pdf' ? <iframe title={meta.name} src={dataUrl} style={{ width: '100%', height: 480, border: 'none', borderRadius: 4 }} /> : null}
            {kind === 'other' ? (
              <Typography.Text type="secondary">该类型不支持在线预览，请下载后查看。</Typography.Text>
            ) : null}
          </div>
        ) : null}
      </Space>
    </List.Item>
  );
}

export function KnowledgeAttachmentModal({
  open,
  entryId,
  onClose,
}: {
  open: boolean;
  entryId: number | null;
  onClose: () => void;
}): React.ReactElement {
  const q = useQuery({
    queryKey: ['ops', 'knowledge-entry-attachments', entryId],
    queryFn: () => apiGet<EntryDetail>(`/knowledge/entries/${entryId}`),
    enabled: open && entryId != null,
    retry: false,
  });
  const list = Array.isArray(q.data?.attachments) ? q.data!.attachments : [];
  return (
    <Modal open={open} onCancel={onClose} footer={null} title="知识条目附件" width={720} centered destroyOnHidden>
      {q.isLoading ? (
        <Typography.Text type="secondary">加载中…</Typography.Text>
      ) : q.isError ? (
        <Alert type="error" showIcon message={errText(q.error)} />
      ) : list.length === 0 ? (
        <Alert type="info" showIcon message="该条目暂无附件" />
      ) : (
        <List
          dataSource={list}
          renderItem={(m) => (entryId != null ? <AttachmentRow key={m.index} entryId={entryId} meta={m} /> : null)}
        />
      )}
    </Modal>
  );
}

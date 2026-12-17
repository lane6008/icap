// 寄样凭证查看弹窗（行操作 component='sample-voucher'）：按寄样记录编号读取凭证内容（base64），
// 图片直接预览、其余（如 PDF）给下载按钮；凭证不落本地磁盘。
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Modal, Space, Typography } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { apiGet } from '../../api.js';
import { errText } from './cells.js';

interface VoucherView {
  id: number;
  name: string;
  mime: string;
  size: number;
  data: string;
}

export function SampleVoucherModal({
  open,
  recordId,
  onClose,
}: {
  open: boolean;
  recordId: number | null;
  onClose: () => void;
}): React.ReactElement {
  const q = useQuery({
    queryKey: ['ops', 'sample-voucher', recordId],
    queryFn: () => apiGet<VoucherView>(`/sample/${recordId}/voucher`),
    enabled: open && recordId != null,
    retry: false,
  });
  const v = q.data;
  const dataUrl = v ? `data:${v.mime};base64,${v.data}` : '';
  const isImage = v != null && v.mime.startsWith('image/');
  return (
    <Modal open={open} onCancel={onClose} footer={null} title="寄样凭证" width={720} centered destroyOnHidden>
      {q.isLoading ? (
        <Typography.Text type="secondary">加载中…</Typography.Text>
      ) : q.isError ? (
        <Alert type="error" showIcon message={errText(q.error)} />
      ) : v ? (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {v.name}（{v.mime}，{(v.size / 1024).toFixed(1)} KB）
          </Typography.Text>
          {isImage ? <img src={dataUrl} alt={v.name} style={{ maxWidth: '100%', borderRadius: 4 }} /> : null}
          <Button icon={<DownloadOutlined />} href={dataUrl} download={v.name}>
            下载凭证
          </Button>
        </Space>
      ) : null}
    </Modal>
  );
}

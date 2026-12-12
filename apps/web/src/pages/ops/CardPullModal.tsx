// 展会名片采集弹窗（M2 card 渠道「手动拉取」）：
// 拖拉/选择本地名片图片 → 调后端 mock 解析出提取字段 → 逐张可编辑 → 确认采集入库 → 成功/失败结果。
// 说明：本阶段无真实 OCR，解析为后端按数据源 config.extractFields 生成的示例值（source 明示 mock），可人工修正后再入库。
import { useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { Alert, Button, Card, Empty, Input, Modal, Result, Space, Typography, Upload } from 'antd';
import { InboxOutlined } from '@ant-design/icons';
import type { UploadFile, RcFile } from 'antd/es/upload/interface';
import { apiPost } from '../../api.js';

interface ParsedCard {
  fileName: string;
  fileType?: string;
  fields: Record<string, string>;
}

export interface CardPullModalProps {
  open: boolean;
  /** 当前数据源行（含 id / label / config.extractFields）。 */
  source: Record<string, unknown> | null;
  onClose: () => void;
  onDone?: () => void;
}

type Stage = 'upload' | 'edit' | 'result';

export function CardPullModal({ open, source, onClose, onDone }: CardPullModalProps): ReactElement {
  const [fileList, setFileList] = useState<UploadFile[]>([]);
  const [cards, setCards] = useState<ParsedCard[]>([]);
  const [stage, setStage] = useState<Stage>('upload');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ingested, setIngested] = useState(0);

  const sourceId = Number(source?.id ?? 0);
  const sourceLabel = String(source?.label ?? '展会名片');

  // 每次打开重置
  useEffect(() => {
    if (!open) return;
    setFileList([]);
    setCards([]);
    setStage('upload');
    setBusy(false);
    setError(null);
    setIngested(0);
  }, [open, sourceId]);

  const fieldKeys = useMemo(() => {
    const cfg = (source?.config ?? {}) as { extractFields?: string[] };
    return Array.isArray(cfg.extractFields) && cfg.extractFields.length > 0
      ? cfg.extractFields
      : ['姓名', '公司', '职位', '电话', '邮箱'];
  }, [source]);

  const handleParse = async (): Promise<void> => {
    if (fileList.length === 0) {
      setError('请先添加至少一张名片图片');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const files = fileList.map((f) => ({
        name: f.name,
        type: (f.originFileObj as RcFile | undefined)?.type,
        size: (f.originFileObj as RcFile | undefined)?.size,
      }));
      const data = await apiPost<ParsedCard[]>('/ingest/card/parse', { sourceId, files });
      setCards(Array.isArray(data) ? data : []);
      setStage('edit');
    } catch (e) {
      setError((e as Error).message ?? '解析失败');
    } finally {
      setBusy(false);
    }
  };

  const editField = (idx: number, key: string, val: string): void => {
    setCards((prev) => prev.map((c, i) => (i === idx ? { ...c, fields: { ...c.fields, [key]: val } } : c)));
  };

  const removeCard = (idx: number): void => {
    setCards((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleConfirm = async (): Promise<void> => {
    if (cards.length === 0) {
      setError('没有可入库的名片记录');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await apiPost<{ ingested: number }>('/ingest/card/ingest', {
        sourceId,
        cards: cards.map((c) => ({ fileName: c.fileName, fields: c.fields })),
      });
      setIngested(r?.ingested ?? 0);
      setStage('result');
      onDone?.();
    } catch (e) {
      setError((e as Error).message ?? '采集失败');
    } finally {
      setBusy(false);
    }
  };

  const footer = (): ReactElement | null => {
    if (stage === 'result') {
      return (
        <Space>
          <Button type="primary" onClick={onClose}>
            完成
          </Button>
        </Space>
      );
    }
    if (stage === 'edit') {
      return (
        <Space>
          <Button onClick={() => setStage('upload')}>上一步</Button>
          <Button type="primary" loading={busy} onClick={() => void handleConfirm()}>
            确认采集
          </Button>
        </Space>
      );
    }
    return (
      <Space>
        <Button onClick={onClose}>取消</Button>
        <Button type="primary" loading={busy} disabled={fileList.length === 0} onClick={() => void handleParse()}>
          解析名片
        </Button>
      </Space>
    );
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={`手动拉取 · ${sourceLabel}`}
      width={720}
      centered
      destroyOnHidden
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 8 } }}
      footer={footer()}
    >
      {stage === 'upload' ? (
        <>
          <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
            拖拉或点击添加本地名片图片（可多张），系统将解析出提取字段（当前为示例解析，可人工修正）。提取字段：
            {fieldKeys.join('、')}
          </Typography.Paragraph>
          <Upload.Dragger
            accept="image/*"
            multiple
            listType="picture"
            fileList={fileList}
            beforeUpload={(file) => {
              (file as RcFile & { thumbUrl?: string }).thumbUrl = URL.createObjectURL(file);
              setFileList((prev) => [...prev, file]);
              return false; // 阻止自动上传，仅本地预览；确认采集时随字段一并提交引用
            }}
            onRemove={(file) => setFileList((prev) => prev.filter((f) => f.uid !== file.uid))}
          >
            <p className="ant-upload-drag-icon">
              <InboxOutlined />
            </p>
            <p className="ant-upload-text">点击或拖拉名片图片到此区域</p>
            <p className="ant-upload-hint">支持多张图片；图片仅本地预览，入库时保存文件名引用（不落二进制）</p>
          </Upload.Dragger>
        </>
      ) : null}

      {stage === 'edit' ? (
        cards.length === 0 ? (
          <Empty description="未解析出任何名片记录" />
        ) : (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              解析结果（可修改），确认无误后点击「确认采集」入库：
            </Typography.Text>
            {cards.map((c, idx) => (
              <Card
                key={`${c.fileName}-${idx}`}
                size="small"
                title={
                  <Space>
                    <span>{`名片 ${idx + 1}：${c.fileName}`}</span>
                  </Space>
                }
                extra={
                  <Button type="link" size="small" danger onClick={() => removeCard(idx)}>
                    移除
                  </Button>
                }
              >
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                  {Object.entries(c.fields).map(([k, v]) => (
                    <div key={k}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {k}
                      </Typography.Text>
                      <Input size="small" value={v} onChange={(e) => editField(idx, k, e.target.value)} />
                    </div>
                  ))}
                </div>
              </Card>
            ))}
          </Space>
        )
      ) : null}

      {stage === 'result' ? (
        <Result
          status={ingested > 0 ? 'success' : 'warning'}
          title={ingested > 0 ? '采集成功' : '未入库'}
          subTitle={ingested > 0 ? `本次成功入库 ${ingested} 条展会名片询盘` : '没有有效字段可入库，请返回检查名片内容'}
        />
      ) : null}

      {error ? (
        <Alert type="error" showIcon message={error} style={{ marginTop: 12 }} onClose={() => setError(null)} closable />
      ) : null}
    </Modal>
  );
}

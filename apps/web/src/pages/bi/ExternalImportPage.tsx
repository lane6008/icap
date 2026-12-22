// M4-07 资料导入：导入本系统之外的外部资料（表格自动解析行列供 BI 读取聚合，文档原件归档供 BI 查阅下载）。
// 边界：数据存独立外部资料库（后端 external_bi_dataset），绝不纳入知识库、不参与知识检索；仅供 BI 模块调用。
// 页面纪律：标签/分类/状态全中文；说明文字一律浅色，不用蓝框 Alert；弹窗主体内部滚动。
import { useState } from 'react';
import type { ReactElement } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert, Button, Card, Col, DatePicker, Descriptions, Form, Input, Modal, Popconfirm,
  Row, Select, Space, Table, Tag, Typography, Upload, message,
} from 'antd';
import { DownloadOutlined, PlusOutlined, ReloadOutlined, UploadOutlined } from '@ant-design/icons';
import type { UploadFile } from 'antd';
import { apiDelete, apiGet, apiPost } from '../../api.js';
import { errText } from '../ops/cells.js';

const CATEGORY_OPTIONS = [
  { value: 'trade_customs', label: '海关与贸易数据' },
  { value: 'industry_market', label: '行业与市场研究' },
  { value: 'competitor', label: '竞品与市场价格' },
  { value: 'channel_cost', label: '渠道投放与费用' },
  { value: 'exhibition', label: '展会与活动数据' },
  { value: 'other', label: '其他外部资料' },
];

const FILE_ACCEPT = '.xlsx,.csv,.pdf,.doc,.docx,.png,.jpg,.jpeg,.webp,.gif';
const MAX_BYTES = 5 * 1024 * 1024;

interface ExternalItem {
  id: number;
  name: string;
  category: string;
  categoryLabel: string;
  dataKind: 'table' | 'document';
  dataKindLabel: string;
  periodStart: string | null;
  periodEnd: string | null;
  periodText: string;
  sourceDesc: string;
  remark: string;
  fileName: string;
  fileMime: string;
  fileSize: number;
  rowCount: number;
  uploadedByName: string;
  createdAt: string;
}

interface ExternalSummary {
  totalCount: number;
  tableCount: number;
  documentCount: number;
  totalRows: number;
  lastImportedAt: string | null;
}

interface ExternalDetail extends ExternalItem {
  headers: string[];
  rows: Record<string, string | number | boolean | null>[];
}

interface FilePayload {
  name: string;
  mime: string;
  data: string;
}

interface FileResp {
  id: number;
  name: string;
  mime: string;
  size: number;
  data: string;
}

type FormShape = {
  name: string;
  category: string;
  period?: { format: (fmt: string) => string }[] | null;
  sourceDesc?: string;
  remark?: string;
};

function fmtTime(v: string | null | undefined): string {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString('zh-CN', { hour12: false });
}

function downloadBase64(f: { name: string; mime: string; data: string }): void {
  const bin = atob(f.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: f.mime || 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = f.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function ExternalImportPage({ readOnly = false }: { readOnly?: boolean }): ReactElement {
  const qc = useQueryClient();
  const [category, setCategory] = useState<string | undefined>(undefined);
  const [keyword, setKeyword] = useState('');
  const [searchInput, setSearchInput] = useState('');

  const [importOpen, setImportOpen] = useState(false);
  const [form] = Form.useForm<FormShape>();
  const [fileVal, setFileVal] = useState<(FilePayload & { size: number }) | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const [detailId, setDetailId] = useState<number | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);

  const listQ = useQuery({
    queryKey: ['ops', 'external-bi-datasets', category ?? '', keyword],
    queryFn: () =>
      apiGet<{ items: ExternalItem[]; summary: ExternalSummary }>('/analytics/external-datasets', {
        category, keyword, limit: 200,
      }),
    retry: false,
  });

  const detailQ = useQuery({
    queryKey: ['ops', 'external-bi-datasets', 'detail', detailId],
    queryFn: () => apiGet<ExternalDetail>(`/analytics/external-datasets/${detailId}`),
    enabled: detailId != null,
    retry: false,
  });

  const refreshList = () => void qc.invalidateQueries({ queryKey: ['ops', 'external-bi-datasets'] });

  const openImport = () => {
    form.resetFields();
    setFileVal(null);
    setImportError(null);
    setImportOpen(true);
  };

  const submitImport = async (values: FormShape) => {
    if (!fileVal) {
      setImportError('请上传要导入的外部资料文件');
      return;
    }
    setSubmitting(true);
    setImportError(null);
    try {
      const range = Array.isArray(values.period) ? values.period : [];
      const body = {
        name: values.name,
        category: values.category,
        periodStart: range[0] ? range[0].format('YYYY-MM-DD') : null,
        periodEnd: range[1] ? range[1].format('YYYY-MM-DD') : null,
        sourceDesc: values.sourceDesc ?? '',
        remark: values.remark ?? '',
        file: { name: fileVal.name, mime: fileVal.mime, data: fileVal.data },
      };
      const created = await apiPost<ExternalItem & { dataKind: string }>('/analytics/external-datasets', body);
      message.success(created.dataKind === 'table' ? '外部表格已导入并解析，BI 模块可直接读取调用' : '外部文档已归档导入，BI 模块可调用');
      setImportOpen(false);
      refreshList();
      setDetailId(created.id);
    } catch (e) {
      setImportError(errText(e));
    } finally {
      setSubmitting(false);
    }
  };

  const downloadRow = async (id: number) => {
    setDownloadingId(id);
    try {
      const f = await apiGet<FileResp>(`/analytics/external-datasets/${id}/file`);
      downloadBase64(f);
      message.success(`原件「${f.name}」已开始下载`);
    } catch (e) {
      message.error(errText(e));
    } finally {
      setDownloadingId(null);
    }
  };

  const removeRow = async (id: number) => {
    try {
      await apiDelete(`/analytics/external-datasets/${id}`);
      message.success('外部资料已删除（BI 模块不再读取）');
      if (detailId === id) setDetailId(null);
      refreshList();
    } catch (e) {
      message.error(errText(e));
    }
  };

  const s = listQ.data?.summary;
  const d = detailQ.data;

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card
        size="small"
        title="导入外部资料"
        extra={
          readOnly ? null : (
            <Button type="primary" size="small" icon={<PlusOutlined />} onClick={openImport}>
              导入外部资料
            </Button>
          )
        }
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 12 }}>
          用于导入本系统之外的外部数据（如海关进出口统计、行业市场规模、竞品价格、渠道投放费用、展会活动数据等）：
          表格文件自动解析列名与数据行供 BI 看板读取汇总，PDF / Word / 图片按原件归档供 BI 查阅引用。
          导入的资料独立存放在外部资料库，不纳入知识库、不会被知识检索引用，仅供 BI 模块调用。
        </Typography.Paragraph>
        <Row gutter={[12, 12]}>
          {[
            { label: '已导入资料（份）', value: s?.totalCount ?? 0 },
            { label: '表格数据集（份）', value: s?.tableCount ?? 0 },
            { label: '外部数据总行数（行）', value: s?.totalRows ?? 0 },
            { label: '文档资料（份）', value: s?.documentCount ?? 0 },
          ].map((it) => (
            <Col key={it.label} xs={12} sm={12} md={6}>
              <div style={{ border: '1px solid #f0f0f0', borderRadius: 6, padding: '8px 12px' }}>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>{it.label}</Typography.Text>
                <div style={{ fontSize: 20, fontWeight: 600, marginTop: 2 }}>{it.value.toLocaleString()}</div>
              </div>
            </Col>
          ))}
        </Row>
      </Card>

      <Card
        size="small"
        title="导入的外部资料列表"
        extra={
          <Space size={8} wrap>
            <Select
              size="small"
              allowClear
              placeholder="全部资料分类"
              style={{ width: 170 }}
              options={CATEGORY_OPTIONS}
              value={category}
              onChange={(v) => setCategory(v)}
            />
            <Input.Search
              size="small"
              allowClear
              placeholder="搜索名称 / 来源 / 文件名"
              style={{ width: 220 }}
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                if (e.target.value === '') setKeyword('');
              }}
              onSearch={(v) => setKeyword(v.trim())}
            />
            <Button size="small" icon={<ReloadOutlined />} onClick={() => refreshList()}>
              刷新
            </Button>
          </Space>
        }
      >
        {listQ.isError ? <Alert type="error" showIcon message={errText(listQ.error)} style={{ marginBottom: 8 }} /> : null}
        <Table<ExternalItem>
          size="small"
          rowKey="id"
          loading={listQ.isLoading}
          dataSource={listQ.data?.items ?? []}
          scroll={{ x: 'max-content' }}
          locale={{ emptyText: '暂无导入的外部资料' }}
          pagination={{ pageSize: 20, showSizeChanger: false }}
          columns={[
            { title: '编号', dataIndex: 'id', width: 64 },
            { title: '资料名称', dataIndex: 'name', width: 190, ellipsis: true },
            { title: '资料分类', dataIndex: 'categoryLabel', width: 142, render: (v: string) => <Tag>{v}</Tag> },
            {
              title: '资料形态',
              dataIndex: 'dataKind',
              width: 100,
              render: (v: string, r) => (v === 'table' ? <Tag color="green">{r.dataKindLabel}</Tag> : <Tag color="blue">{r.dataKindLabel}</Tag>),
            },
            { title: '数据行数', dataIndex: 'rowCount', width: 96, render: (v: number, r) => (r.dataKind === 'table' ? v.toLocaleString() : '—') },
            { title: '统计周期', dataIndex: 'periodText', width: 172 },
            { title: '原始文件', dataIndex: 'fileName', width: 190, ellipsis: true },
            { title: '来源说明', dataIndex: 'sourceDesc', width: 150, ellipsis: true, render: (v: string) => v || '—' },
            { title: '导入人', dataIndex: 'uploadedByName', width: 96, render: (v: string) => v || '—' },
            { title: '导入时间', dataIndex: 'createdAt', width: 170, render: (v: string) => fmtTime(v) },
            {
              title: '操作',
              key: 'ops',
              width: 215,
              fixed: 'right',
              render: (_v, r) => (
                <Space size={4}>
                  <Button type="link" size="small" onClick={() => setDetailId(r.id)}>
                    {r.dataKind === 'table' ? '查看数据' : '查看详情'}
                  </Button>
                  <Button type="link" size="small" loading={downloadingId === r.id} onClick={() => void downloadRow(r.id)}>
                    下载原件
                  </Button>
                  {!readOnly ? (
                    <Popconfirm
                      title="确认删除该外部资料？"
                      description="删除后列表与 BI 看板不再读取该资料，不影响知识库。"
                      okText="确认删除"
                      cancelText="取消"
                      onConfirm={() => void removeRow(r.id)}
                    >
                      <Button type="link" size="small" danger>删除</Button>
                    </Popconfirm>
                  ) : null}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      {/* 导入外部资料弹窗 */}
      <Modal
        open={importOpen}
        title="导入外部资料"
        onCancel={() => setImportOpen(false)}
        onOk={() => form.submit()}
        okText="确认导入"
        cancelText="取消"
        confirmLoading={submitting}
        width={640}
        centered
        destroyOnHidden
        styles={{ body: { maxHeight: '72vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 8 } }}
      >
        <Form<FormShape> form={form} layout="vertical" size="small" onFinish={(v) => void submitImport(v)} preserve={false}>
          <Form.Item name="name" label="资料名称" rules={[{ required: true, message: '请填写资料名称' }]} style={{ marginBottom: 12 }}>
            <Input maxLength={200} placeholder="如：2026 年 11 月欧盟照明产品进口统计、东南亚行业白皮书" />
          </Form.Item>
          <Form.Item name="category" label="资料分类" rules={[{ required: true, message: '请选择资料分类' }]} style={{ marginBottom: 12 }}>
            <Select placeholder="请选择资料分类" options={CATEGORY_OPTIONS} />
          </Form.Item>
          <Form.Item name="period" label="统计周期（选填）" style={{ marginBottom: 12 }}>
            <DatePicker.RangePicker style={{ width: '100%' }} placeholder={['起始日期', '截止日期']} />
          </Form.Item>
          <Form.Item name="sourceDesc" label="来源说明（选填）" style={{ marginBottom: 12 }}>
            <Input maxLength={255} placeholder="如：海关总署、第三方研究机构、展会主办方" />
          </Form.Item>
          <Form.Item
            label="资料文件"
            required
            extra="支持 .xlsx / .csv（首行须为列名，最多 5000 行；.xls 请先另存为 .xlsx）或 .pdf / .doc / .docx / 图片文档，单个不超过 5MB。"
          >
            <Upload
              maxCount={1}
              accept={FILE_ACCEPT}
              fileList={fileVal ? ([{ uid: fileVal.name, name: fileVal.name, status: 'done' }] as UploadFile[]) : []}
              beforeUpload={(file) => {
                if (file.size > MAX_BYTES) {
                  message.error('文件超过 5MB 上限，请压缩或拆分后重试');
                  return Upload.LIST_IGNORE;
                }
                const reader = new FileReader();
                reader.onload = () => {
                  const result = String(reader.result ?? '');
                  const comma = result.indexOf(',');
                  setFileVal({
                    name: file.name,
                    mime: file.type || 'application/octet-stream',
                    size: file.size,
                    data: comma >= 0 ? result.slice(comma + 1) : result,
                  });
                  setImportError(null);
                };
                reader.readAsDataURL(file);
                return false;
              }}
              onRemove={() => {
                setFileVal(null);
                return true;
              }}
            >
              <Button icon={<UploadOutlined />}>选择文件</Button>
            </Upload>
          </Form.Item>
          <Form.Item name="remark" label="备注（选填）" style={{ marginBottom: 0 }}>
            <Input.TextArea rows={2} maxLength={999} placeholder="补充口径说明，如包含哪些国家/品类、是否含退税率折算等" />
          </Form.Item>
        </Form>
        {importError ? <Alert type="error" showIcon message={importError} style={{ marginTop: 12 }} /> : null}
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 12, marginBottom: 0 }}>
          说明：导入内容只进入外部资料库供 BI 模块调用，不会生成知识条目，也不会进入知识库检索范围。
        </Typography.Paragraph>
      </Modal>

      {/* 查看数据 / 详情弹窗 */}
      <Modal
        open={detailId != null}
        title={d ? `外部资料：${d.name}` : '外部资料详情'}
        onCancel={() => setDetailId(null)}
        width={960}
        centered
        destroyOnHidden
        footer={
          <Space>
            <Button onClick={() => setDetailId(null)}>关闭</Button>
            {d ? (
              <Button type="primary" icon={<DownloadOutlined />} loading={downloadingId === d.id} onClick={() => void downloadRow(d.id)}>
                下载原件
              </Button>
            ) : null}
          </Space>
        }
        styles={{ body: { maxHeight: '72vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 8 } }}
      >
        {detailQ.isLoading ? (
          <Typography.Text type="secondary">加载中…</Typography.Text>
        ) : detailQ.isError ? (
          <Alert type="error" showIcon message={errText(detailQ.error)} />
        ) : d ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Descriptions size="small" column={{ xs: 1, sm: 2 }} bordered>
              <Descriptions.Item label="资料名称">{d.name}</Descriptions.Item>
              <Descriptions.Item label="资料分类">{d.categoryLabel}</Descriptions.Item>
              <Descriptions.Item label="资料形态">{d.dataKindLabel}</Descriptions.Item>
              <Descriptions.Item label="数据行数">{d.dataKind === 'table' ? `${d.rowCount.toLocaleString()} 行` : '—（文档资料）'}</Descriptions.Item>
              <Descriptions.Item label="统计周期">{d.periodText}</Descriptions.Item>
              <Descriptions.Item label="来源说明">{d.sourceDesc || '—'}</Descriptions.Item>
              <Descriptions.Item label="原始文件">{d.fileName}（{(d.fileSize / 1024).toFixed(1)} KB）</Descriptions.Item>
              <Descriptions.Item label="导入人与时间">{d.uploadedByName || '—'} · {fmtTime(d.createdAt)}</Descriptions.Item>
              {d.remark ? <Descriptions.Item label="备注" span={2}>{d.remark}</Descriptions.Item> : null}
            </Descriptions>
            {d.dataKind === 'table' ? (
              <>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  结构化数据共 {d.rowCount} 行（下方预览前 200 行，完整数据已由 BI 接口读取）；外部资料仅供 BI 看板调用，未写入知识库。
                </Typography.Text>
                <Table<Record<string, string | number | boolean | null>>
                  size="small"
                  rowKey={(_r, idx) => String(idx)}
                  dataSource={d.rows.slice(0, 200)}
                  columns={d.headers.map((h) => ({
                    title: h,
                    dataIndex: [h],
                    ellipsis: true,
                    render: (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v)),
                  }))}
                  scroll={{ x: 'max-content' }}
                  pagination={{ pageSize: 10, showSizeChanger: false }}
                />
              </>
            ) : (
              <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>
                该资料按文档原件归档保存，BI 模块可读取元数据与原件内容；点击右下「下载原件」可查看完整文件。
              </Typography.Paragraph>
            )}
          </Space>
        ) : null}
      </Modal>
    </Space>
  );
}

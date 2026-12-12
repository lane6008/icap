// 询盘单详情：改判弹窗内使用，把「原文 + 三道关结论 + 当前询盘状态」排成一眼可读的版式。
// 数据源 = GET /ingest/raw/:id（与台账「详情」同一接口），本组件只读展示，不触发任何写操作。
// 纪律：键名经 ops/labels.ts 转中文，码值经 renderValue 转中文；未收录的原样透出以便发现缺口。
import { Alert, Descriptions, Empty, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { ReactNode } from 'react';
import { fieldLabel, formatDateLike, renderValue } from './cells.js';

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 结论对象（triage_filter / triage_extract / triage_dedup）→「标签 值」紧凑串，避免弹窗内再嵌表格。 */
function pairs(v: unknown): ReactNode {
  if (v === null || v === undefined) return <Typography.Text type="secondary">未留痕</Typography.Text>;
  if (!isRec(v)) return renderValue(v);
  const items = Object.entries(v);
  if (items.length === 0) return <Typography.Text type="secondary">未留痕</Typography.Text>;
  return (
    <span>
      {items.map(([k, val], i) => (
        <span key={k}>
          {i > 0 ? <Typography.Text type="secondary" style={{ fontSize: 12 }}> ｜ </Typography.Text> : null}
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {fieldLabel(k)}
          </Typography.Text>
          <span style={{ fontSize: 12 }}>{renderValue(val, undefined, undefined, k)}</span>
        </span>
      ))}
    </span>
  );
}

export function InquiryBrief({ data }: { data: unknown }) {
  if (!isRec(data)) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无询盘单数据" />;
  const raw = isRec(data.raw) ? data.raw : {};
  const inquiry = isRec(data.inquiry) ? data.inquiry : null;
  const reviews = Array.isArray(data.reviews) ? (data.reviews.filter(isRec) as Rec[]) : [];
  const adjudication = inquiry && isRec(inquiry.adjudication) ? (inquiry.adjudication as Rec) : null;

  const reviewCols: ColumnsType<Rec> = [
    { title: '复核类型', dataIndex: 'queue_type', width: 140, render: (v: unknown) => renderValue(v, true, undefined, 'queue_type') },
    { title: '优先级', dataIndex: 'priority', width: 70, render: (v: unknown) => renderValue(v, undefined, undefined, 'priority') },
    { title: '原因', dataIndex: 'reason', ellipsis: true, render: (v: unknown) => renderValue(v) },
    { title: '处理截止', dataIndex: 'due_at', width: 130, render: (v: unknown) => renderValue(v) },
    { title: '状态', dataIndex: 'closed_at', width: 80, render: (v: unknown) => (v ? '已关闭' : '待处理') },
  ];

  return (
    <div className="inq-brief">
      <Descriptions bordered size="small" column={2}>
        <Descriptions.Item label="渠道">{renderValue(raw.channel, undefined, undefined, 'channel')}</Descriptions.Item>
        <Descriptions.Item label="渠道原始编号">{renderValue(raw.external_ref)}</Descriptions.Item>
        <Descriptions.Item label="语种">{renderValue(raw.lang, undefined, undefined, 'lang')}</Descriptions.Item>
        <Descriptions.Item label="关联询盘">{renderValue(inquiry?.id)}</Descriptions.Item>
        <Descriptions.Item label="客户发出">{renderValue(raw.received_at)}</Descriptions.Item>
        <Descriptions.Item label="采集入库">{renderValue(raw.ingested_at)}</Descriptions.Item>
        <Descriptions.Item label="主题" span={2}>
          <Typography.Text strong>{String(raw.raw_subject ?? '（无主题）')}</Typography.Text>
        </Descriptions.Item>
        <Descriptions.Item label="原文正文" span={2}>
          {raw.raw_body ? (
            <div className="inq-brief-body">{String(raw.raw_body)}</div>
          ) : (
            <Typography.Text type="secondary">–</Typography.Text>
          )}
        </Descriptions.Item>
      </Descriptions>

      <Descriptions bordered size="small" column={1} style={{ marginTop: 12 }}>
        <Descriptions.Item label="① 过滤">{pairs(raw.triage_filter)}</Descriptions.Item>
        <Descriptions.Item label="② 识别">{pairs(raw.triage_extract)}</Descriptions.Item>
        <Descriptions.Item label="③ 查重">{pairs(raw.triage_dedup)}</Descriptions.Item>
        {inquiry ? <Descriptions.Item label="最终结论">{pairs(inquiry.triage)}</Descriptions.Item> : null}
      </Descriptions>

      {inquiry ? (
        <Descriptions bordered size="small" column={2} style={{ marginTop: 12 }}>
          <Descriptions.Item label="当前状态">{renderValue(inquiry.status, true)}</Descriptions.Item>
          <Descriptions.Item label="等级 / 评分">
            {renderValue(inquiry.level, true)} / {renderValue(inquiry.score)}
          </Descriptions.Item>
          <Descriptions.Item label="置信度">{renderValue(inquiry.confidence)}</Descriptions.Item>
          <Descriptions.Item label="当前阶段">{renderValue(inquiry.funnel_stage, true)}</Descriptions.Item>
          <Descriptions.Item label="归属人">
            {inquiry.owner_name ? String(inquiry.owner_name) : renderValue(inquiry.owner_person_id)}
          </Descriptions.Item>
          <Descriptions.Item label="入库时间">{renderValue(inquiry.created_at)}</Descriptions.Item>
        </Descriptions>
      ) : (
        <Alert type="info" showIcon style={{ marginTop: 12 }} message="该原始件尚未过三道关，暂无询盘记录。" />
      )}

      {adjudication ? (
        <Alert
          type="warning"
          showIcon
          style={{ marginTop: 12 }}
          message="已有人工改判记录"
          description={
            <span style={{ fontSize: 12 }}>
              {String(inquiry?.adjudicated_by ?? '人工')} 于 {formatDateLike(String(adjudication.at ?? ''))} 把「
              {renderValue(adjudication.from, true, undefined, 'from')}」改判为「{renderValue(adjudication.to, true, undefined, 'to')}」：
              {String(adjudication.reason ?? '')}
            </span>
          }
        />
      ) : null}

      {reviews.length > 0 ? (
        <div style={{ marginTop: 12 }}>
          <Typography.Text strong style={{ fontSize: 13 }}>
            人工复核轨迹
          </Typography.Text>
          <Table size="small" rowKey={(r) => String(r.id)} columns={reviewCols} dataSource={reviews} pagination={false} scroll={{ x: 'max-content' }} />
        </div>
      ) : null}
    </div>
  );
}

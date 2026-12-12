// 内容区只读面板：DataPanel（GET，支持 :id 路径参数），供操作型页面的 raw 只读面板复用。
// 写操作一律走 ops/ActionModal（弹窗表单），不再提供内嵌操作表单。
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Input, Space, Typography } from 'antd';
import { useState } from 'react';
import { apiGet } from '../api.js';
import { DataView } from './DataView.js';

function resolvePath(path: string, id: string): string {
  return path.replace(':id', encodeURIComponent(id));
}

function errText(e: unknown): string {
  const err = e as { message?: string; status?: number };
  if (err?.status === 403) return `无权访问（当前角色缺少该能力）：${err.message ?? '403'}`;
  if (err?.status === 401) return '会话失效，请重新登录。';
  return err?.message ?? '请求失败';
}

export interface DataPanelProps {
  title: string;
  note?: string;
  path: string; // 可含 :id
  idLabel?: string; // 提供则进入 id 输入模式
  query?: Record<string, string | number | undefined | null>;
}

export function DataPanel({ title, note, path, idLabel, query }: DataPanelProps) {
  const needsId = path.includes(':id');
  const [id, setId] = useState('');
  const [submitted, setSubmitted] = useState('');
  const ready = !needsId || submitted !== '';
  const activePath = needsId ? resolvePath(path, submitted) : path;

  const q = useQuery({
    queryKey: ['data', activePath, query ?? null],
    queryFn: () => apiGet(activePath, query),
    enabled: ready,
    retry: false,
  });

  return (
    <Card
      size="small"
      title={title}
      style={{ marginBottom: 16 }}
      extra={
        <Space>
          {needsId ? (
            <>
              <Input
                size="small"
                placeholder={idLabel ?? '编号'}
                value={id}
                onChange={(e) => setId(e.target.value)}
                style={{ width: 160 }}
                onPressEnter={() => setSubmitted(id)}
              />
              <Button size="small" type="primary" onClick={() => setSubmitted(id)}>
                查询
              </Button>
            </>
          ) : (
            <Button size="small" onClick={() => void q.refetch()}>
              刷新
            </Button>
          )}
        </Space>
      }
    >
      {note ? (
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: -4 }}>
          {note}
        </Typography.Paragraph>
      ) : null}
      {needsId && !ready ? (
        <Typography.Text type="secondary">输入{idLabel ?? '编号'}后点击「查询」。</Typography.Text>
      ) : q.isLoading ? (
        <Typography.Text type="secondary">加载中…</Typography.Text>
      ) : q.isError ? (
        <Alert type="warning" showIcon message={errText(q.error)} />
      ) : (
        <DataView data={q.data} />
      )}
    </Card>
  );
}

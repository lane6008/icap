// M3-07「确认赢单」表单内嵌的赢单门禁校验面板（替代原行内独立「赢单门禁校验」弹窗）。
// 口径：
//   · 只读刷新走 POST /toolbox/won-checklist（无需文件，不写业务表）；
//   · 「归档当前 PI 并校验」走 POST /won/checklist（先归档上方已选 PI 文件，再返回最新门禁）；
//   · 状态标签与汇总全部中文，不直出 missing 中的英文 key；不据 passed 禁用主提交（最终由服务端确认赢单门禁判定）。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { Alert, Button, Space, Table, Tag, Typography, message } from 'antd';
import { apiPost } from '../../api.js';
import { queryClient } from '../../queryClient.js';
import { errText } from './cells.js';

interface WonGateItemView {
  key: string;
  label: string;
  done: boolean;
}

interface WonGateData {
  inquiryId?: number;
  passed: boolean;
  items: WonGateItemView[];
}

export interface WonGatePanelProps {
  inquiryId: number | null;
  /** 表单中当前已选择的 PI / 合同凭证文件（FileField 写入的 base64 结构）。 */
  pi?: { name?: string; mime?: string; data?: string } | null;
  /** 外部递增触发重查（如主表单「确认赢单」提交成功后）。 */
  refreshToken?: number;
}

export function WonGatePanel({ inquiryId, pi, refreshToken = 0 }: WonGatePanelProps): ReactElement {
  const [data, setData] = useState<WonGateData | null>(null);
  const [loading, setLoading] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 请求序号：切换询盘编号或并发请求时，只采纳最后一次请求结果。 */
  const seqRef = useRef(0);

  const runCheck = useCallback(
    async (notify = false) => {
      if (!inquiryId) return;
      const seq = ++seqRef.current;
      setLoading(true);
      setError(null);
      try {
        const res = (await apiPost('/toolbox/won-checklist', { inquiryId })) as WonGateData;
        if (seq !== seqRef.current) return;
        setData(res);
        if (notify) message.success('赢单门禁已重新校验');
      } catch (e) {
        if (seq !== seqRef.current) return;
        setError(errText(e));
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    },
    [inquiryId],
  );

  useEffect(() => {
    if (!inquiryId) {
      seqRef.current += 1;
      setData(null);
      setError(null);
      return;
    }
    void runCheck();
  }, [inquiryId, refreshToken, runCheck]);

  const archiveAndCheck = async (): Promise<void> => {
    if (!inquiryId) return;
    if (!pi?.name || !pi?.data) {
      message.warning('请先在上方选择 PI / 合同凭证文件');
      return;
    }
    const seq = ++seqRef.current;
    setArchiving(true);
    setError(null);
    try {
      const res = (await apiPost('/won/checklist', { inquiryId, pi })) as WonGateData;
      if (seq === seqRef.current) {
        setData(res);
        message.success('PI 凭证已归档，赢单门禁已刷新');
      }
      void queryClient.invalidateQueries({ queryKey: ['ops'] });
    } catch (e) {
      if (seq === seqRef.current) setError(errText(e));
    } finally {
      setArchiving(false);
    }
  };

  const items = data?.items ?? [];
  const doneCount = items.filter((i) => i.done).length;
  const undoneLabels = items.filter((i) => !i.done).map((i) => i.label);
  const hasPi = Boolean(pi?.name && pi?.data);

  return (
    <div style={{ marginTop: 2, marginBottom: 12, padding: 12, border: '1px solid #e8e8e8', borderRadius: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
        <Space size={8}>
          <Typography.Text strong style={{ fontSize: 13 }}>
            赢单门禁校验
          </Typography.Text>
          {data ? (
            data.passed ? (
              <Tag color="green">全部完成（{doneCount} / {items.length} 项）</Tag>
            ) : (
              <Tag color="orange">已完成 {doneCount} / {items.length} 项</Tag>
            )
          ) : (
            <Tag>待校验</Tag>
          )}
        </Space>
        <Space size={8}>
          <Button size="small" loading={loading} disabled={!inquiryId || archiving} onClick={() => void runCheck(true)}>
            刷新门禁校验
          </Button>
          <Button size="small" loading={archiving} disabled={!inquiryId || !hasPi || loading} onClick={() => void archiveAndCheck()}>
            归档当前 PI 并校验
          </Button>
        </Space>
      </div>

      {!inquiryId ? (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          请先填写有效的询盘编号后再进行门禁校验。
        </Typography.Text>
      ) : null}
      {inquiryId && loading && !data ? (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          正在查询赢单门禁…
        </Typography.Text>
      ) : null}
      {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 8 }} /> : null}

      {data ? (
        <>
          <Table<WonGateItemView>
            size="small"
            rowKey="key"
            pagination={false}
            dataSource={items}
            style={{ marginBottom: 8 }}
            columns={[
              { title: '凭证项', dataIndex: 'label' },
              {
                title: '状态',
                dataIndex: 'done',
                width: 92,
                render: (v: boolean) => (v ? <Tag color="green">已完成</Tag> : <Tag>未完成</Tag>),
              },
            ]}
          />
          <div style={{ fontSize: 12, marginBottom: 4 }}>
            {undoneLabels.length > 0 ? (
              <Typography.Text type="secondary">
                尚未完成：{undoneLabels.join('、')}
              </Typography.Text>
            ) : (
              <Typography.Text type="secondary">所列凭证项均已核对完成。</Typography.Text>
            )}
          </div>
        </>
      ) : null}

      <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>
        提示：收款条款确认、定金到账、交期方案三项暂未接入系统权威数据源，需线下核实；此处结果供提交前核对参考，
        不替代最终确认门禁——点击底部「确认赢单」会自动归档所选 PI 并提交服务端确认（非本人确认、已批报价与阶段凭证等硬门仍由服务端判定）。
      </Typography.Paragraph>
    </div>
  );
}

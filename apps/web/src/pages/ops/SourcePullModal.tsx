// M2-03 采集数据源「手动拉取」弹窗（业务口）：两种模式共用一套「逐个拉取 + 汇总结果」逻辑。
//  - mode='all'  ：对「本页已启用可拉取的数据源」各拉取一次（手动全量拉取）。
//  - mode='select'：弹框内多选已启用可拉取的数据源，只拉所选（手动选择渠道拉取）。
// 拉取复用既有行内接口 POST /ingest/pull/:channel_type?sourceId=（inquiry:ingest），前端按源串行调用后汇总，
// 不新增后端端点。结果逐源提示：拉取成功 / 拉取失败 / 拉取降级（部分错误）+ 新增询盘线索 N 条。
// 口径对齐行内「手动拉取」（ACT_PULL_SOURCE_ROW）：展会名片需专用多步采集弹窗、Gemini 为背调取证源，均不纳入批量拉取。
import { useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { Alert, Button, Modal, Select, Space, Spin, Tag, Typography } from 'antd';
import { CheckCircleFilled, CloseCircleFilled, ExclamationCircleFilled } from '@ant-design/icons';
import { apiGet, apiPost } from '../../api.js';
import { valueLabel } from './labels.js';

interface SourceRow {
  id: number;
  label: string;
  channelType: string;
}

type PullStatus = 'success' | 'degraded' | 'failed';

interface PullOutcome {
  id: number;
  label: string;
  channelCn: string;
  status: PullStatus;
  ingested: number;
  errors: string[];
}

export interface SourcePullModalProps {
  open: boolean;
  /** 'all'=手动全量拉取（拉全部已启用源）；'select'=手动选择渠道拉取（只拉所选）。 */
  mode: 'all' | 'select';
  onClose: () => void;
  /** 拉取完成后回调（刷新列表：拉取会更新各源健康度与上次拉取时间）。 */
  onDone?: () => void;
}

/** 渠道中文（取自 channel_type 值映射），缺映射时回落原码。 */
const channelCn = (channelType: string): string => valueLabel('channel_type', channelType) || channelType;

export function SourcePullModal({ open, mode, onClose, onDone }: SourcePullModalProps): ReactElement {
  const [loading, setLoading] = useState(false);
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<PullOutcome[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 每次打开重置并拉一次「已启用可拉取」的数据源（与本页列表同 scenario 口径）
  useEffect(() => {
    if (!open) return;
    setSelected([]);
    setResults(null);
    setError(null);
    setLoading(true);
    void (async () => {
      try {
        const data = await apiGet<Record<string, unknown>[]>('/ingest/sources', { scenario: 'inquiry_collect' });
        const rows = (Array.isArray(data) ? data : []).filter(
          (r) =>
            r.enabled !== false &&
            r.channel_type !== 'card' &&
            r.channel_type !== 'gemini_search' &&
            r.channel_type !== 'customs_data',
        );
        setSources(
          rows.map((r) => ({ id: Number(r.id), label: String(r.label ?? ''), channelType: String(r.channel_type ?? '') })),
        );
      } catch (e) {
        setError((e as Error).message ?? '数据源读取失败');
      } finally {
        setLoading(false);
      }
    })();
  }, [open]);

  const options = useMemo(
    () => sources.map((s) => ({ value: s.id, label: `${channelCn(s.channelType)} · ${s.label}` })),
    [sources],
  );
  const targets = mode === 'all' ? sources : sources.filter((s) => selected.includes(s.id));
  const totalIngested = results?.reduce((sum, r) => sum + r.ingested, 0) ?? 0;

  const run = async (): Promise<void> => {
    if (targets.length === 0) {
      setError(mode === 'all' ? '当前没有可拉取的已启用数据源' : '请先选择至少一个数据源');
      return;
    }
    setRunning(true);
    setError(null);
    setResults(null);
    const out: PullOutcome[] = [];
    for (const s of targets) {
      const cn = channelCn(s.channelType);
      try {
        // sourceId 走 query（既有行内拉取口径）：逐个源带上自己的编号读各自的采集参数并回写健康度
        const r = await apiPost<{ ingested?: number; degraded?: boolean; errors?: string[] }>(
          `/ingest/pull/${encodeURIComponent(s.channelType)}?sourceId=${s.id}`,
        );
        const ingested = Number(r?.ingested ?? 0);
        const errors = Array.isArray(r?.errors) ? r.errors : [];
        const status: PullStatus = r?.degraded === true ? 'failed' : errors.length > 0 ? 'degraded' : 'success';
        out.push({ id: s.id, label: s.label, channelCn: cn, status, ingested, errors });
      } catch (e) {
        out.push({ id: s.id, label: s.label, channelCn: cn, status: 'failed', ingested: 0, errors: [(e as Error).message ?? '拉取失败'] });
      }
      // 边拉边出，让用户看到进度
      setResults([...out]);
    }
    setRunning(false);
    onDone?.();
  };

  const statusTag = (status: PullStatus): ReactElement => {
    if (status === 'success')
      return <Tag icon={<CheckCircleFilled />} color="success">拉取成功</Tag>;
    if (status === 'degraded')
      return <Tag icon={<ExclamationCircleFilled />} color="warning">拉取降级</Tag>;
    return <Tag icon={<CloseCircleFilled />} color="error">拉取失败</Tag>;
  };

  const footer = (): ReactElement => {
    if (results) {
      return (
        <Space>
          <Button type="primary" onClick={onClose}>
            完成
          </Button>
        </Space>
      );
    }
    return (
      <Space>
        <Button onClick={onClose} disabled={running}>
          取消
        </Button>
        <Button
          type="primary"
          loading={running}
          disabled={loading || targets.length === 0}
          onClick={() => void run()}
        >
          {mode === 'all' ? '开始全量拉取' : `拉取所选（${selected.length}）`}
        </Button>
      </Space>
    );
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={mode === 'all' ? '手动全量拉取' : '手动选择渠道拉取'}
      width={640}
      centered
      destroyOnHidden
      maskClosable={!running}
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 8 } }}
      footer={footer()}
    >
      <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: -4 }}>
        {mode === 'all'
          ? '对下方已启用且可拉取的数据源各手动拉取一次（展会名片、背调取证源不在此列）。定时采集照常进行，此操作仅临时补拉一次。'
          : '在下方多选已启用且可拉取的数据源，仅对所选数据源各拉取一次。'}
      </Typography.Paragraph>

      {!results ? (
        loading ? (
          <div style={{ textAlign: 'center', padding: 24 }}>
            <Spin />
            <div style={{ marginTop: 8, color: '#86909c', fontSize: 12 }}>正在读取数据源…</div>
          </div>
        ) : sources.length === 0 ? (
          <Alert type="warning" showIcon message="当前没有已启用且可拉取的数据源" />
        ) : mode === 'select' ? (
          <div style={{ marginTop: 8 }}>
            <Typography.Text style={{ fontSize: 13 }}>选择要拉取的数据源</Typography.Text>
            <Select
              mode="multiple"
              allowClear
              style={{ width: '100%', marginTop: 6 }}
              placeholder="可多选"
              options={options}
              value={selected}
              onChange={(v) => setSelected(v as number[])}
              optionFilterProp="label"
              maxTagCount="responsive"
            />
          </div>
        ) : (
          <Space direction="vertical" size={4} style={{ width: '100%', marginTop: 8 }}>
            <Typography.Text strong style={{ fontSize: 13 }}>
              将拉取以下 {sources.length} 个数据源
            </Typography.Text>
            {sources.map((s) => (
              <Typography.Text key={s.id} style={{ fontSize: 12 }}>
                · {channelCn(s.channelType)} · {s.label}
              </Typography.Text>
            ))}
          </Space>
        )
      ) : (
        <Space direction="vertical" size={8} style={{ width: '100%', marginTop: 8 }}>
          <Typography.Text strong style={{ fontSize: 13 }}>
            拉取结果（{results.length} 个数据源，新增询盘线索合计 {totalIngested} 条）
          </Typography.Text>
          {results.map((r) => (
            <div key={r.id} style={{ border: '1px solid #f0f0f0', borderRadius: 6, padding: '8px 12px' }}>
              <Space size={8} wrap>
                <Typography.Text strong style={{ fontSize: 13 }}>
                  {r.channelCn} · {r.label}
                </Typography.Text>
                {statusTag(r.status)}
                <Typography.Text style={{ fontSize: 13 }}>新增询盘线索 {r.ingested} 条</Typography.Text>
              </Space>
              {r.errors.length > 0 ? (
                <Typography.Paragraph type="secondary" style={{ fontSize: 12, margin: '4px 0 0' }}>
                  {r.status === 'failed' ? '失败原因' : '提示'}：{r.errors.join('；')}
                </Typography.Paragraph>
              ) : null}
            </div>
          ))}
        </Space>
      )}

      {error ? <Alert type="error" showIcon message={error} style={{ marginTop: 12 }} onClose={() => setError(null)} closable /> : null}
    </Modal>
  );
}

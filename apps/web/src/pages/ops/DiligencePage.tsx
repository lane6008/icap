// M3 背调工作台（menu.ts 的 M3/diligence-detail 叶子 render='diligence' 走本页，不用通用 PageSpec 渲染）。
// 上下两区：
//  a) 本条线索：由「转化漏斗」行内点「背调」跳转过来（URL 带 ?focus=<询盘编号>&act=run）定位该询盘并自动弹开「背调」表单；
//     已背调 → 回显背调报告（灯色/红线/证据链/数据源）与背调状态，统一一个「改判」动作（弹窗内选结论：
//             通过 / 不通过 / 提交上级审核，红线另有人工放行）+「重新发起背调」；理由必填留痕；
//     未背调 → 直接「发起背调」（选数据源 → 取证 → 生成报告，失败渠道可在弹窗内单独重试）。
//  b) 已背调的询盘线索：只列本人有权查看且已有背调报告的询盘，行内「询盘详情 / 背调报告 / 改判 / 重新背调」。
//     行内改判直接用列表行的报告快照（report_id / review_status / redline）开弹窗，不依赖上区详情接口。
// 纪律：背调阶段不做触达门校验（触达门属发件前动作，在「跟单」页随草稿自动回显、发送时服务端硬拦）；页面一律中文，不直出字段码与英文枚举。
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Button, Card, Descriptions, Input, Modal, Radio, Space, Table, Tag, Tooltip, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { apiGet, apiPost } from '../../api.js';
import { valueLabel } from './labels.js';
import { DetailModal } from './DetailModal.js';
import { DiligenceRunModal, LAYER_CN, LIGHT_CN, LIGHT_COLOR } from './DiligenceRunModal.js';

/** 上区聚焦卡用到的询盘标识行（来自下区列表行或 URL focus 深链）。 */
interface RunTarget {
  id: number;
  customer_id?: number;
  channel?: string;
}

/**
 * 改判弹窗的目标：字段全部取自报告行快照（列表行或上区详情），打开弹窗不需要额外请求。
 */
interface ReviewTarget {
  reportId: number;
  inquiryId: number;
  reviewStatus: string;
  redline: boolean;
}

interface ReportedRow {
  inquiry_id: number;
  raw_id?: number | null;
  subject?: string | null;
  channel?: string | null;
  level?: string | null;
  customer_id?: number | null;
  owner_name?: string | null;
  current_status?: string | null;
  report_id: number;
  light?: string | null;
  redline?: boolean | null;
  review_status?: string | null;
  scheme?: string | null;
  coverage?: string | null;
  report_created_at?: string | null;
  diligence_status?: string | null;
}

interface EvidenceRow {
  layer: string;
  conclusion: string;
  source: string;
  verified?: boolean;
  notFound?: boolean;
}

const STATUS_COLOR: Record<string, string> = {
  已背调: 'success',
  待确认: 'warning',
  背调不通过: 'error',
  上级审核中: 'processing',
  已改判: 'processing',
  红线待处理: 'error',
};

/**
 * 背调状态中文（与后端 listReported / domain diligenceStatusLabel 同口径）。
 * 注：web 不依赖 @icap/domain，下方三张表是 domain 的镜像，改口径必须两边同步。
 */
function statusCn(reviewStatus: unknown, redline: unknown): string {
  const s = String(reviewStatus ?? 'pending');
  // 红线只在尚未出人工结论时接管标题（已改判/不通过/送上级一律按结论展示）
  if (redline === true && s === 'pending') return '红线待处理';
  if (s === 'approved') return '已背调';
  if (s === 'rejected') return '背调不通过';
  if (s === 'escalated') return '上级审核中';
  if (s === 'overridden') return '已改判';
  return '待确认';
}

/** 改判结论（镜像 domain REVIEW_ACTION_CN / REVIEW_ACTION_TARGET）：动作→落库状态 + 后果说明。 */
const REVIEW_OPTIONS: { to: string; label: string; hint: string }[] = [
  { to: 'approved', label: '通过（确认可开发）', hint: '放行主动触达；红线报告不可选此项' },
  { to: 'rejected', label: '不通过（不可开发）', hint: '拦截主动触达，列表落「S4背调未通过」；不自动改阶段' },
  { to: 'escalated', label: '提交上级审核', hint: '落「提交上级」待办（≤4 工作小时），本条结论暂不生效' },
  { to: 'overridden', label: '人工放行（解除红线）', hint: '仅红线报告：解除首响挂起、允许阶段推进；主动发信仍拦' },
];

/** 可改判的目标状态（镜像 domain REVIEW_TRANSITIONS：同态重复提交不算改判）。 */
const REVIEW_NEXT: Record<string, string[]> = {
  pending: ['approved', 'rejected', 'escalated', 'overridden'],
  approved: ['rejected', 'escalated', 'overridden'],
  rejected: ['approved', 'escalated', 'overridden'],
  escalated: ['approved', 'rejected', 'overridden'],
  overridden: ['approved', 'rejected', 'escalated'],
};

/** 某份报告当前可选的改判结论：同态不是改判、红线不得判为通过（与后端 domain 同口径）。 */
function nextReviewTos(reviewStatus: string, redline: boolean): string[] {
  const next: string[] = REVIEW_NEXT[reviewStatus] ?? ['approved', 'rejected', 'escalated', 'overridden'];
  return next.filter((to) => !(to === 'approved' && redline));
}

/**
 * 证据链归一：契约是 EvidenceItem[]（八层），但旧种子行曾把 evidence 存成 {"registry":"..."} 这类对象，
 * 直接 Array.isArray 判空会让页面出现「有报告却看不到证据链」。此处兜底把对象键值转成行，
 * 并一律标为未验证（不静默当作已核实）；数组契约行为不变。
 */
function normalizeEvidence(raw: unknown): EvidenceRow[] {
  if (Array.isArray(raw)) return raw as EvidenceRow[];
  if (raw && typeof raw === 'object') {
    return Object.entries(raw as Record<string, unknown>).map(([k, v]) => ({
      layer: LAYER_CN[k] ? k : 'entity',
      conclusion: String(v),
      source: '历史登记（未记录出处）',
      verified: false,
    }));
  }
  return [];
}

export function DiligencePage({ readOnly = false }: { readOnly?: boolean }): ReactElement {
  const queryClient = useQueryClient();
  const [sp] = useSearchParams();
  const focus = sp.get('focus') ?? '';
  const focusId = Number(focus);
  // 深链 act：M3-01 行内「背调」跳转带 act=run，除定位本询盘外还要自动弹开背调表单；f_channel / f_customerId 为跳转行带来的预填值。
  const act = sp.get('act') ?? '';
  const fillChannel = sp.get('f_channel') ?? '';
  const fillCustomerId = Number(sp.get('f_customerId'));
  // 上区聚焦询盘：优先取深链 focus，其次由下区「重新背调 / 背调报告」点击带入；允许手动输入编号查询。
  const [targetId, setTargetId] = useState<number | null>(Number.isInteger(focusId) && focusId > 0 ? focusId : null);
  const [draftId, setDraftId] = useState('');
  const [run, setRun] = useState<{ row: Record<string, unknown> | null } | null>(null);
  const [detail, setDetail] = useState<{ title: string; path: string } | null>(null);
  const [review, setReview] = useState<ReviewTarget | null>(null);
  const [reviewTo, setReviewTo] = useState('approved');
  const [reviewReason, setReviewReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (Number.isInteger(focusId) && focusId > 0) setTargetId(focusId);
  }, [focusId]);

  // act=run 深链：定位到本询盘即自动弹开「背调」表单（选数据源 → 取证 → 生成报告），询盘/渠道/客户按跳转行预填。
  // 只弹一次（autoRunRef 守门），关闭弹窗或下区列表刷新都不再复弹；只读视图不弹（无背调发起权限）。
  const autoRunRef = useRef<string | null>(null);
  useEffect(() => {
    if (readOnly || act !== 'run') return;
    if (!Number.isInteger(focusId) || focusId <= 0) return;
    if (autoRunRef.current === String(focusId)) return;
    autoRunRef.current = String(focusId);
    setRun({
      row: {
        id: focusId,
        ...(fillChannel ? { channel: fillChannel } : {}),
        ...(Number.isInteger(fillCustomerId) && fillCustomerId > 0 ? { customer_id: fillCustomerId } : {}),
      },
    });
  }, [readOnly, act, focusId, fillChannel, fillCustomerId]);

  const listQ = useQuery({
    queryKey: ['diligence-reports'],
    queryFn: () => apiGet<ReportedRow[]>('/diligence/reports'),
    retry: false,
  });
  const focusQ = useQuery({
    queryKey: ['diligence-by-inquiry', targetId],
    queryFn: () => apiGet<{ report: Record<string, unknown> | null }>(`/diligence/by-inquiry/${targetId}`),
    enabled: targetId != null,
    retry: false,
  });

  const rows = useMemo(() => (Array.isArray(listQ.data) ? listQ.data : []), [listQ.data]);
  const report = focusQ.data?.report ?? null;
  const reportId = report ? Number(report.id) : null;
  const light = String(report?.light ?? '');
  const redline = report?.redline === true;
  const status = report ? statusCn(report.review_status, report.redline) : null;
  const evidence: EvidenceRow[] = normalizeEvidence(report?.evidence);
  const reasons: string[] = Array.isArray(report?.reasons) ? (report!.reasons as string[]).map(String) : [];
  const usedSources: Record<string, unknown>[] = Array.isArray(report?.sources) ? (report!.sources as Record<string, unknown>[]) : [];
  /** 上区按钮所需的询盘标识：优先列表行，回落仅按编号（手动查询时）。 */
  const targetRow = useMemo<RunTarget | null>(() => {
    if (targetId == null) return null;
    const hit = rows.find((r) => r.inquiry_id === targetId);
    return { id: targetId, customer_id: hit?.customer_id ?? undefined, channel: hit?.channel ?? undefined };
  }, [targetId, rows]);

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['diligence-reports'] });
    void queryClient.invalidateQueries({ queryKey: ['diligence-by-inquiry'] });
    void queryClient.invalidateQueries({ queryKey: ['ops'] });
  };

  /** 打开改判弹窗：默认选中第一个可用结论（待确认且非红线即「通过」，与旧「确认通过」等效）。 */
  const openReview = (target: ReviewTarget): void => {
    setReviewTo(nextReviewTos(target.reviewStatus, target.redline)[0] ?? 'escalated');
    setReviewReason('');
    setReview(target);
  };

  /** 提交改判：结论 + 理由（必填留痕）；后端同口径校验状态机与红线约束。 */
  const submitReview = async (): Promise<void> => {
    if (review == null) return;
    if (!reviewReason.trim()) {
      message.warning('改判必须填写理由（留痕）');
      return;
    }
    setBusy(true);
    try {
      const res = await apiPost<{ statusLabel?: string; escalation?: { queueId: number } }>(`/diligence/${review.reportId}/review`, {
        to: reviewTo,
        reason: reviewReason.trim(),
      });
      message.success(
        reviewTo === 'escalated'
          ? '已提交上级审核（已落上级待办，4 工作小时内判定）'
          : `已改判为「${res?.statusLabel ?? statusCn(reviewTo, review.redline)}」并留痕`,
      );
      setReview(null);
      setReviewReason('');
      refresh();
    } catch (e) {
      message.error((e as Error).message || '改判失败');
    } finally {
      setBusy(false);
    }
  };

  /** 上区按钮所需的报告行标识（未背调时为 null）。 */
  const currentReviewTarget: ReviewTarget | null =
    reportId == null
      ? null
      : {
          reportId,
          inquiryId: Number(report?.inquiry_id ?? targetId ?? 0),
          reviewStatus: String(report?.review_status ?? 'pending'),
          redline,
        };

  /** 改判弹窗内的可选结论与当前结论中文（按弹窗目标算，上区与列表行共用同一弹窗）。 */
  const reviewTos = review ? nextReviewTos(review.reviewStatus, review.redline) : [];
  const reviewStatusCn = review ? statusCn(review.reviewStatus, review.redline) : '';

  const openRun = (row: RunTarget | null): void =>
    setRun({ row: row ? { id: row.id, customer_id: row.customer_id, channel: row.channel } : null });

  const columns: ColumnsType<ReportedRow> = [
    { title: '询盘编号', dataIndex: 'inquiry_id', width: 90 },
    { title: '主题', dataIndex: 'subject', width: 220, render: (v: string | null) => v ?? '—' },
    { title: '渠道', dataIndex: 'channel', width: 110, render: (v: string | null) => (v ? valueLabel('channel_type', v) : '—') },
    { title: '等级', dataIndex: 'level', width: 70, render: (v: string | null) => v ?? '—' },
    { title: '归属人', dataIndex: 'owner_name', width: 90, render: (v: string | null) => v ?? '未分配' },
    { title: '报告编号', dataIndex: 'report_id', width: 90 },
    {
      title: '风险灯',
      dataIndex: 'light',
      width: 120,
      render: (v: string | null) => <Tag color={LIGHT_COLOR[String(v)] ?? 'default'}>{LIGHT_CN[String(v)] ?? v ?? '—'}</Tag>,
    },
    { title: '红线', dataIndex: 'redline', width: 80, render: (v: boolean | null) => (v ? <Tag color="error">命中</Tag> : <Tag>未命中</Tag>) },
    {
      title: '背调状态',
      dataIndex: 'diligence_status',
      width: 110,
      render: (v: string | null) => <Tag color={STATUS_COLOR[String(v)] ?? 'default'}>{v ?? '—'}</Tag>,
    },
    { title: '当前状态', dataIndex: 'current_status', width: 130, render: (v: string | null) => v ?? '—' },
    { title: '生成时间', dataIndex: 'report_created_at', width: 160, render: (v: string | null) => (v ? new Date(v).toLocaleString('zh-CN') : '—') },
    {
      title: '操作',
      key: 'ops',
      render: (_v: unknown, r) => (
        <Space size={4} wrap>
          <Button
            type="link"
            size="small"
            disabled={r.raw_id == null}
            onClick={() => (r.raw_id != null ? setDetail({ title: '询盘详情', path: `/ingest/raw/${String(r.raw_id)}` }) : message.warning('该询盘没有原始件记录'))}
          >
            询盘详情
          </Button>
          <Button
            type="link"
            size="small"
            onClick={() => {
              setTargetId(r.inquiry_id);
              setDetail({ title: `背调报告 #${r.report_id}`, path: `/diligence/${r.report_id}` });
            }}
          >
            背调报告
          </Button>
          <Button
            type="link"
            size="small"
            disabled={readOnly}
            onClick={() => {
              setTargetId(r.inquiry_id);
              openReview({
                reportId: Number(r.report_id),
                inquiryId: Number(r.inquiry_id),
                reviewStatus: String(r.review_status ?? 'pending'),
                redline: r.redline === true,
              });
            }}
          >
            改判
          </Button>
          <Button type="link" size="small" onClick={() => { setTargetId(r.inquiry_id); openRun({ id: r.inquiry_id, customer_id: r.customer_id ?? undefined, channel: r.channel ?? undefined }); }}>
            重新背调
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div>
      {/* ── a 区：本条线索 ── */}
      <Card
        size="small"
        title="本条线索"
        style={{ marginBottom: 16 }}
        extra={
          <Space size={8} wrap>
            <Input
              size="small"
              style={{ width: 150 }}
              placeholder="询盘编号，如 2061"
              value={draftId}
              onChange={(e) => setDraftId(e.target.value)}
              onPressEnter={() => {
                const n = Number(draftId);
                if (Number.isInteger(n) && n > 0) setTargetId(n);
                else message.warning('请输入正确的询盘编号');
              }}
            />
            <Button size="small" onClick={() => { const n = Number(draftId); if (Number.isInteger(n) && n > 0) setTargetId(n); else message.warning('请输入正确的询盘编号'); }}>
              查询
            </Button>
          </Space>
        }
      >
        {targetId == null ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            从「转化漏斗」行内点「背调」跳过来会自动定位该询盘；也可在右上输入询盘编号查询，或在下区列表点「重新背调」。
          </Typography.Text>
        ) : (
          <>
            <div style={{ marginBottom: 12 }}>
              <Space size={8} wrap>
                <Typography.Text strong style={{ fontSize: 13 }}>
                  询盘 #{targetId}
                </Typography.Text>
                {report ? (
                  <>
                    <Tag color={LIGHT_COLOR[light] ?? 'default'}>{LIGHT_CN[light] ?? light}</Tag>
                    {redline ? <Tag color="error">命中红线</Tag> : <Tag>未命中红线</Tag>}
                    <Tag color={STATUS_COLOR[String(status)] ?? 'default'}>{status}</Tag>
                  </>
                ) : (
                  <Tag>未背调</Tag>
                )}
              </Space>
            </div>

            {focusQ.isLoading ? (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>正在读取背调报告…</Typography.Text>
            ) : report ? (
              <>
                <Typography.Text strong style={{ fontSize: 13 }}>已完成背调（报告 #{reportId}）</Typography.Text>
                <Descriptions size="small" column={4} style={{ marginTop: 8 }} styles={{ label: { fontSize: 12 } }}>
                  <Descriptions.Item label="风险灯">{LIGHT_CN[light] ?? light}</Descriptions.Item>
                  <Descriptions.Item label="红线">{redline ? '命中' : '未命中'}</Descriptions.Item>
                  <Descriptions.Item label="背调状态">{status}</Descriptions.Item>
                  <Descriptions.Item label="方案">{valueLabel('scheme', report.scheme)}</Descriptions.Item>
                  <Descriptions.Item label="名单覆盖">{valueLabel('coverage', report.coverage)}</Descriptions.Item>
                  <Descriptions.Item label="首响计时">{report.sla_paused ? '已挂起' : '正常'}</Descriptions.Item>
                  <Descriptions.Item label="耗时">{String(report.duration_ms ?? '—')} ms</Descriptions.Item>
                  <Descriptions.Item label="生成时间">
                    {report.created_at ? new Date(String(report.created_at)).toLocaleString('zh-CN') : '—'}
                  </Descriptions.Item>
                </Descriptions>

                {reasons.length > 0 ? (
                  <Typography.Paragraph type="secondary" style={{ fontSize: 12, margin: '8px 0 0' }}>
                    判定依据：{reasons.join('；')}
                  </Typography.Paragraph>
                ) : null}
                {usedSources.length > 0 ? (
                  <Typography.Paragraph type="secondary" style={{ fontSize: 12, margin: '6px 0 0' }}>
                    取证数据源：
                    {usedSources
                      .map((s) =>
                        String(s.channel) === 'supplement'
                          ? `补充网址 ${String(s.url ?? s.label)}（${s.region === 'sg' ? '境外取证' : '境内直连'}）`
                          : `${String(s.label)}（${s.region === 'sg' ? '新加坡采集' : '广州采集'}）`,
                      )
                      .join('、')}
                  </Typography.Paragraph>
                ) : null}

                <Table<EvidenceRow>
                  size="small"
                  style={{ marginTop: 10 }}
                  pagination={false}
                  rowKey={(r) => `${r.layer}`}
                  dataSource={evidence}
                  columns={[
                    { title: '证据层', dataIndex: 'layer', width: 110, render: (v: string) => LAYER_CN[v] ?? v },
                    { title: '结论', dataIndex: 'conclusion', ellipsis: true },
                    { title: '取证来源', dataIndex: 'source', width: 200, ellipsis: true },
                    {
                      title: '状态',
                      dataIndex: 'verified',
                      width: 96,
                      render: (_v: boolean | undefined, r: EvidenceRow) =>
                        r.verified ? <Tag color="success">已验证</Tag> : r.notFound ? <Tag>未查到</Tag> : <Tag color="warning">待取证</Tag>,
                    },
                  ]}
                />

                <Space style={{ marginTop: 12 }} wrap>
                  <Tooltip title={readOnly ? '只读视图：你具备查看权限，但不具备背调审核（diligence:review）权限' : undefined}>
                    <Button
                      type="primary"
                      disabled={readOnly || currentReviewTarget == null || nextReviewTos(currentReviewTarget.reviewStatus, redline).length === 0}
                      loading={busy}
                      onClick={() => currentReviewTarget != null && openReview(currentReviewTarget)}
                    >
                      改判
                    </Button>
                  </Tooltip>
                  <Button disabled={readOnly} onClick={() => openRun(targetRow)}>
                    重新发起背调
                  </Button>
                </Space>
                {!readOnly ? (
                  <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8 }}>
                    改判是人工覆写背调结论的留痕动作（理由必填，原始取证不被覆写）：
                    {redline
                      ? '当前命中红线，不可判「通过」（只能提交上级审核、人工放行或判为不通过）。'
                      : '「通过」才放行主动触达；「不通过」只拦触达不改阶段；「提交上级审核」本条结论暂不生效。'}
                  </Typography.Paragraph>
                ) : null}
              </>
            ) : (
              <>
                <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
                  该询盘尚未背调：背调采集只能手动发起（先选数据源，再开始取证并生成报告）。
                </Typography.Paragraph>
                <Button type="primary" disabled={readOnly} onClick={() => openRun(targetRow)}>
                  发起背调
                </Button>
              </>
            )}
          </>
        )}
      </Card>

      {/* ── b 区：已背调的询盘线索 ── */}
      <Card
        size="small"
        title="已背调的询盘线索"
        extra={
          <Button size="small" disabled={readOnly} onClick={() => openRun(null)}>
            发起背调
          </Button>
        }
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 10 }}>
          只列你有权查看、且已有背调报告的询盘（结论取每条的最新一份报告）；未背调的线索请在「转化漏斗」处理。
        </Typography.Paragraph>
        <Table<ReportedRow>
          size="small"
          rowKey={(r) => `inq-${r.inquiry_id}`}
          loading={listQ.isLoading}
          dataSource={rows}
          columns={columns}
          scroll={{ x: 'max-content' }}
          pagination={{ pageSize: 20, showSizeChanger: true }}
          locale={{ emptyText: listQ.isError ? '暂无背调报告，或后端接口未就绪' : '还没有已背调的询盘线索' }}
        />
      </Card>

      {/* 重新发起 / 首次发起背调：选源 → 取证 → 渠道成败与重试 → 生成报告 */}
      <DiligenceRunModal
        open={run !== null}
        row={run?.row ?? null}
        onClose={() => setRun(null)}
        onDone={() => {
          refresh();
          if (run?.row && run.row.id != null) setTargetId(Number(run.row.id));
        }}
      />

      {/* 询盘详情 / 背调报告：只读弹窗（原始件走可读版式，其余走通用列视图） */}
      {detail ? <DetailModal title={detail.title} path={detail.path} open onClose={() => setDetail(null)} /> : null}

      {/* 改判：统一入口（通过 / 不通过 / 提交上级审核 / 红线人工放行）+ 必填理由；上区按钮与列表行共用 */}
      {review ? (
        <Modal
          open
          onCancel={() => setReview(null)}
          title={`改判（询盘 ${review.inquiryId} · 报告 #${review.reportId}）`}
          okText="确认改判"
          cancelText="取消"
          confirmLoading={busy}
          centered
          destroyOnHidden
          onOk={() => void submitReview()}
        >
          <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
            当前结论「{reviewStatusCn}」。改判会覆写该报告的审核结论并留痕（原始取证与历史判定不被覆写）；置灰的结论表示与当前状态不构成合法迁移。
          </Typography.Paragraph>
          <Radio.Group value={reviewTo} onChange={(e) => setReviewTo(String(e.target.value))} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {REVIEW_OPTIONS.map((o) => {
              const off = !reviewTos.includes(o.to);
              const why =
                o.to === 'approved' && review.redline
                  ? '当前命中红线，不可判为通过（可提交上级审核、人工放行或判为不通过）'
                  : off
                    ? `当前已是「${reviewStatusCn}」，该结论不可重复提交`
                    : null;
              return (
                <Radio key={o.to} value={o.to} disabled={off}>
                  <span style={{ fontSize: 13 }}>{o.label}</span>
                  <Typography.Paragraph type="secondary" style={{ fontSize: 12, margin: '2px 0 0' }}>
                    {why ?? o.hint}
                  </Typography.Paragraph>
                </Radio>
              );
            })}
          </Radio.Group>
          <Input.TextArea
            rows={3}
            style={{ marginTop: 12 }}
            value={reviewReason}
            onChange={(e) => setReviewReason(e.target.value)}
            placeholder="例：已核对制裁名单为同名误命中，附营业执照与报关单佐证"
          />
        </Modal>
      ) : null}

      {/* 只读视图提示（改判按钮置灰原因另由 Tooltip 给出） */}
      {readOnly ? (
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 12 }}>
          只读视图：你有权查看背调报告，但不具备审核操作权限。
        </Typography.Paragraph>
      ) : null}
    </div>
  );
}

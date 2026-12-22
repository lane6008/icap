// 三视角今日工作台（WP-08 / M1-01…03）：市场工作台 / 销售工作台 / admin工作台。
// 视角由二级菜单传入固定 prop，不再页内切换；读 /api/workbench/today?view=，SSE /api/workbench/stream 实时刷新（≤1 分钟）。
// 分区（用户口径）：顶部统计 / 待处理队列 / 下属提交待我处理 / 今日新增 / 公海 / 异常 / 预警 / 本线规则全量。
// 预警红/黄/超时色标与后端 M6-06 同源（alert 字段直接映射）。
// 每条队列/异常事项都带处理入口：点击行或「去处理」直接跳到能处理它的那个页面并打开对应操作弹窗。
// 「提交上级 / 提交系统管理员」（M1-01-06 / M1-02-06）：行内按键 + 说明弹框（必填提交说明），
//   承接角色由后端 upperRole 推导并随 zones.escalationTarget 下发；已在链顶（gm/owner/system_admin）不下发 → 按键不渲染。
// 「手动刷新询盘采集」（M1-01-05）：市场工作台下发 zones.collectSources，可整批刷新或按数据源单独拉取。
// 管理工作台已并入部门工作台；admin工作台额外挂「跨境摆渡运维」区：后端只对 system_admin 下发 zones.ferry，
//   其他管理岗（含 gm/owner）拿到 null → 本区不渲染，也不泄漏任何摆渡数据。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Empty,
  Input,
  Modal,
  Popconfirm,
  Row,
  Segmented,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiPost } from '../api.js';
import { errText } from '../pages/ops/cells.js';
import { valueLabel } from '../pages/ops/labels.js';
import { useSession } from '../session.js';
import { AdvisoryPanel } from './AdvisoryPanel.js';
import { anomalyTarget, queueTarget, targetHref } from './queueTargets.js';

type View = 'marketing' | 'sales' | 'admin';
type AlertLevel = 'ok' | 'yellow' | 'red' | 'breached';
type EscalateKind = 'leader' | 'admin';

interface QueueItem {
  kind: string;
  refType: string;
  refId: number;
  title: string;
  level?: string | null;
  stage?: string | null;
  dueAt?: string | null;
  remainingWorkHours: number;
  alert: AlertLevel;
  reason?: string | null;
  /** 阶段超时提示：写明哪个环节将超时 / 已超时（M6 超时规则口径）；正常态为空。 */
  timeoutText?: string | null;
  opRef?: number | null;
  target?: { to: string; act?: string; label: string; focus?: number; fill?: Record<string, number> } | null;
  /** 升级队列专用：提交人姓名 / 承接角色。 */
  submittedBy?: string | null;
  assignedRole?: string | null;
}
interface AnomalyItem {
  kind: 'collection' | 'outbox';
  refId: number;
  label: string;
  status: string;
  lastAt: string | null;
  detail?: string | null;
}
interface StatItem {
  key: string;
  label: string;
  value: number;
  tone?: 'ok' | 'warn' | 'danger';
}
interface RuleHint {
  key: string;
  label: string;
  value: string;
  link?: string;
}
interface CollectSourceItem {
  id: number;
  label: string;
  channel: string;
  enabled: boolean;
  health: string;
  lastPullAt: string | null;
}
// 跨境摆渡运维区：后端只对 system_admin 下发（其他管理岗为 null），故渲染与否由数据决定。
interface FerryOpsItem {
  id: number;
  taskId: string;
  scenario: string;
  direction: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  reason: string | null;
  updatedAt: string | null;
}
interface FerryOpsZone {
  stats: { pending: number; running: number; success: number; failed: number; dead: number };
  ready: boolean;
  warnings: string[];
  items: FerryOpsItem[];
}
interface Zones {
  pendingQueue: QueueItem[];
  escalations: QueueItem[];
  todayNew: QueueItem[];
  publicPool: QueueItem[];
  anomalies: AnomalyItem[];
  alerts: QueueItem[];
  ruleHints: RuleHint[];
  stats: StatItem[];
  collectSources?: CollectSourceItem[];
  escalationTarget?: { role: string; dueWorkHours: number } | null;
  ferry?: FerryOpsZone | null;
}
interface WorkbenchResult {
  view: View;
  generatedAt: string;
  zones: Zones;
}
interface EscalateResult {
  queueId: number;
  queueType: string;
  assignedRole: string;
  assignedUserId: number | null;
  dueAt: string | null;
}
interface CollectResult {
  ingested: number;
  degraded: number;
  sources: { sourceId: number; channel: string; ingested: number; degraded: boolean; errors: string[] }[];
}

const API_BASE = (import.meta as unknown as { env?: { VITE_API_BASE?: string } }).env?.VITE_API_BASE ?? '/api';

const ALERT_BADGE: Record<AlertLevel, 'default' | 'warning' | 'error'> = {
  ok: 'default',
  yellow: 'warning',
  red: 'error',
  breached: 'error',
};
const TONE_COLOR: Record<NonNullable<StatItem['tone']>, string | undefined> = {
  ok: undefined,
  warn: '#d46b08',
  danger: '#cf1322',
};

// 四板块统一由 .wb-panel 定高（见 layout.css）；传入 scroll.y 只为开启 antd 的固定表头，
// 表体实际高度与滑动条由 .wb-panel .ant-table-body 的 max-height（!important）直接给定，不依赖 flex 链。
const PANEL_CLASS = 'wb-panel';
const TABLE_Y = 240;

function remainingText(h: number): string {
  if (!Number.isFinite(h)) return '—';
  if (h <= 0) return `超时 ${Math.round(-h)} 工作小时`;
  return `剩 ${Math.round(h)} 工作小时`;
}

/** 异常行 → 升级关联对象类型（与后端 review_queue.ref_type 合法取值同源）。 */
const anomalyRefType = (kind: AnomalyItem['kind']): string => (kind === 'outbox' ? 'outbox_event' : 'collection_source');

// 摆渡码值中文：全局 direction 字典是入站/出站语义（与摆渡去程/回程不同），故不走 valueLabel。
const FERRY_SCENARIO_CN: Record<string, string> = { inquiry_collect: '询盘数据采集', background_check: '背调采集' };
const FERRY_DIRECTION_CN: Record<string, string> = { outbound: '去程（广州→新加坡）', inbound: '回程（新加坡→广州）' };
const FERRY_STATUS_CN: Record<string, string> = {
  pending: '待处理', running: '执行中', success: '已成功', failed: '失败待重试', dead: '死信',
};
const FERRY_STATS_META: { key: 'pending' | 'running' | 'success' | 'failed' | 'dead'; label: string; color?: string }[] = [
  { key: 'pending', label: '待处理' },
  { key: 'running', label: '执行中' },
  { key: 'success', label: '已成功' },
  { key: 'failed', label: '失败待重试', color: '#d46b08' },
  { key: 'dead', label: '死信待处置', color: '#cf1322' },
];

function FerryOpsPanel({
  zone,
  busy,
  onRequeue,
  onGo,
}: {
  zone: FerryOpsZone;
  busy: boolean;
  onRequeue: (id: number) => void;
  onGo: (href: string) => void;
}) {
  return (
    <Card
      size="small"
      title="跨境摆渡运维（死信与异常任务处置）"
      extra={<Typography.Text type="secondary">仅系统管理员可见</Typography.Text>}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Row gutter={12}>
          {FERRY_STATS_META.map((s) => (
            <Col span={Math.floor(24 / FERRY_STATS_META.length)} key={s.key}>
              <Card size="small">
                <Statistic title={s.label} value={zone.stats[s.key]} valueStyle={{ fontSize: 20, color: s.color }} />
              </Card>
            </Col>
          ))}
        </Row>
        {!zone.ready && zone.warnings.length > 0 ? (
          <Alert
            type="warning"
            showIcon
            message="摆渡通道未就绪"
            description={
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {zone.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            }
          />
        ) : null}
        {zone.items.length > 0 ? (
          <Table<FerryOpsItem>
            size="small"
            rowKey="id"
            dataSource={zone.items}
            pagination={false}
            scroll={{ x: 'max-content', y: TABLE_Y }}
            columns={[
              { title: '任务编号', dataIndex: 'taskId', width: 210, ellipsis: true },
              { title: '场景', dataIndex: 'scenario', width: 120, render: (v: string) => FERRY_SCENARIO_CN[v] ?? v },
              { title: '方向', dataIndex: 'direction', width: 170, render: (v: string) => FERRY_DIRECTION_CN[v] ?? v },
              {
                title: '状态',
                dataIndex: 'status',
                width: 110,
                render: (v: string) => <Tag color={v === 'dead' ? 'red' : v === 'failed' ? 'orange' : 'blue'}>{FERRY_STATUS_CN[v] ?? v}</Tag>,
              },
              { title: '重试', key: 'attempts', width: 80, render: (_: unknown, r) => `${r.attempts}/${r.maxAttempts}` },
              { title: '归因', dataIndex: 'reason', ellipsis: true, render: (v: string | null) => v ?? '—' },
              {
                title: '操作',
                key: '__go',
                width: 110,
                render: (_: unknown, r) =>
                  r.status === 'dead' ? (
                    <Popconfirm
                      title="重放死信任务"
                      description="重置为待处理并清空重试计数，由 worker 重新领取（全程入审计）。确认重放？"
                      okText="重放"
                      cancelText="取消"
                      onConfirm={() => onRequeue(r.id)}
                    >
                      <Button type="link" size="small" loading={busy} onClick={(e) => e.stopPropagation()}>
                        重放
                      </Button>
                    </Popconfirm>
                  ) : (
                    <Button
                      type="link"
                      size="small"
                      onClick={(e) => {
                        e.stopPropagation();
                        onGo('/app/M9/ferry');
                      }}
                    >
                      去台账
                    </Button>
                  ),
              },
            ]}
          />
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无待处置的摆渡任务" />
        )}
      </Space>
    </Card>
  );
}

/**
 * 提交说明弹框（M1-01-06 / M1-02-06）：先讲清落到谁、时限多久，再强制填写说明后落单。
 * leader：一线→运营主管→市场部经理（销售线同理），本线到顶回落 gm→owner；
 * admin ：固定落 system_admin 待处理（采集 / 出站 / 背调等运行异常走这里）。
 */
function EscalateModal({
  ctx,
  targetRole,
  dueWorkHours,
  submitting,
  onCancel,
  onSubmit,
}: {
  ctx: { kind: EscalateKind; refType: string; refId: number; title: string } | null;
  targetRole: string | null;
  dueWorkHours: number;
  submitting: boolean;
  onCancel: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (ctx) setReason(''); // 每次开框都是新事项，不残留上一条说明
  }, [ctx]);
  const isAdmin = ctx?.kind === 'admin';
  const targetCn = isAdmin ? '系统管理员' : targetRole ? valueLabel('role', targetRole) : '上级';
  const ok = () => {
    const v = reason.trim();
    if (!v) {
      message.warning('请填写提交说明');
      return;
    }
    onSubmit(v);
  };
  return (
    <Modal
      centered
      open={Boolean(ctx)}
      title={isAdmin ? '提交系统管理员' : '提交上级'}
      okText={isAdmin ? '提交系统管理员' : `提交给${targetCn}`}
      cancelText="取消"
      confirmLoading={submitting}
      okButtonProps={{ disabled: reason.trim().length === 0 }}
      onOk={ok}
      onCancel={onCancel}
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 8 } }}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Typography.Text strong>{ctx?.title ?? ''}</Typography.Text>
        <Alert
          type={isAdmin ? 'info' : 'warning'}
          showIcon
          message={`事项将落为「${isAdmin ? '提交系统管理员待处理' : '提交上级待处理'}」队列，处理人：${targetCn}`}
          description={
            isAdmin
              ? `系统管理员在 admin工作台 认领处置，时限 ${dueWorkHours} 工作小时；原对象状态不变，处置结论回写后本条自动闭环。`
              : `AI 与本人均无法决定时逐级上送：一线→主管→部门经理（本线到顶转总经理/老板）。承接方须在 ${dueWorkHours} 工作小时内处理，超时进入预警。`
          }
        />
        <div>
          <Typography.Text>提交说明（必填，将随队列展示给处理人）</Typography.Text>
          <Input.TextArea
            rows={4}
            maxLength={500}
            showCount
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="例如：客户要求整柜到港交期低于产能上限，需上级确认是否接单"
          />
        </div>
      </Space>
    </Modal>
  );
}

/** 采集源清单弹框（M1-01-05）：整批刷新或按单个数据源拉取，展示健康度与上次拉取时间。 */
function CollectSourcesModal({
  open,
  sources,
  busyId,
  onClose,
  onPull,
}: {
  open: boolean;
  sources: CollectSourceItem[];
  busyId: number | 'all' | null;
  onClose: () => void;
  onPull: (sourceId?: number) => void;
}) {
  return (
    <Modal
      centered
      open={open}
      title="手动刷新询盘采集"
      footer={null}
      onCancel={onClose}
      width={860}
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 8 } }}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Space>
          <Button
            type="primary"
            loading={busyId === 'all'}
            onClick={() => onPull(undefined)}
            disabled={sources.length === 0}
          >
            刷新全部启用采集源
          </Button>
          <Typography.Text type="secondary">仅拉取场景含「询盘数据采集」的启用数据源；单源失败不阻断其余源（降级计数）。</Typography.Text>
        </Space>
        <Table<CollectSourceItem>
          size="small"
          rowKey="id"
          dataSource={sources}
          pagination={false}
          scroll={{ x: 'max-content', y: 320 }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无启用的采集数据源" /> }}
          columns={[
            { title: '数据源', dataIndex: 'label' },
            { title: '渠道', dataIndex: 'channel', width: 140, render: (v: string) => valueLabel('channel_type', v) },
            {
              title: '健康度',
              dataIndex: 'health',
              width: 100,
              render: (v: string) => (
                <Tag color={v === 'ok' ? 'green' : v === 'degraded' ? 'orange' : 'red'}>{valueLabel('health', v)}</Tag>
              ),
            },
            {
              title: '上次拉取',
              dataIndex: 'lastPullAt',
              width: 180,
              render: (v: string | null) => (v ? new Date(v).toLocaleString('zh-CN', { hour12: false }) : '从未拉取'),
            },
            {
              title: '操作',
              key: '__pull',
              width: 90,
              render: (_: unknown, r) => (
                <Button type="link" size="small" loading={busyId === r.id} onClick={() => onPull(r.id)}>
                  拉取
                </Button>
              ),
            },
          ]}
        />
      </Space>
    </Modal>
  );
}

function QueueTable({
  items,
  onGo,
  onEscalate,
  targetRole,
  showSubmitter,
  emptyText = '暂无待处理',
}: {
  items: QueueItem[];
  onGo: (href: string) => void;
  onEscalate?: (kind: EscalateKind, item: QueueItem) => void;
  targetRole?: string | null;
  showSubmitter?: boolean;
  emptyText?: string;
}) {
  return (
    <Table<QueueItem>
      size="small"
      rowKey={(r) => `${r.kind}-${r.refType}-${r.refId}`}
      dataSource={items}
      pagination={false}
      scroll={{ x: 'max-content', y: TABLE_Y }}
      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} /> }}
      onRow={(r) => {
        const t = queueTarget(r);
        return t ? { onClick: () => onGo(targetHref(t)), style: { cursor: 'pointer' } } : {};
      }}
      columns={[
        {
          title: '事项',
          dataIndex: 'title',
          render: (t: string, r) => (
            <Space>
              <Badge status={ALERT_BADGE[r.alert]} />
              <Typography.Text>{t}</Typography.Text>
            </Space>
          ),
        },
        { title: '等级', dataIndex: 'level', width: 76, render: (v?: string | null) => (v ? <Tag>{valueLabel('level', v)}</Tag> : '—') },
        { title: '阶段', dataIndex: 'stage', width: 110, render: (v?: string | null) => (v ? valueLabel('funnel_stage', v) : '—') },
        {
          title: '超时预警',
          dataIndex: 'timeoutText',
          width: 190,
          render: (v?: string | null) =>
            v ? <Typography.Text type={v.includes('已超时') ? 'danger' : 'warning'}>{v}</Typography.Text> : <Typography.Text type="secondary">—</Typography.Text>,
        },
        {
          title: 'SLA 剩余',
          dataIndex: 'remainingWorkHours',
          width: 140,
          render: (h: number, r) => <Typography.Text type={r.alert === 'ok' ? 'secondary' : 'danger'}>{remainingText(h)}</Typography.Text>,
        },
        ...(showSubmitter
          ? [
              {
                title: '提交人 / 承接',
                key: '__submitter',
                width: 170,
                render: (_: unknown, r: QueueItem) => (
                  <Space size={4}>
                    <Typography.Text>{r.submittedBy ?? '—'}</Typography.Text>
                    <Typography.Text type="secondary">→ {r.assignedRole ? valueLabel('role', r.assignedRole) : '—'}</Typography.Text>
                  </Space>
                ),
              },
              { title: '说明', dataIndex: 'reason', width: 200, ellipsis: true, render: (v?: string | null) => v ?? '—' },
            ]
          : []),
        {
          title: '操作',
          key: '__go',
          width: onEscalate ? 210 : 92,
          render: (_: unknown, r) => {
            const t = queueTarget(r);
            const isEscalation = r.kind === 'escalate_leader' || r.kind === 'escalate_admin';
            return (
              <Space size={0}>
                {t ? (
                  <Button
                    type="link"
                    size="small"
                    onClick={(e) => {
                      e.stopPropagation();
                      onGo(targetHref(t));
                    }}
                  >
                    {t.label}
                  </Button>
                ) : null}
                {onEscalate && !isEscalation ? (
                  <>
                    {targetRole ? (
                      <Button
                        type="link"
                        size="small"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEscalate('leader', r);
                        }}
                      >
                        提交上级
                      </Button>
                    ) : null}
                    <Button
                      type="link"
                      size="small"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEscalate('admin', r);
                      }}
                    >
                      提交系统管理员
                    </Button>
                  </>
                ) : null}
                {!t && !onEscalate ? <Typography.Text type="secondary">—</Typography.Text> : null}
              </Space>
            );
          },
        },
      ]}
    />
  );
}

export function Workbench({ view }: { view: View }) {
  const { user } = useSession();
  const [stream, setStream] = useState<WorkbenchResult | null>(null);
  const [escalating, setEscalating] = useState<{ kind: EscalateKind; refType: string; refId: number; title: string } | null>(null);
  const [collectOpen, setCollectOpen] = useState(false);
  const [salesTab, setSalesTab] = useState<'pending' | 'today' | 'public'>('pending');
  const esRef = useRef<EventSource | null>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const refresh = (): void => void queryClient.invalidateQueries({ queryKey: ['workbench', view] });

  // 出站事件异常：就地重试（幂等，仅 failed/dead → pending）
  const retry = useMutation({
    mutationFn: (refId: number) => apiPost(`/workbench/retry/${refId}`),
    onSuccess: () => {
      message.success('已重置为待处理，等待重新投递');
      refresh();
    },
    onError: (e: unknown) => message.error(errText(e)),
  });

  // 死信就地重放：与 M9「数据摆渡设置」死信队列行内「重放」同一端点（仅 status='dead' 生效，幂等）。
  const requeueFerry = useMutation({
    mutationFn: (id: number) => apiPost(`/ferry/dlq/${id}/requeue`),
    onSuccess: () => {
      message.success('死信已重置为待处理，等待 worker 重新领取');
      refresh();
    },
    onError: (e: unknown) => message.error(errText(e)),
  });

  // 提交上级 / 提交系统管理员：落对方待处理队列（后端幂等，同人同对象同类不重复落单）
  const escalate = useMutation({
    mutationFn: (input: { kind: EscalateKind; refType: string; refId: number; reason: string }) =>
      apiPost<EscalateResult>('/workbench/escalate', input),
    onSuccess: (r) => {
      const who = r.assignedRole ? valueLabel('role', r.assignedRole) : '处理人';
      message.success(`已提交给${who}，时限内未处理将进入预警`);
      setEscalating(null);
      refresh();
    },
    onError: (e: unknown) => message.error(errText(e)),
  });

  // 手动刷新询盘采集：不传 sourceId = 刷全部启用采集源
  const [busySource, setBusySource] = useState<number | 'all' | null>(null);
  const collect = useMutation({
    mutationFn: (sourceId?: number) => apiPost<CollectResult>('/workbench/collect', sourceId ? { sourceId } : {}),
    onSuccess: (r) => {
      message.success(`采集完成：新增 ${r.ingested} 条${r.degraded ? `，${r.degraded} 个数据源降级` : ''}`);
      setBusySource(null);
      refresh();
    },
    onError: (e: unknown) => {
      setBusySource(null);
      message.error(errText(e));
    },
  });

  const go = (href: string): void => navigate(href);

  const { data, isLoading } = useQuery({
    queryKey: ['workbench', view],
    queryFn: async () => (await fetch(`${API_BASE}/workbench/today?view=${view}`, { credentials: 'include' })).json() as Promise<WorkbenchResult>,
  });

  useEffect(() => {
    setStream(null); // 切换视角时丢弃上一视角的推流，避免覆盖新数据
    const es = new EventSource(`${API_BASE}/workbench/stream?view=${view}`, { withCredentials: true });
    es.onmessage = (ev) => {
      try {
        setStream(JSON.parse(ev.data) as WorkbenchResult);
      } catch {
        /* 忽略非 JSON 帧 */
      }
    };
    esRef.current = es;
    return () => {
      es.close();
      esRef.current = null;
    };
  }, [view]);

  const result = stream ?? data;
  const zones = result?.zones;
  // 智能预警建议面板：advisory:view 角色可见卡，advisory:decide 角色才可采纳/忽略（0031 授权口径）。
  const wbRoles = user?.roles ?? [];
  const isFullAccess = wbRoles.some((r) => ['system_admin', 'gm', 'owner'].includes(r));
  const canDecideAdvisory = isFullAccess || wbRoles.some((r) => ['marketing_manager', 'sales_manager'].includes(r));
  const canViewAdvisory = isFullAccess || wbRoles.some((r) => ['marketing_manager', 'ops_specialist', 'sales_supervisor', 'sales_manager'].includes(r));
  const targetRole = zones?.escalationTarget?.role ?? null;
  const dueWorkHours = zones?.escalationTarget?.dueWorkHours ?? 4;
  const canEscalate = Boolean(targetRole) && view !== 'admin'; // admin工作台本身即系统管理员队列

  // 行内提交入口：队列事项带原对象类型与编号，异常事项落到采集源 / 出站事件两类运维对象
  const escalateQueue = (kind: EscalateKind, r: QueueItem): void =>
    setEscalating({ kind, refType: r.refType, refId: r.refId, title: r.title });
  const escalateAnomaly = (kind: EscalateKind, a: AnomalyItem): void =>
    setEscalating({ kind, refType: anomalyRefType(a.kind), refId: a.refId, title: `${a.label}（${valueLabel('kind', a.kind)}）` });

  const salesQueueItems = salesTab === 'pending' ? zones?.pendingQueue ?? [] : salesTab === 'today' ? zones?.todayNew ?? [] : zones?.publicPool ?? [];

  return (
    <div>
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        {isLoading && !result ? <Alert type="info" message="加载工作台…" /> : null}
        {/* 顶部统计区：口径与下方分区同源，由后端 stats 下发（一线岗与经理级共用同一套计数） */}
        <Row gutter={16}>
          {(zones?.stats ?? []).map((s) => (
            <Col span={Math.max(3, Math.floor(24 / Math.max(zones?.stats.length ?? 1, 1)))} key={s.key}>
              <Card size="small">
                <Statistic
                  title={s.label}
                  value={s.value}
                  loading={isLoading && !zones}
                  valueStyle={{ fontSize: 20, color: TONE_COLOR[s.tone ?? 'ok'] }}
                />
              </Card>
            </Col>
          ))}
        </Row>
        {view === 'sales' ? (
          <Card className={PANEL_CLASS} size="small" title="我的询盘队列">
            <Segmented
              size="small"
              value={salesTab}
              onChange={(v) => setSalesTab(v as 'pending' | 'today' | 'public')}
              options={[
                { label: `待处理（${zones?.pendingQueue.length ?? 0}）`, value: 'pending' },
                { label: `今日新增（${zones?.todayNew.length ?? 0}）`, value: 'today' },
                { label: `公海可认领（${zones?.publicPool.length ?? 0}）`, value: 'public' },
              ]}
              style={{ marginBottom: 8 }}
            />
            <QueueTable
              items={salesQueueItems}
              onGo={go}
              onEscalate={canEscalate ? escalateQueue : undefined}
              targetRole={targetRole}
              emptyText={salesTab === 'today' ? '今日暂无新增' : salesTab === 'public' ? '公海暂无可认领' : '暂无待处理'}
            />
          </Card>
        ) : (
          <Row gutter={[16, 16]}>
            <Col span={12}>
              <Card className={PANEL_CLASS} title="待处理队列" size="small" loading={isLoading}>
                {zones ? (
                  <QueueTable
                    items={zones.pendingQueue}
                    onGo={go}
                    onEscalate={canEscalate ? escalateQueue : undefined}
                    targetRole={targetRole}
                  />
                ) : null}
              </Card>
            </Col>
            <Col span={12}>
              <Card
                className={PANEL_CLASS}
                title="今日新增询盘线索"
                size="small"
                loading={isLoading}
                extra={
                  view === 'marketing' && zones?.collectSources ? (
                    <Button type="link" size="small" onClick={() => setCollectOpen(true)}>
                      手动刷新采集
                    </Button>
                  ) : null
                }
              >
                {zones ? <QueueTable items={zones.todayNew} onGo={go} emptyText="今日暂无新增" /> : null}
              </Card>
            </Col>
          </Row>
        )}
        {/* 下属提交待我处理（经理级 / 主管）+ 预警：原「管理工作台」并入本部门工作台，故常驻展示 */}
        <Row gutter={[16, 16]}>
          <Col span={12}>
            <Card
              className={PANEL_CLASS}
              title={view === 'admin' ? '部门提交待处理（升级工单）' : '下属提交待我处理'}
              size="small"
              loading={isLoading}
              extra={<Typography.Text type="secondary">提交上级 / 提交系统管理员落单后在此处置</Typography.Text>}
            >
              {zones ? (
                <QueueTable items={zones.escalations} onGo={go} showSubmitter emptyText="暂无下属提交" />
              ) : null}
            </Card>
          </Col>
          <Col span={12}>
            <Card className={PANEL_CLASS} title="预警信息（即将超时 / 已超时）" size="small" loading={isLoading}>
              {zones ? <QueueTable items={zones.alerts} onGo={go} emptyText="无预警" /> : null}
            </Card>
          </Col>
        </Row>
        {canViewAdvisory ? <AdvisoryPanel canDecide={canDecideAdvisory} /> : null}
        <Row gutter={[16, 16]}>
          <Col span={12}>
            <Card className={PANEL_CLASS} title="数据/事件异常" size="small" loading={isLoading}>
              {zones && zones.anomalies.length > 0 ? (
                <Table<AnomalyItem>
                  size="small"
                  rowKey={(r) => `${r.kind}-${r.refId}`}
                  dataSource={zones.anomalies}
                  pagination={false}
                  scroll={{ x: 'max-content', y: TABLE_Y }}
                  onRow={(r) => {
                    const t = anomalyTarget(r);
                    return t ? { onClick: () => go(targetHref(t)), style: { cursor: 'pointer' } } : {};
                  }}
                  columns={[
                    { title: '类型', dataIndex: 'kind', width: 120, render: (v: string) => valueLabel('kind', v) },
                    { title: '对象', dataIndex: 'label' },
                    {
                      title: '状态',
                      dataIndex: 'status',
                      width: 96,
                      render: (s: string) => (
                        <Tag color={s === 'down' || s === 'dead' ? 'red' : 'orange'}>{valueLabel('status', s)}</Tag>
                      ),
                    },
                    {
                      title: '操作',
                      key: '__go',
                      width: 200,
                      render: (_: unknown, r) => {
                        const t = anomalyTarget(r);
                        return (
                          <Space size={0}>
                            {r.kind === 'outbox' ? (
                              <Popconfirm
                                title="重试投递"
                                description="把该事件重置为待处理，由投递器重新投递（幂等）。确认重试？"
                                okText="重试"
                                cancelText="取消"
                                onConfirm={() => retry.mutate(r.refId)}
                              >
                                <Button type="link" size="small" loading={retry.isPending} onClick={(e) => e.stopPropagation()}>
                                  重试
                                </Button>
                              </Popconfirm>
                            ) : t ? (
                              <Button
                                type="link"
                                size="small"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  go(targetHref(t));
                                }}
                              >
                                {t.label}
                              </Button>
                            ) : null}
                            {/* 一线岗处理不了的系统级异常：走「提交系统管理员」通道 */}
                            {view !== 'admin' ? (
                              <Button
                                type="link"
                                size="small"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  escalateAnomaly('admin', r);
                                }}
                              >
                                提交系统管理员
                              </Button>
                            ) : null}
                          </Space>
                        );
                      },
                    },
                  ]}
                />
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无异常" />
              )}
            </Card>
          </Col>
          <Col span={12}>
            <Card
              className={PANEL_CLASS}
              title={view === 'admin' ? '规则提示（系统运行相关）' : '本线规则（当前生效，全量）'}
              size="small"
              loading={isLoading}
            >
              <div className="wb-scroll">
                <Space direction="vertical" style={{ width: '100%' }}>
                  {zones?.ruleHints.map((h) => (
                    <Space key={h.key} align="start" style={{ width: '100%' }}>
                      <Typography.Paragraph style={{ margin: 0, flex: 1 }}>
                        <Typography.Text strong>{h.label}：</Typography.Text>
                        {h.value}
                      </Typography.Paragraph>
                      {h.link ? (
                        <Button type="link" size="small" onClick={() => go(h.link ?? '')}>
                          查看规则
                        </Button>
                      ) : null}
                    </Space>
                  ))}
                </Space>
              </div>
            </Card>
          </Col>
        </Row>
        {zones?.ferry ? (
          <FerryOpsPanel zone={zones.ferry} busy={requeueFerry.isPending} onRequeue={(id) => requeueFerry.mutate(id)} onGo={go} />
        ) : null}
      </Space>
      <EscalateModal
        ctx={escalating}
        targetRole={targetRole}
        dueWorkHours={dueWorkHours}
        submitting={escalate.isPending}
        onCancel={() => setEscalating(null)}
        onSubmit={(reason) => {
          if (!escalating) return;
          escalate.mutate({ kind: escalating.kind, refType: escalating.refType, refId: escalating.refId, reason });
        }}
      />
      <CollectSourcesModal
        open={collectOpen}
        sources={zones?.collectSources ?? []}
        busyId={busySource}
        onClose={() => setCollectOpen(false)}
        onPull={(sourceId) => {
          setBusySource(sourceId ?? 'all');
          collect.mutate(sourceId);
        }}
      />
    </div>
  );
}

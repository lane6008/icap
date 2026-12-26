// 操作型页面：顶部统计方框（如配置）+「需要做什么操作」+ 列表（仅主要字段与当前状态）+ 行内操作/详情弹窗 + 只读展示面板。
// 列表不堆原始字段：状态列渲染为彩色 Tag，完整内容走「查看详情」弹窗，所有写操作走操作弹窗。
// 深链（工作台「去处理」跳转用）：act=要打开的操作 key；focus=行定位编号；f_<字段名>=页面级操作的预填值。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, MutableRefObject, ReactElement } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Button, Card, Col, Empty, Input, Popconfirm, Popover, Row, Select, Space, Statistic, Table, Tabs, Tooltip, Typography, message } from 'antd';
import { CheckCircleFilled, CloseCircleFilled, ExclamationCircleFilled } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { apiDelete, apiGet, apiPatch, apiPost } from '../../api.js';
import { DataPanel } from '../Panels.js';
import { DataView } from '../DataView.js';
import { ActionModal } from './ActionModal.js';
import { ActionFormCard } from './ActionFormCard.js';
import { CardPullModal } from './CardPullModal.js';
import { EmailConfigModal } from './EmailConfigModal.js';
import { FacebookConfigModal } from './FacebookConfigModal.js';
import { InstagramConfigModal } from './InstagramConfigModal.js';
import { LinkedinConfigModal } from './LinkedinConfigModal.js';
import { WhatsAppConfigModal } from './WhatsAppConfigModal.js';
import { FerryConfigModal } from './FerryConfigModal.js';
import { GeminiConfigModal } from './GeminiConfigModal.js';
import { CustomsConfigModal } from './CustomsConfigModal.js';
import { SourcePullModal } from './SourcePullModal.js';
import { RiskGateItemModal } from './RiskGateItemModal.js';
import { ApprovalEnforcerModal } from './ApprovalEnforcerModal.js';
import { SignerRegistryModal } from './SignerRegistryModal.js';
import { CountersignAuthModal } from './CountersignAuthModal.js';
import { DetailModal } from './DetailModal.js';
import { SampleVoucherModal } from './SampleVoucherModal.js';
import { KnowledgeAttachmentModal } from './KnowledgeAttachmentModal.js';
import { PiStudioModal } from './PiStudioModal.js';
import { QuotationStudioModal } from './QuotationStudioModal.js';
import { ContactVerifyModal } from './ContactVerifyModal.js';
import { errText, fieldLabel, isPlainObject, renderToned, renderValue } from './cells.js';
import { valueLabel } from './labels.js';
import type { ActionDef, ListDef, PageSpec, StatCardsDef } from './types.js';

const TOKEN_RE = /:([A-Za-z0-9_]+)/g;

/**
 * 列表单元格换行口径：一屏把列显示全（不做横向滚动、不截断省略号），内容占行超长时自动分行。
 * word-break: break-word + overflow-wrap: anywhere 保证长中文、长串（编号 / 路径 / 检测串）都能断行而不是撑破列。
 */
const WRAP_CELL: CSSProperties = { whiteSpace: 'normal', wordBreak: 'break-word', overflowWrap: 'anywhere' };

interface DeepLink {
  act: string;
  focus: string;
  fill: Record<string, string>;
}

/** 行内直接执行的结果提示：由 runDirect 返回、RowOps 在触发按钮旁行内展示。 */
interface DirectResult {
  type: 'success' | 'error' | 'warning';
  text: string;
}

function readDeepLink(sp: URLSearchParams): DeepLink | null {
  const fill: Record<string, string> = {};
  for (const [k, v] of sp.entries()) if (k.startsWith('f_')) fill[k.slice(2)] = v;
  const act = sp.get('act') ?? '';
  const focus = sp.get('focus') ?? '';
  if (!act && !focus && Object.keys(fill).length === 0) return null;
  return { act, focus, fill };
}

/**
 * 深链预填字段（f_*）→ 组件型动作的行上下文：组件按行字段取值，故表单字段名需换回行字段名
 * （inquiryId → id、customerId → customer_id）；纯数字值转成 number，避免组件内按编号查询失配。
 */
const FILL_ROW_KEYS: Record<string, string> = { inquiryId: 'id', customerId: 'customer_id' };
function rowFromFill(fill: Record<string, string>): Record<string, unknown> | null {
  const row: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(fill)) {
    if (value === '') continue;
    const num = Number(value);
    row[FILL_ROW_KEYS[name] ?? name] = Number.isNaN(num) ? value : num;
  }
  return Object.keys(row).length > 0 ? row : null;
}

/** 行定位：行主键或行内常见关联编号命中 focus 即算命中。 */
const FOCUS_KEYS = ['id', 'inquiry_id', 'raw_id', 'customer_id', 'quotation_id', 'draft_id', 'report_id'];
function matchFocus(row: Record<string, unknown>, idKey: string, focus: string): boolean {
  if (!focus) return false;
  if (String(row[idKey] ?? '') === focus) return true;
  return FOCUS_KEYS.some((k) => row[k] != null && String(row[k]) === focus);
}

function fillPath(path: string, row: Record<string, unknown>, idKey: string): string {
  return path.replace(TOKEN_RE, (_m, token: string) => encodeURIComponent(String(row[token] ?? row[idKey] ?? '')));
}

/** 仅 system_admin 的能力点（后端 ferry:manage 等只授系统管理员），不走 full-access 旁路。 */
const SYSTEM_ADMIN_ROLE = 'system_admin';

/** 按角色隐藏单个操作：adminOnly 一律只认 system_admin；noFullAccess 只认 roles 白名单（不走 full-access 旁路）；其余 full-access（system_admin/gm/owner）放行全部，否则操作需命中 roles 白名单（缺省=可见即可操作）。 */
function canRunAction(a: ActionDef, userRoles: string[], isFullAccess: boolean): boolean {
  if (a.adminOnly) return userRoles.includes(SYSTEM_ADMIN_ROLE);
  if (a.noFullAccess) return !!a.roles && a.roles.some((r) => userRoles.includes(r));
  return isFullAccess || !a.roles || a.roles.some((r) => userRoles.includes(r));
}

function ActionBoard({
  actions,
  onRun,
}: {
  actions: ActionDef[];
  /** 统一点击入口（OpsPage 的 runPageAction：二期占位只提示、组件型开组件、其余开弹窗）。 */
  onRun: (a: ActionDef) => void;
}) {
  return (
    <Card size="small" title="需要做什么操作" style={{ marginBottom: 16 }}>
      <div className="ops-actions">
        {actions.map((a) => (
          <div className="ops-action" key={a.key}>
            <Button type="primary" danger={a.danger} onClick={() => onRun(a)}>
              {a.label}
            </Button>
            {a.when ? <div className="ops-action-when">{a.when}</div> : null}
          </div>
        ))}
      </div>
    </Card>
  );
}

interface ListCardProps {
  list: ListDef;
  onRun: (a: ActionDef, row: Record<string, unknown> | null, idKey: string) => void;
  /** 行内直接执行（action.direct）：不弹窗，调写接口 + 行内提示 + 刷新；返回结果供 RowOps 在按钮旁展示。 */
  onDirect: (a: ActionDef, row: Record<string, unknown>, idKey: string) => Promise<DirectResult>;
  /** 自定义行操作弹窗（action.component，如展会名片 card-pull）：交由 OpsPage 打开对应组件。 */
  onComponent: (a: ActionDef, row: Record<string, unknown>, idKey: string) => void;
  onDetail: (title: string, path: string) => void;
  /** 深链：命中本列表的行操作时自动打开弹窗 */
  link?: DeepLink | null;
  onLinkHit?: (a: ActionDef, row: Record<string, unknown>, idKey: string) => void;
  onLinkMiss?: (focus: string) => void;
  doneRef?: MutableRefObject<string | null>;
  readOnly?: boolean;
  userRoles?: string[];
  isFullAccess?: boolean;
}

/** 行内直接执行结果的图标（success 绿勾 / warning 橙叹 / error 红叉）。 */
function resultIcon(type: DirectResult['type']): ReactElement {
  if (type === 'success') return <CheckCircleFilled style={{ color: '#52c41a' }} />;
  if (type === 'warning') return <ExclamationCircleFilled style={{ color: '#faad14' }} />;
  return <CloseCircleFilled style={{ color: '#ff4d4f' }} />;
}

function RowOps({ list, row, idKey, onRun, onDirect, onComponent, onDetail }: ListCardProps & { row: Record<string, unknown>; idKey: string }) {
  // 行内跳转（action.goto）：跳到站内另一个二级页面并带 focus 深链，供目标页定位本行。
  const navigate = useNavigate();
  // 行内直接执行（如手动拉取）的成功/失败结果：以锚定在按钮旁的浮层气泡卡片展示，数秒后自动消失。
  const [directMsg, setDirectMsg] = useState<{ key: string; type: DirectResult['type']; text: string } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  const handleDirect = (a: ActionDef): void => {
    void onDirect(a, row, idKey).then((r) => {
      setDirectMsg({ key: a.key, type: r.type, text: r.text });
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setDirectMsg(null), 3000);
    });
  };

  // direct 动作的结果气泡（无框文字按钮各形态共用）。
  const directBubble = directMsg ? (
    <Space size={8} align="start" style={{ maxWidth: 240 }}>
      {resultIcon(directMsg.type)}
      <Typography.Text style={{ fontSize: 13 }}>{directMsg.text}</Typography.Text>
    </Space>
  ) : null;

  return (
    <Space size={4} wrap>
      {list.detail && (!list.detail.rowVisible || list.detail.rowVisible(row)) ? (
        <Button type="link" size="small" onClick={() => onDetail(list.detail!.label, fillPath(list.detail!.path, row, idKey))}>
          {list.detail.label}
        </Button>
      ) : null}
      {(list.details ?? [])
        .filter((d) => !d.rowVisible || d.rowVisible(row))
        .map((d) => (
          <Button key={d.label} type="link" size="small" onClick={() => onDetail(d.label, fillPath(d.path, row, idKey))}>
            {d.label}
          </Button>
        ))}
      {(list.rowActions ?? []).filter((a) => !a.rowVisible || a.rowVisible(row)).map((a) => {
        // rowDisabled：按钮仍渲染但虚化不可点（如已分派线索的改判 / 分派），悬停给原因
        const disabled = a.rowDisabled?.(row) === true;
        const node = a.component ? (
          <Button type="link" size="small" danger={a.danger} disabled={disabled} onClick={() => onComponent(a, row, idKey)}>
            {a.label}
          </Button>
        ) : a.direct ? (
          <Popover trigger={[]} placement="top" open={directMsg?.key === a.key} content={directBubble}>
            <span style={{ display: 'inline-flex' }}>
              {a.directNoConfirm ? (
                <Button type="link" size="small" danger={a.danger} disabled={disabled} onClick={() => handleDirect(a)}>
                  {a.label}
                </Button>
              ) : (
                <Popconfirm
                  title={a.confirmText ?? '确认执行该操作？'}
                  okText="执行"
                  cancelText="取消"
                  disabled={disabled}
                  onConfirm={() => handleDirect(a)}
                >
                  <Button type="link" size="small" danger={a.danger} disabled={disabled}>
                    {a.label}
                  </Button>
                </Popconfirm>
              )}
            </span>
          </Popover>
        ) : a.openDetail ? (
          // 只读详情弹窗（与 list.detail 同源，但排在行操作序列里，顺序可控）
          <Button type="link" size="small" danger={a.danger} disabled={disabled} onClick={() => onDetail(a.openDetail!.title, fillPath(a.openDetail!.path, row, idKey))}>
            {a.label}
          </Button>
        ) : a.goto ? (
          // 跳转到另一个二级页面操作（带 focus 深链定位本行）；goto.act 进一步要求目标页自动弹开该行操作/页面级操作弹窗，goto.fill 拼成 f_ 预填参数
          <Button
            type="link"
            size="small"
            danger={a.danger}
            disabled={disabled}
            onClick={() => {
              let url = `${a.goto!.path}?focus=${encodeURIComponent(String(row[a.goto!.focusKey ?? idKey] ?? ''))}`;
              if (a.goto!.act) url += `&act=${encodeURIComponent(a.goto!.act)}`;
              for (const [fk, rk] of Object.entries(a.goto!.fill ?? {})) url += `&f_${encodeURIComponent(fk)}=${encodeURIComponent(String(row[rk] ?? ''))}`;
              navigate(url);
            }}
          >
            {a.label}
          </Button>
        ) : (
          <Button type="link" size="small" danger={a.danger} disabled={disabled} onClick={() => onRun(a, row, idKey)}>
            {a.label}
          </Button>
        );
        // disabled 按钮本身不吃鼠标事件，需外层可悬停元素才能触发 Tooltip
        if (disabled) {
          return (
            <Tooltip key={a.key} title={a.disabledHint ?? '该行当前不可执行此操作'}>
              <span style={{ display: 'inline-flex' }}>{node}</span>
            </Tooltip>
          );
        }
        // 可点行操作：给出 when 说明时悬停展示（把「需要做什么操作」的说明收进按钮悬停提示）
        if (a.when) {
          return (
            <Tooltip key={a.key} title={a.when}>
              <span style={{ display: 'inline-flex' }}>{node}</span>
            </Tooltip>
          );
        }
        return <span key={a.key} style={{ display: 'inline-flex' }}>{node}</span>;
      })}
    </Space>
  );
}

/** 顶部统计区：一个只读 GET 接口返回的对象 → 一排方框数字（待处理/失败/死信类异常项自动着色）。 */
function StatCards({ stats }: { stats: StatCardsDef }): ReactElement {
  const q = useQuery({ queryKey: ['ops', stats.path, stats.query ?? null], queryFn: () => apiGet(stats.path, stats.query), retry: false });
  const data = (q.data ?? {}) as Record<string, unknown>;
  return (
    <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
      {stats.items.map((it) => {
        const raw = Number(data[it.key]);
        const v = Number.isFinite(raw) ? raw : 0;
        const color = v > 0 && it.tone === 'danger' ? '#cf1322' : v > 0 && it.tone === 'warn' ? '#d46b08' : v > 0 && it.tone === 'ok' ? '#389e0d' : undefined;
        return (
          <Col key={it.key} xs={12} sm={8} md={6} lg={4}>
            <Card size="small">
              <Statistic title={it.label} value={v} loading={q.isLoading && !q.data} valueStyle={color ? { color } : undefined} />
            </Card>
          </Col>
        );
      })}
    </Row>
  );
}

function ListCard({ list: listIn, onRun, onDirect, onComponent, onDetail, link, onLinkHit, onLinkMiss, doneRef, readOnly, userRoles = [], isFullAccess = false }: ListCardProps) {
  // 只读视图：剥离全部行内写操作，仅保留列表与「查看详情」。非只读：按角色白名单过滤行操作。
  const list = readOnly
    ? { ...listIn, rowActions: undefined }
    : { ...listIn, rowActions: listIn.rowActions?.filter((a) => canRunAction(a, userRoles, isFullAccess)) };
  const needsId = Boolean(list.needsId);
  const [idInput, setIdInput] = useState('');
  const [id, setId] = useState('');
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [applied, setApplied] = useState<Record<string, string>>({});
  const idKey = list.idKey ?? 'id';
  const path = needsId ? list.path.replace(TOKEN_RE, encodeURIComponent(id)) : list.path;
  // 卡片式页签切换（list.segmented，如公海 / 私海）：初值优先取深链 f_<param>，使跳页直达目标页签
  const seg = list.segmented;
  const [segValue, setSegValue] = useState(() => (seg ? (link?.fill?.[seg.param] || seg.default || seg.options[0]!.value) : ''));
  useEffect(() => {
    if (!seg) return;
    const v = link?.fill?.[seg.param];
    if (v && seg.options.some((o) => o.value === v)) setSegValue(v);
  }, [seg, link]);
  const mergedQuery = useMemo(
    () => ({ ...(list.query ?? {}), ...(seg ? { [seg.param]: segValue } : {}), ...applied }),
    [list.query, applied, seg, segValue],
  );

  const q = useQuery({
    queryKey: ['ops', path, mergedQuery],
    queryFn: () => apiGet(path, mergedQuery),
    enabled: !needsId || id !== '',
    retry: false,
  });

  const rows = Array.isArray(q.data) ? (q.data as unknown[]).filter(isPlainObject) : null;

  // 深链行操作：数据到位后按 focus 定位行并自动打开对应操作弹窗
  useEffect(() => {
    if (!link?.act || !rows || !doneRef) return;
    const key = `${link.act}|${link.focus}`;
    if (doneRef.current === key) return;
    const a = (list.rowActions ?? []).find((x) => x.key === link.act);
    if (!a) return;
    doneRef.current = key;
    const row = rows.find((r) => matchFocus(r, idKey, link.focus));
    if (row) onLinkHit?.(a, row, idKey);
    else onLinkMiss?.(link.focus);
  }, [link, rows, idKey, list, doneRef, onLinkHit, onLinkMiss]);
  const single =
    !rows && isPlainObject(q.data)
      ? ({ ...(q.data as Record<string, unknown>), [idKey]: (q.data as Record<string, unknown>)[idKey] ?? id } as Record<string, unknown>)
      : null;

  const hasOps = Boolean(list.detail) || Boolean(list.details?.length) || Boolean(list.rowActions?.length);
  const columns: ColumnsType<Record<string, unknown>> = [
    ...list.columns.map((c) => ({
      // 列名一律取中文：列定义未给 label 或 label 与字段名同名时，回落到全局字段映射
      title: !c.label || c.label === c.key ? fieldLabel(c.key) : c.label,
      dataIndex: c.key,
      width: c.width,
      onCell: () => ({ style: WRAP_CELL }),
      render: (v: unknown, row: Record<string, unknown>) =>
        c.toneKey ? renderToned(v, row[c.toneKey]) : renderValue(v, c.status, c.labels, c.key),
    })),
    ...(hasOps
      ? [
          {
            title: '操作',
            key: '__ops',
            width: 200,
            onCell: () => ({ style: WRAP_CELL }),
            render: (_: unknown, row: Record<string, unknown>) => (
              <RowOps list={list} row={row} idKey={idKey} onRun={onRun} onDirect={onDirect} onComponent={onComponent} onDetail={onDetail} />
            ),
          },
        ]
      : []),
  ];

  // antd 已废弃 rowKey 回调的 index 参数：行主键预先算入 __rk，缺主键时回退行序号
  const keyedRows = rows?.map((r, i) => ({ ...r, __rk: String(r[idKey] ?? `row-${i}`) })) ?? null;

  return (
    <Card
      size="small"
      title={list.title}
      style={{ marginBottom: 16 }}
      extra={
        needsId ? (
          <Space>
            <Input
              size="small"
              placeholder={list.needsId}
              value={idInput}
              onChange={(e) => setIdInput(e.target.value)}
              style={{ width: 160 }}
              onPressEnter={() => setId(idInput.trim())}
            />
            <Button size="small" type="primary" onClick={() => setId(idInput.trim())}>
              查询
            </Button>
          </Space>
        ) : list.search?.length ? (
          <Space wrap size={6} style={{ justifyContent: 'flex-end' }}>
            {list.search.map((sf) =>
              sf.kind === 'select' ? (
                <Select
                  key={sf.name}
                  size="small"
                  allowClear
                  placeholder={sf.label}
                  style={{ minWidth: 120 }}
                  value={draft[sf.name] || undefined}
                  onChange={(v) => setDraft((d) => ({ ...d, [sf.name]: (v as string) ?? '' }))}
                  options={(sf.options ?? []).map((o) => ({ label: sf.optionLabels?.[o] ?? valueLabel(sf.name, o), value: o }))}
                />
              ) : (
                <Input
                  key={sf.name}
                  size="small"
                  placeholder={sf.label}
                  style={{ width: 128 }}
                  value={draft[sf.name] ?? ''}
                  onChange={(e) => setDraft((d) => ({ ...d, [sf.name]: e.target.value }))}
                  onPressEnter={() => setApplied(draft)}
                />
              ),
            )}
            <Button size="small" type="primary" onClick={() => setApplied(draft)}>
              查询
            </Button>
            <Button
              size="small"
              onClick={() => {
                setDraft({});
                setApplied({});
              }}
            >
              重置
            </Button>
          </Space>
        ) : (
          <Button size="small" onClick={() => void q.refetch()}>
            刷新
          </Button>
        )
      }
    >
      {seg ? (
        // 卡片式页签贴在标题下方、列表上方，选中页签与内容区连成一片（样式见 layout.css .ops-list-tabs）
        <Tabs
          className="ops-list-tabs"
          type="card"
          size="small"
          activeKey={segValue}
          onChange={(v) => setSegValue(v)}
          tabBarGutter={4}
          items={seg.options.map((o) => ({ key: o.value, label: o.label }))}
        />
      ) : null}
      {list.note ? (
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: -4 }}>
          {list.note}
        </Typography.Paragraph>
      ) : null}
      {needsId && id === '' ? (
        <Typography.Text type="secondary">输入{list.needsId}后点击「查询」，再对查询结果执行操作。</Typography.Text>
      ) : q.isLoading ? (
        <Typography.Text type="secondary">加载中…</Typography.Text>
      ) : q.isError ? (
        <Alert type="warning" showIcon message={errText(q.error)} />
      ) : keyedRows ? (
        keyedRows.length > 0 ? (
          <Table
            size="small"
            rowKey="__rk"
            columns={columns}
            dataSource={keyedRows}
            // 固定表格布局：列宽按声明的 width 分配（未声明则等分），总宽恒等于容器宽度 → 一屏显示全列，不横向滚动
            tableLayout="fixed"
            pagination={{ defaultPageSize: list.pageSize ?? 20, hideOnSinglePage: true, showSizeChanger: true, pageSizeOptions: [10, 20, 50, 100] }}
          />
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={list.emptyText ?? '暂无数据'} />
        )
      ) : single ? (
        <div>
          <DataView data={q.data} />
          {hasOps ? (
            <div style={{ marginTop: 12 }}>
              <Typography.Text strong style={{ fontSize: 13 }}>
                可执行操作：
              </Typography.Text>
              <RowOps list={list} row={single} idKey={idKey} onRun={onRun} onDirect={onDirect} onComponent={onComponent} onDetail={onDetail} />
            </div>
          ) : null}
        </div>
      ) : (
        <DataView data={q.data} />
      )}
    </Card>
  );
}

export function OpsPage({ spec, readOnly, userRoles = [], isFullAccess = false }: { spec: PageSpec; readOnly?: boolean; userRoles?: string[]; isFullAccess?: boolean }) {
  const queryClient = useQueryClient();
  const [sp, setSp] = useSearchParams();
  const link = useMemo(() => readDeepLink(sp), [sp]);
  const doneRef = useRef<string | null>(null);
  const [modal, setModal] = useState<{
    action: ActionDef;
    row: Record<string, unknown> | null;
    rowIdKey: string;
    fill?: Record<string, string>;
  } | null>(null);
  const [detail, setDetail] = useState<{ title: string; path: string } | null>(null);
  // 自定义组件行操作（展会名片 card-pull / 企业邮箱 email-config / Facebook facebook-config / Instagram instagram-config / LinkedIn linkedin-config / WhatsApp whatsapp-config / 摆渡通道 ferry-config）：记住当前行以打开对应弹窗。
  const [cardPull, setCardPull] = useState<{ row: Record<string, unknown> } | null>(null);
  const [emailCfg, setEmailCfg] = useState<{ row: Record<string, unknown> } | null>(null);
  const [fbCfg, setFbCfg] = useState<{ row: Record<string, unknown> } | null>(null);
  const [igCfg, setIgCfg] = useState<{ row: Record<string, unknown> } | null>(null);
  const [liCfg, setLiCfg] = useState<{ row: Record<string, unknown> } | null>(null);
  const [waCfg, setWaCfg] = useState<{ row: Record<string, unknown> } | null>(null);
  const [ferryCfg, setFerryCfg] = useState<{ row: Record<string, unknown> } | null>(null);
  // Gemini 联网搜索（背调新增数据源）专属配置弹窗。
  const [geminiCfg, setGeminiCfg] = useState<{ row: Record<string, unknown> } | null>(null);
  // 海关数据（背调专用数据源）专属配置弹窗。
  const [customsCfg, setCustomsCfg] = useState<{ row: Record<string, unknown> } | null>(null);
  // 背调选源弹窗不在此列：M3 背调页走专用组件 pages/ops/DiligencePage.tsx（直接挂 DiligenceRunModal）。
  // 风控闸门单项阈值修改（提交审批）：行即闸门项目。
  const [riskGateItem, setRiskGateItem] = useState<{ row: Record<string, unknown> } | null>(null);
  // M6-09 唯一执行规则定义的结构化修改弹窗（0072）：行即内置执行点台账行（携 enforcer_spec）。
  const [approvalEnforcer, setApprovalEnforcer] = useState<{ row: Record<string, unknown> } | null>(null);
  // M5-04 会签人管理弹窗 / M6-09 添加会签弹窗。
  const [signerRegistry, setSignerRegistry] = useState<{ row: Record<string, unknown> } | null>(null);
  const [countersignAuth, setCountersignAuth] = useState<boolean>(false);
  // 寄样凭证查看（行操作 component='sample-voucher'）：行即寄样记录。
  const [sampleVoucher, setSampleVoucher] = useState<{ row: Record<string, unknown> } | null>(null);
  // 知识条目附件查看（行操作 component='knowledge-attachment'）：行即知识条目。
  const [knowledgeAtt, setKnowledgeAtt] = useState<{ row: Record<string, unknown> } | null>(null);
  // M2-03 页面级批量拉取（component='source-pull'）：mode 由 action.key 决定（pullall=全量 / pullselect=选择）。
  const [sourcePull, setSourcePull] = useState<{ mode: 'all' | 'select' } | null>(null);
  // M3-07 专业 PI 与大货单制作工作台（component='pi-studio'）：行内询盘编号或 PI 记录的 inquiry_id。
  const [piStudio, setPiStudio] = useState<{ row: Record<string, unknown> } | null>(null);
  // M3-05 专业外贸报价单工作台（component='quotation-studio'）：行内报价单编号 quotation_id（或报价单记录的 id）与 inquiry_id。
  const [quotStudio, setQuotStudio] = useState<{ row: Record<string, unknown> } | null>(null);
  // M5-03 联系方式核验（component='contact-verify'）：行即客户主数据行（id 即 customer.id）。
  const [contactVerify, setContactVerify] = useState<{ row: Record<string, unknown> } | null>(null);

  const run = (action: ActionDef, row: Record<string, unknown> | null = null, rowIdKey = 'id', fill?: Record<string, string>): void =>
    setModal({ action, row, rowIdKey, fill });

  /** 页面级动作统一入口：二期占位（comingSoon）只提示文案；导出（exportPath）直接下载文件；组件型开组件；其余开弹窗。 */
  const runPageAction = (a: ActionDef): void => {
    if (a.comingSoon) {
      message.info(a.comingSoon);
      return;
    }
    if (a.exportPath) {
      void exportFile(a);
      return;
    }
    if (a.component) openComponent(a, null, 'id');
    else run(a);
  };

  /** 页面级导出（action.exportPath）：只读 GET 取 { filename, text } → 浏览器下载文本文件；不弹窗、不写库。 */
  const exportFile = async (a: ActionDef): Promise<void> => {
    try {
      const data = await apiGet<{ filename?: string; text?: string }>(a.exportPath ?? a.path);
      const text = typeof data?.text === 'string' ? data.text : '';
      if (!text) {
        message.warning('报告内容为空，未导出');
        return;
      }
      const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = data.filename ?? `${a.label}.txt`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      message.success(`${a.label}已完成`);
    } catch (e) {
      message.error(errText(e));
    }
  };

  /** 自定义组件弹窗的统一分发（页面级操作无行上下文，row 为 null）。 */
  const openComponent = useCallback((a: ActionDef, row: Record<string, unknown> | null, idKey: string): void => {
    const r = row ?? {};
    if (a.component === 'card-pull') setCardPull({ row: r });
    else if (a.component === 'email-config') setEmailCfg({ row: r });
    else if (a.component === 'facebook-config') setFbCfg({ row: r });
    else if (a.component === 'instagram-config') setIgCfg({ row: r });
    else if (a.component === 'linkedin-config') setLiCfg({ row: r });
    else if (a.component === 'whatsapp-config') setWaCfg({ row: r });
    else if (a.component === 'ferry-config') setFerryCfg({ row: r });
    else if (a.component === 'gemini-config') setGeminiCfg({ row: r });
    else if (a.component === 'customs-config') setCustomsCfg({ row: r });
    else if (a.component === 'risk-gate-item') setRiskGateItem({ row: r });
    else if (a.component === 'approval-enforcer') setApprovalEnforcer({ row: r });
        else if (a.component === 'signer-registry') setSignerRegistry({ row: r });
        else if (a.component === 'countersign-auth') setCountersignAuth(true);
    else if (a.component === 'sample-voucher') setSampleVoucher({ row: r });
    else if (a.component === 'knowledge-attachment') setKnowledgeAtt({ row: r });
    else if (a.component === 'source-pull') setSourcePull({ mode: a.key === 'pullall' ? 'all' : 'select' });
    else if (a.component === 'pi-studio') setPiStudio({ row: r });
    else if (a.component === 'quotation-studio') setQuotStudio({ row: r });
    else if (a.component === 'contact-verify') setContactVerify({ row: r });
    else run(a, row, idKey);
  }, []);

  const clearLink = useCallback((): void => {
    const next = new URLSearchParams(sp);
    for (const k of [...next.keys()]) if (k === 'act' || k === 'focus' || k.startsWith('f_')) next.delete(k);
    setSp(next, { replace: true });
  }, [sp, setSp]);

  const onLinkHit = useCallback(
    (a: ActionDef, row: Record<string, unknown>, idKey: string): void => {
      if (a.component) openComponent(a, row, idKey);
      else run(a, row, idKey);
      clearLink();
    },
    [clearLink, openComponent],
  );
  const onLinkMiss = useCallback(
    (focus: string): void => {
      message.warning(`当前列表未包含编号 ${focus}，请按该编号查询后处理`);
      clearLink();
    },
    [clearLink],
  );

  // 行内直接执行（action.direct）：解析路径占位符 + 拼 directQuery → 调写接口 → 返回提示结果（由 RowOps 在按钮旁行内展示）→ 刷新列表。
  const runDirect = useCallback(
    async (a: ActionDef, row: Record<string, unknown>, idKey: string): Promise<DirectResult> => {
      try {
        let path = fillPath(a.path, row, idKey);
        if (a.directQuery) {
          const usp = new URLSearchParams();
          for (const [name, key] of Object.entries(a.directQuery)) {
            const v = row[key];
            if (v !== undefined && v !== null && v !== '') usp.set(name, String(v));
          }
          const qs = usp.toString();
          if (qs) path = `${path}?${qs}`;
        }
        const method = a.method ?? 'POST';
        // 开关类 direct 动作按行取请求体（如 { enabled: false }）；缺省仍为空体。
        const body = a.directBody?.(row) ?? {};
        // direct 支持 DELETE（如撤销事件委托）：无请求体，只按路径占位符定位行
        const data =
          method === 'DELETE' ? await apiDelete(path) : method === 'PATCH' ? await apiPatch(path, body) : await apiPost(path, body);
        return a.resultToast?.(data, row) ?? { type: 'success', text: `${a.label}已执行` };
      } catch (e) {
        return { type: 'error', text: errText(e) };
      } finally {
        void queryClient.invalidateQueries({ queryKey: ['ops'] });
        void queryClient.invalidateQueries({ queryKey: ['signer-candidates'] });
      }
    },
    [queryClient],
  );

  // 页面级操作：直接打开弹窗并预填 f_* 字段；行操作交给对应 ListCard 定位后再打开
  const rowActKeys = (spec.lists ?? []).flatMap((l) => (l.rowActions ?? []).map((a) => a.key));
  const visibleActions = (spec.actions ?? []).filter((a) => canRunAction(a, userRoles, isFullAccess));
  // 页面内表单（spec.forms）：不出触发按钮、不弹窗，页面即表单；只读视图下不渲染（同 actions）。
  const visibleForms = readOnly ? [] : (spec.forms ?? []).filter((a) => canRunAction(a, userRoles, isFullAccess));
  const pageAction = !readOnly && link?.act && !rowActKeys.includes(link.act) ? visibleActions.find((a) => a.key === link.act) : undefined;

  useEffect(() => {
    if (!link) return;
    const key = `${link.act}|${link.focus}`;
    if (doneRef.current === key) return;
    if (pageAction) {
      doneRef.current = key;
      if (pageAction.comingSoon) message.info(pageAction.comingSoon);
      else if (pageAction.exportPath) void exportFile(pageAction);
      // 组件型动作（如「执行背调」选源弹窗）：走专属组件并把 f_* 预填还原成行上下文，否则会落到通用空弹窗
      else if (pageAction.component) openComponent(pageAction, rowFromFill(link.fill), 'id');
      else run(pageAction, null, 'id', link.fill);
      clearLink();
      return;
    }
    if (!link.act) {
      doneRef.current = key;
      message.info(link.focus ? `已定位到编号 ${link.focus}，请在下方列表中处理` : '已打开处理页面');
      clearLink();
      return;
    }
    if (!rowActKeys.includes(link.act)) {
      doneRef.current = key;
      message.warning('该页面没有对应的处理操作，请按列表行内操作处理');
      clearLink();
    }
  }, [link, pageAction, rowActKeys, clearLink]);

  return (
    <div>
      {/* 页面说明一律走页头浅色文字（菜单 desc），不再用蓝框 Alert 重复一遍（用户口径：功能说明已有浅色文字，不要蓝框+文字）。 */}
      {spec.stats ? <StatCards stats={spec.stats} /> : null}
      {spec.formsInline ? (
        <Row gutter={16}>
          {visibleForms.map((a) => (
            <Col key={a.key} xs={24} lg={12}>
              <ActionFormCard action={a} fullWidth userRoles={userRoles} isFullAccess={isFullAccess} onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })} />
            </Col>
          ))}
        </Row>
      ) : (
        visibleForms.map((a) => (
          <ActionFormCard key={a.key} action={a} userRoles={userRoles} isFullAccess={isFullAccess} onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })} />
        ))
      )}
      {visibleActions.length && !readOnly ? (
        spec.actionsInline ? (
          // 不出「需要做什么操作」卡片：只留一排按钮，说明文字收进悬停提示
          <Space wrap size={8} style={{ marginBottom: 16 }}>
            {visibleActions.map((a) => (
              <Tooltip key={a.key} title={a.when}>
                <Button type="primary" danger={a.danger} onClick={() => runPageAction(a)}>
                  {a.label}
                </Button>
              </Tooltip>
            ))}
          </Space>
        ) : (
          <ActionBoard actions={visibleActions} onRun={(a) => runPageAction(a)} />
        )
      ) : null}
      {(spec.lists ?? []).map((list, i) => (
        <ListCard
          key={`${list.path}-${i}`}
          list={list}
          link={link}
          doneRef={doneRef}
          readOnly={readOnly}
          userRoles={userRoles}
          isFullAccess={isFullAccess}
          onLinkHit={onLinkHit}
          onLinkMiss={onLinkMiss}
          onRun={(a, row, idKey) => run(a, row, idKey)}
          onDirect={runDirect}
          onComponent={openComponent}
          onDetail={(title, path) => setDetail({ title, path })}
        />
      ))}
      {(spec.raw ?? []).map((p, i) => (
        <DataPanel key={`${p.path}-${i}`} title={p.title} note={p.note} path={p.path} idLabel={p.idLabel} query={p.query} />
      ))}

      {modal ? (
        <ActionModal
          action={modal.action}
          row={modal.row}
          rowIdKey={modal.rowIdKey}
          initialValues={modal.fill}
          userRoles={userRoles}
          isFullAccess={isFullAccess}
          open
          onClose={() => setModal(null)}
          onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })}
        />
      ) : null}
      {detail ? <DetailModal title={detail.title} path={detail.path} open onClose={() => setDetail(null)} /> : null}
      <CardPullModal
        open={cardPull != null}
        source={cardPull?.row ?? null}
        onClose={() => setCardPull(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })}
      />
      <EmailConfigModal
        open={emailCfg != null}
        source={emailCfg?.row ?? null}
        onClose={() => setEmailCfg(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })}
      />
      <FacebookConfigModal
        open={fbCfg != null}
        source={fbCfg?.row ?? null}
        onClose={() => setFbCfg(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })}
      />
      <InstagramConfigModal
        open={igCfg != null}
        source={igCfg?.row ?? null}
        onClose={() => setIgCfg(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })}
      />
      <LinkedinConfigModal
        open={liCfg != null}
        source={liCfg?.row ?? null}
        onClose={() => setLiCfg(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })}
      />
      <WhatsAppConfigModal
        open={waCfg != null}
        source={waCfg?.row ?? null}
        onClose={() => setWaCfg(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })}
      />
      <FerryConfigModal
        open={ferryCfg != null}
        onClose={() => setFerryCfg(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })}
      />
      <GeminiConfigModal
        open={geminiCfg != null}
        source={geminiCfg?.row ?? null}
        onClose={() => setGeminiCfg(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })}
      />
      <CustomsConfigModal
        open={customsCfg != null}
        source={customsCfg?.row ?? null}
        onClose={() => setCustomsCfg(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })}
      />
      <RiskGateItemModal
        open={riskGateItem != null}
        row={riskGateItem?.row ?? null}
        onClose={() => setRiskGateItem(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })}
      />
      <ApprovalEnforcerModal
        open={approvalEnforcer != null}
        row={approvalEnforcer?.row ?? null}
        onClose={() => setApprovalEnforcer(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })}
      />
      <SignerRegistryModal
        open={signerRegistry != null}
        row={signerRegistry?.row ?? null}
        onClose={() => setSignerRegistry(null)}
        onDone={() => void queryClient.invalidateQueries()}
      />
      <CountersignAuthModal
        open={countersignAuth}
        onClose={() => setCountersignAuth(false)}
        onDone={() => void queryClient.invalidateQueries()}
      />
      <SampleVoucherModal
        open={sampleVoucher != null}
        recordId={sampleVoucher?.row ? Number(sampleVoucher.row.id) : null}
        onClose={() => setSampleVoucher(null)}
      />
      <KnowledgeAttachmentModal
        open={knowledgeAtt != null}
        entryId={knowledgeAtt?.row ? Number(knowledgeAtt.row.id) : null}
        onClose={() => setKnowledgeAtt(null)}
      />
      <SourcePullModal
        open={sourcePull != null}
        mode={sourcePull?.mode ?? 'all'}
        onClose={() => setSourcePull(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })}
      />
      <PiStudioModal
        open={piStudio != null}
        inquiryId={piStudio ? Number(piStudio.row.inquiry_id ?? piStudio.row.id) || null : null}
        onClose={() => setPiStudio(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })}
      />
      <QuotationStudioModal
        open={quotStudio != null}
        quotationId={quotStudio ? Number(quotStudio.row.quotation_id ?? quotStudio.row.id) || null : null}
        inquiryId={quotStudio ? Number(quotStudio.row.inquiry_id) || null : null}
        onClose={() => setQuotStudio(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })}
      />
      <ContactVerifyModal
        open={contactVerify != null}
        customerId={contactVerify?.row ? Number(contactVerify.row.customer_id ?? contactVerify.row.id) || null : null}
        customerLabel={contactVerify?.row?.company_name != null ? String(contactVerify.row.company_name) : null}
        canEdit={!readOnly && (isFullAccess || userRoles.some((r) => ['sales_rep', 'sales_supervisor', 'sales_manager'].includes(r)))}
        onClose={() => setContactVerify(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['ops'] })}
      />
    </div>
  );
}

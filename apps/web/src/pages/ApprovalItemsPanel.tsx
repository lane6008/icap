// M6-09「审批会签规则」专用面板（menu.ts render='approval-items'，用户 2026-12-25 定）：
// - 事项全部系统内置：取消「添加审批 / 添加会签」入口，只在列表行内修改；取消顶部「添加委托事项」（原 M6-09-01），委托入口收口到行内。
// - M6-09-01 列表按 S1-S8 阶段 + 跨阶段治理分组展开（树形子表单）：行内操作＝启/停、详情、人员指定、委托/取消（启/停＝无框文字直执反向切换）。
// - 委托/取消：无生效委托时沿用原委托登记表单；有生效委托时同一弹窗可修改已有委托、可取消已有委托（多条可切换逐条处理）。
// - 下方不再单列「委托代行清单」：已撤销委托留库，在行内「详情」的该事项委托记录中可溯。
// - 人员指定：审批行指定审批人（approver_person_ids）、会签行指定会签人（signer_person_ids），多人多选，
//   候选全部来自 M5-04「其他管理人员」启用人员（GET /system/signers/candidates）。
// 纪律：说明用浅色文字；配置弹窗只放可填参数；枚举与关联键一律中文展示，不直出内部英文码。
import { useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Descriptions, Form, Input, Modal, Select, Space, Table, Tag, Tooltip, Typography, message } from 'antd';
import type { TableColumnsType } from 'antd';
import { apiGet, apiPatch } from '../api.js';
import { errText } from './ops/cells.js';
import { ApprovalEnforcerModal } from './ops/ApprovalEnforcerModal.js';
import { DelegationManageModal } from './ops/DelegationManageModal.js';

const { Text } = Typography;
type Rec = Record<string, unknown>;

interface TreeNode extends Rec {
  key: string;
  isGroup?: boolean;
  groupLabel?: string;
  groupCount?: number;
  children?: TreeNode[];
}

const STAGE_GROUPS: { code: string; label: string }[] = [
  { code: 'S1', label: 'S1 询盘采集' },
  { code: 'S2', label: 'S2 询盘审核' },
  { code: 'S3', label: 'S3 线索分派' },
  { code: 'S4', label: 'S4 背调' },
  { code: 'S5', label: 'S5 商机跟进' },
  { code: 'S6', label: 'S6 报价' },
  { code: 'S7', label: 'S7 寄样' },
  { code: 'S8', label: 'S8 赢单' },
  { code: 'LOST', label: '输单阶段' },
  { code: 'GOV', label: '跨阶段治理' },
];

const STAGE_LABEL_MAP: Record<string, string> = Object.fromEntries(STAGE_GROUPS.map((s) => [s.code, s.label]));

function stageLabel(code: unknown): string {
  if (!code) return '—';
  return STAGE_LABEL_MAP[String(code)] ?? String(code);
}

function textOrDash(v: unknown): string {
  const s = v == null ? '' : String(v).trim();
  return s === '' || s === '—' ? '—' : s;
}

export function ApprovalItemsPanel({ readOnly = false }: { readOnly?: boolean }): ReactElement {
  const qc = useQueryClient();
  const [keyword, setKeyword] = useState('');

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['approval-items-all'],
    queryFn: () => apiGet<Rec[]>('/approval', { limit: 300 }),
  });
  const { data: candData, isLoading: candLoading } = useQuery({
    queryKey: ['signer-candidates'],
    queryFn: () => apiGet<{ value: string; label: string; department?: string; deptId?: number | null; name?: string }[]>('/system/signers/candidates'),
  });

  const allRows = useMemo(() => (Array.isArray(data) ? data : []), [data]);

  const filtered = useMemo(() => {
    const k = keyword.trim().toLowerCase();
    if (!k) return allRows;
    return allRows.filter((r) =>
      [r.name, r.target_name, r.trigger_desc, r.chain_desc, r.approver_names, r.signer_names, r.deleg_names]
        .filter((x) => x != null)
        .some((x) => String(x).toLowerCase().includes(k)),
    );
  }, [allRows, keyword]);

  const plainItems = useMemo(() => filtered.filter((r) => r.kind !== 'delegation'), [filtered]);

  const treeData = useMemo<TreeNode[]>(() => {
    const groups: TreeNode[] = [];
    for (const s of STAGE_GROUPS) {
      const children = plainItems.filter((r) => String(r.stage ?? '') === s.code).map((r) => ({ ...r, key: `item-${r.id}` }));
      if (children.length > 0) {
        groups.push({ key: `stage-${s.code}`, isGroup: true, groupLabel: s.label, groupCount: children.length, children });
      }
    }
    const known = new Set(STAGE_GROUPS.map((s) => s.code));
    const rest = plainItems.filter((r) => !known.has(String(r.stage ?? '')));
    if (rest.length > 0) {
      groups.push({
        key: 'stage-OTHER',
        isGroup: true,
        groupLabel: '未归类阶段',
        groupCount: rest.length,
        children: rest.map((r) => ({ ...r, key: `item-${r.id}` })),
      });
    }
    return groups;
  }, [plainItems]);

  const groupSig = treeData.map((g) => g.key).join(',');
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  useEffect(() => {
    setExpandedKeys(groupSig ? groupSig.split(',') : []);
  }, [groupSig]);

  // 弹窗状态
  const [detailId, setDetailId] = useState<number | null>(null);
  const [assignRow, setAssignRow] = useState<Rec | null>(null);
  const [delegItem, setDelegItem] = useState<Rec | null>(null);
  const [ruleRow, setRuleRow] = useState<Rec | null>(null);

  const { data: detail, isLoading: detailLoading } = useQuery({
    queryKey: ['approval-item-detail', detailId],
    queryFn: () => apiGet<Rec>(`/approval/${detailId}`),
    enabled: detailId != null,
  });

  const [assignForm] = Form.useForm();
  const [assignSaving, setAssignSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<number | null>(null);

  const candidateRows = useMemo(() => (Array.isArray(candData) ? candData : []), [candData]);
  const candidateOptions = useMemo(
    () => candidateRows.map((c) => ({ value: String(c.value), label: c.name ? String(c.name) : String(c.label) })),
    [candidateRows],
  );
  const assignDeptOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of candidateRows) map.set(String(c.deptId ?? 0), c.department || '未分配部门');
    return [...map.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  }, [candidateRows]);

  // 先选部门再选人员：部门仅作下拉候选过滤；已选人员跨部门保留且不裸出编号，可切部门继续添加
  const [assignDeptId, setAssignDeptId] = useState<string | undefined>(undefined);
  const assignIdsWatch = Form.useWatch('personIds', assignForm) as string[] | undefined;

  useEffect(() => {
    if (!assignRow) return;
    const rawIds = assignRow.kind === 'countersign' ? assignRow.signer_person_ids : assignRow.approver_person_ids;
    const ids = Array.isArray(rawIds) ? rawIds.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0) : [];
    assignForm.resetFields();
    assignForm.setFieldsValue({ personIds: ids.map(String) });
    setAssignDeptId(undefined);
  }, [assignRow, assignForm]);

  const mergedOptions = useMemo(() => {
    const fullById = new Map(candidateOptions.map((o) => [o.value, o]));
    const out = new Map<string, { value: string; label: string }>();
    for (const id of assignIdsWatch ?? []) {
      out.set(String(id), fullById.get(String(id)) ?? { value: String(id), label: `已指定人员（编号 ${id}，不在当前候选池）` });
    }
    if (assignDeptId != null && assignDeptId !== '') {
      for (const c of candidateRows) {
        if (String(c.deptId ?? 0) !== String(assignDeptId)) continue;
        const v = String(c.value);
        if (!out.has(v)) out.set(v, { value: v, label: c.name ? String(c.name) : String(c.label) });
      }
    }
    return [...out.values()];
  }, [candidateRows, candidateOptions, assignIdsWatch, assignDeptId]);

  const submitAssign = async (): Promise<void> => {
    if (!assignRow) return;
    const values = await assignForm.validateFields();
    const ids = (Array.isArray(values.personIds) ? values.personIds : []).map(Number);
    const isCs = assignRow.kind === 'countersign';
    setAssignSaving(true);
    try {
      await apiPatch(`/approval/${Number(assignRow.id)}`, isCs ? { signerPersonIds: ids } : { approverPersonIds: ids });
      message.success(isCs ? '会签人已更新' : '审批人已更新');
      setAssignRow(null);
      void qc.invalidateQueries({ queryKey: ['approval-item-detail'] });
      void refetch();
    } catch (e) {
      message.error(errText(e));
    } finally {
      setAssignSaving(false);
    }
  };

  const toggleEnabled = async (row: Rec): Promise<void> => {
    const id = Number(row.id);
    const next = row.enabled !== true;
    setTogglingId(id);
    try {
      await apiPatch(`/approval/${id}`, { enabled: next });
      message.success(next ? '已启用：该事项已恢复启用' : '已停用：该事项已停用（执行点按台账口径跳过并留痕）');
      void refetch();
      void qc.invalidateQueries({ queryKey: ['approval-item-detail'] });
    } catch (e) {
      message.error(errText(e));
    } finally {
      setTogglingId(null);
    }
  };

  const detailRecord = detail ?? null;
  const detailDelegations = useMemo(() => {
    const d = detailRecord?.delegations;
    return Array.isArray(d) ? (d as Rec[]) : [];
  }, [detailRecord]);

  const itemColumns: TableColumnsType<TreeNode> = [
    {
      title: '事项名称（点击阶段展开 / 收起）',
      dataIndex: 'name',
      width: 380,
      render: (_v, r) =>
        r.isGroup ? (
          <span style={{ whiteSpace: 'nowrap' }}>
            <Text strong style={{ fontSize: 13 }}>{String(r.groupLabel)}</Text>
            <Text type="secondary" style={{ fontSize: 12, marginLeft: 8 }}>（{r.groupCount} 项）</Text>
          </span>
        ) : (
          <span style={{ display: 'inline-flex', alignItems: 'center', whiteSpace: 'nowrap' }}>
            <span>{String(r.name)}</span>
            {r.mandatory === true ? <Tag style={{ marginLeft: 6, marginInlineEnd: 0, flexShrink: 0 }} color="red">合规强制</Tag> : null}
          </span>
        ),
    },
    { title: '类型', dataIndex: 'kind_cn', width: 72, render: (v: unknown, r) => (r.isGroup ? '' : textOrDash(v)) },
    { title: '执行动作', dataIndex: 'action_text', width: 104, render: (v: unknown, r) => (r.isGroup ? '' : textOrDash(v)) },
    {
      title: '审批人',
      dataIndex: 'approver_names',
      width: 130,
      render: (v: unknown, r) => {
        if (r.isGroup || r.kind !== 'approval') return r.isGroup ? '' : '—';
        return textOrDash(v) === '—' ? <Text type="secondary">未指定</Text> : String(v);
      },
    },
    {
      title: '会签人',
      dataIndex: 'signer_names',
      width: 130,
      render: (v: unknown, r) => {
        if (r.isGroup || r.kind !== 'countersign') return r.isGroup ? '' : '—';
        return textOrDash(v) === '—' ? <Text type="secondary">未指定</Text> : String(v);
      },
    },
    {
      title: '委托',
      dataIndex: 'deleg_names',
      width: 120,
      ellipsis: true,
      render: (v: unknown, r) => {
        if (r.isGroup) return '';
        const s = textOrDash(v);
        return s === '—' ? <Text type="secondary">—</Text> : s;
      },
    },
    { title: '触发场景', dataIndex: 'trigger_desc', width: 230, ellipsis: true, render: (v: unknown, r) => (r.isGroup ? '' : textOrDash(v)) },
    {
      title: '状态',
      dataIndex: 'state_text',
      width: 76,
      render: (_v: unknown, r) => (r.isGroup ? '' : <Tag color={r.enabled === true ? 'green' : 'default'}>{String(r.state_text ?? '—')}</Tag>),
    },
    {
      title: '操作',
      key: 'actions',
      width: 310,
      render: (_v, r) => {
        if (r.isGroup) return '';
        return (
          <Space size={4}>
            {!readOnly ? (
              r.mandatory === true ? (
                <Tooltip title="合规强制项不可停用">
                  <Button type="link" size="small" style={{ paddingInline: 4 }} disabled>启/停</Button>
                </Tooltip>
              ) : (
                <Button
                  type="link"
                  size="small"
                  style={{ paddingInline: 4 }}
                  loading={togglingId === Number(r.id)}
                  onClick={() => void toggleEnabled(r)}
                >
                  启/停
                </Button>
              )
            ) : null}
            <Button type="link" size="small" style={{ paddingInline: 4 }} onClick={() => setDetailId(Number(r.id))}>详情</Button>
            {!readOnly ? (
              <Button type="link" size="small" style={{ paddingInline: 4 }} onClick={() => setAssignRow(r)}>人员指定</Button>
            ) : null}
            {!readOnly ? (
              <Button type="link" size="small" style={{ paddingInline: 4 }} onClick={() => setDelegItem(r)}>委托/取消</Button>
            ) : null}
          </Space>
        );
      },
    },
  ];

  return (
    <div>
      <Card
        size="small"
        title="审批与会签事项列表（系统内置 · 按阶段分组）"
        extra={
          <Input.Search
            allowClear
            size="small"
            placeholder="搜索事项 / 人员 / 触发场景"
            style={{ width: 240 }}
            onSearch={(v) => setKeyword(v)}
            onChange={(e) => {
              if (!e.target.value) setKeyword('');
            }}
          />
        }
      >
        <Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 10 }}>
          事项由系统内置，不支持新增或删除；行内「启/停」无框文字钮点击即反向切换启停状态（合规强制项不可停用），「详情」可查看并修改执行规则，「人员指定」从「其他管理人员」（M5-04）已有启用人员中选择审批人 / 会签人（可多选），「委托/取消」在无生效委托时打开委托登记表单、有生效委托时可修改或取消已有委托（「委托」列展示生效受托人姓名，无则显示「—」）。
        </Text>
        <Table<TreeNode>
          size="small"
          rowKey="key"
          loading={isLoading}
          columns={itemColumns}
          dataSource={treeData}
          pagination={false}
          expandable={{
            expandedRowKeys: expandedKeys,
            onExpandedRowsChange: (keys) => setExpandedKeys(keys.map(String)),
          }}
          locale={{ emptyText: keyword ? '未找到匹配的事项' : '暂无审批与会签事项' }}
        />
      </Card>

      {/* 详情弹窗（只读详情 + 关联委托 + 入口跳转修改执行规则） */}
      <Modal
        open={detailId != null}
        onCancel={() => setDetailId(null)}
        footer={
          <Space>
            {detailRecord && detailRecord.kind !== 'delegation' && detailRecord.enforcer_spec && !readOnly ? (
              <Button
                type="primary"
                onClick={() => {
                  setRuleRow(detailRecord);
                }}
              >
                修改执行规则
              </Button>
            ) : null}
            <Button onClick={() => setDetailId(null)}>关闭</Button>
          </Space>
        }
        centered
        width={680}
        title={detailRecord ? `详情 · ${String(detailRecord.name ?? '')}` : '详情'}
        styles={{ body: { maxHeight: '70vh', overflowY: 'auto' } }}
      >
        {detailRecord ? (
          <>
            <Descriptions size="small" column={2} bordered items={[
              { key: 'kind', label: '类型', children: textOrDash(detailRecord.kind_cn) },
              { key: 'stage', label: '所属阶段', children: detailRecord.kind === 'delegation' ? '委托代行' : stageLabel(detailRecord.stage) },
              { key: 'state', label: '状态', children: textOrDash(detailRecord.state_text) },
              { key: 'src', label: '来源', children: textOrDash(detailRecord.source_cn) },
              { key: 'action', label: '执行动作', children: textOrDash(detailRecord.action_text) },
              { key: 'enforcer', label: '业务环节', children: textOrDash(detailRecord.enforcer_text) },
              { key: 'appr', label: '审批人', children: textOrDash(detailRecord.approver_names) },
              { key: 'cs', label: '会签人', children: textOrDash(detailRecord.signer_names) },
              { key: 'trig', label: detailRecord.kind === 'delegation' ? '委托原因' : '触发场景', span: 2, children: textOrDash(detailRecord.trigger_desc) },
              { key: 'chain', label: detailRecord.kind === 'delegation' ? '代行关系' : '审批链 / 执行链', span: 2, children: textOrDash(detailRecord.chain_desc) },
              ...(detailRecord.exec_note ? [{ key: 'ex', label: '执行说明', span: 2, children: textOrDash(detailRecord.exec_note) }] : []),
              { key: 'deleg', label: '委托状态', span: 2, children: textOrDash(detailRecord.deleg_text) },
              ...(detailRecord.note ? [{ key: 'note', label: '备注', span: 2, children: textOrDash(detailRecord.note) }] : []),
            ]} />
            {detailDelegations.length > 0 ? (
              <div style={{ marginTop: 16 }}>
                <Text strong style={{ fontSize: 13 }}>该事项的委托记录</Text>
                <Table<Rec>
                  size="small"
                  style={{ marginTop: 8 }}
                  rowKey="id"
                  dataSource={detailDelegations}
                  pagination={false}
                  columns={[
                    { title: '代行关系', dataIndex: 'chain_desc' },
                    { title: '委托原因', dataIndex: 'reason' },
                    { title: '状态', dataIndex: 'deleg_text', width: 160 },
                  ]}
                />
              </div>
            ) : null}
          </>
        ) : (
          <Text type="secondary">{detailLoading ? '加载中…' : '未获取到详情'}</Text>
        )}
      </Modal>

      {/* 人员指定弹窗：只放可填参数 */}
      <Modal
        open={assignRow != null}
        onCancel={() => setAssignRow(null)}
        onOk={() => void submitAssign()}
        okText="保存"
        cancelText="取消"
        confirmLoading={assignSaving}
        destroyOnHidden
        centered
        width={520}
        title={assignRow ? `人员指定 · ${String(assignRow.name ?? '')}` : '人员指定'}
      >
        <Form form={assignForm} layout="vertical" size="small" preserve={false}>
          <Form.Item label="部门" style={{ marginBottom: 12 }}>
            <Select
              showSearch
              optionFilterProp="label"
              allowClear
              value={assignDeptId}
              options={assignDeptOptions}
              placeholder="请先选择部门，再选人员"
              onChange={(v?: string) => setAssignDeptId(v)}
            />
          </Form.Item>
          <Form.Item
            name="personIds"
            label={assignRow?.kind === 'countersign' ? '会签人（可多选）' : '审批人（可多选）'}
            extra={<Text type="secondary" style={{ fontSize: 12 }}>候选来自「其他管理人员」已启用人员；先选部门再选人员，可切换部门继续添加，已选人员自动保留</Text>}
          >
            <Select
              mode="multiple"
              showSearch
              optionFilterProp="label"
              allowClear
              loading={candLoading}
              options={mergedOptions}
              placeholder={assignDeptId ? '从该部门候选中选择人员（可多选）' : '请先选择上方部门，再选择人员'}
            />
          </Form.Item>
        </Form>
      </Modal>

      {/* 修改执行规则（复用结构化弹窗） */}
      <ApprovalEnforcerModal
        open={ruleRow != null}
        row={ruleRow}
        onClose={() => setRuleRow(null)}
        onDone={() => {
          void refetch();
          void qc.invalidateQueries({ queryKey: ['approval-item-detail'] });
        }}
      />

      {/* 行内「委托/取消」统一弹窗（无生效委托＝登记；有生效委托＝可修改、可取消） */}
      <DelegationManageModal
        item={delegItem}
        onClose={() => setDelegItem(null)}
        onDone={() => {
          void refetch();
          void qc.invalidateQueries({ queryKey: ['approval-item-detail'] });
          void qc.invalidateQueries({ queryKey: ['approval-item-delegations'] });
        }}
      />
    </div>
  );
}

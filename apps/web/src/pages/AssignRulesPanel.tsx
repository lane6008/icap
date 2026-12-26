// 分派与公私海规则维护面板（M6-05 合并页：智能分派规则 + 询盘公私海规则 + 定向规则）。
// 读取 GET /rules/assign；阈值保存 PATCH /rules/assign；定向规则保存 PATCH /rules/assign/directed（M6-05-03）。
// 权限：阈值两节需 rule:edit（两部门经理/admin/gm/owner）；定向规则只开放销售部经理及其上级（gm/owner/系统管理员），
//       市场部经理进本页时第 03 节只读（后端同口径守护，前端仅控制可编辑控件的渲染）。
// 口径：数值阈值（认领上限 / 三档保护期 / 首触释放 / 提醒提前量）可手动设置；
// 判定纪律（分派顺序、撞单禁夺单、成交长期保护）后端恒定执行，界面只读展示。
// 排版走 rules/RuleKit：01~02 为可改参数（共用一次保存），03 定向规则整表维护，04 为只读纪律。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, AutoComplete, Button, InputNumber, Popconfirm, Select, Space, Table, Typography } from 'antd';
import type { TableColumnsType } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { apiGet, apiPatch } from '../api.js';
import { FIELD_VALUE_LABELS } from './ops/labels.js';
import {
  RuleDiscipline,
  RuleField,
  RuleFooterNote,
  RuleSaveBar,
  RuleSaveResult,
  RuleSection,
  RuleSectionSave,
  RuleVersionTags,
  ruleErrText as errText,
} from './rules/RuleKit.js';

interface AssignRule {
  defaultClaimCap: number;
  protectionNewDays: number;
  protectionContactedDays: number;
  protectionOpportunityDays: number;
  claimFirstTouchHours: number;
  recycleReminderHours: number;
}

interface DirectedRuleRow {
  id: number;
  rule_type: string;
  match_key: string;
  target_person_id: number | null;
  target_name: string | null;
  group_tag: string | null;
  min_seniority: number | null;
  priority: number;
  enabled: boolean;
}

/** 可编辑行：新增行 id=null（key 用负数递减负主键，仅本地渲染用）。 */
interface DirectedDraft extends Omit<DirectedRuleRow, 'id'> {
  id: number | null;
  key: number;
}

/** 提交体（新增行 id 为 null，服务端据此插入；不带 target_name 回显字段）。 */
type DirectedPayload = Omit<DirectedRuleRow, 'id' | 'target_name'> & { id: number | null };

/** 分派候选（GET /assign/candidates）：供「固定目标」下拉按 person 选人与回显负载。 */
interface AssignCandidate {
  person_id: number;
  real_name: string;
  dept_id?: number;
  dept_name?: string;
  seniority: number;
  load_cap: number;
  current_load: number;
  enabled: boolean;
  region: string | null;
  product_lines: string[];
  languages: string[];
}

interface AssignRuleView {
  rule: AssignRule;
  is_default: boolean;
  updated_at: string | null;
  warnings: string[];
  defaults: AssignRule;
  directedRules: DirectedRuleRow[];
}

/** 表单状态（null = 用户清空未填；提交前禁止空值，避免后端静默回落默认造成误解）。 */
interface FormState {
  defaultClaimCap: number | null;
  protectionNewDays: number | null;
  protectionContactedDays: number | null;
  protectionOpportunityDays: number | null;
  claimFirstTouchHours: number | null;
  recycleReminderHours: number | null;
}

const EMPTY_FORM: FormState = {
  defaultClaimCap: null,
  protectionNewDays: null,
  protectionContactedDays: null,
  protectionOpportunityDays: null,
  claimFirstTouchHours: null,
  recycleReminderHours: null,
};

/** 判定纪律：后端 domain 恒定执行，界面不提供开关。 */
const DISCIPLINE_ITEMS: { label: string; hint: string }[] = [
  { label: '分派顺序恒定', hint: '定向规则命中 → A 级线索优先资深销售 → 择优/轮询兜底 → 无候选入公海；顺序不可调，未命中不阻塞入库。' },
  { label: '撞单禁止夺单', hint: '客户已有他人私海活跃归属时，自动与手动分派一律拒绝，须走主管改派或人工仲裁。' },
  { label: '成交客户长期保护', hint: '已成交客户保护期恒为长期（无到期日），不参与超时回收。' },
  { label: '个人上限优先于默认', hint: '销售画像单独配置的私海上限优先生效，本页「默认认领上限」只兜底画像未配置的人。' },
];

/** 定向规则中文口径（复用 ops 值字典，禁止直出字段码）。 */
const RULE_TYPE_CN = FIELD_VALUE_LABELS.rule_type ?? {};
const MATCH_KEY_CN = FIELD_VALUE_LABELS.match_key ?? {};
const GROUP_TAG_CN = FIELD_VALUE_LABELS.group_tag ?? {};

/** 定向规则可写角色（与后端 DIRECTED_RULE_ROLES 同源）：销售部经理及其上级 + 系统管理员。 */
const DIRECTED_RULE_ROLES = ['sales_manager', 'gm', 'owner', 'system_admin'];

/** 定向规则四个维度（后端 assign_rule.rule_type 的 DB CHECK）。 */
const DIRECTED_TYPES = ['territory', 'product', 'language', 'channel'];

/** 命中值候选（按维度）：地域与渠道取系统既有枚举，产品线/语种从分派候选画像里汇；均用 AutoComplete 允许填新值。 */
const TERRITORY_KEYS = ['EMEA', 'NA', 'LATAM', 'APAC', 'CN', 'GLOBAL'];
const CHANNEL_KEYS = [
  'alibaba', 'mic', 'globalsources', 'email', 'website', 'whatsapp', 'facebook', 'instagram', 'linkedin', 'card', 'manual', 'feishu_forward',
];

/** 提交与服务端行只比业务实字段（忽略 target_name 回显与本地 key）。 */
function draftKey(r: DirectedRuleRow | DirectedDraft) {
  return {
    id: r.id,
    rule_type: r.rule_type,
    match_key: r.match_key,
    target_person_id: r.target_person_id,
    group_tag: r.group_tag,
    min_seniority: r.min_seniority,
    priority: r.priority,
    enabled: r.enabled,
  };
}

/** 命中值中文（优先 match_key 字典，再回退渠道字典）。 */
function matchLabel(v: string): string {
  return MATCH_KEY_CN[v] ?? FIELD_VALUE_LABELS.channel?.[v] ?? (v === 'GLOBAL' ? '全球' : v);
}

export function AssignRulesPanel({ readOnly = false, userRoles = [] }: { readOnly?: boolean; userRoles?: string[] }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['rules-assign'], queryFn: () => apiGet<AssignRuleView>('/rules/assign'), retry: false });
  // 定向规则要选人，候选池只在有编辑权时拉（避开无权角色的多余请求）。
  const canEditDirected = !readOnly && userRoles.some((r) => DIRECTED_RULE_ROLES.includes(r));
  const cands = useQuery({
    queryKey: ['assign-candidates'],
    queryFn: () => apiGet<AssignCandidate[]>('/assign/candidates'),
    enabled: canEditDirected,
    retry: false,
  });

  const [f, setF] = useState<FormState>(EMPTY_FORM);
  const [dr, setDr] = useState<DirectedDraft[]>([]);
  /** 「固定目标」单元格的部门筛选草稿（仅前端过滤人员候选，不随保存提交、不单独触发脏标记）。 */
  const [targetDeptFilter, setTargetDeptFilter] = useState<Record<number, string>>({});
  /** 本地是否改过定向规则表：改过则不因别处保存触发的重拉而被覆盖（避免草稿静默丢失）。 */
  const touched = useRef(false);
  const seq = useRef(0);

  useEffect(() => {
    const r = q.data?.rule;
    if (r) {
      setF({
        defaultClaimCap: r.defaultClaimCap,
        protectionNewDays: r.protectionNewDays,
        protectionContactedDays: r.protectionContactedDays,
        protectionOpportunityDays: r.protectionOpportunityDays,
        claimFirstTouchHours: r.claimFirstTouchHours,
        recycleReminderHours: r.recycleReminderHours,
      });
    }
  }, [q.data]);

  const mut = useMutation({
    mutationFn: (body: AssignRule) => apiPatch<AssignRuleView>('/rules/assign', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['rules-assign'] }),
  });

  const drMut = useMutation({
    mutationFn: (rows: DirectedPayload[]) => apiPatch<{ directedRules: DirectedRuleRow[]; warnings: string[] }>('/rules/assign/directed', rows),
    onSuccess: (res) => {
      // 以服务端回写为准（非法行已被剔除/回落），同时允许继续编辑
      touched.current = false;
      setDr(res.directedRules.map((r) => ({ ...r, key: r.id })));
      void qc.invalidateQueries({ queryKey: ['rules-assign'] });
    },
  });

  // 定向规则表与服务端同步：本地未改动过时跟随回显（保存后补主键也走本处）。
  useEffect(() => {
    const rows = q.data?.directedRules;
    if (!rows || touched.current) return;
    setDr(rows.map((r) => ({ ...r, key: r.id })));
  }, [q.data]);

  if (q.isLoading) return <Typography.Text type="secondary">加载中…</Typography.Text>;
  if (q.isError || !q.data) return <Alert type="warning" showIcon message={q.error ? errText(q.error) : '数据不可用'} />;
  const view = q.data;

  const invalid = Object.values(f).some((v) => v === null);

  const save = () =>
    mut.mutate({
      defaultClaimCap: f.defaultClaimCap as number,
      protectionNewDays: f.protectionNewDays as number,
      protectionContactedDays: f.protectionContactedDays as number,
      protectionOpportunityDays: f.protectionOpportunityDays as number,
      claimFirstTouchHours: f.claimFirstTouchHours as number,
      recycleReminderHours: f.recycleReminderHours as number,
    });

  // ── 定向规则（M6-05-03）整表维护 ────────────────────────────
  const patch = (key: number, row: Partial<DirectedDraft>) => {
    touched.current = true;
    setDr((s) => s.map((r) => (r.key === key ? { ...r, ...row } : r)));
  };
  const addDirected = () => {
    touched.current = true;
    setDr((s) => [
      ...s,
      {
        key: --seq.current,
        id: null,
        rule_type: 'territory',
        match_key: '',
        target_person_id: null,
        target_name: null,
        group_tag: null,
        min_seniority: null,
        priority: 100,
        enabled: true,
      },
    ]);
  };
  const dropDirected = (key: number) => {
    touched.current = true;
    setDr((s) => s.filter((r) => r.key !== key));
  };
  const revertDirected = () => {
    touched.current = false;
    setDr((view.directedRules ?? []).map((r) => ({ ...r, key: r.id })));
  };
  const saveDirected = () =>
    drMut.mutate(
      dr.map((r) => ({
        id: r.id,
        rule_type: r.rule_type,
        match_key: r.match_key,
        target_person_id: r.target_person_id,
        group_tag: r.group_tag,
        min_seniority: r.min_seniority,
        priority: r.priority,
        enabled: r.enabled,
      })),
    );

  const directedDirty = JSON.stringify(dr.map(draftKey)) !== JSON.stringify((view.directedRules ?? []).map(draftKey));
  /** 行不完整即拦住保存（命中值必填，且至少给一项收窄条件，避免存下一行“命中了但什么都不做”的噪声规则）。 */
  const directedIncomplete = dr.some(
    (r) => String(r.match_key).trim() === '' || (r.target_person_id == null && !r.group_tag && r.min_seniority == null),
  );
  /** 命中值候选：地域/渠道用系统枚举，产品线与语种从当前分派候选画像里汇（AutoComplete 仍允许填新值）。 */
  const matchOptions = (type: string): string[] => {
    if (type === 'territory') return TERRITORY_KEYS;
    if (type === 'channel') return CHANNEL_KEYS;
    const list = (cands.data ?? []).flatMap((c) => (type === 'product' ? c.product_lines ?? [] : c.languages ?? []));
    return [...new Set(list)];
  };

  /** 定向规则列：有编辑权时逐格换成控件，否则按中文口径只读渲染。 */
  const directedCols: TableColumnsType<DirectedDraft> = [
    {
      title: '类型',
      dataIndex: 'rule_type',
      width: 110,
      render: (v: string, r) =>
        canEditDirected ? (
          <Select
            size="small"
            style={{ width: 104 }}
            value={v}
            onChange={(nv) => patch(r.key, { rule_type: nv, match_key: matchOptions(nv).includes(r.match_key) ? r.match_key : '' })}
            options={DIRECTED_TYPES.map((t) => ({ value: t, label: RULE_TYPE_CN[t] ?? t }))}
          />
        ) : (
          (RULE_TYPE_CN[v] ?? v)
        ),
    },
    {
      title: '命中值',
      dataIndex: 'match_key',
      width: 180,
      render: (v: string, r) =>
        canEditDirected ? (
          <AutoComplete
            size="small"
            style={{ width: 172 }}
            value={v}
            placeholder="必填，如 EMEA / ja / 产品线名"
            onChange={(nv) => patch(r.key, { match_key: String(nv ?? '') })}
            options={matchOptions(r.rule_type).map((k) => ({ value: k, label: matchLabel(k) === k ? k : `${matchLabel(k)}（${k}）` }))}
            filterOption={(inp, opt) => String(opt?.value ?? '').toLowerCase().includes(inp.toLowerCase()) || String(opt?.label ?? '').includes(inp)}
          />
        ) : v ? (
          matchLabel(v)
        ) : (
          '—'
        ),
    },
    {
      title: '固定目标（先选部门再选人员）',
      dataIndex: 'target_person_id',
      width: 248,
      render: (v: number | null, r) => {
        if (!canEditDirected) return r.target_name ?? '—';
        const all = cands.data ?? [];
        const selected = v != null ? all.find((c) => c.person_id === Number(v)) : undefined;
        const deptKey = targetDeptFilter[r.key] ?? (selected ? String(selected.dept_id ?? 0) : '');
        const deptMap = new Map<string, string>();
        for (const c of all) deptMap.set(String(c.dept_id ?? 0), c.dept_name || '未分配部门');
        const deptOpts = [...deptMap.entries()].map(([value, label]) => ({ value, label }));
        const personOpts = all
          .filter((c) => (deptKey === '' ? Number(c.person_id) === Number(v) : String(c.dept_id ?? 0) === deptKey))
          .map((c) => ({
            value: c.person_id,
            label: `${c.real_name}（资深级 ${c.seniority} · 负载 ${c.current_load}/${c.load_cap}${c.enabled ? '' : ' · 已停用'}）`,
          }));
        if (v != null && !personOpts.some((o) => o.value === v)) {
          personOpts.push({
            value: v,
            label: selected ? selected.real_name : (r.target_name ?? '已指定人员'),
          });
        }
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <Select
              size="small"
              style={{ width: '100%' }}
              allowClear
              showSearch
              optionFilterProp="label"
              value={deptKey === '' ? undefined : deptKey}
              placeholder="1. 先选部门"
              onChange={(dv?: string) => {
                const nextDept = dv ?? '';
                setTargetDeptFilter((m) => ({ ...m, [r.key]: nextDept }));
                // 切部门后若原固定目标不在该部门，清空目标人员等待重选
                if (v != null) {
                  const cur = all.find((c) => c.person_id === Number(v));
                  if (!cur || nextDept === '' || String(cur.dept_id ?? 0) !== nextDept) {
                    patch(r.key, { target_person_id: null, target_name: null });
                  }
                }
              }}
              options={deptOpts}
            />
            <Select
              size="small"
              style={{ width: '100%' }}
              allowClear
              showSearch
              optionFilterProp="label"
              value={v ?? undefined}
              placeholder={deptKey === '' ? '2. 请先选上方部门' : cands.isFetching ? '候选加载中…' : '2. 再选固定人员（可不固定）'}
              onChange={(nv) => patch(r.key, { target_person_id: nv == null ? null : Number(nv), target_name: null })}
              options={personOpts}
            />
          </div>
        );
      },
    },
    {
      title: '限定小组',
      dataIndex: 'group_tag',
      width: 150,
      render: (v: string | null, r) =>
        canEditDirected ? (
          <AutoComplete
            size="small"
            style={{ width: 142 }}
            value={v ?? ''}
            placeholder="不限组"
            onChange={(nv) => patch(r.key, { group_tag: String(nv ?? '').trim() === '' ? null : String(nv).trim() })}
            options={Object.entries(GROUP_TAG_CN).map(([k, label]) => ({ value: k, label: label === k ? k : `${label}（${k}）` }))}
          />
        ) : v ? (
          (GROUP_TAG_CN[v] ?? v)
        ) : (
          '不限'
        ),
    },
    {
      title: '资深组别',
      dataIndex: 'min_seniority',
      width: 120,
      render: (v: number | null, r) =>
        canEditDirected ? (
          <Select
            size="small"
            style={{ width: 104 }}
            allowClear
            placeholder="不限"
            value={v ?? undefined}
            onChange={(nv) => patch(r.key, { min_seniority: nv == null ? null : Number(nv) })}
            options={[1, 2, 3, 4, 5].map((n) => ({ value: n, label: `≥${n}` }))}
          />
        ) : v == null ? (
          '不限'
        ) : (
          `≥${v}`
        ),
    },
    {
      title: '优先级',
      dataIndex: 'priority',
      width: 100,
      render: (v: number, r) =>
        canEditDirected ? <InputNumber size="small" min={1} max={999} style={{ width: 88 }} value={v} onChange={(nv) => patch(r.key, { priority: nv ?? 100 })} /> : v,
    },
    {
      title: '状态',
      dataIndex: 'enabled',
      width: 80,
      render: (v: boolean) => (v ? '启用' : '停用'),
    },
  ];
  if (canEditDirected) {
    directedCols.push({
      title: '操作',
      key: 'ops',
      width: 130,
      render: (_: unknown, r) => (
        <Space size={4}>
          <Button size="small" type="link" style={{ paddingInline: 4 }} onClick={() => patch(r.key, { enabled: !r.enabled })}>
            启/停
          </Button>
          <Popconfirm title="删除该定向规则？" description="保存后该规则从分派链路摘除（行仍软删留痕，可回溯）。" okText="删除" cancelText="取消" onConfirm={() => dropDirected(r.key)}>
            <Button size="small" type="link" danger style={{ paddingInline: 4 }}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    });
  }

  return (
    <div>
      <RuleSection
        no="M6-05-01"
        title="认领上限与回收提醒"
        note="执行入口在「销售转化 → 分派」：本页只改规则口径，回收扫描按本节阈值判定是否释放回公海。"
      >
        <RuleField label="私海认领默认上限（个）" hint={`每位销售私海可持有的活跃客户数上限，满载不再分派/认领。范围 1~500，默认 ${view.defaults.defaultClaimCap}。`}>
          <InputNumber min={1} max={500} step={1} style={{ width: 180 }} disabled={readOnly} value={f.defaultClaimCap} onChange={(v) => setF((s) => ({ ...s, defaultClaimCap: v }))} />
        </RuleField>
        <RuleField label="认领未首触释放窗口（小时）" hint={`认领后超过本时长仍无任何有效触达 → 自动释放回公海。范围 1~720 自然小时，默认 ${view.defaults.claimFirstTouchHours}。`}>
          <InputNumber min={1} max={720} step={1} style={{ width: 180 }} disabled={readOnly} value={f.claimFirstTouchHours} onChange={(v) => setF((s) => ({ ...s, claimFirstTouchHours: v }))} />
        </RuleField>
        <RuleField label="回收前提醒提前量（小时）" hint={`距释放不足本时长时先在工作台预警提醒归属人；须短于未首触释放窗口，否则自动回落。默认 ${view.defaults.recycleReminderHours}。`}>
          <InputNumber min={1} max={168} step={1} style={{ width: 180 }} disabled={readOnly} value={f.recycleReminderHours} onChange={(v) => setF((s) => ({ ...s, recycleReminderHours: v }))} />
        </RuleField>
      </RuleSection>

      <RuleSection no="M6-05-02" title="公海保护期" note="客户进入私海后的锁定期，期内不被超时回收；口径为自然日（PDP D4③），与工作日历无关。">
        <RuleField label="新分配保护期（天）" hint={`分派/认领入私海的初始锁定期，到期未推进即回收。范围 1~90，默认 ${view.defaults.protectionNewDays} 天。`}>
          <InputNumber min={1} max={90} step={1} style={{ width: 180 }} disabled={readOnly} value={f.protectionNewDays} onChange={(v) => setF((s) => ({ ...s, protectionNewDays: v }))} />
        </RuleField>
        <RuleField label="已沟通保护期（天）" hint={`产生有效往来后延长至本值；不应短于新分配档，否则后端回落默认。范围 1~365，默认 ${view.defaults.protectionContactedDays} 天。`}>
          <InputNumber min={1} max={365} step={1} style={{ width: 180 }} disabled={readOnly} value={f.protectionContactedDays} onChange={(v) => setF((s) => ({ ...s, protectionContactedDays: v }))} />
        </RuleField>
        <RuleField label="有商机保护期（天）" hint={`进入商机阶段（报价/寄样等）后延长至本值，保护在谈单不被回收。范围 1~365，默认 ${view.defaults.protectionOpportunityDays} 天。`}>
          <InputNumber min={1} max={365} step={1} style={{ width: 180 }} disabled={readOnly} value={f.protectionOpportunityDays} onChange={(v) => setF((s) => ({ ...s, protectionOpportunityDays: v }))} />
        </RuleField>
      </RuleSection>

      <RuleSaveBar
        saveText="保存分派规则"
        onSave={save}
        pending={mut.isPending}
        disabled={invalid}
        disabledHint="请先填齐全部参数（留空会被后端回落默认值）。"
        tags={<RuleVersionTags isDefault={view.is_default} updatedAt={view.updated_at} />}
        error={mut.isError ? errText(mut.error) : null}
        saved={
          mut.isSuccess ? (
            <RuleSaveResult
              warnings={mut.data.warnings}
              summary={`已生效：认领上限 ${mut.data.rule.defaultClaimCap} / 保护期 ${mut.data.rule.protectionNewDays}·${mut.data.rule.protectionContactedDays}·${mut.data.rule.protectionOpportunityDays} 天 / 未首触 ${mut.data.rule.claimFirstTouchHours} 小时 / 提醒提前 ${mut.data.rule.recycleReminderHours} 小时。`}
            />
          ) : null
        }
        showSave={!readOnly}
      />

      <RuleSection
        no="M6-05-03"
        title="定向规则"
        mode={canEditDirected ? 'edit' : 'readonly'}
        note="按区域 / 产品线 / 语种 / 渠道把询盘定向给固定销售或小组，是分派顺序的第一环；优先级数字越小越先命中。行内还可设「资深组别」门槛（资深级 1 初级 … 5 资深，留空为不限）：命中后只在资深级达标的销售里选（固定目标本人不达标时同样失效，改走组内兜底）。"
        extra={
          canEditDirected ? (
            <Space size={8}>
              <Button size="small" onClick={addDirected}>
                新增一条
              </Button>
              {directedDirty ? (
                <Button size="small" onClick={revertDirected}>
                  放弃修改
                </Button>
              ) : null}
              <RuleSectionSave text="保存定向规则" onSave={saveDirected} pending={drMut.isPending} disabled={directedIncomplete || !directedDirty} />
            </Space>
          ) : null
        }
      >
        <Table<DirectedDraft>
          size="small"
          rowKey={(r) => r.key}
          dataSource={dr}
          pagination={false}
          scroll={{ x: 'max-content' }}
          locale={{
            emptyText: canEditDirected ? '暂无定向规则（全部询盘走择优/轮询分派），点右上角「新增一条」开始配置' : '暂无定向规则（全部询盘走择优/轮询分派）',
          }}
          columns={directedCols}
        />
        {canEditDirected && directedDirty ? (
          <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 8 }}>
            本次列表即最终生效规则：删除的行保存后从分派链路摘除（软删留痕），下一次分派即按新规则命中。
          </Typography.Text>
        ) : null}
        {canEditDirected && directedIncomplete ? (
          <Typography.Text type="warning" style={{ fontSize: 12, display: 'block', marginTop: 8 }}>
            存在未填完整的规则行：命中值必填，且固定目标 / 限定小组 / 资深组别至少给一项。
          </Typography.Text>
        ) : null}
        {canEditDirected ? null : (
          <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 8 }}>
            定向规则由销售部经理及其上级（总经理 / 老板 / 系统管理员）维护，当前角色对本小节只读。
          </Typography.Text>
        )}
        {drMut.isError ? <Alert style={{ marginTop: 12 }} type="error" showIcon message={errText(drMut.error)} /> : null}
        {drMut.isSuccess && !directedDirty ? (
          <RuleSaveResult
            warnings={drMut.data.warnings}
            summary={`已保存 ${drMut.data.directedRules.length} 条定向规则（启用 ${drMut.data.directedRules.filter((r) => r.enabled).length} 条）。`}
          />
        ) : null}
      </RuleSection>

      <RuleSection no="M6-05-04" title="判定纪律" mode="readonly" note="防「抢单纠纷」「在谈单被误回收」，不随本页配置变化。">
        <RuleDiscipline items={DISCIPLINE_ITEMS} />
      </RuleSection>

      <RuleFooterNote>
        本页保存需「业务规则编辑」权限（01~02 节两部门经理皆可，03 节定向规则仅销售部经理及其上级可改）；保存后立即生效，规则版本 +1 并留存审计。
      </RuleFooterNote>
    </div>
  );
}

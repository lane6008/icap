// 分派与公私海规则维护面板（M6-04 + M6-05 合并页）。
// 读取 GET /rules/assign，保存 PATCH /rules/assign（rule:edit：两部门经理/admin/gm/owner；保存即生效并留审计）。
// 口径：数值阈值（认领上限 / 三档保护期 / 首触释放 / 提醒提前量）可手动设置；
// 判定纪律（分派顺序、撞单禁夺单、成交长期保护）后端恒定执行，界面只读展示；定向规则列表只读（数据在分派执行链路消费）。
// 排版走 rules/RuleKit：01~02 为可改参数（共用一次保存），03~04 为只读口径。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, InputNumber, Table, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { apiGet, apiPatch } from '../api.js';
import { FIELD_VALUE_LABELS } from './ops/labels.js';
import {
  RuleDiscipline,
  RuleField,
  RuleFooterNote,
  RuleSaveBar,
  RuleSaveResult,
  RuleSection,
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
  priority: number;
  enabled: boolean;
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

export function AssignRulesPanel({ readOnly = false }: { readOnly?: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['rules-assign'], queryFn: () => apiGet<AssignRuleView>('/rules/assign'), retry: false });

  const [f, setF] = useState<FormState>(EMPTY_FORM);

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

  return (
    <div>
      <RuleSection
        no="01"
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

      <RuleSection no="02" title="公海保护期" note="客户进入私海后的锁定期，期内不被超时回收；口径为自然日（PDP D4③），与工作日历无关。">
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

      <RuleSection no="03" title="定向规则" mode="readonly" note="按区域 / 产品线 / 语种 / 渠道把询盘定向给固定销售或小组，是分派顺序的第一环；优先级数字越小越先命中。">
        <Table<DirectedRuleRow>
          size="small"
          rowKey={(r) => r.id}
          dataSource={view.directedRules}
          pagination={false}
          scroll={{ x: 700 }}
          locale={{ emptyText: '暂无启用的定向规则（全部询盘走择优/轮询分派）' }}
          columns={[
            { title: '类型', dataIndex: 'rule_type', width: 110, render: (v: string) => RULE_TYPE_CN[v] ?? v },
            { title: '命中值', dataIndex: 'match_key', width: 150, render: (v: string) => MATCH_KEY_CN[v] ?? (v === 'GLOBAL' ? '全球' : v) },
            { title: '固定目标', dataIndex: 'target_name', width: 130, render: (v: string | null) => v ?? '—' },
            { title: '限定小组', dataIndex: 'group_tag', width: 120, render: (v: string | null) => (v ? GROUP_TAG_CN[v] ?? v : '—') },
            { title: '优先级', dataIndex: 'priority', width: 90 },
          ]}
        />
      </RuleSection>

      <RuleSection no="04" title="判定纪律" mode="readonly" note="防「抢单纠纷」「在谈单被误回收」，不随本页配置变化。">
        <RuleDiscipline items={DISCIPLINE_ITEMS} />
      </RuleSection>

      <RuleFooterNote>本页保存需「业务规则编辑」权限；保存后立即生效，规则版本 +1 并留存审计。</RuleFooterNote>
    </div>
  );
}

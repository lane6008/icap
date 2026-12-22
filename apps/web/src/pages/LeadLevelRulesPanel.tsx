// 线索等级规则维护面板（M6-03）。
// 读取 GET /rules/lead-level，保存 PATCH /rules/lead-level（rule:edit：两部门经理/admin/gm/owner；保存即生效并留审计）。
// 口径：三道关②识别按五维加权总分（0~100）落 ABCD 等级；本页只调「各维权重」与「分级线」，不直接改单条询盘分数。
// 排版走 rules/RuleKit：一次保存覆盖 01~02 全部参数，故保存条放在可改项之后、只读纪律之前。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, InputNumber, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { apiGet, apiPatch } from '../api.js';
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

interface LeadLevelRule {
  weights: { background: number; completeness: number; urgency: number; match: number; history: number };
  thresholds: { A: number; B: number; C: number };
}

interface LeadLevelRuleView {
  rule: LeadLevelRule;
  is_default: boolean;
  updated_at: string | null;
  warnings: string[];
  defaults: LeadLevelRule;
}

/** 表单状态（null = 用户清空未填；提交前禁止空值，避免后端静默回落默认造成误解）。 */
interface FormState {
  wBackground: number | null;
  wCompleteness: number | null;
  wUrgency: number | null;
  wMatch: number | null;
  wHistory: number | null;
  thA: number | null;
  thB: number | null;
  thC: number | null;
}

const EMPTY_FORM: FormState = {
  wBackground: null,
  wCompleteness: null,
  wUrgency: null,
  wMatch: null,
  wHistory: null,
  thA: null,
  thB: null,
  thC: null,
};

/** 判定纪律：后端 domain 恒定执行，界面不提供开关。 */
const DISCIPLINE_ITEMS: { label: string; hint: string }[] = [
  { label: '各维分值由 Agent 打分', hint: '五个维度（客户背景 / 需求完整度 / 采购紧急度 / 产品匹配度 / 历史互动）的 0~100 分由识别 Agent 依据询盘内容给出，本页只调权重与分级线，不直接改单条询盘分数。' },
  { label: '权重按实际和归一', hint: '总分 = Σ(维度分 × 权重) ÷ 权重和。五项不必凑满 100，系统按实际权重和归一；但不可全为 0（否则无法分级，后端回落默认权重）。' },
  { label: 'D 级为兜底段', hint: '只设 A / B / C 三条分级线：总分 ≥ A 线为 A 级，≥ B 线为 B 级，≥ C 线为 C 级，低于 C 线一律 D 级（须满足 A > B > C）。' },
  { label: '等级派生下游口径', hint: '分派优先级、首响 SLA、客户价值分层等均按此等级派生，改这里会连带影响销售侧响应节奏与分层展示。' },
];

export function LeadLevelRulesPanel() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['rules-lead-level'], queryFn: () => apiGet<LeadLevelRuleView>('/rules/lead-level'), retry: false });

  const [f, setF] = useState<FormState>(EMPTY_FORM);

  useEffect(() => {
    const r = q.data?.rule;
    if (r) {
      setF({
        wBackground: r.weights.background,
        wCompleteness: r.weights.completeness,
        wUrgency: r.weights.urgency,
        wMatch: r.weights.match,
        wHistory: r.weights.history,
        thA: r.thresholds.A,
        thB: r.thresholds.B,
        thC: r.thresholds.C,
      });
    }
  }, [q.data]);

  const mut = useMutation({
    mutationFn: (body: LeadLevelRule) => apiPatch<LeadLevelRuleView>('/rules/lead-level', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['rules-lead-level'] }),
  });

  if (q.isLoading) return <Typography.Text type="secondary">加载中…</Typography.Text>;
  if (q.isError || !q.data) return <Alert type="warning" showIcon message={q.error ? errText(q.error) : '数据不可用'} />;
  const view = q.data;

  const invalid =
    f.wBackground === null ||
    f.wCompleteness === null ||
    f.wUrgency === null ||
    f.wMatch === null ||
    f.wHistory === null ||
    f.thA === null ||
    f.thB === null ||
    f.thC === null;

  const save = () =>
    mut.mutate({
      weights: {
        background: f.wBackground as number,
        completeness: f.wCompleteness as number,
        urgency: f.wUrgency as number,
        match: f.wMatch as number,
        history: f.wHistory as number,
      },
      thresholds: { A: f.thA as number, B: f.thB as number, C: f.thC as number },
    });

  return (
    <div>
      <RuleSection no="M6-03-01" title="五维打分权重" note="每条询盘按五个维度各得 0~100 分，再按下列权重加权求总分（0~100）。权重和不为 100 时系统自动归一，只需填相对比例。">
        <RuleField label="客户背景实力权重" hint={`买家规模 / 真实性 / 资信等背景信号的分值占比。范围 0~100，默认 ${view.defaults.weights.background}。`}>
          <InputNumber min={0} max={100} step={1} style={{ width: 180 }} value={f.wBackground} onChange={(v) => setF((s) => ({ ...s, wBackground: v }))} />
        </RuleField>
        <RuleField label="需求完整度权重" hint={`产品 / 数量 / 规格 / 目的港等要素齐全程度的占比。范围 0~100，默认 ${view.defaults.weights.completeness}。`}>
          <InputNumber min={0} max={100} step={1} style={{ width: 180 }} value={f.wCompleteness} onChange={(v) => setF((s) => ({ ...s, wCompleteness: v }))} />
        </RuleField>
        <RuleField label="采购紧急度权重" hint={`交期紧迫、明确采购时间窗等紧迫信号的占比。范围 0~100，默认 ${view.defaults.weights.urgency}。`}>
          <InputNumber min={0} max={100} step={1} style={{ width: 180 }} value={f.wUrgency} onChange={(v) => setF((s) => ({ ...s, wUrgency: v }))} />
        </RuleField>
        <RuleField label="产品匹配度权重" hint={`询盘品类与我方主营 / 可售产品吻合程度的占比。范围 0~100，默认 ${view.defaults.weights.match}。`}>
          <InputNumber min={0} max={100} step={1} style={{ width: 180 }} value={f.wMatch} onChange={(v) => setF((s) => ({ ...s, wMatch: v }))} />
        </RuleField>
        <RuleField label="历史互动权重" hint={`该客户历史往来 / 互动频次的占比（新客该项偏低）。范围 0~100，默认 ${view.defaults.weights.history}。`}>
          <InputNumber min={0} max={100} step={1} style={{ width: 180 }} value={f.wHistory} onChange={(v) => setF((s) => ({ ...s, wHistory: v }))} />
        </RuleField>
      </RuleSection>

      <RuleSection no="M6-03-02" title="ABCD 等级标准" note="按加权总分落等级：总分 ≥ A 线为 A 级，≥ B 线为 B 级，≥ C 线为 C 级，低于 C 线为 D 级。三条线须满足 A > B > C。">
        <RuleField label="A 级分数线（0~100）" hint={`总分 ≥ 本值判为 A 级（最高优先，资深销售优先分派）。默认 ${view.defaults.thresholds.A}。`}>
          <InputNumber min={0} max={100} step={1} style={{ width: 180 }} value={f.thA} onChange={(v) => setF((s) => ({ ...s, thA: v }))} />
        </RuleField>
        <RuleField label="B 级分数线（须低于 A）" hint={`总分 ≥ 本值（且低于 A 线）判为 B 级。默认 ${view.defaults.thresholds.B}。`}>
          <InputNumber min={0} max={100} step={1} style={{ width: 180 }} value={f.thB} onChange={(v) => setF((s) => ({ ...s, thB: v }))} />
        </RuleField>
        <RuleField label="C 级分数线（须低于 B）" hint={`总分 ≥ 本值（且低于 B 线）判为 C 级；低于本值判为 D 级。默认 ${view.defaults.thresholds.C}。`}>
          <InputNumber min={0} max={100} step={1} style={{ width: 180 }} value={f.thC} onChange={(v) => setF((s) => ({ ...s, thC: v }))} />
        </RuleField>
      </RuleSection>

      <RuleSaveBar
        saveText="保存线索等级规则"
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
              summary={`已生效：权重（背景 ${mut.data.rule.weights.background} / 完整度 ${mut.data.rule.weights.completeness} / 紧急度 ${mut.data.rule.weights.urgency} / 匹配度 ${mut.data.rule.weights.match} / 互动 ${mut.data.rule.weights.history}）/ 分级线 A≥${mut.data.rule.thresholds.A}、B≥${mut.data.rule.thresholds.B}、C≥${mut.data.rule.thresholds.C}。`}
            />
          ) : null
        }
      />

      <RuleSection no="M6-03-03" title="判定纪律" mode="readonly" note="分级口径后端恒定执行，不随本页配置变化。">
        <RuleDiscipline items={DISCIPLINE_ITEMS} />
      </RuleSection>

      <RuleFooterNote>本页保存需「业务规则编辑」权限；保存后立即生效，下一条询盘三道关②识别分级即按新标准落级，规则版本 +1 并留存审计。</RuleFooterNote>
    </div>
  );
}

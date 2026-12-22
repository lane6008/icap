// 查重归一规则维护面板（M6-02）。
// 读取 GET /rules/dedup，保存 PATCH /rules/dedup（rule:edit：两部门经理/admin/gm/owner；保存即生效并留审计）。
// 口径：实体归一只看强键（邮箱/电话/公司名/域名）加权相似度，内容相似不参与；
// 时间窗（客户比对/同单判定）可手动设置；权重开放调整（全 0 会被后端回落默认）；自动合并提供总开关。
// 排版走 rules/RuleKit：一次保存覆盖 01~04 全部参数，故保存条放在可改项之后、只读纪律之前。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, InputNumber, Space, Switch, Typography } from 'antd';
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

interface DedupRule {
  customerWindowDays: number;
  dealWindowDays: number;
  mergeThreshold: number;
  reviewThreshold: number;
  autoMerge: boolean;
  weights: { email: number; phone: number; company: number; domain: number };
  subjectMinSimilarity: number;
}

interface DedupRuleView {
  rule: DedupRule;
  is_default: boolean;
  updated_at: string | null;
  warnings: string[];
  defaults: DedupRule;
}

/** 表单状态（null = 用户清空未填；提交前禁止空值，避免后端静默回落默认造成误解）。 */
interface FormState {
  customerWindowDays: number | null;
  dealWindowDays: number | null;
  mergeThreshold: number | null;
  reviewThreshold: number | null;
  autoMerge: boolean;
  wEmail: number | null;
  wPhone: number | null;
  wCompany: number | null;
  wDomain: number | null;
  subjectMinSimilarity: number | null;
}

const EMPTY_FORM: FormState = {
  customerWindowDays: null,
  dealWindowDays: null,
  mergeThreshold: null,
  reviewThreshold: null,
  autoMerge: true,
  wEmail: null,
  wPhone: null,
  wCompany: null,
  wDomain: null,
  subjectMinSimilarity: null,
};

/** 判定纪律：后端 domain 恒定执行，界面不提供开关。 */
const DISCIPLINE_ITEMS: { label: string; hint: string }[] = [
  { label: '内容相似不参与归一', hint: '同一条询价可能被不同客户转发：是否同一客户只看邮箱/电话/公司名/域名等强键，正文再像也不自动并档。' },
  { label: '免费邮箱域不计分', hint: 'gmail / qq / 163 等公共邮箱域不作为「同一客户」证据，仅企业独立域名参与域名维打分。' },
  { label: '他人私海禁止静默合并', hint: '疑似同一客户但命中他人私海时一律转人工仲裁（查重复核队列），不允许系统自动并入。' },
  { label: '疑似不静默合并', hint: '相似度落在仲裁线与合并线之间只标记「疑似重复」交人工确认，不自动改归属。' },
];

export function DedupRulesPanel() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['rules-dedup'], queryFn: () => apiGet<DedupRuleView>('/rules/dedup'), retry: false });

  const [f, setF] = useState<FormState>(EMPTY_FORM);

  useEffect(() => {
    const r = q.data?.rule;
    if (r) {
      setF({
        customerWindowDays: r.customerWindowDays,
        dealWindowDays: r.dealWindowDays,
        mergeThreshold: r.mergeThreshold,
        reviewThreshold: r.reviewThreshold,
        autoMerge: r.autoMerge,
        wEmail: r.weights.email,
        wPhone: r.weights.phone,
        wCompany: r.weights.company,
        wDomain: r.weights.domain,
        subjectMinSimilarity: r.subjectMinSimilarity,
      });
    }
  }, [q.data]);

  const mut = useMutation({
    mutationFn: (body: DedupRule) => apiPatch<DedupRuleView>('/rules/dedup', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['rules-dedup'] }),
  });

  if (q.isLoading) return <Typography.Text type="secondary">加载中…</Typography.Text>;
  if (q.isError || !q.data) return <Alert type="warning" showIcon message={q.error ? errText(q.error) : '数据不可用'} />;
  const view = q.data;

  const invalid =
    f.customerWindowDays === null ||
    f.dealWindowDays === null ||
    f.mergeThreshold === null ||
    f.reviewThreshold === null ||
    f.wEmail === null ||
    f.wPhone === null ||
    f.wCompany === null ||
    f.wDomain === null ||
    f.subjectMinSimilarity === null;

  const save = () =>
    mut.mutate({
      customerWindowDays: f.customerWindowDays as number,
      dealWindowDays: f.dealWindowDays as number,
      mergeThreshold: f.mergeThreshold as number,
      reviewThreshold: f.reviewThreshold as number,
      autoMerge: f.autoMerge,
      weights: { email: f.wEmail as number, phone: f.wPhone as number, company: f.wCompany as number, domain: f.wDomain as number },
      subjectMinSimilarity: f.subjectMinSimilarity as number,
    });

  return (
    <div>
      <RuleSection no="M6-02-01" title="比对时间窗" note="查重只比对时间窗内的历史数据：窗口越短越不易误并老客户档案，越长越易识别跨月复购。">
        <RuleField label="客户比对窗口（天）" hint={`判「是否同一客户」时只与最近 N 天有往来的客户比对强键。范围 1~365，默认 ${view.defaults.customerWindowDays} 天。`}>
          <InputNumber min={1} max={365} step={1} style={{ width: 180 }} value={f.customerWindowDays} onChange={(v) => setF((s) => ({ ...s, customerWindowDays: v }))} />
        </RuleField>
        <RuleField label="同单判定窗口（天）" hint={`判为同一客户后，再查其最近 N 天进行中询盘是否同属一单。范围 1~90，默认 ${view.defaults.dealWindowDays} 天。`}>
          <InputNumber min={1} max={90} step={1} style={{ width: 180 }} value={f.dealWindowDays} onChange={(v) => setF((s) => ({ ...s, dealWindowDays: v }))} />
        </RuleField>
      </RuleSection>

      <RuleSection no="M6-02-02" title="合并判定阈值" note="相似度 = 命中强键权重 ÷ 双方都具备的可比强键权重（0~1）：达合并线判同一客户，介于仲裁线与合并线之间判疑似重复。">
        <RuleField label="自动合并线（0.5~1）" hint={`相似度 ≥ 本值即判同一客户并自动合并；调高更保守。默认 ${view.defaults.mergeThreshold}。`}>
          <InputNumber min={0.5} max={1} step={0.05} style={{ width: 180 }} value={f.mergeThreshold} onChange={(v) => setF((s) => ({ ...s, mergeThreshold: v }))} />
        </RuleField>
        <RuleField label="人工仲裁线（0.1~合并线）" hint={`相似度 ≥ 本值但低于合并线 → 疑似重复，进「查重复核」队列。必须低于合并线，默认 ${view.defaults.reviewThreshold}。`}>
          <InputNumber min={0.1} max={1} step={0.05} style={{ width: 180 }} value={f.reviewThreshold} onChange={(v) => setF((s) => ({ ...s, reviewThreshold: v }))} />
        </RuleField>
        <RuleField label="自动合并总开关" hint="关闭后即使达合并线也不自动并档，一律转人工仲裁（团队磨合期或历史数据较脏时用）。">
          <Space>
            <Switch checked={f.autoMerge} onChange={(v) => setF((s) => ({ ...s, autoMerge: v }))} checkedChildren="开" unCheckedChildren="关" />
            <Typography.Text style={{ fontSize: 13 }}>{f.autoMerge ? '达线自动合并' : '达线也转人工仲裁'}</Typography.Text>
          </Space>
        </RuleField>
      </RuleSection>

      <RuleSection no="M6-02-03" title="强键权重" note="各维度取 0~1，只影响双方都具备该维度时的计分比例；四项不可全为 0（后端会回落默认权重）。">
        <RuleField label="邮箱权重" hint={`最强客户身份键，归一后完全一致才计分。默认 ${view.defaults.weights.email}。`}>
          <InputNumber min={0} max={1} step={0.05} style={{ width: 180 }} value={f.wEmail} onChange={(v) => setF((s) => ({ ...s, wEmail: v }))} />
        </RuleField>
        <RuleField label="电话权重" hint={`归一（仅留数字含国家码）后一致才计分。默认 ${view.defaults.weights.phone}。`}>
          <InputNumber min={0} max={1} step={0.05} style={{ width: 180 }} value={f.wPhone} onChange={(v) => setF((s) => ({ ...s, wPhone: v }))} />
        </RuleField>
        <RuleField label="公司名权重" hint={`去法律后缀、去标点归一后一致才计分。默认 ${view.defaults.weights.company}。`}>
          <InputNumber min={0} max={1} step={0.05} style={{ width: 180 }} value={f.wCompany} onChange={(v) => setF((s) => ({ ...s, wCompany: v }))} />
        </RuleField>
        <RuleField label="域名权重" hint={`邮箱企业域名一致计分（免费邮箱域不计分，见纪律）。默认 ${view.defaults.weights.domain}。`}>
          <InputNumber min={0} max={1} step={0.05} style={{ width: 180 }} value={f.wDomain} onChange={(v) => setF((s) => ({ ...s, wDomain: v }))} />
        </RuleField>
      </RuleSection>

      <RuleSection no="M6-02-04" title="同单判定" note="同一客户可能同时询多单：按主题文本近似度判断是否算「同一单业务」。">
        <RuleField
          label="主题相似度下限（0~1）"
          hint={`同单窗口内主题相似度 ≥ 本值即归并入既有询盘；调低更易判同单，调高只接受几乎相同主题。默认 ${view.defaults.subjectMinSimilarity}。`}
        >
          <InputNumber min={0} max={1} step={0.05} style={{ width: 180 }} value={f.subjectMinSimilarity} onChange={(v) => setF((s) => ({ ...s, subjectMinSimilarity: v }))} />
        </RuleField>
      </RuleSection>

      <RuleSaveBar
        saveText="保存查重归一规则"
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
              summary={`已生效：客户窗口 ${mut.data.rule.customerWindowDays} 天 / 同单窗口 ${mut.data.rule.dealWindowDays} 天 / 合并线 ${mut.data.rule.mergeThreshold} / 仲裁线 ${mut.data.rule.reviewThreshold} / 自动合并 ${mut.data.rule.autoMerge ? '开' : '关'}。`}
            />
          ) : null
        }
      />

      <RuleSection no="M6-02-05" title="判定纪律" mode="readonly" note="防「同内容不同客户误并」「免费邮箱误判」「抢单纠纷」，不随本页配置变化。">
        <RuleDiscipline items={DISCIPLINE_ITEMS} />
      </RuleSection>

      <RuleFooterNote>本页保存需「业务规则编辑」权限；保存后立即生效，规则版本 +1 并留存审计。</RuleFooterNote>
    </div>
  );
}

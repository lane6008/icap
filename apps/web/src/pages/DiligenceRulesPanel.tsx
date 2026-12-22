// 背调规则维护面板（M6-04）：通过与不通过判定规则 + 判定纪律。
// 读取 GET /compliance/rules/diligence-verdict，保存 POST /compliance/rules/diligence-verdict
//（rule:edit：两部门经理；gm/owner/系统管理员走全开旁路；保存即生效并留审计）。
// 口径：判定规则给出绿/黄/红灯的门槛。原「分渠道背调方案」（背调方案 / 数据源 / 红线清单）已下线，
//   改由 M3「发起背调」表单逐单选择填写（见 ops/DiligenceRunModal.tsx 与 diligence.service.ts run()）。
// 排版走 rules/RuleKit：判定规则卡可改并保存，只读纪律单独成卡。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, InputNumber, Space, Switch, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../api.js';
import {
  RuleDiscipline,
  RuleField,
  RuleFooterNote,
  RuleSaveResult,
  RuleSection,
  RuleVersionTags,
  ruleErrText as errText,
} from './rules/RuleKit.js';

/** 通过与不通过判定规则（与 domain DiligenceVerdictRule 同形状）。 */
interface VerdictRule {
  passMinVerifiedLayers: number;
  passMaxPendingItems: number;
  blockHighPaymentRisk: boolean;
  blockHighRiskCountry: boolean;
}

interface VerdictView {
  rule: VerdictRule;
  defaults: VerdictRule;
  is_default: boolean;
  active: boolean;
  version: number;
  updated_at: string | null;
  warnings: string[];
}

/** 判定规则表单状态（null = 用户清空未填；提交前禁止空值，避免后端静默回落默认造成误解）。 */
interface VerdictForm {
  passMinVerifiedLayers: number | null;
  passMaxPendingItems: number | null;
  blockHighPaymentRisk: boolean;
  blockHighRiskCountry: boolean;
}

/** 判定纪律：后端 domain 恒定执行，界面不提供开关。 */
const VERDICT_DISCIPLINE: { label: string; hint: string }[] = [
  { label: '名单命中即红线', hint: '制裁 / 出口管制 / 不可靠实体名单命中，或人工追加红线标记 → 红灯判「不通过」，不随本页阈值变化。' },
  { label: '红线报告不得判通过', hint: '改判弹窗不给红线报告选「通过」，只能判不通过或走「人工放行（解除红线）」；放行只解除首响挂起与阶段门，发信仍拦。' },
  { label: '名单覆盖不全不给绿灯', hint: '权威名单源未接入（当前为人工清单）时「未查到 ≠ 无风险」，一律最多黄灯。' },
  { label: '不自动确认可开发', hint: '无论灯色多绿都不自动写「已通过」，必须人工在「销售转化 → 背调」页改判留痕。' },
];

export function DiligenceRulesPanel({ readOnly = false }: { readOnly?: boolean }) {
  const qc = useQueryClient();
  const vq = useQuery({ queryKey: ['rules-diligence-verdict'], queryFn: () => apiGet<VerdictView>('/compliance/rules/diligence-verdict'), retry: false });

  const [vf, setVf] = useState<VerdictForm | null>(null);
  useEffect(() => {
    const r = vq.data?.rule;
    if (r) {
      setVf({
        passMinVerifiedLayers: r.passMinVerifiedLayers,
        passMaxPendingItems: r.passMaxPendingItems,
        blockHighPaymentRisk: r.blockHighPaymentRisk,
        blockHighRiskCountry: r.blockHighRiskCountry,
      });
    }
  }, [vq.data]);

  const vmut = useMutation({
    mutationFn: (body: VerdictRule) => apiPost<{ rule: VerdictRule; warnings: string[] }>('/compliance/rules/diligence-verdict', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['rules-diligence-verdict'] }),
  });

  const verdictInvalid = vf === null || vf.passMinVerifiedLayers === null || vf.passMaxPendingItems === null;

  if (vq.isLoading) return <Typography.Text type="secondary">加载中…</Typography.Text>;
  if (vq.isError || !vq.data || !vf) return <Alert type="warning" showIcon message={vq.error ? errText(vq.error) : '判定规则数据不可用'} />;
  const vd = vq.data;

  const saveVerdict = () =>
    vmut.mutate({
      passMinVerifiedLayers: vf.passMinVerifiedLayers as number,
      passMaxPendingItems: vf.passMaxPendingItems as number,
      blockHighPaymentRisk: vf.blockHighPaymentRisk,
      blockHighRiskCountry: vf.blockHighRiskCountry,
    });

  return (
    <div>
      <RuleSection
        no="M6-04-01"
        title="通过与不通过判定规则"
        note="背调出结论时按本节阈值定灯色：绿灯＝可判「通过（确认可开发）」，黄灯＝需人工复核后定，红灯＝命中红线只能判不通过或人工放行。"
        extra={
          <Space size={8} wrap>
            <RuleVersionTags isDefault={vd.is_default} updatedAt={vd.updated_at} active={vd.active} />
            {!readOnly ? (
              <Button size="small" type="primary" loading={vmut.isPending} disabled={verdictInvalid} onClick={saveVerdict}>
                保存判定规则
              </Button>
            ) : null}
          </Space>
        }
      >
        <RuleField
          label="通过所需已验证证据层数（层）"
          hint={`8 层证据链中已核验通过的层数至少达本值才可能给绿灯。范围 1~8，默认 ${vd.defaults.passMinVerifiedLayers}（全层齐备）。`}
        >
          <InputNumber
            min={1}
            max={8}
            step={1}
            style={{ width: 180 }}
            disabled={readOnly}
            value={vf.passMinVerifiedLayers}
            onChange={(x) => setVf((s) => ({ ...(s as VerdictForm), passMinVerifiedLayers: x }))}
          />
        </RuleField>
        <RuleField
          label="允许待核实项上限（项）"
          hint={`报告内「未查到 / 未验证」条数不超过本值才可能给绿灯；调高即容忍部分证据未核完。范围 0~20，默认 ${vd.defaults.passMaxPendingItems}。`}
        >
          <InputNumber
            min={0}
            max={20}
            step={1}
            style={{ width: 180 }}
            disabled={readOnly}
            value={vf.passMaxPendingItems}
            onChange={(x) => setVf((s) => ({ ...(s as VerdictForm), passMaxPendingItems: x }))}
          />
        </RuleField>
        <RuleField label="付款风险高/极高不得判通过" hint="开启时 D/P、远期 L/C、D/A、O/A 等高风险条款一律压黄灯需上级审批；关闭后只作提示不再拦绿灯。">
          <Switch
            checked={vf.blockHighPaymentRisk}
            disabled={readOnly}
            checkedChildren="拦"
            unCheckedChildren="放"
            onChange={(x) => setVf((s) => ({ ...(s as VerdictForm), blockHighPaymentRisk: x }))}
          />
        </RuleField>
        <RuleField label="命中高风险国家不得判通过" hint="开启时 FATF 灰/黑名单等存疑命中一律压黄灯人工复核；制裁名单命中属红线，不受本开关影响。">
          <Switch
            checked={vf.blockHighRiskCountry}
            disabled={readOnly}
            checkedChildren="拦"
            unCheckedChildren="放"
            onChange={(x) => setVf((s) => ({ ...(s as VerdictForm), blockHighRiskCountry: x }))}
          />
        </RuleField>
        {verdictInvalid ? (
          <Alert style={{ marginTop: 12 }} type="warning" showIcon message="请先填齐两个数值项（留空会被后端回落默认值）。" />
        ) : null}
        {vmut.isError ? <Alert style={{ marginTop: 12 }} type="error" showIcon message={errText(vmut.error)} /> : null}
        {vmut.isSuccess ? (
          <RuleSaveResult
            warnings={vmut.data.warnings}
            summary={`判定口径已生效：已验证证据 ≥${vmut.data.rule.passMinVerifiedLayers} 层、待核实 ≤${vmut.data.rule.passMaxPendingItems} 项${
              vmut.data.rule.blockHighPaymentRisk ? '、高付款风险拦通过' : '、高付款风险不拦通过'
            }${vmut.data.rule.blockHighRiskCountry ? '、高风险国家拦通过' : '、高风险国家不拦通过'}。`}
          />
        ) : null}
      </RuleSection>

      <RuleSection
        no="M6-04-02"
        title="判定纪律"
        mode="readonly"
        note="背调域合规红线纪律，防「机器自动放行」与「绕过人工复核」，不随本页判定规则的调整而改变。"
      >
        <RuleDiscipline items={VERDICT_DISCIPLINE} />
      </RuleSection>

      <RuleFooterNote>
        本页保存需「业务规则编辑」权限；保存后立即生效（只影响此后新出具的报告，历史报告按当时口径留存），规则版本 +1 并留存审计。
      </RuleFooterNote>
    </div>
  );
}

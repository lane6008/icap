// 询盘信息过滤规则 · 采集过滤阈值/频率 + 销售地区维护面板（M6-01）。
// 读取 GET /compliance/rules，保存走 POST /compliance/rules/collection（rule:edit：两部门经理/admin/gm/owner）。
// 口径：四类特征阈值 0..1（调低＝更严格易拦截，调高＝更宽松多放行）；
// 目标与剔除国家重叠时由后端 domain 校验按「剔除优先」回落并回告警；
// 合规强制项（授权账号/平台条款/数据最小化）后端一律强制开，界面只读。
// 排版走 rules/RuleKit（编号小节 + 参数行），本页只管数据与校验。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, InputNumber, Select, Space, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../api.js';
import { COUNTRIES, countryLabel } from '../nav/countries.js';
import {
  RuleDiscipline,
  RuleField,
  RuleFooterNote,
  RuleNoteRow,
  RuleSaveResult,
  RuleSection,
  RuleSectionSave,
  ruleErrText as errText,
} from './rules/RuleKit.js';

interface CollectionFilterRule {
  noise: number;
  priceHunting: number;
  freightForwarder: number;
  phishing: number;
  maxRateRps: number;
  authorizedAccountsOnly: boolean;
  honorPlatformTerms: boolean;
  dataMinimization: boolean;
  targetCountries: string[];
  excludedCountries: string[];
}

interface RulesResponse {
  collectionFilter: CollectionFilterRule;
  collectionActive: boolean;
}

interface SaveResponse {
  resolved: CollectionFilterRule;
  warnings: string[];
}

const COUNTRY_OPTIONS = COUNTRIES.map((c) => ({ label: `${c.flag} ${c.name}（${c.code}）`, value: c.code }));

// 采集频率上限的合理天花板（每秒请求数 req/s），非时间/SLA 常量（与 domain MAX_RATE_RPS_CEILING 同值）。
const MAX_RATE_RPS_CEILING = 1000; // eslint-disable-line icap/no-raw-time-constants

/** 四项特征阈值 + 采集频率的可编辑状态（null = 用户清空未填）。 */
interface ThresholdForm {
  noise: number | null;
  priceHunting: number | null;
  freightForwarder: number | null;
  phishing: number | null;
  maxRateRps: number | null;
}

/** 每项参数的中文标题与一句口径（范围/默认值/调整方向），与 domain/crossborder.ts 一致。 */
const PARAM_HINTS: { key: keyof ThresholdForm; label: string; hint: string; min: number; max: number; step: number }[] = [
  {
    key: 'noise',
    label: '噪声阈值',
    hint: '判为「噪声/垃圾」的特征分判定线。范围 0~1，默认 0.6；调低拦得更多。',
    min: 0,
    max: 1,
    step: 0.05,
  },
  {
    key: 'priceHunting',
    label: '套价阈值',
    hint: '判为「只套报价、无真实采购意向」的判定线。范围 0~1，默认 0.6。',
    min: 0,
    max: 1,
    step: 0.05,
  },
  {
    key: 'freightForwarder',
    label: '货代阈值',
    hint: '判为「货代/物流揽货推销」的判定线。范围 0~1，默认 0.6。',
    min: 0,
    max: 1,
    step: 0.05,
  },
  {
    key: 'phishing',
    label: '钓鱼阈值',
    hint: '判为「钓鱼链接/欺诈」的判定线。范围 0~1，默认 0.7（误伤成本高，设得更保守）。',
    min: 0,
    max: 1,
    step: 0.05,
  },
  {
    key: 'maxRateRps',
    label: '采集频率上限（次/秒）',
    hint: '各数据源自动采集允许的每秒最大请求数。范围 1~1000，默认 5；过高易触发平台风控。',
    min: 1,
    max: MAX_RATE_RPS_CEILING,
    step: 1,
  },
];

/** 合规强制项：后端一律强制开（domain enforceTrue），界面只读。 */
const FORCED_ITEMS: { label: string; hint: string }[] = [
  { label: '仅授权账号采集', hint: '只允许使用公司已登记授权的账号执行采集，防止用私人或未授权账号抓数据。' },
  { label: '遵守平台条款', hint: '采集受各数据源平台用户协议与抓取约定约束（频率、范围、禁抓项）。' },
  { label: '数据最小化', hint: '只采集业务必需字段，并可按需删除个人数据，满足 PIPL / PDPA 等法规。' },
];

/** 已选国家的国旗列（贴合同参考图的「国旗 + 名称」样式）。 */
function CountryFlags({ codes, empty }: { codes: string[]; empty: string }) {
  if (codes.length === 0) return <Typography.Text type="secondary">{empty}</Typography.Text>;
  return (
    <Space wrap size={[16, 12]} style={{ marginTop: 10 }}>
      {codes.map((code) => {
        const [flag, ...rest] = countryLabel(code).split(' ');
        return (
          <div key={code} style={{ textAlign: 'center', width: 72 }}>
            <div style={{ fontSize: 28, lineHeight: 1.2 }}>{flag}</div>
            <div style={{ fontSize: 12, color: '#666' }}>{rest.slice(0, -1).join(' ') || code}</div>
          </div>
        );
      })}
    </Space>
  );
}

export function FilterRulesPanel() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['compliance-rules'],
    queryFn: () => apiGet<RulesResponse>('/compliance/rules'),
    retry: false,
  });

  const [target, setTarget] = useState<string[]>([]);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [th, setTh] = useState<ThresholdForm>({ noise: null, priceHunting: null, freightForwarder: null, phishing: null, maxRateRps: null });

  useEffect(() => {
    const cf = q.data?.collectionFilter;
    if (cf) {
      setTarget(cf.targetCountries ?? []);
      setExcluded(cf.excludedCountries ?? []);
      setTh({ noise: cf.noise, priceHunting: cf.priceHunting, freightForwarder: cf.freightForwarder, phishing: cf.phishing, maxRateRps: cf.maxRateRps });
    }
  }, [q.data]);

  const mut = useMutation({
    mutationFn: (_from: 'thresholds' | 'region') =>
      apiPost<SaveResponse>('/compliance/rules/collection', {
        noise: th.noise,
        priceHunting: th.priceHunting,
        freightForwarder: th.freightForwarder,
        phishing: th.phishing,
        maxRateRps: th.maxRateRps,
        targetCountries: target,
        excludedCountries: excluded,
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['compliance-rules'] }),
  });

  if (q.isLoading) return <Typography.Text type="secondary">加载中…</Typography.Text>;
  if (q.isError) return <Alert type="warning" showIcon message={errText(q.error)} />;

  // 任一必填参数被清空则禁止保存（避免提交后后端按越界回落默认值，造成误解）。
  const thInvalid = PARAM_HINTS.some((p) => th[p.key] === null);

  return (
    <div>
      <RuleSection
        no="01"
        title="采集过滤阈值与频率"
        note="Agent 初判给每条询盘按四类特征各打一个置信分（0~1），得分达到阈值即判为该类型并过滤/拦截；阈值调低＝更严格。"
        extra={
          <RuleSectionSave text="保存过滤规则" onSave={() => mut.mutate('thresholds')} pending={mut.isPending} disabled={thInvalid} />
        }
      >
        {PARAM_HINTS.map((p) => (
          <RuleField key={p.key} label={p.label} hint={p.hint}>
            <InputNumber
              min={p.min}
              max={p.max}
              step={p.step}
              style={{ width: 180 }}
              value={th[p.key]}
              onChange={(v) => setTh((s) => ({ ...s, [p.key]: v }))}
            />
          </RuleField>
        ))}
        {thInvalid ? (
          <RuleNoteRow label="填写检查" tag={<Tag color="orange">待补齐</Tag>} text="有阈值或频率被清空，请填齐后再保存（留空会被后端回落默认值）。" />
        ) : null}
        {mut.isError && mut.variables === 'thresholds' ? <Alert style={{ marginTop: 12 }} type="error" showIcon message={errText(mut.error)} /> : null}
        {mut.isSuccess && mut.variables === 'thresholds' ? (
          <RuleSaveResult
            warnings={mut.data.warnings}
            summary={`已生效：噪声 ${mut.data.resolved.noise} / 套价 ${mut.data.resolved.priceHunting} / 货代 ${mut.data.resolved.freightForwarder} / 钓鱼 ${mut.data.resolved.phishing} / 频率 ${mut.data.resolved.maxRateRps} 次/秒。`}
          />
        ) : null}
      </RuleSection>

      <RuleSection
        no="02"
        title="销售地区 · 目标与剔除国家"
        note="询盘按目的国匹配市场：命中剔除国家的不作为目标市场；与目标国家重叠时以剔除为准（后端校验并回告警）。"
        extra={<RuleSectionSave text="保存销售地区" onSave={() => mut.mutate('region')} pending={mut.isPending} />}
      >
        <RuleField label="目标国家" hint="可多选，留空＝不限目标市场。">
          <Select
            mode="multiple"
            allowClear
            style={{ width: '100%' }}
            placeholder="选择目标国家"
            options={COUNTRY_OPTIONS}
            value={target}
            onChange={(v) => setTarget(v)}
            maxTagCount="responsive"
          />
        </RuleField>
        <RuleNoteRow label="目标国家预览" text={<CountryFlags codes={target} empty="未设置目标国家（不限）" />} />
        <RuleField label="剔除国家" hint="可多选；与目标国家重叠时剔除优先。">
          <Select
            mode="multiple"
            allowClear
            style={{ width: '100%' }}
            placeholder="选择剔除国家"
            options={COUNTRY_OPTIONS}
            value={excluded}
            onChange={(v) => setExcluded(v)}
            maxTagCount="responsive"
          />
        </RuleField>
        <RuleNoteRow label="剔除国家预览" text={<CountryFlags codes={excluded} empty="未设置剔除国家" />} />
        {mut.isError && mut.variables === 'region' ? <Alert style={{ marginTop: 12 }} type="error" showIcon message={errText(mut.error)} /> : null}
        {mut.isSuccess && mut.variables === 'region' ? (
          <RuleSaveResult
            warnings={mut.data.warnings}
            summary={`已生效：目标国家 ${mut.data.resolved.targetCountries.length} 个，剔除国家 ${mut.data.resolved.excludedCountries.length} 个。`}
          />
        ) : null}
      </RuleSection>

      <RuleSection
        no="03"
        title="合规强制项"
        mode="readonly"
        note="法规与平台合规底线，由后端校验强制开启，提交关闭也会被回落为开并回告警，故不提供开关。"
        extra={<Tag color={q.data?.collectionActive ? 'green' : 'default'}>{q.data?.collectionActive ? '规则已上线' : '规则未上线'}</Tag>}
      >
        <RuleDiscipline items={FORCED_ITEMS} />
      </RuleSection>

      <RuleFooterNote>
        本页保存需「业务规则编辑」权限（市场部经理 / 销售部经理，总经理、老板与系统管理员另有授权）；保存后立即生效，规则版本 +1 并留存审计。
      </RuleFooterNote>
    </div>
  );
}

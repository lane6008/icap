// 询盘信息过滤规则 · 采集过滤阈值 + 销售地区维护面板（M6-01）。
// 读取 GET /compliance/rules，保存走 POST /compliance/rules/collection（rule:edit：两部门经理/admin/gm/owner）。
// 口径：四类特征阈值 0..1（调低＝更严格易拦截，调高＝更宽松多放行）；本页不管采集节奏（已取消全局「采集频率上限」，
// 唯一口径在数据源侧「自动采集间隔时长（分）」，每个渠道单独设置，见 M2-03 / M9-01）；
// 销售地区按「地区 → 国家」两级选取（剔除国家在上，只给选择器不做国旗预览；目标国家只列剔除后的地区与国家）；
// 地区一级勾满时选择框与预览行均只显示该地区标签，不罗列旗下国家明细（内部值仍是国家 ISO 码；目录外历史值例外，原样逐个展示）；
// 目标与剔除国家重叠时前端即时从目标中移除，后端 domain 亦按「剔除优先」回落并回告警；
// 两份清单保存后即参与三道关①过滤关：命中剔除国家→拦截废单（可申诉）；目标清单非空且国别不在其中→转人工复核（空清单不参与）。
// 客户黑名单（M5-03 拉黑）为硬口径无条件参与①过滤关：已拉黑客户的新询盘一律拦为废单，不提供开关（只拦新件，存量询盘不动）。
// 合规强制项（授权账号/平台条款/数据最小化）后端一律强制开，界面只读。
// 排版走 rules/RuleKit（编号小节 + 参数行），本页只管数据与校验。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, InputNumber, Space, Tag, TreeSelect, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { apiGet, apiPost } from '../api.js';
import { COUNTRY_BY_CODE, countryLabel, REGIONS } from '../nav/countries.js';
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

/** 两级树节点：一级为地区（不可勾选仅作展开分组，点开展开二级国家），二级为国家（勾选即入库其 ISO 码）。 */
interface CountryTreeNode {
  title: string;
  value: string;
  selectable?: boolean;
  search: string;
  children?: CountryTreeNode[];
}

/** 目录外历史值的分组节点标识：不参与「整区全选」折叠，预览里始终原样逐个展示。 */
const STRAY_NODE_VALUE = 'region:__stray';

/** 地区一级 + 国家二级；exclude 内的国家不再出现（剔除优先），目录外历史值单独挂一组以免丢值。 */
function buildCountryTree(exclude: string[], selected: string[]): CountryTreeNode[] {
  const nodes: CountryTreeNode[] = [];
  for (const r of REGIONS) {
    const children = r.countries
      .filter((c) => !exclude.includes(c.code))
      .map((c) => ({ title: `${c.flag} ${c.name}（${c.code}）`, value: c.code, search: `${r.name} ${c.name} ${c.code}` }));
    if (children.length) nodes.push({ title: `${r.name}（${children.length} 个国家和地区）`, value: `region:${r.key}`, selectable: false, search: r.name, children });
  }
  const stray = [...new Set(selected.filter((c) => !exclude.includes(c) && !COUNTRY_BY_CODE[c]))];
  if (stray.length) {
    nodes.push({ title: `目录外历史值（${stray.length}）`, value: STRAY_NODE_VALUE, selectable: false, search: '', children: stray.map((c) => ({ title: c, value: c, search: c })) });
  }
  return nodes;
}

/** 整区勾满时对外仍存国家码，但框内折叠成地区节点，避免罗列该区的国家明细。 */
function collapseToTree(value: string[], treeData: CountryTreeNode[]): string[] {
  const picked = new Set(value);
  const out: string[] = [];
  for (const n of treeData) {
    if (!n.children) {
      if (picked.has(n.value)) out.push(n.value);
      continue;
    }
    const codes = n.children.map((c) => c.value);
    const hit = codes.filter((c) => picked.has(c));
    if (hit.length === codes.length) out.push(n.value);
    else out.push(...hit);
  }
  return out;
}

/** 销售地区选择器：罗列全部世界国家与地区，地区为一级、点击弹开二级国家；可勾整个地区一次全选，勾满后只显示地区不展开国家明细。 */
function CountryPicker({ value, onChange, exclude, placeholder }: { value: string[]; onChange: (v: string[]) => void; exclude: string[]; placeholder: string }) {
  const treeData = useMemo(() => buildCountryTree(exclude, value), [exclude, value]);
  // SHOW_PARENT 回传的可能是地区节点，这里展开回国家码，保证入库值永远只落叶子 ISO 码。
  const regionChildren = useMemo(() => {
    const m: Record<string, string[]> = {};
    for (const n of treeData) if (n.children) m[n.value] = n.children.map((c) => c.value);
    return m;
  }, [treeData]);
  const displayValue = useMemo(() => collapseToTree(value, treeData), [value, treeData]);
  return (
    <TreeSelect
      style={{ width: '100%' }}
      treeData={treeData}
      value={displayValue}
      onChange={(v) => onChange([...new Set(((v as string[]) ?? []).flatMap((k) => regionChildren[k] ?? [k]))])}
      treeCheckable
      showCheckedStrategy={TreeSelect.SHOW_PARENT}
      treeNodeFilterProp="search"
      placeholder={placeholder}
      allowClear
      maxTagCount="responsive"
      listHeight={360}
      notFoundContent="无匹配的国家或地区"
    />
  );
}

/** 四项特征阈值（0~1）的可编辑状态（null = 用户清空未填）。 */
interface ThresholdForm {
  noise: number | null;
  priceHunting: number | null;
  freightForwarder: number | null;
  phishing: number | null;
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
];

/** 合规强制项：后端一律强制开（domain enforceTrue），界面只读。 */
const FORCED_ITEMS: { label: string; hint: string }[] = [
  { label: '仅授权账号采集', hint: '只允许使用公司已登记授权的账号执行采集，防止用私人或未授权账号抓数据。' },
  { label: '遵守平台条款', hint: '采集受各数据源平台用户协议与抓取约定约束（频率、范围、禁抓项）。' },
  { label: '数据最小化', hint: '只采集业务必需字段，并可按需删除个人数据，满足 PIPL / PDPA 等法规。' },
];

/** 客户黑名单参与采集过滤的口径（无开关，在 M5-03 客户信息页维护名单）。 */
const BLACKLIST_ITEMS: { label: string; hint: string }[] = [
  { label: '拉黑客户的新询盘一律拦截', hint: '命中已拉黑客户（公司名/邮箱/查重强键精确相等）的询盘在①过滤关直接拦为废单，不建客户、不进有效询盘；台账可改判申诉，拦截理由取自客户上的拉黑原因。' },
  { label: '只拦新件，不改历史', hint: '拉黑前的已有询盘、归属、报价与跟进一律不动；解除拉黑后新询盘恢复正常采集，已被拦的历史废单不回改。' },
  { label: '名单在「客户信息」页维护', hint: '拉黑与解除均需填写原因（销售部经理/主管可操作），留痕写入客户台账与审计流水。' },
];

/** 销售地区预览：与选择器同口径折叠（整区命中只显地区标签，部分命中逐个国旗）；目录外历史值不参与折叠，仍原样展示。 */
function CountrySummary({ codes, exclude, empty }: { codes: string[]; exclude: string[]; empty: string }) {
  const treeData = useMemo(() => buildCountryTree(exclude, codes), [exclude, codes]);
  // 折叠口径直接复用 collapseToTree，但历史残留值（region:__stray）必须拆回原值逐个展示。
  const items = useMemo(() => {
    const collapsed = collapseToTree(codes, treeData);
    const stray = treeData.find((n) => n.value === STRAY_NODE_VALUE)?.children?.map((c) => c.value) ?? [];
    return collapsed.flatMap((k) => (k === STRAY_NODE_VALUE ? stray : [k]));
  }, [codes, treeData]);
  if (codes.length === 0) return <Typography.Text type="secondary">{empty}</Typography.Text>;
  return (
    <Space wrap size={[16, 12]} style={{ marginTop: 10 }}>
      {items.map((key) => {
        if (key.startsWith('region:')) {
          const name = REGIONS.find((r) => `region:${r.key}` === key)?.name ?? key;
          const count = treeData.find((n) => n.value === key)?.children?.length ?? 0;
          return (
            <div key={key} style={{ textAlign: 'center', width: 84 }}>
              <div style={{ fontSize: 28, lineHeight: 1.2 }}>🌐</div>
              <div style={{ fontSize: 12, color: '#666' }}>{name}</div>
              <div style={{ fontSize: 11, color: '#999' }}>{count} 个全选</div>
            </div>
          );
        }
        const [flag, ...rest] = countryLabel(key).split(' ');
        return (
          <div key={key} style={{ textAlign: 'center', width: 72 }}>
            <div style={{ fontSize: 28, lineHeight: 1.2 }}>{flag}</div>
            <div style={{ fontSize: 12, color: '#666' }}>{rest.slice(0, -1).join(' ') || key}</div>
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
  const [th, setTh] = useState<ThresholdForm>({ noise: null, priceHunting: null, freightForwarder: null, phishing: null });

  useEffect(() => {
    const cf = q.data?.collectionFilter;
    if (cf) {
      setTarget(cf.targetCountries ?? []);
      setExcluded(cf.excludedCountries ?? []);
      setTh({ noise: cf.noise, priceHunting: cf.priceHunting, freightForwarder: cf.freightForwarder, phishing: cf.phishing });
    }
  }, [q.data]);

  // 剔除优先（界面侧即时生效）：新加入剔除清单的国家同步从目标中移除，与后端 domain 口径一致。
  useEffect(() => {
    setTarget((prev) => (prev.some((c) => excluded.includes(c)) ? prev.filter((c) => !excluded.includes(c)) : prev));
  }, [excluded]);

  const mut = useMutation({
    mutationFn: (_from: 'thresholds' | 'region') =>
      apiPost<SaveResponse>('/compliance/rules/collection', {
        noise: th.noise,
        priceHunting: th.priceHunting,
        freightForwarder: th.freightForwarder,
        phishing: th.phishing,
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
        no="M6-01-01"
        title="采集过滤阈值"
        note="Agent 初判给每条询盘按四类特征各打一个置信分（0~1），得分达到阈值即判为该类型并过滤/拦截；阈值调低＝更严格。采集节奏不在本页（自动采集间隔在数据源侧逐渠道设置）。"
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
          <RuleNoteRow label="填写检查" tag={<Tag color="orange">待补齐</Tag>} text="有阈值被清空，请填齐后再保存（留空会被后端回落默认值）。" />
        ) : null}
        {mut.isError && mut.variables === 'thresholds' ? <Alert style={{ marginTop: 12 }} type="error" showIcon message={errText(mut.error)} /> : null}
        {mut.isSuccess && mut.variables === 'thresholds' ? (
          <RuleSaveResult
            warnings={mut.data.warnings}
            summary={`已生效：噪声 ${mut.data.resolved.noise} / 套价 ${mut.data.resolved.priceHunting} / 货代 ${mut.data.resolved.freightForwarder} / 钓鱼 ${mut.data.resolved.phishing}。`}
          />
        ) : null}
      </RuleSection>

      <RuleSection
        no="M6-01-02"
        title="销售地区 · 剔除与目标国家"
        note="先定剔除项（不参与市场的国家/地区），再定目标市场；保存后直接参与三道关①过滤关：命中剔除国家的询盘拦截为废单（台账可改判申诉），目标清单非空而国别不在其中的转人工复核。国别只取结构化线索（显式国别字段、Country:/国家：等带标签写法、发件邮箱国家后缀），正文顺带提到的别国不参与判定；判定不出国别时也不拦。"
        extra={<RuleSectionSave text="保存销售地区" onSave={() => mut.mutate('region')} pending={mut.isPending} />}
      >
        <RuleField label="剔除国家" hint="可多选；按地区展开选取，勾满一个地区只列该地区的标签；命中本清单的询盘在①过滤关直接拦截为废单（与目标重叠时剔除优先）。">
          <CountryPicker value={excluded} onChange={setExcluded} exclude={[]} placeholder="选择剔除的国家/地区" />
        </RuleField>
        <RuleField label="目标国家" hint="可多选，留空＝不做目标判定；已剔除的国家不在候选内；非空时，国别不在清单内的询盘不拦截但转人工复核。">
          <CountryPicker value={target} onChange={setTarget} exclude={excluded} placeholder="选择目标国家/地区" />
        </RuleField>
        <RuleNoteRow label="目标国家预览" text={<CountrySummary codes={target} exclude={excluded} empty="未设置目标国家（不限）" />} />
        {mut.isError && mut.variables === 'region' ? <Alert style={{ marginTop: 12 }} type="error" showIcon message={errText(mut.error)} /> : null}
        {mut.isSuccess && mut.variables === 'region' ? (
          <RuleSaveResult
            warnings={mut.data.warnings}
            summary={`已生效：目标国家 ${mut.data.resolved.targetCountries.length} 个，剔除国家 ${mut.data.resolved.excludedCountries.length} 个。`}
          />
        ) : null}
      </RuleSection>

      <RuleSection
        no="M6-01-03"
        title="客户黑名单 · 拉黑客户过滤"
        mode="readonly"
        note="「信息管理 → 客户信息」页行内「拉黑/解除」后的硬口径，与其他过滤规则无关、不可关闭；本页只告知口径，名单维护在客户页。"
        extra={<Tag color="red">拉黑即拦截</Tag>}
      >
        <RuleDiscipline items={BLACKLIST_ITEMS} />
      </RuleSection>

      <RuleSection
        no="M6-01-04"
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

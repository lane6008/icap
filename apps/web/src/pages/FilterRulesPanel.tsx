// 询盘信息过滤规则 · 销售地区维护面板（M6-01）。
// 读取 GET /compliance/rules，展示并维护「目标国家 / 剔除国家」，保存走 POST /compliance/rules/collection。
// 目标与剔除重叠时由后端 domain 校验按「剔除优先」回落并回告警。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Descriptions, Select, Space, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../api.js';
import { COUNTRIES, countryLabel } from '../nav/countries.js';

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

function errText(e: unknown): string {
  const err = e as { message?: string; status?: number };
  if (err?.status === 403) return `无权访问（当前角色缺少「合规管理」权限）：${err.message ?? '403'}`;
  if (err?.status === 401) return '会话失效，请重新登录。';
  return err?.message ?? '请求失败';
}

/** 已选国家的国旗列（贴合同参考图的「国旗 + 名称」样式）。 */
function CountryFlags({ codes, empty }: { codes: string[]; empty: string }) {
  if (codes.length === 0) return <Typography.Text type="secondary">{empty}</Typography.Text>;
  return (
    <Space wrap size={[16, 12]}>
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

  useEffect(() => {
    const cf = q.data?.collectionFilter;
    if (cf) {
      setTarget(cf.targetCountries ?? []);
      setExcluded(cf.excludedCountries ?? []);
    }
  }, [q.data]);

  const mut = useMutation({
    mutationFn: () => {
      const cf = q.data?.collectionFilter;
      // 带上现有阈值一起提交，避免只传国家导致其它规则回落默认。
      return apiPost<SaveResponse>('/compliance/rules/collection', {
        ...(cf ?? {}),
        targetCountries: target,
        excludedCountries: excluded,
      });
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['compliance-rules'] }),
  });

  if (q.isLoading) return <Typography.Text type="secondary">加载中…</Typography.Text>;
  if (q.isError) return <Alert type="warning" showIcon message={errText(q.error)} />;

  const cf = q.data?.collectionFilter;

  return (
    <div>
      <Card size="small" title="销售地区 · 目标国家 / 剔除国家" style={{ marginBottom: 16 }}>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: -4 }}>
          询盘按目的国匹配：命中「剔除国家」的不作为目标市场；与目标国家重叠时剔除优先（后端校验并回告警）。
          保存需「合规管理」权限，保存后立即生效并留存规则版本。
        </Typography.Paragraph>

        <div style={{ marginBottom: 12 }}>
          <Typography.Text strong style={{ fontSize: 13 }}>
            目标国家（可多选，留空＝不限）
          </Typography.Text>
          <Select
            mode="multiple"
            allowClear
            style={{ width: '100%', marginTop: 6 }}
            placeholder="选择目标国家"
            options={COUNTRY_OPTIONS}
            value={target}
            onChange={(v) => setTarget(v)}
            maxTagCount="responsive"
          />
          <div style={{ marginTop: 10 }}>
            <CountryFlags codes={target} empty="未设置目标国家（不限）" />
          </div>
        </div>

        <div style={{ marginBottom: 12 }}>
          <Typography.Text strong style={{ fontSize: 13 }}>
            剔除国家（可多选）
          </Typography.Text>
          <Select
            mode="multiple"
            allowClear
            style={{ width: '100%', marginTop: 6 }}
            placeholder="选择剔除国家"
            options={COUNTRY_OPTIONS}
            value={excluded}
            onChange={(v) => setExcluded(v)}
            maxTagCount="responsive"
          />
          <div style={{ marginTop: 10 }}>
            <CountryFlags codes={excluded} empty="未设置剔除国家" />
          </div>
        </div>

        <Space>
          <Button type="primary" loading={mut.isPending} onClick={() => mut.mutate()}>
            保存销售地区
          </Button>
          {mut.isError ? <Alert type="error" showIcon message={errText(mut.error)} /> : null}
        </Space>

        {mut.isSuccess ? (
          <div style={{ marginTop: 12 }}>
            <Alert
              type={mut.data.warnings.length ? 'warning' : 'success'}
              showIcon
              message="已保存"
              description={
                mut.data.warnings.length ? (
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {mut.data.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                ) : (
                  `目标国家 ${mut.data.resolved.targetCountries.length} 个，剔除国家 ${mut.data.resolved.excludedCountries.length} 个。`
                )
              }
            />
          </div>
        ) : null}
      </Card>

      <Card size="small" title="当前过滤规则（只读）">
        <Descriptions size="small" column={{ xs: 1, sm: 2, md: 3 }} bordered>
          <Descriptions.Item label="噪声阈值">{cf?.noise}</Descriptions.Item>
          <Descriptions.Item label="套价阈值">{cf?.priceHunting}</Descriptions.Item>
          <Descriptions.Item label="货代阈值">{cf?.freightForwarder}</Descriptions.Item>
          <Descriptions.Item label="钓鱼阈值">{cf?.phishing}</Descriptions.Item>
          <Descriptions.Item label="采集频率上限">{cf?.maxRateRps} 次/秒</Descriptions.Item>
          <Descriptions.Item label="规则状态">
            <Tag color={q.data?.collectionActive ? 'green' : 'default'}>{q.data?.collectionActive ? '已上线' : '未上线'}</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="授权账号采集">{cf?.authorizedAccountsOnly ? '强制开' : '关'}</Descriptions.Item>
          <Descriptions.Item label="遵守平台条款">{cf?.honorPlatformTerms ? '强制开' : '关'}</Descriptions.Item>
          <Descriptions.Item label="数据最小化">{cf?.dataMinimization ? '强制开' : '关'}</Descriptions.Item>
        </Descriptions>
      </Card>
    </div>
  );
}

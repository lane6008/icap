// 海关数据（customs_data）背调专用源配置弹窗（M9-01 行内「修改配置」）。
// 后端权威口径：packages/domain/src/collection/customs.ts（CUSTOMS_PROVIDER_PRESETS / validateCustomsConfig）；
// 前端不依赖 @icap/domain，此处镜像同一份预设与校验规则，改动须与 domain 同步。
// 敏感项 apiKey：接口不回显（listSources 记 secretsSet），提交留空即沿用库中原值。
// 业务场景固定背调采集：提交恒带 scenarios=['background_check']，后端亦强制校验。
import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { Alert, Button, Card, Input, InputNumber, Modal, Select, Space, Switch, Typography, message } from 'antd';
import { apiPatch } from '../../api.js';

type CustomsProvider = 'importyeti' | 'tendata' | 'custom';
type CustomsAuthMode = 'header_key' | 'bearer' | 'query_key';
type CustomsTradeDirection = 'import' | 'export' | 'both';
type CustomsHttpMethod = 'GET' | 'POST';

// 与 domain CUSTOMS_PROVIDER_PRESETS 完全对齐（腾道按套餐分配接口域名与路径，预设留空由管理员按合同文档填）
const PROVIDER_PRESETS: Record<
  CustomsProvider,
  {
    label: string;
    apiEndpoint: string;
    searchPath: string;
    httpMethod: CustomsHttpMethod;
    authMode: CustomsAuthMode;
    apiKeyName: string;
  }
> = {
  importyeti: {
    label: 'ImportYeti 提单 API',
    apiEndpoint: 'https://data.importyeti.com',
    searchPath: '/v1.0/powerquery/us-import/bols',
    httpMethod: 'GET',
    authMode: 'header_key',
    apiKeyName: 'IYApiKey',
  },
  tendata: {
    label: '腾道海关数据 API',
    apiEndpoint: '',
    searchPath: '',
    httpMethod: 'POST',
    authMode: 'bearer',
    apiKeyName: 'Authorization',
  },
  custom: {
    label: '其他海关数据接口（通用 REST）',
    apiEndpoint: '',
    searchPath: '',
    httpMethod: 'GET',
    authMode: 'header_key',
    apiKeyName: 'X-API-Key',
  },
};

const PROVIDER_OPTIONS = (Object.keys(PROVIDER_PRESETS) as CustomsProvider[]).map((k) => ({
  value: k,
  label: PROVIDER_PRESETS[k].label,
}));

const AUTH_OPTIONS: { value: CustomsAuthMode; label: string }[] = [
  { value: 'header_key', label: '自定义请求头（如 IYApiKey / X-API-Key）' },
  { value: 'bearer', label: 'Bearer 令牌（Authorization 头）' },
  { value: 'query_key', label: 'URL 查询参数' },
];

const TRADE_DIRECTION_OPTIONS: { value: CustomsTradeDirection; label: string }[] = [
  { value: 'import', label: '进口记录（目标企业为进口商）' },
  { value: 'export', label: '出口记录（目标企业为出口商）' },
  { value: 'both', label: '进出口双向' },
];

const REGION_OPTIONS = [
  { value: 'cn', label: '广州本地' },
  { value: 'sg', label: '新加坡前置区' },
];
// 默认单次请求超时（秒），与 domain DEFAULT_CUSTOMS_CONFIG.timeoutSec 对齐
const DEFAULT_TIMEOUT_SEC = 60; // eslint-disable-line icap/no-raw-time-constants -- 表单默认值，非 SLA 计时

export interface CustomsConfigModalProps {
  open: boolean;
  /** 当前数据源行（含 id / label / region / enabled / config / secretsSet）。 */
  source: Record<string, unknown> | null;
  onClose: () => void;
  onDone?: () => void;
}

const strOr = (v: unknown, def: string): string => (typeof v === 'string' ? v : def);
const numOr = (v: unknown, def: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : def);

export function CustomsConfigModal({ open, source, onClose, onDone }: CustomsConfigModalProps): ReactElement {
  const [label, setLabel] = useState('');
  const [region, setRegion] = useState<'cn' | 'sg'>('cn');
  const [enabled, setEnabled] = useState(true);
  const [provider, setProvider] = useState<CustomsProvider>('importyeti');
  const [apiEndpoint, setApiEndpoint] = useState('');
  const [searchPath, setSearchPath] = useState('');
  const [httpMethod, setHttpMethod] = useState<CustomsHttpMethod>('GET');
  const [authMode, setAuthMode] = useState<CustomsAuthMode>('header_key');
  const [apiKeyName, setApiKeyName] = useState('IYApiKey');
  const [apiKey, setApiKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [catalog, setCatalog] = useState('');
  const [tradeDirection, setTradeDirection] = useState<CustomsTradeDirection>('import');
  const [lookbackDays, setLookbackDays] = useState<number>(365);
  const [hsCodes, setHsCodes] = useState('');
  const [productKeyword, setProductKeyword] = useState('');
  const [excludeForwarders, setExcludeForwarders] = useState(true);
  const [pageSize, setPageSize] = useState<number>(50);
  const [minShipments, setMinShipments] = useState<number>(1);
  const [timeoutSec, setTimeoutSec] = useState<number>(DEFAULT_TIMEOUT_SEC);
  const [buyerParam, setBuyerParam] = useState('importer');
  const [sellerParam, setSellerParam] = useState('exporter');
  const [startParam, setStartParam] = useState('startDate');
  const [endParam, setEndParam] = useState('endDate');
  const [hsParam, setHsParam] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sourceId = Number(source?.id ?? 0);

  useEffect(() => {
    if (!open) return;
    const cfg = (source?.config ?? {}) as Record<string, unknown>;
    const secrets = Array.isArray(source?.secretsSet) ? (source.secretsSet as string[]) : [];
    const p = (PROVIDER_OPTIONS.some((o) => o.value === cfg.provider) ? cfg.provider : 'importyeti') as CustomsProvider;
    setLabel(String(source?.label ?? '海关数据'));
    setRegion(source?.region === 'sg' ? 'sg' : 'cn');
    setEnabled(source?.enabled !== false);
    setProvider(p);
    setApiEndpoint(strOr(cfg.apiEndpoint, PROVIDER_PRESETS[p].apiEndpoint));
    setSearchPath(strOr(cfg.searchPath, PROVIDER_PRESETS[p].searchPath));
    setHttpMethod(cfg.httpMethod === 'POST' ? 'POST' : 'GET');
    setAuthMode(
      cfg.authMode === 'bearer' || cfg.authMode === 'query_key' || cfg.authMode === 'header_key'
        ? cfg.authMode
        : PROVIDER_PRESETS[p].authMode,
    );
    setApiKeyName(strOr(cfg.apiKeyName, PROVIDER_PRESETS[p].apiKeyName));
    setApiKey('');
    setHasKey(secrets.includes('apiKey'));
    setCatalog(strOr(cfg.catalog, ''));
    setTradeDirection(
      cfg.tradeDirection === 'export' || cfg.tradeDirection === 'both' ? cfg.tradeDirection : 'import',
    );
    setLookbackDays(numOr(cfg.lookbackDays, 365));
    setHsCodes(strOr(cfg.hsCodes, ''));
    setProductKeyword(strOr(cfg.productKeyword, ''));
    setExcludeForwarders(cfg.excludeForwarders !== false);
    setPageSize(numOr(cfg.pageSize, 50));
    setMinShipments(numOr(cfg.minShipments, 1));
    setTimeoutSec(numOr(cfg.timeoutSec, DEFAULT_TIMEOUT_SEC));
    setBuyerParam(strOr(cfg.buyerParam, 'importer'));
    setSellerParam(strOr(cfg.sellerParam, 'exporter'));
    setStartParam(strOr(cfg.startParam, 'startDate'));
    setEndParam(strOr(cfg.endParam, 'endDate'));
    setHsParam(strOr(cfg.hsParam, ''));
    setBusy(false);
    setError(null);
  }, [open, source]);

  const handleProviderChange = (next: CustomsProvider): void => {
    const preset = PROVIDER_PRESETS[next];
    setProvider(next);
    setApiEndpoint(preset.apiEndpoint);
    setSearchPath(preset.searchPath);
    setHttpMethod(preset.httpMethod);
    setAuthMode(preset.authMode);
    setApiKeyName(preset.apiKeyName);
  };

  const handleAuthModeChange = (next: CustomsAuthMode): void => {
    setAuthMode(next);
    if (next === 'bearer') setApiKeyName('Authorization');
    else if (next === 'query_key' && apiKeyName === 'Authorization') setApiKeyName('api_key');
  };

  const handleSave = async (): Promise<void> => {
    if (!sourceId) {
      setError('缺少数据源编号，无法保存');
      return;
    }
    if (!label.trim()) {
      setError('名称不能为空');
      return;
    }
    const endpoint = apiEndpoint.trim();
    if (!/^https:\/\//i.test(endpoint)) {
      setError('API 基础地址须以 https:// 开头');
      return;
    }
    const path = searchPath.trim();
    if (!path || !path.startsWith('/')) {
      setError('查询接口路径须以 / 开头');
      return;
    }
    if (provider === 'tendata' && !catalog.trim()) {
      setError('腾道接口必须填写数据源目录 catalog');
      return;
    }
    if (authMode !== 'bearer' && !apiKeyName.trim()) {
      setError(authMode === 'query_key' ? 'URL 密钥参数名不能为空' : '鉴权请求头名称不能为空');
      return;
    }
    if (authMode === 'header_key' && apiKeyName.trim() && !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(apiKeyName.trim())) {
      setError('鉴权请求头名称含非法字符');
      return;
    }
    if (hsCodes.trim()) {
      const codes = hsCodes.split(',').map((s) => s.trim()).filter(Boolean);
      if (codes.length === 0 || codes.some((c) => !/^\d{2,10}$/.test(c))) {
        setError('HS 编码过滤须为 2~10 位数字，多个用英文逗号分隔');
        return;
      }
    }
    if (!Number.isInteger(lookbackDays) || lookbackDays < 7 || lookbackDays > 3650) {
      setError('回溯时间窗须为 7~3650 天的整数');
      return;
    }
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 500) {
      setError('单次返回条数须为 1~500 的整数');
      return;
    }
    if (!Number.isInteger(minShipments) || minShipments < 1 || minShipments > 100000) {
      setError('活跃度参考门槛须为 1~100000 的整数');
      return;
    }
    if (timeoutSec < 5 || timeoutSec > 300) {
      setError('连接超时须在 5~300 秒之间');
      return;
    }
    if (provider === 'custom' && (!buyerParam.trim() || !sellerParam.trim() || !startParam.trim() || !endParam.trim())) {
      setError('通用 REST 模式须填写进口商/出口商/起止日期四个查询参数名');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      // 场景由后端强制固定背调专用、自动采集间隔恒为 null；启停仅在变更时提交，避免纯改参数触发 channel:plan 拦截。
      const origEnabled = source?.enabled !== false;
      await apiPatch(`/ingest/sources/${sourceId}`, {
        label: label.trim(),
        region,
        ...(enabled !== origEnabled ? { enabled } : {}),
        config: {
          provider,
          apiEndpoint: endpoint,
          searchPath: path,
          httpMethod,
          authMode,
          apiKeyName: authMode === 'bearer' ? 'Authorization' : apiKeyName.trim(),
          apiKey, // 空串 → 后端保留库中原值（留空即不改）
          catalog: catalog.trim(),
          tradeDirection,
          lookbackDays,
          hsCodes: hsCodes.trim(),
          productKeyword: productKeyword.trim(),
          excludeForwarders,
          pageSize,
          minShipments,
          timeoutSec,
          buyerParam: buyerParam.trim(),
          sellerParam: sellerParam.trim(),
          startParam: startParam.trim(),
          endParam: endParam.trim(),
          hsParam: hsParam.trim(),
        },
      });
      message.success('已保存海关数据配置');
      onDone?.();
      onClose();
    } catch (e) {
      setError((e as Error).message ?? '保存失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={`修改配置 · ${label || '海关数据'}`}
      width={780}
      centered
      destroyOnHidden
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 8 } }}
      footer={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" loading={busy} onClick={() => void handleSave()}>
            保存配置
          </Button>
        </Space>
      }
    >
      <Card size="small" title="基本信息" style={{ marginBottom: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              名称 *
            </Typography.Text>
            <Input size="small" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="海关数据" />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              区域
            </Typography.Text>
            <Select size="small" style={{ width: '100%' }} value={region} onChange={(v) => setRegion(v)} options={REGION_OPTIONS} />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              启用
            </Typography.Text>
            <div>
              <Switch size="small" checked={enabled} onChange={(v) => setEnabled(v)} />
            </div>
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              数据服务商 *
            </Typography.Text>
            <Select size="small" style={{ width: '100%' }} value={provider} onChange={handleProviderChange} options={PROVIDER_OPTIONS} />
          </div>
        </div>
      </Card>

      <Card size="small" title="接口接入与鉴权" style={{ marginBottom: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              API 基础地址 *
            </Typography.Text>
            <Input
              size="small"
              value={apiEndpoint}
              onChange={(e) => setApiEndpoint(e.target.value)}
              placeholder="https://..."
            />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              查询接口路径 *
            </Typography.Text>
            <Input
              size="small"
              value={searchPath}
              onChange={(e) => setSearchPath(e.target.value)}
              placeholder="/v1.0/powerquery/us-import/bols"
            />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              格式：以 / 开头；ImportYeti 数据集编码含在路径中（如 us-import）
            </Typography.Text>
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              请求方式
            </Typography.Text>
            <Select
              size="small"
              style={{ width: '100%' }}
              value={httpMethod}
              onChange={(v) => setHttpMethod(v)}
              options={[
                { value: 'GET', label: 'GET（查询参数拼 URL）' },
                { value: 'POST', label: 'POST（JSON 请求体）' },
              ]}
            />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              鉴权方式
            </Typography.Text>
            <Select size="small" style={{ width: '100%' }} value={authMode} onChange={handleAuthModeChange} options={AUTH_OPTIONS} />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {authMode === 'query_key' ? 'URL 密钥参数名' : '鉴权请求头名称'} *
            </Typography.Text>
            <Input
              size="small"
              value={authMode === 'bearer' ? 'Authorization' : apiKeyName}
              disabled={authMode === 'bearer'}
              onChange={(e) => setApiKeyName(e.target.value)}
              placeholder={authMode === 'query_key' ? 'subscription-key' : 'IYApiKey'}
            />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              API Key / Token{hasKey ? '（已录入）' : ''}
            </Typography.Text>
            <Input.Password
              size="small"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={hasKey ? '••••••  已配置则留空不改' : '服务商控制台获取的密钥'}
            />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              数据源目录 catalog{provider === 'tendata' ? ' *' : ''}
            </Typography.Text>
            <Input
              size="small"
              value={catalog}
              onChange={(e) => setCatalog(e.target.value)}
              placeholder={provider === 'tendata' ? '如 us（按套餐文档填写）' : '可留空'}
            />
          </div>
        </div>
      </Card>

      <Card size="small" title="查询范围与过滤" style={{ marginBottom: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12 }}>
          <div style={{ gridColumn: '1 / span 2' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              贸易方向
            </Typography.Text>
            <Select
              size="small"
              style={{ width: '100%' }}
              value={tradeDirection}
              onChange={(v) => setTradeDirection(v)}
              options={TRADE_DIRECTION_OPTIONS}
            />
          </div>
          <div style={{ gridColumn: '1 / span 2' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              回溯时间窗（天）
            </Typography.Text>
            <InputNumber size="small" min={7} max={3650} precision={0} style={{ width: '100%' }} value={lookbackDays} onChange={(v) => setLookbackDays(v ?? 365)} />
          </div>
          <div style={{ gridColumn: '1 / span 2' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              HS 编码过滤
            </Typography.Text>
            <Input size="small" value={hsCodes} onChange={(e) => setHsCodes(e.target.value)} placeholder="如 9403,8501" />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              格式：2~10 位数字、英文逗号分隔，留空不限（结果侧过滤）
            </Typography.Text>
          </div>
          <div style={{ gridColumn: '1 / span 2' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              产品关键词
            </Typography.Text>
            <Input
              size="small"
              value={productKeyword}
              onChange={(e) => setProductKeyword(e.target.value)}
              placeholder={provider === 'tendata' ? '多关键词用分号分隔' : '如 furniture'}
            />
          </div>
          <div style={{ gridColumn: '1 / span 2' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              剔除货代/物流记录
            </Typography.Text>
            <div>
              <Switch size="small" checked={excludeForwarders} onChange={(v) => setExcludeForwarders(v)} checkedChildren="开启" unCheckedChildren="关闭" />
            </div>
          </div>
          <div style={{ gridColumn: '1 / span 2' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              单次返回条数（1~500）
            </Typography.Text>
            <InputNumber size="small" min={1} max={500} precision={0} style={{ width: '100%' }} value={pageSize} onChange={(v) => setPageSize(v ?? 50)} />
          </div>
          <div style={{ gridColumn: '1 / span 2' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              活跃度参考门槛（笔）
            </Typography.Text>
            <InputNumber size="small" min={1} max={100000} precision={0} style={{ width: '100%' }} value={minShipments} onChange={(v) => setMinShipments(v ?? 1)} />
          </div>
          <div style={{ gridColumn: '1 / span 2' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              连接超时（秒）
            </Typography.Text>
            <InputNumber size="small" min={5} max={300} style={{ width: '100%' }} value={timeoutSec} onChange={(v) => setTimeoutSec(v ?? DEFAULT_TIMEOUT_SEC)} />
          </div>
        </div>
      </Card>

      {provider === 'custom' ? (
        <Card size="small" title="查询参数名映射（通用 REST）" style={{ marginBottom: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                进口商名称参数名 *
              </Typography.Text>
              <Input size="small" value={buyerParam} onChange={(e) => setBuyerParam(e.target.value)} placeholder="importer" />
            </div>
            <div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                出口商名称参数名 *
              </Typography.Text>
              <Input size="small" value={sellerParam} onChange={(e) => setSellerParam(e.target.value)} placeholder="exporter" />
            </div>
            <div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                起始日期参数名 *
              </Typography.Text>
              <Input size="small" value={startParam} onChange={(e) => setStartParam(e.target.value)} placeholder="startDate" />
            </div>
            <div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                截止日期参数名 *
              </Typography.Text>
              <Input size="small" value={endParam} onChange={(e) => setEndParam(e.target.value)} placeholder="endDate" />
            </div>
            <div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                HS 编码参数名
              </Typography.Text>
              <Input size="small" value={hsParam} onChange={(e) => setHsParam(e.target.value)} placeholder="留空则不下传（仅结果侧过滤）" />
            </div>
          </div>
        </Card>
      ) : null}

      {error ? <Alert type="error" showIcon message={error} style={{ marginTop: 12 }} onClose={() => setError(null)} closable /> : null}
    </Modal>
  );
}

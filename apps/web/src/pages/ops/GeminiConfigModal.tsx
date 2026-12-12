// Gemini 联网搜索配置弹窗（M8-01 背调新增数据源「修改配置」）。
// 后端权威口径：packages/domain/src/collection/gemini.ts（DEFAULT_GEMINI_SEARCH / validateGeminiConfig / GEMINI_QUERY_ANGLES）；
// 前端不依赖 @icap/domain，故此处镜像同一份枚举，改动须与 domain 同步。
// 敏感项 apiKey：接口不回显（listSources 记 secretsSet），提交留空即沿用库中原值。
// 提交走 PATCH /ingest/sources/:id：顶层改 label/enabled/scenarios，config 改模型与检索参数。
import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { Alert, Button, Card, Checkbox, Input, InputNumber, Modal, Select, Space, Switch, Tag, Typography, message } from 'antd';
import { apiPatch } from '../../api.js';

// 与 domain GEMINI_MODELS / GEMINI_LANGUAGES / DEFAULT_GEMINI_ENDPOINT 对齐
const GEMINI_MODELS = ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash'];
const GEMINI_LANGUAGES = [
  { value: 'en', label: '英文 en' },
  { value: 'zh', label: '中文 zh' },
  { value: 'es', label: '西语 es' },
  { value: 'ru', label: '俄语 ru' },
  { value: 'pt', label: '葡语 pt' },
  { value: 'ja', label: '日语 ja' },
  { value: 'de', label: '德语 de' },
  { value: 'fr', label: '法语 fr' },
  { value: 'ar', label: '阿语 ar' },
];
const DEFAULT_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
// 8 个检索角度 → 各自补证的证据层（背调报告 8 层证据链一一对应；只读展示，说明「选这个源能补到哪几层」）
const QUERY_ANGLES: { key: string; label: string; layer: string }[] = [
  { key: 'entity', label: '企业主体与注册信息', layer: '企业主体' },
  { key: 'control', label: '股权与实际控制人', layer: '控制权' },
  { key: 'operation', label: '经营与产能规模', layer: '经营状况' },
  { key: 'trade', label: '贸易与进出口记录', layer: '贸易真实性' },
  { key: 'financial', label: '财务与偿付能力', layer: '财务' },
  { key: 'judicial', label: '涉诉与判决', layer: '司法' },
  { key: 'compliance', label: '制裁与出口管制', layer: '合规' },
  { key: 'identity', label: '联系人身份核验', layer: '身份' },
];
const SCENARIO_OPTIONS = [
  { value: 'inquiry_collect', label: '询盘数据采集' },
  { value: 'background_check', label: '背调采集' },
];

export interface GeminiConfigModalProps {
  open: boolean;
  /** 当前数据源行（含 id / label / enabled / scenarios / config / secretsSet）。 */
  source: Record<string, unknown> | null;
  onClose: () => void;
  onDone?: () => void;
}

export function GeminiConfigModal({ open, source, onClose, onDone }: GeminiConfigModalProps): ReactElement {
  const [label, setLabel] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [scenarios, setScenarios] = useState<string[]>(['background_check']);
  const [model, setModel] = useState(GEMINI_MODELS[0]!);
  const [apiEndpoint, setApiEndpoint] = useState(DEFAULT_ENDPOINT);
  const [apiKey, setApiKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [searchGrounding, setSearchGrounding] = useState(true);
  const [language, setLanguage] = useState('en');
  const [timeoutSec, setTimeoutSec] = useState<number>(60); // eslint-disable-line icap/no-raw-time-constants -- 60 为表单默认值（秒），与 domain DEFAULT_GEMINI_SEARCH 对齐
  const [maxOutputTokens, setMaxOutputTokens] = useState<number>(2048);
  const [pullIntervalMin, setPullIntervalMin] = useState<number | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sourceId = Number(source?.id ?? 0);

  // 每次打开按当前行初始化（config 已被后端剥除 apiKey，敏感状态取 secretsSet）。
  useEffect(() => {
    if (!open) return;
    const cfg = (source?.config ?? {}) as Record<string, unknown>;
    const secrets = Array.isArray(source?.secretsSet) ? (source.secretsSet as string[]) : [];
    setLabel(String(source?.label ?? 'Gemini 联网搜索'));
    setEnabled(source?.enabled !== false);
    setScenarios(Array.isArray(source?.scenarios) ? (source.scenarios as string[]) : ['background_check']);
    setModel(typeof cfg.model === 'string' ? cfg.model : GEMINI_MODELS[0]!);
    setApiEndpoint(typeof cfg.apiEndpoint === 'string' ? cfg.apiEndpoint : DEFAULT_ENDPOINT);
    setApiKey('');
    setHasKey(secrets.includes('apiKey'));
    setSearchGrounding(cfg.searchGrounding !== false);
    setLanguage(typeof cfg.language === 'string' ? cfg.language : 'en');
    setTimeoutSec(typeof cfg.timeoutSec === 'number' ? cfg.timeoutSec : 60); // eslint-disable-line icap/no-raw-time-constants -- 同上（表单默认值）
    setMaxOutputTokens(typeof cfg.maxOutputTokens === 'number' ? cfg.maxOutputTokens : 2048);
    setPullIntervalMin(typeof cfg.pullIntervalMin === 'number' ? cfg.pullIntervalMin : undefined);
    setBusy(false);
    setError(null);
  }, [open, source]);

  const handleSave = async (): Promise<void> => {
    if (!sourceId) {
      setError('缺少数据源编号，无法保存');
      return;
    }
    if (!label.trim()) {
      setError('名称不能为空');
      return;
    }
    if (scenarios.length === 0) {
      setError('至少勾选一个业务场景，否则该源会从两个场景中同时消失');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiPatch(`/ingest/sources/${sourceId}`, {
        label: label.trim(),
        enabled,
        scenarios,
        config: {
          model,
          apiEndpoint: apiEndpoint.trim(),
          apiKey, // 空串 → 后端保留库中原值（留空即不改）
          searchGrounding,
          language,
          timeoutSec,
          maxOutputTokens,
          pullIntervalMin: pullIntervalMin ?? null,
        },
      });
      message.success('已保存 Gemini 联网搜索配置');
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
      title={`修改配置 · ${label || 'Gemini 联网搜索'}`}
      width={760}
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
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
        Google Gemini <code>generateContent</code> + Google Search grounding（联网检索接地）：把 8 个背调检索角度拆成结构化提问，
        结论逐条带来源 URL 折回证据链。本阶段未接入真实检索，仅登记与校验配置口径；API Key 属敏感项，保存后不回显，留空即沿用原值。
      </Typography.Paragraph>

      <Card size="small" title="基本信息" style={{ marginBottom: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              名称 *
            </Typography.Text>
            <Input size="small" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Gemini 联网搜索" />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              启用
            </Typography.Text>
            <div>
              <Switch size="small" checked={enabled} onChange={(v) => setEnabled(v)} />
            </div>
          </div>
          <div style={{ gridColumn: '1 / span 2' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              业务场景 *
            </Typography.Text>
            <div>
              <Checkbox.Group options={SCENARIO_OPTIONS} value={scenarios} onChange={(v) => setScenarios(v as string[])} />
            </div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              背调采集只允许在 M3 背调页选源后单次手动发起（不会被定时调度自动采集）；勾选询盘数据采集才会进入定时摆渡。
            </Typography.Text>
          </div>
        </div>
      </Card>

      <Card size="small" title="模型与接入" style={{ marginBottom: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              模型
            </Typography.Text>
            <Select size="small" style={{ width: '100%' }} value={model} onChange={(v) => setModel(v)} options={GEMINI_MODELS.map((m) => ({ value: m, label: m }))} />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              API 端点
            </Typography.Text>
            <Input size="small" value={apiEndpoint} onChange={(e) => setApiEndpoint(e.target.value)} placeholder={DEFAULT_ENDPOINT} />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              API Key
            </Typography.Text>
            <Input.Password
              size="small"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={hasKey ? '••••••  已配置则留空不改' : 'Google AI Studio 应用密钥'}
            />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              检索语种
            </Typography.Text>
            <Select size="small" style={{ width: '100%' }} value={language} onChange={(v) => setLanguage(v)} options={GEMINI_LANGUAGES} />
          </div>
        </div>
      </Card>

      <Card size="small" title="检索与输出参数" style={{ marginBottom: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12 }}>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              联网检索接地
            </Typography.Text>
            <div>
              <Switch
                size="small"
                checked={searchGrounding}
                onChange={(v) => setSearchGrounding(v)}
                checkedChildren="开启"
                unCheckedChildren="关闭"
              />
            </div>
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              单次请求超时（秒）
            </Typography.Text>
            <InputNumber size="small" min={5} max={300} style={{ width: '100%' }} value={timeoutSec} onChange={(v) => setTimeoutSec(v ?? 0)} />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              最大输出 token
            </Typography.Text>
            <InputNumber size="small" min={256} max={8192} style={{ width: '100%' }} value={maxOutputTokens} onChange={(v) => setMaxOutputTokens(v ?? 0)} />
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              自动采集间隔（分）
            </Typography.Text>
            <InputNumber
              size="small"
              min={1}
              style={{ width: '100%' }}
              value={pullIntervalMin}
              onChange={(v) => setPullIntervalMin(v ?? undefined)}
              placeholder="背调源建议留空"
            />
          </div>
        </div>
        {!searchGrounding ? (
          <Alert
            type="warning"
            showIcon
            style={{ marginTop: 12 }}
            message="关闭联网检索接地后，回答仅来自模型自身知识，不得作为背调取证依据（后端要求本渠道必须开启）。"
          />
        ) : null}
      </Card>

      <Card size="small" title="背调检索角度 → 证据层（固定口径，只读）">
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 12 }}>
          发起背调时按下列 8 个角度分别提问，每个角度的结论折算到对应证据层；未取到来源 URL 一律记「未查到」，不静默判已验证。
        </Typography.Paragraph>
        <Space size={[6, 6]} wrap>
          {QUERY_ANGLES.map((a) => (
            <Tag key={a.key}>
              {a.label} → {a.layer}
            </Tag>
          ))}
        </Space>
      </Card>

      {error ? <Alert type="error" showIcon message={error} style={{ marginTop: 12 }} onClose={() => setError(null)} closable /> : null}
    </Modal>
  );
}

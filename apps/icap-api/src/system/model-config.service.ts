// 按业务 Agent 配置大模型选择服务（M9-10 系统设置可维护）。
// 一行一类 Agent（12 类），维护其 provider/model/参数/降级/启停；写操作仅 setting:edit（system_admin）。
// apiKey 属敏感项：走 domain/src/config/mask.ts —— 接口不回显、留空=不改（避免回显后被误清空），
// 留空则运行时回落全局 LLM_API_KEY。本阶段 agent-core 为占位，配置面先就绪、运行时接入后按 agent_code 读取生效。
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { appPool } from '@icap/db';
import { maskConfigValue, mergeSourceConfig } from '@icap/domain';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
export const PROVIDERS = ['qwen', 'bailian', 'openai_compatible', 'gemini', 'custom'] as const;
// 模型调用超时默认（秒），对齐迁移 0058 列默认值，非业务 SLA 计时。
// eslint-disable-next-line icap/no-raw-time-constants -- 同上：这是 LLM 调用超时参数，非 SLA 倒计时
const DEFAULT_TIMEOUT_SEC = 60;

export interface ModelInput {
  provider?: string;
  model?: string;
  baseUrl?: string;
  temperature?: number | string;
  maxTokens?: number | string;
  timeoutSec?: number | string;
  fallbackModel?: string;
  apiKey?: string;
  enabled?: boolean;
  note?: string;
}

const SELECT_COLS = `id, agent_code, agent_name, provider, model, base_url, temperature, max_tokens,
  timeout_sec, fallback_model, config, enabled, note, updated_at`;

/** 行 → 前端可读形态：剥敏感项不回显、temperature 转数值、附 api_key_set 供「已录入，留空即不改」提示。 */
function toView(row: Record<string, unknown>): Record<string, unknown> {
  const cfg = (row.config ?? {}) as Record<string, unknown>;
  const { secretsSet } = maskConfigValue(cfg);
  return {
    agent_code: row.agent_code,
    agent_name: row.agent_name,
    provider: row.provider,
    model: row.model,
    base_url: row.base_url ?? null,
    temperature: row.temperature == null ? null : Number(row.temperature),
    max_tokens: row.max_tokens,
    timeout_sec: row.timeout_sec,
    fallback_model: row.fallback_model ?? null,
    enabled: row.enabled,
    note: row.note ?? null,
    api_key_set: secretsSet.includes('apiKey'),
  };
}

@Injectable()
export class ModelConfigService {
  /** 维护页列表：12 类 Agent（含停用项），按登记顺序返回；敏感项不回显。 */
  async listAll(): Promise<Record<string, unknown>[]> {
    const { rows } = await appPool.query(
      `SELECT ${SELECT_COLS} FROM agent_model_config
        WHERE org_id=$1 AND deleted_at IS NULL
        ORDER BY id`,
      [ORG_ID],
    );
    return rows.map(toView);
  }

  /** provider 候选（保持后端单一来源；前端 select 取用）。 */
  options(): { value: string; label: string }[] {
    return [
      { value: 'qwen', label: '通义千问' },
      { value: 'bailian', label: '百炼' },
      { value: 'openai_compatible', label: 'OpenAI 兼容' },
      { value: 'gemini', label: 'Gemini 联网' },
      { value: 'custom', label: '自定义' },
    ];
  }

  /** 按 agent_code 保存单行：apiKey 经 mask 合并（空=不改），其余标量列整体覆盖。 */
  async update(agentCode: string, input: ModelInput): Promise<Record<string, unknown>> {
    if (!agentCode?.trim()) throw new BadRequestException('agent_code 必填');
    if (!PROVIDERS.includes(String(input.provider) as (typeof PROVIDERS)[number]))
      throw new BadRequestException('provider 取 qwen / bailian / openai_compatible / gemini / custom');
    if (!input.model?.trim()) throw new BadRequestException('模型名必填');
    const temp = input.temperature === undefined || input.temperature === '' ? 0.3 : Number(input.temperature);
    if (!Number.isFinite(temp) || temp < 0 || temp > 2) throw new BadRequestException('采样温度需为 0.00–2.00');

    const { rows: exist } = await appPool.query(
      `SELECT config FROM agent_model_config WHERE org_id=$1 AND agent_code=$2 AND deleted_at IS NULL`,
      [ORG_ID, agentCode],
    );
    if (!exist.length) throw new NotFoundException(`Agent「${agentCode}」的模型配置不存在`);

    // apiKey 留空 = 不改：以库中原 config 为基，仅非空才覆盖敏感项。
    const merged = mergeSourceConfig((exist[0]?.config ?? {}) as Record<string, unknown>, { apiKey: input.apiKey });

    const { rows } = await appPool.query(
      `UPDATE agent_model_config
          SET provider=$3, model=$4, base_url=$5, temperature=$6, max_tokens=$7, timeout_sec=$8,
              fallback_model=$9, config=$10::jsonb, enabled=$11, note=$12
        WHERE org_id=$1 AND agent_code=$2 AND deleted_at IS NULL
        RETURNING ${SELECT_COLS}`,
      [
        ORG_ID,
        agentCode,
        input.provider,
        input.model!.trim(),
        input.baseUrl?.trim() || null,
        temp,
        input.maxTokens === undefined || input.maxTokens === '' ? 2048 : Number(input.maxTokens),
        input.timeoutSec === undefined || input.timeoutSec === '' ? DEFAULT_TIMEOUT_SEC : Number(input.timeoutSec),
        input.fallbackModel?.trim() || null,
        JSON.stringify(merged),
        input.enabled ?? true,
        input.note ?? null,
      ],
    );
    return toView(rows[0]!);
  }
}

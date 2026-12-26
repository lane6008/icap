// 采集入库服务（WP-04 / M2-01-01、M2-02、M2-03、M9-01）。
// - 适配器归一 → buildInquiryRaw → inquiry_raw 幂等入库（仅追加，异常重试不重复）。
// - 数据源（collection_source）登记/健康度：拉取失败显式降级 degraded（绝不静默谎报 ok）。
// - SLA 锚点用有效询盘入库时刻（inquiry.created_at，WP-05）；本层只留痕 received_at/fetched_at。
import { Injectable, Logger, NotFoundException, BadRequestException, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { appPool } from '@icap/db';
import {
  applyChannelRules,
  buildInquiryRaw,
  buildSourceChannelRules,
  channelSortRank,
  DEFAULT_CUSTOMS_CONFIG,
  DEFAULT_GEMINI_SEARCH,
  isChannel,
  isFerryScenario,
  isBlankConfigValue,
  maskConfigValue,
  mergeSourceConfig,
  normalizeCustomsConfig,
  normalizeGeminiConfig,
  normalizeScenarios,
  scenarioLabelsOf,
  validateCustomsConfig,
  validateGeminiConfig,
  type AccessMode,
  type Channel,
  type ChannelRule,
  type FerryScenario,
  type RawMessage,
  type SourceHealth,
} from '@icap/domain';
import { getAdapter, registerDefaultAdapters, type AdapterPayload } from './adapters.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');

/** 渠道识别规则缓存有效期（毫秒）：兼顾批量拉取性能与配置修改后的生效延迟。 */
const RULES_TTL_MS = 30_000;

// 渠道专属配置的敏感键掩码与「留空即不改」合并已提到 @icap/domain/config/mask（数据源与摆渡通道共用一套纪律），
// 敏感键默认集合：appSecret/accessToken/refreshToken/password/clientSecret/pageAccessToken/verifyToken/apiKey。
// pageAccessToken / verifyToken 属 Facebook（Meta）主页私信双配：前者为主页级长期令牌，后者为 Webhook 回调校验令牌；
// apiKey 属 LinkedIn 第三方消息 API 方式（非官方供应商的账号级密钥）。

// 展会名片（card 渠道）默认提取字段 + mock 解析样本池（本阶段无真实 OCR，按数据源 config.extractFields 生成示例值，source 明示 mock）。
const DEFAULT_CARD_FIELDS = ['姓名', '公司', '职位', '电话', '邮箱'];
const CARD_MOCK = {
  names: ['John Carter', 'Omar Al-Fahim', 'Maria Gomez', "Liam O'Brien", 'Yuki Tanaka', 'Hans Weber'],
  companies: ['BrightSign Retail LLC', 'Emirates Fixtures FZE', 'Delta Merchandising SA', 'Nordic Packaging AB', 'Pacific Trade Co.', 'Andes Import SRL'],
  titles: ['Purchasing Manager', 'General Manager', 'Category Buyer', 'Founder', 'Procurement Lead', 'Sales Director'],
  countries: ['United States', 'United Arab Emirates', 'Brazil', 'Sweden', 'Japan', 'Germany'],
};

export interface IngestResult {
  rawId: number | null;
  dedup: boolean;
  channel: Channel;
  traceId: string;
  receivedAt: string;
  fetchedAt: string;
}

@Injectable()
export class IngestService implements OnModuleInit {
  private readonly logger = new Logger('ingest');
  /** 渠道识别规则缓存（批量拉取时避免每封邮件查库）。 */
  private rulesCache: { at: number; rules: ChannelRule[] } | null = null;

  onModuleInit(): void {
    registerDefaultAdapters();
  }

  /** 幂等入库一条原始询盘到 inquiry_raw（仅追加）。同 org+channel+external_ref 命中既有 → dedup，不重复入库。 */
  async ingestRaw(msg: RawMessage, sourceId: number | null = null): Promise<IngestResult> {
    const sid = msg.sourceId ?? sourceId;
    // 渠道识别规则：按数据源 config.channelRules 改写入库渠道（如企业邮箱源里的 LinkedIn 通知邮件归 linkedin），source_id 仍指原数据源。
    const resolved = (await this.resolveChannelByRules(msg, sid)).msg;
    if (!isChannel(resolved.channel)) throw new BadRequestException(`未知渠道: ${resolved.channel}`);
    const traceId = randomUUID();
    const rec = buildInquiryRaw({ ...resolved, sourceId: sid }, ORG_ID, traceId);

    const { rows } = await appPool.query(
      `INSERT INTO inquiry_raw
         (org_id, source_id, channel, external_ref, raw_subject, raw_body, attachments, lang, received_at, fetched_at, trace_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11)
       ON CONFLICT (org_id, channel, external_ref) WHERE external_ref IS NOT NULL
       DO NOTHING
       RETURNING id`,
      [
        rec.orgId,
        rec.sourceId,
        rec.channel,
        rec.externalRef,
        rec.rawSubject,
        rec.rawBody,
        JSON.stringify(rec.attachments),
        rec.lang,
        rec.receivedAt,
        rec.fetchedAt,
        rec.traceId,
      ],
    );

    let rawId = rows[0]?.id != null ? Number(rows[0].id) : null;
    const dedup = rawId === null;
    if (dedup && rec.externalRef) {
      // 命中既有留痕：回查原 id（不新建、不覆盖），供上游计数/关联
      const ex = await appPool.query(
        `SELECT id FROM inquiry_raw WHERE org_id=$1 AND channel=$2 AND external_ref=$3`,
        [rec.orgId, rec.channel, rec.externalRef],
      );
      rawId = ex.rows[0]?.id != null ? Number(ex.rows[0].id) : null;
      this.logger.log(JSON.stringify({ event: 'ingest_dedup', channel: rec.channel, externalRef: rec.externalRef, rawId, traceId }));
    }
    return { rawId, dedup, channel: rec.channel, traceId: rec.traceId, receivedAt: rec.receivedAt, fetchedAt: rec.fetchedAt };
  }

  /** 读取并应用渠道识别规则；无规则 / 非邮箱消息时原样返回。 */
  private async resolveChannelByRules(msg: RawMessage, sourceId: number | null): Promise<{ msg: RawMessage; rule: ChannelRule | null }> {
    // 只对邮箱采集上来的邮件做归属改写：其他渠道入库时渠道已确定，避免规则误改他源数据。
    if (msg.channel !== 'email') return { msg, rule: null };
    const rules = await this.loadChannelRules();
    if (rules.length === 0) return { msg, rule: null };
    const out = applyChannelRules(rules, msg);
    if (out.rule) {
      this.logger.log(
        JSON.stringify({
          event: 'ingest_channel_rule',
          sourceId,
          from: msg.channel,
          to: out.msg.channel,
          rule: out.rule.name ?? null,
        }),
      );
    }
    return out;
  }

  /**
   * 汇总生效的渠道识别规则（可编辑入口在各渠道数据源行的「修改配置」，企业邮箱弹窗仅统一只读展示）：
   * - 优先：各「邮箱代收」型数据源（config.mode='email_forward'，如 LinkedIn）派生的规则；
   * - 兼容：企业邮箱源自身 config.channelRules（旧口径，存量配置继续生效）。
   * 带 TTL 缓存：一次拉取上百封邮件不应每封查库；updateSource 保存后立即失效。
   */
  private async loadChannelRules(): Promise<ChannelRule[]> {
    if (this.rulesCache && Date.now() - this.rulesCache.at < RULES_TTL_MS) return this.rulesCache.rules;
    const { rows } = await appPool.query(
      `SELECT channel_type, enabled, config FROM collection_source WHERE org_id=$1 AND deleted_at IS NULL AND enabled = true ORDER BY id`,
      [ORG_ID],
    );
    const sources = rows.map((r) => ({ channel: String(r.channel_type), enabled: r.enabled !== false, config: r.config }));
    const legacy = rows.flatMap((r) => {
      const cr = (r.config as { channelRules?: unknown } | null)?.channelRules;
      return Array.isArray(cr) ? (cr as ChannelRule[]) : [];
    });
    const rules = [...buildSourceChannelRules(sources), ...legacy];
    this.rulesCache = { at: Date.now(), rules };
    return rules;
  }

  /** 经渠道适配器归一后入库（webhook 入站 / 定时拉取复用）。 */
  async ingestFromAdapter(channel: Channel, payload: AdapterPayload, sourceId: number | null = null): Promise<IngestResult> {
    const adapter = getAdapter(channel);
    if (!adapter) throw new BadRequestException(`无渠道适配器: ${channel}`);
    return this.ingestRaw(adapter.normalize(payload), sourceId);
  }

  /** 主动拉取一个渠道（定时采集入口）；失败显式降级该源健康度，不静默放行。 */
  async pullChannel(
    channel: Channel,
    sourceId: number | null = null,
  ): Promise<{ ingested: number; degraded: boolean; errors: string[] }> {
    const adapter = getAdapter(channel);
    if (!adapter) throw new BadRequestException(`无渠道适配器: ${channel}`);
    if (!adapter.fetch) return { ingested: 0, degraded: false, errors: [] };
    // 拉取参数（邮箱列表 / 收件文件夹 / 每次条数 / 超时 / 是否标记已读）存在数据源 config；按 sourceId 读出传给适配器。
    let config: Record<string, unknown> | null = null;
    if (sourceId) {
      const { rows } = await appPool.query(
        `SELECT config FROM collection_source WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`,
        [ORG_ID, sourceId],
      );
      if (rows.length === 0) throw new NotFoundException(`数据源不存在: ${sourceId}`);
      config = (rows[0]?.config ?? {}) as Record<string, unknown>;
    }
    try {
      const { messages, errors } = await adapter.fetch({ sourceId, config });
      let ingested = 0;
      for (const m of messages) {
        const r = await this.ingestRaw(m, sourceId);
        if (!r.dedup) ingested++;
      }
      if (errors.length > 0) {
        // 部分失败（某邮箱连不上 / 某封取不到）：已取到的照常入库，健康度记 degraded 供人工排查。
        this.logger.warn(JSON.stringify({ event: 'ingest_pull_partial', channel, sourceId, ingested, errors }));
      }
      if (sourceId) await this.updateSourceHealth(sourceId, errors.length > 0 ? 'degraded' : 'ok', new Date());
      return { ingested, degraded: false, errors };
    } catch (e) {
      if (sourceId) await this.updateSourceHealth(sourceId, 'degraded');
      this.logger.warn(
        JSON.stringify({ event: 'ingest_pull_degraded', channel, sourceId, reason: (e as Error).message, note: '拉取失败降级，待重试/人工' }),
      );
      return { ingested: 0, degraded: true, errors: [(e as Error).message] };
    }
  }

  // —— 数据源配置（M2-03 / M9-01）——
  // 排序口径：按 domain 的 SOURCE_CHANNEL_ORDER 业务主线（官网/平台直连 → 邮箱 → 社媒 → 人工录入 → 其他平台），
  // 未列出的渠道落最后；SQL 侧仍按 channel_type,label 取一个稳定基序，同渠道多行时按名称接着排。
  async listSources(opts: { scenario?: string } = {}): Promise<unknown[]> {
    const scenario = isFerryScenario(opts.scenario) ? opts.scenario : null;
    const { rows } = await appPool.query(
      `SELECT id, channel_type, label, region, access_mode, health, quota_rps, last_pull_at, terms_note, enabled, scenarios, config
         FROM collection_source
        WHERE deleted_at IS NULL
          AND ($1::text IS NULL OR scenarios @> ARRAY[$1]::varchar(32)[])
        ORDER BY channel_type, label`,
      [scenario],
    );
    rows.sort(
      (a: { channel_type: string; label: string }, b: { channel_type: string; label: string }) =>
        channelSortRank(String(a.channel_type)) - channelSortRank(String(b.channel_type)) ||
        String(a.channel_type).localeCompare(String(b.channel_type)) ||
        String(a.label).localeCompare(String(b.label)),
    );
    // 掩码：剥除敏感键（含对象数组内嵌），另给 secretsSet（顶层已配置敏感键）+ secretFlags（数组项逐个是否已配置）供前端提示。
    return rows.map((r) => {
      const cfg = (r.config ?? {}) as Record<string, unknown>;
      const { masked, secretsSet, secretFlags } = maskConfigValue(cfg);
      // pull_interval_min：把 config 里的自动采集间隔（分钟）提到顶层，供列表列直接读取（ColumnDef 只能读扁平字段）。
      // scenario_labels：场景数组的中文串，同样为扁平字段供列表列直接展示。
      const scenarios = Array.isArray(r.scenarios) ? (r.scenarios as string[]) : [];
      return {
        ...r,
        config: masked,
        secretsSet,
        secretFlags,
        scenarios,
        scenario_labels: scenarioLabelsOf(scenarios),
        pull_interval_min: masked.pullIntervalMin ?? null,
      };
    });
  }

  /**
   * 按业务场景取可用数据源（M3 背调选源 / M9 摆渡自动采集扫描）：只给列表需要的扁平字段，
   * 不含 config（凭据一律不出接口）。场景过滤走 collection_source.scenarios。
   */
  async listScenarioSources(scenario: FerryScenario, opts: { enabledOnly?: boolean } = {}): Promise<unknown[]> {
    const { rows } = await appPool.query(
      `SELECT id, channel_type, label, region, access_mode, health, last_pull_at, enabled, config
         FROM collection_source
        WHERE deleted_at IS NULL AND scenarios @> ARRAY[$1]::varchar(32)[]
          AND ($2::boolean IS NULL OR enabled = $2)
        ORDER BY id`,
      [scenario, opts.enabledOnly ? true : null],
    );
    return rows.map((r) => {
      const cfg = (r.config ?? {}) as Record<string, unknown>;
      return {
        id: r.id,
        channel_type: r.channel_type,
        label: r.label,
        region: r.region,
        access_mode: r.access_mode,
        health: r.health,
        enabled: r.enabled,
        last_pull_at: r.last_pull_at,
        pull_interval_min: cfg.pullIntervalMin ?? null,
        // 有内容即视为已配置（含无需凭据的渠道）；是否已录入密钥另由 listSources 的 secretsSet 给出。
        configured: maskConfigValue(cfg).secretsSet.length > 0 || Object.keys(cfg).length > 0,
      };
    });
  }

  /** 服务端内部读取整行（含未掩码 config，供摆渡入队/背调取证取真实参数）；结果绝不直接回传接口。 */
  async getSourceRow(id: number): Promise<Record<string, unknown> | null> {
    const { rows } = await appPool.query(
      `SELECT id, channel_type, label, region, access_mode, health, enabled, scenarios, config, quota_rps
         FROM collection_source WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL LIMIT 1`,
      [ORG_ID, id],
    );
    return rows[0] ?? null;
  }

  async registerSource(input: {
    channelType: Channel;
    label: string;
    region?: 'cn' | 'sg';
    accessMode: AccessMode;
    credentialRef?: string | null;
    quotaRps?: number | null;
    termsNote?: string | null;
    ownerUserId?: number | null;
    scenarios?: unknown;
    config?: Record<string, unknown>;
  }): Promise<{ id: number }> {
    if (!isChannel(input.channelType)) throw new BadRequestException(`未知渠道: ${input.channelType}`);
    // 场景关联：未声明则走缺省（询盘采集）；归一后的告警留痕不阻断登记。
    // 海关数据（customs_data）为背调专用源：固定只关联背调采集场景，永不进入询盘采集与定时调度。
    const normalizedScenarios = normalizeScenarios(input.scenarios);
    const scenarios = input.channelType === 'customs_data' ? ['background_check'] : normalizedScenarios.scenarios;
    const warnings = normalizedScenarios.warnings;
    if (warnings.length > 0) {
      this.logger.warn(JSON.stringify({ event: 'source_scenarios_normalized', channel: input.channelType, warnings }));
    }
    // Gemini 联网搜索：登记即写入渠道默认配置（模型/端点/超时/联网接地），apiKey 留待配置弹窗录入。
    // 与 updateSource 同口径：先与库中原配置合并（敏感项留空即不改），再归一校验；
    // normalizeGeminiConfig 会把缺省 apiKey 归成 null，故空值时剔除该键，交给 SQL 的 || 合并保住原密钥，
    // 避免「重复登记一次就把已录 API Key 抹掉」。
    const existingRow = await appPool.query(
      `SELECT config FROM collection_source WHERE org_id=$1 AND channel_type=$2 AND label=$3`,
      [ORG_ID, input.channelType, input.label],
    );
    const patch = mergeSourceConfig((existingRow.rows[0]?.config ?? {}) as Record<string, unknown>, input.config ?? {});
    let config: Record<string, unknown> = {};
    if (input.channelType === 'gemini_search') {
      const normalized = normalizeGeminiConfig({ ...DEFAULT_GEMINI_SEARCH, ...patch }) as unknown as Record<string, unknown>;
      if (isBlankConfigValue(patch.apiKey)) delete normalized.apiKey;
      const errs = validateGeminiConfig(normalized);
      if (errs.length > 0) throw new BadRequestException({ code: 'GEMINI_CONFIG_INVALID', message: errs.join('；') });
      config = normalized;
    } else if (input.channelType === 'customs_data') {
      // 海关数据：写入渠道默认接入参数（ImportYeti 预设），apiKey 留待配置弹窗录入；同 gemini 防抹密钥纪律。
      const normalized = normalizeCustomsConfig({ ...DEFAULT_CUSTOMS_CONFIG, ...patch }) as unknown as Record<string, unknown>;
      if (isBlankConfigValue(patch.apiKey)) delete normalized.apiKey;
      const errs = validateCustomsConfig(normalized);
      if (errs.length > 0) throw new BadRequestException({ code: 'CUSTOMS_CONFIG_INVALID', message: errs.join('；') });
      config = normalized;
    } else if (Object.keys(patch).length > 0) {
      config = patch;
    }
    const { rows } = await appPool.query(
      `INSERT INTO collection_source
         (org_id, channel_type, label, region, access_mode, credential_ref, quota_rps, terms_note, owner_user_id, scenarios, config)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::varchar(32)[],$11::jsonb)
       ON CONFLICT (org_id, channel_type, label)
       DO UPDATE SET region=$4, access_mode=$5, credential_ref=$6, quota_rps=$7, terms_note=$8, owner_user_id=$9,
                     scenarios=$10::varchar(32)[], config=COALESCE(collection_source.config,'{}'::jsonb) || $11::jsonb,
                     deleted_at=NULL
       RETURNING id`,
      [
        ORG_ID,
        input.channelType,
        input.label,
        input.region ?? 'cn',
        input.channelType === 'customs_data' ? 'api' : input.accessMode,
        input.credentialRef ?? null, // 明文不落库，仅 KMS 引用
        input.quotaRps ?? null,
        input.termsNote ?? null,
        input.ownerUserId ?? null,
        scenarios,
        JSON.stringify(config),
      ],
    );
    return { id: Number(rows[0].id) };
  }

  async updateSourceHealth(id: number, health: SourceHealth, lastPullAt: Date | null = null): Promise<void> {
    const res = await appPool.query(
      `UPDATE collection_source
         SET health=$2, last_pull_at = COALESCE($3, last_pull_at)
       WHERE org_id=$1 AND id=$4 AND deleted_at IS NULL`,
      [ORG_ID, health, lastPullAt, id],
    );
    if (res.rowCount === 0) throw new NotFoundException(`数据源不存在: ${id}`);
  }

  // 修改数据源配置（M9-01）：仅更新传入字段；渠道类型不可改（改渠道=删旧增新）；updated_at 由触发器维护。
  async updateSource(
    id: number,
    input: {
      label?: string;
      region?: 'cn' | 'sg';
      accessMode?: AccessMode;
      credentialRef?: string | null;
      quotaRps?: number | null;
      termsNote?: string | null;
      enabled?: boolean;
      scenarios?: unknown;
      config?: Record<string, unknown>;
    },
  ): Promise<{ ok: boolean; warnings: string[] }> {
    // 先取原行：一是存在性校验，二是拿 channel_type 做渠道专属硬校验（Gemini 配置不合法不得入库）。
    const cur = await appPool.query(
      `SELECT config, channel_type FROM collection_source WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`,
      [ORG_ID, id],
    );
    if (cur.rowCount === 0) throw new NotFoundException(`数据源不存在: ${id}`);
    const channelType = String(cur.rows[0].channel_type);
    const warnings: string[] = [];
    const cols: string[] = [];
    const vals: unknown[] = [];
    const add = (col: string, val: unknown): void => {
      vals.push(val);
      cols.push(`${col}=$${vals.length}`);
    };
    if (input.label !== undefined) add('label', input.label);
    if (input.region !== undefined) add('region', input.region);
    if (channelType === 'customs_data' && input.accessMode !== undefined) {
      add('access_mode', 'api');
      if (input.accessMode !== 'api') warnings.push('海关数据走 HTTPS API 接入，接入方式已固定为 api');
    } else if (input.accessMode !== undefined) {
      add('access_mode', input.accessMode);
    }
    if (input.credentialRef !== undefined) add('credential_ref', input.credentialRef);
    if (input.quotaRps !== undefined) add('quota_rps', input.quotaRps);
    if (input.termsNote !== undefined) add('terms_note', input.termsNote);
    if (input.enabled !== undefined) add('enabled', input.enabled);
    // 业务场景：后端统一归一（去重/剔非法），全非法或空那么回落缺省场景并告警，不接受「无场景」静默入库。
    // 海关数据固定背调专用：即使调用方显式传入询盘采集场景也强制纠正并告警，防误开定时采集。
    if (channelType === 'customs_data') {
      const requested = input.scenarios !== undefined ? normalizeScenarios(input.scenarios).scenarios : ['background_check'];
      add('scenarios', ['background_check']);
      if (!(requested.length === 1 && requested[0] === 'background_check')) {
        warnings.push('海关数据为背调专用源，业务场景已固定为「背调采集」');
      }
    } else if (input.scenarios !== undefined) {
      const r = normalizeScenarios(input.scenarios);
      warnings.push(...r.warnings);
      add('scenarios', r.scenarios);
    }
    // config：与库中原值合并。敏感键(appSecret/accessToken/refreshToken/apiKey 等)仅在本次传非空时覆盖（留空=不改）；非敏感键直接覆盖。
    if (input.config !== undefined) {
      const existing = (cur.rows[0]?.config ?? {}) as Record<string, unknown>;
      let merged = mergeSourceConfig(existing, input.config);
      if (channelType === 'gemini_search') {
        // Gemini 联网搜索：硬校验后落归一结果；重写时不得把已录入的 apiKey 抹掉，故只覆盖非敏感项。
        const errs = validateGeminiConfig(merged);
        if (errs.length > 0) throw new BadRequestException({ code: 'GEMINI_CONFIG_INVALID', message: errs.join('；') });
        const normalized = normalizeGeminiConfig(merged);
        const keptApiKey = (merged as Record<string, unknown>).apiKey ?? normalized.apiKey ?? null;
        merged = { ...normalized, apiKey: keptApiKey } as Record<string, unknown>;
      } else if (channelType === 'customs_data') {
        const errs = validateCustomsConfig(merged);
        if (errs.length > 0) throw new BadRequestException({ code: 'CUSTOMS_CONFIG_INVALID', message: errs.join('；') });
        const normalized = normalizeCustomsConfig(merged) as unknown as Record<string, unknown>;
        const keptApiKey = (merged as Record<string, unknown>).apiKey ?? normalized.apiKey ?? null;
        merged = { ...normalized, pullIntervalMin: null, apiKey: keptApiKey };
      }
      vals.push(JSON.stringify(merged));
      cols.push(`config=$${vals.length}::jsonb`);
    }
    if (cols.length === 0) return { ok: true, warnings };
    if (warnings.length > 0) {
      this.logger.warn(JSON.stringify({ event: 'source_update_warnings', id, warnings }));
    }
    const res = await appPool.query(
      `UPDATE collection_source SET ${cols.join(', ')} WHERE org_id=$${vals.length + 1} AND id=$${vals.length + 2} AND deleted_at IS NULL`,
      [...vals, ORG_ID, id],
    );
    if (res.rowCount === 0) throw new NotFoundException(`数据源不存在: ${id}`);
    this.rulesCache = null; // 配置变更即失效，下一封邮件按新规则判定
    return { ok: true, warnings };
  }

  // 采集计划批量（业务口）：对多个数据源套用同一套采集计划（启用 / 业务场景 / 自动采集间隔）。
  // 逐源复用 updateSource（同一套合并与校验口径）；个别源不存在或校验不过时记入 skipped，不中断其余源。
  async updateSourcesPlan(
    ids: number[],
    input: { enabled?: boolean; scenarios?: unknown; pullIntervalMin?: number },
  ): Promise<{ ok: boolean; updated: number[]; skipped: { id: number; reason: string }[]; warnings: string[] }> {
    const updated: number[] = [];
    const skipped: { id: number; reason: string }[] = [];
    const warnings: string[] = [];
    const config = input.pullIntervalMin !== undefined ? { pullIntervalMin: Number(input.pullIntervalMin) } : undefined;
    for (const id of ids) {
      try {
        const r = await this.updateSource(id, { enabled: input.enabled, scenarios: input.scenarios, config });
        updated.push(id);
        for (const w of r.warnings) warnings.push(`数据源 ${id}：${w}`);
      } catch (e) {
        skipped.push({ id, reason: e instanceof Error ? e.message : String(e) });
      }
    }
    return { ok: skipped.length === 0, updated, skipped, warnings };
  }

  // —— 台账查询（M2-02）：原始件仅追加不可改删，但需带出「三道关后的状态」——
  // 三关结论的权威落点是 inquiry.triage（inquiry_raw 的 triage_* 列因仅追加约束不回填），
  //   故按 inquiry.raw_id 反查关联询盘，并带出未关闭的人工复核队列项。
  // gate_state：unprocessed=尚未过三道关 / passed=已入有效询盘 / review=转人工复核 / rejected=废单（可申诉）。
  // region：按 source_id 反查数据源部署区域，让使用方能看出这条数据是经广州本地直连还是新加坡前置区回传。
  async listRaw(opts: { channel?: Channel; state?: string; limit?: number } = {}): Promise<unknown[]> {
    const params: unknown[] = [ORG_ID];
    let where = 'r.org_id=$1';
    if (opts.channel) {
      params.push(opts.channel);
      where += ` AND r.channel=$${params.length}`;
    }
    const stateCond =
      opts.state === 'unprocessed'
        ? 'i.id IS NULL'
        : opts.state === 'passed'
          ? "i.status='active'"
          : opts.state === 'review'
            ? "i.status='review'"
            : opts.state === 'rejected'
              ? "i.status='rejected'"
              : null;
    if (stateCond) where += ` AND ${stateCond}`;
    params.push(Math.min(opts.limit ?? 50, 200));
    const { rows } = await appPool.query(
      `SELECT r.id, r.channel, r.external_ref, r.raw_subject, r.lang, r.received_at, r.fetched_at, r.trace_id, r.ingested_at,
              s.region, s.label AS source_label,
              i.id AS inquiry_id,
              CASE WHEN i.id IS NULL THEN 'unprocessed' WHEN i.status='active' THEN 'passed'
                   WHEN i.status='review' THEN 'review' ELSE 'rejected' END AS gate_state,
              i.status AS inquiry_status, i.level, i.score, i.confidence, i.funnel_stage, i.owner_person_id,
              i.triage->'filter'->>'category'  AS gate_filter,
              CASE WHEN i.id IS NULL THEN NULL
                   WHEN (i.triage->'identify'->>'missingCritical')='true' THEN 'incomplete'
                   ELSE 'complete' END         AS gate_identify,
              i.triage->'dedup'->>'decision'   AS gate_dedup,
              rq.queue_type                    AS review_type,
              rq.due_at                        AS review_due_at
         FROM inquiry_raw r
         LEFT JOIN LATERAL (
           SELECT id, status, level, score, confidence, funnel_stage, owner_person_id, triage
             FROM inquiry
            WHERE org_id=r.org_id AND raw_id=r.id AND deleted_at IS NULL
            ORDER BY updated_at DESC LIMIT 1
         ) i ON true
         LEFT JOIN LATERAL (
           SELECT queue_type, due_at FROM review_queue
            WHERE org_id=r.org_id AND ref_type='inquiry' AND ref_id=i.id AND closed_at IS NULL
            ORDER BY priority, due_at NULLS LAST LIMIT 1
         ) rq ON true
         LEFT JOIN collection_source s ON s.org_id = r.org_id AND s.id = r.source_id
        WHERE ${where} ORDER BY r.ingested_at DESC LIMIT $${params.length}`,
      params,
    );
    return rows;
  }

  /** 单条台账详情：原文 + 三道关全文结论 + 人工队列轨迹（只读，不可改删）。
   *  改判弹窗也复用本接口展示询盘单详情，故一并带出归属人姓名与人工改判记录（含改判人姓名）。*/
  async getRaw(id: number): Promise<Record<string, unknown>> {
    const { rows } = await appPool.query(
      `SELECT r.id, r.channel, r.external_ref, r.raw_subject, r.raw_body, r.attachments, r.lang, r.received_at, r.fetched_at,
              r.trace_id, r.ingested_at, r.source_id,
              r.triage_filter, r.triage_extract, r.triage_dedup, r.confidence AS raw_confidence, r.merged_into_inquiry_id,
              s.region, s.label AS source_label,
              i.id AS inquiry_id, i.status AS inquiry_status, i.level, i.score, i.confidence, i.funnel_stage,
              i.owner_person_id, i.customer_id, i.elements, i.triage, i.created_at AS inquiry_created_at,
              ow.real_name AS owner_name, adj.display_name AS adjudicated_by
         FROM inquiry_raw r
         LEFT JOIN LATERAL (
           SELECT id, status, level, score, confidence, funnel_stage, owner_person_id, customer_id, elements, triage, created_at
             FROM inquiry
            WHERE org_id=r.org_id AND raw_id=r.id AND deleted_at IS NULL
            ORDER BY updated_at DESC LIMIT 1
         ) i ON true
         LEFT JOIN person ow ON ow.id = i.owner_person_id
         -- 改判人：inquiry.triage.adjudication.actorUserId 存 icap_user.id；非数字脏值不参与 cast
         LEFT JOIN icap_user adj
                ON adj.id = CASE WHEN i.triage->'adjudication'->>'actorUserId' ~ '^[0-9]+$'
                                 THEN (i.triage->'adjudication'->>'actorUserId')::bigint END
               AND adj.org_id = r.org_id AND adj.deleted_at IS NULL
         LEFT JOIN collection_source s ON s.org_id = r.org_id AND s.id = r.source_id
        WHERE r.org_id=$1 AND r.id=$2`,
      [ORG_ID, id],
    );
    if (rows.length === 0) throw new NotFoundException(`inquiry_raw ${id} 不存在`);
    const r = rows[0] as Record<string, unknown>;
    const inquiryId = r.inquiry_id != null ? Number(r.inquiry_id) : null;
    const { rows: reviews } = inquiryId
      ? await appPool.query(
          `SELECT id, queue_type, priority, reason, due_at, closed_at, outcome
             FROM review_queue WHERE org_id=$1 AND ref_type='inquiry' AND ref_id=$2 ORDER BY created_at DESC LIMIT 10`,
          [ORG_ID, inquiryId],
        )
      : { rows: [] as unknown[] };
    return {
      gate_state:
        inquiryId == null
          ? 'unprocessed'
          : r.inquiry_status === 'active'
            ? 'passed'
            : r.inquiry_status === 'review'
              ? 'review'
              : 'rejected',
      raw: {
        id: r.id,
        channel: r.channel,
        external_ref: r.external_ref,
        source_id: r.source_id,
        // 采集地域：数据源在哪个区域落地（sg=新加坡前置区回传，cn=广州本地直连）
        region: r.region ?? null,
        source_label: r.source_label ?? null,
        raw_subject: r.raw_subject,
        raw_body: r.raw_body,
        attachments: r.attachments,
        lang: r.lang,
        received_at: r.received_at,
        fetched_at: r.fetched_at,
        ingested_at: r.ingested_at,
        trace_id: r.trace_id,
        // inquiry_raw 侧的三关结论与置信度：仅追加表，通常不回填（权威结论在 inquiry.triage）
        triage_filter: r.triage_filter,
        triage_extract: r.triage_extract,
        triage_dedup: r.triage_dedup,
        confidence: r.raw_confidence,
        merged_into_inquiry_id: r.merged_into_inquiry_id,
      },
      inquiry: inquiryId
        ? {
            id: r.inquiry_id,
            status: r.inquiry_status,
            level: r.level,
            score: r.score,
            confidence: r.confidence,
            funnel_stage: r.funnel_stage,
            owner_person_id: r.owner_person_id,
            owner_name: r.owner_name ?? null,
            customer_id: r.customer_id,
            elements: r.elements,
            triage: r.triage,
            // 人工改判留痕（无则为 null 值键）：含原结论/新结论/原因/时间/改判人姓名
            adjudication: (r.triage as { adjudication?: unknown } | null)?.adjudication ?? null,
            adjudicated_by: r.adjudicated_by ?? null,
            created_at: r.inquiry_created_at,
          }
        : null,
      reviews,
    };
  }

  // —— 展会名片采集（M2 card 渠道）：拖拉本地名片图片 → mock 解析提取字段 → 可编辑 → 确认入库 ——
  // 解析：读数据源 config.extractFields（缺省回落默认），按图片数生成示例提取结果；真实 OCR 待后续接入，此处明确 mock。
  async parseCards(
    sourceId: number,
    files: { name: string; type?: string; size?: number }[],
  ): Promise<{ fileName: string; fileType?: string; fields: Record<string, string> }[]> {
    const src = await appPool.query(`SELECT config FROM collection_source WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`, [
      ORG_ID,
      sourceId,
    ]);
    if (src.rowCount === 0) throw new NotFoundException(`数据源不存在: ${sourceId}`);
    const cfg = (src.rows[0]?.config ?? {}) as Record<string, unknown>;
    const fields = (Array.isArray(cfg.extractFields) && cfg.extractFields.length > 0 ? cfg.extractFields : DEFAULT_CARD_FIELDS) as string[];
    return files.map((f, i) => {
      const name = CARD_MOCK.names[i % CARD_MOCK.names.length] ?? '';
      const company = CARD_MOCK.companies[i % CARD_MOCK.companies.length] ?? '';
      const country = CARD_MOCK.countries[i % CARD_MOCK.countries.length] ?? '';
      const emailUser = name.toLowerCase().replace(/[^a-z]+/g, '.');
      const domain = company.toLowerCase().replace(/[^a-z]+/g, '');
      const valueFor = (key: string): string => {
        switch (key) {
          case '姓名':
            return name;
          case '公司':
            return company;
          case '职位':
            return CARD_MOCK.titles[i % CARD_MOCK.titles.length] ?? '';
          case '电话':
            return `+1 212 555 0${(140 + i).toString()}`;
          case '手机':
            return `+1 917 555 0${(140 + i).toString()}`;
          case '邮箱':
            return `${emailUser}@${domain}.com`;
          case '微信':
            return `wx_${emailUser.replace(/\./g, '_')}`;
          case '国家/地区':
          case '国家':
            return country;
          case '网站':
            return `https://www.${domain}.com`;
          case '地址':
            return `${country} · 示例展会摊位 B-${(i + 12).toString()}`;
          case '部门':
            return 'Procurement';
          case '传真':
            return `+1 212 555 9${(140 + i).toString()}`;
          default:
            return '';
        }
      };
      const out: Record<string, string> = {};
      for (const k of fields) out[k] = valueFor(k);
      return { fileName: f.name, fileType: f.type, fields: out };
    });
  }

  // 确认采集：把编辑后的名片字段落成 inquiry_raw（channel=card，attachments 存图片引用不落二进制）；external_ref 置空允许多条。
  async ingestCards(
    sourceId: number,
    cards: { fileName?: string; fields: Record<string, string> }[],
  ): Promise<{ ingested: number; rawIds: number[] }> {
    if (!Array.isArray(cards) || cards.length === 0) throw new BadRequestException('没有可入库的名片记录');
    const rawIds: number[] = [];
    let ingested = 0;
    for (const c of cards) {
      const entries = Object.entries(c.fields ?? {}).filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '');
      if (entries.length === 0) continue; // 空卡片跳过
      const rawBody = entries.map(([k, v]) => `${k}: ${v}`).join('\n');
      const person = c.fields?.['姓名']?.trim();
      const r = await this.ingestRaw(
        {
          channel: 'card',
          rawSubject: person ? `展会名片 - ${person}` : '展会名片询盘',
          rawBody,
          lang: null,
          sourceId,
          attachments: c.fileName ? [{ name: c.fileName, kind: 'card_image' }] : [],
        },
        sourceId,
      );
      if (!r.dedup) ingested++;
      if (r.rawId != null) rawIds.push(r.rawId);
    }
    await this.updateSourceHealth(sourceId, 'ok', new Date());
    return { ingested, rawIds };
  }
}

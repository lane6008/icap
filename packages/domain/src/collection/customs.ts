// 海关数据（渠道 customs_data）—— 背调专用数据源的配置模型、请求构造与结果归一（M9-01 / M3-03）。
// 定位：背调专用源（scenarios 固定 ['background_check']），不进 M2 询盘采集、不进定时自动采集，M3 背调选源单次手动发起。
// 配置字段参考主流海关数据 API 的真实接入方式（2026-12 公开文档核实）：
//   1) ImportYeti Data API（https://data.importyeti.com）：Base https://data.importyeti.com，
//      路径 /v1.0/powerquery/{dataset}/bols（如 us-import/bols），鉴权请求头 IYApiKey 或 Authorization: Bearer；
//      查询参数含 product_description / page_size 等，返回 { data: { data: [{ bol_number, arrival_date, company_name(进口商),
//      supplier_name(供应商), product_description, hs_code, entry_port, weight }], totalCount }, requestCost, creditsRemaining }。
//   2) 腾道 Tendata 海关数据 API（官网参数表）：必填 catalog（数据源类型）、startDate、endDate；
//      选填 exporter / importer（公司名，不少于 2 字符，建议去尾部后缀）、productDesc（多关键词分号分隔）、containProducer（bool）；
//      返回字段覆盖进出口商名称、HS 编码及描述、价格、数量、起运港、目的港、提单号等（具体接口域名按所购套餐文档填写）。
//   3) 通用 REST（custom）：适配 Panjiva / 其他海关数据商按合同文档给出的接口地址、鉴权头（如 X-API-Key /
//      Ocp-Apim-Subscription-Key / Bearer）与公司名/日期参数名映射。
// 纪律：apiKey 为敏感键（已在 config/mask.DEFAULT_SECRET_CONFIG_KEYS 内），接口侧剥除不回显、提交留空即不改；
//   本模块只产出配置校验、HTTP 请求描述与结果摘要纯逻辑，是否外呼由上层服务决定（当前阶段未发起真实外呼）。

import { type EvidenceItem } from '../diligence/report.js';

export const CUSTOMS_PROVIDERS = ['importyeti', 'tendata', 'custom'] as const;
export type CustomsProvider = (typeof CUSTOMS_PROVIDERS)[number];

export const CUSTOMS_AUTH_MODES = ['header_key', 'bearer', 'query_key'] as const;
export type CustomsAuthMode = (typeof CUSTOMS_AUTH_MODES)[number];

/** import：目标企业作为进口商（背调海外买家采购记录，默认）；export：目标企业作为出口商/供应商；both：双向各查一次。 */
export const CUSTOMS_TRADE_DIRECTIONS = ['import', 'export', 'both'] as const;
export type CustomsTradeDirection = (typeof CUSTOMS_TRADE_DIRECTIONS)[number];

export const CUSTOMS_HTTP_METHODS = ['GET', 'POST'] as const;
export type CustomsHttpMethod = (typeof CUSTOMS_HTTP_METHODS)[number];

export const CUSTOMS_LIMITS = {
  lookbackDays: { min: 7, max: 3650 },
  pageSize: { min: 1, max: 500 },
  minShipments: { min: 1, max: 100000 },
  timeoutSec: { min: 5, max: 300 },
} as const;

export const CUSTOMS_PROVIDER_PRESETS: Record<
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
    // 腾道官网公开参数表未给出统一 Base URL（按合同/套餐分配），预设留空由管理员按文档填写，不虚构域名。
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

export interface CustomsDataConfig {
  provider: CustomsProvider;
  apiEndpoint: string;
  searchPath: string;
  httpMethod: CustomsHttpMethod;
  authMode: CustomsAuthMode;
  /** 鉴权请求头名（header_key）或 URL 查询参数名（query_key）；bearer 固定为 Authorization。 */
  apiKeyName: string;
  /** 敏感项：原值落库、接口不回显；未录入为 null。 */
  apiKey?: string | null;
  /** 数据源目录/国家编码（腾道 catalog 必填；ImportYeti 数据集已含在 searchPath 中，可留空）。 */
  catalog: string;
  tradeDirection: CustomsTradeDirection;
  lookbackDays: number;
  /** 逗号分隔 HS 编码前缀（如 9403,8501），留空不限；统一在结果侧过滤，不向服务商传未核实的参数名。 */
  hsCodes: string;
  productKeyword: string;
  /** 剔除交易对手名含货代/物流特征词的记录，避免把承运货代误判为真实买家。 */
  excludeForwarders: boolean;
  pageSize: number;
  /** 活跃度参考门槛：时间窗内有效交易笔数达到该值才计为有真实进出口活动。 */
  minShipments: number;
  timeoutSec: number;
  pullIntervalMin?: number | null;
  /** 以下 5 项仅 provider='custom' 时作为请求参数名映射（内置服务商按各自官方参数名生成）。 */
  buyerParam: string;
  sellerParam: string;
  startParam: string;
  endParam: string;
  hsParam: string;
}

// eslint-disable-next-line icap/no-raw-time-constants -- 60 为海关数据 API 单次请求超时默认值（秒），非工作日历 SLA 计时
const DEFAULT_TIMEOUT_SEC = 60;

export const DEFAULT_CUSTOMS_CONFIG: CustomsDataConfig = {
  provider: 'importyeti',
  apiEndpoint: CUSTOMS_PROVIDER_PRESETS.importyeti.apiEndpoint,
  searchPath: CUSTOMS_PROVIDER_PRESETS.importyeti.searchPath,
  httpMethod: 'GET',
  authMode: 'header_key',
  apiKeyName: 'IYApiKey',
  apiKey: null,
  catalog: '',
  tradeDirection: 'import',
  lookbackDays: 365,
  hsCodes: '',
  productKeyword: '',
  excludeForwarders: true,
  pageSize: 50,
  minShipments: 1,
  timeoutSec: DEFAULT_TIMEOUT_SEC,
  pullIntervalMin: null,
  buyerParam: 'importer',
  sellerParam: 'exporter',
  startParam: 'startDate',
  endParam: 'endDate',
  hsParam: '',
};

export type CustomsConfigInput = Partial<CustomsDataConfig> | Record<string, unknown> | null | undefined;

function readString(v: unknown, def: string): string {
  return typeof v === 'string' && v.trim() ? v.trim() : def;
}

function readNullableString(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function readNumber(v: unknown, def: number): number {
  const n = typeof v === 'number' ? v : Number(typeof v === 'string' ? v.trim() : NaN);
  return Number.isFinite(n) ? n : def;
}

/** 归一海关数据配置：缺失/非法枚举回落默认值（不抛异常，供保存前后各调用一次）。 */
export function normalizeCustomsConfig(input: CustomsConfigInput): CustomsDataConfig {
  const src = (input ?? {}) as Record<string, unknown>;
  const provider = (CUSTOMS_PROVIDERS as readonly string[]).includes(String(src.provider))
    ? (src.provider as CustomsProvider)
    : DEFAULT_CUSTOMS_CONFIG.provider;
  const authMode = (CUSTOMS_AUTH_MODES as readonly string[]).includes(String(src.authMode))
    ? (src.authMode as CustomsAuthMode)
    : DEFAULT_CUSTOMS_CONFIG.authMode;
  const tradeDirection = (CUSTOMS_TRADE_DIRECTIONS as readonly string[]).includes(String(src.tradeDirection))
    ? (src.tradeDirection as CustomsTradeDirection)
    : DEFAULT_CUSTOMS_CONFIG.tradeDirection;
  const httpMethod = (CUSTOMS_HTTP_METHODS as readonly string[]).includes(String(src.httpMethod))
    ? (src.httpMethod as CustomsHttpMethod)
    : DEFAULT_CUSTOMS_CONFIG.httpMethod;
  const defaultKeyName = authMode === 'bearer' ? 'Authorization' : authMode === 'query_key' ? 'api_key' : CUSTOMS_PROVIDER_PRESETS[provider].apiKeyName;
  return {
    provider,
    // 显式传空串保留空串（如腾道预设尚未填写接口地址），交由校验拦截，不静默替换成 ImportYeti 域名。
    apiEndpoint: typeof src.apiEndpoint === 'string' ? src.apiEndpoint.trim() : DEFAULT_CUSTOMS_CONFIG.apiEndpoint,
    searchPath: typeof src.searchPath === 'string' ? src.searchPath.trim() : DEFAULT_CUSTOMS_CONFIG.searchPath,
    httpMethod,
    authMode,
    apiKeyName: authMode === 'bearer' ? 'Authorization' : readString(src.apiKeyName, defaultKeyName),
    apiKey: readNullableString(src.apiKey),
    catalog: typeof src.catalog === 'string' ? src.catalog.trim() : '',
    tradeDirection,
    lookbackDays: readNumber(src.lookbackDays, DEFAULT_CUSTOMS_CONFIG.lookbackDays),
    hsCodes: typeof src.hsCodes === 'string' ? src.hsCodes.trim() : '',
    productKeyword: typeof src.productKeyword === 'string' ? src.productKeyword.trim() : '',
    excludeForwarders: src.excludeForwarders === false ? false : true,
    pageSize: readNumber(src.pageSize, DEFAULT_CUSTOMS_CONFIG.pageSize),
    minShipments: readNumber(src.minShipments, DEFAULT_CUSTOMS_CONFIG.minShipments),
    timeoutSec: readNumber(src.timeoutSec, DEFAULT_CUSTOMS_CONFIG.timeoutSec),
    pullIntervalMin:
      src.pullIntervalMin === null || src.pullIntervalMin === undefined || src.pullIntervalMin === ''
        ? null
        : readNumber(src.pullIntervalMin, 0) || null,
    buyerParam: readString(src.buyerParam, DEFAULT_CUSTOMS_CONFIG.buyerParam),
    sellerParam: readString(src.sellerParam, DEFAULT_CUSTOMS_CONFIG.sellerParam),
    startParam: readString(src.startParam, DEFAULT_CUSTOMS_CONFIG.startParam),
    endParam: readString(src.endParam, DEFAULT_CUSTOMS_CONFIG.endParam),
    hsParam: typeof src.hsParam === 'string' ? src.hsParam.trim() : '',
  };
}

/** 校验海关数据配置，返回中文错误清单（空数组=合法）。 */
export function validateCustomsConfig(input: CustomsConfigInput): string[] {
  const errs: string[] = [];
  const cfg = normalizeCustomsConfig(input);
  if (!/^https:\/\//i.test(cfg.apiEndpoint)) {
    errs.push('API 基础地址必须以 https:// 开头（凭据不得明文跨网传输）');
  }
  if (!cfg.searchPath || !cfg.searchPath.startsWith('/')) {
    errs.push('查询接口路径须以 / 开头（如 /v1.0/powerquery/us-import/bols）');
  }
  if (cfg.provider === 'tendata' && !cfg.catalog) {
    errs.push('腾道接口必须填写数据源目录 catalog（数据源类型/国家代码，按套餐文档填写）');
  }
  if (cfg.authMode !== 'bearer' && !cfg.apiKeyName) {
    errs.push(cfg.authMode === 'query_key' ? 'URL 密钥参数名不能为空' : '鉴权请求头名称不能为空');
  }
  if (cfg.authMode === 'header_key' && cfg.apiKeyName && !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(cfg.apiKeyName)) {
    errs.push(`鉴权请求头名称含非法字符：${cfg.apiKeyName}`);
  }
  const { lookbackDays, pageSize, minShipments, timeoutSec } = CUSTOMS_LIMITS;
  if (!Number.isInteger(cfg.lookbackDays) || cfg.lookbackDays < lookbackDays.min || cfg.lookbackDays > lookbackDays.max) {
    errs.push(`回溯时间窗须为 ${lookbackDays.min}~${lookbackDays.max} 天的整数`);
  }
  if (!Number.isInteger(cfg.pageSize) || cfg.pageSize < pageSize.min || cfg.pageSize > pageSize.max) {
    errs.push(`单次返回条数须为 ${pageSize.min}~${pageSize.max} 的整数`);
  }
  if (!Number.isInteger(cfg.minShipments) || cfg.minShipments < minShipments.min || cfg.minShipments > minShipments.max) {
    errs.push(`活跃度参考门槛须为 ${minShipments.min}~${minShipments.max} 的整数`);
  }
  if (cfg.timeoutSec < timeoutSec.min || cfg.timeoutSec > timeoutSec.max) {
    errs.push(`连接超时须在 ${timeoutSec.min}~${timeoutSec.max} 秒之间`);
  }
  if (cfg.hsCodes) {
    const codes = cfg.hsCodes.split(',').map((s) => s.trim()).filter(Boolean);
    if (codes.length === 0 || codes.some((c) => !/^\d{2,10}$/.test(c))) {
      errs.push('HS 编码过滤须为 2~10 位数字，多个用英文逗号分隔');
    }
  }
  if (cfg.provider === 'custom') {
    if (!cfg.buyerParam || !cfg.sellerParam || !cfg.startParam || !cfg.endParam) {
      errs.push('自定义接口的进口商/出口商/起始日期/截止日期参数名均不能为空');
    }
  }
  const rawInterval = (input as Record<string, unknown> | null | undefined)?.pullIntervalMin;
  if (rawInterval !== undefined && rawInterval !== null && rawInterval !== '') {
    if (!Number.isFinite(Number(rawInterval)) || Number(rawInterval) <= 0) {
      errs.push('自动采集间隔须大于 0 分钟（背调专用源建议留空）');
    }
  }
  return errs;
}

export interface CustomsRequestSpec {
  direction: 'import' | 'export';
  method: CustomsHttpMethod;
  url: string;
  headers: Record<string, string>;
  body?: Record<string, unknown>;
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * 按所选服务商的真实接口规范构造一次背调查询的 HTTP 请求描述（不发起网络调用）。
 * - 公司名为空时不产生请求（海关提单/关单查询必须以主体公司名为检索键）。
 * - 凭据只写入运行时 headers / url query，调用方不得把返回的 headers 原样写进报告或日志。
 */
export function buildCustomsRequests(
  input: CustomsConfigInput,
  companyName: string | null | undefined,
  now: Date = new Date(),
): CustomsRequestSpec[] {
  const company = String(companyName ?? '').trim().slice(0, 120);
  if (!company) return [];
  const cfg = normalizeCustomsConfig(input);
  const base = cfg.apiEndpoint.replace(/\/+$/, '');
  const urlStr = `${base}${cfg.searchPath.startsWith('/') || !cfg.searchPath ? cfg.searchPath : `/${cfg.searchPath}`}`;
  const end = now;
  // eslint-disable-next-line icap/no-raw-time-constants -- 86400000 为自然日毫秒换算系数（回溯时间窗换算，非 SLA 常量）
  const start = new Date(end.getTime() - cfg.lookbackDays * 86400000);
  const startDate = ymd(start);
  const endDate = ymd(end);
  const dirs: ('import' | 'export')[] =
    cfg.tradeDirection === 'both' ? ['import', 'export'] : [cfg.tradeDirection];

  return dirs.map((direction) => {
    const params: Record<string, string | number> = {};
    if (cfg.provider === 'tendata') {
      params.catalog = cfg.catalog;
      params.startDate = startDate;
      params.endDate = endDate;
      if (direction === 'import') params.importer = company;
      else params.exporter = company;
      if (cfg.productKeyword) params.productDesc = cfg.productKeyword;
    } else if (cfg.provider === 'importyeti') {
      params[direction === 'import' ? 'company_name' : 'supplier_name'] = company;
      if (cfg.productKeyword) params.product_description = cfg.productKeyword;
      params.page_size = cfg.pageSize;
    } else {
      params[cfg.startParam] = startDate;
      params[cfg.endParam] = endDate;
      params[direction === 'import' ? cfg.buyerParam : cfg.sellerParam] = company;
      if (cfg.hsParam && cfg.hsCodes) params[cfg.hsParam] = cfg.hsCodes;
    }

    const headers: Record<string, string> = {};
    const queryParams: Record<string, string | number> = {};
    if (cfg.authMode === 'bearer') {
      if (cfg.apiKey) headers.Authorization = cfg.apiKey.startsWith('Bearer ') ? cfg.apiKey : `Bearer ${cfg.apiKey}`;
    } else if (cfg.authMode === 'header_key') {
      if (cfg.apiKey) headers[cfg.apiKeyName] = cfg.apiKey;
    } else if (cfg.apiKey) {
      queryParams[cfg.apiKeyName] = cfg.apiKey;
    }

    if (cfg.httpMethod === 'GET') {
      const u = new URL(urlStr);
      for (const [k, v] of Object.entries({ ...params, ...queryParams })) u.searchParams.set(k, String(v));
      return { direction, method: 'GET', url: u.toString(), headers };
    }
    const u = new URL(urlStr);
    for (const [k, v] of Object.entries(queryParams)) u.searchParams.set(k, String(v));
    return {
      direction,
      method: cfg.httpMethod,
      url: u.toString(),
      headers: { 'Content-Type': 'application/json', ...headers },
      body: params,
    };
  });
}

// —— 结果侧归一（真实外呼返回后按此折算背调 trade 层证据，不伪造 verified） ——

export interface CustomsShipmentRow {
  /** 交易日期 YYYY-MM-DD（ arrival_date / billDate 等已归一）。 */
  date: string;
  /** 对手方名称：查进口记录时为出口商/供应商，查出口记录时为进口商。 */
  counterparty?: string | null;
  hsCode?: string | null;
  productDesc?: string | null;
  bolNo?: string | null;
}

const FORWARDER_KEYWORDS = ['freight', 'forwarder', 'logistics', 'shipping agency', 'nvocc', 'cargo', '货代', '物流', '船务'];

export function isForwarderName(name: string | null | undefined): boolean {
  const s = String(name ?? '').toLowerCase();
  return !!s && FORWARDER_KEYWORDS.some((k) => s.includes(k));
}

export function parseHsCodeList(hsCodes: string): string[] {
  return String(hsCodes ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^\d{2,10}$/.test(s));
}

/** 结果侧过滤：按配置 HS 前缀与「剔除货代/物流」收敛候选提单记录。 */
export function filterCustomsShipments(rows: readonly CustomsShipmentRow[] | null | undefined, input: CustomsConfigInput): CustomsShipmentRow[] {
  const cfg = normalizeCustomsConfig(input);
  const prefixes = parseHsCodeList(cfg.hsCodes);
  return (rows ?? []).filter((r) => {
    if (cfg.excludeForwarders && isForwarderName(r.counterparty)) return false;
    if (prefixes.length > 0) {
      const hs = String(r.hsCode ?? '').replace(/[.\s]/g, '');
      if (!prefixes.some((p) => hs.startsWith(p))) return false;
    }
    return true;
  });
}

/** 把过滤后的提单记录汇总折成背调报告「贸易真实性（trade）」层证据。 */
export function customsShipmentsToEvidence(
  rows: readonly CustomsShipmentRow[],
  sourceLabel: string,
  input: CustomsConfigInput,
): EvidenceItem {
  const cfg = normalizeCustomsConfig(input);
  const now = new Date().toISOString();
  if (rows.length === 0) {
    return {
      layer: 'trade',
      conclusion: `「${sourceLabel}」时间窗内未查到符合条件的提单/关单记录（未查到不等同无风险，可能为数据未覆盖国家或公司名变体）`,
      source: 'customs_data',
      observedAt: now,
      verified: false,
      notFound: true,
    };
  }
  const dates = rows.map((r) => r.date).filter(Boolean).sort();
  const lastDate = dates[dates.length - 1] ?? '';
  const counterparties = [...new Set(rows.map((r) => String(r.counterparty ?? '').trim()).filter(Boolean))];
  const hsList = [...new Set(rows.map((r) => String(r.hsCode ?? '').trim()).filter(Boolean))].slice(0, 5);
  const reached = rows.length >= cfg.minShipments;
  return {
    layer: 'trade',
    conclusion: `时间窗内查到 ${rows.length} 笔进出口记录（最近交易 ${lastDate || '日期未返回'}，主要交易对手 ${counterparties.slice(0, 3).join('、') || '未返回'}${hsList.length ? `，涉及 HS ${hsList.join('/')}` : ''}）；参考活跃度门槛 ${cfg.minShipments} 笔：${reached ? '达到' : '未达到'}`,
    source: `customs_data:${sourceLabel}`,
    observedAt: now,
    verified: reached && !!lastDate,
    notFound: false,
  };
}

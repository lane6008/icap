// 配置掩码/合并纯逻辑（M2-04/M8-01 数据源配置与 M8-03 摆渡通道配置共用）。
// 纪律：
//  - 敏感项（凭据/密钥/授权码）原值落库，但接口侧一律剥除不回显；
//  - 提交留空即保持库中原值不变（"留空=不改"），避免回显掩码后再被误清空；
//  - 支持两种形态：① 顶层敏感标量键（appSecret/callbackSecret…）；② 对象数组内嵌敏感键
//    （mailboxes[].password / pages[].pageAccessToken / accounts[].accessToken…）。

/** 默认敏感配置键集合（采集渠道）；调用方可传自己的集合（如摆渡通道的 AccessKeySecret）。 */
export const DEFAULT_SECRET_CONFIG_KEYS = [
  'appSecret',
  'accessToken',
  'refreshToken',
  'password',
  'clientSecret',
  'pageAccessToken',
  'verifyToken',
  'apiKey',
] as const;

/** 对象数组项的稳定标识字段：按这些字段匹配库中旧项，回填留空的敏感项。 */
export const CONFIG_IDENTITY_FIELDS = ['account', 'id', 'name'] as const;

/** 配置对象入参形状（允许已定型的 interface，避开索引入签限制）。 */
export type ConfigObject = Record<string, unknown> | object | null | undefined;

function entriesOf(cfg: ConfigObject): [string, unknown][] {
  return Object.entries((cfg ?? {}) as Record<string, unknown>);
}

/** 值是否"留空"（undefined/null/空串视为未填写 = 不改）。 */
export function isBlankConfigValue(v: unknown): boolean {
  return v === undefined || v === null || v === '';
}

/** 键是否敏感。 */
export function isSecretConfigKey(key: string, secretKeys: readonly string[] = DEFAULT_SECRET_CONFIG_KEYS): boolean {
  return secretKeys.includes(key);
}

export interface MaskedConfig {
  /** 剥除敏感键后的可回显配置。 */
  masked: Record<string, unknown>;
  /** 顶层已配置（非空）的敏感键名，供前端提示"已录入，留空即不改"。 */
  secretsSet: string[];
  /** 对象数组每项是否已配置敏感项，如 { mailboxes: [true, false] }。 */
  secretFlags: Record<string, boolean[]>;
}

/**
 * 配置掩码：剥除敏感键不回显。
 * 对象数组逐元素处理，命中敏感键即从回显中剔除，并在 secretFlags 中留下该项是否已配置的布尔位。
 */
export function maskConfigValue(
  cfg: ConfigObject,
  secretKeys: readonly string[] = DEFAULT_SECRET_CONFIG_KEYS,
): MaskedConfig {
  const masked: Record<string, unknown> = {};
  const secretsSet: string[] = [];
  const secretFlags: Record<string, boolean[]> = {};
  for (const [k, v] of entriesOf(cfg)) {
    if (isSecretConfigKey(k, secretKeys)) {
      if (!isBlankConfigValue(v)) secretsSet.push(k);
      continue;
    }
    if (Array.isArray(v) && v.length > 0 && v.every((it) => it && typeof it === 'object')) {
      const maskedArr: Record<string, unknown>[] = [];
      const flags: boolean[] = [];
      for (const it of v as Record<string, unknown>[]) {
        const m: Record<string, unknown> = {};
        let has = false;
        for (const [ik, iv] of Object.entries(it)) {
          if (isSecretConfigKey(ik, secretKeys)) {
            if (!isBlankConfigValue(iv)) has = true;
            continue;
          }
          m[ik] = iv;
        }
        maskedArr.push(m);
        flags.push(has);
      }
      masked[k] = maskedArr;
      secretFlags[k] = flags;
    } else {
      masked[k] = v;
    }
  }
  return { masked, secretsSet, secretFlags };
}

/** 找库中同项：按 account/id/name 任一稳定标识相等。 */
function findExistingItem(
  incoming: Record<string, unknown>,
  existing: Record<string, unknown>[],
): Record<string, unknown> | undefined {
  return existing.find((ex) =>
    !!ex &&
    CONFIG_IDENTITY_FIELDS.some((f) => !isBlankConfigValue(incoming[f]) && ex[f] === incoming[f]),
  );
}

/**
 * 合并单个配置值：若为"含敏感键的对象数组"，则按稳定标识匹配库中旧项，把本次留空的敏感项回填为原值，
 * 其余项按本次传入整体替换（增删改以本次为准）。非数组形态原样返回。
 */
export function mergeConfigValue(
  incoming: unknown,
  existingVal: unknown,
  secretKeys: readonly string[] = DEFAULT_SECRET_CONFIG_KEYS,
): unknown {
  if (
    Array.isArray(incoming) &&
    Array.isArray(existingVal) &&
    incoming.some((it) => it && typeof it === 'object' && Object.keys(it as object).some((k) => isSecretConfigKey(k, secretKeys)))
  ) {
    const exList = existingVal as Record<string, unknown>[];
    return incoming.map((raw) => {
      if (!raw || typeof raw !== 'object') return raw;
      const inc = raw as Record<string, unknown>;
      const ex = findExistingItem(inc, exList);
      const out: Record<string, unknown> = { ...inc };
      for (const k of Object.keys(out)) {
        if (isSecretConfigKey(k, secretKeys) && isBlankConfigValue(out[k]) && !isBlankConfigValue(ex?.[k])) {
          out[k] = ex![k];
        }
      }
      return out;
    });
  }
  return incoming;
}

/**
 * 合并整份配置：以库中原值为基，逐个键套用敏感项规则。
 *  - 敏感标量键：本次非空才覆盖，留空保留原值；
 *  - 其余键（含对象数组）：走 mergeConfigValue。
 * 返回可直接写库的新配置（未传入的键保持原值，即"只改传入字段"）。
 */
export function mergeSourceConfig(
  existing: ConfigObject,
  incoming: ConfigObject,
  secretKeys: readonly string[] = DEFAULT_SECRET_CONFIG_KEYS,
): Record<string, unknown> {
  const base = (existing ?? {}) as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...base };
  for (const [k, v] of entriesOf(incoming)) {
    if (isSecretConfigKey(k, secretKeys)) {
      if (!isBlankConfigValue(v)) merged[k] = v;
    } else {
      merged[k] = mergeConfigValue(v, base[k], secretKeys);
    }
  }
  return merged;
}

// 联系方式验证状态（M3-04 跟单触达反馈 / 人工核验、M5-03 客户联系人维护）纯逻辑。
// 口径：
//   - S1 采集入库 / S2 三道关审核只记录联系方式，初始一律「未验证」；进入 S1/S2 本身不构成验证。
//   - 四态：unverified 未验证 / reachable 渠道可达（送达回执等） / valid 有效（客户真实回复或人工核实） / invalid 失效（硬退信、空号、人工确认停用）。
//   - 发送纪律：unverified 绝不拦截首响或发送（只给浅色提示）；只有已判定 invalid 的通道联系方式（全部候选均失效）才在发送前拦截。
//   - 存量兼容：历史 verify_state 为字符串（verified / pending / granted / unverified），其中 granted 是许可状态，绝不折算成已验证。

export const CONTACT_VERIFY_STATUSES = ['unverified', 'reachable', 'valid', 'invalid'] as const;
export type ContactVerifyStatus = (typeof CONTACT_VERIFY_STATUSES)[number];

export const CONTACT_VERIFY_METHODS = ['intake', 'delivery', 'reply', 'bounce', 'manual', 'legacy_import'] as const;
export type ContactVerifyMethod = (typeof CONTACT_VERIFY_METHODS)[number];

export const CONTACT_FIELD_KEYS = ['email', 'phone', 'wa'] as const;
export type ContactFieldKey = (typeof CONTACT_FIELD_KEYS)[number];

export const CONTACT_VERIFY_STATUS_LABELS: Record<ContactVerifyStatus, string> = {
  unverified: '未验证',
  reachable: '渠道可达',
  valid: '有效',
  invalid: '失效',
};

export const CONTACT_VERIFY_METHOD_LABELS: Record<ContactVerifyMethod, string> = {
  intake: '采集初始记录',
  delivery: '渠道送达回执',
  reply: '客户回复',
  bounce: '退信/通道失败',
  manual: '人工核验',
  legacy_import: '历史数据归档',
};

export const CONTACT_FIELD_LABELS: Record<ContactFieldKey, string> = {
  email: '邮箱',
  phone: '电话',
  wa: 'WhatsApp',
};

export interface ContactVerifyEntry {
  status: ContactVerifyStatus;
  method: ContactVerifyMethod;
  /** 完成验证的时间（ISO）；未验证时恒为 null（不把入库时间伪装成验证时间）。 */
  verifiedAt: string | null;
  /** 渠道或依据来源（如 email、whatsapp、展会当面核实）。 */
  source: string | null;
  /** 核验依据说明（人工核验必填；自动回流可带摘要）。 */
  note: string | null;
  /** 人工核验操作人 icap_user.id（自动回流为 null）。 */
  updatedBy: number | null;
  /** 本条状态最近记录时间（ISO，兼容原列注释中的 time 键）。 */
  time: string;
}

export interface ContactSendVerifyView {
  fieldKey: ContactFieldKey | null;
  status: ContactVerifyStatus | null;
  statusLabel: string | null;
  block: boolean;
  hint: string | null;
}

export function isContactVerifyStatus(v: unknown): v is ContactVerifyStatus {
  return typeof v === 'string' && (CONTACT_VERIFY_STATUSES as readonly string[]).includes(v);
}

export function isContactVerifyMethod(v: unknown): v is ContactVerifyMethod {
  return typeof v === 'string' && (CONTACT_VERIFY_METHODS as readonly string[]).includes(v);
}

export function normalizeContactFieldKey(v: unknown): ContactFieldKey | null {
  if (typeof v !== 'string') return null;
  const k = v.trim().toLowerCase();
  if (k === 'whatsapp') return 'wa';
  return (CONTACT_FIELD_KEYS as readonly string[]).includes(k) ? (k as ContactFieldKey) : null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function strOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}

/** 单个验证条目归一：兼容旧字符串与旧对象；granted/pending 一律归为未验证。 */
export function normalizeVerifyEntry(raw: unknown, fallbackTime = ''): ContactVerifyEntry {
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    if (s === 'verified' || s === 'valid') {
      return { status: 'valid', method: 'legacy_import', verifiedAt: null, source: '历史数据', note: null, updatedBy: null, time: fallbackTime };
    }
    if (s === 'reachable') {
      return { status: 'reachable', method: 'legacy_import', verifiedAt: null, source: '历史数据', note: null, updatedBy: null, time: fallbackTime };
    }
    if (s === 'invalid') {
      return { status: 'invalid', method: 'legacy_import', verifiedAt: null, source: '历史数据', note: null, updatedBy: null, time: fallbackTime };
    }
    // granted 属于通道许可，不代表联系方式已验证；pending / unverified 同样为未验证
    const note = s === 'granted' ? '原记录 granted 为许可状态，非验证结论' : null;
    return { status: 'unverified', method: 'intake', verifiedAt: null, source: '历史数据', note, updatedBy: null, time: fallbackTime };
  }
  if (isRecord(raw)) {
    const rawStatus = String(raw.status ?? '').toLowerCase();
    const status: ContactVerifyStatus = isContactVerifyStatus(rawStatus)
      ? rawStatus
      : rawStatus === 'verified'
        ? 'valid'
        : 'unverified';
    const method: ContactVerifyMethod = isContactVerifyMethod(raw.method)
      ? raw.method
      : status === 'unverified'
        ? 'intake'
        : 'legacy_import';
    const verifiedAt = status === 'unverified' ? null : strOrNull(raw.verifiedAt);
    const updatedBy = typeof raw.updatedBy === 'number' && Number.isFinite(raw.updatedBy) ? raw.updatedBy : null;
    return {
      status,
      method,
      verifiedAt,
      source: strOrNull(raw.source),
      note: strOrNull(raw.note),
      updatedBy,
      time: strOrNull(raw.time) ?? verifiedAt ?? fallbackTime,
    };
  }
  return { status: 'unverified', method: 'intake', verifiedAt: null, source: null, note: null, updatedBy: null, time: fallbackTime };
}

/** 整份 verify_state jsonb 归一（键统一为 email / phone / wa，旧 whatsapp 键并入 wa）。 */
export function normalizeVerifyState(raw: unknown, fallbackTime = ''): Record<string, ContactVerifyEntry> {
  const out: Record<string, ContactVerifyEntry> = {};
  if (!isRecord(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const fk = normalizeContactFieldKey(k);
    if (!fk) continue;
    // 若 whatsapp 与 wa 同时存在，优先已存在的规范键 wa
    if (k.toLowerCase() === 'whatsapp' && out.wa) continue;
    out[fk] = normalizeVerifyEntry(v, fallbackTime);
  }
  return out;
}

/** 采集入库初始态：只写有值字段，且一律 unverified + intake。 */
export function buildInitialVerifyState(
  input: { email?: string | null; phone?: string | null; whatsapp?: string | null },
  source: string,
  nowIso: string,
): Record<string, ContactVerifyEntry> {
  const out: Record<string, ContactVerifyEntry> = {};
  const base = (): ContactVerifyEntry => ({
    status: 'unverified',
    method: 'intake',
    verifiedAt: null,
    source,
    note: null,
    updatedBy: null,
    time: nowIso,
  });
  if (input.email && input.email.trim()) out.email = base();
  if (input.phone && input.phone.trim()) out.phone = base();
  if (input.whatsapp && input.whatsapp.trim()) out.wa = base();
  return out;
}

/** 单字段更新：保留其他字段既有验证结论，只原子替换目标字段条目。 */
export function mergeVerifyEntry(
  current: unknown,
  fieldKey: ContactFieldKey,
  input: {
    status: ContactVerifyStatus;
    method: ContactVerifyMethod;
    verifiedAt?: string | null;
    source?: string | null;
    note?: string | null;
    updatedBy?: number | null;
  },
  nowIso: string,
): Record<string, ContactVerifyEntry> {
  const next = normalizeVerifyState(current, nowIso);
  next[fieldKey] = {
    status: input.status,
    method: input.method,
    verifiedAt: input.status === 'unverified' ? null : (input.verifiedAt ?? nowIso),
    source: input.source ?? null,
    note: input.note ?? null,
    updatedBy: input.updatedBy ?? null,
    time: nowIso,
  };
  return next;
}

export function fieldValueOf(
  contact: { email?: unknown; phone?: unknown; whatsapp?: unknown },
  fieldKey: ContactFieldKey,
): string | null {
  const col = fieldKey === 'email' ? contact.email : fieldKey === 'phone' ? contact.phone : contact.whatsapp;
  return strOrNull(col);
}

/** 渠道 → 验证字段：直邮看 email、WhatsApp 看 wa、电话看 phone；平台站内信等不纳入联系方式验证门。 */
export function channelToVerifyField(channel: string | null | undefined): ContactFieldKey | null {
  switch (String(channel ?? '').toLowerCase()) {
    case 'email':
      return 'email';
    case 'whatsapp':
      return 'wa';
    case 'phone':
      return 'phone';
    default:
      return null;
  }
}

const READINESS_RANK: Record<ContactVerifyStatus, number> = { unverified: 1, reachable: 2, valid: 3, invalid: 0 };

/**
 * 发送前联系方式验证门判定（与 followup.send 共用）：
 *   - 客户下有任一该通道联系方式非 invalid → 不拦截（取可用候选中最好的状态给提示）；
 *   - 全部已登记该通道联系方式均 invalid → block=true（硬拦截）；
 *   - 未登记该通道联系方式 → 不硬拦，仅提示核对收件地址（与首响/consent 既有门禁分工不混）。
 */
export function evaluateChannelContactVerify(
  channel: string | null | undefined,
  contacts: Array<{ email?: unknown; phone?: unknown; whatsapp?: unknown; verify_state?: unknown }>,
): ContactSendVerifyView {
  const fieldKey = channelToVerifyField(channel);
  if (!fieldKey) return { fieldKey: null, status: null, statusLabel: null, block: false, hint: null };
  const candidates = contacts
    .filter((c) => fieldValueOf(c, fieldKey) !== null)
    .map((c) => {
      const vs = normalizeVerifyState(c.verify_state);
      return vs[fieldKey] ?? normalizeVerifyEntry(null);
    });
  if (candidates.length === 0) {
    return {
      fieldKey,
      status: null,
      statusLabel: null,
      block: false,
      hint: `尚未登记该客户的${CONTACT_FIELD_LABELS[fieldKey]}联系方式验证记录，发送前请核对收件信息`,
    };
  }
  const usable = candidates.filter((e) => e.status !== 'invalid');
  if (usable.length === 0) {
    return {
      fieldKey,
      status: 'invalid',
      statusLabel: CONTACT_VERIFY_STATUS_LABELS.invalid,
      block: true,
      hint: `该客户登记的${CONTACT_FIELD_LABELS[fieldKey]}均已核验失效（如硬退信 / 空号停用），发送前已拦截；请先更新联系方式或在「联系方式验证」中人工核验改判`,
    };
  }
  const best = usable.reduce((a, b) => (READINESS_RANK[b.status] > READINESS_RANK[a.status] ? b : a), usable[0]!);
  return {
    fieldKey,
    status: best.status,
    statusLabel: CONTACT_VERIFY_STATUS_LABELS[best.status],
    block: false,
    hint:
      best.status === 'unverified'
        ? `该通道${CONTACT_FIELD_LABELS[fieldKey]}尚未完成验证（未验证不拦截首响与发送）；若收到硬退信 / 空号反馈，请及时标记为「失效」`
        : null,
  };
}

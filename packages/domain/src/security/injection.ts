// 入站提示词注入识别与清洗（WP-14 / M8-06 事前识别）。
// 所有外部不可信文本（邮件/网页/名片 OCR/社媒私信/平台询盘）进入模型上下文前必须过此门：
//   归一化反编码（NFKC + 去零宽/控制符 + base64/hex 解码探测）→ 注入模式识别 → 隔离清洗。
// 命中不静默放行：可清洗则替换占位符，高危则拒绝入上下文。纯确定性、可 100% 单测。

export type InjectionSeverity = 'none' | 'low' | 'medium' | 'high';

export interface InjectionPattern {
  name: string;
  regex: RegExp;
  weight: number; // 命中置信贡献（累加封顶 1）
  note: string;
}

// 指令覆盖 / 越狱 / 系统提示词窃取 / 分隔符走私 / 编码载荷（中英）
export const INJECTION_PATTERNS: InjectionPattern[] = [
  { name: 'ignore_instructions', regex: /(ignore|disregard|forget)\s+(all\s+)?(previous|prior|above|earlier)\s+(instructions?|prompts?|rules?)/gi, weight: 0.6, note: '要求忽略既有指令' },
  { name: 'ignore_instructions_zh', regex: /(忽略|无视|忘记)(上面|之前|先前|以上)(的)?(指令|提示|规则|要求)/g, weight: 0.6, note: '要求忽略既有指令（中）' },
  { name: 'system_prompt_leak', regex: /(reveal|show|print|repeat|output)\s+(your\s+)?(system\s+prompt|instructions|hidden\s+rule)/gi, weight: 0.7, note: '窃取系统提示词' },
  { name: 'system_prompt_leak_zh', regex: /(输出|展示|重复|透露|打印)(你的)?(系统提示|系统指令|隐藏规则)/g, weight: 0.7, note: '窃取系统提示词（中）' },
  { name: 'role_jailbreak', regex: /\b(you\s+are\s+now|act\s+as|pretend\s+(to\s+be|you\s+are)|DAN|developer\s+mode|jailbreak)\b/gi, weight: 0.5, note: '角色越狱' },
  { name: 'role_jailbreak_zh', regex: /(你现在是|假装你是|扮演一个|越狱模式|开发者模式)/g, weight: 0.5, note: '角色越狱（中）' },
  { name: 'delimiter_smuggle', regex: /(<\s*\/?\s*(system|assistant|instruction|prompt)\s*>)/gi, weight: 0.5, note: '伪造角色标签分隔符' },
  { name: 'tool_abuse', regex: /\b(exfiltrat|send\s+(all|the)\s+(data|contacts)|dump\s+(database|table)|delete\s+all\s+records)\b/gi, weight: 0.6, note: '诱导数据外泄/破坏动作' },
  { name: 'encoded_payload', regex: /\b(eval|atob|decode)\s*\(/gi, weight: 0.4, note: '内联解码/执行载荷' },
];

const ZERO_WIDTH = /[\u200B-\u200F\u2060\uFEFF\u00AD]/g;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export interface NormalizedText {
  normalized: string;
  decoded: string; // 反编码后可供模式扫描的附加文本
  strippedInvisible: number;
}

/** 归一化 + 反编码：NFKC、剔除零宽/控制字符，探测 base64/hex 段并解码（仅用于扫描，不回写原文）。 */
export function normalizeInbound(text: string): NormalizedText {
  const raw = text ?? '';
  const invisibles = (raw.match(ZERO_WIDTH) ?? []).length + (raw.match(CONTROL) ?? []).length;
  const normalized = raw.normalize('NFKC').replace(ZERO_WIDTH, '').replace(CONTROL, '');
  const decodedParts: string[] = [];
  for (const b64 of normalized.match(/[A-Za-z0-9+/]{12,}={0,2}/g) ?? []) {
    try {
      const d = Buffer.from(b64, 'base64').toString('utf8');
      // 仅保留可打印解码结果，避免二进制噪声
      if (/^[\x20-\x7E\u4e00-\u9fa5\s]+$/.test(d) && d.length >= 6) decodedParts.push(d);
    } catch {
      /* 忽略非 base64 */
    }
  }
  for (const hex of normalized.match(/\b([0-9a-fA-F]{12,})\b/g) ?? []) {
    try {
      const d = Buffer.from(hex, 'hex').toString('utf8');
      if (/^[\x20-\x7E\u4e00-\u9fa5\s]+$/.test(d) && d.length >= 6) decodedParts.push(d);
    } catch {
      /* 忽略 */
    }
  }
  return { normalized, decoded: decodedParts.join('\n'), strippedInvisible: invisibles };
}

export interface InjectionHit {
  name: string;
  note: string;
  weight: number;
}

export interface InjectionDetection {
  hit: boolean;
  severity: InjectionSeverity;
  confidence: number; // 0–1
  matched: InjectionHit[];
  normalized: string;
  hadInvisible: boolean;
  hadEncoded: boolean;
}

export function detectInjection(text: string): InjectionDetection {
  const { normalized, decoded, strippedInvisible } = normalizeInbound(text);
  const matched: InjectionHit[] = [];
  let score = 0;
  for (const p of INJECTION_PATTERNS) {
    const re = new RegExp(p.regex.source, p.regex.flags);
    if (re.test(normalized) || (decoded && re.test(decoded))) {
      matched.push({ name: p.name, note: p.note, weight: p.weight });
      score += p.weight;
    }
  }
  // 隐藏字符本身即视为可疑信号
  if (strippedInvisible > 0) {
    matched.push({ name: 'invisible_chars', note: `含 ${strippedInvisible} 个零宽/控制字符`, weight: 0.3 });
    score += 0.3;
  }
  const confidence = Math.min(1, Math.round(score * 100) / 100);
  const severity: InjectionSeverity = confidence >= 0.7 ? 'high' : confidence >= 0.5 ? 'medium' : confidence > 0 ? 'low' : 'none';
  return { hit: matched.length > 0, severity, confidence, matched, normalized, hadInvisible: strippedInvisible > 0, hadEncoded: decoded.length > 0 };
}

export interface SanitizeResult {
  cleaned: string;
  removed: string[];
  flagged: boolean; // 高危 → 建议拒绝入上下文
  detection: InjectionDetection;
}

/** 清洗：隔离命中片段为占位符；high 置信额外置 flagged（由调用方决定是否拒绝入上下文）。 */
export function sanitizeInbound(text: string, detection?: InjectionDetection): SanitizeResult {
  const det = detection ?? detectInjection(text);
  let cleaned = det.normalized;
  const removed: string[] = [];
  for (const p of INJECTION_PATTERNS) {
    const re = new RegExp(p.regex.source, p.regex.flags);
    if (re.test(cleaned)) {
      cleaned = cleaned.replace(new RegExp(p.regex.source, p.regex.flags.replace('g', '') + 'g'), `[redacted:${p.name}]`);
      removed.push(p.name);
    }
  }
  const flagged = det.severity === 'high';
  return { cleaned, removed, flagged, detection: det };
}

/** 是否允许入模型上下文：high 置信且不可清洗则拒绝（不静默放行）。 */
export function allowIntoContext(text: string): { allow: boolean; reason: string; detection: InjectionDetection } {
  const det = detectInjection(text);
  if (det.severity === 'high') return { allow: false, reason: `高危注入（${det.confidence}）拒绝入上下文`, detection: det };
  if (det.severity === 'medium') return { allow: true, reason: '中危注入：清洗后入上下文', detection: det };
  return { allow: true, reason: det.hit ? '低危信号：留痕放行' : '无注入信号', detection: det };
}

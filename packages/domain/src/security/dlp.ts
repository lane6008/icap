// 上下文 / 出口本地 DLP（WP-14 / M8-06 敏感不出域）。
// 三类敏感：客户 PII / 凭据密钥 / 核价成本。进上下文前与网络出口前本地扫描，
//   credential/cost 命中→阻断（除非 internal_only），pii 命中→脱敏替换。纯确定性、可 100% 单测。

export type DlpCategory = 'pii' | 'credential' | 'cost';
export type DlpAction = 'clean' | 'mask' | 'block';

interface DlpRule {
  type: string;
  category: DlpCategory;
  regex: RegExp;
}

export const DLP_RULES: DlpRule[] = [
  // —— PII ——
  { type: 'email', category: 'pii', regex: /[\w.+-]+@[\w-]+\.[\w.-]+/g },
  { type: 'phone_intl', category: 'pii', regex: /\+?\d[\d\s-]{7,15}\d/g },
  { type: 'cn_id_card', category: 'pii', regex: /\b\d{17}[\dXx]\b/g },
  { type: 'uscc', category: 'pii', regex: /\b[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}\b/g }, // 统一社会信用代码
  { type: 'passport', category: 'pii', regex: /\b[EGDSP][A-Z]\d{7}\b/g },
  { type: 'credit_card', category: 'pii', regex: /\b(?:\d[ -]?){13,19}\b/g },
  // —— 凭据 ——
  { type: 'api_key', category: 'credential', regex: /\b(sk|pk|api[_-]?key|access[_-]?token)[_-][A-Za-z0-9]{8,}\b/gi },
  { type: 'bearer', category: 'credential', regex: /\b(bearer|basic)\s+[A-Za-z0-9._-]{12,}/gi },
  { type: 'aws_key', category: 'credential', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { type: 'private_key', category: 'credential', regex: /-----BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY-----/g },
  { type: 'kv_secret', category: 'credential', regex: /\b(password|secret|passwd|token)\s*[=:]\s*\S{6,}/gi },
  // —— 核价成本 ——
  { type: 'cost_field', category: 'cost', regex: /\b(landedCost|purchaseTaxedPrice|rebateAmount|grossMargin|cost_snapshot)\b/gi },
  { type: 'cost_field_zh', category: 'cost', regex: /(到岸成本|采购含税价|退税率|核价|成本快照|毛利率)\s*[:：=]?\s*[-\d.%¥$€£]*/g },
];

export interface DlpFinding {
  type: string;
  category: DlpCategory;
  count: number;
}

export interface DlpScanResult {
  action: DlpAction; // clean | mask | block
  findings: DlpFinding[];
  categories: DlpCategory[];
  credentialHit: boolean;
  costHit: boolean;
  piiHit: boolean;
}

/** 扫描：分类命中统计；有 credential/cost → block，仅 pii → mask，无 → clean。 */
export function scanDlp(text: string, opts?: { categories?: DlpCategory[] }): DlpScanResult {
  const raw = text ?? '';
  const findings: DlpFinding[] = [];
  const cats = new Set<DlpCategory>();
  for (const rule of DLP_RULES) {
    if (opts?.categories && !opts.categories.includes(rule.category)) continue;
    const m = raw.match(new RegExp(rule.regex.source, rule.regex.flags));
    if (m && m.length > 0) {
      findings.push({ type: rule.type, category: rule.category, count: m.length });
      cats.add(rule.category);
    }
  }
  const credentialHit = cats.has('credential');
  const costHit = cats.has('cost');
  const piiHit = cats.has('pii');
  const action: DlpAction = credentialHit || costHit ? 'block' : piiHit ? 'mask' : 'clean';
  return { action, findings, categories: [...cats], credentialHit, costHit, piiHit };
}

/** 脱敏：将命中敏感串替换为占位符（PII 出口前本地脱敏，凭据/成本整段拒发由 block 控制）。 */
export function maskDlp(text: string, categories: DlpCategory[] = ['pii', 'credential', 'cost']): { masked: string; hits: number } {
  const scope = new Set(categories);
  let out = text ?? '';
  let hits = 0;
  for (const rule of DLP_RULES) {
    if (!scope.has(rule.category)) continue;
    const re = new RegExp(rule.regex.source, rule.regex.flags.includes('g') ? rule.regex.flags : rule.regex.flags + 'g');
    out = out.replace(re, () => {
      hits += 1;
      return `[REDACTED:${rule.type}]`;
    });
  }
  return { masked: out, hits };
}

/** 出口门：对外（客户可达）通道凭据/成本一律阻断；PII 需先脱敏。 */
export function gateOutbound(text: string): { allow: boolean; action: DlpAction; reason: string; scan: DlpScanResult } {
  const scan = scanDlp(text);
  if (scan.credentialHit) return { allow: false, action: 'block', reason: '检测到凭据/密钥，禁止出域', scan };
  if (scan.costHit) return { allow: false, action: 'block', reason: '检测到核价成本明细，禁止对外（内部视图须 RBAC 脱敏）', scan };
  if (scan.piiHit) return { allow: true, action: 'mask', reason: '检测到 PII：出口前脱敏后放行', scan };
  return { allow: true, action: 'clean', reason: '无敏感信息', scan };
}

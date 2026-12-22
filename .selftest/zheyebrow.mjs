// eyebrow 装饰英文 → 中文（兼容 CRLF）
import { readFileSync, writeFileSync } from 'node:fs';
const F = 'e:/0-Qoder/0-ICAP/apps/web/src/nav/menu.ts';
const EYEBROW = {
  WORKBENCH: 'M1',
  'WORKBENCH \u00B7 MARKETING': 'M1 \u00B7 今日工作台',
  'WORKBENCH \u00B7 SALES': 'M1 \u00B7 今日工作台',
  'WORKBENCH \u00B7 ADMIN': 'M1 \u00B7 今日工作台',
  TOOLBOX: 'M1 \u00B7 今日工作台',
  INQUIRIES: 'M2',
  'INQUIRY LIST': 'M2 \u00B7 市场询盘',
  'NEW INQUIRY': 'M2 \u00B7 市场询盘',
  'RAW LEDGER': 'M2 \u00B7 市场询盘',
  SOURCES: 'M2 \u00B7 市场询盘',
  CONVERSION: 'M3',
  DILIGENCE: 'M3 \u00B7 销售转化',
  'FOLLOW-UP': 'M3 \u00B7 销售转化',
  QUOTATION: 'M3 \u00B7 销售转化',
  SAMPLE: 'M3 \u00B7 销售转化',
  'WON / LOST': 'M3 \u00B7 销售转化',
  ANALYTICS: 'M4',
  FUNNEL: 'M4 \u00B7 经营看板',
  OPERATIONS: 'M4 \u00B7 经营看板',
  SALES: 'M4 \u00B7 经营看板',
  INSIGHT: 'M4 \u00B7 经营看板',
  'MASTER DATA': 'M5',
  'MARKETING STAFF': 'M5 \u00B7 信息管理',
  'SALES STAFF': 'M5 \u00B7 信息管理',
  CUSTOMERS: 'M5 \u00B7 信息管理',
  'CUSTOMER 360\u00B0': 'M5 \u00B7 信息管理',
  RULES: 'M6',
  COLLECTION: 'M6 \u00B7 规则设置',
  DEDUPLICATION: 'M6 \u00B7 规则设置',
  'DILIGENCE RULES': 'M6 \u00B7 规则设置',
  ASSIGNMENT: 'M6 \u00B7 规则设置',
  'PUBLIC / PRIVATE SEA': 'M6 \u00B7 规则设置',
  'SLA RULES': 'M6 \u00B7 规则设置',
  'SEND PERMISSION': 'M6 \u00B7 规则设置',
  'WORK CALENDAR': 'M6 \u00B7 规则设置',
  KNOWLEDGE: 'M7',
  ENTRIES: 'M7 \u00B7 知识库',
  EVIDENCE: 'M7 \u00B7 知识库',
  'RAG SEARCH': 'M7 \u00B7 知识库',
  MAINTENANCE: 'M7 \u00B7 知识库',
  SYSTEM: 'M9',
  'DATA SOURCES': 'M9 \u00B7 系统设置',
  FERRY: 'M9 \u00B7 系统设置',
  RBAC: 'M9 \u00B7 系统设置',
  'RISK GATE': 'M9 \u00B7 系统设置',
  GUARDRAIL: 'M9 \u00B7 系统设置',
  'DB CHECK': 'M9 \u00B7 系统设置',
  'CROSS-BORDER': 'M9 \u00B7 系统设置',
  ACCOUNT: 'M10',
  LOGIN: 'M10 \u00B7 账户与安全',
  'ROLE REDIRECT': 'M10 \u00B7 账户与安全',
  'WEAK PASSWORD': 'M10 \u00B7 账户与安全',
  RESET: 'M10 \u00B7 账户与安全',
  SESSION: 'M10 \u00B7 账户与安全',
  FEISHU: 'M11',
  'IDENTITY MAP': 'M11 \u00B7 飞书集成',
  OUTBOUND: 'M11 \u00B7 飞书集成',
  'TEMP PASSWORD': 'M11 \u00B7 飞书集成',
  OAUTH: 'M11 \u00B7 飞书集成',
};
let src = readFileSync(F, 'utf8');
let n = 0;
const unmapped = new Set();
src = src.replace(/(eyebrow:\s*)'([^']*)'/g, (all, k, v) => {
  const zh = EYEBROW[v];
  if (!zh) {
    unmapped.add(v);
    return all;
  }
  n++;
  return `${k}'${zh}'`;
});
if (unmapped.size) {
  console.log('UNMAPPED', [...unmapped].join(' | '));
  process.exit(1);
}
writeFileSync(F, src, 'utf8');
console.log('eyebrow ok:', n);

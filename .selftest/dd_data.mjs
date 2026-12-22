// 数据字典辅助数据导出：角色、能力点×角色矩阵、页面清单、表归属模块、取值域中文标签。
// 运行：node .selftest/dd_data.mjs   →  .selftest/dd_aux.json
import { readFileSync, writeFileSync } from 'node:fs';

for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const { ownerPool } = await import('file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js');
const q = async (sql) => (await ownerPool.query(sql)).rows;

// ---- 角色 ----
const roleRows = await q(
  `SELECT r.code, r.name, r.is_system, r.description,
          (SELECT count(*) FROM icap_user_role ur WHERE ur.role_code=r.code) users
     FROM icap_role r ORDER BY r.id`,
);

// ---- 能力点 × 角色 ----
const grantRows = await q(`SELECT role_code, capability, effect, scope FROM icap_role_permission`);
const caps = [...new Set(grantRows.map((g) => g.capability))].sort();
const roleCodes = roleRows.map((r) => r.code);
const capTable = caps.map((c) => {
  const per = {};
  for (const rc of roleCodes) {
    const g = grantRows.filter((x) => x.capability === c && x.role_code === rc);
    per[rc] = g.length === 0 ? '' : g.map((x) => `${x.effect === 'deny' ? '禁' : '允'}:${x.scope}`).join(' + ');
  }
  return { capability: c, ...per };
});

// ---- 页面清单（menu.ts 为唯一事实源）----
const menu = readFileSync(new URL('../apps/web/src/nav/menu.ts', import.meta.url), 'utf8');
// 一级模块：{ key: 'M1', title: '今日工作台', ... }（无 code 字段）
const moduleNames = {};
for (const m of menu.matchAll(/key:\s*'(M\d+)'\s*,\s*title:\s*'([^']+)'/g)) moduleNames[m[1]] = m[2];
// 二级页面：{ key: 'today-marketing', code: 'M1-01', title: '市场工作台', ... }
const leafRe = /key:\s*'([^']+)'\s*,\s*code:\s*'(M\d+-\d+)'\s*,\s*title:\s*'([^']+)'/g;
const leaves = [...menu.matchAll(leafRe)].map((m) => ({ key: m[1], code: m[2], title: m[3], idx: m.index }));
// 三级功能点：{ code: 'M1-01-01', title: '…', status: 'ready' }
const featRe = /code:\s*'(M\d+-\d+-\d+)'\s*,\s*title:\s*'([^']*)'\s*,\s*status:\s*'([^']+)'/g;
const feats = [...menu.matchAll(featRe)].map((m) => ({ code: m[1], title: m[2], status: m[3], idx: m.index }));
const pages = leaves.map((s, k) => {
  const end = k + 1 < leaves.length ? leaves[k + 1].idx : menu.length;
  const list = feats.filter((f) => f.idx > s.idx && f.idx < end);
  return {
    code: s.code,
    title: s.title,
    key: s.key,
    module: s.code.split('-')[0],
    route: `/app/${s.code.split('-')[0]}/${s.key}`,
    features: list.map((f) => f.code).join(' '),
    featureCount: list.length,
    featureList: list,
  };
});

// ---- 物化视图（pg_views 查不到，需按 relkind='m'）----
const mvRows = await q(
  `SELECT c.relname AS name, obj_description(c.oid) AS comment, a.attname AS col, a.attnum AS ord,
          format_type(a.atttypid,a.atttypmod) AS type, col_description(c.oid,a.attnum) AS col_comment
     FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    WHERE n.nspname='public' AND c.relkind='m' ORDER BY c.relname, a.attnum`,
);

// ---- 表 → 归属模块（人工核定）----
const TABLE_MODULE = {
  advisory: 'M4-06',
  agent_audit_event: 'M9-05（横切审计）',
  agent_model_config: 'M9-10',
  agent_policy: 'M9-05 / M6-08',
  agent_review_log: 'M6-09',
  approval_item: 'M6-10',
  approval_node: 'M3-05',
  assign_profile: 'M6-05',
  assign_rule: 'M6-05',
  background_report: 'M3-01 / M3-03',
  collection_source: 'M2-03 / M9-01',
  compliance_gate: 'M9-07',
  compliance_rule: 'M6-01 / M6-04',
  consent_record: 'M3-04',
  contact: 'M5-03',
  customer: 'M5-03',
  data_snapshot: 'M9-05',
  department: 'M5（人事只读）',
  event_delegation: 'M6-10',
  external_bi_dataset: 'M4-07',
  feishu_event: 'M11',
  ferry_task: 'M9-02',
  funnel_event: 'M2-01-05 / M3',
  icap_password_history: 'M10-02',
  icap_password_reset: 'M11-03',
  icap_role: 'M9-03',
  icap_role_permission: 'M9-03',
  icap_role_permission_default: 'M9-03',
  icap_schema_migrations: '横切（元数据）',
  icap_session: 'M9-09',
  icap_setting: 'M9',
  icap_user: 'M5 / M10',
  icap_user_closure: 'M9-03（范围展开）',
  icap_user_role: 'M9-03',
  icap_verify_challenge: 'M9-09',
  inquiry: 'M2-01',
  inquiry_draft: 'M3-04',
  inquiry_raw: 'M2-02',
  knowledge_entry: 'M7-01',
  knowledge_reference: 'M7-03',
  knowledge_verification: 'M7-02',
  outbox_event: '横切（一致性）',
  ownership: 'M3-02',
  person: 'M5（人事只读）',
  pi_countersign_node: 'M3-07',
  pi_record: 'M3-07',
  quotation: 'M3-05',
  quotation_signer: 'M9-11',
  review_queue: 'M1 / M4-06',
  risk_gate_config: 'M6-08',
  rule_change_request: 'M6（规则治理）',
  sample_record: 'M3-06',
  send_exception: 'M6-10（已退役归档）',
  sg_review_staging: 'M6-09',
  work_calendar: 'M6-07',
  workbench_task_config: 'M9-04',
  won_pi_record: 'M3-07',
};

// ---- 取值域中文标签（inquiry 关键列，值取自实库 + 页面 labels）----
const VALUEDOMAINS = [
  ['inquiry.funnel_stage', 'S1..S8 / lost', '漏斗阶段：S1 询盘采集、S2 询盘审核、S3 线索分派、S4 背调、S5 商机跟进、S6 报价、S7 寄样、S8 赢单、lost 丢单（终态）'],
  ['inquiry.funnel_sub_stage', 'S5-1 / S5-2 / S5-3', 'S5 商机跟进子阶段：首响 / 二次跟进 / 三次跟进（仅 S5 承载）'],
  ['inquiry.status', 'active / review / rejected', '询盘处理态：有效 / 待人工复核 / 已拒绝（废单可申诉）'],
  ['inquiry.level', 'A / B / C / D', 'ABCD 分级（五维打分结果，A 最高）'],
  ['inquiry.channel', 'alibaba / card / email / feishu_forward / globalsources / linkedin / manual / mic / website / whatsapp', '来源渠道：国际站 / 展会名片 / 邮件 / 飞书转发 / 环球资源 / LinkedIn / 手动录入 / 中国制造网 / 官网表单 / WhatsApp'],
  ['background_report.review_status', 'pending / escalated / approved / rejected / overridden', '背调人工审核状态：进行中 / 待上级判定 / 确认可开发 / 不可开发 / 人工改判放行'],
  ['background_report.light', 'green / yellow / red', '背调三色判定：可开发 / 存疑 / 红线（红线拦截触达并挂起首响计时）'],
  ['inquiry_draft.kind', 'first_response / followup', '草稿类型：首响 / 跟进'],
  ['inquiry_draft.tier', 'normal / commit', '草稿承诺等级：普通 / 承诺类（后者须主管及以上审定）'],
  ['quotation.status', 'draft / submitted / approved / rejected / superseded', '报价单状态：草稿 / 已提交 / 已批准 / 已驳回 / 被新版取代'],
  ['approval_node.kind', 'supervisor / countersign', '审批节点类型：业务上级审批 / 职能会签'],
  ['ferry_task.status', 'pending / running / success / failed / dead', '摆渡任务状态：待领取 / 执行中 / 成功 / 失败（可重试）/ 死信'],
  ['ferry_task.direction', 'outbound / inbound', '摆渡方向：出境去程 / 进境回程'],
  ['agent_policy.effect', 'allow / ask / deny', 'Agent 动作授权三态：允许 / 转人工 / 禁止（硬规则不可降级）'],
  ['icap_role_permission.effect', 'allow / deny', '权限效果：授予 / 禁止（deny 优先且不可覆盖）'],
  ['icap_role_permission.scope', 'self / team / department / company', '数据范围四档：本人 / 团队 / 部门 / 全公司'],
  ['review_queue.kind', 'filter / dedup / assign / reject_appeal / level_fix / low_confidence_triage / 等', '统一人工处理队列类型（对应 M1 待办与 M4-06 建议）'],
  ['workbench_task_config.category', 'approval / operation', '工作台待办类别：审批 / 操作'],
  ['knowledge_entry.evidence_level', 'verified / supported / anecdotal / unverified', '知识证据等级（仅 verified 可被 AI 引用）'],
  ['compliance_gate.lawful_basis', 'security_assessment / standard_contract / certification', '数据出境法定路径三选一'],
];

const aux = {
  generatedAt: new Date().toISOString(),
  roles: roleRows,
  roleCodes,
  capTable,
  pages,
  moduleNames,
  tableModule: TABLE_MODULE,
  matviews: mvRows,
  valueDomains: VALUEDOMAINS.map(([col, vals, label]) => ({ col, vals, label })),
};
writeFileSync(new URL('./dd_aux.json', import.meta.url), JSON.stringify(aux, null, 1), 'utf8');
console.log(
  `roles=${roleRows.length} caps=${caps.length} pages=${pages.length} modules=${Object.keys(moduleNames).length} features=${feats.length} mv_rows=${mvRows.length}`,
);
await ownerPool.end();

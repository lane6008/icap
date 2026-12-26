// 生成「ICAP 询盘转化 8 级漏斗 · AI × 10 角色（含 signer 会签）」跨职能泳道流程图（SVG 矢量）。
// 版式对齐参考图：横轴 13 条泳道（AI + 10 个系统角色，其中 signer 会签职能按财务/法务/产品三条泳道展示）为「列」，
// 纵轴 S1-S8 + lost 为「行」；编号步骤 + 判断菱形 + 红色反馈回路（回退/驳回/改判/回收/唤醒）构成闭环。
// 内置自检：文字溢出、节点重叠、连线标签碰撞、通道超行，任一命中即 exit=1（不依赖外部校验器）。
const fs = require('fs');
const path = require('path');

const ML = 40, SW = 132, MR = 30;
const HEAD_Y = 112, HEAD_H = 92;
const BODY_Y = HEAD_Y + HEAD_H + 10;
const MIN_ROW = 132;
const SLOT = 13; // 节点与列边界的水平内缩（同时是竖向走线通道带宽度）
const NGAP = 22; // 同列节点垂直间距
const ROW_H = 16; // 走线通道行高
const GUT = 12; // 通道区上下留白
const MAX_ROW = 16; // 单带可用通道行上限（V3.0 为表达 S6/S8 并行分支适度放宽）

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const tw = (s, f) => { let w = 0; for (const ch of String(s)) w += ch.charCodeAt(0) > 255 ? f : f * 0.6; return w; };

// ── 13 条泳道（按流程推进顺序排列）────────────────────────────────
const COLS = [
  { k: 'ai', name: 'AI 智能体', code: 'agent_model_config', who: '12 类业务 Agent · 全自动', tone: 'violet', w: 268 },
  { k: 'ops_specialist', name: '运营专员', code: 'ops_specialist', who: '采集复核 · 改判处理', tone: 'blue', w: 202 },
  { k: 'ops_supervisor', name: '运营主管', code: 'ops_supervisor', who: '改判审核 · 规则变更', tone: 'sky', w: 206 },
  { k: 'marketing_manager', name: '市场经理', code: 'marketing_manager', who: '数据源 · S1-S2 主办', tone: 'indigo', w: 210 },
  { k: 'sales_rep', name: '销售专员', code: 'sales_rep', who: '接手跟进 · 一线执行', tone: 'green', w: 252 },
  { k: 'sales_supervisor', name: '销售主管', code: 'sales_supervisor', who: '审定复核 · 白名单确认', tone: 'emerald', w: 232 },
  { k: 'sales_manager', name: '销售经理', code: 'sales_manager', who: '改派回收 · 大额审批', tone: 'olive', w: 218 },
  { k: 'gm', name: '总经理', code: 'gm', who: '终审 · 赢单确认 · PI 会签', tone: 'amber', w: 210 },
  { k: 'owner', name: '老板 / 股东', code: 'owner', who: '合规终审 · 争议仲裁', tone: 'gold', w: 196 },
  { k: 'system_admin', name: '系统管理员', code: 'system_admin', who: '权限护栏 · 对账运维', tone: 'slate', w: 218 },
  { k: 'finance', name: '财务主管', code: 'signer · finance', who: '会签 · M1-04 工作台', tone: 'teal', w: 212 },
  { k: 'legal', name: '法务主管', code: 'signer · legal', who: '会签 · 红线联判', tone: 'cyan', w: 212 },
  { k: 'product', name: '产品经理', code: 'signer · product', who: '会签 · 非标报价/PI', tone: 'rose', w: 212 },
];
const CI = {}; COLS.forEach((c, i) => { CI[c.k] = i; });

// ── 9 条阶段带（S1-S8 + lost）──────────────────────────────────
const STAGES = [
  { k: 'S1', n: '询盘采集', own: 'AI · 市场线', cap: 'inquiry:ingest', sla: '复核 ≤4 工作小时' },
  { k: 'S2', n: '询盘审核', own: '市场线', cap: 'inquiry:qualify', sla: 'AI 三道关自动' },
  { k: 'S3', n: '线索分派', own: 'AI · 销售线', cap: 'assign:execute', sla: '分派 ≤1 工作小时' },
  { k: 'S4', n: '背调', own: '销售线 · 法务', cap: 'diligence:run', sla: '深调 ≤1 工作日并行' },
  { k: 'S5', n: '商机跟进', own: '销售线', cap: 'draft:send', sla: '首响 A≤4h 其余≤24h' },
  { k: 'S6', n: '报价', own: '销售线 · 会签', cap: 'quotation:create', sla: '备报价 ≤2 工作日' },
  { k: 'S7', n: '寄样', own: '销售线', cap: 'sample:manage', sla: '样品决策 ≤5 工作日' },
  { k: 'S8', n: '赢单', own: '主管/治理层', cap: 'won:confirm', sla: '状态机+凭证门' },
  { k: 'lost', n: '输单 / 再开发', own: '销售线', cap: 'funnel:advance', sla: '终态不可再跃迁' },
];

const TONE = {
  violet: { band: '#f2ebfe', line: '#d9c8f7', label: '#6633cc', border: '#8b5cf6' },
  blue: { band: '#eaf2fc', line: '#c7dcf5', label: '#1a5cb8', border: '#5b95dd' },
  sky: { band: '#e8f4fb', line: '#c3e0f0', label: '#0f6a9c', border: '#4fa3d1' },
  indigo: { band: '#ecedfb', line: '#cdd2f0', label: '#3f4bb0', border: '#7680d6' },
  green: { band: '#e9f7f0', line: '#c2e6d5', label: '#0d7048', border: '#31a06f' },
  emerald: { band: '#e6f5ee', line: '#bfe4d2', label: '#0b6b53', border: '#2f9e78' },
  olive: { band: '#f1f6e6', line: '#dbe7bf', label: '#5c7014', border: '#8fa842' },
  amber: { band: '#fdf6e3', line: '#efdfb4', label: '#8a6a10', border: '#cba32a' },
  gold: { band: '#fbf0da', line: '#ecdcb4', label: '#8a5a10', border: '#c98f2a' },
  slate: { band: '#eef1f5', line: '#d5dbe4', label: '#44506a', border: '#7b8798' },
  teal: { band: '#e6f7f6', line: '#bfe6e2', label: '#0f766e', border: '#2bb5a8' },
  cyan: { band: '#e5f6f9', line: '#bfe4ea', label: '#0e6b7a', border: '#2aa5b8' },
  rose: { band: '#fdeef2', line: '#f6d0da', label: '#be185d', border: '#e0638a' },
};

// ── 节点（kind: step 人工 / ai 自动 / ext 会签（M1-04 本人处置）/ cust 客户侧 / dec 判断 / end 终止）──
const N = [];
const add = (id, st, col, kind, num, t, s = []) => N.push({ id, st, col, kind, num, t, s });

// S1 询盘采集
add('n_cust0', 0, 'ai', 'cust', '010', '客户发来询盘', ['阿里/官网/邮箱/WhatsApp/展会']);
add('n_collect', 0, 'ai', 'ai', '110', '采集 Agent（境外前置区）', ['SG 区过滤噪声欺诈 · 域内查重', 'PII 合规 · 判不了不落库']);
add('n_cdec', 0, 'ai', 'dec', '', '能否自动判定？', ['是 → 入候选池', '否 → 整条舍弃']);
add('n_drop', 0, 'ai', 'end', '115', '整条舍弃', ['不写库 · fail-closed 留痕']);
add('n_review1', 0, 'ops_specialist', 'step', '120', '低置信件人工复核', ['≤4 工作小时', '通过 → S2 / 否则废单']);
add('n_sgrule', 0, 'ops_supervisor', 'step', '130', '境外审核规则变更', ['sg_rule.change 审批+会签', '申请/审核/会签三方分离']);
add('n_health', 0, 'marketing_manager', 'step', '140', '数据源登记 · 采集健康', ['source:health', '手动刷新 collection:retry']);
add('n_ferry', 0, 'system_admin', 'step', '150', '采集 / 摆渡通道运维', ['ferry:manage · 熔断', '异常 escalate_admin']);
// S2 询盘审核
add('n_gate', 1, 'ai', 'ai', '210', '三道关 Agent tripgate', ['置信度 · 查重归一 · 要素完整性', 'ABCD 分级（≥C 级才合格）']);
add('n_gdec', 1, 'ai', 'dec', '', '判定不了？', ['是 → 挂起转人工', '否 → AI 放行']);
add('n_adj', 1, 'ops_specialist', 'step', '220', '人工改判处理', ['inquiry.adjudicate 执行点', '确认改判 / 提交上级']);
add('n_review2', 1, 'ops_supervisor', 'step', '230', '改判上级审核', ['review:approve', '合格 → 入有效询盘库']);
add('n_ledger', 1, 'marketing_manager', 'step', '240', '有效询盘台账', ['inquiry:view · 三道关回显', '废单 / 黑名单维护']);
// S3 线索分派
add('n_handoff', 2, 'marketing_manager', 'step', '360', 'S3 起移交销售线', ['市场线只推进 S1-S2', '越界操作 → 403 拦截']);
add('n_assign', 2, 'ai', 'ai', '310', '分派匹配 Agent', ['规则定向+轮询+负载+AI 兜底', '无人工入口 · 5min 兜底补扫']);
add('n_claim', 2, 'sales_rep', 'step', '320', '私海接手 / 公海认领', ['ownership:claim(self)', '公海保护期不计超时']);
add('n_esc3', 2, 'sales_supervisor', 'step', '330', '分派异常升级', ['escalation.chain', '飞书提醒归属人+主管']);
add('n_reassign', 2, 'sales_manager', 'step', '340', '改派 · 公海回收确认', ['assign:execute', 'sea.recycle_confirm']);
add('n_perm', 2, 'system_admin', 'step', '350', '权限矩阵 · Agent 策略', ['role:edit · agent_policy', 'STAGE_OUT_OF_SCOPE 归属门']);
// S4 背调
add('n_run', 3, 'sales_rep', 'step', '410', '发起背调', ['diligence:run(self)', '快调 ≤60 秒自动出结论']);
add('n_dil', 3, 'ai', 'ai', '420', '背调 Agent diligence', ['绿/黄/红分层结论', '剔除 PII · 报告必须保存']);
add('n_ddec', 3, 'ai', 'dec', '', '命中制裁管制红线？', ['是 → 冻结待审批', '否 → 出报告放行']);
add('n_legal', 3, 'legal', 'ext', '430', '制裁管制法务会签', ['compliance.block_manual', 'M1-04 放行/否决+理由']);
add('n_dreview', 3, 'sales_supervisor', 'step', '440', '背调复核改判', ['diligence.review 执行点', '通过/不通过/红线放行']);
add('n_gmreview', 3, 'gm', 'step', '450', '红线放行终审', ['diligence:review（gm/owner）', '升级链顶端 · 理由必填']);
add('n_ownercomp', 3, 'owner', 'step', '460', '合规争议终审', ['compliance:manage', '销售线显式 deny（防自证）']);
add('n_outgate', 3, 'sales_rep', 'step', '470', '确认可开发（触达门）', ['仅 approved 才允许外发']);
// S5 商机跟进（S5-1 首响 → S5-2 二次跟进 → S5-3 三次跟进，三档子阶段只许相邻推进）
add('n_draft', 4, 'ai', 'ai', '510', '首响 / 跟进草稿 Agent', ['first_response/followup_2/followup_3', '只出草稿不自动发 · 回执不计首响不推档']);
add('n_sladec', 4, 'ai', 'dec', '', '超首响 SLA？', ['是 → 飞书预警+升级链', '否 → 转人工审定']);
add('n_dapprove', 4, 'sales_supervisor', 'step', '520', '草稿人工审定（三档同规）', ['draft.review 100% 强制不可关', '承诺类须主管及以上审定']);
add('n_send', 4, 'sales_rep', 'step', '530', 'S5-1 首响授权发送', ['draft:send · 过触达门与发件授权', '首响 SLA：A 级 ≤4h 其余 ≤24h']);
add('n_fu2', 4, 'sales_rep', 'step', '531', 'S5-2 二次跟进', ['审定后发送 followup_2 · 带新价值点', 'M6 默认 7 工作日 / 预警提前 3 工作日']);
add('n_fu3', 4, 'sales_rep', 'step', '532', 'S5-3 三次跟进', ['审定后发送 followup_3 · 最后一封', 'M6 默认 14 工作日 / 预警提前 7 工作日']);
add('n_cust5', 4, 'sales_rep', 'cust', '535', '客户回复 · 要素确认', ['任一轮回复即可备报价推进', '三次跟进发出本身不自动改档']);
add('n_fill', 4, 'sales_rep', 'step', '540', '补全要素备报价', ['S5→S6 门：已批准报价单', 'S5→S8 门：首响发出+已批报价']);
add('n_guard', 4, 'system_admin', 'step', '550', '护栏 · 风控闸门 · 对账', ['guardrail:edit 护栏规则', 'funnel:reconcile 每日对账']);
add('n_riskgate', 4, 'gm', 'step', '560', '风控闸门阈值变更审批', ['risk_gate.change', '可配 auto_apply / 必审']);
// S6 报价（报价制作审批在 S5 备报价链路上完成；档位阈值实时读 M6-09 quotation.tier；非自决仅 1 个 supervisor 节点）
add('n_create', 5, 'sales_rep', 'step', '610', '新建报价（版本链）', ['quotation:create', '已批准版本不可覆盖']);
add('n_assist', 5, 'ai', 'ai', '620', '报价辅助 + 税则校验', ['要素 / 关税 / 成本链', '阈值读 M6-09 quotation.tier']);
add('n_tier', 5, 'ai', 'dec', '', '审批档位？', ['默认 ≤5% 自决 · 5~10% 主管', '>10%/≥5万$/高风险→gm 档']);
add('n_sup', 5, 'sales_supervisor', 'step', '630', '主管审批节点', ['required_role=sales_supervisor', '须为提交人严格上级']);
add('n_gm', 5, 'gm', 'step', '650', '总经理审批节点', ['required_role=gm 节点', '驳回 → 回草稿重报']);
add('n_fin', 5, 'finance', 'ext', '660', '财务会签（必签）', ['核价 / 退税 / 关税口径', 'M1-04 放行/否决+理由']);
add('n_prod', 5, 'product', 'ext', '670', '产品会签（非标追加）', ['设计方案与成本核算', 'M1-04 放行/否决+理由']);
add('n_qok', 5, 'ai', 'ai', '675', '报价单 approved', ['全部会签通过才终批', '作为 S5→S6 / S8 凭证']);
add('n_legalq', 5, 'legal', 'ext', '680', '税则/禁运人工拦截', ['compliance.block_manual 项', '与常规报价会签相互独立']);
// S7 寄样
add('n_sample', 6, 'sales_rep', 'step', '710', '样品决策与申请', ['≤5 工作日 · sample:manage', '免费 / 收费 / 押金政策']);
add('n_sapprove', 6, 'sales_manager', 'step', '720', '寄样审批 + 样品 PI', ['样品 PI 开立', '物流跟踪 · 凭证归档']);
add('n_sfollow', 6, 'ai', 'ai', '730', '寄样跟进 sample_followup', ['物流节点提醒', '签收后 3/7 工作日催反馈']);
add('n_cust7', 6, 'sales_rep', 'cust', '740', '客户测试样品', ['实测结果决定是否下单']);
add('n_whitelist', 6, 'sales_supervisor', 'step', '750', '回退 / 跳级白名单确认', ['回退仅 S6→S5、S7→S6', '跳级仅 S6→S8、S5→S8']);
add('n_recycle', 6, 'sales_supervisor', 'step', '760', '停滞 >14 工作日回收评估', ['交销售经理确认回收', '回收进公海可再认领']);
// S8 赢单（PI 会签 → PI 生效 → 客户回签 → won:confirm 提交 → submitStageEvent 状态机+凭证门）
add('n_won', 7, 'sales_rep', 'step', '800', 'PI 制作与提审', ['要素不全 400 PI_INCOMPLETE', '实时读 M6-09 pi.countersign']);
add('n_pi_cs_fin', 7, 'finance', 'ext', '811', 'PI/合同会签 · 财务', ['同时生成 pending · 无先后', 'M5-04 指定 · M1-04 处置']);
add('n_pi_cs_legal', 7, 'legal', 'ext', '812', 'PI/合同会签 · 法务', ['同时挂起 · 非串联流转', 'M5-04 指定 · M1-04 处置']);
add('n_pi_cs_prod', 7, 'product', 'ext', '813', 'PI/合同会签 · 产品', ['同时挂起 · 本人处置', '规格与交期口径核对']);
add('n_pi_cs_gm', 7, 'gm', 'ext', '814', 'PI/合同会签 · 总经理', ['直派系统 gm 角色账号', '缺位回落 owner']);
add('n_cust8', 7, 'sales_rep', 'cust', '820', 'PI 生效 → 客户回签', ['全放行或未达门槛/免会签', 'PI 生效≠赢单 · 回签 PI/PO']);
add('n_wgate', 7, 'ai', 'ai', '825', '赢单 Checklist 核对（6 项）', ['PI归档/报价已批/背调自动判', '收款·定金·交期未接源仅提示']);
add('n_wdec', 7, 'ai', 'dec', '', '前进凭证门通过？', ['S7→S8/S6→S8 须已批报价', 'S5→S8 另须首响已发出']);
add('n_confirm', 7, 'sales_supervisor', 'step', '830', '提交赢单确认', ['won:confirm：主管 team', 'gm/owner/admin 公司', '专员 deny · 必传 PI≤5MB']);
add('n_erp', 7, 'gm', 'step', '840', 'S8 归档 · 移交 ERP', ['funnel_event + 只读投影', '定金/收款/生产在 ERP 履约']);
add('n_ownerwon', 7, 'owner', 'step', '850', '治理层确认 · 经营仲裁', ['owner/gm/admin 公司范围', '同受 won:confirm 与凭证门约束']);
add('n_project', 7, 'system_admin', 'step', '860', '事件投影 · 每日对账', ['inquiry.funnel_stage 投影列', '重放修投影不改事件事实']);
add('n_advisory', 7, 'ai', 'ai', '870', '预警建议 advisory · BI', ['建议卡未采纳不产生写动作']);
add('n_adopt', 7, 'gm', 'step', '880', '采纳经营预警', ['advisory:decide', 'M4-06 仅确认知悉']);
// lost 输单 / 再开发
add('n_lost', 8, 'sales_rep', 'step', '910', '标记输单（写 lost 事件）', ['S1~S7 可自动或人工', 'S8 仅限人工手动 · 原因必填']);
add('n_cust9', 8, 'sales_rep', 'cust', '940', '客户选别家 / 项目搁置', ['价格未达一致']);
add('n_lostrev', 8, 'sales_supervisor', 'step', '920', '输单原因复盘与统计', ['带非空 reason 计入赢单率分母', '无独立复核状态字段']);
add('n_lostmgr', 8, 'sales_manager', 'step', '930', '复盘争议 · 主管介入', ['人工跟进复盘结论', '原 lost 单不可改回阶段']);
add('n_wake', 8, 'sales_supervisor', 'step', '950', '再开发 · 新一轮线索', ['新询盘或新线索关联原客户', '同键软删重采 revive 回 S1']);

// ── 连线：ty = flow 主流程 | ai AI产出 | fb 反馈回路（红）| ext 会签流转（放行/否决链）──
const E = [
  { f: 'n_cust0', t: 'n_collect', ty: 'flow' },
  { f: 'n_collect', t: 'n_cdec', ty: 'flow' },
  { f: 'n_cdec', t: 'n_drop', ty: 'fb', lb: '否·舍弃' },
  { f: 'n_cdec', t: 'n_review1', ty: 'ai', lb: '是·低置信转人工' },
  { f: 'n_health', t: 'n_collect', ty: 'flow', lb: '通道保障' },
  { f: 'n_ferry', t: 'n_health', ty: 'flow' },
  { f: 'n_sgrule', t: 'n_gate', ty: 'flow', lb: '规则生效' },
  { f: 'n_review1', t: 'n_gate', ty: 'flow', lb: 'S1→S2' },
  { f: 'n_gate', t: 'n_gdec', ty: 'flow' },
  { f: 'n_gdec', t: 'n_adj', ty: 'fb', lb: '是·挂起转人工' },
  { f: 'n_gdec', t: 'n_ledger', ty: 'ai', lb: '否·AI 放行' },
  { f: 'n_adj', t: 'n_review2', ty: 'fb', lb: '提交上级' },
  { f: 'n_review2', t: 'n_ledger', ty: 'flow', lb: '审核通过' },
  { f: 'n_review1', t: 'n_adj', ty: 'fb', lb: '挂起件' },
  { f: 'n_ledger', t: 'n_handoff', ty: 'flow' },
  { f: 'n_handoff', t: 'n_assign', ty: 'flow', lb: '合格 → 分派' },
  { f: 'n_assign', t: 'n_claim', ty: 'ai', lb: '自动分派' },
  { f: 'n_assign', t: 'n_reassign', ty: 'ai', lb: '无人认领落公海' },
  { f: 'n_reassign', t: 'n_claim', ty: 'fb', lb: '改派/回收后再认领' },
  { f: 'n_esc3', t: 'n_reassign', ty: 'flow', lb: '升级改派' },
  { f: 'n_claim', t: 'n_run', ty: 'flow', lb: '接手 → 背调' },
  { f: 'n_run', t: 'n_dil', ty: 'flow' },
  { f: 'n_dil', t: 'n_ddec', ty: 'flow' },
  { f: 'n_ddec', t: 'n_legal', ty: 'ext', lb: '是·冻结待审批' },
  { f: 'n_ddec', t: 'n_dreview', ty: 'fb', lb: '需人工复核' },
  { f: 'n_ddec', t: 'n_outgate', ty: 'ai', lb: '非红线放行' },
  { f: 'n_legal', t: 'n_dreview', ty: 'ext', lb: '会签结论回写' },
  { f: 'n_dreview', t: 'n_gmreview', ty: 'fb', lb: '提交上级' },
  { f: 'n_gmreview', t: 'n_ownercomp', ty: 'fb', lb: '争议升级' },
  { f: 'n_gmreview', t: 'n_outgate', ty: 'flow', lb: '红线解除' },
  { f: 'n_outgate', t: 'n_draft', ty: 'flow', lb: '确认可开发' },
  { f: 'n_draft', t: 'n_sladec', ty: 'flow' },
  { f: 'n_sladec', t: 'n_dapprove', ty: 'ai', lb: '否·送审' },
  { f: 'n_sladec', t: 'n_esc3', ty: 'fb', lb: '超时预警' },
  { f: 'n_dapprove', t: 'n_send', ty: 'flow', lb: '审定放行' },
  { f: 'n_draft', t: 'n_fu2', ty: 'ai', lb: '二次草稿送审' },
  { f: 'n_draft', t: 'n_fu3', ty: 'ai', lb: '三次草稿送审' },
  { f: 'n_send', t: 'n_fu2', ty: 'flow', lb: '首响发出→S5-2' },
  { f: 'n_fu2', t: 'n_fu3', ty: 'flow', lb: '二次发出→S5-3' },
  { f: 'n_fu3', t: 'n_cust5', ty: 'flow', lb: '任一轮回复' },
  { f: 'n_cust5', t: 'n_fill', ty: 'flow' },
  { f: 'n_fill', t: 'n_create', ty: 'flow', lb: 'S5→S6' },
  { f: 'n_send', t: 'n_outgate', ty: 'fb', lb: '未确认 → 拦截' },
  { f: 'n_create', t: 'n_assist', ty: 'flow' },
  { f: 'n_assist', t: 'n_tier', ty: 'flow' },
  { f: 'n_assist', t: 'n_legalq', ty: 'ext', lb: '税则命中' },
  { f: 'n_tier', t: 'n_sup', ty: 'flow', lb: '主管档' },
  { f: 'n_tier', t: 'n_gm', ty: 'flow', lb: 'gm 档' },
  { f: 'n_tier', t: 'n_fin', ty: 'ai', lb: '自决留痕' },
  { f: 'n_sup', t: 'n_fin', ty: 'ext', lb: '审批通过' },
  { f: 'n_gm', t: 'n_fin', ty: 'ext' },
  { f: 'n_fin', t: 'n_prod', ty: 'ext', lb: '非标加签' },
  { f: 'n_fin', t: 'n_qok', ty: 'ext', lb: '标准品放行' },
  { f: 'n_prod', t: 'n_qok', ty: 'ext', lb: '非标放行' },
  { f: 'n_fin', t: 'n_create', ty: 'fb', lb: '否决 → 回草稿' },
  { f: 'n_prod', t: 'n_create', ty: 'fb', lb: '否决 → 回草稿' },
  { f: 'n_gm', t: 'n_create', ty: 'fb', lb: '驳回 → 回草稿' },
  { f: 'n_legalq', t: 'n_create', ty: 'fb', lb: '拦截 → 改条款' },
  { f: 'n_qok', t: 'n_sample', ty: 'flow', lb: 'S6→S7 寄样' },
  { f: 'n_sample', t: 'n_sapprove', ty: 'flow' },
  { f: 'n_sapprove', t: 'n_sfollow', ty: 'flow', lb: '寄出' },
  { f: 'n_sfollow', t: 'n_cust7', ty: 'ai', lb: '催反馈' },
  { f: 'n_cust7', t: 'n_whitelist', ty: 'flow', lb: '样品结果' },
  { f: 'n_whitelist', t: 'n_create', ty: 'fb', lb: '失败→S7→S6 重报价' },
  { f: 'n_recycle', t: 'n_reassign', ty: 'fb', lb: '停滞 → 回收' },
  { f: 'n_qok', t: 'n_won', ty: 'flow', lb: '免样 S6→S8 备 PI' },
  { f: 'n_whitelist', t: 'n_won', ty: 'flow', lb: '通过备 PI' },
  { f: 'n_won', t: 'n_pi_cs_fin', ty: 'ext', lb: '并行发起四方' },
  { f: 'n_won', t: 'n_pi_cs_legal', ty: 'ext' },
  { f: 'n_won', t: 'n_pi_cs_prod', ty: 'ext' },
  { f: 'n_won', t: 'n_pi_cs_gm', ty: 'ext' },
  { f: 'n_pi_cs_fin', t: 'n_cust8', ty: 'ext', lb: '四方全放行生效' },
  { f: 'n_pi_cs_legal', t: 'n_cust8', ty: 'ext' },
  { f: 'n_pi_cs_prod', t: 'n_cust8', ty: 'ext' },
  { f: 'n_pi_cs_gm', t: 'n_cust8', ty: 'ext' },
  { f: 'n_pi_cs_fin', t: 'n_won', ty: 'fb', lb: '任一否决整单退回' },
  { f: 'n_won', t: 'n_cust8', ty: 'flow', lb: '免会签/未达门槛' },
  { f: 'n_cust8', t: 'n_wgate', ty: 'flow', lb: '回签后核对' },
  { f: 'n_wgate', t: 'n_confirm', ty: 'ai', lb: '核对后提交' },
  { f: 'n_confirm', t: 'n_wdec', ty: 'flow' },
  { f: 'n_wdec', t: 'n_erp', ty: 'flow', lb: '通过→S8' },
  { f: 'n_wdec', t: 'n_create', ty: 'fb', lb: '缺已批报价补报价' },
  { f: 'n_wdec', t: 'n_lost', ty: 'fb', lb: '判输单' },
  { f: 'n_erp', t: 'n_ownerwon', ty: 'flow', lb: '同步' },
  { f: 'n_cust9', t: 'n_lost', ty: 'flow' },
  { f: 'n_lost', t: 'n_lostrev', ty: 'flow', lb: '留痕复盘' },
  { f: 'n_lostrev', t: 'n_lostmgr', ty: 'fb', lb: '争议介入' },
  { f: 'n_lostrev', t: 'n_wake', ty: 'flow', lb: '再开发' },
  { f: 'n_wake', t: 'n_ledger', ty: 'fb', lb: '新线索入漏斗' },
  { f: 'n_advisory', t: 'n_adopt', ty: 'ai', lb: '建议卡' },
];

// ── 红色批注（放在该带空泳道内，不压节点与连线）────────────────────
const NOTES = [
  { band: 0, col: 'finance', lines: ['※ 境外采集前置链路', 'SG 采集 → Agent 审核', '全量摆渡回广州入库'] },
  { band: 1, col: 'system_admin', lines: ['※ 查重归一防撞单', '低置信自动挂起转人工', '人工不再反向发起判定'] },
  { band: 2, col: 'owner', lines: ['※ 升级链 escalation.chain', '专员→主管→经理→gm→owner', '系统异常固定 system_admin'] },
  { band: 3, col: 'marketing_manager', lines: ['※ 红线只提示、不自动放行', '须上级改判 + 法务会签', '深调与首响并行计时不叠加'] },
  { band: 4, col: 'sales_manager', lines: ['※ 首响总时限自有效询盘', '入库起算：A 级 ≤4 工作小时', '其余 ≤24 工作小时'] },
  { band: 4, col: 'ops_specialist', lines: ['※ 子阶段只许相邻推进', '首响→二次→三次 不跳档', '进入 S5 必须带跟进环节'] },
  { band: 5, col: 'ops_specialist', lines: ['※ 报价会签非税务拦截', '财务必签 · 非标加签产品', '指定人取 M5-04 / 台账'] },
  { band: 6, col: 'gm', lines: ['※ 回退 / 跳级是白名单', '回退仅 S6→S5、S7→S6', '跳级仅 S6→S8、S5→S8'] },
  { band: 7, col: 'marketing_manager', lines: ['※ PI 四节点同时 pending', '并行无先后 · 连线为组示意', '任一否决退回其余取消'] },
  { band: 7, col: 'ops_supervisor', lines: ['※ Checklist 仅核对展示', '3 项未接源不阻断提交', '硬闸=能力+PI+凭证门'] },
  { band: 8, col: 'ai', lines: ['※ lost 终态非阶段', '事件链不可再跃迁', '软删同键重采回 S1'] },
];

// ── 布局：先算列与节点几何（与 y 无关），再按目标带通道需求算带高 ────────
let cx = ML + SW;
COLS.forEach((c) => { c.x = cx; c.cx = cx + c.w / 2; cx += c.w; });
const GRID_X = ML + SW;
const GRID_W = COLS.reduce((s, c) => s + c.w, 0);
const W = GRID_X + GRID_W + MR;

const nodeW = (col) => COLS[CI[col]].w - SLOT * 2;
const nodeH = (n) => (n.kind === 'dec' ? 56 + n.s.length * 14 : 40 + n.s.length * 13);

const P = {}; // 几何原型：x / w / h / cx 只依赖列，先于 y 计算
N.forEach((n) => {
  const c = COLS[CI[n.col]];
  const w = nodeW(n.col), h = nodeH(n);
  P[n.id] = { x: c.x + SLOT, w, h, cx: c.x + SLOT + w / 2, col: n.col, band: n.st, n };
});

// 通道分配：跨列 / 回退边的横向段走「目标带上侧通道」，按行贪心排布，行内区间不重叠
const chanRows = {}; // band -> [[x1,x2], ...] 每行已占用的横向区间
function allocRow(band, x1, x2) {
  const a = (chanRows[band] = chanRows[band] || []);
  const lo = Math.min(x1, x2) - 6, hi = Math.max(x1, x2) + 6;
  for (let i = 0; i < a.length; i++) {
    if (a[i].every((iv) => hi < iv[0] || lo > iv[1])) { a[i].push([lo, hi]); return i; }
  }
  a.push([[lo, hi]]);
  return a.length - 1;
}
const PLAN = {};
E.forEach((e) => {
  const A = P[e.f], B = P[e.t];
  if (!A || !B) { PLAN[e.f + '>' + e.t] = null; return; }
  if (A.col === B.col && B.band >= A.band) { PLAN[ek(e)] = { kind: 'v' }; return; }
  const dir = B.cx > A.cx ? 1 : B.cx < A.cx ? -1 : 1;
  const j = Object.keys(PLAN).length;
  const gxA = dir > 0 ? A.x + A.w + 3 + (j * 4) % 8 : A.x - 3 - (j * 4) % 8;
  const gxB = dir > 0 ? B.x - 3 - (j * 5) % 8 : B.x + B.w + 3 + (j * 5) % 8;
  const band = B.band;
  PLAN[ek(e)] = { kind: 'c', dir, gxA, gxB, band, row: allocRow(band, gxA, gxB) };
});
function ek(e) { return e.f + '>' + e.t; }

const byCell = {};
N.forEach((n) => { const k = `${n.st}:${n.col}`; (byCell[k] = byCell[k] || []).push(n); });

STAGES.forEach((st, si) => {
  const rows = (chanRows[si] || []).length;
  st.gut = rows ? GUT * 2 + rows * ROW_H : GUT * 2 + ROW_H;
  let stack = 0;
  COLS.forEach((c) => {
    const arr = byCell[`${si}:${c.k}`] || [];
    if (!arr.length) return;
    let sum = 0;
    arr.forEach((n) => { sum += nodeH(n) + NGAP; });
    stack = Math.max(stack, sum + 6);
  });
  st.h = Math.max(MIN_ROW, st.gut + stack);
});
let ry = BODY_Y;
STAGES.forEach((st) => { st.y = ry; ry += st.h; });
const BODY_END = ry;

const BOX = {};
STAGES.forEach((st, si) => {
  COLS.forEach((c) => {
    let yy = st.y + st.gut;
    (byCell[`${si}:${c.k}`] || []).forEach((n) => {
      const p = P[n.id];
      BOX[n.id] = { x: p.x, y: yy, w: p.w, h: p.h, col: c.k, st: si, cx: p.cx, n };
      yy += p.h + NGAP;
    });
  });
});

const anchor = (b, side) => (side === 't' ? { x: b.cx, y: b.y } : side === 'b' ? { x: b.cx, y: b.y + b.h } : side === 'l' ? { x: b.x, y: b.y + b.h / 2 } : { x: b.x + b.w, y: b.y + b.h / 2 });

function clearV(A, B) {
  const y1 = Math.min(A.y + A.h, B.y + B.h), y2 = Math.max(A.y, B.y);
  return !Object.values(BOX).some((b) => b.col === A.col && b !== A && b !== B && b.y < y2 && b.y + b.h > y1 && b.x === A.x);
}

const WARN = [];
function route(e) {
  const A = BOX[e.f], B = BOX[e.t];
  if (!A || !B) { WARN.push(`边端点缺失：${e.f} → ${e.t}`); return null; }
  const pl = PLAN[ek(e)];
  if (pl && pl.kind === 'v' && clearV(A, B)) {
    const my = (A.y + A.h + B.y) / 2;
    return { pts: [anchor(A, 'b'), anchor(B, 't')], lab: e.lb ? { x: A.cx + 5, y: my + 3.5, a: 'start' } : null };
  }
  if (!pl) { // 同带同列向下被遮挡：绕右侧
    const gx = A.x + A.w + 5;
    const my = (A.y + A.h + B.y) / 2;
    const p1 = anchor(A, 'r'), p2 = anchor(B, 'r');
    return { pts: [p1, { x: gx, y: p1.y }, { x: gx, y: p2.y }, p2], lab: e.lb ? { x: gx + 4, y: my, a: 'start' } : null };
  }
  const ch = STAGES[pl.band].y + GUT + pl.row * ROW_H + ROW_H / 2;
  const p1 = anchor(A, pl.dir > 0 ? 'r' : 'l');
  const p2 = pl.band === A.band ? anchor(B, pl.dir > 0 ? 'l' : 'r') : anchor(B, 't');
  const enterTop = pl.band !== A.band;
  const lx = (pl.gxA + pl.gxB) / 2;
  const pts = [p1, { x: pl.gxA, y: p1.y }, { x: pl.gxA, y: ch }, { x: pl.gxB, y: ch }];
  if (enterTop) pts.push({ x: pl.gxB, y: B.y - 8 }, { x: B.cx, y: B.y - 8 }, { x: B.cx, y: B.y });
  else pts.push({ x: pl.gxB, y: p2.y }, p2);
  return { pts, lab: e.lb ? { x: lx, y: ch - 4, a: 'middle' } : null };
}

// ── 自检 ────────────────────────────────────────────────────────
function selfCheck() {
  Object.values(BOX).forEach((b) => {
    const n = b.n, avail = b.w - 18;
    if (n.kind === 'dec') {
      const center = b.y + b.h / 2;
      const lines = [[n.t, 11.5], ...n.s.map((s) => [s, 8.8])];
      const blockH = lines.length * 14;
      lines.forEach(([s, f], i) => {
        const vc = center - blockH / 2 + i * 14 + 7;
        const avail = b.w * (1 - Math.abs(vc - center) / (b.h / 2)) * 0.95;
        if (tw(s, f) > avail) WARN.push(`菱形文字溢出 ${n.id}「${s}」${tw(s, f).toFixed(0)}>${avail.toFixed(0)}`);
      });
    } else {
      if (tw(n.t, 11.5) > avail) WARN.push(`节点标题溢出 ${n.id}「${n.t}」${tw(n.t, 11.5).toFixed(0)}>${avail.toFixed(0)}`);
      n.s.forEach((s) => { if (tw(s, 9.2) > avail) WARN.push(`节点分行溢出 ${n.id}「${s}」${tw(s, 9.2).toFixed(0)}>${avail.toFixed(0)}`); });
    }
  });
  COLS.forEach((c) => {
    if (tw(c.name, 16) > c.w - 14) WARN.push(`泳道表头溢出「${c.name}」`);
    if (tw(c.who, 9.8) > c.w - 10) WARN.push(`泳道副标溢出「${c.who}」`);
    if ((c.code || '（未标角色）') && tw(c.code || '（未标角色）', 9.6) > c.w - 10) WARN.push(`泳道代码溢出「${c.name}」`);
  });
  const boxes = Object.values(BOX);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.col !== b.col) continue;
    if (a.y < b.y + b.h && b.y < a.y + a.h) WARN.push(`节点重叠 ${a.n.id} / ${b.n.id}`);
  }
  Object.entries(chanRows).forEach(([band, rows]) => {
    if (rows.length > MAX_ROW) WARN.push(`带 ${STAGES[band].k} 通道 ${rows.length} 行 > ${MAX_ROW}`);
  });
  const labs = [];
  E.forEach((e) => { const r = route(e); if (r && r.lab) labs.push({ e, r, w: tw(e.lb, 9.4) }); });
  labs.forEach((L) => {
    const x1 = L.r.lab.a === 'middle' ? L.r.lab.x - L.w / 2 : L.r.lab.x;
    L.bb = { x: x1 - 2, y: L.r.lab.y - 9.5, w: L.w + 4, h: 12.5 };
    boxes.forEach((b) => { if (L.bb.x < b.x + b.w && b.x < L.bb.x + L.bb.w && L.bb.y < b.y + b.h && b.y < L.bb.y + L.bb.h) WARN.push(`标签压节点「${L.e.lb}」${L.e.f}→${L.e.t}`); });
  });
  for (let i = 0; i < labs.length; i++) for (let j = i + 1; j < labs.length; j++) {
    const a = labs[i].bb, b = labs[j].bb;
    if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) WARN.push(`标签互压「${labs[i].e.lb}」×「${labs[j].e.lb}」`);
  }
  NOTES.forEach((nt, ni) => {
    const c = COLS[CI[nt.col]], st = STAGES[nt.band];
    if ((byCell[`${nt.band}:${nt.col}`] || []).length) WARN.push(`批注 ${ni} 所在格非空泳道 ${st.k}/${nt.col}`);
    nt.x = c.x + SLOT + 2;
    nt.y0 = st.y + st.gut + 26;
    nt.lines.forEach((s, i) => {
      if (tw(s, 10.5) > c.w - SLOT * 2 - 4) WARN.push(`批注 ${ni} 行溢出「${s}」`);
      const bb = { x: nt.x - 2, y: nt.y0 + i * 15 - 11, w: tw(s, 10.5) + 4, h: 13 };
      Object.values(BOX).forEach((b) => { if (bb.x < b.x + b.w && b.x < bb.x + bb.w && bb.y < b.y + b.h && b.y < bb.y + bb.h) WARN.push(`批注 ${ni} 压节点 ${b.n.id}`); });
      labs.forEach((L) => { const a = bb, b = L.bb; if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) WARN.push(`批注 ${ni} 压标签「${L.e.lb}」`); });
    });
  });
}
selfCheck();

// ── 绘制 ────────────────────────────────────────────────────────
const svg = [];
const push = (s) => svg.push(s);
let H = BODY_END + 900;
push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Noto Sans SC, PingFang SC, Microsoft YaHei, sans-serif">`);
push(`  <defs>`);
push(`    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbfcfe"/><stop offset="1" stop-color="#f1f4f9"/></linearGradient>`);
push(`    <linearGradient id="aigr" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#efe4ff"/><stop offset="0.5" stop-color="#f9f5ff"/><stop offset="1" stop-color="#e7ddfc"/></linearGradient>`);
push(`    <linearGradient id="spine" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f6fed"/><stop offset="1" stop-color="#7aa5f5"/></linearGradient>`);
push(`    <filter id="sh" x="-8%" y="-24%" width="116%" height="150%"><feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#1a2433" flood-opacity="0.14"/></filter>`);
push(`    <filter id="glow" x="-10%" y="-30%" width="120%" height="160%"><feDropShadow dx="0" dy="3" stdDeviation="4" flood-color="#6d3bd1" flood-opacity="0.26"/></filter>`);
push(`    <marker id="mflow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#3b6fd4"/></marker>`);
push(`    <marker id="mai" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#7c4dcc"/></marker>`);
push(`    <marker id="mfb" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#d64545"/></marker>`);
push(`    <marker id="mext" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#0f766e"/></marker>`);
push(`  </defs>`);
push(`  <rect x="0" y="0" width="${W}" height="${H}" fill="url(#bg)"/>`);

push(`  <text x="${ML}" y="52" font-size="29" font-weight="700" fill="#12203a">ICAP 询盘转化 8 级漏斗 · AI × 10 角色（含 signer 会签） 跨职能泳道流程图</text>`);
push(`  <text x="${ML}" y="82" font-size="13" fill="#5a6779">横轴 13 条泳道 = AI 智能体 + 10 个系统角色（icap_role，signer 按财务主管 / 法务主管 / 产品经理三条职能泳道展示，按流程推进顺序排列）。会签人经 M5-04「其他管理人员」入池登记并开通账号，在 M1-04 工作台直接放行 / 否决；「PI/合同会签」（原 PI 会签与销售合同会签合并）为财务/法务/产品/总经理四方并行（总经理节点直派 gm 角色账号，不经 M5-04 台账）。</text>`);
push(`  <text x="${ML}" y="101" font-size="13" fill="#5a6779">纵轴 = 漏斗阶段 S1-S8 + 输单/再开发（lost 为终态非阶段、不可再跃迁）。funnel_event 唯一事实源 + 只读投影对账重放；跳级/回退/驳回/改判/回收闭环回流，编号 110→950。SOP 表2 前端本地 Mock 演示层不入正式漏斗。</text>`);
push(`  <text x="${W - MR}" y="52" font-size="14" font-weight="700" fill="#8896a9" text-anchor="end">V3.0 · 2026-12-26</text>`);

push(`  <rect x="${ML}" y="${HEAD_Y}" width="${SW - 8}" height="${HEAD_H}" rx="10" fill="#e7ecf4" stroke="#cdd7e6"/>`);
push(`  <text x="${ML + (SW - 8) / 2}" y="${HEAD_Y + 36}" font-size="13.5" font-weight="700" fill="#44506a" text-anchor="middle">漏斗阶段 ↓</text>`);
push(`  <text x="${ML + (SW - 8) / 2}" y="${HEAD_Y + 58}" font-size="11.5" fill="#6b7789" text-anchor="middle">泳道（角色）→</text>`);
push(`  <text x="${ML + (SW - 8) / 2}" y="${HEAD_Y + 78}" font-size="9.6" fill="#8896a9" text-anchor="middle">${esc('ICAP-FLOW-FUNNEL-01')}</text>`);
COLS.forEach((c) => {
  const t = TONE[c.tone];
  push(`  <rect x="${c.x}" y="${HEAD_Y}" width="${c.w}" height="${HEAD_H}" rx="10" fill="${c.k === 'ai' ? 'url(#aigr)' : t.band}" stroke="${t.line}"/>`);
  push(`  <rect x="${c.x}" y="${HEAD_Y}" width="${c.w}" height="6" rx="3" fill="${t.label}"/>`);
  push(`  <text x="${c.cx}" y="${HEAD_Y + 36}" font-size="16" font-weight="700" fill="${t.label}" text-anchor="middle">${esc(c.name)}</text>`);
  push(`  <text x="${c.cx}" y="${HEAD_Y + 56}" font-size="9.6" fill="#78859a" text-anchor="middle">${esc(c.code || '未标角色')}</text>`);
  push(`  <text x="${c.cx}" y="${HEAD_Y + 76}" font-size="9.8" fill="#6b7789" text-anchor="middle">${esc(c.who)}</text>`);
});

COLS.forEach((c) => {
  const t = TONE[c.tone];
  push(`  <rect x="${c.x}" y="${BODY_Y}" width="${c.w}" height="${BODY_END - BODY_Y}" fill="${c.k === 'ai' ? 'url(#aigr)' : t.band}" opacity="${c.k === 'ai' ? 1 : 0.45}"/>`);
  push(`  <line x1="${c.x}" y1="${BODY_Y}" x2="${c.x}" y2="${BODY_END}" stroke="${t.line}" stroke-width="1.1"/>`);
});
push(`  <line x1="${GRID_X + GRID_W}" y1="${BODY_Y}" x2="${GRID_X + GRID_W}" y2="${BODY_END}" stroke="#cdd7e6" stroke-width="1.1"/>`);

STAGES.forEach((st, si) => {
  if (si > 0) push(`  <line x1="${ML}" y1="${st.y}" x2="${GRID_X + GRID_W}" y2="${st.y}" stroke="#cdd7e6" stroke-width="1"/>`);
  const isLost = st.k === 'lost';
  const isWon = st.k === 'S8';
  const x = ML + 6, w = SW - 14, y = st.y + 6, h = st.h - 12, tip = 14;
  push(`  <polygon points="${x},${y} ${x + w},${y} ${x + w},${y + h - tip} ${x + w / 2},${y + h} ${x},${y + h - tip}" fill="${isLost ? '#fdecec' : isWon ? 'url(#spine)' : '#ffffff'}" stroke="${isLost ? '#d64545' : isWon ? '#2f6fed' : '#b9c9e2'}" stroke-width="1.4" filter="url(#sh)"/>`);
  const tcx = x + w / 2;
  const fg = isLost ? '#a12626' : isWon ? '#ffffff' : '#2f6fed';
  const fg2 = isLost ? '#c04b4b' : isWon ? '#e6edff' : '#78859a';
  push(`  <text x="${tcx}" y="${y + 28}" font-size="17" font-weight="700" fill="${fg}" text-anchor="middle">${st.k}</text>`);
  push(`  <text x="${tcx}" y="${y + 50}" font-size="14" font-weight="600" fill="${isLost ? '#a12626' : isWon ? '#ffffff' : '#16202c'}" text-anchor="middle">${esc(st.n)}</text>`);
  push(`  <text x="${tcx}" y="${y + 70}" font-size="10.2" fill="${fg2}" text-anchor="middle">主办 ${esc(st.own)}</text>`);
  push(`  <text x="${tcx}" y="${y + 86}" font-size="9.4" fill="${fg2}" text-anchor="middle">${esc(st.cap)}</text>`);
  push(`  <text x="${tcx}" y="${y + 102}" font-size="9.4" fill="${fg2}" text-anchor="middle">${esc(st.sla)}</text>`);
});

const CHIP = { ai: ['自动', '#7c4dcc'], ext: ['会签', '#0f766e'], cust: ['客户', '#8896a9'], end: ['终止', '#d64545'], start: ['入口', '#1a5cb8'] };
Object.values(BOX).forEach((b) => {
  const n = b.n, t = TONE[COLS[CI[b.col]].tone];
  if (n.kind === 'dec') {
    push(`  <polygon points="${b.cx},${b.y} ${b.x + b.w},${b.y + b.h / 2} ${b.cx},${b.y + b.h} ${b.x},${b.y + b.h / 2}" fill="#fff7ef" stroke="#e07a1f" stroke-width="1.6" filter="url(#sh)"/>`);
    const center = b.y + b.h / 2;
    const lines = [[n.t, 11.5, '#8c4a08', 700], ...n.s.map((s) => [s, 8.8, '#a1610f', 400])];
    const blockH = lines.length * 14;
    lines.forEach(([s, f, cc, fw], i) => push(`  <text x="${b.cx}" y="${center - blockH / 2 + i * 14 + 11}" font-size="${f}" font-weight="${fw}" fill="${cc}" text-anchor="middle">${esc(s)}</text>`));
    return;
  }
  const isAI = n.kind === 'ai', isExt = n.kind === 'ext', isEnd = n.kind === 'end', isCust = n.kind === 'cust';
  const fill = isAI ? '#f6f0ff' : isEnd ? '#fdecec' : isExt ? '#f0fbfa' : isCust ? '#f7f8fa' : '#ffffff';
  const stroke = isAI ? '#8b5cf6' : isEnd ? '#d64545' : isExt ? '#2bb5a8' : isCust ? '#8896a9' : t.border;
  push(`  <rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="9" fill="${fill}" stroke="${stroke}" stroke-width="${isAI ? 1.8 : 1.3}"${isCust || isExt ? ' stroke-dasharray="5 3"' : ''} filter="url(${isAI ? 'glow' : 'sh'})"/>`);
  push(`  <rect x="${b.x + 7}" y="${b.y + 6}" width="28" height="15" rx="5" fill="${isEnd ? '#d64545' : isCust ? '#8896a9' : isExt ? '#0f766e' : t.label}"/>`);
  push(`  <text x="${b.x + 21}" y="${b.y + 17}" font-size="9.6" font-weight="700" fill="#ffffff" text-anchor="middle">${esc(n.num)}</text>`);
  if (CHIP[n.kind]) {
    const [lb, cc] = CHIP[n.kind];
    push(`  <rect x="${b.x + b.w - 40}" y="${b.y + 6}" width="33" height="15" rx="7.5" fill="${cc}"/>`);
    push(`  <text x="${b.x + b.w - 23.5}" y="${b.y + 17}" font-size="9.4" font-weight="700" fill="#ffffff" text-anchor="middle">${lb}</text>`);
  }
  push(`  <text x="${b.x + 9}" y="${b.y + 33}" font-size="11.5" font-weight="700" fill="${isAI ? '#4b2a92' : isEnd ? '#a12626' : isCust ? '#4b5563' : '#17222f'}">${esc(n.t)}</text>`);
  n.s.forEach((sub, i) => push(`  <text x="${b.x + 9}" y="${b.y + 47 + i * 13}" font-size="9.2" fill="${isAI ? '#6a4bb5' : isCust ? '#6b7789' : '#66748a'}">${esc(sub)}</text>`));
});

const STROKE = { flow: ['#3b6fd4', '', 'mflow'], ai: ['#7c4dcc', '6 4', 'mai'], fb: ['#d64545', '7 4', 'mfb'], ext: ['#0f766e', '6 4', 'mext'] };
const drawn = [];
E.forEach((e) => { const r = route(e); if (r) drawn.push({ e, r }); });
drawn.forEach(({ e, r }) => {
  const [c, dash, mk] = STROKE[e.ty];
  push(`  <polyline points="${r.pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}" fill="none" stroke="${c}" stroke-width="${e.ty === 'flow' ? 1.5 : 1.6}"${dash ? ` stroke-dasharray="${dash}"` : ''} marker-end="url(#${mk})"/>`);
});
drawn.forEach(({ e, r }) => {
  if (!r.lab) return;
  // 描边光晕用「先描边副本 + 后实心副本」两层实现：paint-order 属 SVG2，WPS / librsvg / CairoSVG 等
  // 只实现 SVG1.1 的渲染器会先 fill 后 stroke，近白描边会把 9.4px 字形整个吞掉（标签发白）。
  const at = `x="${r.lab.x.toFixed(1)}" y="${r.lab.y.toFixed(1)}" font-size="9.4" text-anchor="${r.lab.a}"`;
  push(`  <text ${at} fill="none" stroke="#f8fafc" stroke-width="3.4" stroke-linejoin="round">${esc(e.lb)}</text>`);
  push(`  <text ${at} fill="${STROKE[e.ty][0]}">${esc(e.lb)}</text>`);
});
NOTES.forEach((nt) => {
  nt.lines.forEach((s, i) => push(`  <text x="${nt.x}" y="${nt.y0 + i * 15}" font-size="10.5" font-weight="700" fill="#b42318" opacity="0.9">${esc(s)}</text>`));
});

// ── 说明面板 ────────────────────────────────────────────────────
const PANEL_Y = BODY_END + 24;
const panelW = (W - ML - MR) / 3 - 18;
const PANELS = [
  { title: '泳道与授权口径（10 角色，含 signer 会签岗）', color: '#1a5cb8', lines: [
    '· 10 个系统角色（icap_role）：owner / gm / system_admin + 市场线 3 + 销售线 3 + signer',
    '· capability 绑 role，PermissionGuard 每请求实时读 icap_role_permission',
    '· 数据范围：scope 四态 self / team / department / company，按 person.class 收紧，deny 优先',
    '· 角色与兼任：身份页表单按主角色单选；后端兼容校验 ≤2 同线更低层级兼任（高层三角色不限线）',
    '· 升级链：专员 → 主管 → 经理 → gm → owner；系统异常固定 system_admin',
    '· M5-04 入池登记即开通/补授 signer 保留主角色；纯 signer（角色集仅 signer）只见 M1-04 / M10 与 countersign 接口',
    '· PI/合同会签：达 minAmountUsd 门槛一次并行生成 4 节点，全放行 PI 生效、任一否决整单退回；停用/未达门槛直生效',
    '· 会话双超时：空闲缺省 15 分钟（M9-09 可配 10–60 分钟，实库当前 60）+ 绝对 12 小时',
    '· M6-09 审批会签规则：内置执行点 22 项（未删共 25 行含 3 条未绑执行点项），行内启停 / 详情 / 人员指定 / 委托',
  ] },
  { title: '八级漏斗闭环纪律（四条 + 白名单）', color: '#b42318', lines: [
    '· 阶段不能手改：funnel_event 事件链唯一事实源，inquiry.funnel_stage 为只读投影（对账重放修投影不改事件）',
    '· 跳级白名单：仅 S6→S8 与 S5→S8；回退仅 S6→S5（落 S5-3）与 S7→S6；退单仅 S4~S7→S3',
    '· 前进凭证门 stage-gate：S4→S5 背调放行+首响；S5→S6 已批报价；S6→S7 寄样；S6/S7→S8 已批报价；S5→S8 首响+已批报价',
    '· 赢单提交 POST /won/confirm：须 won:confirm + 必传 PI≤5MB 归档 + reason + 状态机/stage-gate（不硬编码 strict-superior）',
    '· 6 项 Checklist：PI归档/报价已批/背调自动判，收款/定金/交期 3 项未接源恒 false；弹窗面板仅核对展示不阻断提交',
    '· 报价档位阈值读 M6-09 quotation.tier（默认 5%/10%/USD50k/高风险/含税升档），停用按自决留痕但仍须会签终批',
    '· 输单统计：存在 to_stage=lost 且 reason 非空白事件即计赢单率分母；输单后走新询盘/新线索关联原客户再开发',
    '· revive 事件真值：仅已软删询盘同 channel+external_ref 重采时清软删回 S1，不是输单复活回原阶段',
  ] },
  { title: 'AI 作用 · 人机边界 · 飞书提醒面', color: '#6633cc', lines: [
    '· S1 采集：过滤/识别/查重/PII 合规，判不了整条舍弃（fail-closed），不静默入库',
    '· S2 审核：三道关自动判定；判不了自动挂起转人工，人工不再反向发起判定',
    '· S3 分派：按业务画像 100% 自动匹配，无人工入口，5 分钟兜底补扫',
    '· S4 背调：绿/黄/红分层；红线只提示不自动放行，须上级改判 + 法务会签',
    '· S5 三档子阶段：S5-1 首响 → S5-2 二次 → S5-3 三次只许相邻推进；首响/二次发出自动提事件改档，三次不改档',
    '· S6 报价：辅助要素/关税/成本链；非自决仅 1 个 supervisor 节点（主管或 gm）；税则禁运走独立 block_manual 项',
    '· S8 赢单：报价获批 → PI 四方并行会签 → 客户回签 → won:confirm 提交 → 服务端凭证门推进 S8；建议卡未采纳不写库',
    '· 凡审核 / 审批 / 会签 / 超时 / 红线冻结，一律飞书提醒当事人（会签改为提示登录 M1-04 处理）；自动动作全写 agent_audit_event（trace_id 留痕）',
  ] },
];
PANELS.forEach((p, i) => {
  const x = ML + i * (panelW + 27);
  const h = 58 + p.lines.length * 23;
  push(`  <rect x="${x}" y="${PANEL_Y}" width="${panelW}" height="${h}" rx="14" fill="#ffffff" stroke="#dbe2ec" stroke-width="1.3" filter="url(#sh)"/>`);
  push(`  <rect x="${x}" y="${PANEL_Y}" width="6" height="${h}" rx="3" fill="${p.color}"/>`);
  push(`  <text x="${x + 22}" y="${PANEL_Y + 34}" font-size="15.5" font-weight="700" fill="${p.color}">${esc(p.title)}</text>`);
  p.lines.forEach((ln, j) => {
    if (tw(ln, 11.6) > panelW - 40) WARN.push(`面板行溢出「${ln.slice(0, 12)}…」${tw(ln, 11.6).toFixed(0)}>${(panelW - 40).toFixed(0)}`);
    push(`  <text x="${x + 22}" y="${PANEL_Y + 60 + j * 23}" font-size="11.6" fill="#2c3646">${esc(ln)}</text>`);
  });
});
const PANEL_H = 58 + Math.max(...PANELS.map((p) => p.lines.length)) * 23;

const LEG_Y = PANEL_Y + PANEL_H + 24;
push(`  <rect x="${ML}" y="${LEG_Y}" width="${W - ML - MR}" height="112" rx="14" fill="#ffffff" stroke="#dbe2ec" stroke-width="1.2" filter="url(#sh)"/>`);
push(`  <text x="${ML + 24}" y="${LEG_Y + 34}" font-size="15.5" font-weight="700" fill="#12203a">图例</text>`);
const LEG = [
  { c: '#5b95dd', f: '#ffffff', t: '人工步骤（编号 + 角色/能力点）', k: 'r' },
  { c: '#8b5cf6', f: '#f6f0ff', t: 'AI 自动步骤（光晕 +「自动」）', k: 'r' },
  { c: '#2bb5a8', f: '#f0fbfa', t: '会签步骤（M1-04 本人处置）', k: 'r' },
  { c: '#e07a1f', f: '#fff7ef', t: '判断菱形（分支语义内置）', k: 'd' },
  { c: '#8896a9', f: '#f7f8fa', t: '客户侧动作（虚线，非泳道角色）', k: 'r' },
  { c: '#d64545', f: '#fdecec', t: '终止 / 拦截节点', k: 'r' },
];
LEG.forEach((g, i) => {
  const x = ML + 96 + i * 340;
  if (g.k === 'r') push(`  <rect x="${x}" y="${LEG_Y + 16}" width="30" height="20" rx="6" fill="${g.f}" stroke="${g.c}" stroke-width="1.6"${i === 4 ? ' stroke-dasharray="5 3"' : ''}/>`);
  else push(`  <polygon points="${x + 15},${LEG_Y + 16} ${x + 30},${LEG_Y + 26} ${x + 15},${LEG_Y + 36} ${x},${LEG_Y + 26}" fill="${g.f}" stroke="${g.c}" stroke-width="1.6"/>`);
  push(`  <text x="${x + 38}" y="${LEG_Y + 31}" font-size="11.8" fill="#2c3646">${esc(g.t)}</text>`);
});
const LEG2 = [
  { c: '#3b6fd4', d: '', t: '主流程（阶段推进 S1→S8）' },
  { c: '#7c4dcc', d: '6 4', t: 'AI 产出 → 人工处理' },
  { c: '#d64545', d: '7 4', t: '反馈回路（回退/驳回/改判/回收/唤醒/拦截）' },
  { c: '#0f766e', d: '6 4', t: '会签流转链（进入会签 → 放行 / 否决）' },
];
LEG2.forEach((g, i) => {
  const x = ML + 96 + i * 520;
  push(`  <line x1="${x}" y1="${LEG_Y + 66}" x2="${x + 34}" y2="${LEG_Y + 66}" stroke="${g.c}" stroke-width="1.9"${g.d ? ` stroke-dasharray="${g.d}"` : ''}/>`);
  push(`  <text x="${x + 42}" y="${LEG_Y + 70}" font-size="11.8" fill="#2c3646">${esc(g.t)}</text>`);
});
push(`  <text x="${W - MR - 16}" y="${LEG_Y + 98}" font-size="11" fill="#78859a" text-anchor="end">口径来源：packages/domain/src/{funnel/(state-machine,stage-gate,status), quotation/approval.ts, toolbox/toolbox.ts, identity/(roles.ts,session-timeout.ts)} · apps/icap-api/src/{won/(won.service.ts,pi-form.service.ts), funnel/funnel.service.ts, quotation/quotation.service.ts} · live icap_role_permission · approval_item · won_pi_record</text>`);

const TOTAL_H = LEG_Y + 112 + 30;
push(`</svg>`);
let out = svg.join('\n');
out = out.replace(`height="${H}" viewBox="0 0 ${W} ${H}"`, `height="${TOTAL_H}" viewBox="0 0 ${W} ${TOTAL_H}"`);
out = out.replace(`<rect x="0" y="0" width="${W}" height="${H}"`, `<rect x="0" y="0" width="${W}" height="${TOTAL_H}"`);
fs.writeFileSync(path.join(__dirname, 'diagram.svg'), out, 'utf8');
fs.writeFileSync(path.join(__dirname, 'diagram.check.txt'), (WARN.length ? [...new Set(WARN)].join('\n') : 'warnings=0') + `\nlanes=${COLS.length} bands=${STAGES.length} nodes=${N.length} edges=${E.length}\n通道行数：` + STAGES.map((s, i) => `${s.k}=${(chanRows[i] || []).length}`).join(' ') + '\n', 'utf8');

const uniq = [...new Set(WARN)];
if (uniq.length) { console.log(`WARN ${uniq.length}（详见 diagram.check.txt）`); process.exit(1); }
console.log(`OK W=${W} H=${TOTAL_H} nodes=${N.length} edges=${E.length} labels=${E.filter((x) => x.lb).length} warnings=0`);

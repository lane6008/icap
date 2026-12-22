// 生成「ICAP 询盘漏斗 S1-S8 × 部门角色 × AI × 外部会签」详细泳道流程图（SVG 矢量）。
// 版式对齐参考图：部门/角色为「列」（竖向泳道，顶部表头），S1-S8 为「行」（横向带，左侧标签），流程自上而下。
// 含编号步骤、判断菱形、红色反馈回路（回退/驳回/转人工/异常/复活）、外部会签飞书链路。
const fs = require('fs');
const path = require('path');

const ML = 40, SW = 118, MR = 30;
const HEAD_Y = 108, HEAD_H = 84;
const BODY_Y = HEAD_Y + HEAD_H + 8;
const MIN_ROW = 96;
const GAP = 11; // 列间半隙

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const tw = (s, fs) => { let w = 0; for (const ch of String(s)) w += ch.charCodeAt(0) > 255 ? fs : fs * 0.6; return w; };

const COLS = [
  { k: 'cust', name: '客户 / 渠道', who: '询盘来源（外部）', tone: 'gray', w: 172 },
  { k: 'ai', name: 'AI 智能体', who: '12 类业务 Agent · 自动', tone: 'violet', w: 300 },
  { k: 'mkt', name: '市场部', who: 'marketing_manager / ops_supervisor / ops_specialist', tone: 'blue', w: 276 },
  { k: 'sal', name: '销售部', who: 'sales_manager / sales_supervisor / sales_rep', tone: 'green', w: 300 },
  { k: 'mgmt', name: '管理层', who: 'gm / owner', tone: 'amber', w: 250 },
  { k: 'fin', name: '财务（外部会签）', who: '财务主管 · 飞书账号通知/反馈', tone: 'teal', w: 216 },
  { k: 'prod', name: '产品部（外部会签）', who: '产品部经理 / 产品经理 · 飞书', tone: 'rose', w: 216 },
  { k: 'ops', name: '系统管理员', who: 'system_admin', tone: 'slate', w: 250 },
];
const CI = {}; COLS.forEach((c, i) => { CI[c.k] = i; });

const STAGES = [
  { k: 'S1', n: '询盘采集', own: '市场部', cap: 'inquiry:ingest' },
  { k: 'S2', n: '询盘审核', own: '市场部', cap: 'inquiry:qualify' },
  { k: 'S3', n: '线索分派', own: '销售部', cap: 'assign:execute' },
  { k: 'S4', n: '背调', own: '销售部', cap: 'diligence:run' },
  { k: 'S5', n: '商机跟进', own: '销售部', cap: 'draft:send' },
  { k: 'S6', n: '报价', own: '销售部', cap: 'quotation:create' },
  { k: 'S7', n: '寄样', own: '销售部', cap: 'sample:manage' },
  { k: 'S8', n: '赢单', own: '上级确认', cap: 'won:confirm' },
];

const TONE = {
  gray: { band: '#f3f4f6', line: '#d9dce2', label: '#4b5563', node: '#ffffff', border: '#9aa3b0' },
  blue: { band: '#eaf2fc', line: '#c7dcf5', label: '#1a5cb8', node: '#ffffff', border: '#5b95dd' },
  violet: { band: '#f2ebfe', line: '#d9c8f7', label: '#6633cc', node: '#faf6ff', border: '#8b5cf6' },
  green: { band: '#e9f7f0', line: '#c2e6d5', label: '#0d7048', node: '#ffffff', border: '#31a06f' },
  amber: { band: '#fdf6e3', line: '#efdfb4', label: '#8a6a10', node: '#fffdf6', border: '#cba32a' },
  teal: { band: '#e6f7f6', line: '#bfe6e2', label: '#0f766e', node: '#ffffff', border: '#2bb5a8' },
  rose: { band: '#fdeef2', line: '#f6d0da', label: '#be185d', node: '#ffffff', border: '#e0638a' },
  slate: { band: '#eef1f5', line: '#d5dbe4', label: '#44506a', node: '#ffffff', border: '#7b8798' },
};

// 节点：id, st, col, kind, num, title, subs
const N = [];
const add = (id, st, col, kind, num, t, s = []) => N.push({ id, st, col, kind, num, t, s });

// S1
add('n_src', 0, 'cust', 'start', '', '询盘来源', ['邮箱/LinkedIn/WhatsApp', '官网/展会/飞书转发']);
add('n_collect', 0, 'ai', 'ai', '110', '采集 Agent（SG 前置区）', ['过滤·识别·域内查重·PII 合规']);
add('n_cdec', 0, 'ai', 'dec', '', '能否判定？', ['是 → 入库 / 否 → 整条舍弃']);
add('n_drop', 0, 'ai', 'end', '', '整条舍弃', ['fail-closed']);
add('n_health', 0, 'mkt', 'step', '120', '数据源登记 · 采集健康', ['source:health 经理/主管']);
add('n_retry', 0, 'mkt', 'step', '130', '手动刷新采集', ['collection:retry 经理/主管/专员']);
add('n_ferry', 0, 'ops', 'step', '140', '采集 / 摆渡通道运维', ['ferry:manage·circuit_breaker', '异常 escalate_admin']);
add('n_esc1', 0, 'mgmt', 'step', '150', '升级链顶端 · 合规终审', ['compliance:manage（销售线 deny）', 'rule:approve·countersign:decide']);
// S2
add('n_gate', 1, 'ai', 'ai', '210', '三道关 Agent tripgate', ['置信度 · 查重 · 要素完整性']);
add('n_gdec', 1, 'ai', 'dec', '', '判定不了？', ['是 → 自动转人工 / 否 → AI 判定放行']);
add('n_adj', 1, 'mkt', 'step', '220', '人工改判', ['inquiry:qualify 市场线全授', '确认改判 / 提交上级审核']);
add('n_ledger', 1, 'mkt', 'step', '230', '有效询盘台账', ['inquiry:view · 三道关回显']);
add('n_review2', 1, 'mgmt', 'step', '240', '上级审核', ['review:approve 运营主管']);
// S3
add('n_assign', 2, 'ai', 'ai', '310', '分派匹配 Agent', ['区域/产品线/语言/资深级/负载', '无人工入口 + 5min 兜底补扫']);
add('n_claim', 2, 'sal', 'step', '320', '认领公海', ['ownership:claim 专员(self)']);
add('n_reassign', 2, 'sal', 'step', '330', '改派 · 回收', ['assign:execute 经理/主管']);
add('n_handoff', 2, 'mkt', 'step', '340', 'S3 起移交销售部', ['市场线只推进 S1-S2']);
add('n_scope', 2, 'mkt', 'dec', '', '阶段归属门', ['市场线越界 → 403 拦截']);
add('n_403', 2, 'mkt', 'end', '', '403 拦截', ['STAGE_OUT_OF_SCOPE']);
add('n_perm', 2, 'ops', 'step', '350', '权限矩阵 · Agent 配置', ['role:edit·setting:edit·agent_policy']);
// S4
add('n_run', 3, 'sal', 'step', '410', '发起背调', ['diligence:run 专员(self)']);
add('n_dil', 3, 'ai', 'ai', '420', '背调 Agent diligence', ['取证 + Gemini · 绿/黄/红分层', '剔除 PII · 报告必须保存']);
add('n_ddec', 3, 'ai', 'dec', '', '红线？', ['是 → 冻结+挂起转人工 / 否 → 放行']);
add('n_dreview', 3, 'sal', 'step', '430', '改判（主管+）', ['diligence:review · 理由必填', '通过/不通过/提交上级/红线放行']);
add('n_mgmtreview', 3, 'mgmt', 'step', '440', '背调复核改判', ['diligence:review gm/owner']);
add('n_outgate', 3, 'sal', 'dec', '', '触达门', ['仅 approved 放行 / 否则拦截']);
// S5
add('n_draft', 4, 'ai', 'ai', '510', '草稿 Agent first_followup', ['首响/多轮跟进 · 谈判助手', '只出草稿']);
add('n_dapprove', 4, 'sal', 'step', '520', '草稿审定', ['draft:approve 主管(team)', '承诺类须主管及以上']);
add('n_block', 4, 'sal', 'dec', '', '发信前硬拦', ['放行 → 发信 / 否则 OUTREACH_BLOCKED']);
add('n_send', 4, 'sal', 'step', '530', '发信', ['draft:send 专员(self)·归属/白名单', '通道合规 consent']);
add('n_guard', 4, 'ops', 'step', '540', '护栏 · 风险闸门 · 对账', ['guardrail:edit·risk_gate:edit', 'funnel:reconcile·snapshot:rollback']);
// S6
add('n_create', 5, 'sal', 'step', '610', '新建报价', ['quotation:create · 要素/成本链']);
add('n_assist', 5, 'ai', 'ai', '620', '报价辅助', ['要素/关税/成本链', '关税命中 → block_manual']);
add('n_submit', 5, 'sal', 'step', '630', '提交送审', ['quotation:submit']);
add('n_tier', 5, 'sal', 'dec', '', '审批档位？', ['≤5%自决 / 5-10%主管', '>10%·≥50k·高风险→经理+gm']);
add('n_sup', 5, 'sal', 'step', '640', '主管审批', ['supervisor 档 · 严格上级']);
add('n_gm', 5, 'mgmt', 'step', '650', '经理 + gm 终审', ['quotation:approve']);
add('n_fin', 5, 'fin', 'ext', '660', '财务会签（必签）', ['核价/退税/关税口径', '飞书私信 → 同意/否决+理由']);
add('n_prod', 5, 'prod', 'ext', '670', '产品会签（非标追加）', ['评估设计方案与核算成本', '飞书私信 → 同意/否决+理由']);
add('n_proxy', 5, 'ops', 'step', '680', '代录外部会签结论', ['gm/owner/system_admin 依飞书回录']);
// S7
add('n_sample', 6, 'sal', 'step', '710', '寄样登记 + 物流凭证', ['sample:manage 销售线三级']);
add('n_sfollow', 6, 'ai', 'ai', '720', '寄样跟进 sample_followup', ['节点提醒与跟进文案']);
add('n_sdoc', 6, 'sal', 'dec', '', '寄样凭证门', ['凭证齐 → S8 / 缺 → 补']);
add('n_audit', 6, 'ops', 'step', '730', '审计留痕与导出', ['audit:view / audit:export', 'agent_audit_event trace_id']);
// S8
add('n_won', 7, 'sal', 'step', '810', '标记赢单', ['赢单表单必传 PI / 合同凭证']);
add('n_wgate', 7, 'sal', 'dec', '', '赢单 6 项门禁？', ['全通过 → 确认赢单 / 缺项 → 回退']);
add('n_confirm', 7, 'mgmt', 'step', '820', '确认赢单', ['won:confirm（销售专员 deny）']);
add('n_done', 7, 'mgmt', 'end', '', '赢单归档', ['漏斗 S8 收口']);
add('n_lost', 7, 'sal', 'step', '830', '丢单唤醒 / 复活', ['丢单只允许人工标记，自动一律拒']);
add('n_advisory', 7, 'ai', 'ai', '840', '预警建议 advisory · BI', ['建议卡未采纳不产生写动作']);
add('n_adopt', 7, 'mgmt', 'step', '850', '采纳经营预警', ['advisory:decide · M4-06 仅确认知悉']);

// 边：f→t，ty=flow|ai|fb|ext，lb=标签
const E = [
  { f: 'n_src', t: 'n_collect', ty: 'flow' },
  { f: 'n_collect', t: 'n_cdec', ty: 'flow' },
  { f: 'n_cdec', t: 'n_health', ty: 'ai', lb: '是·入库' },
  { f: 'n_cdec', t: 'n_drop', ty: 'fb', lb: '否' },
  { f: 'n_health', t: 'n_retry', ty: 'flow' },
  { f: 'n_ferry', t: 'n_collect', ty: 'flow', lb: '通道保障' },
  { f: 'n_gate', t: 'n_gdec', ty: 'flow' },
  { f: 'n_gdec', t: 'n_adj', ty: 'fb', lb: '是·自动转人工' },
  { f: 'n_gdec', t: 'n_ledger', ty: 'ai', lb: '否·AI 判定放行' },
  { f: 'n_adj', t: 'n_ledger', ty: 'flow', lb: '确认改判' },
  { f: 'n_adj', t: 'n_review2', ty: 'fb', lb: '提交上级' },
  { f: 'n_ledger', t: 'n_assign', ty: 'flow', lb: '合格 → 分派' },
  { f: 'n_assign', t: 'n_claim', ty: 'ai', lb: '自动分派' },
  { f: 'n_claim', t: 'n_reassign', ty: 'flow' },
  { f: 'n_handoff', t: 'n_scope', ty: 'flow' },
  { f: 'n_scope', t: 'n_403', ty: 'fb', lb: '越界' },
  { f: 'n_reassign', t: 'n_run', ty: 'flow' },
  { f: 'n_run', t: 'n_dil', ty: 'flow', lb: '触发' },
  { f: 'n_dil', t: 'n_ddec', ty: 'flow' },
  { f: 'n_ddec', t: 'n_dreview', ty: 'fb', lb: '红线/需人工' },
  { f: 'n_ddec', t: 'n_outgate', ty: 'ai', lb: '非红线' },
  { f: 'n_dreview', t: 'n_mgmtreview', ty: 'fb', lb: '提交上级' },
  { f: 'n_outgate', t: 'n_draft', ty: 'flow', lb: 'approved 放行' },
  { f: 'n_draft', t: 'n_dapprove', ty: 'ai', lb: '草稿' },
  { f: 'n_dapprove', t: 'n_block', ty: 'flow' },
  { f: 'n_block', t: 'n_send', ty: 'flow', lb: '放行' },
  { f: 'n_block', t: 'n_outgate', ty: 'fb', lb: '未确认可开发 → 回退' },
  { f: 'n_send', t: 'n_create', ty: 'flow' },
  { f: 'n_create', t: 'n_assist', ty: 'flow', lb: '触发' },
  { f: 'n_assist', t: 'n_submit', ty: 'ai' },
  { f: 'n_submit', t: 'n_tier', ty: 'flow' },
  { f: 'n_tier', t: 'n_sup', ty: 'flow', lb: '主管档' },
  { f: 'n_tier', t: 'n_gm', ty: 'flow', lb: '经理+gm 档' },
  { f: 'n_sup', t: 'n_fin', ty: 'ext', lb: '进入会签' },
  { f: 'n_gm', t: 'n_fin', ty: 'ext', lb: '进入会签' },
  { f: 'n_fin', t: 'n_prod', ty: 'ext', lb: '非标追加' },
  { f: 'n_prod', t: 'n_proxy', ty: 'ext', lb: '飞书回复 → 代录' },
  { f: 'n_fin', t: 'n_create', ty: 'fb', lb: '否决 → 回草稿' },
  { f: 'n_prod', t: 'n_create', ty: 'fb', lb: '否决 → 回草稿' },
  { f: 'n_gm', t: 'n_create', ty: 'fb', lb: '驳回 → 回草稿' },
  { f: 'n_proxy', t: 'n_sample', ty: 'flow', lb: '全放行 → approved' },
  { f: 'n_sample', t: 'n_sdoc', ty: 'flow' },
  { f: 'n_sfollow', t: 'n_sample', ty: 'ai', lb: '提醒' },
  { f: 'n_sdoc', t: 'n_won', ty: 'flow', lb: '凭证齐 → S8' },
  { f: 'n_won', t: 'n_wgate', ty: 'flow' },
  { f: 'n_wgate', t: 'n_confirm', ty: 'flow', lb: '6 项全通过' },
  { f: 'n_wgate', t: 'n_won', ty: 'fb', lb: '缺项 → 回退补凭证' },
  { f: 'n_wgate', t: 'n_lost', ty: 'flow', lb: '判丢单' },
  { f: 'n_lost', t: 'n_won', ty: 'fb', lb: '复活' },
  { f: 'n_confirm', t: 'n_done', ty: 'flow' },
  { f: 'n_advisory', t: 'n_adopt', ty: 'ai', lb: '建议卡' },
];

// ── 布局 ────────────────────────────────────────────────────────
let cx = ML + SW;
COLS.forEach((c) => { c.x = cx; c.cx = cx + c.w / 2; cx += c.w; });
const GRID_X = ML + SW;
const GRID_W = COLS.reduce((s, c) => s + c.w, 0);
const W = GRID_X + GRID_W + MR;

const nodeW = (col) => COLS[CI[col]].w - 22;
const nodeH = (n) => (n.kind === 'dec' ? 50 + n.s.length * 13 : 34 + n.s.length * 14 + 6);

const byCell = {};
N.forEach((n) => { const k = `${n.st}:${n.col}`; (byCell[k] = byCell[k] || []).push(n); });
STAGES.forEach((st, si) => {
  let h = MIN_ROW;
  COLS.forEach((c) => {
    const arr = byCell[`${si}:${c.k}`] || [];
    if (!arr.length) return;
    let sum = 26;
    arr.forEach((n) => { sum += nodeH(n) + 20; });
    h = Math.max(h, sum + 4);
  });
  st.h = h;
});
let ry = BODY_Y;
STAGES.forEach((st) => { st.y = ry; ry += st.h; });
const BODY_END = ry;

const BOX = {};
STAGES.forEach((st, si) => {
  COLS.forEach((c) => {
    let yy = st.y + 26;
    (byCell[`${si}:${c.k}`] || []).forEach((n) => {
      const h = nodeH(n);
      BOX[n.id] = { x: c.x + 11, y: yy, w: nodeW(c.k), h, col: c.k, st: si, cx: c.x + 11 + nodeW(c.k) / 2, n };
      yy += h + 20;
    });
  });
});

const anchor = (b, side) => (side === 't' ? { x: b.cx, y: b.y } : side === 'b' ? { x: b.cx, y: b.y + b.h } : side === 'l' ? { x: b.x, y: b.y + b.h / 2 } : { x: b.x + b.w, y: b.y + b.h / 2 });

// 判定同列竖直是否无遮挡
function clearV(A, B) {
  const y1 = Math.min(A.y + A.h, B.y + B.h), y2 = Math.max(A.y, B.y);
  return !Object.values(BOX).some((b) => b.col === A.col && b !== A && b !== B && b.y < y2 && b.y + b.h > y1 && b.x === A.x);
}

let slot = 0;
function route(e) {
  const A = BOX[e.f], B = BOX[e.t];
  if (!A || !B) return null;
  const sameCol = A.col === B.col;
  if (sameCol && B.y > A.y && clearV(A, B)) {
    const my = (A.y + A.h + B.y) / 2;
    return { pts: [anchor(A, 'b'), anchor(B, 't')], lab: { x: A.cx, y: my + 3, a: 'middle' } };
  }
  const dir = sameCol ? 1 : (B.cx > A.cx ? 1 : -1);
  const gxA = dir > 0 ? A.x + A.w + GAP : A.x - GAP;
  const gxB = sameCol ? gxA : (dir > 0 ? B.x - GAP : B.x + B.w + GAP);
  const ch = STAGES[A.st].y + 14 + (slot++ % 3) * 3;
  const p1 = anchor(A, dir > 0 ? 'r' : 'l'), p2 = anchor(B, dir > 0 ? 'l' : 'r');
  const lx = sameCol ? gxA : (gxA + gxB) / 2;
  return { pts: [p1, { x: gxA, y: p1.y }, { x: gxA, y: ch }, { x: gxB, y: ch }, { x: gxB, y: p2.y }, p2], lab: { x: lx, y: ch - 2, a: 'middle' } };
}

// ── 绘制 ────────────────────────────────────────────────────────
const svg = [];
const push = (s) => svg.push(s);
let H = BODY_END + 760;
push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Noto Sans SC, PingFang SC, Microsoft YaHei, sans-serif">`);
push(`  <defs>`);
push(`    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbfcfe"/><stop offset="1" stop-color="#f1f4f9"/></linearGradient>`);
push(`    <linearGradient id="aigr" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#efe4ff"/><stop offset="0.5" stop-color="#f9f5ff"/><stop offset="1" stop-color="#e7ddfc"/></linearGradient>`);
push(`    <linearGradient id="spine" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f6fed"/><stop offset="1" stop-color="#7aa5f5"/></linearGradient>`);
push(`    <filter id="sh" x="-8%" y="-24%" width="116%" height="150%"><feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#1a2433" flood-opacity="0.14"/></filter>`);
push(`    <filter id="glow" x="-10%" y="-30%" width="120%" height="160%"><feDropShadow dx="0" dy="3" stdDeviation="4" flood-color="#6d3bd1" flood-opacity="0.28"/></filter>`);
push(`    <marker id="mflow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#3b6fd4"/></marker>`);
push(`    <marker id="mai" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#7c4dcc"/></marker>`);
push(`    <marker id="mfb" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#d64545"/></marker>`);
push(`    <marker id="mext" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#0f766e"/></marker>`);
push(`  </defs>`);
push(`  <rect x="0" y="0" width="${W}" height="${H}" fill="url(#bg)"/>`);

push(`  <text x="${ML}" y="50" font-size="31" font-weight="700" fill="#12203a">ICAP 询盘漏斗全流程 · 权限 × 部门角色 × AI × 外部会签 泳道流程图</text>`);
push(`  <text x="${ML}" y="80" font-size="14" fill="#5a6779">列为部门/角色（含财务、产品部两个非系统角色的外部会签，经飞书账号通知与反馈）· 行为漏斗阶段 S1-S8 · 编号步骤 + 判断菱形 + 红色反馈回路 · 依据 live icap_role_permission（9 角色，deny 优先）与 agent_model_config（12 类 Agent）</text>`);
push(`  <text x="${W - MR}" y="50" font-size="14" font-weight="700" fill="#8896a9" text-anchor="end">V3.0 · 2026-12-20</text>`);

// 顶部表头
push(`  <rect x="${ML}" y="${HEAD_Y}" width="${SW}" height="${HEAD_H}" rx="10" fill="#e7ecf4" stroke="#cdd7e6"/>`);
push(`  <text x="${ML + SW / 2}" y="${HEAD_Y + 36}" font-size="13" font-weight="700" fill="#44506a" text-anchor="middle">漏斗阶段 ↓</text>`);
push(`  <text x="${ML + SW / 2}" y="${HEAD_Y + 58}" font-size="11.5" fill="#6b7789" text-anchor="middle">部门 / 角色 →</text>`);
COLS.forEach((c) => {
  const t = TONE[c.tone];
  push(`  <rect x="${c.x}" y="${HEAD_Y}" width="${c.w}" height="${HEAD_H}" rx="10" fill="${c.k === 'ai' ? 'url(#aigr)' : t.band}" stroke="${t.line}"/>`);
  push(`  <rect x="${c.x}" y="${HEAD_Y}" width="${c.w}" height="6" rx="3" fill="${t.label}"/>`);
  push(`  <text x="${c.cx}" y="${HEAD_Y + 38}" font-size="18" font-weight="700" fill="${t.label}" text-anchor="middle">${esc(c.name)}</text>`);
  push(`  <text x="${c.cx}" y="${HEAD_Y + 62}" font-size="10.8" fill="#6b7789" text-anchor="middle">${esc(c.who)}</text>`);
});

// 泳道底色
COLS.forEach((c) => {
  const t = TONE[c.tone];
  push(`  <rect x="${c.x}" y="${BODY_Y}" width="${c.w}" height="${BODY_END - BODY_Y}" fill="${c.k === 'ai' ? 'url(#aigr)' : t.band}" opacity="${c.k === 'ai' ? 1 : 0.5}"/>`);
  push(`  <line x1="${c.x}" y1="${BODY_Y}" x2="${c.x}" y2="${BODY_END}" stroke="${t.line}" stroke-width="1.1"/>`);
});
push(`  <line x1="${GRID_X + GRID_W}" y1="${BODY_Y}" x2="${GRID_X + GRID_W}" y2="${BODY_END}" stroke="#cdd7e6" stroke-width="1.1"/>`);

// 阶段带 + 左侧 chevron
STAGES.forEach((st, si) => {
  if (si > 0) push(`  <line x1="${ML}" y1="${st.y}" x2="${GRID_X + GRID_W}" y2="${st.y}" stroke="#cdd7e6" stroke-width="1"/>`);
  const last = si === STAGES.length - 1;
  const x = ML + 6, w = SW - 12, y = st.y + 3, h = st.h - 6, tip = 15;
  push(`  <polygon points="${x},${y} ${x + w},${y} ${x + w},${y + h - tip} ${x + w / 2},${y + h} ${x},${y + h - tip}" fill="${last ? 'url(#spine)' : '#ffffff'}" stroke="${last ? '#2f6fed' : '#b9c9e2'}" stroke-width="1.4" filter="url(#sh)"/>`);
  const tcx = x + w / 2;
  push(`  <text x="${tcx}" y="${y + 26}" font-size="18" font-weight="700" fill="${last ? '#ffffff' : '#2f6fed'}" text-anchor="middle">${st.k}</text>`);
  push(`  <text x="${tcx}" y="${y + 48}" font-size="15" font-weight="600" fill="${last ? '#ffffff' : '#16202c'}" text-anchor="middle">${esc(st.n)}</text>`);
  push(`  <text x="${tcx}" y="${y + 68}" font-size="10.5" fill="${last ? '#e6edff' : '#78859a'}" text-anchor="middle">主办 ${esc(st.own)}</text>`);
  push(`  <text x="${tcx}" y="${y + 84}" font-size="9.8" fill="${last ? '#e6edff' : '#8896a9'}" text-anchor="middle">${esc(st.cap)}</text>`);
});

// 节点
Object.values(BOX).forEach((b) => {
  const n = b.n, t = TONE[COLS[CI[b.col]].tone];
  if (n.kind === 'dec') {
    push(`  <polygon points="${b.cx},${b.y} ${b.x + b.w},${b.y + b.h / 2} ${b.cx},${b.y + b.h} ${b.x},${b.y + b.h / 2}" fill="#fff7ef" stroke="#e07a1f" stroke-width="1.6" filter="url(#sh)"/>`);
    const blk = 15 + n.s.length * 13;
    const ty = b.y + (b.h - blk) / 2 + 12;
    push(`  <text x="${b.cx}" y="${ty}" font-size="12.5" font-weight="700" fill="#8c4a08" text-anchor="middle">${esc(n.t)}</text>`);
    n.s.forEach((sub, i) => push(`  <text x="${b.cx}" y="${ty + 15 + i * 13}" font-size="9.8" fill="#a1610f" text-anchor="middle">${esc(sub)}</text>`));
    return;
  }
  const isAI = n.kind === 'ai', isExt = n.kind === 'ext', isEnd = n.kind === 'end', isStart = n.kind === 'start';
  const fill = isAI ? '#f6f0ff' : isEnd ? '#fdecec' : isExt ? '#f0fbfa' : t.node;
  const stroke = isAI ? '#8b5cf6' : isEnd ? '#d64545' : isExt ? '#2bb5a8' : t.border;
  push(`  <rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="${isAI ? 1.8 : 1.3}" filter="url(${isAI ? 'glow' : 'sh'})"/>`);
  if (n.num) {
    push(`  <rect x="${b.x + 8}" y="${b.y + 7}" width="30" height="16" rx="5" fill="${t.label}"/>`);
    push(`  <text x="${b.x + 23}" y="${b.y + 19}" font-size="10" font-weight="700" fill="#ffffff" text-anchor="middle">${esc(n.num)}</text>`);
  }
  if (isAI) {
    push(`  <rect x="${b.x + b.w - 42}" y="${b.y + 6}" width="34" height="16" rx="8" fill="#7c4dcc"/>`);
    push(`  <text x="${b.x + b.w - 25}" y="${b.y + 18}" font-size="10" font-weight="700" fill="#ffffff" text-anchor="middle">自动</text>`);
  }
  if (isExt) {
    push(`  <rect x="${b.x + b.w - 42}" y="${b.y + 6}" width="34" height="16" rx="8" fill="#0f766e"/>`);
    push(`  <text x="${b.x + b.w - 25}" y="${b.y + 18}" font-size="10" font-weight="700" fill="#ffffff" text-anchor="middle">飞书</text>`);
  }
  const tx = b.x + (n.num ? 44 : 12);
  push(`  <text x="${tx}" y="${b.y + 22}" font-size="12.5" font-weight="700" fill="${isAI ? '#4b2a92' : isEnd ? '#a12626' : '#17222f'}">${esc(n.t)}</text>`);
  n.s.forEach((sub, i) => push(`  <text x="${b.x + 12}" y="${b.y + 40 + i * 14}" font-size="9.8" fill="${isAI ? '#6a4bb5' : '#66748a'}">${esc(sub)}</text>`));
});

// 边
const STROKE = { flow: ['#3b6fd4', '', 'mflow'], ai: ['#7c4dcc', '6 4', 'mai'], fb: ['#d64545', '7 4', 'mfb'], ext: ['#0f766e', '6 4', 'mext'] };
E.forEach((e) => {
  const r = route(e);
  if (!r) return;
  const [c, dash, mk] = STROKE[e.ty];
  push(`  <polyline points="${r.pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}" fill="none" stroke="${c}" stroke-width="${e.ty === 'flow' ? 1.5 : 1.6}"${dash ? ` stroke-dasharray="${dash}"` : ''} marker-end="url(#${mk})"/>`);
});

// 面板
const PANEL_Y = BODY_END + 22;
const panelW = (W - ML - MR) / 3 - 16;
const PANELS = [
  { title: '授权模型：role 定职能 · class 定范围', color: '#1a5cb8', lines: [
    '· capability 绑 role，PermissionGuard 每请求实时读 icap_role_permission',
    '· 数据范围绑 person.class + 组织树：company / dept / team / self',
    '· 多条 allow 取 clampByRank（更窄一档），只收紧不放宽',
    '· deny 优先：兼任角色自带 deny 即生效',
    '· 一人 = 1 主角色 + 至多 2 兼任，只在本部门线内向下兼',
    '· 全开旁路：system_admin / gm / owner 前端全可见可操作',
    '· 升级链：专员→主管→经理→gm→owner；系统异常固定 system_admin',
    '· 9 角色：owner/gm/system_admin + 市场线 3 + 销售线 3',
  ] },
  { title: 'AI 各环节作用与人机边界（PRD 8.4）', color: '#6633cc', lines: [
    '· S1 采集：过滤/识别/查重/PII 合规，判不了整条舍弃（fail-closed）',
    '· S2 审核：三道关判定；判不了自动挂起转人工（人工不再发起）',
    '· S3 分派：按业务画像自动匹配，无人工入口，5 分钟兜底补扫',
    '· S4 背调：绿/黄/红分层，红线只提示不自动放行，须上级改判',
    '· S5 跟进：只出草稿，100% 人工审定后才可发送，发信前再过触达门',
    '· S6 报价：辅助要素/关税/成本链；承诺类与赢单必须上级确认',
    '· S7/S8：寄样提醒、预警建议；建议卡未采纳不产生写动作',
    '· 自动动作全写 agent_audit_event，trace_id 全链路留痕',
  ] },
  { title: '外部会签（财务 / 产品）与权限审视发现', color: '#b42318', lines: [
    '· 会签不新增系统角色：由 quotation_signer 指派，只有否决/放行权',
    '· 财务对所有报价必签；非标产品追加产品会签（产品经理/产品部经理）',
    '· 外部会签人无系统账号：飞书私信通知 → 回复同意/否决+理由',
    '· 结论仅 gm/owner/system_admin 依飞书回复代为回录（防越权代签）',
    '① won:confirm 未授 sales_manager，赢单仅主管/gm/owner 可确认，建议补授',
    '② inquiry:assign 仍授市场经理+系统管理员，与 100% Agent 自动分派并存',
    '③ advisory:decide 不含 sales_supervisor：M1 可见卡但不可采纳',
    '④ compliance:manage 显式 deny 整个销售线（防自证）',
  ] },
];
PANELS.forEach((p, i) => {
  const x = ML + i * (panelW + 24);
  const h = 58 + p.lines.length * 22;
  push(`  <rect x="${x}" y="${PANEL_Y}" width="${panelW}" height="${h}" rx="14" fill="#ffffff" stroke="#dbe2ec" stroke-width="1.3" filter="url(#sh)"/>`);
  push(`  <rect x="${x}" y="${PANEL_Y}" width="6" height="${h}" rx="3" fill="${p.color}"/>`);
  push(`  <text x="${x + 22}" y="${PANEL_Y + 34}" font-size="15.5" font-weight="700" fill="${p.color}">${esc(p.title)}</text>`);
  p.lines.forEach((ln, j) => push(`  <text x="${x + 22}" y="${PANEL_Y + 60 + j * 22}" font-size="11.8" fill="#2c3646">${esc(ln)}</text>`));
});
const PANEL_H = 58 + 8 * 22;

// 图例
const LEG_Y = PANEL_Y + PANEL_H + 22;
push(`  <rect x="${ML}" y="${LEG_Y}" width="${W - ML - MR}" height="106" rx="14" fill="#ffffff" stroke="#dbe2ec" stroke-width="1.2" filter="url(#sh)"/>`);
push(`  <text x="${ML + 24}" y="${LEG_Y + 34}" font-size="15.5" font-weight="700" fill="#12203a">图例</text>`);
const LEG = [
  { c: '#5b95dd', f: '#ffffff', t: '人工步骤（编号 + capability/角色）', k: 'r' },
  { c: '#8b5cf6', f: '#f6f0ff', t: 'AI 自动步骤（光晕 +「自动」）', k: 'r' },
  { c: '#2bb5a8', f: '#f0fbfa', t: '外部会签（飞书通知/反馈）', k: 'r' },
  { c: '#e07a1f', f: '#fff7ef', t: '判断菱形（是/否/分支）', k: 'd' },
  { c: '#d64545', f: '#fdecec', t: '终止 / 拦截节点', k: 'r' },
];
LEG.forEach((g, i) => {
  const x = ML + 96 + i * 268;
  if (g.k === 'r') push(`  <rect x="${x}" y="${LEG_Y + 16}" width="30" height="20" rx="6" fill="${g.f}" stroke="${g.c}" stroke-width="1.6"/>`);
  else push(`  <polygon points="${x + 15},${LEG_Y + 16} ${x + 30},${LEG_Y + 26} ${x + 15},${LEG_Y + 36} ${x},${LEG_Y + 26}" fill="${g.f}" stroke="${g.c}" stroke-width="1.6"/>`);
  push(`  <text x="${x + 38}" y="${LEG_Y + 31}" font-size="12" fill="#2c3646">${esc(g.t)}</text>`);
});
const LEG2 = [
  { c: '#3b6fd4', d: '', t: '主流程' },
  { c: '#7c4dcc', d: '6 4', t: 'AI 产出 → 人工' },
  { c: '#d64545', d: '7 4', t: '反馈回路（回退/驳回/转人工/异常/复活）' },
  { c: '#0f766e', d: '6 4', t: '外部会签飞书链路' },
];
LEG2.forEach((g, i) => {
  const x = ML + 96 + i * 330;
  push(`  <line x1="${x}" y1="${LEG_Y + 66}" x2="${x + 32}" y2="${LEG_Y + 66}" stroke="${g.c}" stroke-width="1.8"${g.d ? ` stroke-dasharray="${g.d}"` : ''}/>`);
  push(`  <text x="${x + 40}" y="${LEG_Y + 70}" font-size="12" fill="#2c3646">${esc(g.t)}</text>`);
});
push(`  <text x="${W - MR - 16}" y="${LEG_Y + 94}" font-size="11.5" fill="#78859a" text-anchor="end">口径来源：domain rbac/roles.ts · funnel · quotation/approval.ts（档位+会签）· toolbox.ts（赢单6项）· followup（触达门）· feishu.service（外部会签）；live 表 icap_role_permission · agent_model_config · quotation_signer</text>`);

const TOTAL_H = LEG_Y + 106 + 30;
push(`</svg>`);
let out = svg.join('\n');
out = out.replace(`height="${H}" viewBox="0 0 ${W} ${H}"`, `height="${TOTAL_H}" viewBox="0 0 ${W} ${TOTAL_H}"`);
out = out.replace(`<rect x="0" y="0" width="${W}" height="${H}"`, `<rect x="0" y="0" width="${W}" height="${TOTAL_H}"`);
fs.writeFileSync(path.join(__dirname, 'diagram.svg'), out, 'utf8');
console.log(`OK W=${W} H=${TOTAL_H} nodes=${N.length} edges=${E.length}`);

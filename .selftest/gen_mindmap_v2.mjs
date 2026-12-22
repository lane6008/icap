// 由 apps/web/src/nav/menu.ts（V2.1 编号唯一事实源）生成 ProcessOn 思维导图 V2.1 .pos 文件。
// 样式沿用 V1.4：depth1 紫底分支、depth2 蓝底主题、depth3 橙底页面、depth4 米底功能点。
// 【已废弃】本脚本不保留任何手写说明节点，会整体覆写 V2.1.pos；V2.1 思维导图请跑
//   node .selftest/gen_mindmap_v2_1.mjs（以用户手工的 V2.0-1.pos 为基线，说明零丢失）。
// 运行：node .selftest/gen_mindmap_v2.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const ROOT = 'e:/0-Qoder/0-ICAP';
const mt = readFileSync(`${ROOT}/apps/web/src/nav/menu.ts`, 'utf8');

// ── 解析 menu.ts ──────────────────────────────────────────────────────────
const modPos = [];
for (const m of mt.matchAll(/^\s{4}key:\s*'(M\d+)',\s*\n\s*title:\s*'([^']+)',/gm)) {
  modPos.push({ key: m[1], title: m[2], idx: m.index });
}
const modules = modPos.map((p, i) => {
  const body = mt.slice(p.idx, i + 1 < modPos.length ? modPos[i + 1].idx : mt.length);
  const desc = /desc:\s*'([^']+)'/.exec(body)?.[1] ?? '';
  const roles = new RegExp('[\\r\\n]\\s{6}roles:\\s*\\[([^\\]]*)\\]').exec(body)?.[1]?.replace(/'/g, '') ?? '';
  // 逐个二级页面：以 leaf 的 code: 'Mx-yy' 为分隔切片，避开跨行正则的可读性陷阱
  const starts = [...body.matchAll(/code:\s*'(M\d+-\d+)'/g)].map((m) => ({ code: m[1], idx: m.index }));
  const items = starts.map((s, k) => {
    const seg = body.slice(s.idx, k + 1 < starts.length ? starts[k + 1].idx : body.length);
    const key = new RegExp("key:\\s*'([A-Za-z0-9_-]+)',\\s*code:\\s*'" + s.code + "'").exec(body)?.[1] ?? '';
    const title = /code:\s*'M\d+-\d+',\s*title:\s*'([^']+)'/.exec(seg)?.[1] ?? '';
    const desc = /desc:\s*'([^']*)'/.exec(seg)?.[1] ?? '';
    const features = [...seg.matchAll(/code:\s*'(M\d+-\d+-\d+)',\s*title:\s*'([^']+)',\s*status:\s*'(\w+)'/g)].map((f) => ({
      code: f[1],
      title: f[2],
      status: f[3],
    }));
    return { key, code: s.code, title, desc, features };
  });
  return { ...p, desc, roles, items };
});

// ── 样式模板（取自 V1.4 实际节点）────────────────────────────────────────
const S_BRANCH = { background: 'rgb(166,174,243)' };
const S_TOPIC_FULL = {
  'border-radius': '6px',
  color: 'rgb(255, 255, 255)',
  shape: 'radiansRectangle',
  background: 'rgb(99, 171, 247)',
  'text-decoration': 'none solid rgb(255, 255, 255)',
  'border-color': 'rgb(255, 255, 255)',
  'border-width': '1px',
  'border-style': 'none',
};
const S_TOPIC = { shape: 'radiansRectangle', background: 'rgb(99, 171, 247)' };
const S_PAGE_FULL = {
  'border-radius': '20px',
  color: '#000000',
  shape: 'radiansRectangle',
  background: 'rgb(244,193,143)',
  'text-decoration': 'none solid rgb(242, 154, 102)',
  'border-color': 'rgb(245,185,183)',
  'border-width': '2px',
  'border-style': 'solid',
};
const S_PAGE = { shape: 'radiansRectangle', background: 'rgb(244,193,143)' };
const S_FEATURE = { shape: 'radiansRectangle', background: 'rgb(252,249,234)' };
const LINE_COLORS = ['#729B8D', '#EED484', '#E19873', '#DFE8D7'];

const node = (parent, title, style, children = [], lineStyle = {}, first = false) => ({
  parent,
  callout: [],
  lineStyle,
  children,
  style: first ? style.full : style.base,
  id: randomUUID(),
  title,
});

/** 把纯文本节点列表挂成一层子节点 */
function leafList(parent, lines, style) {
  return lines.map((t, i) => node(parent, t, {}, [], {}, i === 0 ? style === S_PAGE || style === S_TOPIC : false));
}

// ── 组装 ────────────────────────────────────────────────────────────────
const elements = {
  editorVersion: 'V2',
  comments: [],
  callout: [],
  watermark: '',
  data: { 'right-content-index': 2 },
  todoList: {},
  textAutoWrapWidth: 900,
  showWatermark: false,
  title:
    'ICAP V2.1<br>外贸询盘转化智能平台<br><font style="font-size:18px;">Export Inquiry Conversion Agent Platform</font><br>',
  structure: 'mind',
  children: [],
  freeChildren: [],
  root: true,
  theme:
    '{"background":"#ffffff","version":"v6.1.1","common":{"bold":false,"italic":false,"textAlign":"left"},"connectionStyle":{"lineWidth":2,"lineColor":"#C7654E","lineType":"dashed"},"summaryTopic":{"font-size":"14px","summaryLineColor":"#C7654E","summaryLineWidth":2,"summaryLineType":"curve_complex"},"boundaryStyle":{"lineColor":"#C7654E","lineWidth":2,"lineType":2,"dasharray":"6,3","fill":"#C7654E","opacity":"0.1"},"centerTopic":{"font-size":30,"lineStyle":{"lineType":"curve","lineWidth":3},"shape":"radiansRectangle","background":"#C7654E","border-color":"#C7654E","font-weight":"bold"},"secTopic":{"font-size":18,"lineStyle":{"lineType":"roundBroken","lineWidth":2},"shape":"radiansRectangle","background":"autoColor","border-color":"autoColor"},"childTopic":{"font-size":14,"lineStyle":{"lineType":"roundBroken","lineWidth":2},"shape":"underline","border-width":2,"border-color":"autoColor","childBgOpacity":"0.16","anticipateBackground":"autoColor"},"w1":1,"w2":12,"autoColor":true,"colorList":["#729B8D","#EED484","#E19873","#DFE8D7"],"skeletonId":"mindmap_curve_green-default","colorCardId":"system","colorMinorId":"mind-style1"}',
  id: 'root',
};

let branchIdx = 0;
function branch(title, childBuilder) {
  const id = randomUUID();
  const b = {
    parent: 'root',
    callout: [],
    lineStyle: { randomLineColor: LINE_COLORS[branchIdx % LINE_COLORS.length] },
    children: [],
    style: S_BRANCH,
    id,
    title,
  };
  branchIdx++;
  childBuilder(b);
  elements.children.push(b);
  return b;
}

/** depth2 主题节点（蓝底），children 由调用方推入 */
function topic(branchNode, title, buildKids) {
  const id = randomUUID();
  const t = { parent: branchNode.id, callout: [], lineStyle: {}, children: [], style: S_TOPIC, id, title };
  branchNode.children.push(t);
  if (buildKids) buildKids(t);
  return t;
}

// 1) 系统概要
branch('系统概要', (b) => {
  topic(b, '定位', (t) => {
    t.style = S_TOPIC_FULL;
    t.children = leafList(t.id, [
      '从询盘采集到赢单的全业务链闭环（won 即本平台流程终点，履约不在本平台）',
      '面向出口业务：工贸一体、跨境电商 B2B 卖家',
      'AI 辅助 + 数据管理：过滤/识别/查重、草稿生成、背调取证、洞察与预警',
      '人机协同：AI 产出一律人工审定后方可对外',
      'Agent 全链路安全治理：动作授权三态 + 审计留痕 + 熔断回滚',
      '客户沉淀 + 市场洞察与决策 + 辅助考评',
    ], S_PAGE);
    t.children.forEach((c, i) => (c.style = i === 0 ? S_PAGE_FULL : S_PAGE));
  });
  topic(b, '业务覆盖', (t) => {
    t.children = leafList(t.id, [
      '市场部 marketing：询盘采集、三道关处理、分派与台账',
      '销售部 sales：转化漏斗 S1-S8 实施（背调/首响/跟进/报价/寄样/赢单）',
      '管理与决策层 gm / owner：BI 看板与治理审计入口',
      '系统管理员 system_admin：系统设置、账户安全、异常兜底（与业务岗分设）',
    ], S_PAGE);
    t.children.forEach((c, i) => (c.style = i === 0 ? S_PAGE_FULL : S_PAGE));
  });
  topic(b, '询盘转化主流程', (t) => {
    t.children = leafList(t.id, [
      '8 级漏斗：S1 新入库 ➡️ S2 已合格 ➡️ S3 已分派 ➡️ S4 已背调 ➡️ S5 已首响 ➡️ S6 已报价 ➡️ S7 已寄样 ➡️ S8 赢单',
      '阶段推进须凭证齐备（背调通过、首响已发、报价已批、寄样凭证、赢单确认）',
      '超时口径按 M6-07 工作日历计时，锚点=有效询盘入库时刻',
      '停滞后进入 M4-06 预警与建议，人工采纳才产生动作',
    ], S_PAGE);
    t.children.forEach((c, i) => (c.style = i === 0 ? S_PAGE_FULL : S_PAGE));
  });
  topic(b, '模块编号口径（V2.1）', (t) => {
    t.children = leafList(t.id, [
      '一级模块 M1..M11 = 应用左侧一级导航顺序，连续无跳号（V2.1 与 V2.0 一致）',
      '二级页面 M<模块>-<页面序号> = 本模块 items 数组顺序；三级功能点 M<模块>-<页面>-<功能> = 本页 features 数组顺序，均取两位',
      'features 按页面内容区自上而下的实际区块排布逐块列出（统计区 / 操作按钮区 / 列表卡片 / 只读面板 / 规则小节），一个可见区块占一个三级号：共 64 页 / 233 个三级功能点',
      '编号显示口径（只出现在结构性位置）：二级菜单顶部说明开头=一级号；页头说明开头=二级号；页头「功能点编号条」=本页全部三级号；规则页 RuleKit 小节卡头=与编号条同源的三级号。二级导航项、页面大标题、浏览器标签、弹窗与列表正文一律只显示中文',
      'V2.0→V2.1 仅 M6 页内序号顺延：M6-06 线索等级→M6-03、M6-03 背调规则→M6-04、M6-04 分派规则→M6-05、M6-05 超时规则→M6-06；其余模块二级号不变（页面键与路由不变）',
      '唯一事实源 nav/menu.ts；落库对齐见 migration 0057（V2.0）与 0077（V2.1，含库注释/数据值改号与 icap_setting key=module.numbering）',
    ], S_PAGE);
    t.children.forEach((c, i) => (c.style = i === 0 ? S_PAGE_FULL : S_PAGE));
  });
  topic(b, '部署运营形式', (t) => {
    t.children = leafList(t.id, [
      '广州服务器：主服务，境内询盘与背调信息采集、业务主库',
      '新加坡服务器：辅助服务，境外询盘采集与过滤、境外背调取证',
      '数据摆渡：OSS CRR 批量 + HTTPS 实时；出境仅非个人检索键，PII 留广州',
      '运行环境：Docker Compose on 阿里云 ECS（广州 1~2 台 + 新加坡 1 台）',
      '主库：RDS PostgreSQL 16 + pgvector；飞书为企业协作通道（非事实源）',
    ], S_PAGE);
    t.children.forEach((c, i) => (c.style = i === 0 ? S_PAGE_FULL : S_PAGE));
  });
});

// 2) 功能模块 M1..M11（严格按导航顺序）
const MODULE_NOTE = {
  M1: '三视角工作台（市场/销售/admin）；待办种类由 M9-04 工作台任务定义在线维护',
  M2: '三道关为入库强制关口；inquiry_raw 仅追加留痕，可改结论落在 inquiry',
  M3: '行内跳转执行，各阶段工作分别落在对应二级页面；背调未确认可开发不得主动触达',
  M4: '只读 BI，不承载业务操作；预警与建议须人工采纳',
  M5: 'person/department 为人事行政主数据（只读），ICAP 自建用户/角色/权限',
  M6: '规则治理总则：规则即 prompt · 版本化 · 可试算 · 留痕可回放；本页只定规则/流程/凭证，业务执行不回本页',
  M7: '唯一知识主数据；M3 商品库/模板库引用不复制；未经验证的知识 AI 不得引用',
  M8: '只读计算与文本安全检测工具，不写业务库、不改单据',
  M9: '系统级配置与治理入口，所有变更写审计',
  M10: '本人自助的账户安全页；登录防护与会话生命周期已归 M9-09',
  M11: '集成护栏：飞书=渠道非事实源，写动作一律回 ICAP 鉴权；出站仅摘要+回链，客户 PII 全文不出域',
};
branch('功能模块', (b) => {
  for (const m of modules) {
    const mid = randomUUID();
    const mn = {
      parent: b.id,
      callout: [],
      lineStyle: {},
      children: [],
      style: S_TOPIC,
      id: mid,
      title: `${m.key} ${m.title}`,
    };
    b.children.push(mn);
    // 模块说明 + 角色可见性 + 治理要点
    const notes = [m.desc, MODULE_NOTE[m.key], m.roles ? `可见角色：${m.roles}` : ''].filter(Boolean);
    notes.forEach((txt, i) => mn.children.push(node(mid, txt, {}, [], {}, i === 0)));
    mn.children.forEach((c, i) => (c.style = i === 0 ? S_PAGE_FULL : S_PAGE));
    for (const it of m.items) {
      const iid = randomUUID();
      const inode = {
        parent: mid,
        callout: [],
        lineStyle: {},
        children: [],
        style: S_PAGE,
        id: iid,
        title: `${it.code} ${it.title}`,
      };
      mn.children.push(inode);
      it.features.forEach((f, i) =>
        inode.children.push({
          parent: iid,
          callout: [],
          lineStyle: {},
          children: [],
          style: S_FEATURE,
          id: randomUUID(),
          title: `${f.code} ${f.title}${f.status === 'ready' ? '' : '（规划中）'}`,
        }),
      );
      if (it.features.length === 0) {
        inode.children.push(node(iid, '（本页面为操作型页面，功能点见页面内弹窗）', {}, [], {}, true));
      }
    }
    // depth3 首个节点用强调样式，与 V1.4 一致
    if (mn.children[0]) mn.children[0].style = S_PAGE_FULL;
  }
});

// 3) 技术架构
branch('技术架构', (b) => {
  topic(b, '工程形态', (t) => {
    t.children = leafList(t.id, [
      'pnpm workspace + turbo 单仓多包（全 TypeScript）',
      'apps/web：React 18 + Vite 5 + antd 5 + @tanstack/react-query',
      'apps/icap-api：NestJS REST API（分层 Controller → Service → @icap/domain）',
      'apps/agent-core：Agent 运行时与安全护栏（工具授权、注入检测、DLP、审计）',
      'apps/crawler-worker：渠道采集适配器（邮件 IMAP / LinkedIn / Facebook / Instagram / WhatsApp / 官网表单）',
      'packages/domain：业务纯逻辑（状态机、门控、规则、SLA），无 IO 依赖、可单测',
      'packages/db：手写 pg 迁移（0001..0077）+ 三套数据库账号（owner / app / projection）',
      'packages/contracts：跨包类型契约',
    ], S_PAGE);
    t.children.forEach((c, i) => (c.style = i === 0 ? S_PAGE_FULL : S_PAGE));
  });
  topic(b, '质量与交付', (t) => {
    t.children = leafList(t.id, [
      'turbo run lint / typecheck / build / test（ESLint 9 + typescript-eslint、tsc --noEmit、vitest）',
      'CI：GitHub Actions 跑 lint + typecheck + build + test',
      '部署：infra/docker-compose.yml + nginx + deploy.sh / rollback.sh（镜像 Dockerfile.web / api / agent）',
      '运维自检：DB 自检项（M9-06）+ 大量 .selftest 探针脚本回归',
    ], S_PAGE);
    t.children.forEach((c, i) => (c.style = i === 0 ? S_PAGE_FULL : S_PAGE));
  });
  topic(b, '数据与安全', (t) => {
    t.children = leafList(t.id, [
      'PostgreSQL 16 + pgvector：49 张业务表 / 715 列，注释覆盖率约 88%',
      '仅追加留痕：inquiry_raw、agent_audit_event、rule_change_request 等由触发器拒绝 UPDATE/DELETE',
      '行级与范围控制：capability + effect + scope（self/team/department/company）后端裁决',
      '破坏性批量操作：前镜像快照 + 超阈值审批 + 整轮回滚（M9-05）',
      '凭据治理：数据源口令只存 KMS 引用，明文绝不落库；飞书凭据占位符化托管',
    ], S_PAGE);
    t.children.forEach((c, i) => (c.style = i === 0 ? S_PAGE_FULL : S_PAGE));
  });
});

// 4 合规与治理
branch('合规与治理', (b) => {
  topic(b, '跨境数据治理', (t) => {
    t.children = leafList(t.id, [
      '跨境合规门禁（M9-07）：三要素联签 + 出境字段白名单清单',
      '境外采集与审核（新加坡侧）：Agent 审核 A/B 规则（M6-09）',
      '出境防泄漏扫描（M8-07）+ 入站注入安全检测（M8-06）',
      '制裁/出口管制/高风险国筛查为红线，命中即不得判「通过」，不可被关闭',
    ], S_PAGE);
    t.children.forEach((c, i) => (c.style = i === 0 ? S_PAGE_FULL : S_PAGE));
  });
  topic(b, '人机协同纪律', (t) => {
    t.children = leafList(t.id, [
      'AI 草稿 100% 人工审定后方可发送；承诺类须主管及以上',
      'AI 只能引用已验证知识（M7-02 证据分级门控）',
      '名单覆盖非全量一律不给绿灯；任何情形不自动确认可开发',
      'Agent 动作授权 allow/ask/deny 三态，硬规则不可降级（M9-05 / M6-08）',
    ], S_PAGE);
    t.children.forEach((c, i) => (c.style = i === 0 ? S_PAGE_FULL : S_PAGE));
  });
  topic(b, '可追溯性', (t) => {
    t.children = leafList(t.id, [
      '每次 AI 判定、人工改判、规则变更、越权拦截均留痕（trace_id 串联）',
      '规则/报价/知识一律版本链，修订不覆盖已批准版本',
      '历史文档（PRD V1.5 / PDP V1.0 时代正文）保留旧编号，SDD V2.1 / PRD V2.1 / PDP V1.1 顶部附新旧编号对照表',
    ], S_PAGE);
    t.children.forEach((c, i) => (c.style = i === 0 ? S_PAGE_FULL : S_PAGE));
  });
});

const out = {
  diagram: { elements },
  meta: {
    exportTime: new Date().toISOString().slice(0, 19).replace('T', ' '),
    member: '',
    diagramInfo: { creator: '', title: 'ICAP系统设计思维导图V2.1', category: 'mind' },
    id: '596861585671',
    type: 'ProcessOn Schema File',
    version: '1.0',
  },
};

// 校验：统计节点数与页面/功能点覆盖
let nodes = 0;
let pages = 0;
let feats = 0;
(function count(n) {
  for (const c of n.children || []) {
    nodes++;
    if (/^M\d+-\d\d\s/.test(c.title)) pages++;
    if (/^M\d+-\d\d-\d\d /.test(c.title)) feats++;
    count(c);
  }
})(elements);

writeFileSync(`${ROOT}/docs/ICAP系统设计思维导图V2.1.pos`, JSON.stringify(out), 'utf8');

// 同时输出可读树（与 V1.4 的 log/_mindmap_v14_tree.txt 同口径），便于人工审阅
const tree = [];
(function draw(n, d) {
  for (const c of n.children || []) {
    tree.push(`${'  '.repeat(d)}- ${c.title}`);
    draw(c, d + 1);
  }
})(elements, 0);
writeFileSync(`${ROOT}/log/_mindmap_v2_tree.txt`, tree.join('\n') + '\n', 'utf8');
console.log(`(V2.1) modules/pages/features from menu.ts → docs/ICAP系统设计思维导图V2.1.pos`);
console.log(
  `modules=${modules.length} menuPages=${modules.reduce((s, m) => s + m.items.length, 0)} ` +
    `menuFeatures=${modules.reduce((s, m) => s + m.items.reduce((x, i) => x + i.features.length, 0), 0)} ` +
    `| posNodes=${nodes} pageTitleNodes=${pages} featureNodes=${feats}`,
);

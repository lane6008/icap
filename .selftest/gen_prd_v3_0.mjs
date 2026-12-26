// 生成《ICAP_PRD_V3.0.md》：
//   事实源 = apps/web/src/nav/menu.ts（经 log/v3_menu.json 导出快照，生成时交叉读 menu.ts 断言计数）
//          + 本地实库 ICAP_pg 快照（.selftest/dd_aux.json 角色/能力矩阵、.selftest/schema_dump.json 57 表）
//          + 已核对的运行期代码口径（与 docs/ICAP_SDD_V3.0.md 一致）。
//   历史 V1.4/V1.5 编号只允许出现在文首「## 修订记录」与「## 编号口径对照…」两小节；
//   正文所有 M 编号必须属于现行 303 合法集合，且不触发 M 维名称漂移（与 doc_align_audit.mjs M 维同规则自检）。
// 运行：node .selftest/gen_prd_v3_0.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const ROOT = 'e:/0-Qoder/0-ICAP';
const menu = JSON.parse(readFileSync(`${ROOT}/log/v3_menu.json`, 'utf8'));
const aux = JSON.parse(readFileSync(`${ROOT}/.selftest/dd_aux.json`, 'utf8'));
const schema = JSON.parse(readFileSync(`${ROOT}/.selftest/schema_dump.json`, 'utf8'));
const oldPrd = readFileSync(`${ROOT}/docs/归档文件/ICAP_PRD_V2.2.md`, 'utf8').replace(/\r\n/g, '\n');
const menuTs = readFileSync(`${ROOT}/apps/web/src/nav/menu.ts`, 'utf8');

const tableSet = new Set(schema.tables.map((t) => t.table_name || t.name || t));
const assertTables = (names) => {
  for (const n of names) if (!tableSet.has(n)) throw new Error(`表名不存在于 schema_dump：${n}`);
};

// ---------- 合法编号表与 M 维自检 ----------
const valid = new Map();
const pageCountByMod = new Map();
const featCountByMod = new Map();
const plannedPages = [];
const plannedFeats = [];
for (const mo of menu) {
  valid.set(mo.key, mo.title);
  pageCountByMod.set(mo.key, mo.items.length);
  let fc = 0;
  for (const it of mo.items) {
    valid.set(it.code, it.title);
    fc += it.features.length;
    if (it.status !== 'ready') plannedPages.push(it);
    for (const f of it.features) {
      valid.set(f.code, f.title);
      if (f.status !== 'ready') plannedFeats.push(f);
    }
  }
  featCountByMod.set(mo.key, fc);
}
const totalPages = [...pageCountByMod.values()].reduce((a, b) => a + b, 0);
const totalFeats = [...featCountByMod.values()].reduce((a, b) => a + b, 0);
if (menu.length !== 11 || totalPages !== 64 || totalFeats !== 228 || valid.size !== 303) {
  throw new Error(`规模断言失败：${menu.length} 模块 / ${totalPages} 页 / ${totalFeats} 功能点 / ${valid.size} 编号`);
}
if (!menuTs.includes("key: 'M1'") || plannedPages.length !== 5 || plannedFeats.length !== 13) {
  throw new Error(`规划项断言失败：plannedPages=${plannedPages.length} plannedFeats=${plannedFeats.length}`);
}

// 散文/描述中的编号一律反引号包裹（已在反引号内或路由内的不重复包裹）
const wrapCodes = (s) =>
  String(s ?? '').replace(/(?<!`)\bM\d+(?:-\d+){0,2}\b(?!`)/g, (c) => {
    if (!valid.has(c)) throw new Error(`动态文本含非法编号：${c}（原文 ${s}）`);
    return `\`${c}\``;
  });

// ---------- 从 V2.2 底本提取可复用段落 ----------
const sliceBetween = (startMark, endMark) => {
  const i0 = oldPrd.indexOf(startMark);
  const i1 = oldPrd.indexOf(endMark, i0 + 1);
  if (i0 < 0 || i1 < 0) throw new Error(`底本段落未找到：${startMark} → ${endMark}`);
  return oldPrd.slice(i0, i1).trimEnd();
};

const revRows = oldPrd.slice(oldPrd.indexOf('| V1.0 '), oldPrd.indexOf('## 编号口径对照')).trimEnd();
const mapTable = oldPrd.slice(oldPrd.indexOf('| PRD V1.4/V1.5 |'), oldPrd.indexOf('使用规则：')).trimEnd();
const sec21to23 = sliceBetween('## 2.1 行业痛点', '## 2.4 范围说明');
const sec81 = sliceBetween('## 8.1 部署拓扑与跨境数据流', '## 8.2 核心数据实体');
const sec84 = sliceBetween('## 8.4 Agent 与人机协同边界矩阵', '# 九、指标体系');
const estTable = sliceBetween('| 阶段    | 主要工作量构成（人日）', '**排期风险提示**');
const appB = sliceBetween('## 附录 B：术语表', '# 十三、参考资料');
const refs13 = oldPrd.slice(oldPrd.indexOf('# 十三、参考资料')).trimEnd();

// ---------- 第 3 章：角色与能力矩阵 ----------
const rolePos = {
  owner: '最高治理视角；全局看板与业务全权旁路；层级顶端赢单缺严格上级时的授权确认来源之一',
  gm: '总经理经营视角；大额/非自决报价升级审批终点；S6 以外高级管理权限',
  system_admin: '系统运维与配置全权；不默认读取业务私海内容；独占 admin 工作台与 `sysOnly` 页面',
  ops_specialist: '市场线索清洗、渠道采集执行、知识草稿维护、市场工作台待办处理',
  ops_supervisor: '市场运营团队管理、知识验证与规则校准、线索审核与升级承接',
  marketing_manager: '市场部负责人；线索合格判定、公海分派、渠道与规则管理、M4 经营看板可见',
  sales_rep: '自私海跟进、首响与跟进草稿发起、报价制作与提交、寄样与赢单发起',
  sales_supervisor: '销售团队范围管理；自决折扣额度内审批（`sales_supervisor` 节点）、首响兜底',
  sales_manager: '销售部门负责人；报价升级审批与部门看板（`M4` 白名单角色）',
  signer: '职能会签专岗：处理本人 `M1-04` 会签待办；纯 signer 账号最小权限面',
};
const roleRows = aux.roles.map(
  (r) => `| \`${r.code}\` | ${r.name} | ${r.users} | ${wrapCodes(r.description)} | ${rolePos[r.code] || ''} |`,
);

const fmtCap = (v) => {
  const s = String(v || '').trim();
  if (!s) return '—';
  const m = s.match(/^(允|禁):(.+)$/);
  if (!m) return s;
  return `${m[1] === '允' ? 'allow' : 'deny'}(${m[2]})`;
};
const roleCodes = aux.roleCodes;
if (!Array.isArray(roleCodes) || roleCodes.length !== 10) throw new Error('roleCodes 非 10 角色');
const capHeader = `| 能力点 | ${roleCodes.map((c) => `\`${c}\``).join(' | ')} |`;
const capSep = `| --- | ${roleCodes.map(() => '---').join(' | ')} |`;
const capRows = aux.capTable.map((row) => `| \`${row.capability}\` | ${roleCodes.map((c) => fmtCap(row[c])).join(' | ')} |`);
if (aux.capTable.length !== 85) throw new Error(`能力点非 85：${aux.capTable.length}`);

// ---------- 第 5 章：模块总览 ----------
const modScopeNote = {
  M1: '三视角业务工作台 + 会签工作台；`M1-03` 仅 `system_admin` 可见，`M1-04` 为会签待办处理入口。',
  M2: '市场侧询盘列表、采集台账、数据源查看；白名单角色可见（`system_admin`/`gm`/`owner` 全开旁路除外）。',
  M3: '销售漏斗主战场：漏斗、分派、背调、跟进、报价、寄样、赢单 7 页；仅销售线角色可见。',
  M4: '经营与专题 BI 看板；白名单 `marketing_manager`/`sales_manager`（叠加 `gm`/`owner` 旁路）及叶子级 `roles` 限定。',
  M5: '人员与客户主数据、管理层人员池；对 `signer` 关闭；`M5-04` 为 `sysOnly`。',
  M6: '规则中心 9 页；对 `signer` 关闭；`M6-09` 全员（除 `signer`）可见，其余规则页限两经理等角色。',
  M7: '知识条目、证据分级验证、RAG 检索、维护与时效；对 `signer` 关闭。',
  M8: '外贸小工具与入站/出境安全检测工具；纯本地计算不落业务库；对 `signer` 关闭。',
  M9: '运维与权限配置中心（10 页）；模块级白名单 `system_admin`（`gm`/`owner` 旁路规则见 3.2），部分页 `sysOnly`。',
  M10: '登录名修改与密码修改（自助账户安全）；密码策略与首登强制改密在此落地。',
  M11: '飞书自建应用、出站通知、临时密码直发与规划中的扫码登录；对 `signer` 关闭。',
};
const modRows = menu.map(
  (mo) =>
    `| ${mo.key} | ${mo.title} | ${mo.items.length} | ${featCountByMod.get(mo.key)} | ${wrapCodes(modScopeNote[mo.key] || mo.desc)} |`,
);

// ---------- 第 6 章：逐模块逐页功能清单 ----------
const renderVisibility = (mo, it) => {
  const parts = [];
  if (it.sysOnly) parts.push('`sysOnly`：仅 `system_admin` 可见可操作（凌驾 `gm`/`owner` 旁路）');
  else if (it.roles?.length) parts.push(`白名单角色：${it.roles.map((r) => `\`${r}\``).join('、')}（叠加模块可见性与系统旁路规则）`);
  else parts.push('缺省继承模块可见性');
  if (it.viewOnly?.length) parts.push(`只读角色：${it.viewOnly.map((r) => `\`${r}\``).join('、')}（` + '页面可见但隐藏写操作，`system_admin`/`gm`/`owner` 不受限）');
  if (it.status !== 'ready') parts.push('**规划中页面**（导航可见并标注规划中，业务功能尚未落地）');
  return parts.join('；');
};

const ch6Blocks = [];
menu.forEach((mo, mi) => {
  const lines = [
    `## 6.${mi + 1} \`${mo.key}\` ${mo.title}`,
    '',
    `模块定位：${wrapCodes(mo.desc)}`,
    '',
    '### 页面清单与功能点',
    '',
  ];
  // 用四级标题或表格？为统一可读性用 ### 页面标题，页面标题与上面 ### 页面清单冲突，改为直接列页：
  lines.pop(); lines.pop(); lines.pop();
  for (const it of mo.items) {
    lines.push(`### \`${it.code}\` ${it.title}`);
    lines.push('');
    lines.push(`- 状态：${it.status === 'ready' ? '已实现（ready）' : '**规划中（planned）**'}；渲染类型：\`${it.render}\`${it.view ? `；工作台视角 \`${it.view}\`` : ''}${it.tool ? `；工具标识 \`${it.tool}\`` : ''}。`);
    lines.push(`- 功能说明：${wrapCodes(it.desc)}`);
    lines.push(`- 可见性与操作范围：${renderVisibility(mo, it)}。`);
    lines.push('');
    lines.push('| 功能点编号 | 功能点名称 | 状态 |');
    lines.push('| --- | --- | --- |');
    for (const f of it.features) {
      lines.push(`| ${f.code} | ${wrapCodes(f.title)} | ${f.status === 'ready' ? '已实现' : '规划中'} |`);
    }
    lines.push('');
  }
  ch6Blocks.push(lines.join('\n').trimEnd());
});

const plannedPageList = plannedPages.map((p) => `\`${p.code}\` ${p.title}`).join('、');
const plannedFeatList = plannedFeats.map((f) => `\`${f.code}\` ${f.title}`).join('、');
const pageTitleOf = (code) => {
  for (const mo of menu) for (const it of mo.items) if (it.code === code) return it.title;
  throw new Error(`未知挂载页 ${code}`);
};
const slotDefs = [
  ['M1-02', 'WorkbenchDemoPanel', '销售日常作业任务聚合、优先级与 SOP 节奏提醒演示'],
  ['M1-04', 'ApprovalDemoPanel', '演示审批中心（报价/会签待办集中处理与一键重置演示数据）'],
  ['M3-03', 'DiligenceDemoPanel', '背调作业清单与分层背调标准演示'],
  ['M3-04', 'FollowupDemoPanel', '72h/1周/2周/1月 跟进节奏、跟进质检与价值点触达演示'],
  ['M3-05', 'QuoteDemoPanel', '报价作业 SOP 步骤、成本/条款核对与审批前置自检演示'],
  ['M3-06', 'SampleDemoPanel', '寄样申请与样品跟进 SOP 步骤演示'],
  ['M3-07', 'WonDemoPanel', '赢单确认核对清单与成交交接 SOP 演示（仅本地，不调 `/won/confirm`）'],
  ['M6-03', 'LeadRuleDemoPanel', '线索分级评分与分派策略改进演示'],
  ['M6-06', 'TimeoutDemoPanel', '阶段超时阈值与预警节奏调整演示（不写 `icap_setting`）'],
  ['M6-09', 'ApprovalParamDemoPanel', '报价分级审批与会签规则参数对比演示（不写正式规则参数）'],
  ['M7-01', 'KnowledgeDemoPanel（与 `M7-02` 共用）', '话术/价值点/条款模板知识卡片在 SOP 中的引用演示'],
  ['M7-02', 'KnowledgeDemoPanel（与 `M7-01` 共用）', '知识证据等级与话术引用校验联动演示'],
];
const slotRows = slotDefs.map(([c, panel, desc]) => `| \`${c}\` | ${pageTitleOf(c)} | ${panel} | ${desc} |`).join('\n');

const md = `# 外贸询盘转化智能平台 ICAP 产品需求文档（PRD）V3.0

> **Export Inquiry Conversion Agent Platform**
>
> 2026年12月

# 一、文档信息

| 项目 | 内容 |
| --- | --- |
| 产品名称 | 外贸询盘转化智能平台 ICAP |
| 文档版本 | V3.0（由 V2.2 全量升版） |
| 撰写日期 | 2026-11-06（V1.0）；2026-12-07（V1.1/V1.2/V1.3 修订）；2026-12-08（V1.4 修订）；2026-12-12（V1.5 修订）；2026-12-22（V2.1 升版）；2026-12-25（V2.2 升版）；2026-12-26（V3.0 升版） |
| 升版口径 | **V3.0 正文（第二章起）全部换算为现行菜单编号并按源码与本地实库 ICAP_pg 对齐需求语义**，不再保留 V1.4/V1.5 旧编号正文；历史编号仅留存在文首「修订记录」与「编号口径对照」两小节供追溯 |
| 设计输入 | 《ICAP系统设计思维导图V3.0》（\`docs/ICAP系统设计思维导图V3.0.pos\`）、《ICAP 系统总体设计说明 V3.0》（\`docs/ICAP_SDD_V3.0.md\`）、《询盘转化 8 级漏斗 13 泳道流程图 V3.0》（\`docs/ICAP_询盘转化8级漏斗_13泳道流程图V3.0.svg\` / \`.png\`）；模块与页面的唯一事实源 = \`apps/web/src/nav/menu.ts\`（11 个一级模块 / 64 个二级页面 / 228 个三级功能点，migration 0087 起） |
| 事实基线 | 本地实库 ICAP_pg：migration 93 个（0001–0087）、57 张表、10 角色（含 \`signer\`）、85 个能力点、\`icap_role_permission\` 344 行（默认表 \`icap_role_permission_default\` 343 行）；后端 39 个控制器 / 261 条路由；库内 \`icap_setting(key='module.numbering')\` 快照仍为 \`V2.2\`（0087 写入的编号口径标识，本次仅文档升版未改库） |
| 产品形态 | AI Agent 平台（Web 工作台 + 自动化流水线 + 开放集成）；企业内部使用，设计目标独立部署于阿里云广州（主）+ 新加坡（跨境采集与交换）双地域 |
| 目标读者 | 产品、研发、设计、测试、外贸业务方（市场部/销售部/管理层） |

## 修订记录

| 版本 | 日期 | 修订内容 |
| --- | --- | --- |
${revRows}
| V3.0 | 2026-12-26 | **正文编号与业务语义全量对齐源码及实库（正式升版）**：① 第六章及全部正文旧编号一次性换算为现行编号（11 模块 / 64 页 / 228 功能点，其中 5 页、13 个功能点为规划中），移除「正文保留 V1.4/V1.5 旧号靠对照表阅读」的旧约定；② 角色由 9 角色更新为实库 **10 角色**（新增 \`signer\` 会签人），3.3 给出全量 **85 能力点 × 10 角色**实库权限矩阵；③ 状态机、跳级/回退/退单、输单与唤醒、9 档超时 SLA、报价分级单节点审批与会签、PI 四方并行会签、赢单 PI 强制归档与服务端硬闸等全部改写为代码实测口径；④ 明确 \`POST /system/won-confirm\` 仅为权限演示桩、正式赢单走 \`POST /won/confirm\`；⑤ 新增 6.12 说明 SOP 业务改进演示层（12 页插槽、22 项改进）为**纯前端本地 Mock**（localStorage \`icap_sop_demo_v1\`），不占菜单编号、不落业务库、不发真实外部消息；⑥ 修正指标口径（取消不存在的 \`deal_record\` 表与「未复核输单不入分母」，改为带非空 reason 的输单事件计分母）与数据实体表（57 张真实表）。同步交付思维导图 V3.0、13 泳道流程图 V3.0、SDD V3.0、DD V3.0 与 SAD V3.0 |

## 编号口径对照（V1.4/V1.5 → V3.0）

> 本节仅供追溯历史文档与旧版代码注释中的编号。**V3.0 正文已不再使用左列旧编号**，直接引用第 5、6 章或《SDD V3.0》§3.4 的现行编号即可。

一级模块映射（左列为历史 V1.4/V1.5 口径，右列为现行 V3.0 口径）：

${mapTable}

补充说明（migration 0087 后现行状态）：
- 原历史「工作日历」独立页已取消，节假日标定、每周工作日与日历列表并入 \`M6-06\` 超时规则页内；原风控/境外审核/审批会签规则顺延为 \`M6-07\`、\`M6-08\`、\`M6-09\`。
- 原历史「系统设置」下的事件委托独立页已并入 \`M6-09\` 审批会签规则台账；原「会签人登记」页并入 \`M5-04\` 其他管理人员。
- 历史 V2.2 时期「M3-02 分派页 5 项收敛为 2 项」等页内演变，现以 \`M3-02\` 在 \`menu.ts\` 中的现行功能点（见 6.3）为准。
- 权威页面/功能点清单见本文第 6 章、《SDD V3.0》§3.4 与《ICAP_DD_V3.0.xlsx》（13 个 sheet，含「三级功能点」228 行与「模块与页面索引」64 行）。

# 二、背景与目标

${sec21to23}

## 2.4 范围说明

**本期做（按当前实现范围）：** 本地账号登录、随机初始密码与首登强制改密、角色化跳转首页（\`M9-08\`）、账户安全（\`M10\`）、飞书通知与临时密码直发（\`M11\`）；全渠道询盘采集与三道关处理、客户画像与结构化（\`M2\`）；八级漏斗跟踪与预警、背调与合规筛查、公私海分派与认领回收、AI 首响与多轮跟进（人机协同）、结构化报价/PI/分级审批与职能会签、寄样管理、赢单/输单归档（\`M3\`）；三视角工作台与会签工作台（\`M1\`）、经营看板与统计（\`M4\`）；人员与客户信息管理（\`M5\`）；规则配置中心（\`M6\`）、知识库（\`M7\`）、外贸工具箱与注入/DLP 检测（\`M8\`）、系统设置（\`M9\`）；以及前端本地运行的 SOP 改进演示层（见 6.12，仅演示不写正式库）。

**本期不做：** 赢单之后的全部履约与成交后事项（订单拆分、生产、采购、出运、报关、结汇、退税核销、定金到账、尾款回款与信用额度释放）——本平台流程终点为 **S8 赢单确认及 PI 凭证归档完成**，归档移交 ERP 后由 ERP 接管履约；独立 CRM 套件（客户主数据在本平台沉淀，外部 CRM 仅双向集成）；主动获客开发信序列与 EDM 营销（规划中方向）。

## 2.5 行业对标与设计增强

对标专业外贸 ERP/CRM 与通用 CRM 的成熟惯例（右列为现行编号落点）：

| 对标对象 | 行业惯例 | ICAP 落地 |
| --- | --- | --- |
| 小满 OKKI CRM | 平台询盘自动归集、公私海规则、客户分层、业务员考核；AI 询盘预处理 | 三道关与采集（\`M2-01\`、\`M2-02\`）+ 分派与公私海规则（\`M3-02\`、\`M6-03\`）+ 客户分级（\`M5-03\`）+ 工作统计（\`M4-04\`） |
| 孚盟 MX / 富通天下 | 询盘要素提取关联商品生成报价草稿；全过程时间轴溯源；查重与回收防撞单 | 询盘结构化（\`M2-01\`）+ 报价草稿与版本对比（\`M3-05\`、\`M8-03\`）+ 查重规则（\`M6-02\`）+ 赢单凭证归档（\`M3-07\`） |
| HubSpot / Salesforce | Lead Scoring、Speed-to-Lead SLA、阶段化 Pipeline 治理、Assignment Rules、输单原因码 | 线索等级规则（\`M6-03\`）+ 阶段超时规则（\`M6-06\`）+ 第四章状态机 + 分派规则（\`M6-03\`）+ 输单原因码（\`M3-07\`） |
| 外贸行业 SOP | 24h 人工级首复；72h—1 周—2 周—1 月跟进节奏；Incoterms 2020；UCP600；大额/赊销先深背调+审批；成交后履约由 ERP 管控 | 业务规则（4.2/4.3）+ 背调（\`M3-03\`、\`M6-04\`）+ 报价要素与审批（\`M3-05\`、\`M6-09\`）+ 赢单门禁（\`M3-07\`） |
| lead response 研究 | MIT/InsideSales：5 分钟 vs 30 分钟响应转化差约 21 倍；Velocify：93% 转化线索在第 6 次触达内被触达 | 超时 SLA 规则（\`M6-06\`）+ 跟进任务与首响倒计时（\`M3-04\`、\`M8-01\`）+ 首响达标监控（\`M4-04\`） |
| 公海治理实务 | 领取后限时未首触自动释放；保护期防抢单；回收率与囤客预警 | 分派与回收参数（\`M6-03\`）+ 分派页公海/私海切换与回收扫描（\`M3-02\`）+ 漏斗与运营指标（\`M4-02\`、\`M4-04\`） |

# 三、用户角色与权限

## 3.1 角色与核心诉求（实库 10 角色）

实库 \`icap_role\` 共 **10 个内置角色**（\`is_system=true\`）。账号人数列为生成时实库快照参考值（随人员开通变动，以实库为准）。

| 角色编码 | 角色名称 | 账号数（快照） | 库内角色说明 | 产品定位与核心诉求 |
| --- | --- | --- | --- | --- |
${roleRows.join('\n')}

补充边界：
- **角色与职级分离**：层级关系取自人员档案的部门/上下级（严格上级判定基于 \`super_id\`/人员层级闭包，而非单纯角色名比较）。
- **\`signer\` 的两种形态**：在 \`M5-04\` 将管理层人员登记入池时，系统自动为其开通/关联账号并补授 \`signer\` 角色（\`INSERT icap_user_role ... 'signer' ON CONFLICT DO NOTHING\`），**保留其原业务主角色**；叠加业务角色后该用户不再是「纯 signer」，不触发纯会签最小面限制。仅当账号唯一角色为 \`signer\` 时，前端只放行 \`M1-04\` 与 \`M10\`，后端 \`PermissionGuard\` 仅放行 \`countersign\` 前缀接口。

## 3.2 权限判定式、可见范围与兼任口径

- **权限矩阵模型**：主体为角色 × 能力点（\`icap_role_permission\` 在线表 344 行；\`icap_role_permission_default\` 默认表 343 行；部分差异来自运行期调整）。每行结论为 \`allow\` 或 \`deny\`，数据范围为四态 \`self\` / \`team\` / \`department\` / \`company\`；**无授权行默认拒绝（deny）**。
- **判定顺序**：① 显式 \`deny\` 优先；② 多角色同时授予同一能力时 \`allow\` 范围取最宽（\`company > department > team > self\`）；③ 能力点未授予即拒绝。\`system_admin\`、\`gm\`、\`owner\` 在前端导航层有「全开旁路」，但 \`sysOnly: true\` 页面/功能仅限 \`system_admin\`（如 \`M1-03\`、\`M5-04\`、\`M9-02\`、\`M9-06\`、\`M9-10\`、\`M11-01\`），后端接口仍独立做能力点与范围校验。
- **范围钳制（\`person.class\` clamp）**：角色配置的 scope 还会按人员层级 \`person.class\` 收敛——0/1 层最高不超过 \`company\`，2 层不超过 \`department\`，3 层不超过 \`team\`，≥4 层收敛为 \`self\`。
- **归属权威**：\`ownership\`（含 \`ownership.sea\` 公私海标记）是客户/线索归属的唯一权威源；\`inquiry.owner_person_id\` 与 \`inquiry.funnel_stage\` 为投影列，由归属同步与事件投影写入，并受数据库触发器 \`trg_inquiry_projection_guard\` 写保护。公海线索 \`sea\` 为公海且无归属人。
- **菜单可见性四级配置**（\`apps/web/src/nav/menu.ts\`）：
  - 模块级/叶子级 \`roles\` 白名单：仅列出的角色可见（\`system_admin\`/\`gm\`/\`owner\` 按导航旁路规则处理）；
  - \`denyRoles\` 黑名单：优先级高于白名单与缺省全开，用于纯 \`signer\` 收口（\`M5\`/\`M6\`/\`M7\`/\`M8\`/\`M11\` 模块级 \`denyRoles: ['signer']\`）；
  - \`sysOnly\`：凌驾 \`gm\`/\`owner\` 旁路，仅系统管理员；
  - \`viewOnly\`：列出的角色可见页面但只读渲染、隐藏写操作（高层三角色不受限）。后端接口仍须独立鉴权，前端隐藏不是安全边界。
- **兼任两层口径（如实区分前端表单与后端能力）**：
  - 前端身份编辑页（\`apps/web/src/nav/specs/shared.ts\`）主角色为单选 \`role\` 字段；
  - 后端 \`identity-admin.service.ts\`（\`requestedRoles\` / \`normalizeRoleAssignment\`）兼容 \`concurrentRoles\` 兼任角色数组：上限 \`MAX_CONCURRENT_ROLES=2\`、同部门线更低层级角色最多 2 个、\`owner\`/\`gm\`/\`system_admin\` 不限线；\`STANDALONE_ROLES=['signer']\` 指业务兼任推导中的独立岗位处理（入池补授 \`signer\` 走单独幂等逻辑，不挤掉主角色，见 3.1）。

## 3.3 能力权限矩阵（实库 85 能力点 × 10 角色）

下表直接导出自实库 \`icap_role_permission\` 与 \`icap_role\` 关联结果（快照见 \`.selftest/dd_aux.json\`）。单元格含义：\`allow(scope)\` = 允许且范围为 scope；\`deny(scope)\` = 显式拒绝；\`—\` = 无授权行（默认拒绝）。

- 维护入口：\`M9-03\` 权限设置（可在线修改并恢复默认矩阵），修改全程写审计。
- 矩阵为运行期事实；若后续在 \`M9-03\` 调整，实时授权以数据库在线表为准。

${capHeader}
${capSep}
${capRows.join('\n')}

## 3.4 身份主数据边界与认证会话

- **身份主数据边界**：\`person\`、\`department\` 为公司人事行政主数据（已迁入 ICAP_pg），本平台**只读引用、不负责维护**；人员花名册页提供「行内添加到系统」开通账号入口（\`M5-01\`/\`M5-02\`）。\`icap_user\`、\`icap_user_role\`、\`icap_role\`、\`icap_role_permission\`、\`icap_session\`、\`icap_password_history\`、\`icap_password_reset\` 等为 ICAP 自建认证授权表，同库部署。
- **口令与密码策略**：Argon2id 为主、bcryptjs 兼容校验；密码策略读 \`icap_setting(key='password.policy')\`（最小长度 10、拒绝弱口令字典、拒绝最近 5 次历史密码、临时密码长度 12、临时密码有效期 24 小时）；新账号/重置后随机临时密码并强制首登改密；改密落点在 \`M10-02\`，登录名修改在 \`M10-01\`。
- **登录防护与会话**（配置落点 \`M9-09\`）：
  - 连续登录失败 5 次锁定 15 分钟；登录失败提示不区分账号不存在与口令错误；
  - 会话 Cookie 为 HttpOnly \`icap_session\`，服务端会话表 \`icap_session\` 可即时吊销；
  - **空闲超时**：运行期实际读取配置键为 \`session.idle_timeout_minutes\`（代码缺省/非法值回落 15 分钟，允许范围 10–60 分钟；**实库当前值为 60 分钟**）。\`login.guard.idleTimeoutMin=30\` 为早期遗留未读取字段，不作为运行口径；
  - **绝对超时**：12 小时；停用账号、重置密码即时失效既有会话；
  - 二次验证码（TOTP/下发与校验验证码）对应 \`M9-09\` 下规划中的二期功能点（见 6.9）。

# 四、核心业务流程与状态机

## 4.1 八级漏斗主链与前进凭证门

主链（\`funnel_stage\` 取值）：\`S1 询盘采集 → S2 询盘审核 → S3 线索分派 → S4 背调 → S5 商机跟进 → S6 报价 → S7 寄样 → S8 赢单\`。
**重要口径**：报价制作、报价审批与 PI 起草/会签主要发生在 **S5 商机跟进期间**，报价审批通过（\`approved\`）是进入 **S6 报价**阶段的前进凭证之一；阶段名称描述的是询盘当前所处业务环节，而非「到 S6 才开始做报价」。

输单 \`lost\` 是**终态标记而非漏斗阶段**（不占用 S1–S8 阶段号）。阶段投影唯一写入来源为漏斗事件投影（\`reproject()\`）。

**服务端前进凭证门（\`packages/domain/src/funnel/stage-gate.ts\` \`EDGE_EVIDENCE\` 精确定义）**：

| 阶段边 | 要求证据（全部满足） | 判定口径 |
| --- | --- | --- |
| S1→S2、S2→S3、S3→S4 | 无 \`EDGE_EVIDENCE\` 硬门 | 仅做状态机、角色边界与参数校验 |
| S4→S5 | \`diligence\` + \`firstResponse\` | 背调报告审核状态为 \`approved\` 或 \`overridden\`；存在 \`kind=first_response\` 且已实际发出（\`sent_at\` 非空）的 \`inquiry_draft\` |
| S5→S6 | \`quotation\` | 存在审批通过（\`approved\`）或已覆盖放行（\`overridden\`）的报价单 |
| S6→S7 | \`sample\` | 存在有效寄样记录（\`sample_record\`） |
| S7→S8 | \`quotation\` | 存在审批通过的报价单 |
| S5→S8、S6→S8 | S5→S8：\`firstResponse\` + \`quotation\`；S6→S8：\`quotation\` | 跳级赢单同样必须满足报价凭证门（S5 直跳 S8 另需首响已发出） |

补充：触达门 \`evaluateOutreach\` 比阶段门更严——只认 \`approved\` 且背调**无红线（无 redline）**；阶段门对 \`approved\` 或 \`overridden\` 均认可。门未满足时服务端返回 409 \`STAGE_GATE_MISSING\`。

## 4.2 状态机、子阶段、退单、输单与超时 SLA

**状态机合法跃迁规则**（\`submitStageEvent\` 执行顺序：reason 必填 400 → \`from='lost'\` 409 → 参数与角色边界 403 → 状态机/子阶段合法性 → \`evaluateStageGate\` 凭证门 409 \`STAGE_GATE_MISSING\` → 写 \`funnel_event\` + \`reproject()\`）：

- **相邻推进**：默认仅允许按主链相邻阶段前进（如 S1→S2、S2→S3 等）。
- **允许跳级**：仅 \`S6→S8\` 与 \`S5→S8\`（仍需满足对应 \`EDGE_EVIDENCE\` 凭证）。
- **允许回退**：仅 \`S6→S5\`（落 S5 子阶段 \`S5-3\`）与 \`S7→S6\`。
- **S5 子阶段**：\`S5-1\`（初次响应）/\`S5-2\`（需求确认与方案）/\`S5-3\`（商务推进与谈判）只许**相邻推进**；进入 S5 时可落 \`S5-1\` 或 \`S5-2\`；从 S6 回退（\`from='S6'\`）只落 \`S5-3\`。
- **角色边界**：\`FULL_STAGE_ROLES\`（\`owner\`/\`gm\`/\`system_admin\`/\`sales_rep\`/\`sales_supervisor\`/\`sales_manager\`）可操作全链阶段；市场三角色（\`ops_specialist\`/\`ops_supervisor\`/\`marketing_manager\`）仅可操作 S1–S2 区间，越界返回 403 \`STAGE_OUT_OF_SCOPE\`。所有推进/回退须填写非空 reason（空理由 400）。
- **退单（\`classifyReturn\`）**：S4–S7 可退单回 \`S3\`（释放当前业务处理，重回线索分派池逻辑）；S3 退单释放归属回公海；S1/S2 尚未分派、无归属单可退；S8 赢单与 \`lost\` 终态不可退单。
- **输单（\`isTerminalLost\`）**：S1–S7 支持自动规则或人工标 \`lost\`（必须带非空 reason）；S8 仅允许人工标记，自动标输单返回 409 \`LOST_NOT_ALLOWED\`。进入 \`lost\` 后任何 \`from='lost'\` 的阶段跃迁一律 409。
- **输单复核与唤醒的真实口径**：带非空 reason 的 \`to_stage='lost'\` 事件记为 \`lost_reviewed\` 并计入赢单率分母；代码中**没有**独立的「输单主管复核 ≤2 工作日」状态字段。菜单中 \`M3-07-03\` 文案「可唤醒」指**输单后重新开发只能另起新线索轮次并关联原客户**，\`lost\` 状态本身不可唤醒回原阶段。
- **唯一的 \`revive\` 事件**：位于 \`triplegate.service.ts\`——已软删（\`deleted_at\` 非空）的询盘被同 \`channel + external_ref\` 重新采集命中时，清除软删标记并写入 \`from=null → to='S1'\` 的 \`revive\` 事件回 S1（不是从 lost 唤醒）。
- **软删与唯一性**：核心业务表采用软删除（\`deleted_at\`）配合**部分唯一索引（\`WHERE deleted_at IS NULL\`）**，保证软删记录不阻塞同外部键新单重采；漏斗事件等仅追加（append-only）表由触发器禁止 UPDATE/DELETE。

**超时 SLA 9 档规则**（\`TIMEOUT_STAGE_KEYS\` 与 \`DEFAULT_STAGE_TIMEOUT_RULES\`，计时单位区分工作小时/工作日，维护落点 \`M6-06\`）：

| 阶段键 | 默认完成时限（complete） | 默认预警时限（warn） | 说明 |
| --- | --- | --- | --- |
| S2 | 1 工作小时（complete:1h 口径见下注） | 0.5 小时 | 代码默认结构按小时/天对象存储，见下注 |
| S3 | 1 天 | 2 小时 | 分派处理时限 |
| S4 | 4 小时 | 1 小时 | 背调时限 |
| S5-1 | 1 天 | 2 小时 | S5 子阶段独立计时 |
| S5-2 | 7 天 | 3 天 | 同上 |
| S5-3 | 14 天 | 7 天 | 同上 |
| S6 | 14 天 | 7 天 | 报价阶段停留 |
| S7 | 14 天 | 7 天 | 寄样阶段停留 |
| S8 | **null（不设时限）** | **null（不设时限）** | 赢单为终态，不触发停滞超时 |

> 精确默认值以 \`packages/domain/src/funnel/stage-timeout.ts\` 的 \`DEFAULT_STAGE_TIMEOUT_RULES\` 结构为准（S2 默认 \`{complete:1h, warn:0.5h}\` 等，S8 为 \`{complete:null, warn:null}\`）。在线覆盖值存于 \`icap_setting(key='funnel.stage_timeout')\`（实库当前存有 S5-1 \`{warn:{work_hours,2}, complete:{work_days,1}}\` 等覆盖项）。
>
> **工作日历优先级**：逐日标定 \`work_calendar\` 记录 > 每周规则 \`calendar.week_rule\` > 内置回落（周一至周五 09:00–18:00 Asia/Shanghai，回落时标记 \`source=fallback\`，窗口长度 9 小时）。工作日历维护落点在 \`M6-06\` 页内（独立工作日历页已随 migration 0087 取消）。

## 4.3 报价、PI 会签与赢单门禁（代码实测口径）

### 4.3.1 报价分级审批与会签

- **实时读取规则参数**：报价提交时实时读取 \`M6-09\` 维护的规则参数 \`quotation.tier\` 的 \`rules.when\`（实库默认：\`discountSelfMax=0.05\`（自决折扣上限 5%）、\`discountSupervisorMax=0.1\`（10%）、\`amountGmMinUsd=50000\`（5 万美元以上升级总经理）、\`highRiskPayments=['high','extreme']\`（高风险付款方式升级）、\`taxInclusiveUplift=true\`）。
- **分级结论与审批节点**：
  - \`self\` 档或规则停用：跳过业务审批流，生成 \`self\` / \`approved\` 的自决留痕节点（**自决 = 免他人审批但必须留痕**）；
  - 非自决档：只创建 **1 个** \`kind='supervisor'\` 业务审批节点——总经理档（\`tier='manager_gm'\`）派给 \`gm\` 角色，其余派给 \`sales_supervisor\` 角色（不是逐级多人串联）；
  - 批准时强制 \`approverValid\`：审批人须为报价归属人的**严格上级**且不得自审。
- **报价职能会签（\`quotation.countersign.*\` 实时读取启停与 \`applyTo\`）**：
  - \`finance\` 财务必签；\`product\` 产品仅在 \`non_standard\`（非标）场景加签；
  - 会签人取自报价会签人员池（\`quotation_signer\` 等配置）；若某职能无人可派，按 \`sales_manager → gm → owner\` 顺序升级兜底；
  - 报价会签节点本人在 \`M1-04\` 会签工作台处理；**全部节点通过后报价才终批为 \`approved\`**，方可作为 S5→S6 前进凭证。
- **合规独立拦截**：禁运/制裁/DDP 等硬性合规拦截走独立的 \`compliance.block_manual\`（\`M9-07\` 跨境合规门禁联动），不因报价自决而豁免。

### 4.3.2 PI 制作与四方并行会签（pi-form.service.ts）

- PI 记录存于 \`pi_record\`，会签节点存于 \`pi_countersign_node\`；配置键 \`pi.countersign\`（migration 0083 已将原「合同会签」合并进 PI 会签）。
- **PI 要素不完整**：提交返回 400（\`PI_INCOMPLETE\`）。
- **实时读取台账门槛**：实库当前 \`pi.countersign\` 配置为 \`enabled=true, mandatory=false, minAmountUsd=0\`。若配置停用或未达金额门槛（\`mandatory=false\` 且未触发条件）→ 直接生效并记录告警审计；触发会签时一次性并行创建 **4 个会签节点**：\`finance\`、\`legal\`、\`product\`（前三者取各自人员池）、\`gm\`（直派 \`gm\` 角色账号，缺位时回落 \`owner\`）。
- **结果收口**：4 个节点全部放行 → PI \`approved\`（注意：**PI approved ≠ 赢单**，仅代表单据可对外确认）；任一节点否决 → 整单 PI \`rejected\`，其余未处理节点置 \`cancelled\`。

### 4.3.3 赢单顺序、硬闸与输单边界

**正式业务赢单链路**（前端 \`nav/specs/conversion.ts\` 提交至 \`POST /won/confirm\`，门禁面板组件 \`WonGatePanel\` 调 \`GET /won/checklist\` 或对应 POST \`/won/checklist\` 查询清单）：

1. **前置条件**：客户确认成交（回签 PI 或同等凭证）并录入赢单原因（\`reason\` 必传）；
2. **服务端 \`POST /won/confirm\`**（挂能力点 \`won:confirm\`，见 \`won.controller.ts\` / \`won.service.ts\`）：
   - \`checklist\` 与 \`confirm\` 内部均先执行 \`#savePi\`：**强制非空校验 PI 凭证**——\`pi.name\` 为空返回 400「请上传 PI / 合同凭证」；\`pi.data\` 为空、非 base64、解码后为空 buffer、超过 \`MAX_PI_BYTES\`（5MB）或 MIME 非图片/PDF 均返回 400；校验通过后以 \`INSERT ... ON CONFLICT (org_id, inquiry_id) WHERE deleted_at IS NULL DO UPDATE\` 覆盖写入 \`won_pi_record\`；
   - 随后调用 \`funnel.submitStageEvent\`（\`triggerType='manual'\`），依次通过 reason 校验、角色边界、状态机（S7→S8 相邻或 S5/S6→S8 允许跳级）、输单终态检查与 \`evaluateStageGate\` 前进凭证门（须已有 \`approved\`/\`overridden\` 报价凭证）；
   - 成功后在 \`funnel_event\` 落 S8 事件并 \`reproject()\` 更新投影，\`won_pi_record\` 留存凭证。

**服务端硬闸 vs 前端展示口径（必须区分）**：

| 层面 | 实际行为 |
| --- | --- |
| 服务端硬闸 | ① 能力点 \`won:confirm\`（实库默认：\`sales_supervisor\` 为 team、\`gm\`/\`owner\`/\`system_admin\` 为 company、\`sales_rep\` 为 deny(self)、\`sales_manager\` 无授权行默认 deny）；② 必传 PI 文件（名称/base64/MIME/≤5MB）与非空 \`reason\`；③ 角色边界与状态机合法跃迁；④ \`stage-gate\` 前进报价凭证门。**服务端 \`won.service.ts\` 不调用 6 项 \`evaluateWonGate\`，也不逐单硬编码 \`isStrictSuperior\` 校验** |
| 前端 \`WonGatePanel\` 展示 | 调用 \`evaluateWonGate\` 等展示 6 项 Checklist 供核对，**不阻断提交按钮**（真正拦截由服务端完成）。6 项中 \`paymentTermsConfirmed\`、\`depositReceived\`、\`shipmentPlanReady\` 3 项当前硬编码为 \`false\`（定金到账与出运计划属 ERP 范畴，仅作核对提醒）；\`backgroundCleared\` 前端展示条件为 \`!redline\` 且背调 \`approved\`/\`overridden\`（比阶段门多了「无红线」要求） |
| \`POST /system/won-confirm\` | **确实存在该路由**（\`apps/icap-api/src/auth/system.controller.ts\` \`@Controller('system')\` + \`@Post('won-confirm')\` + \`@RequireCapability('won:confirm')\`），但函数体仅为 \`void body; return { ok: true };\`——是 **WP-02A 权限演示桩**：不保存 PI、不改漏斗状态、不做任何凭证门校验。**前端正式赢单不调用它**，任何集成方也不得把它当业务赢单接口 |

菜单文案差异说明：\`M3-07\` 下赢单门禁三级标题含「严格上级确认」、输单标题含「主管复核 · 可唤醒」，属历史保留标题文字；运行期真实语义以本节服务端代码口径为准（\`M5-04\`/\`M6-09\` 配置的审批人严格上级规则作用于报价审批，赢单服务端按 \`won:confirm\` scope 与凭证门判定）。

**流程终点与履约边界**：本平台流程止于 **S8 赢单确认 + PI 凭证归档**。定金到账、尾款、信用额度释放、生产排产、采购、出运报关、结汇退税均归属外贸 ERP/财务系统，ICAP 不登记、不跟踪、不设对应指标（\`WonGatePanel\` 中的定金/出运项仅为人工核对展示且硬编码未勾）。

## 4.4 合规、知识门控与安全护栏

- **入站三道关**：过滤（垃圾/同行/黑名单/钓鱼拦截，\`compliance_rule\` 与规则设置 \`M6-01\`/\`M6-02\`）→ 识别（要素抽取与评分分级 \`M6-03\`）→ 查重（身份归一与客户撞单合并，合并须谨慎、疑似重复交人工复核 \`review_queue\`）。
- **合规筛查与红线**：背调（\`M3-03\`）结合制裁名单、出口管制、国别风险（\`M6-04\`/\`M6-07\` 规则）给出绿/黄/红评级；红线客户阻断正常触达（\`evaluateOutreach\`）与推进，须按授权走 \`overridden\` 或拦截流程。
- **知识门控**：承诺类输出（报价、交期、认证、条款）仅允许引用 \`M7\` 中已验证且在有效期内的知识条目（\`knowledge_entry\` 证据分级，验证记录 \`knowledge_verification\`，引用关系 \`knowledge_reference\`）；AI 缺成本或税则依据时输出「待核价」标记，**禁止编造价格与税率数字**。
- **Agent 安全护栏**：入站提示词注入清洗、出站 DLP 防泄漏（本地识别，工具箱提供检测工具 \`M8-06\`/\`M8-07\`）、三态权限策略（allow/ask/deny）系统级强制执行、凭据占位符化与使用点解密、全链路 \`agent_audit_event\` 审计与熔断开关（\`M9-05\` 安全护栏、\`M9-10\` 模型选择配置）。

## 4.5 SOP 改进演示边界（引用说明）

销售 SOP 作业本对比产出的 22 项流程改进（MD0–MD4 演示切片）当前以**纯前端本地 Mock** 形式挂载在既有页面的插槽中（不占菜单编号、不写正式业务表、不发真实邮件/WhatsApp/飞书、不调 \`/won/confirm\` 或漏斗事件接口）。具体插槽位置、localStorage 键与重置行为见 **6.12**。

# 五、功能架构总览（对齐 menu.ts）

现行导航体系来自 \`apps/web/src/nav/menu.ts\`：一级模块 \`M1..M11\`（数组顺序即模块号，共 **11** 个），二级页面 \`items[].code\`（共 **64** 页），三级功能点 \`features[].code\`（共 **228** 项），合计 **303** 个合法编号。

编号与「规划中」约定：
- \`status='ready'\` 为已实现页面/功能点；\`status='planned'\` 在导航与功能点编号条中标注「规划中」，点击不进入未实现的假业务数据流（或仅展示规划说明）。
- **5 个规划中二级页面**：${plannedPageList}。
- **13 个规划中三级功能点**：${plannedFeatList}。

| 模块编号 | 模块名称 | 二级页数 | 三级功能点数 | 定位与边界 |
| --- | --- | --- | --- | --- |
${modRows.join('\n')}
| 合计 | — | 64 | 228 | — |

# 六、功能需求清单（现行编号全量）

> 本章逐页列出 \`menu.ts\` 的页面描述与三级功能点，标题/名称与 \`menu.ts\` 严格一致（自检零漂移）。各页 API 路由映射详见《SDD V3.0》§3.4 与 §15。

${ch6Blocks.join('\n\n')}

## 6.12 SOP 业务演示层说明（纯前端本地 Mock，不占菜单编号）

为支撑《销售SOP作业本-佳兴》对比结论的评审与培训演示，仓库在 \`apps/web/src/demo/sop/\`（20 个源文件）实现了 SOP 改进演示层，并通过页面插槽组件 \`<SopDemoSlot itemCode={item.code} readOnly={readOnly} />\` 挂载到既有功能页（\`FeaturePage.tsx\`）。

**硬边界（验收必须遵守）**：
1. **纯前端本地状态**：使用 zustand + \`localStorage\`（键名 \`icap_sop_demo_v1\`）持久化演示数据，**不写正式业务数据库**，不在 57 张业务表中产生记录；
2. **零外部副作用**：不发送真实邮件、WhatsApp 或飞书消息，不调用正式赢单接口 \`/won/confirm\` 或漏斗事件接口 \`/funnel/event\`；所有「审批通过/发送触达」均为本地演示状态流转；
3. **不占编号**：插槽挂在既有页面上，不在 \`menu.ts\` 新增菜单或功能点编号；审批演示可在演示审批中心重置回初始样例；当宿主页面传入 \`readOnly=true\` 时插槽同步只读；
4. **覆盖范围**：SOP 表 2 的 22 项改进（MD0–MD4）以可交互原型方式呈现规则与流程差异，后续是否正式落库另行立项评审（见 SDD §15.4 与《ICAP_SAD代码结构说明V3.0.md》对应说明）。

**插槽挂载对照表**（由 \`apps/web/src/demo/sop/SopDemoSlot.tsx\` switch 分发，共 12 个挂载页、11 个演示面板；未命中页面返回 \`null\`）：

| 挂载页面编号 | 挂载页面名称 | 演示面板组件 | 主要演示内容（22 项改进切片） |
| --- | --- | --- | --- |
${slotRows}

注：上表第二列为对应挂载页的当前正式页面名称（直接取自 \`menu.ts\`）；插槽组件的 switch 键为页面编号（\`itemCode\`）。

# 七、非功能需求

| 类别 | 要求 |
| --- | --- |
| 性能 | 消息入库 ≤1 分钟；三道关 ≤5 分钟；AI 首响草稿 ≤5 分钟；客户 360 视图 ≤2 秒；快速背调 ≤60 秒；报价评分响应 ≤3 秒；看板延迟 ≤5 分钟（物化视图 \`mv_funnel_stage\` 支撑漏斗聚合） |
| 并发 | 支持 50 个业务人员同时在线；日均处理 5000+ 条消息；峰值采集按渠道并发上限配置，可手工增加容器副本弹性扩容 |
| 可用性 | 核心服务 99.9%（**计划内升级窗口除外**）；渠道断连自动重试与告警；AI 服务降级为模板 + 人工兜底；跨境摆渡失败进入 DLQ 不丢数据 |
| 多语言 | 界面中/英；AI 沟通覆盖英/西/法/阿/日/韩/德/葡/俄等主流语种；报价与 PI 支持双语输出 |
| 安全 | 传输与存储加密（TLS1.2+、SSE-KMS）；RBAC 最小权限 + 四态数据范围；敏感字段按角色脱敏；审计日志保留 ≥2 年 |
| 身份与认证 | 口令 **Argon2id（首选）+ bcryptjs 兼容校验**（\`icap_user\` 自建表，人事 \`person\`/\`department\` 只读引用），全链路不落明文不回显；随机初始密码（12 位）+ 首登强制改密；密码策略 \`password.policy\`（≥10 位、弱口令字典、最近 5 次历史）；**登录失败 5 次锁定 15 分钟 + 来源 IP 限流**；会话 **空闲超时读 \`session.idle_timeout_minutes\`（缺省/回落 15 分钟，可配 10–60 分钟，实库当前 60 分钟）/ 绝对超时 12 小时**双超时、服务端可即时失效；Cookie \`HttpOnly\` + \`Secure\` + \`SameSite\`；状态变更接口 CSRF 防护；管理端敏感操作二次因子规划（二期验证码见 \`M9-09\` 规划项）；登录失败不区分账号不存在/口令错误；落点见 \`M9-08\`、\`M9-09\`、\`M10-01\`、\`M10-02\` |
| 数据权限 | 可见范围按「角色能力点 scope + 人员层级 \`person.class\` 钳制 + 上下级闭包（\`icap_user_closure\`）」后端计算；多角色按 3.2 判定式合成（deny 优先 → allow 范围取最宽 → 默认拒绝）；逐请求复核；越范围 403；公海按规则可见、私海范围内可见 |
| 飞书集成 | 企业自建应用为唯一集成身份（\`M11-01\`）；出站仅摘要 + 回链、客户 PII 全文默认不出域（临时密码私聊直发 \`M11-03\` 为受控例外）；事件 \`message_id\`/\`event_id\` 幂等去重（\`feishu_event\`）；飞书不可用回落邮件/站内通知 |
| 部署 | 企业内部使用；设计目标为阿里云广州（主）+ 新加坡（跨境采集）双地域；应用容器化（Docker Compose 部署于云服务器 ECS），升级采用低峰停服窗口（单次 ≤10 分钟）+ 镜像版本号回退，不要求零停机热切换；主库 PostgreSQL 16（含 pgvector 扩展），本地实库为 \`ICAP_pg\` |
| 跨境合规 | PIPL/GDPR/新加坡 PDPA 设计先行；出境数据最小化（仅非个人检索键）；出境清单审计 ≥2 年；营销许可与退订管理（\`consent_record\`）；**PIA 个人信息保护影响评估与法定出境路径判定为真实客户数据跨境启用前的门禁**（未出具前仅用脱敏样本联调），由 \`M9-07\` 跨境合规门禁与 \`compliance_gate\` 管控 |
| 合规与备案适用性 | 系统仅企业内部使用、默认内网/VPN 准入：ICP 备案与经营性许可不适用；等级保护定级备案与测评（建议二级自评估、三级待管理层确认）、数据出境合规路径三选一（安全评估 / 标准合同备案 / 个人信息保护认证）、员工个人信息处理告知同意须列为上线前置项并明确责任人 |
| 知识治理 | 对外承诺类生成仅引用 \`M7\` 已验证且未过期知识（\`knowledge_entry\` 证据分级与有效期）；引用溯源率 100%；知识变更版本化留痕 |
| 可解释性 | 分级/背调/分派/查重/AI 回复均附理由与证据来源；关键对外输出人工审定后发送；Agent 决策可按 traceId 回放 |
| 移动端 | 核心工作台、会签（\`M1-04\`）与审批提醒移动端响应式 Web 可用 |
| Agent 运行安全 | 执行前拦截为系统级强制（独立于模型判断）；三态策略（allow/ask/deny）不可被终端用户绕过；技能/MCP 安装前静态 + 动态检测与白/黑名单；\`M9-05\` 安全护栏与 \`M8-06\`/\`M8-07\` 检测工具联动 |
| 数据防泄 | 进模型上下文前本地 DLP 识别与脱敏/拒绝；凭据占位符化、使用点临时解密不留存 |
| 可恢复 | 软删除优先（\`deleted_at\`）+ 部分唯一索引；批量阈值操作审批；报价/PI 版本链与审批留痕不可物理删除；企业级备份兜底 |
| 可追溯 | 意图→规划→工具→产出全链路审计（\`agent_audit_event\`）；业务状态变更全量入 \`funnel_event\` / \`approval_node\` 事件流；拦截与放行可解释可导出 |

# 八、技术架构与数据概览

| 层级 | 技术选型 | 说明 |
| --- | --- | --- |
| 前端层 | React 18 + TypeScript + Vite + Ant Design + zustand（\`apps/web\`，\`src\` 下 107 个文件） | 路由与权限驱动来自 \`nav/menu.ts\` 与 \`nav/specs/*\`（specs 10 个文件）；\`pages/ops\` 33 个运营业务页组件；SOP Mock 位于 \`src/demo/sop/\`（20 文件） |
| 接入层 | 邮箱 IMAP/API、B2B 平台、官网 Webhook、WhatsApp 等渠道适配；境外采集经 \`apps/crawler-worker\`（4 个源文件，新加坡节点设计目标） | 渠道适配器插件化；统一入 \`inquiry_raw\` → \`inquiry\`；跨境任务经 \`ferry_task\` 与 OSS CRR/HTTPS 回调 |
| 业务服务层 | NestJS（\`apps/icap-api\`：39 个控制器、43 个 provider、261 条路由、119 个 TS 文件含 26 个测试文件） | 身份与授权中间件前置（SessionGuard → PermissionGuard 能力点与 scope → 业务处理）；赢单/报价/PI/会签领域服务模块化 |
| 领域内核层 | 纯 TypeScript 领域包 \`packages/domain\`（109 个 TS 文件含 44 个测试文件、724 个单测） | 状态机、\`stage-gate\` 凭证门、\`stage-timeout\`、报价分级、权限判定式等纯函数内核，前后端/测试共享口径 |
| Agent 层 | \`apps/agent-core\`（5 个源文件含 1 个护栏测试文件）+ 领域侧 Agent 策略（\`agent_policy\`、\`agent_model_config\`） | 12 类 Agent 能力方向（见 8.4 人机协同边界）；模型配置在 \`M9-10\` |
| 数据层 | PostgreSQL 16（ICAP_pg，57 张基础表 + 1 个物化视图 \`mv_funnel_stage\`）+ Redis/BullMQ + \`outbox_event\` 事务性发件箱 + OSS | 38 个外键、146 个 CHECK 约束、45 个触发器（含 \`trg_inquiry_projection_guard\` 投影写保护与仅追加表保护）；migration 93 个（0001–0087） |
| 契约与数据库包 | \`packages/contracts\`（共享枚举与 DTO 契约）、\`packages/db\`（SQL 迁移与连接池） | 状态枚举、能力点与路由契约统一维护 |
| 通知层 | 飞书企业自建应用机器人（\`M11\`）+ 邮件通知回落 | 审批/预警/临时密码多通道触达；出站事件同事务写 \`outbox_event\` 防「先写库后发消息」丢失 |

${sec81}

## 8.2 核心数据实体（实库 57 表 ER 概览）

以下实体名均为实库真实表名（完整 57 表、944 列、外键与索引定义见《ICAP_DD_V3.0.xlsx》，13 个 sheet）：

| 实体（表名） | 用途与核心内容 | 关联与边界 |
| --- | --- | --- |
| 客户 \`customer\` / 联系人 \`contact\` | 客户主数据（公司名、国家、等级、画像、拉黑状态等）与联系人（职位、邮箱/电话等验证状态） | 1 对多关联询盘、报价、背调；归属权威在 \`ownership\` 而非客户表冗余字段 |
| 询盘 \`inquiry\` / 原始询盘 \`inquiry_raw\` | 询盘主表（渠道、\`channel + external_ref\` 外部键、评分等级、\`funnel_stage\` 投影、\`owner_person_id\` 投影、\`stage_entered_at\`、\`deleted_at\` 软删）与采集原始报文 | \`funnel_stage\` 与 \`owner_person_id\` 为投影列，禁止业务直写（\`trg_inquiry_projection_guard\`） |
| 漏斗事件 \`funnel_event\` | 不可变阶段事件（from_stage/to_stage、trigger_type、操作人、reason、traceId、时间戳） | 唯一阶段事实源；S8 与 \`lost\` 事件分别驱动赢单率与成交周期口径；仅追加 |
| 归属 \`ownership\` | 客户/询盘归属唯一权威（\`owner_person_id\`、\`sea\` 公海/私海标记、保护期、归属来源、回收记录） | 变更同事务写 \`outbox_event\` 驱动投影同步 |
| 草稿与触达 \`inquiry_draft\` / \`send_exception\` | AI 首响/跟进/报价等草稿（\`kind\`、正文、审定状态、\`sent_at\` 实际发送时间）；发件异常记录（\`send_exception\` 已退役归档保留） | 阶段门 \`firstResponse\` 证据直接读 \`inquiry_draft\`（\`kind=first_response\` 且 \`sent_at\` 非空） |
| 报价 \`quotation\` / 报价会签 \`quotation_signer\` | 报价单（版本链、产品明细、币种、Incoterms、折扣、成本与付款风险、审批状态等）与会签职能人员池配置 | 报价审批业务节点入 \`approval_node\`（\`kind='supervisor'\` 或会签节点）；\`approved\` 为 S5→S6 凭证 |
| 通用审批 \`approval_node\` / \`approval_item\` | 业务审批节点（类型、处理人、结论、意见、阈值快照）与统一审批/待办事项（工作台与会签待办聚合） | 报价、规则变更等审批共用节点模型 |
| PI 单据 \`pi_record\` / PI 会签 \`pi_countersign_node\` | PI 表单与版本（条款、金额、状态 approved/rejected 等）与四方并行会签节点（finance/legal/product/gm） | PI \`approved\` 不等于赢单；赢单凭证独立存 \`won_pi_record\` |
| 赢单凭证 \`won_pi_record\` | 赢单 PI/合同归档凭证（文件 base64/二进制与元数据，≤5MB、图片/PDF） | 唯一约束 \`(org_id, inquiry_id) WHERE deleted_at IS NULL\`，赢单提交时 \`#savePi\` 覆盖写 |
| 样品 \`sample_record\` | 寄样记录（费用、样品 PI、物流单号、签收与反馈等） | 作为 S6→S7 的 \`sample\` 前进凭证 |
| 背调报告 \`background_report\` | 背调报告（渠道方案、证据项、绿黄红评级、红线标记、审核状态 approved/overridden 等） | 阶段门 \`diligence\` 与触达门 \`evaluateOutreach\` 的事实源 |
| 分派规则与画像 \`assign_rule\` / \`assign_profile\` | 分派匹配规则与人员分派画像（语言、区域、产品线、负载上限等） | 供自动分派与负载均衡；改派/认领写 \`ownership\` |
| 规则与风控 \`compliance_rule\` / \`compliance_gate\` / \`risk_gate_config\` / \`rule_change_request\` | 过滤/查重/背调/合规规则参数、跨境合规门禁记录、风控闸门配置与规则变更审批申请 | 规则版本化与试算；非法值回落默认并带告警 |
| 配置快照 \`icap_setting\` | 键值型系统配置（实库 10 个键，如 \`funnel.stage_timeout\`、\`calendar.week_rule\`、\`quotation.tier\`、\`quotation.countersign.*\`、\`pi.countersign\`、\`session.idle_timeout_minutes\`、\`password.policy\`、\`module.numbering\` 等） | 多数业务参数运行时实时读取；库内 \`module.numbering\` 快照仍为 \`V2.2\` |
| 工作日历 \`work_calendar\` | 逐日工作日/节假日/调休标定与工作时段 | 维护入口在 \`M6-06\` 页内；SLA 计时优先于周规则与内置回落 |
| 人事主数据 \`person\` / \`department\` | 公司人事行政主数据（姓名、部门、层级 \`class\`、上下级等） | **只读引用**，不在本平台维护；层级关系决定严格上级与 scope clamp |
| 用户与权限 \`icap_user\` / \`icap_role\` / \`icap_user_role\` / \`icap_user_closure\` / \`icap_role_permission\` / \`icap_role_permission_default\` | 自建账号（口令哈希、锁定、状态、\`super_id\` 等）、10 角色、用户-角色多对多、层级闭包表、在线权限矩阵与默认权限矩阵（\`signer\` 行含于其中） | 权限判定实时读在线表；角色可经 \`M5-04\` 入池幂等补授 \`signer\` |
| 会话与口令安全 \`icap_session\` / \`icap_password_history\` / \`icap_password_reset\` / \`icap_verify_challenge\` | 服务端会话（空闲/绝对超时、吊销）、历史口令哈希（拒绝近 5 次）、密码重置令牌/临时密码记录、验证挑战（二期预留） | 重置与停用即时失效会话；不落明文口令 |
| 工作台与待办 \`review_queue\` / \`workbench_task_config\` | 审核/升级队列（\`escalate_leader\`、\`escalate_admin\` 等队列类型）与工作台任务定义配置 | 支撑 \`M1\` 三视角工作台与 \`M9-04\` 任务定义配置（见《工作台任务定义说明》归档文档） |
| 采集与跨境摆渡 \`collection_source\` / \`ferry_task\` / \`sg_review_staging\` | 数据源接入配置（健康度、限流、场景 \`inquiry_collect\` 等）、跨境摆渡任务状态机（租约、attempt、DLQ）与新加坡采集审核暂存 | 权威状态在广州主库；摆渡失败重试入 DLQ |
| 审批会签与事件委托 \`event_delegation\` | 审批/会签委托记录（原独立「事件委托」菜单已并入 \`M6-09\` 台账） | 仅做处理权委托留痕，不绕过服务端权限判定 |
| 合规同意 \`consent_record\` | 营销许可、触达同意与退订记录 | 出站营销/触达合规校验 |
| Agent 治理 \`agent_audit_event\` / \`agent_policy\` / \`agent_model_config\` / \`agent_review_log\` / \`advisory\` | Agent 全链路审计、三态护栏策略、模型选择配置、人工复核记录与建议卡 | 建议卡采纳后才生成正式业务动作；全程 traceId 可回放 |
| 知识库 \`knowledge_entry\` / \`knowledge_reference\` / \`knowledge_verification\` | 知识条目（类型、多语言内容、证据等级、有效期、版本）、引用关系与验证记录 | \`M7\` 唯一知识主数据；报价/话术引用不复制原文 |
| 飞书与异步 \`feishu_event\` / \`outbox_event\` | 飞书入站/出站事件幂等与审计、事务性发件箱 | 先同事务写 outbox，再由 relay 投递队列/外部渠道 |
| BI 数据集与快照 \`data_snapshot\` / \`external_bi_dataset\`（物化视图 \`mv_funnel_stage\`） | 看板数据快照、外部 BI 导入数据集与漏斗阶段物化视图 | 支撑 \`M4\` 经营看板与 \`M4-07\` 资料导入 |
| 元数据 \`icap_schema_migrations\` | 数据库 migration 执行记录（93 条） | 版本追溯，不含业务逻辑 |

${sec84}

# 九、指标体系

| 类别 | 核心指标 |
| --- | --- |
| 获客 | 各渠道线索量、有效率、CAC、三道关拦截率、查重合并率 |
| 转化 | 首响时长与达标率（口径见 9.1）、询盘→报价率、报价→赢单率、寄样转化率、成交周期（止于 S8 赢单）、各阶段转化率与停留时长 |
| 跟进 | 跟进覆盖率（目标口径见 9.1）、跟进任务到期执行率、SLA 达标率（按 \`M6-06\` 工作日历计时） |
| 漏斗健康 | 阶段自动更新率、停滞黄/红预警数、跳级/回退留痕率、输单原因分布、赢单率（人/组/渠道/国别） |
| 风控 | 背调覆盖率、红线拦截数、高风险付款审批率、欺诈拦截数、制裁筛查覆盖率 |
| 资产 | 客户入库率、撞单拦截数、公海流转率、回收率、离职交接完整率 |
| AI 质量 | 识别准确率/召回率、分级人工一致率、回复事实准确率、人工修改率、接管率 |
| 知识治理 | 知识验证覆盖率、过期知识引用数（应为 0）、承诺类输出引用溯源率（100%）、检索命中率 |
| 安全 | 高危动作前置拦截率、拦截/放行留痕率、注入识别率、越权访问拦截数（全部 403）、回滚成功率 |
| 身份与权限 | 无身份可访问业务接口数（应为 0）、权限矩阵变更留痕率、密码重置审计覆盖率（100%）、临时密码明文留存数（应为 0） |
| 飞书集成 | 通知送达率、事件幂等去重率（重复入库应为 0）、出站 PII 全文出域事件数（应为 0）、飞书降级回落成功率 |
| 规则治理 | 规则变更前后结论变化可解释率（100%）、决策留痕可回放率（100%）、非法配置回落带告警率（100%） |
| 跨境 | 摆渡端到端延迟、DLQ 积压数、出境清单覆盖率（100%）、出境 PII 事件数（应为 0） |
| 交付与合规 | PIA 完成状态（真实数据出境前必须出具）、出境法定路径确定状态、等保定级自评完成状态、长周期外部依赖按期就绪率（见 11.1） |

## 9.1 指标口径与计算来源

> 原则：**不虚构事实表、不另建重复触达账**。下表「事实来源」列全部为实库 57 张真实表（已核验存在）。区分「已落地看板口径」与「依赖规划中功能的目标口径」：\`M4-04\` 等看板已落地首响达标、赢单率、成交周期等指标；标注为「目标口径」的指标依赖规划中功能点（如 \`M3-04-04\`、\`M3-04-06\`、\`M3-07-05\`）完整落地后达到全量定义。

| 指标 | 计算口径 | 事实来源（真实表） | 落地说明 |
| --- | --- | --- | --- |
| 首响时长 / 达标率 | 从有效询盘入库时刻到首次「正式首响实际发出」（\`inquiry_draft.kind='first_response'\` 且 \`sent_at\` 非空）的工作小时数；渠道自动确认回执、系统通知不计；阈值与暂停按阶段超时规则与工作日历计算 | \`inquiry\` + \`inquiry_draft\` + \`work_calendar\` + \`icap_setting\` | 已落地（\`M4-04-02\`、\`M4-04-06\` 首响达标与工作小时分布） |
| 3 次跟进覆盖率（目标口径） | 分母 = 统计期内进入 S4 及以后的有效询盘；分子 = 按 SOP 节奏各档均有 ≥1 条已发送针对性跟进（\`sent_at\` 非空）的询盘数；仅生成草稿未发送不计，空洞催问不计 | \`inquiry\` + \`funnel_event\` + \`inquiry_draft\` | 完整自动节奏依赖规划中的 \`M3-04-04\` 跟进标准流程引擎与 \`M3-04-06\` 沟通质检；当前按已发送草稿事实统计 |
| 报价→赢单率 | 分母 = 统计期内已有报价单（或已批准/已发送报价）的去重询盘数；分子 = 其中推进到 \`S8\`（赢单）的询盘数；**统一按询盘口径，无订单表** | \`quotation\` + \`inquiry\`（或 \`funnel_event\` \`to_stage='S8'\`） | 已落地（\`M4-04\` 报价与赢单相关统计卡） |
| 成交周期（止于 S8 置位） | 有效询盘入库 → 首次进入 \`S8\` 事件时刻的工作日数（中位数 + P90，避免均值长尾失真） | \`inquiry\` + \`funnel_event\` + \`work_calendar\` | 已落地（\`M4-04-07\` 成交周期趋势、\`M4-04-12\` 明细） |
| SLA 达标率 | 各阶段/子阶段按 \`funnel.stage_timeout\` 当前生效阈值（含 \`M6-06\` 默认规则），以 \`stage_entered_at\` 与阶段退出事件时刻之差换算工作小时/工作日判定；S8 无时限不计；回退保留分段记录 | \`inquiry\`（\`stage_entered_at\`）+ \`funnel_event\` + \`work_calendar\` + \`icap_setting\` | 已落地（工作台超时与 \`M4-02\` 漏斗健康） |
| 赢单率（人/组/渠道/国别） | 分母 = 赢单数（进入 \`S8\`）+ **带非空 \`reason\` 的 \`to_stage='lost'\` 输单事件数**（代码 \`lost_reviewed\` 口径）；分子 = 赢单数。**凡带非空 reason 的输单即计入分母，代码无独立「主管复核通过才入分母」状态**；无归属公海线索单列统计 | \`funnel_event\` + \`inquiry\` + \`ownership\` | 已落地（\`M4-04-02\`、\`M4-04-04\` 人员赢单率排行）；独立预警页 \`M3-07-05\` 规划中 |
| 输单原因分布 | 统计期内 \`to_stage='lost'\` 事件按 \`reason\`（原因码/说明）分组计数；S8 自动输单被禁（409 \`LOST_NOT_ALLOWED\`）保证赢单后不误标 | \`funnel_event\` | 已落地（\`M4\` 输单分析维度） |
| 知识验证覆盖率 / 命中率 | 覆盖率 = 已验证且生效条目 / 全部生效条目（按类型分列）；命中率 = RAG 检索被引用且被人工采纳条目数 / 承诺类生成次数；过期引用数应为 0 | \`knowledge_entry\` + \`knowledge_reference\` + \`knowledge_verification\` | 知识门控统计 |
| 范围口径（成交后事项） | 本平台指标**止于 S8 赢单置位**（PI 凭证归档与 \`funnel_event\` S8 事件落库）；定金到账率、回款周期、账期逾期、坏账与出运执行均属 ERP/财务口径，不在本平台指标体系内，亦不预留业务表字段 | — | 与 4.3.3 流程终点一致 |

# 十、迭代路线图（历史阶段规划与当前实现对照）

> **当前实现现状说明（V3.0 事实源口径）**：V1.4 制定的 P1.0–P3 分阶段建设计划中，绝大多数主体功能已在当前代码与实库中落地（11 模块 64 页中 59 页为 \`ready\`，228 个三级功能点中 215 个为 \`ready\`；实库 93 个 migration、57 表、10 角色、85 能力点、39 控制器/261 路由）。尚未实现的菜单项已明确标为 \`planned\`（5 个页面 + 13 个三级功能点，完整清单见第 5 章与第 6 章对应页），另有「跟进标准流程引擎」（\`M3-04-04\`）与「沟通质检」（\`M3-04-06\`）等功能点尚待正式化（SOP 演示层已有本地 Mock 原型，见 6.12）。下表保留历史阶段划分与验收目标作为演进路线参考，**实际交付状态一律以第 6 章 \`status\` 与代码为准**。

| 阶段 | 原计划周期 | 原定范围重点 | 历史里程碑验收标准 | V3.0 实现对照 |
| --- | --- | --- | --- | --- |
| P1.0 | 8 周（含缓冲） | 数据底座与迁移、登录与认证防护、RBAC 权限判定式、工作日历与 SLA 内核、采集与三道关、漏斗事件溯源与投影保护、规则基线、工作台最小集、主数据、摆渡与 DB 自检 | 未登录不可访问业务接口；权限判定式单测通过；跨节假日 SLA 准确；漏斗 100% 由事件投影产生；归属唯一源生效 | **已落地并持续增强**：57 表、\`ownership\` 权威、\`trg_inquiry_projection_guard\` 触发器、\`M9-06\` 数据库自检、\`M6-06\` 页内工作日历均已上线 |
| P1.1 | 8 周（含缓冲） | 快速背调与合规筛查、首响与知识门控、结构化报价与分级审批、知识库最小集与 RAG、基础 BI 看板、风控与安全护栏、飞书应用与通知/临时密码直发、外贸工具箱首批 | 撞单受控、首响达标按工作日历、高危动作拦截留痕、承诺类引用已验证知识、工具箱本地计算、飞书通知可达 | **主体已落地**：\`M3-03\`、\`M3-05\`、\`M7-01\`–\`M7-03\`、\`M4-01\`–\`M4-04\`、\`M9-05\`、\`M11-01\`–\`M11-03\`、\`M8-01\`–\`M8-07\` 均 \`ready\` |
| P2 | 10–12 周 | 跟进 SOP 与沟通质检、PI 起草与四方会签、谈判与汇率/利润测算、赢单/输单门禁与档案移交、寄样全流程、深度背调、洞察/预警/报告、360° 视图、OAuth 与卡片审批 | 赢单无凭证不得置位（服务端已强制 PI 必传与报价凭证门）、样品与寄样记录关联、看板多维统计可用 | **大部分已落地，部分演进或规划中**：PI 会签（\`pi_record\`/\`pi_countersign_node\`）、赢单 PI 强制归档（\`won_pi_record\`）、寄样（\`M3-06\`）已上线；\`M4-05\` 市场洞察、\`M11-04\` 扫码登录、\`M3-04-04\`/\`M3-04-06\` 仍 \`planned\`；报价审批已收敛为单 \`supervisor\` 节点 + 职能会签，PI 会签统一四方并行（原「财务/法务/技术会签挂报价」演进为 PI 四方会签） |
| P3 | 8–12 周 | 深度质检、存量复检、沉睡唤醒与公海分级深化、ERP/CRM 集成深化、私有化加固与合规复评、飞书原生审批/Wiki 深度集成 | 转化率提升目标、洞察建议采纳可度量、审计可导出、合规复评报告归档 | **持续演进期**：SOP 22 项改进当前以纯前端本地 Mock 演示推进（6.12）；\`M8-08\`–\`M8-10\` 工具扩展页与 \`M4-05\` 等 \`planned\` 项待后续排期 |

历史立项工作量估算快照（按 7.5 FTE 估算，含 20% 联调与缺陷缓冲；**仅作立项测算留档，不代表剩余待开发工作量**）：

${estTable}

# 十一、风险、开放问题与外部依赖

| 风险/问题 | 影响 | 对策 |
| --- | --- | --- |
| 平台 API 限制与封号 | 采集中断、通道信誉受损 | 优先官方 API + 频率控制 + 多通道冗余；公开页受限渲染 + 第三方数据商补结构化；邮箱 SPF/DKIM/DMARC 与预热 |
| 海关/资信数据覆盖不均 | 背调结论偏差 | 背调报告明示覆盖范围与置信度；多源交叉验证；「未查到」不等于「无风险」 |
| AI 回复错误承诺（价格/交期/认证） | 商业与法律风险 | \`M7\` 知识证据门控 + 承诺类强制人工审定（100% 草稿审定）+ 谈判底线护栏 + 缺成本「待核价」禁数规则 |
| 知识过期/失效（价格/认证） | 错误承诺、合规风险 | \`M7-04\` 维护与时效管理 + 到期自动失效 + 复检提示；过期知识引用数应为 0 |
| 数据跨境与隐私合规 | 法律风险（广州↔新加坡复制即出境场景） | PIPL/GDPR/PDPA 设计先行；出境仅非个人检索键；传输 TLS 与存储加密；\`M9-07\` 跨境合规门禁与出境清单审计 ≥2 年；PIA 前置 |
| 业务员抵触（担心被监控/替代） | 落地失败 | 定位助手；统计用于辅助管理而非自动处罚；质检边界与管理层书面共识；正向激励 |
| 提示词注入诱导越权执行 | Agent 被劫持执行危险动作 | 入站清洗（检测工具 \`M8-06\`）+ 执行前系统级拦截 + 权限三态（\`M9-05\` 安全护栏） |
| 被投毒的技能/MCP | 供应链攻击、数据外泄 | 安装前静态 + 动态检测、白/黑名单、AI 安全网关 Tool 级管控 |
| Agent 误删业务数据 | 资产损失、不可逆 | 软删除（\`deleted_at\`）+ 批量阈值审批 + 事件溯源（\`funnel_event\` 仅追加由触发器保护）；赢单/报价凭证版本留痕 |
| 凭据/客户 PII 随上下文外泄 | 泄露与合规风险 | 进上下文前本地 DLP（检测工具 \`M8-07\`）+ 凭据占位符使用点解密 + 默认不出网 |
| 投影列被直写或漂移 | 漏斗与归属看板失真 | \`funnel_stage\`/\`owner_person_id\` 投影列触发器写保护 + 事件重投影（\`reproject()\`）+ 归属走 \`ownership\` 单点变更 |
| 规则参数误配 | 误合并/误分派/错误拦截 | 参数实时读取但带类型与范围校验，非法值回落默认并输出告警（warnings）；规则变更走审批与审计 |
| 样品成本失控 | 免费样滥用、运费损失 | 寄样审批与费用记录（\`sample_record\`）；样品费用政策矩阵完整版对应规划中的 \`M3-06-03\` |
| 报价有效期与汇率波动 | 过期报价被接受、利润侵蚀 | 有效期提示与重报版本链（\`quotation\` 版本化）；已批准版本锁定；工具箱报价版本对比（\`M8-03\`）辅助核对 |
| 把权限演示桩当正式赢单接口 | 外部集成误判赢单成功 | 文档显式声明 \`POST /system/won-confirm\` 只返回 \`{ok:true}\` 演示桩；正式赢单只认 \`POST /won/confirm\` 与 \`funnel_event\` S8 记录 |
| SOP Mock 演示数据被误当真实业务 | 评审或培训误解数据已落库 | 演示数据只存浏览器 localStorage \`icap_sop_demo_v1\`、界面明确标注演示插槽，支持一键重置；正式落库另行立项 |
| 权限表配置漂移 | 角色越权或审批无人可派 | \`M9-03\` 权限设置支持恢复默认矩阵（\`icap_role_permission_default\`）；\`M9-06\` 数据库自检与 CI 权限对账脚本（\`cap_recon\`） |
| DB 依赖不可用 | 登录与授权不可用 | 启动自检 + 登录页明确降级提示；绝不静默回退无身份模式 |
| 飞书 API 限流/权限审批/触达边界 | 通知延迟、临时密码直发失败 | 最小权限分批申请；频率控制 + 多通道降级；机器人仅同租户可私聊，未绑定人员走受控兜底（\`M11-03\`） |
| 飞书侧动作绕过 ICAP 权限 | 越权审批/数据外泄 | 飞书=渠道非事实源：回调与入站消息一律映射 ICAP 身份并经服务端 RBAC 判定；出站仅摘要 + 回链 |
| 层级闭包错配 | 越权或主管漏看 | 层级闭包（\`icap_user_closure\`）环保护与单测覆盖；可见范围仅后端计算；越范围 403 入审计 |

## 11.1 长周期外部依赖与交付前置项

| 依赖项 | 周期量级 | 影响面 | 处置口径 |
| --- | --- | --- | --- |
| 阿里云资源开通与跨境网络（新加坡节点/OSS CRR） | 数天 | 境外采集、跨境摆渡（\`ferry_task\`、\`M9-02\`） | 提前开通并随环境联调验证 |
| 飞书企业自建应用创建 + 权限审批 | 数天~数周（依企业管理员） | \`M11-01\`–\`M11-03\`（通知与临时密码直发） | **P1 类上线阻塞项**：提前申请并确认机器人可见范围；未批时降级邮件 + 站内通知 |
| B2B 平台 API/爬虫授权 | 数周（需商务与账号资质） | 采集台账完整性（\`M2-02\`、\`M9-01\`） | 以邮箱 + 官网表单为主，平台侧未就绪时按渠道灰度启用；遵守平台条款与频率限制 |
| 制裁/管制名单库与海关/资信数据源 | 数周（合同 + 开通） | 合规筛查与背调覆盖率（\`M3-03\`、\`M6-04\`） | **上线门禁**：至少一家权威制裁名单源可用方可自动红线拦截；未就绪期间以人工名单兜底并明示局限 |
| 反倾销/目的国税则数据 | 数周~数月（覆盖不全） | 报价含税与关税成本准确性（\`M3-05\`） | 强制人工确认税则与成本，不做静默放行与 AI 编造 |
| 邮件通道（独立 IP 预热、SPF/DKIM/DMARC） | 2~4 周（预热期） | 首响送达率（\`M3-04\`、\`M11\` 邮件回落） | 提前启动预热，预热期内限制发送量与频率 |
| 数据出境合规路径判定 | 数月（含备案审查） | 新加坡节点是否可对真实客户数据启用（\`M9-07\`） | **前置门禁**：未确定前仅用脱敏样本联调 |
| PIA 个人信息保护影响评估 | 数周（法务 + 行政配合） | PIPL 义务与上线合法性 | 真实客户数据出境/处理前必须出具结论，后续做年度复评 |
| 等保定级备案与测评 | 数月 | 部署形态与机房要求 | 由管理层确认定级（建议二级自评估/三级待确认）与预算；内网试点不阻塞，对外可达形态须重新定级 |
| ICP 备案 | 数月 | 仅当系统对外公网提供服务时适用 | 当前判定：企业内部使用 + 内网/VPN 准入 → 不适用；若开放外部客户/公网访问立即重新评估 |

## 11.2 开放问题（V3.0 按现行口径重述）

- **职能会签人员池覆盖度**：当前财务/法务/产品会签人取自人员池（\`quotation_signer\` 与 \`M5-04\`/\`M6-09\` 配置），无人时升级兜底顺序为 \`sales_manager → gm → owner\`（PI 会签 gm 缺位回落 \`owner\`）。是否接受高层兜底形成集中审批压力？首批各职能专职会签人名单与备份机制由谁确认？
- **前端兼任表单与后端 \`concurrentRoles\` 对齐**：后端已支持最多 2 个同线更低层级兼任角色，但身份编辑页当前为单选主角色。后续是否在 UI 开放双角色勾选，还是维持「主角色单选 + 后端兼容导入」？
- **\`signer\` 菜单边界**：当前纯 \`signer\` 登录后可见 \`M1-04\` 与 \`M10\`（账户自助），业务模块通过 \`denyRoles\` 收口；叠加业务角色后 \`signer\` 变成附加角色。是否需要在权限说明页向普通业务用户显式提示其兼任会签身份？（运行行为已正确，仅产品提示文案待确认）
- **赢单 Checklist 中 3 项硬编码 \`false\` 的展示策略**：\`paymentTermsConfirmed\`/\`depositReceived\`/\`shipmentPlanReady\` 在 \`WonGatePanel\` 恒为未勾但不阻断提交。是否在 UI 上将其改标为「ERP 履约核对提醒（本平台不采集）」以免用户误以为系统漏判？\`backgroundCleared\` 前端要求无红线而后端阶段门允许 \`overridden\`，是否保持此差异？
- **赢单 \`won:confirm\` 授权复核**：实库 \`sales_manager\` 对 \`won:confirm\` 无授权行（默认 deny）而 \`sales_supervisor\` 为 team allow。这是当前业务有意设置（经理不直接点赢单，由主管及以上确认），请业务负责人复核确认。
- **输单「主管复核」文案与代码差异**：菜单 \`M3-07-03\` 含「主管复核」字样，代码以「非空 reason 的 lost 事件」即计入赢单率分母，无独立复核状态机。是否增补轻量输单复核标记，或修订菜单标题文案？（涉及菜单编号与标题，需走正式变更并同步思维导图/DD/SDD）
- **菜单中历史描述文案清理**：\`M3-07-02\` 标题「严格上级确认」与 \`M3-07-03\`「可唤醒」与代码运行语义存在表述差异（见 4.3.3、4.2）。是否在下一次菜单小版本中修订标题文字（编号保持不变）？
- **SOP Mock 后续正式化优先级**：22 项演示改进中哪些优先进入正式后端（如 \`M3-04-04\` 跟进标准流程引擎、\`M3-04-06\` 沟通质检）？正式化时必须替换 localStorage 状态机为领域服务与数据库表，不能直接照搬 Mock 存储。
- **库内编号版本快照**：实库 \`icap_setting('module.numbering')\` 仍为 \`V2.2\`（0087 写入，自检脚本断言 V2.2/64/228）。后续若升 migration 改为 \`V3.0\`，需同步更新 \`verify.sql\` 第 34 节断言；本次仅文档升版刻意不改库。
- **工作日历维护责任与跨时区口径**：法定节假日与调休由行政还是运营年度维护（落点 \`M6-06\`）？缺失年份回落「周一至周五 09:00–18:00」是否被业务接受？境外团队是否使用独立时区日历？
- **PIA 与出境路径的责任与期限**：法务/外部律所/行政谁负责出具 PIA 结论与出境路径选择？若结论要求安全评估申报（数月周期），境外真实数据联调是否延后？
- **外贸工具箱参数来源**：交期试算（\`M8-04\`）与 CBM/柜型估算（\`M8-05\`）所需生产周期基准与商品体积/毛净重参数，由商品主数据维护还是人工输入？未覆盖参数的降级输出（只出「参数缺失」）已在工具约束内，需确认业务提示文案。
- **生产运行环境升级窗口**：Docker Compose 低峰停服窗口（单次 ≤10 分钟）与「核心服务 99.9%」并存是否被管理层接受？境外时区团队可接受的固定停服时段是什么？
- **云数据库 pgvector 支持**：生产 RDS PostgreSQL 16 的 pgvector 扩展版本是否满足 \`M7\` 检索口径？不满足时回落容器自建 PG 的运维责任归属。
- **首发行业与集成清单**：现有外贸 ERP 的品牌与赢单档案移交接口字段清单？背调数据服务商（中信保/邓白氏/海关数据）选型与预算？公海保护期与认领上限默认参数是否按团队规模微调？

# 十二、附录

## 附录 A：编号权威与勘误说明

1. **唯一编号事实源**：\`apps/web/src/nav/menu.ts\`。一级模块号取模块数组顺序 \`M1..M11\`，二级页面码为 \`items[].code\`，三级功能点码为 \`features[].code\`。本文第 5、6 章、思维导图 V3.0、SDD V3.0 §3.4 与 DD V3.0「模块与页面索引」「三级功能点」sheet 均由该事实源生成或校验，五者编号集合严格一致。
2. **历史编号不再直接出现在正文**：V1.0–V2.2 各版曾使用不同编号（例如早期把登录页独立编为一级模块、V1.4 时期的报价与系统设置编号、V2.1 时期的会签人独立页与 65 页快照等，具体历史号见文首修订记录与对照表），均属于当时历史事实，**不再按字面套用到 V3.0**。跨版本阅读时只使用文首「编号口径对照」表做模块级换算，页级与功能点级以现行 303 编号表重新定位，不做机械的一一映射猜测。
3. **菜单标题保留的历史用词勘误**：\`menu.ts\` 中个别功能点标题沿用早期评审用语（如 \`M3-07-02\`「严格上级确认」、\`M3-07-03\`「主管复核 · 可唤醒」），本文正文以代码实测语义解释并保留原 \`menu.ts\` 标题文字，以满足「标题与 menu.ts 零漂移」门禁；后续若业务决定改菜单标题，将一次性同步修改 \`menu.ts\`、思维导图、SDD、DD 与本 PRD。
4. **SOP 演示层不占编号**：\`apps/web/src/demo/sop/\` 的 11 个演示面板是挂在既有页面上的插槽（\`SopDemoSlot\`），在编号体系之外，不占用也不修改任何 \`M\` 编号。

${appB}

${refs13}

[25] 本项目 V3.0 同批设计交付物：《ICAP系统设计思维导图V3.0》（\`docs/ICAP系统设计思维导图V3.0.pos\`）、《询盘转化 8 级漏斗 13 泳道流程图 V3.0》（\`docs/ICAP_询盘转化8级漏斗_13泳道流程图V3.0.svg\` / \`.png\`）、《ICAP_SDD_V3.0.md》、《ICAP_DD_V3.0.xlsx》、《ICAP_SAD代码结构说明V3.0.md》
`;

// ---------- 内置自检（M 维同款规则 + 表名存在性 + 标题一致性） ----------
{
  let skipSection = false;
  const hits = [];
  const drifts = [];
  const EXEMPT = /沿用 V1\.4 口径|PRD 原编号|V1\.4 → V2\.1 映射/;
  md.split('\n').forEach((l, idx) => {
    if (/^#{1,2}\s+/.test(l)) skipSection = /^##\s+(修订记录|编号口径对照)/.test(l);
    if (skipSection) return;
    if (EXEMPT.test(l)) return;
    if (l.includes('``M')) hits.push(`L${idx + 1} 双反引号残留: ${l.slice(0, 120)}`);
    for (const m of l.matchAll(/\bM\d+(?:-\d+){0,2}\b/g)) {
      if (!valid.has(m[0])) {
        hits.push(`L${idx + 1} HIT 非法编号 ${m[0]}: ${l.slice(0, 120)}`);
        continue;
      }
      const tail = l.slice(m.index + m[0].length);
      const nm = tail.match(/^[\s]*[（(《【]?\s*([\u4e00-\u9fa5][\u4e00-\u9fa5A-Za-z0-9·/]{1,9})/);
      if (!nm) continue;
      const want = valid.get(m[0]);
      const got = nm[1];
      if (got.length >= 2 && !want.includes(got) && !got.includes(want)) {
        drifts.push(`L${idx + 1} DRIFT ${m[0]}（应为「${want}」）后接「${got}」 | 原文: ${l.slice(Math.max(0, m.index - 20), m.index + 50)}`);
      }
    }
  });
  // 表名断言（第 8.2 与 9.1 用到的核心表）
  assertTables([
    'customer', 'contact', 'inquiry', 'inquiry_raw', 'funnel_event', 'ownership', 'inquiry_draft',
    'send_exception', 'quotation', 'quotation_signer', 'approval_node', 'approval_item', 'pi_record',
    'pi_countersign_node', 'won_pi_record', 'sample_record', 'background_report', 'assign_rule',
    'assign_profile', 'compliance_rule', 'compliance_gate', 'risk_gate_config', 'rule_change_request',
    'icap_setting', 'work_calendar', 'person', 'department', 'icap_user', 'icap_role', 'icap_user_role',
    'icap_user_closure', 'icap_role_permission', 'icap_role_permission_default', 'icap_session',
    'icap_password_history', 'icap_password_reset', 'icap_verify_challenge', 'review_queue',
    'workbench_task_config', 'collection_source', 'ferry_task', 'sg_review_staging', 'event_delegation',
    'consent_record', 'agent_audit_event', 'agent_policy', 'agent_model_config', 'agent_review_log',
    'advisory', 'knowledge_entry', 'knowledge_reference', 'knowledge_verification', 'feishu_event',
    'outbox_event', 'data_snapshot', 'external_bi_dataset', 'icap_schema_migrations',
  ]);

  if (hits.length || drifts.length) {
    console.error(`PRD V3.0 自检未通过：hits=${hits.length} drifts=${drifts.length}`);
    for (const s of [...hits.slice(0, 30), ...drifts.slice(0, 50)]) console.error('  ' + s);
    process.exit(1);
  }
  console.log(`自检通过：合法编号 ${valid.size}（11 模块 / 64 页 / 228 功能点），hits=0 drifts=0，引用表名均存在于实库 57 表`);
}

writeFileSync(`${ROOT}/docs/ICAP_PRD_V3.0.md`, md.replace(/\n/g, '\r\n'), 'utf8');
console.log(`已写出 docs/ICAP_PRD_V3.0.md（${md.split('\n').length} 行）`);

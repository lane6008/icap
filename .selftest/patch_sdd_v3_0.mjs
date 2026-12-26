// SDD V2.2（已归档）→ V3.0 克隆补丁：保留结构、§7.2 / §8.2 / §9.2 全量事实表，修正代码核查口径。
// 运行：node .selftest/patch_sdd_v3_0.mjs && node .selftest/apply_sdd_v2_1.mjs docs/ICAP_SDD_V3.0.md
import { readFileSync, writeFileSync } from 'node:fs';

const SRC = 'docs/归档文件/ICAP_SDD_V2.2.md';
const OUT = 'docs/ICAP_SDD_V3.0.md';
let doc = readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n');

const DRY = process.env.SDD_PATCH_DRY === '1';
const errs = [];
function rep(from, to, expected = 1) {
  const count = doc.split(from).length - 1;
  if (count !== expected) {
    const msg = `锚点命中次数不符（期望 ${expected}，实得 ${count}）：${from.slice(0, 80)}`;
    if (DRY) { errs.push(msg); return; }
    throw new Error(msg);
  }
  doc = doc.split(from).join(to);
}
function repLine(prefix, newLine) {
  const lines = doc.split('\n');
  const idxs = lines.map((l, i) => (l.startsWith(prefix) ? i : -1)).filter((i) => i >= 0);
  if (idxs.length !== 1) {
    const msg = `行首前缀匹配数 != 1（${idxs.length}）：${prefix}`;
    if (DRY) { errs.push(msg); return; }
    throw new Error(msg);
  }
  lines[idxs[0]] = newLine;
  doc = lines.join('\n');
}

// ── 头部 ──
rep('# ICAP 系统总体设计说明 V2.2\n\n**ICAP System Design Description V2.2**', '# ICAP 系统总体设计说明 V3.0\n\n**ICAP System Design Description V3.0**');
rep('| 文档编号 | ICAP-SDD-V2.2 |', '| 文档编号 | ICAP-SDD-V3.0 |');
rep('| 版本 | V2.2 |', '| 版本 | V3.0 |');
rep('| 编制日期 | 2026-12-22（V2.1）；2026-12-25（V2.2） |', '| 编制日期 | 2026-12-22（V2.1）；2026-12-25（V2.2）；2026-12-26（V3.0） |');
repLine('| 同批交付 |', '| 同批交付 | `docs/ICAP系统设计思维导图V3.0.pos`（升版 V3.0，保留手工说明节点）、`docs/ICAP_询盘转化8级漏斗_13泳道流程图V3.0.svg/.png`（71 节点 / 90 连线 / 11 批注）、`docs/ICAP_PRD_V3.0.md`（正文换算现行编号）、`docs/ICAP_DD_V3.0.xlsx`、`docs/ICAP_SAD代码结构说明V3.0.md`（代码结构说明 V3.0）、`docs/ICAP_UTM_V2.1.md`（版本不变）、`docs/ICAP_PDP_V1.1.md`（版本不变，保留历史编号） |');
repLine('| 取代/关联 |', '| 取代/关联 | 取代 `docs/归档文件/ICAP_SDD_V2.2.md`（更早历史版本见 `docs/归档文件/`）；关联 `docs/ICAP_PRD_V3.0.md`（需求）、`docs/ICAP_PDP_V1.1.md`（产品设计原则，版本不变）；本文档是**实现态**的总体设计说明 |');

// ── §1.3 参考文档 ──
repLine('| `docs/ICAP_PRD_V2.2.md` | 需求与业务口径来源', '| `docs/ICAP_PRD_V3.0.md` | 需求与业务口径来源（正文已采用现行编号，顶部附历史编号对照表） |');
repLine('| `docs/ICAP_PDP_V1.1.md` | 产品设计原则与纪律', '| `docs/ICAP_PDP_V1.1.md` | 产品设计原则与纪律（E/A/D 系列条款；版本 V1.1 不变，正文沿用旧编号，顶部附对照表） |');
rep('| `docs/ICAP系统设计思维导图V2.2.pos` | 与本文同批的功能结构图（11 模块 / 64 页 / 228 功能点） |', '| `docs/ICAP系统设计思维导图V3.0.pos` | 与本文同批的功能结构图（V3.0，11 模块 / 64 页 / 228 功能点，保留手工说明节点） |');
repLine('| `docs/对PRD_V1.5补充说明.docx`', '| `docs/对PRD的补充说明.docx`、`docs/归档文件/工作台任务定义说明.md`、`docs/询盘转化主流程8漏斗.md`、`docs/新加坡采集审核与跨境摆渡详解_V1.0.md` | 专项补充说明（工作台任务定义说明已归档至 `docs/归档文件/`，内容不变） |');
rep('| `ICAP_DD_V2.2.xlsx` | 与本文同批导出的数据字典 |', '| `docs/ICAP_DD_V3.0.xlsx` | 与本文同批导出的数据字典（13 sheet：说明 / 表清单 / 字段明细 / CHECK 取值域 / 外键 / 唯一约束 / 索引 / 触发器 / 物化视图 / 角色 / 能力点矩阵 / 模块与页面索引 64 / 三级功能点 228） |');

// ── §3 编号体系 ──
rep(
  '### 3.4 三级功能点全清单（V2.2：64 页 / 228 项）',
  `V3.0 文档升版说明（2026-12-26）：本版统一将思维导图、13 泳道流程图、PRD、SDD、DD、SAD 升版至 **V3.0**；模块编号规则仍沿用 V2.1 体系（规模保持 11 模块 / 64 页 / 228 功能点 / 303 合法编号不变），本轮无新增数据库迁移。库内 \`icap_setting(key='module.numbering')\` 快照仍保持 migration 0087 写入的 \`version=V2.2\`（\`l2_pages=64\`、\`l3_features=228\`），\`packages/db/sql/verify.sql\` 第 34 段亦按 V2.2 快照断言；本次仅做文档升版与事实对齐，不改写库内历史快照。

### 3.4 三级功能点全清单（V3.0：64 页 / 228 项）`,
);
{
  const a = doc.indexOf('> 统计：一级模块 11 / 二级页面 64 / 三级功能点 228。');
  const b = doc.indexOf('### 3.5 编号一致性落库与校验');
  if (a < 0 || b < 0 || b <= a) { if (DRY) { errs.push('§3.4 清单区定位失败'); } else throw new Error('§3.4 清单区定位失败'); }
  else doc = doc.slice(0, a) + '@@L3LIST@@\n\n' + doc.slice(b);
}
rep(
  '- **历史不回改**：migration 0001..0076、PRD/PDP 的 V1.4 时代正文、compliance 文档保留旧编号；可追溯性由本文档 §3.2 / §3.3 对照表承担。',
  '- **历史不回改**：migration 0001..0087、归档的历史 PRD（V2.2 及更早）、PDP V1.1 正文与 `docs/归档文件/` 内历史文档保留当时编号；PRD V3.0 正文已换算为现行编号（仅「修订记录」「编号口径对照」保留历史号），可追溯性由本文档 §3.2 / §3.3 对照表与 PRD V3.0 顶部对照表承担。',
);

// ── §4.1 工程结构补充 ──
rep(
  '└── turbo.json / pnpm-workspace.yaml / eslint.config.mjs / .env(.example)\n```',
  `└── turbo.json / pnpm-workspace.yaml / eslint.config.mjs / .env(.example)
\`\`\`

**前端 SOP 本地演示层（V3.0 补录，纯 Mock 非落库实现）**：\`apps/web/src\` 当前共 **107 个源文件**（76 个 \`.tsx\`、30 个 \`.ts\`、1 个样式文件），其中 \`apps/web/src/demo/sop/\` 占 **20 个文件**（\`SopDemoSlot.tsx\`、\`store.ts\`、\`rules.ts\`、\`fixtures.ts\`、\`labels.ts\`、\`types.ts\`、\`components/\` 3 件、\`panels/\` 11 件）。\`FeaturePage.tsx\` 在统一页面尾部挂载 \`<SopDemoSlot itemCode={item.code} readOnly={readOnly} />\`，按 \`item.code\` 命中 **12 个二级页**（对应 11 个业务 Panel，\`M7-01\` 与 \`M7-02\` 共用 KnowledgeDemoPanel）。演示数据存浏览器 localStorage（key \`icap_sop_demo_v1\`），**不写 PostgreSQL 业务表、不发真实邮件/WhatsApp、不调赢单正式接口、不占 menu.ts 功能点编号**；只读视图下演示区同步只读，可在演示审批中心重置数据。`,
);

// ── §5 功能模块 ──
rep('**三级功能点**（V2.2，完整标题见 §3.4）：', '**三级功能点**（V3.0，完整标题见 §3.4）：', 4);
rep('**三级功能点**（V2.1 按页面区块顺序，完整标题见 §3.4）：', '**三级功能点**（V3.0 按页面区块顺序，完整标题见 §3.4）：');
rep(
  '### 5.1 M1 今日工作台',
  '> **V3.0 实现补充说明**：① SOP 本地 Mock 演示插槽在以下 12 个二级页挂载：\`M1-02\`、\`M1-04\`、\`M3-03\`、\`M3-04\`、\`M3-05\`、\`M3-06\`、\`M3-07\`、\`M6-03\`、\`M6-06\`、\`M6-09\`、\`M7-01\`、\`M7-02\`（纯前端演示，边界见 §4.1 与 §15.4）。② \`M3-07\` 页下赢单门禁（标题含「严格上级确认」）与输单（标题含「可唤醒」）两个功能点的菜单标题为历史文案原样保留，服务端实际校验口径以 §6.2、§6.7 代码核查为准。\n\n### 5.1 M1 今日工作台',
);
rep('赢单必须由严格上级或授权代确认人确认，不得自确认。', '赢单正式提交受 `won:confirm` 能力范围、必传 PI 文件与前进凭证门约束（见 §6.7），前端 6 项 Checklist 仅作预检展示不阻断。');

// ── §6.2 状态机 ──
rep('| 复活 revive | 输单可唤醒（人工） | 事件写入 |', '| 软删重采 revive | 仅已软删（deleted_at 非空）询盘被同 channel+external_ref 重新采集命中时清软删并回 S1；lost 终态不可再跃迁 | 事件写入（triplegate.service.ts） |');
rep(
  '**阶段跃迁前置门**（`packages/domain/src/funnel/stage-gate.ts`，只校前进边，回退/退单/输单不设门）：',
  `**submitStageEvent 服务端硬校验顺序**（\`apps/icap-api/src/funnel/funnel.service.ts\`）：① reason 空白 → 400；② \`from_stage='lost'\` → 409（终态不可再跃迁）；③ 阶段/子阶段参数合法性 → 角色阶段边界：\`FULL_STAGE_ROLES\`（owner、gm、system_admin、sales_rep、sales_supervisor、sales_manager 6 角色）不受 S1–S2 限制，市场线三角色（ops_specialist / ops_supervisor / marketing_manager）仅允许操作 S1–S2，越界返回 403 \`STAGE_OUT_OF_SCOPE\`；④ \`classifyTransition\` / 子阶段白名单 → \`evaluateStageGate\` 前进凭证门（缺项 409 \`STAGE_GATE_MISSING\`）→ 写 \`funnel_event\` 并 \`reproject()\`。退单由独立退单动作调 \`classifyReturn\`：S1/S2 尚未分派无单可退，S3 退单只释放归属回公海，S4–S7 退单回 S3，S8 与 lost 不可退。输单统计口径：\`lost_reviewed\` = 存在 \`to_stage='lost'\` 且 \`reason\` 非空白的 \`funnel_event\`（计入赢单率分母，系统无独立「复核 ≤2 工作日」状态字段）。

**阶段跃迁前置门**（\`packages/domain/src/funnel/stage-gate.ts\`，只校前进边，回退/退单/输单不设门）：`,
);

// ── §6.6 报价审批与会签 ──
{
  const a = doc.indexOf('### 6.6 报价审批与会签');
  const b = doc.indexOf('### 6.7 赢单与输单');
  if (a < 0 || b < 0 || b <= a) throw new Error('§6.6 定位失败');
  const block = `### 6.6 报价审批与会签（M3-05-06 / M3-05-07）

> 报价审批重构（迁移 0059）：取消 \`icap_user.duty_tag\` 职能标签派单机制；报价审批阈值与会签启停**实时读 M6-09「审批会签规则」台账行**（不再读 M6-07 风控设置阈值）。

\`\`\`
创建草稿（product_type：standard 标准品 / non_standard 非标）→ 要素与成本校验 → 提交 submit
   → 档位判定：实时读 M6-09「报价分级审批」（enforcer_key='quotation.tier'）的 rules.when
        （代码默认 DEFAULT_QUOT_TIER_RULES：discountSelfMax=0.05 / discountSupervisorMax=0.1 /
          amountGmMinUsd=50000 / highRiskPayments=['high','extreme'] / taxInclusiveUplift=true）
   → 审批节点：非自决只建 1 个 kind='supervisor' 节点
        required_role = tier==='manager_gm' ? 'gm' : 'sales_supervisor'（单节点，不是经理→总经理串联）；
        self 档（或 quotation.tier 被停用 skip 时）自动生成 required_role='self'、status='approved' 留痕节点
        （停用 skip 时 reason 注明「M6-09『报价分级审批』已停用，跳过分级审批（自决留痕）」）
   → 会签节点 countersign：finance 财务必签 + product 仅 non_standard 非标加签；
        #buildCountersigns 实时读 M6-09 台账行 quotation.countersign.* 决定启停与 rules.applyTo 触发面
        （某职能停用＝跳过该会签并写告警审计；指定人取 quotation_signer，缺人按 sales_manager→gm→owner 升级并留 escalated）
   → 全部应签节点通过才终批 approved（self/自决留痕档同样须会签全过，非提交即批准；任一否决 → rejected → 可修订版本链）
   → approved 报价单是 S5→S6 前进凭证（报价制作与审批在 S5 备报价过程完成），也是 S6→S8 / S7→S8 前进凭证；
        对外发送另过发件白名单与触达门校验
\`\`\`

**审批与通知细节**：非自决审批节点在批准时由 \`approverValid\` 强制校验审批人必须是提交人的严格上级、不得自确认；节点创建后向目标角色非提交人账号与 M6-09 生效受托人推送飞书通知，会签提醒统一文案为「请登录系统至『会签工作台』处理」（尽力投递，未绑定/失败降级为系统内待办不阻断）。报价对应的 M1 待办为 \`quot_approval\`（上级审批）与 \`quot_countersign\`（会签）；会签人在 M1-04 本人直接放行/否决，无代录环节。\`legal\`/\`tech\` 不在常规报价会签内；DDP/含税条款的反倾销、禁运与制裁拦截是独立的 \`compliance.block_manual\` 事项/节点，不混入财务+产品会签链。M6-09 页面行内支持启停、详情、人员指定（候选取自 M5-04 启用人员池）与委托/取消。`;
  doc = doc.slice(0, a) + block + '\n\n' + doc.slice(b);
}

// ── §6.7 赢单、PI 会签与输单 ──
{
  const a = doc.indexOf('### 6.7 赢单与输单');
  const b = doc.indexOf('### 6.8 跨境摆渡');
  if (a < 0 || b < 0 || b <= a) throw new Error('§6.7 定位失败');
  const block = `### 6.7 赢单、PI 会签与输单（M3-07 / M1-04）

1. **PI 制作与四方并行会签**（\`pi-form.service.ts\`，台账 \`enforcer_key='pi.countersign'\`，migration 0083 合并原合同会签）：PI 要素不全返回 400 \`PI_INCOMPLETE\`；提交时实时读 M6-09 \`pi.countersign\` 台账行——行停用/规则 skip、或金额未达 \`rules.when.minAmountUsd\` 时免会签直接生效并写告警审计（实库当前 \`enabled=true, mandatory=false, minAmountUsd=0\`）；触发会签时**一次并行**生成 \`finance / legal / product / gm\` 4 条 \`pending\`（同 PI 同职能唯一 pending 索引），fin/legal/prod 取 M5-04 人员池台账（缺人按 sales_manager→gm→owner 升级），gm 节点直派系统 gm 角色账号（缺位回落 owner），不经台账。四方全部放行 PI 才 approved 生效；任一否决整单 \`rejected\` 且其余 pending 节点自动 \`cancelled\`。四节点无先后顺序，均由本人在 M1-04 会签工作台处理（飞书仅推送提醒）。**PI 生效 ≠ 赢单**：PI 生效后还须客户回签/成交确认与赢单提交。
2. **赢单正式接口与服务端硬闸**：正式端点为 \`POST /won/checklist\`、\`POST /won/confirm\`（均挂 \`won:confirm\`）与 \`GET /won/pi/:inquiryId\`；\`POST /system/won-confirm\` 虽在 \`SystemController\` 中存在，但只是 WP-02A 权限演示桩（仅挂 \`won:confirm\` 返回 \`{ ok: true }\`，不保存 PI、不改漏斗状态），前端赢单不使用它。\`won.service.ts\` 的 \`checklist\` 与 \`confirm\` 都会先执行 \`#savePi\`（强制非空校验，图片/PDF base64 解码后 ≤5MB，落 \`won_pi_record.file_data\`，一条询盘一条覆盖式归档），\`confirm\` 随后直接调 \`funnel.submitStageEvent\`（前端 \`toStage\` 下拉仅 \`['S8']\`，\`triggerType='manual'\`，必传 \`reason\`）。**服务端实际硬闸** = ① \`won:confirm\` 能力授予（实库：\`sales_supervisor\` allow \`team\`；\`gm\`/\`owner\`/\`system_admin\` allow \`company\`；\`sales_rep\` deny \`self\`；\`sales_manager\` 无授权行默认 deny）+ ② 必传 PI 文件与 reason + ③ \`submitStageEvent\` 的状态机、角色边界与 \`stage-gate\` 前进凭证门。服务端 \`won.confirm\` 与 \`submitStageEvent\` 内部**均不调用 6 项 \`evaluateWonGate\`，也不做 \`isStrictSuperior\` 逐单硬编码**（通用接口 \`POST /funnel/event/:inquiryId\` 挂 \`funnel:advance\`，服务层同样只做状态机+凭证门）。\`M3-07\` 赢单门禁功能点标题中的「严格上级确认」为菜单文案保留，以本段代码口径为准。
3. **6 项 Checklist 预检（展示工具，非提交硬闸）**：前端 \`ACT_WON\`（\`nav/specs/conversion.ts\`）\`wonGateCheck: true\` 内嵌 \`WonGatePanel\`，在确认赢单弹窗内展示核对结果，代码注释明确「结果仅作核对展示，不据此禁用主提交」。6 项 \`WON_GATE_ITEMS\`：\`contractArchived\`（看 \`won_pi_record\` 有记录）、\`quotationApproved\`（有 approved 报价）、\`backgroundCleared\`（\`!redline && review_status ∈ (approved, overridden)\`，比阶段门更严）3 项自动取数；\`paymentTermsConfirmed\`、\`depositReceived\`、\`shipmentPlanReady\` **3 项硬编码 false**（P2 权威源未接）。因此 Checklist \`passed\` 恒为 false，不据此阻断提交。业务口径上赢单代表客户对成交条件的书面确认已取得（PI 生效/回签与 PI 文件归档）即本平台流程终点，成交后的定金到账、尾款、生产与出运履约移交 ERP 承接（Checklist 中定金/出运项因未接源也不构成系统拦截）。
4. **输单与再开发**：\`isTerminalLost\` 允许 S1–S7 自动或人工标 \`lost\`（须带非空 reason），S8 仅限人工手动（自动标输单返回 409 \`LOST_NOT_ALLOWED\`）。\`lost\` 是终态而非阶段，\`from='lost'\` 的任何跃迁返回 409。带非空 reason 的输单事件（\`lost_reviewed\`）计入赢单率分母，代码无独立「主管复核 ≤2 工作日」状态字段。\`lost\` 不可唤醒回原阶段或 S2：输单后的再开发只能以**新询盘/新线索开启新一轮漏斗**并关联原客户。代码中唯一的 \`revive\` 事件位于 \`triplegate.service.ts\`：已软删（\`deleted_at\` 非空）的询盘被同 \`channel + external_ref\` 重新采集命中时，清除软删并写 \`from=null → to='S1'\` 的 \`revive\` 事件**回 S1**。M3-07 输单功能点标题中的「可唤醒」按「另起新线索轮次再开发」理解，不代表 lost 状态可逆。`;
  doc = doc.slice(0, a) + block + '\n\n' + doc.slice(b);
}
rep('`/funnel/reproject/:inquiryId`；`POST /system/won-confirm`', '`/funnel/reproject/:inquiryId`；赢单正式接口为 `POST /won/checklist`、`POST /won/confirm`、`GET /won/pi/:inquiryId`（均挂 `won:confirm`，详见 §6.7）', 1);

// ── §6.11 会话 ──
rep('双超时：**空闲 30 分钟**、**绝对 12 小时**；', '双超时：**空闲缺省 15 分钟**（可配 10–60 整数分钟，M9-09 写 `icap_setting(key=\'session.idle_timeout_minutes\')`；实库当前值为 **60 分钟**，缺省/非法回落 15 分钟）、**绝对 12 小时**（`auth.service.ts` `ABSOLUTE_MS`）；');

// ── §7.1 数据规模 ──
rep('### 7.1 体量与口径（实库导出，migration 0083 后）', '### 7.1 体量与口径（实库导出，migration 0087 后）');
rep('上表为 V2.2 交付时（migration 0001..0087 共 93 条全部已应用；0086 / 0087 为纯数据与注释改写，表/列/索引/约束计数不变）的实库快照', '上表为 V3.0 复核的实库快照（migration 0001..0087 共 93 条全部已应用，表/列/索引/约束计数与 V2.2 交付时一致）');
rep('`ICAP_DD_V2.2.xlsx`（13 个 sheet', '`ICAP_DD_V3.0.xlsx`（13 个 sheet');

// ── §8.1 角色与兼任 ──
rep('下表「绑定用户数」为 V2.2 交付时开发库快照', '下表「绑定用户数」为 V2.2 交付时开发库快照（V3.0 复核角色集与最小面规则不变');
rep('重跑 `.selftest/perm_inventory.mjs` 可再现）：', '重跑 `.selftest/perm_inventory.mjs` 可再现；括号注记为 V3.0 增补）：');
rep(
  '用户-角色绑定在 `icap_user_role`：**一人一角色**（角色兼任已全面取消，identity 表单不再提供兼任项；`ROLE_LEVEL` 与 `concurrentRoleOptions()` 仅作后端兼容保留，见 `packages/domain/src/rbac/roles.ts`）；运行时权限取并集且 deny 优先。`signer` 为独立角色（`STANDALONE_ROLES`）：不在身份页角色候选中手工授予，由 M5-04 登记启用时自动开通账号或给已有账号补授（主角色保留）；既不可被他人兼任，自己也不兼任他人。',
  '用户-角色绑定在 `icap_user_role`：**身份页前端表单按一人一角色维护**（`nav/specs/shared.ts` 主角色单选 `role`，无 `concurrentRoles` 字段）；**后端与领域兼容层保留兼任入参归一**（`identity-admin.service.ts` 的 `requestedRoles` 接受 `role + concurrentRoles`，`normalizeRoleAssignment` 限 `MAX_CONCURRENT_ROLES=2`、同部门线更低层级 ≤2、owner/gm/system_admin 不限线，`STANDALONE_ROLES=[\'signer\']` 不可兼任），运行时权限按用户角色集合并集计算且 deny 优先。`signer` 为独立角色：不在身份页角色候选中手工授予，由 M5-04 其他管理人员入池登记时自动开通账号或 `INSERT icap_user_role ... \'signer\' ON CONFLICT DO NOTHING` 给已有账号补授（**主角色保留**，叠加主角色后 `isSignerOnly()` 为 false，不受纯会签人最小面限制）；`signer` 自身既不可被他人兼任，自己也不参与兼任。',
);
rep('M8-04 权限矩阵页', 'M9-03 权限设置页');
rep('`POST /won-confirm → confirm [won:confirm]`（赢单确认入口，凭证与严格上级校验在服务层）', '`POST /won-confirm → confirm [won:confirm]`（WP-02A 权限演示桩，仅校验 `won:confirm` 返回 `{ ok: true }`，非业务赢单入口）');

// ── §8.5 认证与会话配置 ──
{
  const a = doc.indexOf('### 8.5 认证与会话配置（实库值）');
  const b = doc.indexOf('### 8.6 Agent 动作授权与安全护栏');
  if (a < 0 || b < 0 || b <= a) throw new Error('§8.5 定位失败');
  const block = `### 8.5 认证与会话配置（实库值）

| 配置 | 来处 | 值 |
| --- | --- | --- |
| 会话空闲超时 | \`icap_setting(key='session.idle_timeout_minutes')\`（读取与回落见 \`domain/identity/session-timeout.ts\`） | 实库当前 **60 分钟**；代码缺省/非法回落 **15 分钟**，合法范围 10–60 整数分钟（M9-09 维护） |
| 会话绝对超时 | \`auth.service.ts\` 常量 \`ABSOLUTE_MS\` | 12 小时（不随空闲配置改变） |
| 失败锁定 | \`auth.service.ts\`（\`MAX_FAILED=5\` / \`LOCK_MS=15min\`）与 \`icap_setting(key='login.guard')\` | 最多 5 次，锁定 15 分钟（\`login.guard\` 另存 \`idleTimeoutMin=30\` 为早期遗留字段，运行期空闲超时实际读上面的 \`session.idle_timeout_minutes\`） |
| 口令策略 | \`icap_setting(key='password.policy')\` | 最小 10 位、拒绝弱口令字典（\`rejectDict=true\`）、不复用最近 5 条（\`rejectRecentHistory=5\`） |
| 临时密码 | 同上 \`password.policy\` | 12 位（\`tempPasswordLength\`），24 小时内有效（\`tempPasswordTtlHours=24\`） |
| 组织默认时区 | \`icap_setting(key='org.default')\` | \`Asia/Shanghai\`，orgId=1 |

全部运行时配置在实库 \`icap_setting\` 中共 **10 个键**（2026-12-26 实测）：\`assign.rule\`（公海保护期/认领上限/48h 首触回收等）、\`calendar.week_rule\`（周一至五 09:00–18:00，Asia/Shanghai）、\`ferry.channel\`（跨境摆渡通道）、\`funnel.stage_timeout\`（当前存 S5-1 覆盖项）、\`login.guard\`、\`module.numbering\`（version=V2.2，64 页/228 项快照）、\`org.default\`、\`password.policy\`、\`presence.heartbeat_ttl_seconds\`（ttlSeconds=300）、\`session.idle_timeout_minutes\`（idleMinutes=60）。`;
  doc = doc.slice(0, a) + block + '\n\n' + doc.slice(b);
}

// ── §15 差异与补充 ──
rep(
  'PRD V1.5 与 PDP V1.0 按开发批次编号模块，与本 SDD 的导航顺序编号不一致。影响范固仅限“编号字符串”，不改变业务语义；映射见 §3.2。引用旧文档时必须叠加对照表阅读。',
  'PRD V3.0 正文已统一采用现行导航编号（历史 V1.4/V1.5/V2.x 编号仅保留在其「修订记录」「编号口径对照」与 `docs/归档文件/` 历史文档中），与本文及思维导图一致。PDP V1.1 正文仍保留早期批次编号，阅读 PDP 或归档旧文档时须叠加本文 §3.2 / §3.3 对照表换算（仅编号字符串差异，不改变业务语义）。',
);
rep(
  '---\n\n## 16. 附录',
  `### 15.4 运行期口径补充与未完全落地项（V3.0 代码核查）

- **赢单 Checklist 非硬闸**：赢单页的 6 项 Checklist 中付款条款确认、定金到账、出运计划 3 项未接权威数据源、代码硬编码为未满足；该面板只作提交前核对展示，服务端正式提交只硬校验 \`won:confirm\` 能力范围、必传 PI 文件与理由、以及阶段状态机与前进凭证门。
- **严格上级逐单校验未接入赢单服务**：赢单服务端未逐单调用 \`isStrictSuperior\` 或读取受托代确认人字段做硬编码拦截；委托关系仅通过 M6-09 台账行与角色能力授予间接生效。
- **身份页单角色 vs 后端兼容**：身份管理弹窗只提交主角色单选值；后端仍保留 \`concurrentRoles\` 入参归一与单元测试，存量多角色账号在运行期按角色集合取权限并集（deny 优先）。
- **SOP 改进为纯前端 Mock**：佳兴 SOP 表 2 的 22 项改进目前以前端本地 Mock 形态挂载在 12 个二级页底部（状态存 localStorage），不写正式业务表、不发真实外部消息；后续如需正式落地须另立迁移与服务端接口计划。
- **菜单文案历史保留**：\`M3-07\` 赢单页个别功能点标题仍含「严格上级确认」「可唤醒」字样，属于菜单文案保留，与 §6.2/§6.7 所述实际运行规则不一致时以代码为准。
- **库内编号快照未随文档升版改写**：文档版本统一升至 V3.0，而库内 \`module.numbering\` 快照与 \`verify.sql\` 断言仍为 0087 写入的 V2.2（规模同为 64 页 / 228 功能点），属有意保留的库版本记录。

---

## 16. 附录`,
);

// ── §16.1 交付清单 ──
repLine('| `docs/ICAP_SDD_V2.2.md` |', '| `docs/ICAP_SDD_V3.0.md` | 本文档（V3.0 实现态总体设计说明；原 V2.2 已归档至 `docs/归档文件/ICAP_SDD_V2.2.md`） |');
repLine('| `docs/ICAP系统设计思维导图V2.2.pos` | 思维导图', '| `docs/ICAP系统设计思维导图V3.0.pos` | 思维导图 V3.0：带编号节点 303 个 = 11 个一级模块 / 64 页面 / 228 功能点，文本节点共 395 个；以含用户手工改动的 V2.2.pos 为底本 clone-then-patch（脚本 `.selftest/patch_pos_v3_0.mjs`），仅更新根版本号、M2-01-01 历史「进展」后缀与编号说明句、`meta.diagramInfo.title`，用户手工说明节点原样保留（未加回已被用户裁撤的「模块编号口径」分支）；`pos_v2_1_align.mjs` 深度校验零豁免通过 |');
repLine('| `docs/ICAP_DD_V2.2.xlsx` |', '| `docs/ICAP_DD_V3.0.xlsx` | 数据字典 V3.0，13 sheet：说明 / 表清单 / 字段明细 / CHECK 取值域 / 外键 / 唯一约束 / 索引 / 触发器 / 物化视图 / 角色 / 能力点矩阵 / 模块与页面索引 64 / 三级功能点 228（由 `.selftest/gen_dd_xlsx.py` 从 `schema_dump.json` + `dd_aux.json` 重出，与实库 57 表 / 944 列 / 85 能力点 × 10 角色授权矩阵一致） |');
repLine('| `docs/ICAP_PRD_V2.2.md` | 需求文档升版', '| `docs/ICAP_PRD_V3.0.md` | 需求文档 V3.0：第五、六章由 `menu.ts` 全量导出（11 模块 / 64 页 / 228 功能点，含状态标注），其余章节按代码真值对齐 10 角色、报价/PI/赢单/输单/会话口径，正文全部采用现行编号（仅「修订记录」「编号口径对照」保留历史编号），并新增纯前端 SOP Mock 边界说明；原 V2.2 已归档 |');
repLine('| `docs/ICAP_PDP_V1.1.md` | 设计原则文档升版', '| `docs/ICAP_PDP_V1.1.md` | 产品设计原则 V1.1（本轮保持 V1.1 版本与正文不变，正文沿用旧编号，门禁按 LEGACY 口径统计不判差异） |');
repLine('| `docs/ICAP_SAD代码结构说明V2.2.md` |', '| `docs/ICAP_SAD代码结构说明V3.0.md` | **SAD 代码结构说明 V3.0**（原 V2.2 已归档至 `docs/归档文件/`）：Monorepo 顶层布局与技术栈、packages→apps 单向依赖纪律、contracts 10 角色、domain 23 子域 / 109 个 .ts（44 测试文件）、db 93 迁移与实库 57 表 / 944 列对账、icap-api 31 子目录 / 119 个 .ts（含 26 测试文件）/ 39 控制器 / 261 路由、web src 107 源文件与 `demo/sop/` 20 文件纯本地 Mock 层、测试 72 个文件（domain 44 + api 26 + agent-core 1 + web 1）与 CI 闸门、门禁 V3.0 引用；列入 `doc_align_audit.mjs` M 维 strict（非法=0 漂移候选=0） |');
repLine('| `docs/ICAP_询盘转化8级漏斗_13泳道流程图V2.2.svg`', '| `docs/ICAP_询盘转化8级漏斗_13泳道流程图V3.0.svg` / `.png` | 跨职能泳道流程图 V3.0（图号 ICAP-FLOW-FUNNEL-01，2026-12-26）：横轴 13 泳道 = AI + 10 系统角色（signer 拆财务/法务/产品三职能泳道），纵轴 9 带 = S1–S8 + 输单/再开发；71 节点 / 90 连线 / 69 连线标签 / 11 处红色批注；报价段改为「默认 ≤5% 自决留痕 / 5~10% 主管 / >10%·≥5万$·高风险 gm（非自决仅 1 个审批节点）+ 财务必签非标加签产品（实时读 M6-09 台账启停）→ 报价 approved 作前进凭证」，S8 段改为「PI 提审 → 四方同时 pending 并行会签（或免会签/未达门槛直通）→ PI 生效与客户回签 → 弹窗内 6 项 Checklist 核对 → won:confirm 提交 → 服务端前进凭证门 → S8 归档移交 ERP」，输单带改为「lost 终态不可跃迁 · 再开发走新线索轮次（软删同键重采 revive 回 S1）」；生成器 `diagrams/2026-12-23T065103/diagram.gen.cjs` 自检 `warnings=0`；标签光晕保持双层 `<text>` 写法（无 `paint-order`，兼容 SVG1.1） |');

// ── §16.2 脚本表 ──
rep('思维导图 ↔ menu.ts 深度校验（比 `doc_align_audit.mjs` 的 E 维只比编号集合更严）：编号集合、标题文字全等、（规划中）标注、父子挂接、同级顺序==数组序、V2.2 版本标注六维', '思维导图 ↔ menu.ts 深度校验（比 `doc_align_audit.mjs` 的 E 维只比编号集合更严）：编号集合、标题文字全等、（规划中）标注、父子挂接、同级顺序==数组序、V3.0 版本标注六维，零豁免');
rep('| 把 menu.ts 的 64 页 / 228 功能点注入 SDD §3.4（脚本名沿用 V2.1，默认目标已改指 V2.2，可传 argv） | 就地改写 `docs/ICAP_SDD_V2.2.md` |', '| 把 menu.ts 的 64 页 / 228 功能点注入 SDD §3.4（脚本名沿用 V2.1，默认目标已改指 V3.0，可传 argv） | 就地改写 `docs/ICAP_SDD_V3.0.md` |');
rep('`docs/ICAP_DD_V2.2.xlsx` ↔ `dd_truth.json` 逐格对账 14 项', '`docs/ICAP_DD_V3.0.xlsx` ↔ `dd_truth.json` 逐格对账 14 项');
rep('模块与页面索引 75 行编号序==menu 数组序、三级功能点 228 行顺序/名称/状态码、说明页 13 项结构统计与 SDD 对 DD 的交叉声称', '模块与页面索引 75 行（11 模块 + 64 页）编号序==menu 数组序、三级功能点 228 行顺序/名称/状态码、说明页结构统计与 SDD 对 DD 的交叉声称');
rep('生成并回读校验数据字典（migration 条数也从 `packages/db/migrations/` 实时推导） | `docs/ICAP_DD_V2.2.xlsx`', '生成并回读校验数据字典（migration 条数也从 `packages/db/migrations/` 实时推导） | `docs/ICAP_DD_V3.0.xlsx`');
rep(
  '| `packages/db/sql/verify.sql` §34 |',
  '| `patch_pos_v3_0.mjs` / `patch_sdd_v3_0.mjs` / `patch_sad_v3_0.mjs` | V3.0 文档克隆补丁脚本：分别从归档 V2.2 / 工作区底本克隆生成 V3.0 思维导图、SDD 与 SAD，带精确锚点命中次数断言 | 生成对应 V3.0 文档 |\n| `gen_prd_v3_0.mjs` | 从 `menu.ts` 导出第五、六章（11 模块 / 64 页 / 228 功能点）与从权限快照导出第三章能力矩阵，生成正文现行编号的 PRD V3.0 | `docs/ICAP_PRD_V3.0.md` |\n| `packages/db/sql/verify.sql` §34 |',
);

// ── §16.3 版本记录（最新在前）──
rep(
  '| V2.2b | 2026-12-26 |',
  '| V3.0 | 2026-12-26 | **六件套统一升版 V3.0 并与代码/实库对齐**：思维导图（保留用户手工说明节点、零豁免校验）、13 泳道流程图（71 节点/90 连线/69 标签/11 批注，修正报价非自决单节点、PI 四方并行位置与 lost 终态口径）、PRD（正文全量换算现行编号 + 权限矩阵对齐 10 角色）、SDD、DD（`ICAP_DD_V3.0.xlsx` 13 sheet）、SAD 统一版本为 V3.0；PDP V1.1 与 UTM V2.1 版本不变。按代码核查修正：① 报价分级阈值实时读 M6-09 `quotation.tier`（默认 5%/10%/USD50k/高·极高风险/含税升档），非自决只建 1 个 supervisor 节点（`gm` 或 `sales_supervisor`），会签实时读 M6-09 `quotation.countersign.*` 启停；② 业务赢单正式端点为 `/won/checklist` 与 `/won/confirm`（`/system/won-confirm` 仅为返回 ok 的权限演示桩），服务端硬闸为 `won:confirm` 能力 + 必传 PI ≤5MB 归档 + 前进凭证门，6 项 Checklist 中 3 项未接源恒 false 不阻断提交；③ `lost` 终态 409 不可再跃迁，`revive` 仅为软删询盘同键重采回 S1，输单再开发走新线索轮次；④ 会话空闲超时读 `session.idle_timeout_minutes`（缺省回落 15、范围 10–60、实库当前 60），`login.guard.idleTimeoutMin` 为遗留字段；⑤ 身份页前端主角色单选、后端兼容 `concurrentRoles`，M5-04 入池补授 signer 保留主角色；⑥ 补录 `demo/sop/` 20 文件纯 localStorage Mock 边界（挂载 12 页，不占菜单编号、不写库）；V2.2 七件套归档至 `docs/归档文件/`（归档件数 32） |\n| V2.2b | 2026-12-26 |',
);

if (DRY) {
  console.log(errs.length ? errs.join('\n') : 'DRY OK: all anchors matched');
  process.exit(errs.length ? 1 : 0);
}
writeFileSync(OUT, doc, 'utf8');
console.log(`OK -> ${OUT} lines=${doc.split('\n').length}`);

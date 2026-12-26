// SAD V2.2（已归档）→ V3.0 克隆补丁：对齐文件数、HEAD、测试口径、demo/sop 纯本地 Mock 与 V3.0 门禁引用。
// 运行：node .selftest/patch_sad_v3_0.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const SRC = 'docs/归档文件/ICAP_SAD代码结构说明V2.2.md';
const OUT = 'docs/ICAP_SAD代码结构说明V3.0.md';
let doc = readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n');

const DRY = process.env.SAD_PATCH_DRY === '1';
const errs = [];
function rep(from, to, expected = 1) {
  const count = doc.split(from).length - 1;
  if (count !== expected) {
    const msg = `锚点命中次数不符（期望 ${expected}，实得 ${count}）：${from.slice(0, 90)}`;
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

// ── 头部元信息 ──
rep('# ICAP SAD 代码结构说明 V2.2', '# ICAP SAD 代码结构说明 V3.0');
rep('| 文档编号 | ICAP-SAD-V2.2 |', '| 文档编号 | ICAP-SAD-V3.0 |');
repLine('| 文档版本 |', '| 文档版本 | **V3.0**（由归档的 V2.2 升版，与 PRD/SDD/DD/思维导图/13 泳道流程图同批统一 V3.0） |');
repLine('| 编制日期 |', '| 编制日期 | 2026-12-23（V2.1）；2026-12-26（V2.2、V3.0） |');
repLine('| 对齐基线 |', '| 对齐基线 | 需求 `docs/ICAP_PRD_V3.0.md`、设计 `docs/ICAP_SDD_V3.0.md`、数据字典 `docs/ICAP_DD_V3.0.xlsx`、产品原则 `docs/ICAP_PDP_V1.1.md`（版本不变）、思维导图 `docs/ICAP系统设计思维导图V3.0.pos`、泳道流程图 `docs/ICAP_询盘转化8级漏斗_13泳道流程图V3.0.svg/.png` |');
rep('`HEAD=20f8e09` 加当前工作区', '`HEAD=b70a3b3` 加当前工作区');
repLine('| 历史追溯 |', '| 历史追溯 | 原 V2.2 版已原样归档至 `docs/归档文件/ICAP_SAD代码结构说明V2.2.md`；更早 V2.1 版见 `docs/归档文件/ICAP_项目代码结构说明V2.1.md`，均不再维护 |');
repLine('> 当 PRD 正文历史章节', '> 编号口径（V3.0）：PRD V3.0 正文已全量采用现行导航编号（仅其「修订记录」「编号口径对照」两节保留历史号），`menu.ts` 与 SDD §3.4 是编号唯一事实源；PDP V1.1 正文与 `docs/归档文件/` 内历史文档仍保留当时旧编号，阅读时按 SDD §3.2/§3.3 对照表换算。本文已列入 `.selftest/doc_align_audit.mjs` M 维辅助文档严格校验清单（非法编号=0、漂移候选=0）。');

// ── §3 顶层布局 ──
rep('src 含 31 个子目录、118 个 .ts', 'src 含 31 个子目录、119 个 .ts');
rep('src 共 87 个源文件', 'src 共 107 个源文件');
rep('rollback.sh（6 件）', 'rollback.sh（7 件）');
repLine('├── docs/                    主交付件', '├── docs/                    主交付件（PRD V3.0 / SDD V3.0 / DD V3.0 / 本 SAD V3.0 / 思维导图 V3.0 / 泳道流程图 V3.0；PDP V1.1 与 UTM V2.1 版本不变）');
rep('当前 24 件，含已归档的 PRD/SDD/DD V2.1 与本文旧版 ICAP_项目代码结构说明V2.1.md', '当前 32 件，含已归档的 V2.2 七件套、PRD/SDD/DD V2.1 与本文旧版 ICAP_项目代码结构说明V2.1.md');
rep('27 个变量键', '28 个变量键');
rep('**328 个 `*.ts` / `*.tsx` 源文件（约 7.3 万行，含 71 个 `*.test.ts` 测试文件）**', '**349 个 `*.ts` / `*.tsx` 源文件（78,327 行，含 72 个 `*.test.ts` 测试文件）**');

// ── §7 数据库 ──
rep('与 DD V2.2 / SDD §7 一致', '与 DD V3.0 / SDD §7 一致');
rep('`verify.sql` 第 34 段专门断言 migration 0087 口径）。', '`verify.sql` 第 34 段专门断言 migration 0087 口径；V3.0 仅做文档升版，未改写该库内历史快照）。');

// ── §8 后端 ──
rep('31 个业务子目录、118 个 `.ts`（含 26 个测试文件）', '31 个业务子目录、119 个 `.ts`（含 26 个测试文件）');
repLine('| `won/` | `won.controller.ts`', '| `won/` | `won.controller.ts` / `won.service.ts` / `pi-form.controller.ts` / `pi-form.service.ts` | 业务赢单正式端点 `/won/checklist`、`/won/confirm`、`GET /won/pi/:inquiryId`（挂 `won:confirm`，先强制归档 PI ≤5MB 再提交 S8 漏斗事件）与 PI 生成、四方并行会签（`pi.countersign`）节点决策；注意 `auth/system.controller.ts` 的 `/system/won-confirm` 仅为 WP-02A 权限演示桩（只返回 `{ ok: true }`，不落 PI 不改阶段），前端赢单不调用 |');
repLine('> 角色绑定口径：', '> 角色绑定口径（V3.0 代码核查）：身份页前端表单（`nav/specs/shared.ts`）只提交主角色单选 `role`（无 `concurrentRoles` 字段）；后端 `identity-admin.service.ts` 的 `requestedRoles` / `normalizeRoleAssignment` **兼容保留** `concurrentRoles` 入参归一（`MAX_CONCURRENT_ROLES=2`、同部门线更低层级 ≤2、owner/gm/system_admin 不限线，`STANDALONE_ROLES=[\'signer\']` 不可兼任）。M5-04 其他管理人员入池登记时会 `INSERT icap_user_role ... \'signer\' ON CONFLICT DO NOTHING` 补授 `signer` 且**保留主角色**（叠加主角色后 `isSignerOnly()` 为 false，不触发最小面）。仅当用户角色集**只有 `signer` 一人**时触发纯会签人最小面：前端只见 `M1-04` 与 `M10`，后端 `PermissionGuard` 按 `SIGNER_ONLY_API_PREFIXES=[\'countersign\']` 只放行首段为 `countersign` 的端点；运行期 `authorize` 按角色集合取并集且 deny 优先。');

// ── §9 前端 ──
rep('`src/` 共 **87 个源文件**（61 个 `.tsx`、25 个 `.ts`、1 个样式文件）', '`src/` 共 **107 个源文件**（76 个 `.tsx`、30 个 `.ts`、1 个样式文件），分布为：根级 6 件、`layout/` 2、`nav/` 14、`workbench/` 4、`bi/` 9、`pages/` 52（根级 12 + `ops/` 33 + `rules/` 1 + `bi/` 6）、`demo/` 20');
rep('严格映射《ICAP系统设计思维导图 V2.2》的', '严格映射《ICAP系统设计思维导图 V3.0》的');
rep('库内 `module.numbering` 快照一致', '库内 `module.numbering` 快照的 64/228 规模一致（快照 version 字段仍为 `V2.2`）');

rep(
  '**网络与会话**：`api.ts`（`credentials: \'include\'` 携带 HttpOnly `icap_session`，401 兜底清缓存并触发跳转）、`session.ts`（`/auth/me` 裸 fetch，返回角色、`permMenu` 在线覆盖、`homeRoutes`）、`authFlag.ts`（页签态）、`queryClient.ts`。登录/登出必须同步 `[\'me\']` 缓存。\n\n---',
  `**网络与会话**：\`api.ts\`（\`credentials: 'include'\` 携带 HttpOnly \`icap_session\`，401 兜底清缓存并触发跳转）、\`session.ts\`（\`/auth/me\` 裸 fetch，返回角色、\`permMenu\` 在线覆盖、\`homeRoutes\`）、\`authFlag.ts\`（页签态）、\`queryClient.ts\`。登录/登出必须同步 \`['me']\` 缓存。

### 9.1 SOP 表 2 改进本地演示层（\`demo/sop/\`，20 个文件，纯前端 Mock）

- **目录构成**：\`apps/web/src/demo/sop/\` 共 **20 个文件**——\`SopDemoSlot.tsx\`（插槽分发）、\`store.ts\`（zustand + localStorage 持久化）、\`rules.ts\`（纯函数规则，配 \`apps/web/tests/sop-demo.test.ts\` 单测）、\`fixtures.ts\`（初始演示数据）、\`labels.ts\`、\`types.ts\`、\`components/\` 3 件公共组件、\`panels/\` 11 个业务面板。
- **挂载方式**：\`pages/FeaturePage.tsx\` 在统一页面组件尾部渲染 \`<SopDemoSlot itemCode={item.code} readOnly={readOnly} />\`；插槽按 \`itemCode\` 挂载到 **12 个二级页**（11 个面板）：\`M1-02\`（工作台演示）、\`M1-04\`（审批中心演示）、\`M3-03\`（背调）、\`M3-04\`（跟单首回）、\`M3-05\`（报价毛利与让步）、\`M3-06\`（寄样与反馈）、\`M3-07\`（PI/赢单演示）、\`M6-03\`（线索分级规则）、\`M6-06\`（超时排期）、\`M6-09\`（审批参数）、\`M7-01\` 与 \`M7-02\`（共用知识演示面板）。未命中上述 \`itemCode\` 时插槽返回 \`null\`，原业务组件照常挂载且不受影响。
- **Mock 边界（重要）**：演示状态全部保存在浏览器 localStorage（key \`icap_sop_demo_v1\`），支持审批中心重置为初始 fixtures；**不写 PostgreSQL 任何正式业务表、不发真实邮件/WhatsApp/飞书消息、不调用 \`/won/confirm\` 或 \`/funnel/event\` 等正式接口、不在 \`menu.ts\` 占用任何编号**。演示页内的「赢单确认」「审批放行」只改本地 Store 状态。当页面 \`readOnly\` 时演示区同步只读（禁止演示内编辑动作，仍可重置/查看）。因此它是佳兴 SOP 表 2 的 **22 项改进理念交互演示层**，不是已落库的正式业务实现，在 SDD §5/§15.4 与 PRD §6.12 均按同一边界说明。

---`,
);

// ── §10 速查补行 ──
rep(
  '| 工作日历计时 |',
  '| 报价审批与会签阈值 | `quotation.service.ts` 实时读 M6-09 台账 `quotation.tier`（默认折扣 5%/10%、USD 50,000、高/极高风险付款、含税升档）建 1 个 `supervisor` 节点（`gm` 或 `sales_supervisor`）或 `self` 留痕，会签读 `quotation.countersign.*` 启停（finance 必签、product 仅非标加签）；`won/pi-form.service.ts` 读 `pi.countersign` 决定 PI 是否触发 finance/legal/product/gm 四方并行会签 |\n| 赢单提交硬闸 | `apps/icap-api/src/won/won.service.ts` `confirm()`：`#savePi`（强制非空、图片/PDF base64 ≤5MB、覆盖归档 `won_pi_record`）→ `funnel.submitStageEvent`（`won:confirm` 能力 + 状态机/角色边界 + `stage-gate` 前进凭证）；前端 `WonGatePanel` 6 项 Checklist 中 3 项硬编码 false 且仅作展示不阻断 |\n| 工作日历计时 |',
);

// ── §11 测试与门禁 ──
repLine('- **单元测试（Vitest）**：', '- **单元测试（Vitest）**：全仓共 **72 个 `*.test.ts`**——`domain` **44 个**测试文件（**724 个用例**，脱库纯函数测试，`pnpm --filter @icap/domain run test` / `test:cov`，V3.0 本轮实测 44 文件 / 724 用例全过）；`web` 新增 **1 个**测试文件 `apps/web/tests/sop-demo.test.ts`（**16 个用例**，覆盖 SOP 纯函数规则 8 例与跨页 Store 联动 8 例，命令 `pnpm --filter @icap/web exec vitest run tests/sop-demo.test.ts`，V3.0 本轮实测 16 用例全过）；`agent-core` **1 个**测试文件（`apps/agent-core/src/guardrails.test.ts`，护栏判定单测）；`api` **26 个**测试文件（历史基线 **216 个用例**，覆盖 analytics/assign/compliance/customer/diligence/feishu/funnel/ferry/followup/ingest/knowledge/quotation/toolbox/triplegate/won/workbench 等服务层路径，需连接实库并注入 `.env` 环境变量——turbo 默认 `envMode=strict` 不透传未声明变量，注入方式见 §12；V2.2 基线注入后实测 216 用例全过，V3.0 本轮为避免向本地库写入测试数据未重跑该需实库套件）。文件数合计 44 + 26 + 1 + 1 = **72 个**。');
rep('思维导图 V2.2 `.pos` ↔ `menu.ts` 深度校验（编号/标题/挂载/顺序/规划中标注，文件名保留 `v2_1` 历史命名）', '思维导图 V3.0 `.pos` ↔ `menu.ts` 六维深度校验（编号集合/标题全等/挂载/同级顺序/规划中标注/V3.0 版本标注，零豁免通过；文件名保留 `v2_1` 历史命名）');
rep('加 `--docs` 扫 docs 时 PRD/PDP 等历史编号文档列入豁免）。', '加 `--docs` 扫 docs 时跳过 `docs/归档文件/` 目录，并跳过 PRD V3.0 的「修订记录」「编号口径对照」历史小节；PDP V1.1 为 LEGACY 仅统计不阻断）。');
rep('—— DD V2.2 xlsx ↔ 实库逐格对账', '—— DD V3.0 xlsx ↔ 实库逐格对账');

// ── §13 / §14 ──
rep('并刷新 DD V2.2 与 `schema_dump.json`', '并刷新 DD V3.0 与 `schema_dump.json`');
rep('并同步更新 `docs/ICAP_SDD_V2.2.md` 与本文对应章节的规模数字', '并同步更新 `docs/ICAP_SDD_V3.0.md` 与本文对应章节的规模数字');
rep(
  '| 历史文档编号 | `docs/归档文件/` 内 V2.0/V2.1 旧版文档与 PRD/PDP 第六章历史编号保留原号不改写；库内 `agent_audit_event` 等留痕表保留历史文本 | 阅读旧文档先按 SDD §3.2 与 PRD 顶部对照表换算；`code_refs_check` 仅对当前口径迁移（0087 起）与源码做硬校验 |',
  `| 赢单 Checklist 未接项 | \`WON_GATE_ITEMS\` 中付款条款确认、定金到账、出运计划 3 项硬编码 false，且服务端不调用 6 项 Checklist 做拦截；服务端亦不逐单硬编码 \`isStrictSuperior\` | 赢单硬闸以 \`won:confirm\` 能力范围 + 必传 PI 文件与 reason + 阶段状态机/凭证门为准；定金/尾款/出运履约按边界归 ERP（见 SDD §6.7/§15.4） |
| 身份兼任前后端差异 | 身份页前端弹窗仅单选主角色；后端保留 \`concurrentRoles\` 兼容归一 | 存量多角色账号仍按角色集合并集 + deny 优先计算权限 |
| SOP 演示未落库 | \`demo/sop/\` 的 22 项 SOP 改进仅存浏览器 localStorage | 仅作方案评审与交互演示，不可当作已上线业务规则；正式落地需另立迁移与服务端接口 |
| 历史文档编号 | \`docs/归档文件/\` 内历史文档与 PDP V1.1 正文保留当时旧编号；PRD V3.0 正文已换算现行编号（仅「修订记录」「编号口径对照」保留旧号）；库内 \`agent_audit_event\` 等留痕表保留历史文本 | 阅读旧文档先按 SDD §3.2 与 PRD 顶部对照表换算；\`code_refs_check\` 跳过归档目录与 PRD 历史小节，PDP V1.1 按 LEGACY 处理 |`,
);

// ── §15 配套文档表 ──
repLine('| `docs/ICAP_SAD代码结构说明V2.2.md` |', '| `docs/ICAP_SAD代码结构说明V3.0.md` | **本文**（代码结构分册，版本 **V3.0**；纳入 `doc_align_audit.mjs` M 维严格编号校验） |');
repLine('| `docs/归档文件/ICAP_项目代码结构说明V2.1.md` |', '| `docs/归档文件/ICAP_SAD代码结构说明V2.2.md`、`docs/归档文件/ICAP_项目代码结构说明V2.1.md` | 本文 V2.2 与 V2.1 原文归档（仅供追溯，勿再引用其旧统计数字） |');
repLine('| `docs/ICAP_SDD_V2.2.md` |', '| `docs/ICAP_SDD_V3.0.md` | 系统总体设计说明（版本 **V3.0**，含 §3.4 功能点清单、§6 核心机制修正、§7 数据规模、§8 RBAC 与会话真值、§9.2 控制器清单、§15.4 未完全落地项与 §16 交付/版本记录） |');
repLine('| `docs/ICAP_DD_V2.2.xlsx` |', '| `docs/ICAP_DD_V3.0.xlsx` | 数据字典（版本 **V3.0**，13 个 sheet：说明 / 表清单 / 字段明细 / CHECK 取值域 / 外键 / 唯一约束 / 索引 / 触发器 / 物化视图 / 角色 / 能力点矩阵 / 模块与页面索引 / 三级功能点），实库逐格对账基线（本轮复核 `hits=0`） |');
repLine('| `docs/ICAP_PRD_V2.2.md`、`docs/ICAP_PDP_V1.1.md` |', '| `docs/ICAP_PRD_V3.0.md`、`docs/ICAP_PDP_V1.1.md` | 产品需求文档（版本 **V3.0**，正文全部采用现行编号并附历史对照表）与产品设计原则（版本保持 **V1.1** 不变，正文沿用旧编号按 LEGACY 统计） |');
repLine('| `docs/ICAP_UTM_V2.1.md` |', '| `docs/ICAP_UTM_V2.1.md` | 用户培训手册（版本 **V2.1** 不变，菜单/页面口径随现行同步，`doc_align_audit` D/J/L 段校验） |');
repLine('| `docs/ICAP系统设计思维导图V2.2.pos` |', '| `docs/ICAP系统设计思维导图V3.0.pos` | 功能模块树 V3.0（303 个编号节点与 `menu.ts` 双向全等校验零豁免通过，用户手工说明节点原样保留） |');
repLine('| `docs/ICAP_询盘转化8级漏斗_13泳道流程图V2.2.svg`', '| `docs/ICAP_询盘转化8级漏斗_13泳道流程图V3.0.svg` / `.png` | 13 泳道流程图 V3.0（AI + 10 系统角色，`signer` 拆财务/法务/产品三职能泳道；71 节点 / 90 连线 / 69 标签 / 11 批注；报价单节点审批、PI 并行会签在赢单前、lost 终态与软删重采 revive 口径已对齐代码；生成器 `diagrams/2026-12-23T065103/diagram.gen.cjs` 自检 `warnings=0`） |');
repLine('| `docs/工作台任务定义说明.md`', '| `docs/归档文件/工作台任务定义说明.md`、`docs/询盘转化主流程8漏斗.md`、`docs/新加坡采集审核与跨境摆渡详解_V1.0.md` | 专题说明（工作台任务定义说明已归档至 `docs/归档文件/` 且路径同步入门禁，三份均在 M 维辅助文档校验清单内） |');
doc = doc.replace(
  '| `参考资源/`、`docs/归档文件/` |',
  '| `apps/web/src/demo/sop/`、`apps/web/tests/sop-demo.test.ts` | SOP 表 2 改进纯前端本地 Mock 演示层（20 源文件 + 16 用例测试，localStorage `icap_sop_demo_v1`，不占菜单编号不落库） |\n| `参考资源/`、`docs/归档文件/` |',
);

// ── M 维语义漂移零候选微调（散文中的 M 编号反引号包裹，不改语义） ──
rep('实时读 M6-09 台账', '实时读 `M6-09` 台账');
rep(
  '加 `--docs` 扫 docs 时跳过 `docs/归档文件/` 目录，并跳过 PRD V3.0 的「修订记录」「编号口径对照」历史小节；',
  '加 `--docs` 扫 docs 时跳过 `docs/归档文件/` 目录，并跳过各文档的「修订记录 / 版本记录 / 编号口径对照」历史小节与退役编号溯源说明行（故复跑 `illegal=0`）；',
);

if (DRY) {
  console.log(errs.length ? errs.join('\n') : 'DRY OK: all SAD anchors matched');
  process.exit(errs.length ? 1 : 0);
}
writeFileSync(OUT, doc, 'utf8');
console.log(`OK -> ${OUT} lines=${doc.split('\n').length}`);

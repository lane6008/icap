"""生成 docs/简历_独立项目经验简介V2.1.docx（简洁版，V2.1 口径）。

所有数字来自实库/源码扫描与 SDD V2.1 §9.2/§16，可由 .selftest 脚本重跑核验。
运行：python .selftest/gen_resume_docx.py
"""
from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "简历_独立项目经验简介V2.1.docx"

ACCENT = RGBColor(0x1F, 0x3A, 0x5F)
GREY = RGBColor(0x5A, 0x66, 0x72)
BODY_FONT = "微软雅黑"

doc = Document()

# ── 页面与默认字体 ──────────────────────────────────────────────────────────
sec = doc.sections[0]
sec.page_width, sec.page_height = Cm(21.0), Cm(29.7)
sec.top_margin = sec.bottom_margin = Cm(1.8)
sec.left_margin = sec.right_margin = Cm(2.0)

normal = doc.styles["Normal"]
normal.font.name = BODY_FONT
normal.font.size = Pt(10.5)
normal.font.color.rgb = RGBColor(0x22, 0x2A, 0x33)
normal.element.rPr.rFonts.set(qn("w:eastAsia"), BODY_FONT)
normal.paragraph_format.space_after = Pt(4)
normal.paragraph_format.line_spacing = 1.18


def _cn(run, size=None, bold=None, color=None, font=BODY_FONT):
    run.font.name = font
    run._element.rPr.rFonts.set(qn("w:eastAsia"), font)
    if size is not None:
        run.font.size = Pt(size)
    if bold is not None:
        run.font.bold = bold
    if color is not None:
        run.font.color.rgb = color
    return run


def title(text, sub=None):
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(2)
    _cn(p.add_run(text), 17, True, ACCENT)
    if sub:
        q = doc.add_paragraph()
        q.paragraph_format.space_after = Pt(8)
        _cn(q.add_run(sub), 9.5, False, GREY)


def h(text):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(10)
    p.paragraph_format.space_after = Pt(3)
    _cn(p.add_run(text), 12, True, ACCENT)


def para(text, size=10.5, color=None, indent=0.0, bold_head=None):
    p = doc.add_paragraph()
    p.paragraph_format.left_indent = Cm(indent)
    if bold_head:
        _cn(p.add_run(bold_head), size, True)
    _cn(p.add_run(text), size, False, color)
    return p


def bullet(head, body):
    p = doc.add_paragraph(style="List Bullet")
    p.paragraph_format.space_after = Pt(3)
    p.paragraph_format.line_spacing = 1.15
    _cn(p.add_run(head), 10.5, True)
    _cn(p.add_run(body), 10.5)


def table(rows, widths):
    t = doc.add_table(rows=0, cols=2)
    t.style = "Table Grid"
    t.autofit = False  # 等价于写入 <w:tblLayout w:type="fixed"/>，避开 Word 默认按内容拉伸左列
    for name, val in rows:
        cells = t.add_row().cells
        for i, (txt, w, shade) in enumerate(zip((name, val), widths, ("EDF1F7", None))):
            cells[i].width = Cm(w)
            col = t.columns[i]
            col.width = Cm(w)
            if shade:
                shd = cells[i]._tc.get_or_add_tcPr().makeelement(
                    qn("w:shd"), {qn("w:val"): "clear", qn("w:fill"): shade}
                )
                cells[i]._tc.get_or_add_tcPr().append(shd)
            p = cells[i].paragraphs[0]
            p.paragraph_format.space_after = Pt(1)
            p.paragraph_format.line_spacing = 1.05
            _cn(p.add_run(txt), 9.5, bold=(i == 0))
    return t


# ── 抬头 ────────────────────────────────────────────────────────────────────
title("独立项目经验 · ICAP 外贸询盘转化智能平台", "Inquiry Conversion Agent Platform ｜ 独立设计与全栈开发：需求 → 架构 → 编码 → 数据建模 → 合规 → 部署 → 文档与质量体系 ｜ TypeScript Monorepo")

# ── 一、一段话（可直接贴简历）───────────────────────────────────────────────
h("一、一段话（简历直贴）")
para(
    "面向出口工贸企业的 B2B 询盘转化系统，把「10+ 渠道采集 → 过滤/识别/查重三道关 → 分级分派 → 客户背调取证 → "
    "首响与跟进 → 报价审批会签 → 寄样 → 赢单/输单」做成有凭证、有门控、有留痕、可回放的闭环：阶段只能由事件推进，"
    "凭证不齐不放行，对外结论必须人工确认。独立完成后端（NestJS 38 控制器 / 249 接口）、前端（React 18 + antd，"
    "11 模块 / 64 页面 / 233 功能点）、数据层（PostgreSQL 16，57 表 / 939 列 / 83 版迁移至 0077）、AI Agent 治理运行时"
    "与跨境采集摆渡，并建立与代码同源的五件套文档和接入 CI 的质量门禁。约 7.0 万行 TS/SQL，66 个单测文件。"
    "与常规外贸系统最大的差异在于：AI 不是外挂的问答助手，而是被编制进主流程的固定岗位——12 类业务 Agent 与 9 个真人角色、"
    "3 名外部会签人同占泳道，干什么、干到哪儿停手、谁可否推，全部由系统规则硬约束。"
)

# ── 二、项目规模 ─────────────────────────────────────────────────────────────
h("二、项目规模")
table(
    [
        ("功能结构", "11 个一级模块 / 64 页面 / 233 功能点；唯一事实源 apps/web/src/nav/menu.ts，编号与页面标题同源派生"),
        ("后端", "NestJS 10 REST：30 个模块目录、38 控制器、249 路由（其中 233 条声明能力点，17 个能力点属权限目录预留）"),
        ("前端", "React 18 + Vite 5 + Ant Design 5 + TanStack Query + ECharts；导航/页面双层声明式，规格页由 PAGE_SPECS 驱动"),
        ("数据层", "PostgreSQL 16 + pgvector：57 表 / 939 列（835 列带中文业务注释≈89%）· 38 外键 · 143 CHECK · 12 唯一 · 191 索引 · 45 触发器 · 1 物化视图；83 个迁移脚本（编号至 0077）"),
        ("权限模型", "9 角色 / 85 能力点 / 4 档数据范围（self·team·department·company），deny 优先判定式"),
        ("AI 与集成", "12 类业务 Agent（allow/ask/deny 三态策略）· Redis + BullMQ 队列 · 新加坡采集节点与跨境摆渡 Worker · 飞书提醒链路"),
        ("工程规模", "405 个源文件 / 约 70,600 行 TS+TSX+SQL / 66 个单测文件；pnpm + Turborepo（4 应用 · 3 共享包 · 单向依赖）"),
        ("交付文档", "PRD V2.1 · PDP V1.1 · SDD V2.1（16 章）· 数据字典 V2.1（13 Sheet）· 功能结构思维导图 V2.1（395 节点）· 询盘转化 8 级漏斗 13 泳道流程图"),
    ],
    [2.6, 14.4],
)

# ── 三、AI 全流程岗与人机协同治理（本项目特色）───────────────────────────────
h("三、AI 全流程岗与人机协同治理（本项目特色）")
para(
    "设计出发点：外贸系统的瓶颈不是“缺一个 AI 对话框”，而是“大量重复劳动挤占判断时间，而判断本身又没人背书”。"
    "因此把 AI 当作有岗位说明书的数字员工而非工具：它能独立跑完哪一段、在哪里必须交回给人、错了谁来推翻并如何追溯，"
    "在建模阶段就定死，而不是靠提示词约定。",
    10,
    GREY,
)
bullet(
    "AI 有编制，12 类 Agent 各一行档案：",
    "agent_model_config 为每类 Agent 单独维护提供商 / 模型 / 采样温度 / 降级备选 / 启停：三道关（过滤·识别·查重）、画像、"
    "背调、分派匹配、首响与跟进草稿、报价辅助、PI/合同、谈判助手、寄样跟进、市场洞察、预警建议、BI 报告。按职责选温度而不是按方便选温度："
    "判定类 0.20 求稳定可复现，生成类 0.60–0.70 求表达力；均配降级模型，降级失败则回落模板 + 人工兜底；M9-10 可随时停用并回落全局默认。",
)
bullet(
    "AI 是数据层的一等参与者，不是后台黑箱：",
    "funnel_event 专设 actor_agent 列记录触发阶段变更的 Agent，actor_user_id 为空即系统自动；事件时间轴与三道关台账把"
    "“未经人工”的处理人/分派人直接显示为 AI，人一旦出现就留名——谁推进的、谁改判的，一条事件说清楚。"
    "交付的 13 泳道流程图里，AI 与 9 角色、3 名外部会签人同轴并列，不是附注。",
)
bullet(
    "干到哪儿停手是规则写死的，不由模型自决：",
    "security/policy.ts 定义 allow / ask / deny 三态（界面中文“放行 / 需人工确认 / 拒绝”），多条策略合并取最严，"
    "硬规则不可被任何 allow 降级；多轮对话防绕过——先前一旦 deny/ask，本轮不得放松；另有全局熔断开关一键 deny 所有对外/写动作。"
    "承诺类动作（报价审批、合同、对外发送）即使命中为空也强制转人工；首响草稿 100% 人工审定后才可发送，"
    "涉及价格/交期/认证的承诺须主管及以上审定，销售专员不得自批。",
)
bullet(
    "AI 的判断必须能被推翻，且推翻要留痕：",
    "低置信分级、要素严重缺失、非目标国一律进人工仲裁队列，不静默合并也不静默放行；支持放行/废单改判、提交上级（升级链）、"
    "背调结论复核与输单申报复核；预警建议类 Agent 的产出只有“采纳”才执行。归属、阶段等事实只有一份权威源，"
    "AI 写事件、人写改判，投影结果两边一致。",
)
bullet(
    "知识引用与数据出境双 fail-closed：",
    "知识条目按 evidence_tier 三档管理（已验证 / 待验证 / 未验证），数据库 CHECK 硬约束“无验证人不得算已验证”，"
    "对外承诺内容只允许引用已验证条目；knowledge_reference 快照引用时的版本号与证据等级，知识后续修订不影响历史追溯；"
    "检索命中不足自动降级为“仅内部参考 / 转人工”，而不是让模型编。境外侧 A/B 预筛 Agent 必须剔除纯个人身份，"
    "剔除置信不足或仍有残留则询盘整条舍弃、背调字段级剔除，规则修改需“申请 ≠ 审核 ≠ 会签”三方分离；"
    "全链路 traceId 写 agent_audit_event（仅追加、留存 ≥ 2 年），破坏性批量动作前自动生成快照，支持待审批→放行→整轮回滚。",
)
para(
    "一句话收尾：AI 提效在“量”，治理兜底在“界”——抽取、判重、取证、草稿、报告这些重复劳动交给 Agent，"
    "而对外承诺、审批放行、数据出境三类不可逆动作，系统层面就没给 AI 单独完成的路径。",
    10,
    GREY,
)

# ── 四、核心技术要点 ─────────────────────────────────────────────────────────
h("四、核心技术要点")
bullet("流程不可绕过（事件溯源）：", "漏斗阶段不是可直接写的字段，而是 funnel_event 仅追加事件流的投影；向前跃迁必须齐备上一阶段凭证，缺项直接 409 并一次性列全；原始询盘、审计、Outbox 表由数据库触发器拒绝 UPDATE/DELETE，留痕不可改写，每日对账支持差异一键重放。")
bullet("权限不可稀释（判定式 RBAC）：", "判定顺序为「能力并集 → 任一显式 deny 立即拒绝 → 按汇报层级钳制范围 → 行级归属校验 → 默认拒绝」；角色兼任无法绕过 deny，报价审批与赢单确认强制不得同人，权限矩阵在线可编辑且实时生效。")
bullet("规则可脱离环境验证：", "状态机、门控阈值、授权判定、SLA 计算全部下沉为 packages/domain（22 个领域目录）的无 IO 纯函数，接口层只做编排；自定义 ESLint 规则 icap/no-raw-time-constants 禁止裸时间常量，统一工时与工作日历口径。")
bullet("一致性与可恢复：", "Outbox 同事务写事件再由 relay 投递 BullMQ，替代「先写库后发消息」；摆渡任务以 task_id + attempt 幂等，pending→running→success→failed→dead 含 90s 租约、指数退避与死信；破坏性批量操作前自动生成数据快照，支持熔断与回滚审计。")
bullet(
    "跨境合规内建（境外 AI 预筛之外）：",
    "出境字段收紧为 3 个字段的白名单，PIPL/PDPA/SDPA 法定路径三选一，门禁不齐自动降级为仅样本并返回拒绝原因；"
    "双向去程/回程目录前缀隔离防回环放大；入站提示注入识别与出站 DLP 扫描均为本地规则，不依赖云端。",
)

# ── 五、工程组织要点 ─────────────────────────────────────────────────────────
h("五、工程组织要点")
bullet("文档与代码同源：", "页面导航、功能点编号、数据库注释、SDD、数据字典、思维导图统一取自 menu.ts 与实库，不会出现「文档说的和系统长得不一样」。")
bullet("结论可脚本复核：", ".selftest 下维护 175 个探针与自检脚本，文档中每个数字都对应一个可重跑脚本及其产出；数据字典 13 Sheet 由脚本从实库直接生成并逐格对账。")
bullet("重排可证明收敛：", "11 个一级模块整体重编号，牵动前端、路由映射、权限持久化键、数据库注释、文档五处，以一次迁移落库 + 3 个静态校验器（编号合法 / 无重复 / 菜单-路由-规格双向覆盖）验证 0 违规。")
bullet("质量门接入 CI：", "ESLint 9（含自定义规则）→ TypeScript 严格模式 → turbo 构建 → Vitest，另加文档对齐门禁（SDD↔代码、数据字典↔实库、思维导图↔menu.ts、流程图版式自检），违例即流水线失败。")
bullet("技术债显式登记：", "文档保留「已知风险」与「规划中」清单（menu.ts 标记 18 项规划：13 个功能点 + 5 个页面，附若干不改动的决策理由），不让占位设计冒充已完成能力。")

# ── 六、技术栈 ───────────────────────────────────────────────────────────────
h("六、技术栈")
para(
    "TypeScript · Node.js · NestJS 10 · React 18 · Vite · Ant Design · TanStack Query · Zustand · ECharts · "
    "PostgreSQL 16 · pgvector · Redis · BullMQ · pnpm workspace · Turborepo · Zod · argon2 · Docker · nginx · "
    "GitHub Actions · ESLint · Vitest · 阿里云 OSS · 事件溯源 · RBAC · DDD · PIPL/PDPA 合规",
    9.5,
    GREY,
)

# ── 七、电梯陈述 ─────────────────────────────────────────────────────────────
h("七、30 秒电梯陈述")
para(
    "这是一个把外贸询盘转化流程做成强约束系统的独立全栈项目，最大的特色是把 AI 当成编制内的数字员工而不是外挂工具："
    "12 类 Agent 与 9 个真人角色同轴跑完 S1–S8 全程，但干什么、到哪停手、谁能推翻都写在规则里。难点不在功能数量，"
    "而在如何保证流程不被绕过、留痕不被篡改、权限不被稀释、数据不出境违规。我的做法是：业务规则下沉为无 IO 的领域纯函数；"
    "阶段推进改成仅追加事件流的投影并在数据库层加仅追加触发器；权限做成 deny 优先的判定式而非查表；AI 三态授权做成"
    "取最严且不可降级，承诺类强制人工、知识引用受验证等级硬门控；合规做成出境字段白名单加法定路径门禁——任何一项不满足"
    "就返回 409 并说明缺什么，而不是静默放过。最后维护五套与代码同源的文档和一批质量门禁，使文档里的每个数字都能一键重跑核验。"
)

# ── 脚注 ─────────────────────────────────────────────────────────────────────
p = doc.add_paragraph()
p.paragraph_format.space_before = Pt(10)
p.alignment = WD_ALIGN_PARAGRAPH.LEFT
_cn(p.add_run("数据口径：docs/ICAP_SDD_V2.1.md（§9.2 路由清单、§16 交付清单）、docs/ICAP_DD_V2.1.xlsx（13 Sheet）、apps/web/src/nav/menu.ts；均由脚本从实库与源码扫描生成，可重跑复核。"), 8.5, False, GREY)

doc.save(OUT)
print(f"saved {OUT} bytes={OUT.stat().st_size}")

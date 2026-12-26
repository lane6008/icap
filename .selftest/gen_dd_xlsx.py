# -*- coding: utf-8 -*-
"""生成 ICAP_DD_V3.0.xlsx《ICAP_数据字典 V3.0》。

数据源（唯一事实源）：
  .selftest/schema_dump.json  ← node .selftest/dump_schema.mjs（PostgreSQL 实库 ICAP_pg，migration 至 0087）
  .selftest/dd_aux.json       ← node .selftest/dd_data.mjs（角色/能力点/菜单编号/物化视图/取值域释义）
运行：python .selftest/gen_dd_xlsx.py  →  docs/ICAP_DD_V3.0.xlsx
"""
import json
import re
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "ICAP_DD_V3.0.xlsx"

schema = json.loads((ROOT / ".selftest" / "schema_dump.json").read_text("utf-8"))
aux = json.loads((ROOT / ".selftest" / "dd_aux.json").read_text("utf-8"))

# migration 口径实时从仓库目录推导，避免文档写死过期数字
_mig = sorted(p.stem for p in (ROOT / "packages" / "db" / "migrations").glob("*.sql"))
MIG_FIRST, MIG_LAST, MIG_N = _mig[0][:4], _mig[-1][:4], len(_mig)

# ---------------------------------------------------------------- 样式
HDR_FILL = PatternFill("solid", fgColor="1F4E79")
HDR_FONT = Font(name="微软雅黑", size=10, bold=True, color="FFFFFF")
BODY_FONT = Font(name="微软雅黑", size=10)
TITLE_FONT = Font(name="微软雅黑", size=14, bold=True, color="1F4E79")
KEY_FONT = Font(name="微软雅黑", size=10, bold=True)
THIN = Side(style="thin", color="BFBFBF")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
WRAP = Alignment(vertical="top", wrap_text=True)
CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)


def cn_name(comment: str, fallback: str = "") -> str:
    """从表/列注释里取出中文名称（首个括号、冒号、换行之前的片段）。"""
    if not comment:
        return fallback
    first = str(comment).splitlines()[0].strip()
    seg = re.split(r"[（(：:，,。;；]", first, maxsplit=1)[0].strip()
    return seg or first[:24]


def add_sheet(wb, title, headers, widths, rows, freeze="A2", note=None):
    ws = wb.create_sheet(title)
    start = 1
    if note:
        ws.cell(row=1, column=1, value=note).font = Font(name="微软雅黑", size=9, italic=True, color="808080")
        start = 3
    for i, h in enumerate(headers, 1):
        c = ws.cell(row=start, column=i, value=h)
        c.fill, c.font, c.alignment, c.border = HDR_FILL, HDR_FONT, CENTER, BORDER
    for r, row in enumerate(rows, start + 1):
        for i, v in enumerate(row, 1):
            c = ws.cell(row=r, column=i, value=v)
            c.font, c.alignment, c.border = BODY_FONT, WRAP, BORDER
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = ws.cell(row=start + 1, column=1) if freeze == "A2" else ws[freeze]
    ws.auto_filter.ref = f"A{start}:{get_column_letter(len(headers))}{start + len(rows)}"
    ws.sheet_view.zoomScale = 100
    return ws


# ---------------------------------------------------------------- 派生索引
cols_by_table = {}
for col in schema["columns"]:
    cols_by_table.setdefault(col["table_name"], []).append(col)

pk_cols = {}
for u in schema["uniqs"]:
    if u["definition"].startswith("PRIMARY KEY"):
        pk_cols.setdefault(u["table_name"], []).append(u)
uniq_cons = [u for u in schema["uniqs"] if not u["definition"].startswith("PRIMARY KEY")]

fk_by_col = {}
for f in schema["fks"]:
    m = re.search(r"FOREIGN KEY \(([^)]+)\) REFERENCES ([\w.]+)\(([^)]+)\)(.*)", f["definition"])
    if m:
        f["_src"], f["_dst"], f["_act"] = m.group(1), f"{m.group(2)}({m.group(3)})", m.group(4).strip()
        for c in [x.strip() for x in m.group(1).split(",")]:
            fk_by_col[(f["table_name"], c)] = f"{m.group(2)}.{m.group(3)}"
    else:
        f["_src"], f["_dst"], f["_act"] = "", "", ""

ARRAY_RE = re.compile(r"'((?:[^']|'')*)'::")
ANY_RE = re.compile(r"\(?\b([a-z_][a-z0-9_]*)\b\)*\s*(?:::text)?\s*=\s*ANY\s*\(\s*\(?\s*ARRAY\[(.*?)\]", re.S)


def parse_check(d: str):
    """把 CHECK 定义解析成 (目标列串, 类别, 允许值串)。一条 CHECK 可覆盖多列。"""
    pairs = []
    for m in ANY_RE.finditer(d):
        vals = list(dict.fromkeys(v.replace("''", "'") for v in ARRAY_RE.findall(m.group(2))))
        pairs.append((m.group(1), " / ".join(vals)))
    if len(pairs) == 1:
        return pairs[0][0], "枚举取值域", pairs[0][1], [pairs[0]]
    if len(pairs) > 1:
        return ", ".join(p[0] for p in pairs), "组合枚举约束", "; ".join(f"{p[0]}: {p[1]}" for p in pairs), pairs
    col = ""
    mc = re.search(r"\b([a-z_][a-z0-9_]*)\b\s*(?:IS NULL|>=|<=|>|<)", d)
    if mc:
        col = mc.group(1)
    if re.search(r">=|<=|>|<", d):
        return col, "范围/条件约束", "", []
    return col, "业务表达式约束", "", []


check_parsed = []
enum_by_col = {}
other_check_by_col = {}
for c in schema["checks"]:
    col, kind, vals, pairs = parse_check(c["definition"])
    check_parsed.append((c["table_name"], c["name"], kind, col, vals, c["definition"]))
    if kind in ("枚举取值域", "组合枚举约束"):
        for pc, pv in pairs:
            enum_by_col[(c["table_name"], pc)] = pv
    elif col:
        other_check_by_col.setdefault((c["table_name"], col), []).append(c["name"])

vd_by_col = {v["col"]: v for v in aux["valueDomains"]}
tbl_cn = {t["name"]: cn_name(t["comment"], "人事只读源表（人员主数据）") for t in schema["tables"]}
mod_of = aux["tableModule"]
MOD_CN = aux["moduleNames"]


def module_sort_key(name):
    m = mod_of.get(name, "")
    return (0, m) if m.startswith("M") else (1, m or "zzz")


# ================================================================ 1 说明
wb = Workbook()
ws = wb.active
ws.title = "说明"
ws.sheet_view.showGridLines = False
ws.column_dimensions["A"].width = 26
ws.column_dimensions["B"].width = 96
ws.cell(row=1, column=1, value="ICAP 数据字典 V3.0").font = Font(name="微软雅黑", size=20, bold=True, color="1F4E79")
ws.cell(row=2, column=1, value="ICAP Data Dictionary V3.0").font = Font(name="微软雅黑", size=11, italic=True, color="808080")

DB = (schema.get("dbinfo") or [{}])[0]

info = [
    ("文档编号", "ICAP-DD-V3.0"),
    ("系统名称", "ICAP · 外贸询盘转化智能平台（Inquiry Conversion Agent Platform）"),
    ("版本 / 日期", "V3.0 / 2026-12-26"),
    ("数据来源", f"PostgreSQL {DB.get('pgver', '')} 实库 {DB.get('db', '')}（schema=public），migration {MIG_FIRST}..{MIG_LAST} 共 {MIG_N} 条全部已应用"),
    ("采集方式", "node .selftest/dump_schema.mjs → schema_dump.json；node .selftest/dd_data.mjs → dd_aux.json；本表由 python .selftest/gen_dd_xlsx.py 生成，可整体重跑复核"),
    ("编号口径", f"模块编号沿用 V2.1 编号体系（V3.0 文档版本）：一级 M1..M11 = 应用左侧一级导航顺序；二级 M<模块>-<页面序号> = items 数组序；三级 M<模块>-<页面序号>-<功能序号> = features 数组序（页面自上而下区块）。唯一事实源 apps/web/src/nav/menu.ts，当前 {len(MOD_CN)} 模块 / {len(aux['pages'])} 页 / {sum(p['featureCount'] for p in aux['pages'])} 功能点"),
    ("同批交付", "docs/ICAP_SDD_V3.0.md、docs/ICAP系统设计思维导图V3.0.pos、docs/ICAP_询盘转化8级漏斗_13泳道流程图V3.0.svg/.png、docs/ICAP_PRD_V3.0.md、docs/ICAP_SAD代码结构说明V3.0.md、docs/ICAP_UTM_V2.1.md（版本不变）、docs/ICAP_PDP_V1.1.md（版本不变）"),
    ("关联文档", "docs/ICAP_PRD_V3.0.md（需求，正文采用现行编号并附历史对照表）、docs/ICAP_PDP_V1.1.md（设计原则，正文保留旧编号）、docs/compliance/*（合规基线与出境字段清单）"),
]
r = 4
for k, v in info:
    ws.cell(row=r, column=1, value=k).font = KEY_FONT
    c = ws.cell(row=r, column=2, value=v)
    c.font, c.alignment = BODY_FONT, WRAP
    ws.cell(row=r, column=1).fill = PatternFill("solid", fgColor="EAF1F8")
    ws.cell(row=r, column=1).border = BORDER
    c.border = BORDER
    r += 1

r += 1
ws.cell(row=r, column=1, value="结构统计").font = TITLE_FONT
r += 1
stats = [
    ("数据表", len(schema["tables"])),
    ("字段（列）", len(schema["columns"])),
    ("其中带中文注释的字段", sum(1 for c in schema["columns"] if c["comment"])),
    ("主键约束", len(pk_cols)),
    ("唯一约束（非主键）", len(uniq_cons)),
    ("外键约束", len(schema["fks"])),
    ("CHECK 约束", len(schema["checks"])),
    ("其中枚举取值域型 CHECK", sum(1 for x in check_parsed if x[2] in ("枚举取值域", "组合枚举约束"))),
    ("索引", len(schema["indexes"])),
    ("触发器", len(schema["triggers"])),
    ("物化视图", len({m["name"] for m in aux["matviews"]})),
    ("PostgreSQL 原生 enum 类型", len(schema["enums"])),
    ("PostgreSQL domain 类型", len(schema["domains"])),
    ("角色", len(aux["roles"])),
    ("能力点", len(aux["capTable"])),
    ("一级模块 / 二级页面 / 三级功能点", f"{len(MOD_CN)} / {len(aux['pages'])} / {sum(p['featureCount'] for p in aux['pages'])}"),
]
for k, v in stats:
    ws.cell(row=r, column=1, value=k).font = KEY_FONT
    ws.cell(row=r, column=1).fill = PatternFill("solid", fgColor="F5F5F5")
    ws.cell(row=r, column=1).border = BORDER
    c = ws.cell(row=r, column=2, value=v)
    c.font, c.border = BODY_FONT, BORDER
    r += 1

r += 1
ws.cell(row=r, column=1, value="设计口径与阅读须知").font = TITLE_FONT
r += 1
notes = [
    ("取值域表达", "全库不使用 PostgreSQL 原生 enum（0 个），所有枚举一律 varchar/text + CHECK（col = ANY(ARRAY[...])）。因此迁移可演进、跨库可比对，取值域以本表「CHECK 取值域」sheet 为准。"),
    ("软删除", "业务主对象统一 deleted_at timestamptz NULL，配合部分索引（WHERE deleted_at IS NULL）；不使用物理删除。仅追加表（inquiry_raw、funnel_event、agent_audit_event、outbox_event）由触发器拒绝 UPDATE/DELETE。"),
    ("组织隔离", "所有业务表带 org_id，取值来自 ICAP_ORG_ID（当前 1）；应用账号 icap_app 无跨 org 写入路径。"),
    ("时间", "统一 timestamptz（含时区），业务工时口径见 SDD §6.4（每工作日 9 小时、Asia/Shanghai）。"),
    ("金额与数量", "numeric(p,s) 显式精度；折扣/税率用 numeric(5,2)~numeric(8,4)，不用 float。"),
    ("向量与全文", "knowledge_entry.embedding 为 pgvector vector(1536)（HNSW 索引），tsv 为 tsvector（GIN 索引）。"),
    ("三套数据库账号", "icap_app（业务运行，person/department 仅 SELECT）、icap_projection（投影器）、icap_ownership_sync（归属同步）；迁移用 owner 账号。见 SDD §7.4。"),
    ("注释即字典", "表/列注释由 migration 维护，是中文业务口径的落库位置；本表字段明细中的「注释」列直接取自 col_description，不做二次改写。"),
    ("已知缺口", "person 表缺表级注释（57 表中唯一），已在 SDD §13.3 记为下次迁移补齐项；本表其中文名依据 0001/0002 迁移脚注推导。"),
    ("V2.1 编号口径", "表/列注释中的模块编号已于 migration 0077 按 V2.1 导航顺序重写（M6 规则页归位、原 M8/M9/M10 平移为 M9/M10/M11）；库内快照存于 icap_setting(key='module.numbering')，校验脚本 .selftest/db_code_scan.mjs。"),
    ("V2.2 术语口径", "中文业务用词「丢单」已于 migration 0085 全量归一为「输单」（表/列注释 + 既有留痕文本），英文枚举与列名保持 `lost` 不变，取值域、CHECK 约束、接口契约零变化；本表注释列直接反映归一后的库内文本。"),
    ("V3.0 版本说明", "本轮六件套统一升版 V3.0（思维导图/泳道图/PRD/SDD/DD/SAD），无新增数据库迁移；库内 icap_setting(key='module.numbering') 快照仍为 migration 0087 写入的 V2.2（64 页 / 228 功能点），文档升版不改写库内历史快照。"),
]
for k, v in notes:
    ws.cell(row=r, column=1, value=k).font = KEY_FONT
    ws.cell(row=r, column=1).fill = PatternFill("solid", fgColor="F5F5F5")
    ws.cell(row=r, column=1).border = BORDER
    c = ws.cell(row=r, column=2, value=v)
    c.font, c.alignment, c.border = BODY_FONT, WRAP, BORDER
    ws.row_dimensions[r].height = 34
    r += 1

r += 1
ws.cell(row=r, column=1, value="Sheet 导航").font = TITLE_FONT
r += 1
sheets_doc = [
    ("表清单", f"{len(schema['tables'])} 张表：中文名、归属模块、列数、估算行数、占用、PK/唯一/FK/CHECK/索引/触发器计数、表注释"),
    ("字段明细", f"{len(schema['columns'])} 列：类型、可空、默认值、主键、序列、枚举取值域、外键目标、其他 CHECK、注释、归属模块"),
    ("CHECK 取值域", f"{len(check_parsed)} 条 CHECK：区分枚举取值域 / 范围条件 / 业务表达式，含关键列业务释义"),
    ("外键", f"{len(schema['fks'])} 条外键：源表.列 → 目标表.列，含 ON DELETE 行为"),
    ("唯一约束", f"{len(uniq_cons)} 条非主键唯一约束（含部分唯一索引式约束）"),
    ("索引", f"{len(schema['indexes'])} 个索引：类型（主键/唯一/普通）、方法（btree/gin/hnsw）、字段、是否部分索引及条件"),
    ("触发器", f"{len(schema['triggers'])} 个触发器：时机、事件、执行函数、用途"),
    ("物化视图", "mv_funnel_stage 及其 5 列口径（派生聚合，非第二事实源）"),
    ("角色", f"{len(aux['roles'])} 个角色：编码、中文名、是否内置、说明、在岗人数"),
    ("能力点矩阵", f"{len(aux['capTable'])} 个能力点 × {len(aux['roleCodes'])} 角色的授予矩阵（允:scope / 禁:scope）"),
    ("模块与页面索引", f"{len(MOD_CN)} 个一级模块 / {len(aux['pages'])} 个二级页面：编号、页面名、路由 key、前端路由、功能点数"),
    ("三级功能点", f"{sum(p['featureCount'] for p in aux['pages'])} 个功能点：编号、名称、实现状态"),
]
for k, v in sheets_doc:
    ws.cell(row=r, column=1, value=k).font = KEY_FONT
    ws.cell(row=r, column=1).border = BORDER
    c = ws.cell(row=r, column=2, value=v)
    c.font, c.alignment, c.border = BODY_FONT, WRAP, BORDER
    r += 1

# ================================================================ 2 表清单
rows = []
for i, t in enumerate(sorted(schema["tables"], key=lambda x: module_sort_key(x["name"])), 1):
    n = t["name"]
    rows.append([
        i, n, tbl_cn[n], mod_of.get(n, ""), len(cols_by_table.get(n, [])),
        t["est_rows"], t["size"],
        len(pk_cols.get(n, [])),
        sum(1 for u in uniq_cons if u["table_name"] == n),
        sum(1 for f in schema["fks"] if f["table_name"] == n),
        sum(1 for c in schema["checks"] if c["table_name"] == n),
        sum(1 for x in schema["indexes"] if x["table_name"] == n),
        sum(1 for x in schema["triggers"] if x["table_name"] == n),
        t["comment"] or "（暂无表注释）",
    ])
add_sheet(
    wb, "表清单",
    ["序号", "表名", "中文名称", "归属模块", "列数", "估算行数", "占用", "主键", "唯一", "外键", "CHECK", "索引", "触发器", "表注释（业务口径）"],
    [5, 24, 20, 16, 6, 10, 9, 6, 6, 6, 7, 6, 7, 90],
    rows,
    note=f"共 {len(rows)} 张表；按「归属模块 → 表名」排序。估算行数来自 pg_class.reltuples（ANALYZE 后值），仅作规模参考。",
)

# ================================================================ 3 字段明细
rows = []
k = 0
for t in sorted(schema["tables"], key=lambda x: module_sort_key(x["name"])):
    n = t["name"]
    for col in sorted(cols_by_table.get(n, []), key=lambda c: c["ord"]):
        k += 1
        enum = enum_by_col.get((n, col["name"]), "")
        others = ", ".join(other_check_by_col.get((n, col["name"]), []))
        vd = vd_by_col.get(f"{n}.{col['name']}")
        rows.append([
            k, mod_of.get(n, ""), n, tbl_cn[n], col["ord"], col["name"], col["type"],
            "否" if not col["nullable"] else "是",
            col["default_expr"] or "", "PK" if col["is_pk"] else "",
            "IDENTITY" if col.get("is_identity") else "",
            fk_by_col.get((n, col["name"]), ""),
            enum, others,
            col["comment"] or (vd["label"] if vd else ""),
        ])
add_sheet(
    wb, "字段明细",
    ["序号", "归属模块", "表名", "表中文名", "列序", "字段名", "数据类型", "可空", "默认值", "键", "自增", "外键指向", "枚举取值域", "其他 CHECK", "注释 / 业务口径"],
    [5, 14, 22, 18, 5, 22, 20, 6, 16, 5, 9, 22, 40, 18, 72],
    rows,
    note=f"共 {len(rows)} 列。「可空」列：否 = NOT NULL。枚举取值域由 CHECK（col = ANY(ARRAY[...])）解析而来，全库不使用 PostgreSQL 原生 enum。",
)

# ================================================================ 4 CHECK 取值域
rows = []
for i, (tn, nm, kind, col, vals, defn) in enumerate(sorted(check_parsed, key=lambda x: (module_sort_key(x[0]), x[0], x[1])), 1):
    vd = vd_by_col.get(f"{tn}.{col}")
    rows.append([i, mod_of.get(tn, ""), tn, tbl_cn[tn], nm, kind, col, vals, (vd["vals"] if vd else ""), (vd["label"] if vd else ""), defn])
add_sheet(
    wb, "CHECK 取值域",
    ["序号", "归属模块", "表名", "表中文名", "约束名", "类别", "目标列", "允许值（解析）", "取值域（口径）", "业务释义", "原始定义"],
    [5, 14, 22, 18, 30, 16, 20, 44, 34, 60, 76],
    rows,
    note=f"共 {len(rows)} 条 CHECK 约束。「取值域 / 业务释义」两列在库内注释与 SDD 口径中人工核定，仅覆盖关键业务列；「允许值」为从 definition 自动解析的结果。",
)

# ================================================================ 5 外键
rows = []
for i, f in enumerate(sorted(schema["fks"], key=lambda x: (module_sort_key(x["table_name"]), x["name"])), 1):
    rows.append([
        i, mod_of.get(f["table_name"], ""), f["table_name"], tbl_cn.get(f["table_name"], ""), f["name"],
        f["_src"], f["_dst"], (f["_act"] or "默认（NO ACTION / RESTRICT 语义）"), f["definition"],
    ])
add_sheet(
    wb, "外键",
    ["序号", "归属模块", "表名", "表中文名", "约束名", "源列", "目标", "参考动作", "原始定义"],
    [5, 14, 22, 18, 30, 20, 26, 28, 76],
    rows,
    note=f"共 {len(rows)} 条物理外键。另有多处「逻辑引用」刻意不加 FK（如 ownership.owner_person_id → person.id、icap_user.person_id → person(id)），因 person/department 为人事只读源表且无可用主键，详见列注释。",
)

# ================================================================ 6 唯一约束
rows = []
for i, u in enumerate(sorted(uniq_cons, key=lambda x: (module_sort_key(x["table_name"]), x["name"])), 1):
    rows.append([i, mod_of.get(u["table_name"], ""), u["table_name"], tbl_cn.get(u["table_name"], ""), u["name"], u["definition"]])
add_sheet(
    wb, "唯一约束",
    ["序号", "归属模块", "表名", "表中文名", "约束名", "定义"],
    [5, 14, 24, 18, 34, 96],
    rows,
    note=f"共 {len(rows)} 条非主键唯一约束（另有 {len(pk_cols)} 条主键）。业务唯一性另有部分唯一索引实现，见「索引」sheet 中类型为「唯一」且带 WHERE 的行。",
)

# ================================================================ 7 索引
IDX_CN = {"btree": "B 树", "gin": "GIN（倒排）", "hnsw": "HNSW（向量近邻）", "gist": "GiST"}


def parse_index(defn):
    kind = "主键" if re.search(r"_pkey\b", defn) or "PRIMARY" in defn else ("唯一" if defn.startswith("CREATE UNIQUE INDEX") else "普通")
    m = re.search(r"CREATE (?:UNIQUE )?INDEX \S+ ON \S+ (?:USING (\w+) )?\((.*?)\)(?: WHERE (.*))?$", defn, re.S)
    if not m:
        m = re.search(r"CREATE (?:UNIQUE )?INDEX \S+ ON \S+ (?:USING (\w+) )?\((.*?)\)(.*)$", defn, re.S)
    method = (m.group(1) or "btree") if m and m.group(1) else "btree"
    cols = m.group(2).replace("\n", " ").strip() if m else ""
    tail = (m.group(3) or "") if m and len(m.groups()) > 2 else ""
    partial = "是" if " WHERE " in defn else ""
    where = ""
    wm = re.search(r" WHERE (.*)$", defn)
    if wm:
        where = wm.group(1).strip()
        while where.endswith(")") and where.count("(") < where.count(")"):
            where = where[:-1].rstrip()
    return kind, method, cols, partial, where


rows = []
for i, x in enumerate(sorted(schema["indexes"], key=lambda y: (module_sort_key(y["table_name"]), y["table_name"], y["name"])), 1):
    kind, method, cols, partial, where = parse_index(x["definition"])
    rows.append([i, mod_of.get(x["table_name"], ""), x["table_name"], tbl_cn.get(x["table_name"], ""), x["name"], kind, IDX_CN.get(method, method), cols, partial, where, x["definition"]])
add_sheet(
    wb, "索引",
    ["序号", "归属模块", "表名", "表中文名", "索引名", "类型", "方法", "字段", "部分索引", "WHERE 条件", "原始定义"],
    [5, 14, 24, 18, 34, 8, 16, 44, 9, 40, 84],
    rows,
    note=f"共 {len(rows)} 个索引（含主键/唯一约束背后的自动索引）。软删除表普遍使用部分索引 WHERE deleted_at IS NULL，共 {sum(1 for x in schema['indexes'] if 'WHERE' in x['definition'])} 个。",
)

# ================================================================ 8 触发器
TRG_CN = {
    "set_updated_at": "写库前自动维护 updated_at 时间戳",
    "deny_audit_mutation": "仅追加守卫：拒绝 UPDATE / DELETE（留痕不可改写）",
    "trg_inquiry_projection_guard_fn": "投影列守卫：禁止直接改写 inquiry 上的漏斗只读投影列",
    "ke_search_vector": "知识条目全文检索列（tsv）自动同步生成",
}
rows = []
for i, x in enumerate(sorted(schema["triggers"], key=lambda y: (module_sort_key(y["table_name"]), y["table_name"], y["name"])), 1):
    d = x["definition"]
    timing = "BEFORE" if "BEFORE" in d else ("AFTER" if "AFTER" in d else ("INSTEAD OF" if "INSTEAD OF" in d else ""))
    events = ", ".join(re.findall(r"(INSERT|UPDATE|DELETE|TRUNCATE)", d))
    fn = re.search(r"EXECUTE FUNCTION (\S+?)\(", d)
    fns = fn.group(1) if fn else ""
    rows.append([i, mod_of.get(x["table_name"], ""), x["table_name"], tbl_cn.get(x["table_name"], ""), x["name"], timing, events, fns, TRG_CN.get(fns, ""), d])
add_sheet(
    wb, "触发器",
    ["序号", "归属模块", "表名", "表中文名", "触发器名", "时机", "事件", "执行函数", "用途", "原始定义"],
    [5, 14, 24, 18, 34, 12, 20, 30, 34, 90],
    rows,
    note=f"共 {len(rows)} 个触发器。其中「仅追加（append-only）」守卫是本项目留痕纪律的数据库层兜底：漏斗阶段、原始询盘、审计、Outbox 一律不可改写。",
)

# ================================================================ 9 物化视图
rows = []
for i, m in enumerate(aux["matviews"], 1):
    rows.append([i, m["name"], cn_name(m["comment"]) or m["name"], m["ord"], m["col"], m["type"], m["col_comment"] or "", m["comment"] or ""])
add_sheet(
    wb, "物化视图",
    ["序号", "视图名", "中文名", "列序", "列名", "类型", "列注释", "视图注释（口径）"],
    [5, 22, 18, 6, 20, 20, 50, 80],
    rows,
    note="实库仅 1 个物化视图（pg_class.relkind='m'，注意 pg_views 查不到）。它是漏斗看板的派生聚合，由 funnel_event 重放得到，不作为第二套事实源；刷新由投影器负责。",
)

# ================================================================ 10 角色
rows = []
for i, ro in enumerate(aux["roles"], 1):
    rows.append([i, ro["code"], ro["name"], "是" if ro["is_system"] else "否", ro["users"], ro["description"] or ""])
add_sheet(
    wb, "角色",
    ["序号", "角色编码", "角色中文名", "内置", "在岗用户数", "说明"],
    [5, 22, 20, 8, 12, 90],
    rows,
    note=f"共 {len(rows)} 个角色，合计 {sum(int(x['users']) for x in aux['roles'])} 个用户。一人 = 1 个主角色 + 至多 2 个同部门线更低层级兼任；数据范围由 icap_user_closure 预计算闭包展开。",
)

# ================================================================ 11 能力点矩阵
rc = aux["roleCodes"]
rn = {x["code"]: x["name"] for x in aux["roles"]}
rows = []
for i, cp in enumerate(aux["capTable"], 1):
    rows.append([i, cp["capability"]] + [cp.get(c, "") for c in rc])
add_sheet(
    wb, "能力点矩阵",
    ["序号", "能力点"] + [f"{c}\n{rn.get(c, '')}" for c in rc],
    [5, 30] + [16] * len(rc),
    rows,
    note=f"共 {len(rows)} 个能力点 × {len(rc)} 个角色。「允:scope」= 授予及数据范围（self 本人 / team 团队 / department 部门 / company 全公司）；「禁:scope」= 显式 deny，判定优先级最高，任何兼任或更高授权都不能覆盖；空白 = 未授予（默认拒绝）。",
)

# ================================================================ 12 模块与页面索引
pages = aux["pages"]
rows = []
i = 0
for mod in sorted(MOD_CN, key=lambda x: int(x[1:])):
    ps = [p for p in pages if p["module"] == mod]
    i += 1
    rows.append([i, mod, MOD_CN[mod], "一级模块", "", "", len(ps), sum(p["featureCount"] for p in ps), "", ""])
    for p in ps:
        rows.append(["", p["code"], p["title"], "二级页面", p["key"], p["route"], "", p["featureCount"], "", ""])
add_sheet(
    wb, "模块与页面索引",
    ["序号", "编号", "名称", "层级", "路由 key", "前端路由", "页面数", "功能点数", "V1.4 编号", "备注"],
    [6, 12, 22, 10, 22, 30, 8, 10, 12, 40],
    rows,
    note="顺序 = 应用左侧导航顺序 = 模块编号顺序（V2.1 口径，唯一事实源 apps/web/src/nav/menu.ts）。「V1.4 编号」列见 SDD §3.2（V1.4→V2.0）与 §3.3（V2.0→V2.1）对照表：M1-04 外贸工具箱→M8、M8 系统设置→M9、M9 登录页→M10、M10 飞书集成→M11；M6 规则页按导航归位为 M6-03 线索等级 / M6-04 背调 / M6-05 分派 / M6-06 超时。",
)

# ================================================================ 13 三级功能点
ST_CN = {"ready": "已实现", "planned": "规划中", "partial": "部分实现", "dev": "开发中"}
rows = []
k = 0
for p in pages:
    for f in p["featureList"]:
        k += 1
        rows.append([k, p["module"], MOD_CN.get(p["module"], ""), p["code"], p["title"], f["code"], f["title"], ST_CN.get(f["status"], f["status"]), f["status"]])
add_sheet(
    wb, "三级功能点",
    ["序号", "模块", "模块名称", "页面编号", "页面名称", "功能点编号", "功能点名称", "状态", "状态码"],
    [5, 8, 16, 12, 20, 15, 66, 10, 10],
    rows,
    note=f"共 {len(rows)} 个三级功能点。「规划中」条目 = 菜单/规格已占位但代码尚未实现，汇总见 SDD §15.3。",
)

wb.save(OUT)
print(f"saved {OUT} sheets={len(wb.sheetnames)}")
for n in wb.sheetnames:
    print(" -", n, wb[n].max_row, "x", wb[n].max_column)

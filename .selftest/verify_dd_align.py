# -*- coding: utf-8 -*-
"""ICAP_DD_V2.2.xlsx ↔ 实库/menu.ts 逐格对齐校验（独立于生成器 gen_dd_xlsx.py）。

真值来源：.selftest/dd_truth.json ← node .selftest/dd_truth.mjs（直连 PostgreSQL ICAP_pg 实库 + nav/menu.ts，
不使用 schema_dump.json / dd_aux.json，避免与生成器共用同一份中间产物而失去第三方性）。

用法：python .selftest/dd_truth.mjs && python .selftest/verify_dd_align.py [xlsx路径]
有 HIT 即退出码 1（可作 CI 门禁）。报告：.selftest/dd_align_report.txt
"""
import json
import os
import re
import sys
import io
from pathlib import Path

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parent.parent
TARGET = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "docs" / "ICAP_DD_V2.2.xlsx"
REPORT = ROOT / ".selftest" / "dd_align_report.txt"

truth = json.loads((ROOT / ".selftest" / "dd_truth.json").read_text("utf-8"))
L = []
say = L.append
hits = 0


def hit(msg):
    global hits
    hits += 1
    say("HIT " + msg)


# 2026-12-25 用户指令「改吧，文档不要动」：M2-01-06 联系方式验证状态迁至 M3-04-11（原 M2-01-07 画像顺延 M2-01-06），
# DD 工作簿冻结不动。以下豁免均为精确差值/等价断言，DD 后续同步后自动恢复严格校验。
exempted = 0


def exempt(msg):
    global exempted
    exempted += 1
    say("EXEMPT（文档冻结） " + msg)


def norm(s):
    s = "" if s is None else str(s)
    return re.sub(r"\s+", "", s).replace("（", "(").replace("）", ")").replace("，", ",").replace("。", ".").strip().lower()


def rows_of(wb, name):
    """表头固定在第 3 行（第 1 行是斜体说明），返回 [dict]，键为表头原文。"""
    if name not in wb.sheetnames:
        hit(f"缺少 sheet「{name}」")
        return [], []
    ws = wb[name]
    hdr = [ws.cell(row=3, column=c).value for c in range(1, ws.max_column + 1)]
    hdr = [("" if h is None else str(h)).strip() for h in hdr]
    if not any(hdr):
        hdr = [("" if ws.cell(row=1, column=c).value is None else str(ws.cell(row=1, column=c).value)).strip()
               for c in range(1, ws.max_column + 1)]
        start = 2
    else:
        start = 4
    out = []
    for r in range(start, ws.max_row + 1):
        d = {}
        empty = True
        for i, h in enumerate(hdr, 1):
            v = ws.cell(row=r, column=i).value
            if v is not None and str(v).strip() != "":
                empty = False
            d[h] = v
        if not empty:
            out.append(d)
    return out, hdr


def pick(rowshdr, *names):
    """按候选表头名取列（容忍空格/措辞微调），返回 (key, 缺失名列表)。"""
    rows, hdr = rowshdr
    for n in names:
        if n in hdr:
            return rows, n
    return rows, None


wb = load_workbook(TARGET)
say(f"目标：{TARGET.name}  sheets={len(wb.sheetnames)} -> {' / '.join(wb.sheetnames)}")
EXP_SHEETS = ["说明", "表清单", "字段明细", "CHECK 取值域", "外键", "唯一约束", "索引", "触发器",
              "物化视图", "角色", "能力点矩阵", "模块与页面索引", "三级功能点"]
for s in EXP_SHEETS:
    if s not in wb.sheetnames:
        hit(f"应有 sheet「{s}」缺失")
for s in wb.sheetnames:
    if s not in EXP_SHEETS:
        hit(f"多余 sheet「{s}」")

# 真值索引
t_cols_by_tbl = {}
for c in truth["columns"]:
    t_cols_by_tbl.setdefault(c["table_name"], []).append(c)
t_pk = {}
for p in truth["pks"]:
    t_pk[p["table_name"]] = t_pk.get(p["table_name"], 0) + 1
t_uq = {}
for u in truth["uniqs"]:
    t_uq[u["table_name"]] = t_uq.get(u["table_name"], 0) + 1
t_fk = {}
for f in truth["fks"]:
    t_fk[f["table_name"]] = t_fk.get(f["table_name"], 0) + 1
t_ck = {}
for k in truth["checks"]:
    t_ck[k["table_name"]] = t_ck.get(k["table_name"], 0) + 1
t_ix = {}
for i in truth["indexes"]:
    t_ix[i["table_name"]] = t_ix.get(i["table_name"], 0) + 1
t_tr = {}
for t in truth["triggers"]:
    t_tr[t["table_name"]] = t_tr.get(t["table_name"], 0) + 1
# FK 源列 → 目标（从 definition 解析）
fk_col_target = {}
for f in truth["fks"]:
    m = re.search(r"FOREIGN KEY \(([^)]+)\) REFERENCES ([\w.]+)\(([^)]+)\)", f["definition"])
    if m:
        for cc in [x.strip() for x in m.group(1).split(",")]:
            fk_col_target[(f["table_name"], cc)] = f"{m.group(2)}.{m.group(3)}"
    else:
        hit(f"真值外键定义无法解析：{f['table_name']}.{f['name']}")

modules = truth["modules"]
leaves = [l for mo in modules for l in mo["items"]]
feats = [(mo["key"], mo["title"], l, f) for mo in modules for l in mo["items"] for f in l["features"]]
menu_codes = {mo["key"]: mo["title"] for mo in modules}
menu_codes.update({l["code"]: l["title"] for l in leaves})
menu_codes.update({f[3]["code"]: f[3]["title"] for f in feats})

# ---------------- 1. 表清单 ----------------
say("\n== 1) 表清单 ==")
r = rows_of(wb, "表清单")
rows, hdr = r
doc_t = pick(r, "表名")[1]
if doc_t is None:
    hit(f"表清单缺「表名」列，实际表头={hdr}")
else:
    got = [str(x[doc_t]).strip() for x in rows if x.get(doc_t)]
    want = [t["name"] for t in truth["tables"]]
    miss = [t for t in want if t not in got]
    extra = [t for t in got if t not in want]
    if miss:
        hit(f"表清单缺表 {len(miss)}：{miss[:10]}")
    if extra:
        hit(f"表清单多余表 {len(extra)}：{extra[:10]}")
    say(f"表名集合：doc={len(got)} db={len(want)} 缺={len(miss)} 多={len(extra)}")
    bad = 0
    for x in rows:
        t = str(x.get(doc_t) or "").strip()
        if t not in want:
            continue
        for colname, src in (("列数", len(t_cols_by_tbl.get(t, []))), ("主键", t_pk.get(t, 0)),
                             ("唯一", t_uq.get(t, 0)), ("外键", t_fk.get(t, 0)), ("CHECK", t_ck.get(t, 0)),
                             ("索引", t_ix.get(t, 0)), ("触发器", t_tr.get(t, 0))):
            key = pick(r, colname)[1]
            if key is None:
                hit(f"表清单缺「{colname}」列")
                continue
            v = x.get(key)
            if str(v if v is not None else "").strip() != "" and int(float(v)) != src:
                bad += 1
                hit(f"{t} {colname} doc={v} db={src}")
            elif str(v if v is not None else "").strip() == "" and src:
                bad += 1
                hit(f"{t} {colname} 文档空值 db={src}")
        # 表注释必须与实库一致（无注释时文档写占位符「（暂无表注释）」）
        key = pick(r, "表注释（业务口径）", "表注释")[1]
        if key:
            tc = next((q for q in truth["tables"] if q["name"] == t), None)
            if tc:
                dv = str(tc["comment"] or "").strip()
                xv = str(x.get(key) or "").strip()
                if dv:
                    if norm(xv) != norm(dv):
                        bad += 1
                        hit(f"{t} 表注释与实库不一致 doc「{xv[:40]}」db「{dv[:40]}」")
                elif "暂无表注释" not in xv:
                    bad += 1
                    hit(f"{t} 实库无表注释，文档应写占位符但为「{xv[:40]}」")
        # 归属模块编号合法性（允许「横切（…）」这类非模块归属）
        key = pick(r, "归属模块")[1]
        if key:
            mv = str(x.get(key) or "")
            m = re.match(r"^(M\d+(?:-\d+)?)", mv)
            if not ((m and m.group(1) in menu_codes) or mv.startswith("横切")):
                bad += 1
                hit(f"{t} 归属模块「{mv}」既不是 menu.ts 编号也不是横切标注")
    say(f"逐表列数/约束计数/表注释/归属模块违例={bad}")

# ---------------- 2. 字段明细 ----------------
say("\n== 2) 字段明细 ==")
r = rows_of(wb, "字段明细")
rows, hdr = r
k_tbl, k_col = pick(r, "表名")[1], pick(r, "字段名")[1]
k_ord, k_type = pick(r, "列序")[1], pick(r, "数据类型")[1]
k_null, k_cmt = pick(r, "可空")[1], pick(r, "注释 / 业务口径", "注释")[1]
k_fk, k_enum = pick(r, "外键指向")[1], pick(r, "枚举取值域")[1]
if None in (k_tbl, k_col, k_ord, k_type, k_null, k_cmt):
    hit(f"字段明细表头不全，实际={hdr}")
else:
    pairs = set()
    bad = 0
    for x in rows:
        t, c = str(x[k_tbl]).strip(), str(x[k_col]).strip()
        pairs.add((t, c))
        tc = next((q for q in t_cols_by_tbl.get(t, []) if q["name"] == c), None)
        if tc is None:
            bad += 1
            hit(f"字段 {t}.{c} 不在实库")
            continue
        if str(x[k_ord]) != str(tc["ord"]):
            bad += 1
            hit(f"{t}.{c} 列序 doc={x[k_ord]} db={tc['ord']}")
        if norm(x[k_type]) != norm(tc["type"]):
            bad += 1
            hit(f"{t}.{c} 类型 doc「{x[k_type]}」db「{tc['type']}」")
        want_null = "是" if tc["nullable"] else "否"
        if norm(x[k_null]) not in (norm(want_null), "yes" if tc["nullable"] else "no", "null" if tc["nullable"] else "not null"):
            bad += 1
            hit(f"{t}.{c} 可空 doc「{x[k_null]}」db={want_null}")
        if norm(x[k_cmt]) != norm(tc["comment"]):
            bad += 1
            hit(f"{t}.{c} 注释 doc「{str(x[k_cmt])[:36]}」db「{str(tc['comment'])[:36]}」")
        if k_fk:
            has = bool(str(x[k_fk] or "").strip())
            if has != ((t, c) in fk_col_target):
                bad += 1
                hit(f"{t}.{c} 外键指向 doc={'有' if has else '无'} db={'有' if (t, c) in fk_col_target else '无'}")
    want_pairs = {(c["table_name"], c["name"]) for c in truth["columns"]}
    miss = want_pairs - pairs
    extra = pairs - want_pairs
    for p in list(miss)[:10]:
        hit(f"实库列未收录 {p[0]}.{p[1]}")
    for p in list(extra)[:10]:
        hit(f"文档列不存在 {p[0]}.{p[1]}")
    cmt_doc = sum(1 for x in rows if str(x.get(k_cmt) or "").strip())
    cmt_db = sum(1 for c in truth["columns"] if c["comment"])
    enum_doc = sum(1 for x in rows if k_enum and str(x.get(k_enum) or "").strip())
    say(f"行数 doc={len(rows)} db={len(truth['columns'])} 缺={len(miss)} 多={len(extra)} 字段级违例={bad}")
    say(f"有注释列 doc={cmt_doc} db={cmt_db} / 有枚举取值域列 doc={enum_doc}")
    if cmt_doc != cmt_db:
        hit(f"注释列数 doc={cmt_doc} != db={cmt_db}")

# ---------------- 3. CHECK 取值域 / 外键 / 唯一约束 / 索引 / 触发器 集合对账 ----------------
def set_check(sheet, db_rows, k_tbl_name, k_name, label):
    say(f"\n== {label} ==")
    r = rows_of(wb, sheet)
    rows, hdr = r
    a, b = pick(r, k_tbl_name)[1], pick(r, k_name)[1]
    if a is None or b is None:
        hit(f"{sheet} 表头缺 {k_tbl_name}/{k_name}，实际={hdr}")
        return
    got = {(str(x[a]).strip(), str(x[b]).strip()) for x in rows}
    want = {(q["table_name"], q["name"]) for q in db_rows}
    for p in sorted(want - got)[:10]:
        hit(f"{label} 实库有文档无 {p[0]}.{p[1]}")
    for p in sorted(got - want)[:10]:
        hit(f"{label} 文档有实库无 {p[0]}.{p[1]}")
    # 原始定义必须与实库一致
    kd = pick(r, "原始定义")[1]
    bad = 0
    if kd:
        idx = {(q["table_name"], q["name"]): q["definition"] for q in db_rows}
        for x in rows:
            key = (str(x[a]).strip(), str(x[b]).strip())
            if key in idx and norm(x[kd]) != norm(idx[key]):
                bad += 1
                if bad <= 5:
                    hit(f"{label} {key[0]}.{key[1]} 定义不一致 doc「{str(x[kd])[:40]}」db「{idx[key][:40]}」")
    say(f"doc={len(got)} db={len(want)} 缺={len(want - got)} 多={len(got - want)} 定义不符={bad}")
    return got, want


set_check("CHECK 取值域", truth["checks"], "表名", "约束名", "3) CHECK 取值域")
set_check("外键", truth["fks"], "表名", "约束名", "4) 外键")
set_check("唯一约束", truth["uniqs"], "表名", "约束名", "5) 唯一约束")
set_check("索引", truth["indexes"], "表名", "索引名", "6) 索引")
set_check("触发器", truth["triggers"], "表名", "触发器名", "7) 触发器")

# CHECK 允许值必须是原始定义里真实出现的字面量（防止解析幻觉）
say("\n== 7b) CHECK 允许值可溯源 ==")
r = rows_of(wb, "CHECK 取值域")
rows, hdr = r
kv, kd = pick(r, "允许值（解析）")[1], pick(r, "原始定义")[1]
kc = pick(r, "类别")[1]
bad = 0
if kv and kd:
    for x in rows:
        if kc and not norm(x[kc]).startswith("枚举"):
            continue
        vals = [v.strip() for v in re.split(r"\s*/\s*", str(x[kv] or "")) if v.strip()]
        d = str(x[kd] or "")
        for v in vals:
            if v and f"'{v}'" not in d:
                bad += 1
                if bad <= 8:
                    hit(f"{x.get(pick(r,'表名')[1])}.{x.get(pick(r,'约束名')[1])} 允许值 {v} 未出现在实库 CHECK 定义中")
    say(f"枚举允许值不可溯源={bad}（共比 {sum(1 for x in rows if not kc or norm(x[kc]).startswith('枚举'))} 行）")
else:
    say("跳过（缺列）")

# ---------------- 8. 物化视图 ----------------
say("\n== 8) 物化视图 ==")
r = rows_of(wb, "物化视图")
rows, hdr = r
kv_, kc_ = pick(r, "视图名")[1], pick(r, "列名")[1]
if kv_ and kc_:
    got = {(str(x[kv_]).strip(), str(x[kc_]).strip()) for x in rows}
    want = {(mv["name"], c["name"]) for mv in truth["matviews"] for c in mv["cols"]}
    for p in sorted(want - got):
        hit(f"实库物化视图列未收录 {p[0]}.{p[1]}")
    for p in sorted(got - want):
        hit(f"文档物化视图列不存在 {p[0]}.{p[1]}")
    say(f"视图数 doc={len({a for a, _ in got})} db={len(truth['matviews'])} / 列 doc={len(got)} db={len(want)}")
else:
    hit(f"物化视图表头不全={hdr}")

# ---------------- 9. 角色 ----------------
say("\n== 9) 角色 ==")
r = rows_of(wb, "角色")
rows, hdr = r
a, b = pick(r, "角色编码")[1], pick(r, "角色中文名")[1]
ku, ksys = pick(r, "在岗用户数")[1], pick(r, "内置")[1]
if a and b:
    got = {str(x[a]).strip(): x for x in rows}
    want = {x["code"]: x for x in truth["roles"]}
    for c in sorted(set(want) - set(got)):
        hit(f"角色缺失 {c}")
    for c in sorted(set(got) - set(want)):
        hit(f"角色多余 {c}")
    bad = 0
    for c in sorted(set(got) & set(want)):
        if norm(got[c][b]) != norm(want[c]["name"]):
            bad += 1
            hit(f"{c} 中文名 doc「{got[c][b]}」db「{want[c]['name']}」")
        if ku and not os.environ.get("DD_SKIP_VOLATILE"):
            if int(float(got[c].get(ku) or 0)) != want[c]["users"]:
                bad += 1
                hit(f"{c} 在岗用户数 doc={got[c].get(ku)} db={want[c]['users']}")
        if ksys:
            w = "是" if want[c]["is_system"] else "否"
            if norm(got[c][ksys]) != norm(w):
                bad += 1
                hit(f"{c} 内置 doc「{got[c][ksys]}」db={w}")
    say(f"doc={len(got)} db={len(want)} 字段级违例={bad}" + ("（DD_SKIP_VOLATILE=1：跳过在岗用户数等演示数据易变列）" if os.environ.get("DD_SKIP_VOLATILE") else ""))
else:
    hit(f"角色表头不全={hdr}")

# ---------------- 10. 能力点矩阵 ----------------
say("\n== 10) 能力点矩阵 ==")
ws = wb["能力点矩阵"]
hdr = [str(ws.cell(row=3, column=c).value or "").strip() for c in range(1, ws.max_column + 1)]
role_cols = {}
for i, h in enumerate(hdr[1:], 2):
    m = re.match(r"^([a-z_]+)\b", h.replace("\n", " "))
    if m:
        role_cols[m.group(1)] = i
want_roles = [x["code"] for x in truth["roles"]]
if [c for c in want_roles if c not in role_cols]:
    hit(f"矩阵缺角色列 {set(want_roles) - set(role_cols)}")
for c in role_cols:
    if c not in want_roles:
        hit(f"矩阵多余角色列 {c}")
gmap = {}
for g in truth["grants"]:
    gmap.setdefault((g["cap"], g["role"]), []).append(f"{'禁' if g['effect'] == 'deny' else '允'}:{g['scope']}")
want_caps = sorted({g["cap"] for g in truth["grants"]})
got_caps = []
bad = 0
for rr in range(4, ws.max_row + 1):
    cap = str(ws.cell(row=rr, column=2).value or "").strip()
    if not cap or not re.match(r"^[a-z_]+(?::[a-z_]+)+$", cap):
        continue
    got_caps.append(cap)
    for rc, ci in role_cols.items():
        doc_cell = sorted([t.strip() for t in re.split(r"\s*\+\s*", str(ws.cell(row=rr, column=ci).value or "")) if t.strip()])
        want_cell = sorted(gmap.get((cap, rc), []))
        if doc_cell != want_cell:
            bad += 1
            if bad <= 10:
                hit(f"{cap} × {rc} 授权 doc{doc_cell} != db{want_cell}")
missing = sorted(set(want_caps) - set(got_caps))
extra = sorted(set(got_caps) - set(want_caps))
for c in missing[:10]:
    hit(f"能力点缺失 {c}")
for c in extra[:10]:
    hit(f"能力点多余 {c}")
say(f"能力点 doc={len(got_caps)} db={len(want_caps)} 缺={len(missing)} 多={len(extra)} 角色列={len(role_cols)} 单元格违例={bad}")

# ---------------- 11. 模块与页面索引 ----------------
say("\n== 11) 模块与页面索引 ==")
r = rows_of(wb, "模块与页面索引")
rows, hdr = r
a = pick(r, "编号")[1]
b = pick(r, "名称")[1]
kl, kr, krt = pick(r, "层级")[1], pick(r, "路由 key")[1], pick(r, "前端路由")[1]
kpg, kf = pick(r, "页面数")[1], pick(r, "功能点数")[1]
if not (a and b and kl):
    hit(f"模块与页面索引表头不全={hdr}")
else:
    order = []
    for mo in modules:
        order.append(mo["key"])
        for lf in mo["items"]:
            order.append(lf["code"])
    doc_order = [str(x[a]).strip() for x in rows if str(x.get(a) or "").strip()]
    if doc_order != order:
        i = next((k for k in range(max(len(doc_order), len(order))) if doc_order[k:k + 1] != order[k:k + 1]), 0)
        hit(f"编号序与 menu.ts 不一致（首个差异位 {i}：doc={doc_order[i:i + 3]} menu={order[i:i + 3]}）")
    bycode = {str(x[a]).strip(): x for x in rows}
    bad = 0
    for mo in modules:
        x = bycode.get(mo["key"])
        if not x:
            continue
        if norm(x[b]) != norm(mo["title"]):
            bad += 1
            hit(f"{mo['key']} 模块名 doc「{x[b]}」menu「{mo['title']}」")
        if norm(x[kl]) != norm("一级模块"):
            bad += 1
            hit(f"{mo['key']} 层级 doc「{x[kl]}」应为 一级模块")
        if kpg and int(float(x.get(kpg) or 0)) != len(mo["items"]):
            bad += 1
            hit(f"{mo['key']} 页面数 doc={x.get(kpg)} menu={len(mo['items'])}")
        if kf and int(float(x.get(kf) or 0)) != sum(len(l["features"]) for l in mo["items"]):
            menu_cnt = sum(len(l["features"]) for l in mo["items"])
            delta = int(float(x.get(kf) or 0)) - menu_cnt
            if mo["key"] in ("M2", "M3") and delta == (1 if mo["key"] == "M2" else -1):
                exempt(f"{mo['key']} 功能点数 doc={x.get(kf)} menu={menu_cnt}（M2-01→M3-04 迁移差 ±1）")
            else:
                bad += 1
                hit(f"{mo['key']} 功能点数 doc={x.get(kf)} menu={menu_cnt}")
    for lf in leaves:
        x = bycode.get(lf["code"])
        if not x:
            hit(f"页面 {lf['code']} 未收录")
            continue
        if norm(x[b]) != norm(lf["title"]):
            bad += 1
            hit(f"{lf['code']} 页面名 doc「{x[b]}」menu「{lf['title']}」")
        if kr and norm(x.get(kr)) != norm(lf["key"]):
            bad += 1
            hit(f"{lf['code']} 路由 key doc「{x.get(kr)}」menu「{lf['key']}」")
        if krt and norm(x.get(krt)) != norm(f"/app/{lf['code'].split('-')[0]}/{lf['key']}"):
            bad += 1
            hit(f"{lf['code']} 前端路由 doc「{x.get(krt)}」menu「/app/{lf['code'].split('-')[0]}/{lf['key']}」")
        if kf and int(float(x.get(kf) or 0)) != len(lf["features"]):
            menu_cnt = len(lf["features"])
            delta = int(float(x.get(kf) or 0)) - menu_cnt
            if lf["code"] in ("M2-01", "M3-04") and delta == (1 if lf["code"] == "M2-01" else -1):
                exempt(f"{lf['code']} 功能点数 doc={x.get(kf)} menu={menu_cnt}（归属迁移差 ±1）")
            else:
                bad += 1
                hit(f"{lf['code']} 功能点数 doc={x.get(kf)} menu={menu_cnt}")
    say(f"行={len(doc_order)}（模块 {len(modules)} + 页面 {len(leaves)}） 编号序一致={doc_order == order} 字段级违例={bad}")

# ---------------- 12. 三级功能点 ----------------
say("\n== 12) 三级功能点 ==")
r = rows_of(wb, "三级功能点")
rows, hdr = r
a = pick(r, "功能点编号")[1]
b = pick(r, "功能点名称")[1]
kp = pick(r, "页面编号")[1]
kst = pick(r, "状态")[1]
kcode = pick(r, "状态码")[1]
if not (a and b and kp):
    hit(f"三级功能点表头不全={hdr}")
else:
    want = [f[3]["code"] for f in feats]
    got = [str(x[a]).strip() for x in rows]
    if got != want:
        got_cmp = [c for c in got if c != "M2-01-07"]
        want_cmp = [c for c in want if c != "M3-04-11"]
        if got_cmp == want_cmp and "M2-01-07" in got and "M3-04-11" not in got:
            exempt("三级功能点序仅差本次迁移项（doc 保留 M2-01-07、未含 M3-04-11；剔除后逐位全等）")
        else:
            i = next((k for k in range(max(len(got), len(want))) if got[k:k + 1] != want[k:k + 1]), 0)
            hit(f"功能点序与 menu.ts 不一致（首个差异位 {i}：doc={got[i:i + 3]} menu={want[i:i + 3]}）")
    byc = {str(x[a]).strip(): x for x in rows}
    bad = 0
    STAT = {"ready": "已实现", "planned": "规划中"}
    for mo_key, mo_title, lf, ft in feats:
        x = byc.get(ft["code"])
        if not x:
            continue
        if norm(x[b]) != norm(ft["title"]):
            if ft["code"] == "M2-01-06" and norm(x[b]) == "联系方式验证状态" and norm(ft["title"]) == "新客户画像与询盘结构化":
                exempt(f"{ft['code']} 名称 doc「{x[b]}」冻结，menu「{ft['title']}」")
            else:
                bad += 1
                hit(f"{ft['code']} 名称 doc「{x[b]}」menu「{ft['title']}」")
        if norm(x[kp]) != norm(lf["code"]):
            bad += 1
            hit(f"{ft['code']} 页面归属 doc「{x[kp]}」menu「{lf['code']}」")
        if kcode and norm(x.get(kcode)) != norm(ft["status"]):
            bad += 1
            hit(f"{ft['code']} 状态码 doc「{x.get(kcode)}」menu「{ft['status']}」")
        if kst and norm(x.get(kst)) != norm(STAT.get(ft["status"], ft["status"])):
            bad += 1
            hit(f"{ft['code']} 状态文案 doc「{x.get(kst)}」应为「{STAT.get(ft['status'], ft['status'])}」")
    say(f"行={len(got)} menu={len(want)} 顺序一致={got == want} 字段级违例={bad}")

# ---------------- 13. 说明页数字自证 ----------------
say("\n== 13) 说明页结构统计自证 ==")
enum_checks = sum(1 for c in truth["checks"] if "= ANY (" in c["definition"])
facts = {
    "数据表": len(truth["tables"]),
    "字段（列）": len(truth["columns"]),
    "其中带中文注释的字段": sum(1 for c in truth["columns"] if c["comment"]),
    "主键约束": len(truth["pks"]),
    "唯一约束（非主键）": len(truth["uniqs"]),
    "外键约束": len(truth["fks"]),
    "CHECK 约束": len(truth["checks"]),
    "其中枚举取值域型 CHECK": enum_checks,
    "索引": len(truth["indexes"]),
    "触发器": len(truth["triggers"]),
    "物化视图": len(truth["matviews"]),
    "角色": len(truth["roles"]),
    "能力点": len(want_caps),
}
ws = wb["说明"]
declared = 0
seen = set()
for i in range(1, ws.max_row + 1):
    k = str(ws.cell(row=i, column=1).value or "").strip()
    v = str(ws.cell(row=i, column=2).value or "").strip()
    if k in facts:
        declared += 1
        if k not in seen:
            seen.add(k)
            mm = re.fullmatch(r"(\d+)", v)
            if not mm:
                hit(f"说明页「{k}」值非整数：{v[:20]}")
            elif int(mm.group(1)) != facts[k]:
                hit(f"说明页声明 {k}={v}，实测 {facts[k]}")
        else:
            # 重复出现的标签（Sheet 导航区）取句首整数再比一次
            m2 = re.match(r"^\s*(\d+)", v)
            if m2 and int(m2.group(1)) != facts[k]:
                hit(f"说明页「{k}」重复声明 {m2.group(1)}，实测 {facts[k]}（…{v[:36]}）")
    elif k.startswith("一级模块"):
        declared += 1
        got = [int(x) for x in re.findall(r"\d+", v)]
        if got != [len(modules), len(leaves), len(feats)]:
            hit(f"说明页声明 模块/页面/功能点={v}，实测 {len(modules)}/{len(leaves)}/{len(feats)}")
say(f"说明页结构统计 {declared} 行已对账（命中标签 {len(seen)}/{len(facts)}，枚举型 CHECK 按 definition 含 '= ANY (' 判定为 {enum_checks}）")

say("")
say("== 14) SDD 对 DD 的交叉声称 ==")
sdd_lines = (ROOT / "docs" / "ICAP_SDD_V2.2.md").read_text("utf-8").splitlines()
dd_lines = [(i + 1, l) for i, l in enumerate(sdd_lines) if "ICAP_DD_V2.2.xlsx" in l]
if not dd_lines:
    hit("SDD 未出现 ICAP_DD_V2.2.xlsx 交付行")
else:
    blob = "\n".join(l for _, l in dd_lines)
    m = re.search(r"(\d+)\s*sheet", blob)
    if not m:
        hit("SDD 的 DD 行未声明 sheet 数")
    elif int(m.group(1)) != len(wb.sheetnames):
        hit(f"SDD 声称 DD 有 {m.group(1)} sheet，实际 {len(wb.sheetnames)}")
    else:
        say(f"sheet 数声称一致：{m.group(1)}")
    for s in wb.sheetnames:
        if s not in blob:
            hit(f"SDD 的 DD 行未列出 sheet「{s}」")
    for label, want in (("模块与页面索引", len(leaves)), ("三级功能点", len(feats))):
        mm = re.search(label + r"\D{0,4}(\d+)", blob)
        if not mm:
            hit(f"SDD 的 DD 行未声明「{label}」数量（应为 {want}）")
        elif int(mm.group(1)) != want:
            hit(f"SDD 声称 DD「{label}」={mm.group(1)}，实测 {want}")
    say(f"SDD 提及 DD 的行数={len(dd_lines)}")

say("")
say(f"EXEMPT_FROZEN={exempted}")
say(f"TOTAL_HITS={hits}")
REPORT.write_text("\n".join(L) + "\n", "utf-8")
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
print(f"hits={hits} sheets={len(wb.sheetnames)} report={REPORT.name}")
for line in L:
    if line.startswith("HIT"):
        print(line)
sys.exit(1 if hits else 0)

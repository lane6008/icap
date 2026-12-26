# -*- coding: utf-8 -*-
"""回读校验 ICAP_DD_V3.0.xlsx（可传argv指定其他版本），输出抽样到 .selftest/dd_verify.txt。"""
import sys
from pathlib import Path
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parent.parent
target = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "docs" / "ICAP_DD_V3.0.xlsx"
wb = load_workbook(target)
out = []
for name in wb.sheetnames:
    ws = wb[name]
    out.append(f"===== {name}  {ws.max_row} x {ws.max_column}")
    for row in ws.iter_rows(min_row=1, max_row=min(ws.max_row, 8), values_only=True):
        cells = [("" if v is None else str(v)) for v in row]
        out.append(" | ".join(c[:60] for c in cells))
    out.append("")

# 专表检查
ws = wb["表清单"]
out.append("== 表清单全量（表名/中文名/模块）==")
for row in ws.iter_rows(min_row=4, values_only=True):
    out.append(f"{row[1]} -> {row[2]} [{row[3]}]")

ws = wb["索引"]
bad = [r for r in ws.iter_rows(min_row=4, values_only=True) if not r[7]]
out.append(f"\n== 索引解析缺字段的行数: {len(bad)}")
for r in bad[:10]:
    out.append(str(r[:8]) + " :: " + str(r[10])[:120])

ws = wb["触发器"]
out.append("\n== 触发器函数分布 ==")
seen = {}
for r in ws.iter_rows(min_row=4, values_only=True):
    seen[r[7]] = seen.get(r[7], 0) + 1
for k, v in sorted(seen.items(), key=lambda x: -x[1]):
    out.append(f"{k} x{v}")
unmapped = [r for r in ws.iter_rows(min_row=4, values_only=True) if not r[8]]
out.append(f"未匹配用途的触发器: {len(unmapped)}")
for r in unmapped[:12]:
    out.append(f"  {r[4]} fn={r[7]}")

ws = wb["CHECK 取值域"]
out.append("\n== CHECK 类别分布 / 枚举无目标列 ==")
seen = {}
for r in ws.iter_rows(min_row=4, values_only=True):
    seen[r[5]] = seen.get(r[5], 0) + 1
out.append(str(seen))
for r in ws.iter_rows(min_row=4, values_only=True):
    if r[5] == "枚举取值域" and not r[6]:
        out.append("  枚举缺列: " + str(r[4]) + " :: " + str(r[10])[:120])

ws = wb["字段明细"]
out.append("\n== 字段明细枚举抽样 ==")
n = 0
for r in ws.iter_rows(min_row=4, values_only=True):
    if r[12]:
        out.append(f"{r[2]}.{r[5]} = {r[12][:110]}")
        n += 1
    if n >= 18:
        break
out.append(f"带枚举取值域的列总数: {sum(1 for r in ws.iter_rows(min_row=4, values_only=True) if r[12])}")
out.append(f"带注释的列总数: {sum(1 for r in ws.iter_rows(min_row=4, values_only=True) if r[14])}")
out.append(f"带外键的列总数: {sum(1 for r in ws.iter_rows(min_row=4, values_only=True) if r[11])}")

(ROOT / ".selftest" / "dd_verify.txt").write_text("\n".join(out), "utf-8")
print("lines", len(out))

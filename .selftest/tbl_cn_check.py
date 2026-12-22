# 打印指定表的中文注释首行，供 DD 归属模块核定
import json, pathlib
s = json.loads(pathlib.Path(".selftest/schema_dump.json").read_text("utf-8"))
want = ["agent_model_config","approval_item","event_delegation","external_bi_dataset","pi_countersign_node","pi_record","quotation_signer","won_pi_record","send_exception","compliance_rule","agent_review_log","review_queue"]
out = []
for t in s["tables"]:
    if t["name"] in want:
        c = (t["comment"] or "（无注释）").splitlines()[0]
        out.append(f'{t["name"]}\t{c}\tcols={sum(1 for x in s["columns"] if x["table_name"]==t["name"])}')
pathlib.Path(".selftest/tbl_cn_check.txt").write_text("\n".join(out) + "\n", "utf-8")
print("\n".join(out))

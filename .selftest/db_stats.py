# -*- coding: utf-8 -*-
"""统计实库 schema 规模 + 按域分组列名，供 SDD §7.1/§7.2 与 DD 对齐。"""
import json
import pathlib

s = json.loads(pathlib.Path(".selftest/schema_dump.json").read_text("utf-8"))
cols = s["columns"]
uniqs = [u for u in s["uniqs"] if not u["definition"].startswith("PRIMARY KEY")]
rows = [
    f"tables={len(s['tables'])}",
    f"columns={len(cols)}",
    f"cols_with_comment={sum(1 for c in cols if c['comment'])}",
    f"pk_tables={len({c['table_name'] for c in cols if c['is_pk']})}",
    f"uniq_nonpk={len(uniqs)}",
    f"fks={len(s['fks'])}",
    f"checks={len(s['checks'])}",
    f"indexes={len(s['indexes'])}",
    f"triggers={len(s['triggers'])}",
    f"matviews={len({m for m in [c['name'] for c in s['tables']]})}",
    "",
    "== 表名(列数) 排序 =="
]
pairs = sorted([(t["name"], sum(1 for c in cols if c["table_name"] == t["name"])) for t in s["tables"]])
rows += [f"{n}({k})" for n, k in pairs]
missing = [t["name"] for t in s["tables"] if t["name"] not in [
    "advisory", "agent_audit_event", "agent_policy", "agent_review_log", "approval_node", "assign_profile",
    "assign_rule", "background_report", "collection_source", "compliance_gate", "compliance_rule", "consent_record",
    "contact", "customer", "data_snapshot", "department", "feishu_event", "ferry_task", "funnel_event",
    "icap_password_history", "icap_password_reset", "icap_role", "icap_role_permission",
    "icap_role_permission_default", "icap_schema_migrations", "icap_session", "icap_setting", "icap_user",
    "icap_user_closure", "icap_user_role", "icap_verify_challenge", "inquiry", "inquiry_draft", "inquiry_raw",
    "knowledge_entry", "knowledge_reference", "knowledge_verification", "outbox_event", "ownership", "person",
    "quotation", "review_queue", "risk_gate_config", "rule_change_request", "sample_record", "send_exception",
    "sg_review_staging", "work_calendar", "workbench_task_config"]]
rows += ["", "== 相对 V2.0 账本新增的表 ==", *missing]
pathlib.Path(".selftest/db_stats.txt").write_text("\n".join(rows) + "\n", "utf-8")
print("\n".join(rows[:9]))

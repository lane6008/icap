# 跨境合规文档集（WP-17）

版本化归档，随代码提交；与数据库 `compliance_gate` 门禁三要素联动。

| 编号 | 文档 | 门禁要素 |
| --- | --- | --- |
| ICAP-COMP-PIA-001 | [PIA 个人信息保护影响评估报告](./PIA个人信息保护影响评估报告.md) | `pia_approved` |
| ICAP-COMP-EXPORT-001 | [出境字段最小化清单与法定路径结论](./出境字段最小化清单与法定路径结论.md) | `export_path_confirmed` + `lawful_basis` |
| ICAP-COMP-NOTICE-001 | [员工个人信息处理告知与同意](./员工个人信息处理告知与同意.md) | 管理配套 |
| ICAP-COMP-MLPS-001 | [等保自评基线](./等保自评基线.md) | 管理配套 |

## 上线门禁流程（默认关闭）

1. 迁移 `0018` 种子使 `compliance_gate` 三要素全空 → `mode=sample_only`，真实数据禁用跨境。
2. 法务/行政在 PIA 与出境文档**联签定稿（v1.0）**。
3. `compliance:manage` 角色（system_admin/gm/owner）调用 `POST /compliance/gate/attest`
   回写三要素（`piaApproved`、`exportPathConfirmed`、`lawfulBasis`）并写入 `reviewDocRef`。
4. 三要素齐备 → `evaluateCrossBorderGate` 返回 `allowed=true/mode=live`，真实数据跨境放行；
   每次联签与规则上线入 `agent_audit_event`。

> 权威源以代码为准：`packages/domain/src/compliance/crossborder.ts`、
> `packages/domain/src/ferry/task.ts`（`EXPORTABLE_FIELDS`）。文档为其人类可读镜像。

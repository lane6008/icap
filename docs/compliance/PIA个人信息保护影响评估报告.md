# 个人信息保护影响评估（PIA）报告

- 文档编号：ICAP-COMP-PIA-001
- 版本：v0.9（草案，待法务/合规联签后定稿为 v1.0）
- 关联工作包：WP-17 规则补齐 + 跨境合规文档定稿
- 关联功能：PRD 第七章 跨境合规、M9-02/06、M6-01/04（模块编号口径 V2.1）
- 法域依据：中国 PIPL、欧盟 GDPR、新加坡 PDPA
- 代码落点：`packages/domain/src/compliance/crossborder.ts`、`packages/db/migrations/0018_compliance.sql`、`apps/icap-api/src/compliance/`
- 门禁联动：`compliance_gate.pia_approved`（本 PIA 出具并签署后置 true，为跨境门禁三要素之一）

> 状态说明：本报告为**技术侧初稿**，法务/合规联签栏未闭合前，系统默认门禁保持关闭
> （`compliance_gate` 种子行 `pia_approved=false`），真实客户数据不得启用跨境链路，
> 仅允许脱敏样本联调（由 `ferry.enqueue` 串联 `evaluateCrossBorderGate` 强制）。

## 1. 处理活动描述

| 项 | 内容 |
| --- | --- |
| 处理目的 | 跨境 B2B 线索采集、三道关分级、背调、首响、报价与转化的 CRM 运营 |
| 数据主体 | 境外潜在客户联系人、我方员工 |
| 处理者 | ICAP 运营主体（组织 `org_id`，多租户 RLS 隔离） |
| 跨境接收方 | 新加坡采集/处理节点（crawler-worker，M9-02 数据摆渡设置的摆渡目标） |
| 数据类型 | 企业公开信息、域名、联系人姓名/公司职务、询盘正文、会话与审计事件 |
| 存储位置 | ICAP_pg（PostgreSQL 16 + pgvector），字段级来源与验证状态留痕 |

## 2. 合法性、正当性、必要性（三性）评估

- **合法性**：处理基于合同必要 + 正当利益 + 明示同意（员工告知同意见 ICAP-COMP-NOTICE-001）；
  跨境法定路径见 ICAP-COMP-EXPORT-001，未确认前不启用真实数据出境。
- **正当性**：仅采集业务必需的公开/半公开企业信息，遵循数据最小化（`M6-01` 强制项
  `dataMinimization`、`authorizedAccountsOnly`、`honorPlatformTerms` 由 domain 校验且不可关闭）。
- **必要性**：采集过滤规则对噪声/比价/货代/钓鱼做阈值过滤；采集节奏由数据源侧
  逐渠道的自动采集间隔（`collection_source.config.pullIntervalMin`，单位分钟）约束，
  出境接口另按防抖/限流阀值守卫，减少不必要个人数据处理。

## 3. 对个人权益的风险与影响

| 风险 | 影响 | 缓释措施 | 现状 |
| --- | --- | --- | --- |
| 跨境传输泄露 | 数据主体权益受损 | 出境字段最小化白名单、HTTPS 回调 mTLS+HMAC、DLP 出口脱敏 | 已实现（M9-02/05） |
| 敏感个人信息超采 | 合规风险 | 白名单外字段（如 email/phone 等 PII）一律拒出境 | 已实现（EXPORTABLE_FIELDS） |
| 未经同意处理 | 法律风险 | consent_record + 员工告知同意 + 首响通道合规 | 已实现（M3-04） |
| 画像误判 | 决策不公 | 三道关置信度+理由+traceId、100% 人工可复核、不静默合并 | 已实现（WP-05） |
| 审计缺失 | 追溯不能 | agent_audit_event 仅追加、≥2 年、traceId 回放 | 已实现（WP-14） |

## 4. 保护措施有效性结论（技术侧）

- 权限判定式（M9-03 权限设置）+ 范围闭包确保越范围访问 403 入审计；
- 跨境链路默认关闭，真实数据出境需门禁三要素齐备（PIA + 出境路径 + 法定路径）；
- 出境清单 100% 入 `agent_audit_event`（ferry.enqueue 保证）；
- 安全护栏 DLP：PII/凭据/成本出口阻断与脱敏。

技术侧评估结论：**在文档所述法律与管理措施落实前，维持门禁关闭**；上述技术控制已具备
支持"live"放行的能力，法律联签为唯一未决前置。

## 5. 联签栏（待办）

| 角色 | 姓名 | 结论 | 日期 | 签字 |
| --- | --- | --- | --- | --- |
| 法务负责人 | ______ | 待出具 | ______ | ______ |
| 合规/DPO | ______ | 待出具 | ______ | ______ |
| 行政/数据安全负责人 | ______ | 待确认 | ______ | ______ |

> 联签完成后：由 `compliance:manage`（system_admin/gm/owner）通过
> `POST /compliance/gate/attest` 回写 `piaApproved=true` 并将本编号写入 `review_doc_ref`。

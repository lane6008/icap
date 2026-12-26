// 静态门：报价审批模型重构（取消 duty_tag，改为「产品类型 + 指定会签账号 + 飞书提醒」）跨层接线自检。
// 口径来源：迁移 0059 + packages/domain（approval.ts/duty.ts）+ apps/icap-api（quotation/identity/quotation-signer/app.module）
//           + apps/web（menu/system/conversion/shared/labels）+ packages/db/sql（verify/demo_seed）+ docs（SDD）。
// 运行：node .selftest/quotation_signing_selfcheck.mjs
import { readFileSync } from 'node:fs';

const R = 'e:/0-Qoder/0-ICAP';
const read = (p) => readFileSync(`${R}/${p}`, 'utf8');

let fail = 0;
const check = (name, ok, extra = '') => {
  if (ok) console.log(`  [ok] ${name}`);
  else {
    fail += 1;
    console.log(`  [FAIL] ${name} ${extra}`);
  }
};

const mig = read('packages/db/migrations/0059_quotation_signing.sql');
const verify = read('packages/db/sql/verify.sql');
const seed = read('packages/db/sql/demo_seed.sql');
const approval = read('packages/domain/src/quotation/approval.ts');
const duty = read('packages/domain/src/identity/duty.ts');
const quotSvc = read('apps/icap-api/src/quotation/quotation.service.ts');
const identitySvc = read('apps/icap-api/src/identity/identity-admin.service.ts');
const identityCtl = read('apps/icap-api/src/identity/identity.controller.ts');
const signerSvc = read('apps/icap-api/src/system/quotation-signer.service.ts');
const signerCtl = read('apps/icap-api/src/system/quotation-signer.controller.ts');
const appmod = read('apps/icap-api/src/app.module.ts');
const menu = read('apps/web/src/nav/menu.ts');
const specMaster = read('apps/web/src/nav/specs/master.ts'); // 0080 后会签人登记页规格由 specs/system.ts 迁入 master.ts（'M5/signers'）
const conv = read('apps/web/src/nav/specs/conversion.ts');
const shared = read('apps/web/src/nav/specs/shared.ts');
const labels = read('apps/web/src/pages/ops/labels.ts');
const sdd = read('docs/ICAP_SDD_V3.0.md');

// ── A. 迁移 0059（去 duty_tag / 增 product_type / signer_function / quotation_signer）──
check('A1 icap_user 去 duty_tag（DROP COLUMN）', /ALTER TABLE icap_user DROP COLUMN IF EXISTS duty_tag/.test(mig));
check('A2 quotation 增 product_type + chk_quot_product_type',
  /ADD COLUMN IF NOT EXISTS product_type varchar\(12\) NOT NULL DEFAULT 'standard'/.test(mig) &&
  /chk_quot_product_type CHECK \(product_type IN \('standard','non_standard'\)\)/.test(mig));
check('A3 approval_node 清历史 countersign + duty_tag→signer_function',
  /DELETE FROM approval_node WHERE node_kind = 'countersign'/.test(mig) &&
  /ALTER TABLE approval_node DROP COLUMN IF EXISTS duty_tag/.test(mig) &&
  /ADD COLUMN IF NOT EXISTS signer_function varchar\(12\)/.test(mig));
check('A4 chk_node_signer（finance/product，supervisor NULL）',
  /chk_node_signer CHECK \([\s\S]*?node_kind = 'countersign' AND signer_function IN \('finance','product'\)[\s\S]*?node_kind = 'supervisor' AND signer_function IS NULL/.test(mig));
check('A5 新表 quotation_signer（"function" 加引号 + chk_qsig_function）',
  /CREATE TABLE IF NOT EXISTS quotation_signer/.test(mig) &&
  /"function" varchar\(12\)\s+NOT NULL/.test(mig) &&
  /chk_qsig_function CHECK \("function" IN \('finance','product'\)\)/.test(mig));
check('A6 quotation_signer 唯一索引 uq_qsig + RLS + icap_app 授权',
  /CREATE UNIQUE INDEX IF NOT EXISTS uq_qsig ON quotation_signer \(org_id, "function", user_id\) WHERE deleted_at IS NULL/.test(mig) &&
  /ENABLE ROW LEVEL SECURITY/.test(mig) &&
  /GRANT SELECT, INSERT, UPDATE, DELETE ON quotation_signer TO icap_app/.test(mig));
check('A7 种子 finance=wangwu / product=hushisan（幂等 ON CONFLICT）',
  /'finance', u\.id/.test(mig) && /username = 'wangwu'/.test(mig) &&
  /'product', u\.id/.test(mig) && /username = 'hushisan'/.test(mig) &&
  /ON CONFLICT \(org_id, "function", user_id\) WHERE deleted_at IS NULL DO NOTHING/.test(mig));
check('A8 删除 identity:duty_tag:manage 能力授予（双表）',
  /DELETE FROM icap_role_permission WHERE capability = 'identity:duty_tag:manage'/.test(mig) &&
  /DELETE FROM icap_role_permission_default WHERE capability = 'identity:duty_tag:manage'/.test(mig));

// ── B. verify.sql（无残留断言 + 新列就位）──
check('B1 verify 断言 icap_user.duty_tag 应已移除', /icap_user\.duty_tag 应已移除/.test(verify));
check('B2 verify 断言 approval_node.duty_tag 应已移除', /approval_node\.duty_tag 应已移除/.test(verify));
check('B3 verify 断言 chk_node_signer / signer_function / product_type / quotation_signer',
  /chk_node_signer/.test(verify) && /column_name='signer_function'/.test(verify) &&
  /column_name='product_type'/.test(verify) && /quotation_signer/.test(verify));
check('B4 verify 断言 identity:duty_tag:manage 应已删除', /identity:duty_tag:manage 应已删除/.test(verify));

// ── C. demo_seed（去 duty_tag 更新 + signer_function/quotation_signer/product_type 种子）──
check('C1 demo_seed 不再 UPDATE icap_user SET duty_tag', !/UPDATE icap_user SET duty_tag/.test(seed));
check('C2 demo_seed 会签节点用 signer_function + quotation_signer 取账号',
  /node_kind, seq, signer_function, assignee_user_id/.test(seed) &&
  /FROM quotation_signer s/.test(seed));
check('C3 demo_seed 报价行补 product_type（含 non_standard）',
  /created_at, product_type\)/.test(seed) && /'non_standard'/.test(seed));
check('C4 demo_seed 先清空再补 quotation_signer 种子（避免旧 id 悬挂）',
  /DELETE FROM quotation_signer WHERE org_id = 1;/.test(seed) &&
  /INSERT INTO quotation_signer \(org_id, "function", user_id, note\)/.test(seed));

// ── D. domain（approval.ts 新模型 / duty.ts 精简）──
check('D1 approval.ts SignerFunction/ProductType 类型',
  /export type SignerFunction = 'finance' \| 'product'/.test(approval) &&
  /export type ProductType = 'standard' \| 'non_standard'/.test(approval));
check('D2 requiredCountersigns({productType}) — finance 必签、product 仅非标',
  /requiredCountersigns\(input: \{ productType: ProductType \}\)/.test(approval) &&
  /tag: 'finance',\s*\n\s*required: true/.test(approval) &&
  /tag: 'product',\s*\n\s*required: nonStandard/.test(approval));
check('D3 approval.ts 不引用 duty（DutyTag/assignCountersign）',
  !/DutyTag/.test(approval) && !/from '\.\.\/identity\/duty\.js'/.test(approval));
check('D4 duty.ts 移除 DUTY_TAGS/assignCountersign/DutyTag',
  !/export const DUTY_TAGS/.test(duty) && !/assignCountersign/.test(duty) && !/DutyTag/.test(duty));
check('D5 duty.ts 保留受托确认 isDelegatedConfirmerValid', /isDelegatedConfirmerValid/.test(duty));

// ── E. 后端 quotation.service / identity / signer / app.module ──
check('E1 quotation.service 用 signer_function 取代 duty_tag',
  !/duty_tag/.test(quotSvc) && /signer_function/.test(quotSvc));
check('E2 quotation.service 取 quotation_signer 指定账号 + 缺人升级 + 飞书提醒',
  /FROM quotation_signer/.test(quotSvc) && /sales_manager/.test(quotSvc) && /#notifySigner/.test(quotSvc) && /notifyApprovalBatch/.test(quotSvc));
check('E3 quotation.service product_type 落库', /product_type/.test(quotSvc));
check('E4 identity.service/controller 无 dutyTag / setDutyTag',
  !/dutyTag/.test(identitySvc) && !/setDutyTag/.test(identitySvc) &&
  !/duty-tag/.test(identityCtl) && !/dutyTag/.test(identityCtl));
check('E5 quotation-signer 控制器前缀 + 写守卫 setting:edit',
  /@Controller\('system\/signers'\)/.test(signerCtl) &&
  (signerCtl.match(/@RequireCapability\('setting:edit'\)/g) || []).length >= 3);
check('E6 quotation-signer service 用 "function" 且校验 finance/product',
  /"function"/.test(signerSvc) && /SIGNER_FUNCTIONS/.test(signerSvc));
check('E7 app.module 注册 QuotationSignerController + QuotationSignerService',
  /QuotationSignerController/.test(appmod) && /QuotationSignerService/.test(appmod));

// ── F. 前端（menu M5-04 / spec / conversion / shared / labels）──
// 0080 后原 M9-11「会签人登记」整体迁入 M5-04，菜单标题改为「其他管理人员」（管理层人员池）
check('F1 menu M5-04 叶子（signers / 其他管理人员 / sysOnly）+ feature M5-04-01',
  /key: 'signers'/.test(menu) && /code: 'M5-04'/.test(menu) &&
  /title: '其他管理人员'/.test(menu) && /sysOnly: true/.test(menu) && /code: 'M5-04-01'/.test(menu));
check('F2 spec LIST_QUOTATION_SIGNERS + M5/signers 挂载',
  /const LIST_QUOTATION_SIGNERS: ListDef =/.test(specMaster) && /'M5\/signers':/.test(specMaster) &&
  /path: '\/system\/signers'/.test(specMaster));
check('F3 conversion productType select + SIGNER_LABELS + node_signer_function',
  /name: 'productType'/.test(conv) && /'standard', 'non_standard'/.test(conv) &&
  /const SIGNER_LABELS: Record<string, string> = \{ finance: '财务', product: '产品' \}/.test(conv) &&
  /node_signer_function/.test(conv) && !/DUTY_TAG_LABELS/.test(conv));
check('F4 shared LIST_USERS 去 dutyTag/DUTY_TAGS',
  !/dutyTag/.test(shared) && !/DUTY_TAGS/.test(shared) && !/设置职能标签/.test(shared));
check('F5 labels 去 duty_tag/dutyTag 全局值标签，加 signer_function/product_type',
  !/duty_tag: \{/.test(labels) && !/dutyTag: \{/.test(labels) &&
  /signer_function: \{ finance: '财务', product: '产品' \}/.test(labels) &&
  /product_type: \{/.test(labels));

// ── G. SDD 文档新模型小节 ──
check('G1 SDD §6.6 重写为报价审批与会签（产品类型驱动）',
  /### 6\.6 报价审批与会签/.test(sdd) && /product_type/.test(sdd) && /quotation_signer/.test(sdd));
check('G2 SDD §9 接口清单加 QuotationSignerController /system/signers',
  /QuotationSignerController `\/system\/signers`/.test(sdd));
check('G3 SDD §9 IdentityController 去 duty-tag 端点',
  !/users\/:id\/duty-tag/.test(sdd) && !/setDutyTag/.test(sdd));
// duty_tag:edit 已无 HTTP 入口（机制于 0059 取消），但仍作为 17 个「权限目录预留位」之一列在 SDD §7.2 能力矩阵（供 M9-03 可见可授），
// 而 identity:duty_tag:manage 端点型能力必须不再出现。
check('G4 SDD 已去 identity:duty_tag:manage，duty_tag:edit 仅作权限目录预留位无 HTTP 入口',
  !/^\| identity:duty_tag:manage \|/m.test(sdd) && /^\| duty_tag:edit \|/m.test(sdd) && /\*\*17\*\* 个只在迁移种子/.test(sdd));

console.log(`quotation_signing_selfcheck: fails=${fail}`);
process.exit(fail === 0 ? 0 : 1);

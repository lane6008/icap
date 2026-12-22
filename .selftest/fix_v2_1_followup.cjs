// 二次修正：编号顺延后仍留错的「历史同义句」
//  1) M6-06 在历史上兼指已退役的「事件委托」页（0063 建、0071 并入 M6-10 台账），这些句子不能换算成 M6-03，
//     也不能留着裸号（M6-06 现已是超时规则），一律改写为不带编号的「原事件委托页」。
//  2) 「M6-05/05 合并页」是 V1.4「分派 + 公私海」两页并指残留，改为单号 M6-05。
// 运行：node .selftest/fix_v2_1_followup.cjs
const fs = require('node:fs');
const path = require('node:path');
const ROOT = 'e:/0-Qoder/0-ICAP';

const EDITS = [
  ['apps/icap-api/src/approval/approval-registry.service.ts', [['沿用 M6-06 COALESCE(du.person_id, delegatee_id)', '沿用原事件委托表 COALESCE(du.person_id, delegatee_id)']]],
  ['apps/icap-api/src/customer/customer.service.ts', [['与 M6-06 事件委托同一纪律', '与原事件委托页同一纪律']]],
  ['apps/icap-api/src/delegation/delegation.controller.ts', [['事件委托端点（M6-06 退役留档，只读）', '事件委托端点（原事件委托页退役留档，只读）']]],
  ['apps/icap-api/src/delegation/delegation.service.ts', [['事件委托服务（M6-06 退役留档，只读）', '事件委托服务（原事件委托页退役留档，只读）']]],
  ['apps/icap-api/src/followup/followup.service.ts', [
    ['发送门/草稿审定读 M6-10 台账，原 M6-06 已并入', '发送门/草稿审定读 M6-10 台账，原事件委托页已并入'],
    ['旧表 event_delegation（M6-06）退役归档只读', '旧表 event_delegation（原事件委托页）退役归档只读'],
  ]],
  ['apps/icap-api/src/assign/assign.service.ts', [['（M6-05/05 合并页可配', '（M6-05 合并页可配']]],
  ['apps/icap-api/src/workbench/workbench.service.ts', [['// M6-05/05 分派与公私海生效规则', '// M6-05 分派与公私海生效规则']]],
  ['apps/web/src/nav/specs/rules.ts', [
    ['（原 M6-06 事件委托已并入 M6-10）', '（原事件委托页已并入 M6-10）'],
    ['M6-06「事件委托」已退役并入本页', '原「事件委托」页已退役并入本页'],
    ['（原 M6-06「事件委托」', '（原「事件委托」'],
  ]],
  ['apps/web/src/nav/specs/shared.ts', [['0063 入 M6-06，0071 起再并入 M6-10 台账', '0063 入事件委托页，0071 起再并入 M6-10 台账']]],
  ['apps/web/src/pages/ops/FollowupPage.tsx', [['（原 M6-06 已并入）', '（原事件委托页已并入）']]],
  ['packages/db/sql/demo_seed.sql', [
    ['0071 起退役（M6-06 并入 M6-10 台账）', '0071 起退役（已并入 M6-10 台账）'],
    ['取代原 M6-06 send_auth', '取代原事件委托 send_auth'],
    ['取代原 M6-06 deal_confirm', '取代原事件委托 deal_confirm'],
  ]],
  ['packages/db/sql/verify.sql', [['0063 事件委托（M6-06：', '0063 事件委托（原事件委托页：']]],
  ['packages/domain/src/approval/approval.ts', [['填当天仍算有效（与 M6-03 同口径）', '填当天仍算有效（与委托登记同口径）']]],
  ['packages/domain/src/assign/assign-rule.test.ts', [['// M6-05/05 分派与公私海规则', '// M6-05 分派与公私海规则']]],
  ['packages/domain/src/assign/lifecycle.ts', [['// 阈值可配（M6-05/05 合并页）', '// 阈值可配（M6-05 合并页）']]],
  ['packages/domain/src/delegation/delegation.ts', [['事件委托（M6-06）纯逻辑', '事件委托（原事件委托页）纯逻辑']]],
  ['packages/domain/src/delegation/delegation.test.ts', [['事件委托纯逻辑单测（M6-06）', '事件委托纯逻辑单测（原事件委托页）']]],
  ['packages/domain/src/followup/draft.ts', [
    ['（WP-12 / M3-04-01、M3-04-05、M6-03）。', '（WP-12 / M3-04-01、M3-04-05、发件门控读 M6-10 台账）。'],
    ['// —— 发件权限校验（M6-06：收件客户归属=发件人，越权执行前拦截）———', '// —— 发件权限校验（M6-10 台账委托：收件客户归属=发件人，越权执行前拦截）———'],
  ]],
  ['packages/domain/src/followup/followup.test.ts', [["describe('发件权限校验（M6-06 越权 100% 拦截）'", "describe('发件权限校验（M6-10 台账委托，越权 100% 拦截）'"]]],
];

let done = 0;
let missing = [];
for (const [rel, pairs] of EDITS) {
  const f = path.join(ROOT, rel);
  let t = fs.readFileSync(f, 'utf8');
  for (const [oldS, newS] of pairs) {
    if (!t.includes(oldS)) {
      // 允许全/半角括号差异导致的笔误：报告后人工看
      missing.push(`${rel}: ${oldS.slice(0, 40)}`);
      continue;
    }
    t = t.split(oldS).join(newS);
    done++;
  }
  fs.writeFileSync(f, t, 'utf8');
}
console.log('replaced=', done, 'missing=', missing.length);
if (missing.length) console.log(missing.join('\n'));

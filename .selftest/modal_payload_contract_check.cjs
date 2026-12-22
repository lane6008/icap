// 弹框表单中文化「显示中文、提交原码」运行时契约自检（不写数据库，只验证规格与组包逻辑）。
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('e:/0-Qoder/0-ICAP/node_modules/typescript');

const SRC = 'e:/0-Qoder/0-ICAP/apps/web/src';
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (request.startsWith('.') || request.startsWith('/')) {
    const base = path.resolve(path.dirname(parent.filename), request);
    const candidates = [
      base.replace(/\.js$/, '.ts'),
      base.replace(/\.js$/, '.tsx'),
      base + '.ts',
      base + '.tsx',
      path.join(base, 'index.ts'),
    ];
    for (const p of candidates) if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  return origResolve.call(this, request, parent, ...rest);
};
const compileTs = (mod, filename) => {
  let src = fs.readFileSync(filename, 'utf8').replace(/import\.meta/g, '({ env: {} })');
  const out = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  });
  mod._compile(out.outputText, filename);
};
require.extensions['.ts'] = compileTs;
require.extensions['.tsx'] = compileTs;

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: Boolean(cond), detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail && !cond ? '  -> ' + detail : ''}`);
}

function collectActions() {
  const { PAGE_SPECS } = require(`${SRC}/nav/pages.ts`);
  const list = [];
  for (const [pk, spec] of Object.entries(PAGE_SPECS)) {
    for (const a of spec.actions || []) list.push([pk, 'action', a]);
    for (const a of spec.forms || []) list.push([pk, 'form', a]);
    for (const l of spec.lists || []) for (const a of l.rowActions || []) list.push([pk, 'rowAction', a]);
  }
  return list;
}

async function main() {
  const { buildPayload } = require(`${SRC}/pages/ops/ActionModal.tsx`);
  const { valueLabel, fieldLabel } = require(`${SRC}/pages/ops/labels.ts`);
  const { pathToFileURL } = require('node:url');
  const { checkElementsComplete } = await import(pathToFileURL('e:/0-Qoder/0-ICAP/packages/domain/dist/quotation/elements.js').href);
  const all = collectActions();
  const findActions = (pred) => all.filter(([, , a]) => pred(a));

  // 1. 报价 15 要素（4 处弹窗）：中文化结构化字段 + 提交 15 英文原键对象 + 后端完整性检查通过
  const elems = findActions((a) => (a.fields || []).some((f) => f.name === 'elements'));
  check('报价含 elements 弹窗数量为 4', elems.length === 4, `实际 ${elems.length}`);
  for (const [pk, , a] of elems) {
    const f = a.fields.find((x) => x.name === 'elements');
    check(`${pk} elements 使用 fields 结构化模式`, f.type === 'json' && f.jsonMode === 'fields' && Array.isArray(f.jsonFields) && f.jsonFields.length === 15);
    const badLabel = (f.jsonFields || []).find((sf) => !/[\u4e00-\u9fff]/.test(sf.label) || /_/.test(sf.label));
    check(`${pk} elements 子项标签全为纯中文（15 项）`, !badLabel, badLabel ? JSON.stringify(badLabel) : '');
  }
  const elemValues = {
    elements: {
      product_name: '玻璃瓶', model: 'B-30', hs_code: '701090', spec: '30ml', quantity: 1000,
      unit_price: 1.25, currency: 'USD', incoterm: 'FOB', incoterm_place: '宁波港',
      payment_term: 'T/T', lead_time: '25 天', validity_days: 30, moq: 500,
      packing: '纸箱包装', cert_requirement: '无特殊要求',
    },
  };
  const elemBody = buildPayload(elems[0][2], elemValues).body;
  check('报价 elements 提交为对象（非 JSON 字符串）且含 15 个英文原键',
    typeof elemBody.elements === 'object' && Object.keys(elemBody.elements).length === 15 && elemBody.elements.incoterm === 'FOB' && elemBody.elements.lead_time === '25 天');
  const chk = checkElementsComplete(elemBody.elements);
  check('报价提交对象通过领域 15 要素完整性校验', chk.ok === true, JSON.stringify(chk));
  check('报价 elements 兼容字符串形式预填原样透传解析', buildPayload(elems[0][2], { elements: JSON.stringify(elemValues.elements) }).body.elements.model === 'B-30');

  // 2. 社媒主页 socialLinks：留空不提交、部分填写保留英文键、预填映射已接
  const socialAct = findActions((a) => (a.fields || []).some((f) => f.name === 'socialLinks'));
  check('社媒主页字段为 fields 模式且编辑预填 social_links', socialAct.length >= 1 && socialAct[0][2].rowDefaults?.socialLinks === 'social_links');
  const socialEmpty = buildPayload(socialAct[0][2], { socialLinks: undefined }).body;
  check('社媒主页全部留空时不提交（不覆盖原值）', !('socialLinks' in socialEmpty));
  const socialPart = buildPayload(socialAct[0][2], { socialLinks: { whatsapp: '+49 170 000000' } }).body;
  check('社媒主页部分填写时提交英文原键对象', socialPart.socialLinks && socialPart.socialLinks.whatsapp === '+49 170 000000');

  // 3. 客户批量导入 rows：行式录入提交英文键对象数组
  const importAct = findActions((a) => a.path === '/customers/import' || (a.fields || []).some((f) => f.name === 'rows' && f.jsonMode === 'rows'));
  check('客户导入使用 rows 行式录入且含中文列名', importAct.length === 1 && importAct[0][2].fields.find((f) => f.name === 'rows').jsonFields.every((sf) => /[\u4e00-\u9fff]/.test(sf.label)));
  const impRows = buildPayload(importAct[0][2], {
    rows: [
      { companyName: '柏林玻璃贸易公司', email: 'buyer@example.com', country: 'DE' },
      { companyName: '巴黎香氛贸易', country: 'FR' },
    ],
    sourceChannel: 'manual',
  }).body;
  check('客户导入 rows 提交对象数组且 country 仍为两位国家原码',
    Array.isArray(impRows.rows) && impRows.rows.length === 2 && impRows.rows[0].companyName === '柏林玻璃贸易公司' && impRows.rows[0].country === 'DE');

  // 4. 工作台任务定义：不填业务编码、中文标签映射、提交原码
  const wtcCreate = findActions((a) => a.key === 'create-task')[0][2];
  check('工作台新增任务表单不含 taskCode 手填字段', !wtcCreate.fields.some((f) => f.name === 'taskCode'));
  const routeField = wtcCreate.fields.find((f) => f.name === 'targetRoute');
  check('工作台处理页面下拉值为原路由、显示为纯中文名',
    routeField.options.includes('/app/M3/quotation') && /报价/.test(routeField.optionLabels['/app/M3/quotation']) && !routeField.optionLabels['/app/M3/quotation'].includes('/app'));
  const roleField = wtcCreate.fields.find((f) => f.name === 'handlerRoles');
  check('工作台处理角色多选显示中文岗位名', roleField.optionLabels.sales_manager === '销售部经理');
  const wtcBody = buildPayload(wtcCreate, {
    taskName: '报价审批', category: 'approval', sourceKind: 'approval_node', sourceRef: 'countersign',
    handlerRoles: ['sales_manager', 'gm'], targetRoute: '/app/M3/quotation', actionKey: 'approve',
    actionLabel: '去审批', sortOrder: 1, enabled: true,
  }).body;
  check('工作台提交体保留 targetRoute / sourceRef / handlerRoles 原码且无 taskCode',
    wtcBody.targetRoute === '/app/M3/quotation' && wtcBody.sourceRef === 'countersign' &&
    Array.isArray(wtcBody.handlerRoles) && wtcBody.handlerRoles[0] === 'sales_manager' && !('taskCode' in wtcBody));
  const srcRefField = wtcCreate.fields.find((f) => f.name === 'sourceRef');
  check('工作台来源取值随来源类型联动且显示中文', srcRefField.optionsFor({ sourceKind: 'review_queue' }).includes('dedup_review') && srcRefField.optionLabels.dedup_review === '查重仲裁');

  // 5. 其它原 json 代码框：全部已改结构化模式（无 UNSET 等宽代码输入）
  const allJsonFields = all.flatMap(([, , a]) => (a.fields || []).filter((f) => f.type === 'json').map((f) => f));
  const rawJson = allJsonFields.filter((f) => !f.jsonMode);
  check('全部弹框 type=json 字段均已指定结构化模式（0 个裸代码框）', rawJson.length === 0, rawJson.map((f) => f.name).join(','));

  // 6. 字典码值与路由的中文回显（详情/结果弹窗用）
  check('详情回显 handler_roles 数组角色码转中文', valueLabel('handler_roles', 'sales_manager') === '销售部经理');
  check('详情回显 target_route 路由字符串转中文页面名', /报价/.test(valueLabel('target_route', '/app/M3/quotation')) && !valueLabel('target_route', '/app/M3/quotation').includes('/app'));
  check('详情回显 source_kind / action_key 原码转中文', valueLabel('source_kind', 'approval_node') === '审批节点' && valueLabel('action_key', 'recycle-sweep') === '公海回收处理');
  check('字段名 task_code / source_ref 转中文标签', fieldLabel('task_code') === '业务编码' && fieldLabel('source_ref') === '来源取值');

  const failed = results.filter((r) => !r.ok);
  console.log(`\nSUMMARY: total=${results.length} passed=${results.length - failed.length} failed=${failed.length}`);
  fs.writeFileSync('e:/0-Qoder/0-ICAP/.selftest/modal_payload_contract_check.out.txt', results.map((r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.name}`).join('\n') + `\nSUMMARY: total=${results.length} passed=${results.length - failed.length} failed=${failed.length}\n`, 'utf8');
  process.exitCode = failed.length ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exit(2); });

// 全面扫描弹框表单（ActionModal 规格 + ActionFormCard + 自定义 Modal/Drawer 内表单）中的代码/英文文案。
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('e:/0-Qoder/0-ICAP/node_modules/typescript');

const SRC = 'e:/0-Qoder/0-ICAP/apps/web/src';
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (request.startsWith('.') || request.startsWith('/')) {
    const base = path.resolve(path.dirname(parent.filename), request);
    const tsPath = base.replace(/\.js$/, '.ts');
    if (fs.existsSync(tsPath)) return tsPath;
    if (fs.existsSync(base + '.ts')) return base + '.ts';
    if (fs.existsSync(base) && fs.statSync(base).isDirectory() && fs.existsSync(path.join(base, 'index.ts'))) {
      return path.join(base, 'index.ts');
    }
  }
  return origResolve.call(this, request, parent, ...rest);
};
require.extensions['.ts'] = function (mod, filename) {
  const src = fs.readFileSync(filename, 'utf8');
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  mod._compile(out.outputText, filename);
};

// 允许保留的行业/技术缩写白名单（纯大写或特定符号缩写；小写英文单词一律视为可疑）
const ALLOW_UPPER = new Set([
  'HS', 'SKU', 'USD', 'EUR', 'CNY', 'RMB', 'GBP', 'JPY', 'HKD', 'PI', 'CI', 'PL', 'PIA', 'MOQ', 'ETD', 'ETA',
  'O', 'A', 'D', 'P', 'T', 'L', 'C', 'EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DPU', 'DAP', 'DDP',
  'IMAP', 'SMTP', 'POP3', 'SSL', 'TLS', 'HTTPS', 'HTTP', 'URL', 'API', 'IP', 'PDF', 'Excel', 'Word', 'MFA', 'OTP',
  'AI', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'B2B', 'CRM', 'ERP', 'CEO', 'HR', 'ID',
]);

function latinTokens(s) {
  return String(s).match(/[A-Za-z][A-Za-z0-9_-]*/g) || [];
}
function isCodeLike(s) {
  const str = String(s ?? '').trim();
  if (!str) return false;
  // 含下划线代码、驼峰代码、点分代码（非网址）、英文枚举斜杠并列
  if (/[a-z][a-z0-9]*_[a-z0-9_]+/i.test(str) && !/^\S+@\S+$/.test(str)) {
    // 排除中文词里夹英文符号路径? 仍列出人工复核
    return true;
  }
  if (/\b[a-z]+[A-Z][A-Za-z0-9]*\b/.test(str)) return true;
  if (/\b[a-z0-9]+\.[a-z][a-z0-9.]*\b/.test(str) && !/^https?:\/\//.test(str)) return true;
  if (/[a-z]{2,}\s*\/\s*[a-z]{2,}/i.test(str) && !/T\/T|D\/A|O\/A|L\/C/i.test(str)) return true;
  const toks = latinTokens(str).filter((t) => {
    const clean = t.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
    if (!clean) return false;
    if (ALLOW_UPPER.has(clean) || ALLOW_UPPER.has(clean.toUpperCase())) return false;
    return true;
  });
  return toks.length > 0;
}
function hasHan(s) { return /[\u4e00-\u9fff]/.test(String(s)); }

const out = [];
const report = (cat, where, field, val, extra) => {
  out.push({ cat, where, field, val: String(val).slice(0, 140), ...(extra ? { extra } : {}) });
};

// ── Part 1: 运行时 PageSpec 全量扫描 ──
const { PAGE_SPECS } = require(`${SRC}/nav/pages.ts`);
const { valueLabel } = require(`${SRC}/pages/ops/labels.ts`);

const seenActions = new Map();
for (const [pageKey, spec] of Object.entries(PAGE_SPECS)) {
  const addAct = (a, from) => {
    if (!a || typeof a !== 'object') return;
    if (!seenActions.has(a)) seenActions.set(a, []);
    seenActions.get(a).push(`${pageKey}:${from}`);
  };
  (spec.actions || []).forEach((a, i) => addAct(a, `actions[${i}]`));
  (spec.forms || []).forEach((a, i) => addAct(a, `forms[${i}]`));
  (spec.lists || []).forEach((l, li) => (l.rowActions || []).forEach((a, i) => addAct(a, `lists[${li}].rowActions[${i}]`)));
}

const allOptsPool = {};
for (const a of seenActions.keys()) {
  for (const f of a.fields || []) {
    if (f.options) allOptsPool[f.name] = f.options;
    if (f.optionLabels) allOptsPool[f.name] = Object.keys(f.optionLabels);
  }
}
allOptsPool.roles = ['sales_rep', 'sales_supervisor', 'sales_manager', 'marketing_manager', 'gm', 'owner', 'system_admin'];
allOptsPool.role = allOptsPool.roles;

const optionFromReview = [];
for (const [a, origins] of seenActions.entries()) {
  const tag = `${origins[0]}${a.component ? ` [自定义弹窗:${a.component}]` : a.direct ? ' [直执不弹窗]' : a.goto ? ' [跳转]' : ' [弹窗]'}`;
  const isModal = !a.direct && !a.goto;
  if (!isModal) continue; // 弹框表单范围：仅弹窗型（含自定义组件弹窗与确认弹窗）
  if (isCodeLike(a.label)) report('action.label', tag, 'label', a.label);
  if (a.confirm && isCodeLike(a.confirm)) report('action.confirm', tag, 'confirm', a.confirm);
  if (a.when && isCodeLike(a.when)) report('action.when', tag, 'when', a.when);
  if (a.submitText && isCodeLike(a.submitText)) report('action.submitText', tag, 'submitText', a.submitText);
  if (a.altSubmit && isCodeLike(a.altSubmit.text)) report('action.altSubmit', tag, 'text', a.altSubmit.text);
  if (a.disabledHint && isCodeLike(a.disabledHint)) report('action.disabledHint', tag, 'disabledHint', a.disabledHint);
  if (a.detailTitle && isCodeLike(a.detailTitle)) report('action.detailTitle', tag, 'detailTitle', a.detailTitle);
  for (const f of a.fields || []) {
    const w = `${tag} 字段 ${f.name}`;
    if (isCodeLike(f.label)) report('field.label', w, 'label', f.label);
    if (f.placeholder && isCodeLike(f.placeholder)) report('field.placeholder', w, 'placeholder', f.placeholder);
    if (f.hint && isCodeLike(f.hint)) report('field.hint', w, 'hint', f.hint);
    if (f.type === 'json') {
      report('field.json_type', w, 'json_type', `mode=${f.jsonMode ?? 'UNSET'} placeholder=${f.placeholder ?? '(默认)'} default=${JSON.stringify(f.defaultValue ?? null)?.slice(0, 80)}`);
    }
    let opts = f.options || null;
    if (f.optionsFor) {
      const combos = [{}];
      for (const dep of Object.keys(allOptsPool).slice(0, 20)) {
        for (const v of (allOptsPool[dep] || []).slice(0, 12)) combos.push({ [dep]: v });
      }
      const set = new Set();
      for (const c of combos) {
        try { for (const o of f.optionsFor(c) || []) set.add(String(o)); } catch { /* ignore */ }
      }
      opts = [...set];
    }
    if (opts) {
      for (const o of opts) {
        const shown = f.optionLabels?.[o] ?? valueLabel(f.name, o);
        if (isCodeLike(shown)) report('field.option_shown', w, o, shown);
        if (!hasHan(shown) && !ALLOW_UPPER.has(String(shown).toUpperCase())) {
          report('field.option_nonhan', w, o, shown);
        }
      }
    }
    if (f.optionsFrom) {
      const of = f.optionsFrom;
      let sampleLabel = '';
      try { if (of.label) sampleLabel = of.label({ name: 'code_name', label: 'code_label', display_name: 'x', username: 'zhangsan', title: 'some_code' }); } catch (e) { sampleLabel = 'ERR ' + e.message; }
      optionFromReview.push({ where: w, path: of.path, labelKey: of.labelKey ?? 'label', sampleLabel, filter: of.filter ? String(of.filter).slice(0, 120) : null });
    }
  }
}

// ── Part 2: AST 扫描所有 .tsx 自定义 Modal / Drawer / Popconfirm / Modal.confirm ──
const tsxFiles = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.tsx')) tsxFiles.push(p);
  }
})(SRC);

const MODAL_TAGS = new Set(['Modal', 'Drawer', 'ActionModal', 'DetailModal']);
for (const file of tsxFiles) {
  const text = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const rel = path.relative(SRC, file).replace(/\\/g, '/');

  const getAttrStr = (attrs, name) => {
    for (const a of attrs.properties || []) {
      if (ts.isJsxAttribute(a) && a.name.text === name && a.initializer) {
        if (ts.isStringLiteral(a.initializer)) return a.initializer.text;
        if (ts.isJsxExpression(a.initializer) && a.initializer.expression && ts.isStringLiteral(a.initializer.expression)) return a.initializer.expression.text;
      }
    }
    return undefined;
  };

  const scanOptionObject = (node, where) => {
    if (!ts.isObjectLiteralExpression(node)) return;
    let labelNode = null;
    for (const p of node.properties) {
      if (ts.isPropertyAssignment(p) && (p.name.text === 'label' || p.name.getText(sf) === 'label')) labelNode = p.initializer;
    }
    if (labelNode && ts.isStringLiteral(labelNode) && isCodeLike(labelNode.text)) {
      report('custom.option_label', `${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} ${where}`, 'label', labelNode.text);
    }
    // { label: r.code, value: r.id } / { label: x, value: x } 这类直接把码值当显示文本
    if (labelNode && !ts.isStringLiteral(labelNode)) {
      const ln = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      const txt = labelNode.getText(sf);
      if (/^(r|row|x|item|o|opt|s|c|p|u|role)\.[a-zA-Z_]*(code|type|status|role|kind|value|key|name|scope|mode|channel)[a-zA-Z_]*$/i.test(txt) || /^[a-z]\.[a-z_]+$/.test(txt)) {
        report('custom.option_dynamic_code', `${rel}:${ln} ${where}`, 'label', txt);
      }
    }
    // { value: 'code', label: 'code' } 显式同值
    let valNode = null;
    for (const p of node.properties) {
      if (ts.isPropertyAssignment(p) && p.name.text === 'value') valNode = p.initializer;
    }
    if (labelNode && valNode && ts.isStringLiteral(labelNode) && ts.isStringLiteral(valNode) && labelNode.text === valNode.text && !hasHan(labelNode.text) && labelNode.text.length > 1) {
      report('custom.option_label_eq_value', `${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} ${where}`, 'label', labelNode.text);
    }
  };

  const scanSubtree = (node, modalName) => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const tag = node.tagName.getText(sf);
      const ln = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      for (const attrName of ['label', 'title', 'placeholder', 'extra', 'help']) {
        const v = getAttrStr(node.attributes, attrName);
        if (v && isCodeLike(v)) report('custom.attr', `${rel}:${ln} <${tag}>`, attrName, v);
      }
      // Select / Radio.Group / Checkbox.Group options 内联
      const optAttr = (node.attributes.properties || []).find((p) => ts.isJsxAttribute(p) && p.name.text === 'options');
      if (optAttr && optAttr.initializer && ts.isJsxExpression(optAttr.initializer)) {
        const expr = optAttr.initializer.expression;
        if (expr && ts.isArrayLiteralExpression(expr)) expr.elements.forEach((el) => scanOptionObject(el, tag));
      }
    }
    ts.forEachChild(node, (n) => scanSubtree(n, modalName));
  };

  const visitModals = (node) => {
    if ((ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node))) {
      const open = ts.isJsxElement(node) ? node.openingElement : node;
      const tag = open.tagName.getText(sf);
      if (MODAL_TAGS.has(tag)) {
        const ln = sf.getLineAndCharacterOfPosition(open.getStart(sf)).line + 1;
        const title = getAttrStr(open.attributes, 'title');
        if (title && isCodeLike(title)) report('modal.title', `${rel}:${ln} <${tag}>`, 'title', title);
        scanSubtree(node, tag);
        return; // 已整棵扫过
      }
    }
    // Modal.confirm({ title, content }) 调用
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.expression.getText(sf) === 'Modal') {
      for (const arg of node.arguments) {
        if (ts.isObjectLiteralExpression(arg)) {
          for (const p of arg.properties) {
            if (ts.isPropertyAssignment(p) && (p.name.text === 'title' || p.name.text === 'content') && ts.isStringLiteral(p.initializer) && isCodeLike(p.initializer.text)) {
              report('Modal.confirm', `${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`, p.name.text, p.initializer.text);
            }
          }
        }
      }
    }
    ts.forEachChild(node, visitModals);
  };
  visitModals(sf);

  // 扫描文件内所有 options 数组字面量（可能定义在组件外再传给弹窗 Select）
  const visitOptArrays = (node) => {
    if (ts.isPropertyAssignment(node) && node.name.text === 'options' && ts.isArrayLiteralExpression(node.initializer)) {
      const ln = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      node.initializer.elements.forEach((el) => scanOptionObject(el, `options数组@${ln}`));
    }
    ts.forEachChild(node, visitOptArrays);
  };
  visitOptArrays(sf);

  // 自定义组件内联 fields 数组 / ActionModal action.fields（不经过 nav/specs）
  const visitFields = (node) => {
    if (ts.isPropertyAssignment(node) && node.name.text === 'fields' && ts.isArrayLiteralExpression(node.initializer)) {
      for (const el of node.initializer.elements) {
        if (!ts.isObjectLiteralExpression(el)) continue;
        const ln = sf.getLineAndCharacterOfPosition(el.getStart(sf)).line + 1;
        let nameVal = '', labelVal = '';
        for (const p of el.properties) {
          if (ts.isPropertyAssignment(p) && p.name.text === 'name' && ts.isStringLiteral(p.initializer)) nameVal = p.initializer.text;
          if (ts.isPropertyAssignment(p) && p.name.text === 'label' && ts.isStringLiteral(p.initializer)) labelVal = p.initializer.text;
        }
        if (labelVal && isCodeLike(labelVal)) report('inline_field.label', `${rel}:${ln} name=${nameVal}`, 'label', labelVal);
        if (!labelVal || !hasHan(labelVal)) report('inline_field.label_nonhan', `${rel}:${ln} name=${nameVal}`, 'label', labelVal || '(无 label)');
      }
    }
    // x.map(r => ({ value: r, label: r })) 直接回显原值
    if (ts.isReturnStatement(node) && node.expression && ts.isObjectLiteralExpression(node.expression)) {
      let l = '', v = '';
      for (const p of node.expression.properties) {
        if (ts.isPropertyAssignment(p) && p.name.text === 'label') l = p.initializer.getText(sf);
        if (ts.isPropertyAssignment(p) && p.name.text === 'value') v = p.initializer.getText(sf);
      }
      if (l && l === v) {
        const ln = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        report('custom.map_label_eq_value', `${rel}:${ln}`, 'label=value', l);
      }
    }
    ts.forEachChild(node, visitFields);
  };
  visitFields(sf);
}

// 去重汇总输出
const uniq = new Map();
for (const r of out) {
  const k = `${r.cat}|${r.where}|${r.field}|${r.val}`;
  if (!uniq.has(k)) uniq.set(k, r);
}
const list = [...uniq.values()];
const byCat = {};
for (const r of list) (byCat[r.cat] = byCat[r.cat] || []).push(r);
console.log('=== SUMMARY ===');
for (const [k, arr] of Object.entries(byCat).sort()) console.log(`${k}: ${arr.length}`);
console.log('\n=== DETAIL ===');
for (const [k, arr] of Object.entries(byCat).sort()) {
  console.log(`\n## ${k} (${arr.length})`);
  for (const r of arr) console.log(`- ${r.where} :: ${r.field} => ${r.val}`);
}
console.log(`\n## optionsFrom 动态候选（共 ${optionFromReview.length} 处，供核对 labelKey/label 是否输出码值）`);
for (const o of optionFromReview) console.log(`- ${o.where} :: GET ${o.path} labelKey=${o.labelKey} sampleLabel=${JSON.stringify(o.sampleLabel)}`);

fs.writeFileSync('e:/0-Qoder/0-ICAP/.selftest/modal_form_scan_report.json', JSON.stringify({ items: list, optionsFrom: optionFromReview }, null, 2), 'utf8');
// 收集控制台同内容写 UTF-8 文件，避免 PowerShell 重定向乱码
let txt = '=== SUMMARY ===\n';
for (const [k, arr] of Object.entries(byCat).sort()) txt += `${k}: ${arr.length}\n`;
txt += '\n=== DETAIL ===\n';
for (const [k, arr] of Object.entries(byCat).sort()) {
  txt += `\n## ${k} (${arr.length})\n`;
  for (const r of arr) txt += `- ${r.where} :: ${r.field} => ${r.val}\n`;
}
txt += `\n## optionsFrom 动态候选（共 ${optionFromReview.length} 处）\n`;
for (const o of optionFromReview) txt += `- ${o.where} :: GET ${o.path} labelKey=${o.labelKey} sampleLabel=${JSON.stringify(o.sampleLabel)} filter=${o.filter || ''}\n`;
fs.writeFileSync('e:/0-Qoder/0-ICAP/.selftest/modal_form_scan_utf8.txt', txt, 'utf8');

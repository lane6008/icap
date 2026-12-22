// 输出 .pos 的 elements.theme / elements.id / meta 原文，供 V2.0 复用。
// 运行：node .selftest/pos_meta.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const j = JSON.parse(readFileSync('e:/0-Qoder/0-ICAP/docs/ICAP系统设计思维导图V1.4.pos', 'utf8'));
const e = j.diagram.elements;
const dump = {
  meta: j.meta,
  'elements.id': e.id,
  'elements.editorVersion': e.editorVersion,
  'elements.structure': e.structure,
  'elements.root': e.root,
  'elements.theme': e.theme,
  'elements.style': e.style,
  'elements.freeChildren': e.freeChildren,
  'elements.data': e.data,
  'elements.textAutoWrapWidth': e.textAutoWrapWidth,
  'elements.comments': e.comments,
  'elements.callout': e.callout,
  'elements.watermark': e.watermark,
  'elements.showWatermark': e.showWatermark,
  'elements.todoList': e.todoList,
};
writeFileSync('e:/0-Qoder/0-ICAP/.selftest/pos_meta.out.txt', JSON.stringify(dump, null, 2), 'utf8');
console.log(JSON.stringify(dump).slice(0, 1600));

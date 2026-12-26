// 以工作区 V2.2.pos（含用户手工说明节点）为底本 clone-then-patch 生成 V3.0.pos
// 仅改 4 处：meta 标题、根标题版本号、M2-01-01 标题与 menu 全等、历史文档编号说明句；其余节点 id/style/顺序一律不动
import { readFileSync, writeFileSync } from 'node:fs';

const SRC = 'docs/归档文件/ICAP系统设计思维导图V2.2.pos';
const DST = 'docs/ICAP系统设计思维导图V3.0.pos';
const raw = readFileSync(SRC, 'utf8');
const pos = JSON.parse(raw);
const el = pos.diagram.elements;

const strip = (t) => String(t ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
let m201 = 0;
let hist = 0;
let v22Notes = 0;
const walk = (n) => {
  if (!n || typeof n !== 'object') return;
  if (typeof n.title === 'string') {
    const s = strip(n.title);
    if (s.startsWith('M2-01-01')) {
      const before = n.title;
      n.title = n.title.replace(/有效询盘列表（过三道关后[^）]*）/, '有效询盘列表（过三道关后 · 当前状态列）');
      console.log('M2-01-01 before:', strip(before), '-> after:', strip(n.title));
      m201++;
    }
    if (/保留旧编号/.test(s) && /PRD/.test(s)) {
      const before = strip(n.title);
      n.title = 'PRD V3.0 正文已采用现行编号并在顶部保留历史编号对照表；PDP V1.1 及归档历史文档仍保留旧编号';
      console.log('编号说明 before:', before, '-> after:', strip(n.title));
      hist++;
    }
    if (/V2\.2/.test(s) && !/^ICAP V2\.2/.test(s)) {
      console.log('其余含 V2.2 文本节点：', s.slice(0, 120));
      v22Notes++;
    }
  }
  for (const ch of n.children ?? []) walk(ch);
};
walk(el);
console.log('root title before:', el.title);
if (!/ICAP V2\.2/.test(el.title)) throw new Error('根标题未找到 ICAP V2.2');
el.title = el.title.replace('ICAP V2.2', 'ICAP V3.0');
pos.meta.diagramInfo.title = 'ICAP系统设计思维导图V3.0';
if (m201 !== 1) throw new Error(`M2-01-01 命中数=${m201}，应为 1`);
if (hist > 3) throw new Error(`编号说明命中异常=${hist}`);
writeFileSync(DST, JSON.stringify(pos), 'utf8');
console.log(`OK -> ${DST} bytes=${readFileSync(DST, 'utf8').length} histReplaced=${hist} v22Notes=${v22Notes}`);

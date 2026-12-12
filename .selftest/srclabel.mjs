// 同步 collection_source 展示名为中文（与 demo_seed.sql 保持一致），避免重跑整份种子。
import { ownerPool } from 'file:///e:/0-Qoder/0-ICAP/packages/db/dist/index.js';
const map = {
  alibaba: '阿里巴巴国际站',
  mic: '中国制造网主账号',
  globalsources: '环球资源主账号',
  email: '企业邮箱收件',
  website: '官网表单询盘',
  whatsapp: 'WhatsApp 商务号',
  social: '社媒私信',
  card: '展会名片录入',
};
for (const [ch, label] of Object.entries(map)) {
  const r = await ownerPool.query('UPDATE collection_source SET label=$1 WHERE channel_type=$2', [label, ch]);
  console.log(ch, '->', label, 'rowCount=', r.rowCount);
}
const { rows } = await ownerPool.query('SELECT channel_type, label FROM collection_source ORDER BY id');
rows.forEach((r) => console.log(JSON.stringify(r)));
await ownerPool.end();

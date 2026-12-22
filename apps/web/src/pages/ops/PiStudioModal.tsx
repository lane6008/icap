// 专业 PI（形式发票）与大货单（销售确认书 / 大货购销确认单）制作工作台（M3-07「PI修改」/ M3-01「赢单」跳转 / PI 列表「PI修改」）。
// 设计依据：参考外贸专业 PI/S/C 样板与「10_单据制作与门禁」——
//   · 单一 items 明细行同时驱动 PI 与大货单（零重复录入、前后 100% 一致）；
//   · 大窗口纸面预览由服务端同一 DocSheet 模型实时渲染（与下载的 Word/Excel 完全一致）；
//   · 下载标准 .docx / .xlsx（未保存表单也可直接导出，服务端硬校验必填与金额勾稽并写审计）；
//   · 纪律：页面标签/枚举/说明全中文（行业术语缩写如 PI/FOB/HS/SWIFT/AQL 保留），说明一律浅色文字（无蓝框 Alert），
//     Modal 主体内部滚动，不新增能力点。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactElement } from 'react';
import { AutoComplete, Button, Col, Divider, Dropdown, Empty, Input, InputNumber, Modal, Radio, Row, Select, Space, Spin, Table, Tabs, Tag, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, PlusOutlined, PrinterOutlined } from '@ant-design/icons';
import { apiGet, apiPost } from '../../api.js';
import { errText } from './cells.js';

const { Text } = Typography;

interface LineItem {
  productName: string;
  modelSpec: string;
  hsCode: string;
  color: string;
  qtyPerPack: string;
  shippingMark: string;
  quantity: number | null;
  unit: string;
  unitPrice: number | null;
  amount?: number | null;
  cartons: number | null;
  grossWeight: number | null;
  netWeight: number | null;
  volumeCbm: number | null;
}
type FormState = Record<string, unknown> & { items?: LineItem[] };

interface DocCell {
  text: string;
  span: number;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  bg?: string;
  color?: string;
  size?: number;
}
interface DocRow {
  cells: DocCell[];
  minHeightPt?: number;
}
type DocBlock =
  | { kind: 'table'; rows: DocRow[] }
  | { kind: 'para'; text: string; bold?: boolean; size?: number; align?: 'left' | 'center' | 'right'; color?: string; spaceAfterPt?: number }
  | { kind: 'gap'; heightPt: number };
interface DocSheet {
  kind: 'pi' | 'bulk';
  title: string;
  subtitle: string;
  currency: string;
  blocks: DocBlock[];
}
interface RenderResp {
  sheets: { pi: DocSheet; bulk: DocSheet };
  summary: { goodsAmount: number; freightAmount: number; insuranceAmount: number; totalAmount: number; totalCartons: number; totalGrossWeight: number; totalNetWeight: number; totalVolumeCbm: number; amountInWords: string };
  check: { pi: { ok: boolean; missing: string[] }; bulk: { ok: boolean; missing: string[] } };
}
interface PreviewResp {
  sheets?: { pi: DocSheet; bulk: DocSheet };
  agentNote?: string;
  piStatus?: string;
  piStatusLabel?: string;
  piVersion?: number;
  source?: string;
  [key: string]: unknown;
}

const CURRENCY_OPTS = [
  { value: 'USD', label: '美元（USD）' },
  { value: 'EUR', label: '欧元（EUR）' },
  { value: 'CNY', label: '人民币（CNY）' },
  { value: 'GBP', label: '英镑（GBP）' },
];
const INCOTERM_OPTS = [
  { value: 'EXW', label: 'EXW（工厂交货）' },
  { value: 'FCA', label: 'FCA（货交承运人）' },
  { value: 'FAS', label: 'FAS（船边交货）' },
  { value: 'FOB', label: 'FOB（装运港船上交货）' },
  { value: 'CFR', label: 'CFR（成本加运费）' },
  { value: 'CIF', label: 'CIF（成本、保险费加运费）' },
  { value: 'CPT', label: 'CPT（运费付至）' },
  { value: 'CIP', label: 'CIP（运费及保险费付至）' },
  { value: 'DAP', label: 'DAP（目的地交货）' },
  { value: 'DPU', label: 'DPU（卸货地交货）' },
  { value: 'DDP', label: 'DDP（完税后交货）' },
];
const UNIT_OPTS = [
  { value: 'pcs', label: '件（pcs）' },
  { value: 'set', label: '套（set）' },
  { value: 'bag', label: '包/袋（bag）' },
  { value: 'carton', label: '箱（carton）' },
  { value: 'kg', label: '千克（kg）' },
  { value: 'ton', label: '吨（ton）' },
];
const TRANSPORT_OPTS = [
  { value: 'By Sea', label: '海运' },
  { value: 'By Air', label: '空运' },
  { value: 'By Rail', label: '铁路运输' },
  { value: 'By Express', label: '国际快递' },
];
const YES_NO_OPTS = [
  { value: 'Allowed', label: '允许' },
  { value: 'Not Allowed', label: '不允许' },
];
const INSPECTION_OPTS = [
  { value: 'AQL 2.5 / 4.0 (Major / Minor), final inspection before shipment', label: 'AQL 2.5 / 4.0（常用标准，主要缺陷 2.5 / 次要缺陷 4.0）' },
  { value: 'AQL 1.5 / 2.5 (Major / Minor), final inspection before shipment', label: 'AQL 1.5 / 2.5（严格标准，主要缺陷 1.5 / 次要缺陷 2.5）' },
  { value: '100% full inspection by seller, buyer or third-party spot check allowed', label: '全检 100%（卖方全检，允许买方/第三方抽检）' },
];

const PREVIEW_KEYS = new Set(['inquiryId', 'sheets', 'agentNote', 'piStatus', 'piStatusLabel', 'piVersion', 'source']);

function toNum(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function str(v: unknown): string {
  return v == null ? '' : String(v);
}
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function fmtMoney(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function emptyItem(unit = 'pcs', mark = 'N/M'): LineItem {
  return {
    productName: '',
    modelSpec: '',
    hsCode: '',
    color: '',
    qtyPerPack: '',
    shippingMark: mark || 'N/M',
    quantity: null,
    unit: unit || 'pcs',
    unitPrice: null,
    cartons: null,
    grossWeight: null,
    netWeight: null,
    volumeCbm: null,
  };
}

/** 纸面单据渲染：12 栏网格，与 .docx / .xlsx 同一份 DocSheet 数据。 */
function PaperSheet({ sheet, paperId }: { sheet: DocSheet; paperId?: string }): ReactElement {
  const cellStyle = (c: DocCell): CSSProperties => ({
    background: c.bg ? `#${c.bg}` : undefined,
    color: c.color ? `#${c.color}` : '#111827',
    fontWeight: c.bold ? 700 : 400,
    textAlign: c.align ?? 'left',
    fontSize: `${Math.max(10, (c.size ?? 9) * 1.333)}px`,
    padding: '5px 7px',
    border: '1px solid #BFBFBF',
    verticalAlign: 'middle',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    lineHeight: 1.38,
  });
  return (
    <div
      id={paperId}
      style={{
        width: 860,
        background: '#fff',
        padding: '30px 34px',
        boxSizing: 'border-box',
        boxShadow: '0 2px 12px rgba(0,0,0,0.12)',
        fontFamily: 'Arial, "Microsoft YaHei", "SimSun", sans-serif',
        color: '#111827',
      }}
    >
      {sheet.blocks.map((b, bi) => {
        if (b.kind === 'gap') return <div key={bi} style={{ height: b.heightPt }} />;
        if (b.kind === 'para') {
          return (
            <div
              key={bi}
              style={{
                fontWeight: b.bold ? 700 : 400,
                fontSize: `${Math.round((b.size ?? 9) * 1.333)}px`,
                textAlign: b.align ?? 'left',
                color: b.color ? `#${b.color}` : '#111827',
                marginBottom: b.spaceAfterPt ?? 3,
                whiteSpace: 'pre-wrap',
                lineHeight: 1.35,
              }}
            >
              {b.text}
            </div>
          );
        }
        return (
          <table key={bi} style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', marginBottom: 0 }}>
            <colgroup>
              {Array.from({ length: 12 }, (_, i) => (
                <col key={i} style={{ width: `${100 / 12}%` }} />
              ))}
            </colgroup>
            <tbody>
              {b.rows.map((r, ri) => (
                <tr key={ri} style={r.minHeightPt ? { height: r.minHeightPt } : undefined}>
                  {r.cells.map((c, ci) => (
                    <td key={ci} colSpan={c.span} style={cellStyle(c)}>
                      {c.text}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        );
      })}
    </div>
  );
}

function downloadBase64(filename: string, mime: string, base64: string): void {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export interface PiStudioModalProps {
  open: boolean;
  inquiryId: number | null;
  onClose: () => void;
  onDone?: () => void;
}

export function PiStudioModal({ open, inquiryId, onClose, onDone }: PiStudioModalProps): ReactElement {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<'draft' | 'submit' | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  const [f, setF] = useState<FormState>({});
  const [agentNote, setAgentNote] = useState('');
  const [statusLabel, setStatusLabel] = useState('草稿（未保存）');
  const [status, setStatus] = useState('draft');
  const [version, setVersion] = useState(0);
  const [renderData, setRenderData] = useState<RenderResp | null>(null);
  const [activeTab, setActiveTab] = useState('pi');
  const [previewKind, setPreviewKind] = useState<'pi' | 'bulk'>('pi');
  const [zoom, setZoom] = useState<number>(0.92);
  const seqRef = useRef(0);
  const loadedRef = useRef(false);

  const applyPreview = useCallback((p: PreviewResp) => {
    const clean: FormState = {};
    for (const [k, v] of Object.entries(p)) if (!PREVIEW_KEYS.has(k)) clean[k] = v;
    if (!Array.isArray(clean.items)) clean.items = [];
    setF(clean);
    setAgentNote(str(p.agentNote));
    setStatusLabel(str(p.piStatusLabel) || '草稿');
    setStatus(str(p.piStatus) || 'draft');
    setVersion(Number(p.piVersion ?? 0) || 0);
    if (p.sheets) setRenderData((prev) => ({ sheets: p.sheets!, summary: prev?.summary ?? defaultSummary(clean), check: prev?.check ?? { pi: { ok: true, missing: [] }, bulk: { ok: true, missing: [] } } }));
  }, []);

  const reload = useCallback(async () => {
    if (!inquiryId) return;
    setLoading(true);
    try {
      const p = await apiGet<PreviewResp>('/won/pi-form/preview', { inquiryId });
      applyPreview(p);
      loadedRef.current = true;
    } catch (e) {
      message.error(errText(e));
    } finally {
      setLoading(false);
    }
  }, [inquiryId, applyPreview]);

  useEffect(() => {
    if (open && inquiryId) {
      loadedRef.current = false;
      setRenderData(null);
      setActiveTab('pi');
      void reload();
    }
  }, [open, inquiryId, reload]);

  // 表单变动防抖 250ms 调服务端纯函数渲染 DocSheet（与导出文件同源）
  useEffect(() => {
    if (!open || !loadedRef.current || Object.keys(f).length === 0) return;
    const t = setTimeout(() => {
      const mySeq = ++seqRef.current;
      apiPost<RenderResp>('/won/pi-form/render', f)
        .then((r) => {
          if (mySeq === seqRef.current) setRenderData(r);
        })
        .catch(() => {
          // 预览渲染失败静默忽略，保存/导出时由服务端给出明确中文校验提示
        });
    }, 250);
    return () => clearTimeout(t);
  }, [f, open]);

  const setVal = (k: string, v: unknown): void => setF((prev) => ({ ...prev, [k]: v }));

  const items: LineItem[] = Array.isArray(f.items) ? f.items : [];
  const localSummary = useMemo(() => {
    let goods = 0;
    let cartons = 0;
    for (const it of items) {
      const q = toNum(it.quantity) ?? 0;
      const up = toNum(it.unitPrice) ?? 0;
      goods += round2(q * up);
      cartons += toNum(it.cartons) ?? 0;
    }
    const fr = toNum(f.freightAmount) ?? 0;
    const ins = toNum(f.insuranceAmount) ?? 0;
    return { goods: round2(goods), total: round2(goods + fr + ins), cartons, fr, ins };
  }, [items, f.freightAmount, f.insuranceAmount]);

  const updateItem = (idx: number, patch: Partial<LineItem>): void => {
    const next = items.map((it, i) => (i === idx ? { ...it, ...patch } : it));
    setVal('items', next);
  };

  const payload = (): Record<string, unknown> => ({ ...f, inquiryId });

  const handleSaveDraft = async (): Promise<void> => {
    if (!inquiryId) return;
    setSaving('draft');
    try {
      const r = await apiPost<{ message?: string }>('/won/pi-form/draft', payload());
      message.success(r.message ?? 'PI 草稿已保存');
      await reload();
      onDone?.();
    } catch (e) {
      message.error(errText(e), 6);
    } finally {
      setSaving(null);
    }
  };

  const handleSubmit = async (): Promise<void> => {
    if (!inquiryId) return;
    setSaving('submit');
    try {
      const r = await apiPost<{ message?: string }>('/won/pi-form/submit', payload());
      message.success(r.message ?? '已提交会签', 6);
      await reload();
      onDone?.();
      onClose();
    } catch (e) {
      message.error(errText(e), 8);
    } finally {
      setSaving(null);
    }
  };

  const handleExport = async (docType: 'pi' | 'bulk', format: 'docx' | 'xlsx'): Promise<void> => {
    if (!inquiryId) return;
    const key = `${docType}-${format}`;
    setExporting(key);
    try {
      const r = await apiPost<{ filename: string; mime: string; dataBase64: string }>('/won/pi-form/export', { ...payload(), docType, format });
      downloadBase64(r.filename, r.mime, r.dataBase64);
      message.success(`已下载标准${docType === 'bulk' ? '大货单' : 'PI'}文档：${r.filename}`, 5);
    } catch (e) {
      message.error(errText(e), 8);
    } finally {
      setExporting(null);
    }
  };

  const handlePrint = (): void => {
    const paper = document.getElementById('pi-studio-paper');
    if (!paper) {
      message.warning('请先切换到「纸面预览与下载」页签加载纸面后再打印');
      setActiveTab('preview');
      return;
    }
    const w = window.open('', '_blank', 'width=960,height=1100');
    if (!w) {
      message.warning('浏览器拦截了新窗口，请允许弹窗后重试（或直接下载 Word / Excel 打印）');
      return;
    }
    w.document.open();
    w.document.write(
      `<!doctype html><html><head><meta charset="utf-8"><title>${previewKind === 'bulk' ? '大货单' : 'PI'}</title>` +
        '<style>@page{size:A4;margin:10mm;}body{margin:0;background:#fff;}#pi-studio-paper{width:100%!important;padding:0!important;box-shadow:none!important;transform:none!important;}</style>' +
        `</head><body>${paper.outerHTML}</body></html>`,
    );
    w.document.close();
    setTimeout(() => {
      w.focus();
      w.print();
    }, 350);
  };

  const txtFld = (key: string, label: string, opts?: { span?: number; type?: string; placeholder?: string; mark?: boolean; hint?: string }): ReactElement => (
    <Col xs={24} sm={12} lg={opts?.span ?? 8} key={key}>
      <div style={{ fontSize: 12, marginBottom: 4, color: opts?.mark ? '#cf1322' : '#595959' }}>
        {opts?.mark ? '＊' : ''}
        {label}
      </div>
      <Input type={opts?.type ?? 'text'} value={str(f[key])} placeholder={opts?.placeholder} onChange={(e) => setVal(key, e.target.value)} />
      {opts?.hint ? <div style={{ fontSize: 11, color: '#8c8c8c', marginTop: 2 }}>{opts.hint}</div> : null}
    </Col>
  );

  const numFld = (key: string, label: string, opts?: { span?: number; precision?: number; min?: number; mark?: boolean }): ReactElement => (
    <Col xs={24} sm={12} lg={opts?.span ?? 6} key={key}>
      <div style={{ fontSize: 12, marginBottom: 4, color: opts?.mark ? '#cf1322' : '#595959' }}>
        {opts?.mark ? '＊' : ''}
        {label}
      </div>
      <InputNumber style={{ width: '100%' }} min={opts?.min} precision={opts?.precision} value={toNum(f[key])} onChange={(v) => setVal(key, v)} />
    </Col>
  );

  const selFld = (key: string, label: string, options: { value: string; label: string }[], span = 6, mark = false): ReactElement => (
    <Col xs={24} sm={12} lg={span} key={key}>
      <div style={{ fontSize: 12, marginBottom: 4, color: mark ? '#cf1322' : '#595959' }}>
        {mark ? '＊' : ''}
        {label}
      </div>
      <Select style={{ width: '100%' }} value={str(f[key]) || undefined} options={options} onChange={(v) => setVal(key, v)} />
    </Col>
  );

  const areaFld = (key: string, label: string, span = 24, rows = 2, hint?: string): ReactElement => (
    <Col xs={24} lg={span} key={key}>
      <div style={{ fontSize: 12, marginBottom: 4, color: '#595959' }}>{label}</div>
      <Input.TextArea rows={rows} value={str(f[key])} onChange={(e) => setVal(key, e.target.value)} />
      {hint ? <div style={{ fontSize: 11, color: '#8c8c8c', marginTop: 2 }}>{hint}</div> : null}
    </Col>
  );

  const itemCols: ColumnsType<LineItem> = [
    { title: '序号', key: 'idx', width: 52, render: (_v, _r, i) => i + 1 },
    { title: '品名＊', key: 'productName', width: 160, render: (_v, r, i) => <Input size="small" value={r.productName} onChange={(e) => updateItem(i, { productName: e.target.value })} /> },
    { title: '型号/规格', key: 'modelSpec', width: 130, render: (_v, r, i) => <Input size="small" value={r.modelSpec} onChange={(e) => updateItem(i, { modelSpec: e.target.value })} /> },
    { title: 'HS 编码', key: 'hsCode', width: 96, render: (_v, r, i) => <Input size="small" value={r.hsCode} onChange={(e) => updateItem(i, { hsCode: e.target.value })} /> },
    { title: '颜色', key: 'color', width: 80, render: (_v, r, i) => <Input size="small" value={r.color} onChange={(e) => updateItem(i, { color: e.target.value })} /> },
    { title: '唛头', key: 'shippingMark', width: 90, render: (_v, r, i) => <Input size="small" value={r.shippingMark} onChange={(e) => updateItem(i, { shippingMark: e.target.value })} /> },
    { title: '每包装量', key: 'qtyPerPack', width: 120, render: (_v, r, i) => <Input size="small" placeholder="如 500 pcs/袋" value={r.qtyPerPack} onChange={(e) => updateItem(i, { qtyPerPack: e.target.value })} /> },
    { title: '数量＊', key: 'quantity', width: 96, render: (_v, r, i) => <InputNumber size="small" style={{ width: '100%' }} min={0} value={r.quantity} onChange={(v) => updateItem(i, { quantity: v })} /> },
    { title: '单位', key: 'unit', width: 104, render: (_v, r, i) => <Select size="small" style={{ width: '100%' }} value={r.unit} options={UNIT_OPTS} onChange={(v) => updateItem(i, { unit: v })} /> },
    { title: '单价＊', key: 'unitPrice', width: 110, render: (_v, r, i) => <InputNumber size="small" style={{ width: '100%' }} min={0} precision={4} value={r.unitPrice} onChange={(v) => updateItem(i, { unitPrice: v })} /> },
    { title: `行金额`, key: 'amount', width: 110, render: (_v, r) => <Text style={{ fontSize: 12 }}>{fmtMoney(r.quantity != null && r.unitPrice != null ? round2(r.quantity * r.unitPrice) : null)}</Text> },
    { title: '箱数', key: 'cartons', width: 80, render: (_v, r, i) => <InputNumber size="small" style={{ width: '100%' }} min={0} value={r.cartons} onChange={(v) => updateItem(i, { cartons: v })} /> },
    { title: '毛重(kg)', key: 'grossWeight', width: 92, render: (_v, r, i) => <InputNumber size="small" style={{ width: '100%' }} min={0} value={r.grossWeight} onChange={(v) => updateItem(i, { grossWeight: v })} /> },
    { title: '净重(kg)', key: 'netWeight', width: 92, render: (_v, r, i) => <InputNumber size="small" style={{ width: '100%' }} min={0} value={r.netWeight} onChange={(v) => updateItem(i, { netWeight: v })} /> },
    { title: '体积(m³)', key: 'volumeCbm', width: 92, render: (_v, r, i) => <InputNumber size="small" style={{ width: '100%' }} min={0} value={r.volumeCbm} onChange={(v) => updateItem(i, { volumeCbm: v })} /> },
    {
      title: '操作',
      key: 'op',
      width: 64,
      render: (_v, _r, i) => (
        <Button type="link" size="small" danger onClick={() => setVal('items', items.filter((_x, xi) => xi !== i))}>
          删除
        </Button>
      ),
    },
  ];

  const activeSheet = renderData?.sheets?.[previewKind] ?? null;
  const activeCheck = previewKind === 'bulk' ? renderData?.check?.bulk : renderData?.check?.pi;
  const missingText = activeCheck && !activeCheck.ok ? activeCheck.missing.join('、') : '';

  const piBlocks = (
    <div>
      <Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 8 }}>一、单据抬头信息（带＊为提交会签与导出标准文档必填项）</Text>
      <Row gutter={[12, 10]}>
        {txtFld('piNo', 'PI 编号', { span: 6, mark: true })}
        {txtFld('piDate', '开票日期', { span: 6, type: 'date' })}
        {txtFld('contractNo', '合同号', { span: 6 })}
        {txtFld('quoteRef', '参考报价号', { span: 6 })}
        {txtFld('paymentDueDate', '付款到期日', { span: 6, type: 'date' })}
        {numFld('validityDays', '有效期（天）', { span: 6, precision: 0, min: 0 })}
        {selFld('currency', '币种', CURRENCY_OPTS, 6, true)}
      </Row>
      <Divider orientation="left" plain style={{ fontSize: 12, color: '#8c8c8c' }}>卖方抬头与收款银行资料</Divider>
      <Row gutter={[12, 10]}>
        {txtFld('sellerName', '卖方公司名称', { span: 12, mark: true })}
        {txtFld('sellerAddress', '卖方公司地址', { span: 12 })}
        {txtFld('sellerContact', '卖方联系人', { span: 8 })}
        {txtFld('sellerTel', '卖方电话', { span: 8 })}
        {txtFld('sellerEmail', '卖方邮箱', { span: 8 })}
        {txtFld('bankBeneficiary', '收款人名称', { span: 12 })}
        {txtFld('bankName', '收款银行', { span: 12 })}
        {txtFld('bankAccount', '银行账号', { span: 8 })}
        {txtFld('bankSwift', 'SWIFT 代码', { span: 8 })}
        {txtFld('bankAddress', '银行地址', { span: 8 })}
      </Row>
      <Divider orientation="left" plain style={{ fontSize: 12, color: '#8c8c8c' }}>买方抬头</Divider>
      <Row gutter={[12, 10]}>
        {txtFld('buyerName', '买方公司名称', { span: 12, mark: true })}
        {txtFld('buyerAddress', '买方地址', { span: 12 })}
        {txtFld('buyerContact', '买方联系人', { span: 8 })}
        {txtFld('buyerTel', '买方电话', { span: 8 })}
        {txtFld('buyerEmail', '买方邮箱', { span: 8 })}
      </Row>
      <Divider orientation="left" plain style={{ fontSize: 12, color: '#8c8c8c' }}>贸易术语、装运、保险与包装条款</Divider>
      <Row gutter={[12, 10]}>
        {selFld('incoterm', '贸易术语（2020 版）', INCOTERM_OPTS, 6, true)}
        {txtFld('incotermPlace', '贸易术语指定地点', { span: 6, placeholder: '如 Shanghai, China' })}
        {selFld('transportMode', '运输方式', TRANSPORT_OPTS, 6)}
        {txtFld('leadTime', '装运期限 / 交期', { span: 6, placeholder: '如 30 days after deposit' })}
        {txtFld('portLoading', '装运港', { span: 6 })}
        {txtFld('portDestination', '目的港', { span: 6 })}
        {selFld('partialShipment', '分批装运', YES_NO_OPTS, 6)}
        {selFld('transshipment', '转运', YES_NO_OPTS, 6)}
        {txtFld('paymentTerm', '付款条件', { span: 12, mark: true })}
        {txtFld('insurance', '保险条款', { span: 12 })}
        {txtFld('packing', '包装方式', { span: 8 })}
        {txtFld('shippingMark', '主唛头', { span: 8 })}
        {numFld('freightAmount', '运费金额（计入总额）', { span: 4, precision: 2, min: 0 })}
        {numFld('insuranceAmount', '保险费金额（计入总额）', { span: 4, precision: 2, min: 0 })}
        {areaFld('remark', '客户可见备注', 24, 2, '显示在 PI 备注栏；大货单也会附带此备注')}
      </Row>
    </div>
  );

  const itemsTab = (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
        <Text type="secondary" style={{ fontSize: 12 }}>
          同一明细行同时驱动 PI 与大货单；行金额＝数量×单价，总金额＝货物合计＋运费＋保险费（服务端强制勾稽，不可手改）。
        </Text>
        <Button type="dashed" icon={<PlusOutlined />} onClick={() => setVal('items', [...items, emptyItem(str(f.unit) || 'pcs', str(f.shippingMark) || 'N/M')])}>
          增加一行
        </Button>
      </div>
      <Table<LineItem> size="small" bordered rowKey={(_r, idx) => String(idx)} pagination={false} columns={itemCols} dataSource={items} scroll={{ x: 1730 }} />
      <div style={{ marginTop: 12, padding: '10px 14px', background: '#f5f7fa', borderRadius: 6, fontSize: 13 }}>
        <Space size={24} wrap>
          <span>货物合计：{fmtMoney(localSummary.goods)} {str(f.currency) || 'USD'}</span>
          <span>运费 / 保险费：{fmtMoney(localSummary.fr)} / {fmtMoney(localSummary.ins)}</span>
          <span>
            <b>总金额：{fmtMoney(localSummary.total)} {str(f.currency) || 'USD'}</b>
          </span>
          <span>总箱数：{localSummary.cartons}</span>
        </Space>
        <div style={{ marginTop: 6, fontSize: 12, color: '#595959' }}>{str(renderData?.summary?.amountInWords) || 'SAY ...（填写明细后自动生成英文大写金额）'}</div>
      </div>
    </div>
  );

  const bulkTab = (
    <div>
      <Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 10 }}>
        大货单（销售确认书 / 大货购销确认单）自动复用 PI 的买卖双方、贸易条款与「产品与装箱明细」；此处填写大货生产执行、验货与合同条款要素。带＊为大货单导出必填。
      </Text>
      <Row gutter={[12, 10]}>
        {txtFld('bulkNo', '大货单编号', { span: 8, mark: true })}
        {txtFld('bulkDate', '大货单签发日期', { span: 8, type: 'date' })}
        {txtFld('buyerPoNo', '客户 PO 订单号', { span: 8 })}
        {txtFld('factoryName', '生产工厂 / 制造商', { span: 8, placeholder: '工厂全称（供大货单生产要素栏）' })}
        {numFld('productionDays', '生产周期（天）', { span: 8, precision: 0, min: 1 })}
        {txtFld('deliveryDate', '大货交货日期', { span: 8, type: 'date', mark: false })}
      </Row>
      <div style={{ fontSize: 11, color: '#8c8c8c', marginTop: 4, marginBottom: 10 }}>说明：大货交货日期与生产周期至少填写一项；均填时单据同时展示。</div>
      <Row gutter={[12, 10]}>
        {txtFld('sampleConfirmDate', '产前样确认日期', { span: 8, type: 'date' })}
        <Col xs={24} lg={16}>
          <div style={{ fontSize: 12, marginBottom: 4, color: '#595959' }}>验货标准</div>
          <AutoComplete style={{ width: '100%' }} value={str(f.inspectionStandard)} options={INSPECTION_OPTS} onChange={(v) => setVal('inspectionStandard', v)} placeholder="选择常用 AQL 标准或直接输入自定义验货标准" />
        </Col>
        {areaFld('labelReq', '唛头 / 贴纸 / 条码 / 说明书要求', 24, 2)}
      </Row>
      <Divider orientation="left" plain style={{ fontSize: 12, color: '#8c8c8c' }}>大货合同标准条款（单据正文对外使用英文，可按协商修改）</Divider>
      <Row gutter={[12, 10]}>
        {areaFld('qualityClause', '品质条款', 12, 3, '货品质量、工艺与产前样一致性约定')}
        {areaFld('inspectionClause', '检验与索赔条款', 12, 3, '出货前检验方式与索赔期限')}
        {areaFld('forceMajeureClause', '不可抗力条款', 12, 3, '自然灾害、战争、港口拥堵等免责与通知约定')}
        {areaFld('disputeClause', '争议与仲裁条款', 12, 3, '友好协商不成提交仲裁机构仲裁约定')}
      </Row>
    </div>
  );

  const downloadButtons = (
    <Space wrap>
      <Button type="primary" icon={<DownloadOutlined />} loading={exporting === 'pi-docx'} onClick={() => void handleExport('pi', 'docx')}>
        下载 PI Word (.docx)
      </Button>
      <Button icon={<DownloadOutlined />} loading={exporting === 'pi-xlsx'} onClick={() => void handleExport('pi', 'xlsx')}>
        下载 PI Excel (.xlsx)
      </Button>
      <Button type="primary" icon={<DownloadOutlined />} loading={exporting === 'bulk-docx'} onClick={() => void handleExport('bulk', 'docx')}>
        下载大货单 Word (.docx)
      </Button>
      <Button icon={<DownloadOutlined />} loading={exporting === 'bulk-xlsx'} onClick={() => void handleExport('bulk', 'xlsx')}>
        下载大货单 Excel (.xlsx)
      </Button>
    </Space>
  );

  const previewTab = (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
        <Radio.Group
          value={previewKind}
          onChange={(e) => setPreviewKind(e.target.value as 'pi' | 'bulk')}
          optionType="button"
          buttonStyle="solid"
          options={[
            { label: 'PI 形式发票', value: 'pi' },
            { label: '大货单（销售确认书）', value: 'bulk' },
          ]}
        />
        <Space wrap>
          <Button onClick={() => setZoom(0.92)}>适合宽度</Button>
          <Button onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.1) * 100) / 100))}>缩小</Button>
          <Text type="secondary">{Math.round(zoom * 100)}%</Text>
          <Button onClick={() => setZoom((z) => Math.min(1.6, Math.round((z + 0.1) * 100) / 100))}>放大</Button>
          <Button icon={<PrinterOutlined />} onClick={handlePrint}>
            打印 / 另存 PDF
          </Button>
        </Space>
      </div>
      <div style={{ marginBottom: 10 }}>{downloadButtons}</div>
      <div style={{ fontSize: 12, marginBottom: 10, color: missingText ? '#ad6800' : '#8c8c8c' }}>
        {missingText
          ? `当前为草稿预览（不保存、不审批）；正式下载标准文档前需补齐：${missingText}`
          : '当前单据要素与金额勾稽校验通过；下载文件与下方纸面预览由服务端同一模型生成，导出留痕审计。'}
      </div>
      <div style={{ background: '#e5e7eb', padding: '20px 12px', overflow: 'auto', maxHeight: '62vh', borderRadius: 6, display: 'flex', justifyContent: 'center' }}>
        {activeSheet ? (
          <div style={{ transform: `scale(${zoom})`, transformOrigin: 'top center', marginBottom: -(activeSheet.blocks.length * 40 * (1 - zoom)) / 2 }}>
            <PaperSheet sheet={activeSheet} paperId="pi-studio-paper" />
          </div>
        ) : (
          <Spin tip="正在生成纸面预览…" />
        )}
      </div>
    </div>
  );

  return (
    <Modal
      open={open}
      title={`PI 与大货单制作工作台${inquiryId ? `（询盘 #${inquiryId}）` : ''}`}
      width="96vw"
      style={{ top: 18, maxWidth: 1560 }}
      onCancel={onClose}
      destroyOnClose={false}
      styles={{ body: { maxHeight: 'calc(88vh - 110px)', overflowY: 'auto' } }}
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <Space wrap>
            <Tag color={status === 'approved' ? 'green' : status === 'pending_countersign' ? 'orange' : status === 'rejected' ? 'red' : 'default'}>{statusLabel}</Tag>
            {version > 0 ? <Text type="secondary" style={{ fontSize: 12 }}>v{version}</Text> : null}
          </Space>
          <Space wrap>
            <Dropdown
              menu={{
                items: [
                  { key: 'pi-docx', label: 'PI 形式发票（Word .docx）' },
                  { key: 'pi-xlsx', label: 'PI 形式发票（Excel .xlsx）' },
                ],
                onClick: ({ key }) => void handleExport('pi', key === 'pi-xlsx' ? 'xlsx' : 'docx'),
              }}
            >
              <Button icon={<DownloadOutlined />}>下载标准 PI</Button>
            </Dropdown>
            <Dropdown
              menu={{
                items: [
                  { key: 'bulk-docx', label: '大货单 / 销售确认书（Word .docx）' },
                  { key: 'bulk-xlsx', label: '大货单 / 销售确认书（Excel .xlsx）' },
                ],
                onClick: ({ key }) => void handleExport('bulk', key === 'bulk-xlsx' ? 'xlsx' : 'docx'),
              }}
            >
              <Button icon={<DownloadOutlined />}>下载标准大货单</Button>
            </Dropdown>
            <Button onClick={onClose}>关闭</Button>
            <Button loading={saving === 'draft'} disabled={status === 'pending_countersign'} onClick={() => void handleSaveDraft()}>
              保存草稿
            </Button>
            <Button type="primary" loading={saving === 'submit'} disabled={status === 'pending_countersign'} onClick={() => void handleSubmit()}>
              审核提交会签
            </Button>
          </Space>
        </div>
      }
    >
      {loading && Object.keys(f).length === 0 ? (
        <div style={{ padding: 40, textAlign: 'center' }}>
          <Spin />
        </div>
      ) : (
        <div>
          {agentNote ? (
            <div style={{ background: '#fafafa', border: '1px solid #f0f0f0', borderRadius: 6, padding: '8px 12px', marginBottom: 10 }}>
              <Text type="secondary" style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>
                {agentNote}
              </Text>
            </div>
          ) : null}
          <Tabs
            activeKey={activeTab}
            onChange={setActiveTab}
            items={[
              { key: 'pi', label: 'PI 基础与贸易条款', children: piBlocks },
              { key: 'items', label: `产品与装箱明细（${items.length}）`, children: itemsTab },
              { key: 'bulk', label: '大货单填写', children: bulkTab },
              { key: 'preview', label: '纸面预览与标准文档下载', children: previewTab },
            ]}
          />
          {Object.keys(f).length === 0 && !loading ? <Empty description="未加载到 PI 数据" /> : null}
        </div>
      )}
    </Modal>
  );
}

function defaultSummary(f: FormState): RenderResp['summary'] {
  const items = Array.isArray(f.items) ? f.items : [];
  let goods = 0;
  let cartons = 0;
  for (const it of items) {
    goods += round2((toNum(it.quantity) ?? 0) * (toNum(it.unitPrice) ?? 0));
    cartons += toNum(it.cartons) ?? 0;
  }
  const total = round2(goods + (toNum(f.freightAmount) ?? 0) + (toNum(f.insuranceAmount) ?? 0));
  return {
    goodsAmount: round2(goods),
    freightAmount: toNum(f.freightAmount) ?? 0,
    insuranceAmount: toNum(f.insuranceAmount) ?? 0,
    totalAmount: total,
    totalCartons: cartons,
    totalGrossWeight: 0,
    totalNetWeight: 0,
    totalVolumeCbm: 0,
    amountInWords: '',
  };
}

// 专业外贸报价单（Quotation）生成、纸面展示与下载工作台（M3-05「报价」行内「报价单」）。
// 参考外贸行业标准 Quotation 与 CRM/ERP（报价单 → 审批 → PI 同源延续）：
//   · 单据头（单号/日期/版本/有效期至/询盘参考）、买卖双方抬头与联系方式、原产国；
//   · Incoterms 2020 贸易术语与指定地点、装运港/目的港、运输/分批/转运/保险、运保费、付款条件、交期、MOQ、包装、认证、唛头；
//   · 多行明细（品名/型号/规格/HS/数量/单位/单价/金额）金额强制服务端勾稽 + 英文大写金额 + 收款银行资料 + 通用条款与双方签章；
//   · 屏幕纸面预览、Word(.docx)、Excel(.xlsx) 三处共用服务端同一 DocSheet；支持打印 / 另存 PDF；
//   · 纪律：15 要素同步回写沿用缺项禁提审；已批准不可覆盖、作废禁导出；未批准自动带 DRAFT 字样；客户目标价绝不预填单价；
//     成本/折扣/审批档位仅在「内部审批与核价参考」中文展示，绝不进入对外单据；说明全浅色文字（无蓝框 Alert）。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactElement } from 'react';
import { Button, Col, Descriptions, Divider, Empty, Input, InputNumber, Modal, Row, Select, Space, Spin, Table, Tabs, Tag, Typography, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { DownloadOutlined, PlusOutlined, PrinterOutlined } from '@ant-design/icons';
import { apiGet, apiPost } from '../../api.js';
import { errText } from './cells.js';

const { Text } = Typography;

interface LineItem {
  productName: string;
  model: string;
  hsCode: string;
  spec: string;
  quantity: number | null;
  unit: string;
  unitPrice: number | null;
  amount: number | null;
  remark: string;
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
  kind: string;
  title: string;
  subtitle: string;
  currency: string;
  blocks: DocBlock[];
}
interface Totals {
  goodsAmount: number;
  freightAmount: number;
  insuranceAmount: number;
  totalAmount: number;
  totalQuantity: number;
  itemCount: number;
}
interface NodeRow {
  id: number;
  kindLabel: string;
  handler: string;
  status: string;
  statusLabel: string;
  reason: string;
  decidedAt: string | null;
  slaDeadline: string | null;
}
interface RenderResp {
  sheet: DocSheet;
  totals: Totals;
  check: { ok: boolean; missing: string[] };
}
interface PreviewResp {
  quotationId: number;
  inquiryId: number | null;
  version: number;
  status: string;
  statusLabel: string;
  approvalTier: string;
  approvalTierLabel: string;
  productType: string;
  productTypeLabel: string;
  editable: boolean;
  sendable: boolean;
  pendingPricing: boolean;
  rejectReason: string;
  validUntil: string;
  isExpired: boolean;
  fields: FormState;
  sheet: DocSheet;
  totals: Totals;
  check: { ok: boolean; missing: string[] };
  discountRate: number | null;
  amountUsd: number | null;
  paymentRisk: string | null;
  nodes: NodeRow[];
  notes: string[];
  message?: string;
}
interface CostResp {
  pendingPricing?: boolean;
  cost?: Record<string, unknown>;
  detail?: string;
  note?: string;
}

const CURRENCY_OPTS = [
  { value: 'USD', label: '美元（USD）' },
  { value: 'EUR', label: '欧元（EUR）' },
  { value: 'CNY', label: '人民币（CNY）' },
  { value: 'GBP', label: '英镑（GBP）' },
  { value: 'JPY', label: '日元（JPY）' },
];
const INCOTERM_OPTS = [
  { value: 'EXW', label: 'EXW（工厂交货）' },
  { value: 'FCA', label: 'FCA（货交承运人）' },
  { value: 'FAS', label: 'FAS（船边交货）' },
  { value: 'FOB', label: 'FOB（船上交货）' },
  { value: 'CFR', label: 'CFR（成本加运费）' },
  { value: 'CIF', label: 'CIF（成本保险加运费）' },
  { value: 'CPT', label: 'CPT（运费付至）' },
  { value: 'CIP', label: 'CIP（运费保险付至）' },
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
  { value: 'By Sea', label: '海运（By Sea）' },
  { value: 'By Air', label: '空运（By Air）' },
  { value: 'By Rail', label: '铁路（By Rail）' },
  { value: 'By Express', label: '快递（By Express）' },
];
const YES_NO_OPTS = [
  { value: 'Allowed', label: '允许' },
  { value: 'Not Allowed', label: '不允许' },
];
const RISK_OPTS = [
  { value: 'low', label: '低风险' },
  { value: 'medium', label: '中风险' },
  { value: 'high', label: '高风险' },
  { value: 'extreme', label: '极高风险' },
];
const INSURANCE_BUYER = 'To be covered by buyer';
const INSURANCE_SELLER = 'To be covered by seller for 110% of invoice value against ICC(A) All Risks';
const COST_LABELS: Record<string, string> = {
  purchaseTaxedPrice: '采购含税价',
  rebateRate: '退税率',
  taxBase: '计税基数',
  freight: '运费成本',
  insurance: '保险成本',
  destTariff: '目的国关税',
  commission: '佣金',
  fxRate: '汇率',
  pendingPricing: '待核价状态',
  costPrice: '核算成本价',
  note: '说明',
};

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
function fmtTime(v: string | null): string {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function emptyItem(unit = 'pcs'): LineItem {
  return { productName: '', model: '', hsCode: '', spec: '', quantity: null, unit: unit || 'pcs', unitPrice: null, amount: null, remark: '' };
}

/** 纸面单据渲染：12 栏网格，与下载的 .docx / .xlsx 同一份 DocSheet 数据。 */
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

export interface QuotationStudioModalProps {
  open: boolean;
  quotationId: number | null;
  inquiryId: number | null;
  onClose: () => void;
  onDone?: () => void;
}

export function QuotationStudioModal({ open, quotationId, inquiryId, onClose, onDone }: QuotationStudioModalProps): ReactElement {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<'save' | 'submit' | null>(null);
  const [exporting, setExporting] = useState<'docx' | 'xlsx' | null>(null);
  const [f, setF] = useState<FormState>({});
  const [qid, setQid] = useState<number | null>(quotationId);
  const [sheet, setSheet] = useState<DocSheet | null>(null);
  const [check, setCheck] = useState<{ ok: boolean; missing: string[] } | null>(null);
  const [meta, setMeta] = useState<Omit<PreviewResp, 'fields' | 'sheet' | 'check'> | null>(null);
  const [activeTab, setActiveTab] = useState('preview');
  const [zoom, setZoom] = useState<number>(0.92);
  const [costInfo, setCostInfo] = useState<CostResp | null>(null);
  const seqRef = useRef(0);
  const loadedRef = useRef(false);

  const status = meta?.status ?? 'draft';
  const editable = meta?.editable ?? false;
  const isVoided = status === 'voided';

  const applyPreview = useCallback((p: PreviewResp) => {
    const clean: FormState = { ...p.fields };
    clean.discountRate = p.discountRate ?? 0;
    clean.paymentRisk = p.paymentRisk ?? 'low';
    clean.productType = p.productType ?? 'standard';
    clean.amountUsd = p.amountUsd ?? null;
    if (!Array.isArray(clean.items)) clean.items = [];
    setF(clean);
    setQid(Number(p.quotationId));
    setSheet(p.sheet ?? null);
    setCheck(p.check ?? null);
    const { fields: _fields, sheet: _sheet, check: _check, ...rest } = p;
    setMeta(rest);
  }, []);

  const loadCost = useCallback(async (targetQid: number | null) => {
    if (!targetQid) return;
    try {
      const c = await apiGet<CostResp>(`/quotation/${targetQid}/cost`);
      setCostInfo(c);
    } catch {
      setCostInfo(null);
    }
  }, []);

  const reload = useCallback(
    async (overrideQid?: number | null) => {
      const targetQid = overrideQid !== undefined ? overrideQid : quotationId;
      setLoading(true);
      try {
        const p = await apiGet<PreviewResp>('/quotation/doc-preview', targetQid ? { quotationId: targetQid } : { inquiryId: inquiryId ?? undefined });
        applyPreview(p);
        loadedRef.current = true;
        void loadCost(Number(p.quotationId));
      } catch (e) {
        message.error(errText(e), 6);
      } finally {
        setLoading(false);
      }
    },
    [quotationId, inquiryId, applyPreview, loadCost],
  );

  useEffect(() => {
    if (open) {
      loadedRef.current = false;
      setSheet(null);
      setCheck(null);
      setMeta(null);
      setCostInfo(null);
      setF({});
      setActiveTab('preview');
      void reload(quotationId);
    }
  }, [open, quotationId, inquiryId, reload]);

  // 表单变动防抖 300ms 调服务端纯函数渲染 DocSheet（与导出文件同源）
  useEffect(() => {
    if (!open || !loadedRef.current || Object.keys(f).length === 0) return;
    const t = setTimeout(() => {
      const mySeq = ++seqRef.current;
      apiPost<RenderResp>('/quotation/doc-render', { ...f, quotationId: qid })
        .then((r) => {
          if (mySeq === seqRef.current) {
            setSheet(r.sheet);
            setCheck(r.check);
          }
        })
        .catch(() => {
          // 预览渲染失败静默忽略，保存/导出时由服务端给出明确中文校验提示
        });
    }, 300);
    return () => clearTimeout(t);
  }, [f, open, qid]);

  const setVal = (k: string, v: unknown): void => setF((prev) => ({ ...prev, [k]: v }));

  const setIncoterm = (v: string): void => {
    setF((prev) => {
      const curIns = str(prev.insurance);
      const nextIns =
        curIns === '' || curIns === INSURANCE_BUYER || curIns === INSURANCE_SELLER
          ? v === 'CIF' || v === 'CIP'
            ? INSURANCE_SELLER
            : INSURANCE_BUYER
          : curIns;
      return { ...prev, incoterm: v, insurance: nextIns };
    });
  };

  const items: LineItem[] = Array.isArray(f.items) ? f.items : [];
  const localTotals = useMemo(() => {
    let goods = 0;
    let qty = 0;
    for (const it of items) {
      goods += round2((toNum(it.quantity) ?? 0) * (toNum(it.unitPrice) ?? 0));
      qty += toNum(it.quantity) ?? 0;
    }
    const fr = toNum(f.freightAmount) ?? 0;
    const ins = toNum(f.insuranceAmount) ?? 0;
    return { goods: round2(goods), total: round2(goods + fr + ins), qty: Number(qty.toFixed(3)) };
  }, [items, f.freightAmount, f.insuranceAmount]);

  const updateItem = (idx: number, patch: Partial<LineItem>): void => {
    setVal('items', items.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const payload = (): Record<string, unknown> => ({ ...f, quotationId: qid });

  const handleSave = async (submitAfter: boolean): Promise<void> => {
    if (!qid) return;
    setSaving(submitAfter ? 'submit' : 'save');
    try {
      const r = await apiPost<PreviewResp>('/quotation/doc-save', { ...payload(), submit: submitAfter });
      message.success(r.message ?? (submitAfter ? '报价单已保存并提交审批会签' : '报价单草稿已保存'), 6);
      loadedRef.current = true;
      applyPreview(r);
      void loadCost(Number(r.quotationId));
      onDone?.();
    } catch (e) {
      message.error(errText(e), 8);
    } finally {
      setSaving(null);
    }
  };

  const handleExport = async (format: 'docx' | 'xlsx'): Promise<void> => {
    if (!qid) {
      message.warning('报价单尚未加载完成');
      return;
    }
    if (isVoided) {
      message.warning('已作废（已取消）的报价单禁止导出');
      return;
    }
    setExporting(format);
    try {
      const r = await apiPost<{ filename: string; mime: string; dataBase64: string; message?: string }>('/quotation/doc-export', { ...payload(), format });
      downloadBase64(r.filename, r.mime, r.dataBase64);
      message.success(`${r.message ?? '报价单已下载'}：${r.filename}`, 6);
    } catch (e) {
      message.error(errText(e), 8);
    } finally {
      setExporting(null);
    }
  };

  const handlePrint = (): void => {
    const paper = document.getElementById('quot-studio-paper');
    if (!paper) {
      message.info('纸面尚未渲染完成，请稍候或切换到「纸面预览与下载」页签后重试');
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
      '<!doctype html><html><head><meta charset="utf-8"><title>外贸报价单 Quotation</title>' +
        '<style>@page{size:A4;margin:10mm;}body{margin:0;background:#fff;}#quot-studio-paper{width:100%!important;padding:0!important;box-shadow:none!important;transform:none!important;}</style>' +
        `</head><body>${paper.outerHTML}</body></html>`,
    );
    w.document.close();
    setTimeout(() => {
      w.focus();
      w.print();
    }, 350);
  };

  const dis = !editable;
  const txtFld = (key: string, label: string, opts?: { span?: number; type?: string; placeholder?: string; mark?: boolean; hint?: string }): ReactElement => (
    <Col xs={24} sm={12} lg={opts?.span ?? 8} key={key}>
      <div style={{ fontSize: 12, marginBottom: 4, color: opts?.mark ? '#cf1322' : '#595959' }}>
        {opts?.mark ? '＊' : ''}
        {label}
      </div>
      <Input
        type={opts?.type ?? 'text'}
        value={str(f[key])}
        disabled={dis}
        placeholder={opts?.placeholder}
        onChange={(e) => setVal(key, e.target.value)}
      />
      {opts?.hint ? <div style={{ fontSize: 11, color: '#8c8c8c', marginTop: 2 }}>{opts.hint}</div> : null}
    </Col>
  );

  const dateFld = (key: string, label: string, mark?: boolean): ReactElement => (
    <Col xs={24} sm={12} lg={8} key={key}>
      <div style={{ fontSize: 12, marginBottom: 4, color: mark ? '#cf1322' : '#595959' }}>
        {mark ? '＊' : ''}
        {label}
      </div>
      <Input type="date" style={{ width: '100%' }} value={str(f[key]).slice(0, 10)} disabled={dis} onChange={(e) => setVal(key, e.target.value)} />
    </Col>
  );

  const numFld = (key: string, label: string, opts?: { span?: number; precision?: number; min?: number; mark?: boolean; placeholder?: string }): ReactElement => (
    <Col xs={24} sm={12} lg={opts?.span ?? 8} key={key}>
      <div style={{ fontSize: 12, marginBottom: 4, color: opts?.mark ? '#cf1322' : '#595959' }}>
        {opts?.mark ? '＊' : ''}
        {label}
      </div>
      <InputNumber
        style={{ width: '100%' }}
        value={toNum(f[key])}
        precision={opts?.precision}
        min={opts?.min}
        disabled={dis}
        placeholder={opts?.placeholder}
        onChange={(v) => setVal(key, v)}
      />
    </Col>
  );

  const selFld = (key: string, label: string, options: { value: string; label: string }[], onSel?: (v: string) => void, mark?: boolean): ReactElement => (
    <Col xs={24} sm={12} lg={8} key={key}>
      <div style={{ fontSize: 12, marginBottom: 4, color: mark ? '#cf1322' : '#595959' }}>
        {mark ? '＊' : ''}
        {label}
      </div>
      <Select style={{ width: '100%' }} value={str(f[key]) || undefined} options={options} disabled={dis} placeholder="请选择" onChange={(v) => (onSel ? onSel(v) : setVal(key, v))} />
    </Col>
  );

  const areaFld = (key: string, label: string, span = 24, rows = 2, placeholder?: string, hint?: string): ReactElement => (
    <Col xs={24} lg={span} key={key}>
      <div style={{ fontSize: 12, marginBottom: 4, color: '#595959' }}>{label}</div>
      <Input.TextArea rows={rows} value={str(f[key])} disabled={dis} placeholder={placeholder} onChange={(e) => setVal(key, e.target.value)} />
      {hint ? <div style={{ fontSize: 11, color: '#8c8c8c', marginTop: 2 }}>{hint}</div> : null}
    </Col>
  );

  const itemCols: ColumnsType<LineItem> = [
    { title: '序号', width: 56, render: (_v, _r, idx) => idx + 1 },
    {
      title: '品名＊',
      width: 160,
      render: (_v, r, idx) => <Input size="small" value={r.productName} disabled={dis} placeholder="商品名称" onChange={(e) => updateItem(idx, { productName: e.target.value })} />,
    },
    { title: '型号', width: 112, render: (_v, r, idx) => <Input size="small" value={r.model} disabled={dis} onChange={(e) => updateItem(idx, { model: e.target.value })} /> },
    { title: '规格', width: 160, render: (_v, r, idx) => <Input size="small" value={r.spec} disabled={dis} onChange={(e) => updateItem(idx, { spec: e.target.value })} /> },
    { title: 'HS 编码', width: 108, render: (_v, r, idx) => <Input size="small" value={r.hsCode} disabled={dis} onChange={(e) => updateItem(idx, { hsCode: e.target.value })} /> },
    {
      title: '数量＊',
      width: 112,
      render: (_v, r, idx) => <InputNumber size="small" style={{ width: '100%' }} min={0} value={r.quantity} disabled={dis} onChange={(v) => updateItem(idx, { quantity: v })} />,
    },
    {
      title: '单位',
      width: 116,
      render: (_v, r, idx) => <Select size="small" style={{ width: '100%' }} value={r.unit || 'pcs'} options={UNIT_OPTS} disabled={dis} onChange={(v) => updateItem(idx, { unit: v })} />,
    },
    {
      title: '单价＊（不取目标价）',
      width: 148,
      render: (_v, r, idx) => (
        <InputNumber size="small" style={{ width: '100%' }} min={0} precision={4} value={r.unitPrice} disabled={dis} onChange={(v) => updateItem(idx, { unitPrice: v })} />
      ),
    },
    {
      title: `金额（${str(f.currency) || 'USD'}）`,
      width: 118,
      align: 'right',
      render: (_v, r) => fmtMoney(r.quantity != null && r.unitPrice != null ? round2(r.quantity * r.unitPrice) : null),
    },
    { title: '行备注（对外）', width: 130, render: (_v, r, idx) => <Input size="small" value={r.remark} disabled={dis} onChange={(e) => updateItem(idx, { remark: e.target.value })} /> },
    {
      title: '操作',
      width: 68,
      render: (_v, _r, idx) =>
        editable ? (
          <Button type="link" size="small" danger onClick={() => setVal('items', items.filter((_x, i) => i !== idx))}>
            删除
          </Button>
        ) : null,
    },
  ];

  const nodeCols: ColumnsType<NodeRow> = [
    { title: '审批环节', dataIndex: 'kindLabel', width: 110 },
    { title: '处理人 / 会签方', dataIndex: 'handler', width: 160 },
    {
      title: '状态',
      dataIndex: 'statusLabel',
      width: 130,
      render: (v: string, r) => <Tag color={r.status === 'approved' ? 'green' : r.status === 'rejected' ? 'red' : 'orange'}>{v}</Tag>,
    },
    { title: '处理时间', dataIndex: 'decidedAt', width: 150, render: (v: string | null) => fmtTime(v) },
    { title: '会签时限', dataIndex: 'slaDeadline', width: 150, render: (v: string | null) => fmtTime(v) },
    { title: '处理意见', dataIndex: 'reason', render: (v: string) => v || '—' },
  ];

  const headerTab = (
    <div>
      <Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 10 }}>
        单据头与买卖双方抬头：卖方资料默认记忆最近一份已填 PI 的抬头与收款银行（不虚构公司与银行），买方资料来自客户档案与联系人；带＊为导出标准报价单必填项。
      </Text>
      <Row gutter={[12, 10]}>
        {txtFld('quoteNo', '报价单号（Quotation No.）', { span: 8, mark: true })}
        {dateFld('quoteDate', '报价日期（Quotation Date）', true)}
        {selFld('currency', '报价币种', CURRENCY_OPTS, undefined, true)}
        {txtFld('originCountry', '原产国（Country of Origin）', { span: 8 })}
        {txtFld('inquiryRef', '询盘参考号（Your Inquiry Ref.）', { span: 16, placeholder: '询盘编号或客户询盘参考号' })}
        {numFld('validityDays', '报价有效期（天）', { span: 8, precision: 0, min: 1, mark: true })}
      </Row>
      <Divider orientation="left" plain style={{ fontSize: 12, color: '#8c8c8c' }}>
        卖方 / 出口方（SELLER / EXPORTER）
      </Divider>
      <Row gutter={[12, 10]}>
        {txtFld('sellerName', '卖方公司名称', { span: 12, mark: true })}
        {txtFld('sellerContact', '卖方联系人（Attn）', { span: 12 })}
        {txtFld('sellerAddress', '卖方地址', { span: 12 })}
        {txtFld('sellerTel', '卖方电话', { span: 6 })}
        {txtFld('sellerEmail', '卖方邮箱', { span: 6 })}
      </Row>
      <Divider orientation="left" plain style={{ fontSize: 12, color: '#8c8c8c' }}>
        买方 / 进口方（BUYER / IMPORTER）
      </Divider>
      <Row gutter={[12, 10]}>
        {txtFld('buyerName', '买方公司名称', { span: 12, mark: true })}
        {txtFld('buyerContact', '买方联系人（Attn）', { span: 12 })}
        {txtFld('buyerAddress', '买方地址', { span: 12 })}
        {txtFld('buyerTel', '买方电话', { span: 6 })}
        {txtFld('buyerEmail', '买方邮箱', { span: 6 })}
      </Row>
      <Divider orientation="left" plain style={{ fontSize: 12, color: '#8c8c8c' }}>
        贸易与装运条款（Incoterms 2020）
      </Divider>
      <Row gutter={[12, 10]}>
        {selFld('incoterm', '贸易术语（Incoterms 2020）', INCOTERM_OPTS, setIncoterm, true)}
        {txtFld('incotermPlace', '交货地点 / 指定港口', { span: 8, mark: true, placeholder: '如 Ningbo Port 或 Hamburg' })}
        {selFld('transportMode', '运输方式', TRANSPORT_OPTS)}
        {txtFld('portLoading', '装运港（Port of Loading）', { span: 8, placeholder: '如 Ningbo Port' })}
        {txtFld('portDestination', '目的港（Port of Destination）', { span: 8, placeholder: '如 Los Angeles' })}
        {selFld('partialShipment', '分批装运（Partial Shipment）', YES_NO_OPTS)}
        {selFld('transshipment', '转运（Transhipment）', YES_NO_OPTS)}
        {numFld('freightAmount', '运费金额（选填，计入总额）', { span: 8, precision: 2, min: 0 })}
        {numFld('insuranceAmount', '保险费金额（选填，计入总额）', { span: 8, precision: 2, min: 0 })}
        {txtFld('insurance', '保险条款（对外英文）', { span: 8, placeholder: 'CIF/CIP 默认卖方投 110% ICC(A)' })}
      </Row>
      <Divider orientation="left" plain style={{ fontSize: 12, color: '#8c8c8c' }}>
        支付、包装与交付
      </Divider>
      <Row gutter={[12, 10]}>
        {txtFld('paymentTerm', '付款条件（Payment Terms）', { span: 24, mark: true, placeholder: '如 30% T/T deposit, 70% against B/L copy（30% 电汇定金，见提单副本付尾款）' })}
        {txtFld('leadTime', '交期（Time of Delivery）', { span: 12, mark: true, placeholder: '如 25 days after deposit（定金到账后 25 天）' })}
        {numFld('moq', '起订量（MOQ，无特殊填 0）', { span: 12, precision: 0, min: 0, mark: true })}
        {txtFld('packing', '包装方式（Packing）', { span: 12, mark: true, placeholder: '如 Export carton + pallet（出口纸箱加托盘）' })}
        {txtFld('certRequirement', '认证要求（无特殊填「无特殊要求」）', { span: 12, mark: true, placeholder: '如 CE, RoHS 或 无特殊要求' })}
        {txtFld('shippingMark', '唛头（Shipping Marks）', { span: 8, placeholder: '缺省 N/M（无唛）' })}
      </Row>
      {areaFld('remark', '对外补充备注（英文或中英文，客户可见，勿写成本/底价）', 24, 2, '如：Free samples are available upon request; charges of freight for samples to be borne by buyer.')}
      <div style={{ fontSize: 11, color: '#8c8c8c', marginTop: 6 }}>
        收款银行资料（Beneficiary Bank Details，全部留空则纸面不显示银行区块）
      </div>
      <Row gutter={[12, 10]} style={{ marginTop: 8 }}>
        {txtFld('bankBeneficiary', '收款人名称（Beneficiary）', { span: 12 })}
        {txtFld('bankName', '开户银行名称（Bank Name）', { span: 12 })}
        {txtFld('bankAccount', '银行账号（Account No.）', { span: 8 })}
        {txtFld('bankSwift', 'SWIFT 代码', { span: 8 })}
        {txtFld('bankAddress', '银行地址（Bank Address）', { span: 8 })}
      </Row>
    </div>
  );

  const itemsTab = (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
        <Text type="secondary" style={{ fontSize: 12 }}>
          多行报价明细：每行金额 = 数量 × 单价（保留 2 位小数）；保存时首行明细与合计数量同步回报价 15 项必填要素。带＊为导出必填，单价绝不预填客户目标价。
        </Text>
        {editable ? (
          <Button size="small" icon={<PlusOutlined />} onClick={() => setVal('items', [...items, emptyItem(items[0]?.unit || 'pcs')])}>
            添加明细行
          </Button>
        ) : null}
      </div>
      <Table<LineItem> size="small" rowKey={(_r, i) => String(i)} columns={itemCols} dataSource={items} pagination={false} scroll={{ x: 1440 }} locale={{ emptyText: '暂无明细行，请点击右上角「添加明细行」' }} />
      <div style={{ marginTop: 12, background: '#fafafa', border: '1px solid #f0f0f0', borderRadius: 6, padding: '10px 14px' }}>
        <Space size={24} wrap>
          <Text type="secondary">总数量：{fmtMoney(localTotals.qty)}</Text>
          <Text type="secondary">货物小计：{str(f.currency) || 'USD'} {fmtMoney(localTotals.goods)}</Text>
          <Text type="secondary">运费：{fmtMoney(toNum(f.freightAmount))}</Text>
          <Text type="secondary">保险费：{fmtMoney(toNum(f.insuranceAmount))}</Text>
          <Text strong>报价总额（{str(f.currency) || 'USD'}）：{fmtMoney(localTotals.total)}</Text>
        </Space>
      </div>
    </div>
  );

  const internalTab = (
    <div>
      <Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 10 }}>
        以下为内部审批与核价参考信息（含审批档位、折扣率、成本快照与审批轨迹），仅供内部核价与会签参考，绝不会写入对外报价单纸面或导出文件。
      </Text>
      <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 3 }} bordered style={{ marginBottom: 14 }}>
        <Descriptions.Item label="报价单状态">{meta?.statusLabel ?? status}</Descriptions.Item>
        <Descriptions.Item label="审批档位">{meta?.approvalTierLabel ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="当前产品类型">{meta?.productTypeLabel ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="有效期至">
          {meta?.validUntil || '—'}
          {meta?.isExpired ? <Tag color="red" style={{ marginLeft: 6 }}>已过有效期</Tag> : null}
        </Descriptions.Item>
        <Descriptions.Item label="库内美元金额（USD）">{meta?.amountUsd != null ? fmtMoney(meta.amountUsd) : '—'}</Descriptions.Item>
        <Descriptions.Item label="是否允许自动外发">{meta?.sendable ? '可自动发送（税则与成本均已放行）' : '需人工确认（未批准 / 待核价 / 含税术语降级）'}</Descriptions.Item>
      </Descriptions>
      {status === 'rejected' && meta?.rejectReason ? (
        <div style={{ background: '#fff1f0', border: '1px solid #ffccc7', borderRadius: 6, padding: '8px 12px', marginBottom: 12, fontSize: 12, color: '#cf1322' }}>
          最近驳回理由：{meta.rejectReason}（修改保存后重新提交会签将清除旧审批节点并重新计档）
        </div>
      ) : null}
      <Divider orientation="left" plain style={{ fontSize: 12, color: '#8c8c8c' }}>
        判档参数（随「保存并提交会签」生效：折扣 ≤5% 自决、5–10% 主管、&gt;10% 或金额 ≥ USD 50,000 或高/极高付款风险升经理/总经理；含税 DAP/DPU/DDP 自动升档）
      </Divider>
      <Row gutter={[12, 10]}>
        <Col xs={24} sm={12} lg={8}>
          <div style={{ fontSize: 12, marginBottom: 4, color: '#595959' }}>折扣率（0–1，如 0.05 表示 5%）</div>
          <InputNumber style={{ width: '100%' }} min={0} max={1} step={0.01} precision={4} value={toNum(f.discountRate) ?? 0} disabled={dis} onChange={(v) => setVal('discountRate', v ?? 0)} />
        </Col>
        <Col xs={24} sm={12} lg={8}>
          <div style={{ fontSize: 12, marginBottom: 4, color: '#595959' }}>客户付款风险</div>
          <Select style={{ width: '100%' }} value={str(f.paymentRisk) || 'low'} options={RISK_OPTS} disabled={dis} onChange={(v) => setVal('paymentRisk', v)} />
        </Col>
        <Col xs={24} sm={12} lg={8}>
          <div style={{ fontSize: 12, marginBottom: 4, color: '#595959' }}>产品类型（决定会签职能）</div>
          <Select
            style={{ width: '100%' }}
            value={str(f.productType) || 'standard'}
            disabled={dis}
            options={[
              { value: 'standard', label: '标准品（仅财务会签）' },
              { value: 'non_standard', label: '非标定制（财务 + 产品会签）' },
            ]}
            onChange={(v) => setVal('productType', v)}
          />
        </Col>
        <Col xs={24} sm={12} lg={8}>
          <div style={{ fontSize: 12, marginBottom: 4, color: '#595959' }}>非美元报价时指定折算美元金额（USD，供判档）</div>
          <InputNumber style={{ width: '100%' }} min={0} precision={2} value={toNum(f.amountUsd)} disabled={dis || str(f.currency || 'USD') === 'USD'} onChange={(v) => setVal('amountUsd', v)} />
        </Col>
      </Row>
      <Divider orientation="left" plain style={{ fontSize: 12, color: '#8c8c8c' }}>
        成本链快照（按角色 scope 脱敏）
      </Divider>
      {costInfo?.detail === 'redacted' ? (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {costInfo.note ?? '成本明细按权限脱敏，仅销售主管及以上可见'}
        </Text>
      ) : costInfo?.cost && Object.keys(costInfo.cost).length > 0 ? (
        <div style={{ background: '#fafafa', border: '1px solid #f0f0f0', borderRadius: 6, padding: '8px 12px', fontSize: 12, display: 'flex', flexWrap: 'wrap', gap: '6px 20px' }}>
          {Object.entries(costInfo.cost).map(([k, v]) => (
            <span key={k}>
              <Text type="secondary">{COST_LABELS[k] ?? k}：</Text>
              <span>{v == null ? '—' : typeof v === 'number' ? String(v) : String(v)}</span>
            </span>
          ))}
          {costInfo.pendingPricing ? <Tag color="orange">待核价（缺成本项禁出核价数字）</Tag> : null}
        </div>
      ) : (
        <Text type="secondary" style={{ fontSize: 12 }}>
          暂无成本链快照（未录入成本明细，当前为待核价状态）
        </Text>
      )}
      <Divider orientation="left" plain style={{ fontSize: 12, color: '#8c8c8c' }}>
        审批与会签轨迹（共 {(meta?.nodes ?? []).length} 条）
      </Divider>
      <Table<NodeRow> size="small" rowKey="id" columns={nodeCols} dataSource={meta?.nodes ?? []} pagination={false} locale={{ emptyText: '尚未生成审批节点（草稿未提审）' }} />
    </div>
  );

  const downloadButtons = (
    <Space wrap>
      <Button type="primary" icon={<DownloadOutlined />} loading={exporting === 'docx'} disabled={isVoided} onClick={() => void handleExport('docx')}>
        下载报价单 Word (.docx)
      </Button>
      <Button icon={<DownloadOutlined />} loading={exporting === 'xlsx'} disabled={isVoided} onClick={() => void handleExport('xlsx')}>
        下载报价单 Excel (.xlsx)
      </Button>
      <Button icon={<PrinterOutlined />} disabled={isVoided} onClick={handlePrint}>
        打印 / 另存 PDF
      </Button>
    </Space>
  );

  const previewTab = (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
        <Space wrap>{downloadButtons}</Space>
        <Space wrap>
          <Button onClick={() => setZoom(0.92)}>适合宽度</Button>
          <Button onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.1) * 100) / 100))}>缩小</Button>
          <Text type="secondary">{Math.round(zoom * 100)}%</Text>
          <Button onClick={() => setZoom((z) => Math.min(1.6, Math.round((z + 0.1) * 100) / 100))}>放大</Button>
        </Space>
      </div>
      <div style={{ fontSize: 12, marginBottom: 10, color: check && !check.ok ? '#ad6800' : '#8c8c8c' }}>
        {isVoided
          ? '本报价单已作废，仅供查看历史纸面，禁止导出对外文件。'
          : check && !check.ok
            ? `当前为标准报价单预览；导出正式文档前需补齐：${check.missing.join('、')}。`
            : editable
              ? '单据要素与金额勾稽校验通过：可直接下载当前表单内容（未批准自动带 DRAFT 字样），建议下载前先点击底部「保存单据资料」。'
              : '单据内容已锁定（非草稿 / 驳回状态），导出文件严格取库内已存内容；未批准状态仍自动带 DRAFT 字样。'}
      </div>
      <div style={{ background: '#e5e7eb', padding: '20px 12px', overflow: 'auto', maxHeight: '60vh', borderRadius: 6, display: 'flex', justifyContent: 'center' }}>
        {sheet ? (
          <div style={{ transform: `scale(${zoom})`, transformOrigin: 'top center', marginBottom: -(sheet.blocks.length * 40 * (1 - zoom)) / 2 }}>
            <PaperSheet sheet={sheet} paperId="quot-studio-paper" />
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
      centered
      title={`专业外贸报价单工作台${qid ? `（报价单 #${qid}，版本 V${meta?.version ?? 1}）` : ''}`}
      width="96vw"
      style={{ maxWidth: 1560 }}
      onCancel={onClose}
      destroyOnClose={false}
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 8 } }}
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <Space wrap>
            <Tag color={status === 'approved' ? 'green' : status === 'pending_review' ? 'orange' : status === 'rejected' ? 'red' : 'default'}>{meta?.statusLabel ?? '加载中'}</Tag>
            <Text type="secondary" style={{ fontSize: 12 }}>
              币种 {str(f.currency) || 'USD'} · 单据总额 {fmtMoney(localTotals.total)}
            </Text>
          </Space>
          <Space wrap>
            <Button type="primary" ghost icon={<DownloadOutlined />} loading={exporting === 'docx'} disabled={isVoided} onClick={() => void handleExport('docx')}>
              下载 Word
            </Button>
            <Button icon={<DownloadOutlined />} loading={exporting === 'xlsx'} disabled={isVoided} onClick={() => void handleExport('xlsx')}>
              下载 Excel
            </Button>
            <Button onClick={onClose}>关闭</Button>
            {editable ? (
              <>
                <Button loading={saving === 'save'} onClick={() => void handleSave(false)}>
                  保存单据资料
                </Button>
                <Button type="primary" loading={saving === 'submit'} onClick={() => void handleSave(true)}>
                  保存并提交审批会签
                </Button>
              </>
            ) : null}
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
          {meta?.notes?.length ? (
            <div style={{ background: '#fafafa', border: '1px solid #f0f0f0', borderRadius: 6, padding: '8px 12px', marginBottom: 10 }}>
              <Text type="secondary" style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>
                {meta.notes.join('\n')}
              </Text>
            </div>
          ) : null}
          <Tabs
            activeKey={activeTab}
            onChange={setActiveTab}
            items={[
              { key: 'preview', label: '纸面预览与下载', children: previewTab, forceRender: true },
              { key: 'header', label: '报价抬头与商务条款', children: headerTab },
              { key: 'items', label: `报价明细（${items.length}）`, children: itemsTab },
              { key: 'internal', label: '内部审批与核价参考', children: internalTab },
            ]}
          />
          {Object.keys(f).length === 0 && !loading ? <Empty description="未加载到报价单数据" /> : null}
        </div>
      )}
    </Modal>
  );
}

// 专业报价单领域模型单测：字段规整、多行金额勾稽、15 要素同步、内外信息隔离、Word/Excel 导出包结构。
import { describe, expect, it } from 'vitest';
import { checkElementsComplete } from './elements.js';
import {
  buildQuotationProSheet,
  checkQuotationProExport,
  computeQuotationProTotals,
  normalizeQuotationProFields,
  quotationProToElements,
} from './quote-pro.js';
import { readZipEntries, renderOfficeDoc } from '../won/pi-office.js';

const SAMPLE: Record<string, unknown> = {
  quoteNo: 'QUO-20261224-0042',
  quoteDate: '2026-12-24',
  version: 2,
  currency: 'USD',
  sellerName: 'Ningbo Example Glass Co., Ltd.',
  sellerAddress: 'No.88 Beilun Road, Ningbo, China',
  sellerContact: '张三',
  sellerTel: '+86-574-88000000',
  sellerEmail: 'export@example.com',
  buyerName: 'Pacific Home Inc.',
  buyerAddress: '1200 Harbor Ave, Los Angeles, CA',
  buyerContact: 'Mike Lee',
  buyerTel: '+1-310-555-0100',
  buyerEmail: 'mike@pacific.example',
  incoterm: 'FOB',
  incotermPlace: 'Ningbo',
  portLoading: 'Ningbo Port',
  portDestination: 'Los Angeles',
  paymentTerm: '30% T/T deposit, 70% against B/L copy',
  leadTime: '25 days after deposit',
  validityDays: 30,
  moq: 1000,
  packing: 'Export carton + pallet',
  certRequirement: 'CE, RoHS',
  items: [
    { productName: '玻璃香水瓶', model: 'PB-100', hsCode: '701090', spec: '100ml 透明玻璃配喷雾泵', quantity: 5000, unit: 'pcs', unitPrice: 1.85 },
    { productName: '玻璃香水瓶', model: 'PB-50', hsCode: '701090', spec: '50ml 透明玻璃', quantity: 2000, unit: 'pcs', unitPrice: 1.4, remark: '配黑色外盖' },
  ],
};

function allSheetText(sheet: ReturnType<typeof buildQuotationProSheet>): string {
  return sheet.blocks
    .map((b) => {
      if (b.kind === 'para') return b.text;
      if (b.kind === 'table') return b.rows.flatMap((r) => r.cells.map((cell) => cell.text)).join(' ');
      return '';
    })
    .join('\n');
}

describe('专业报价单 quote-pro', () => {
  it('明细金额与总额按数量×单价强制勾稽并计入可选运保费', () => {
    const f = normalizeQuotationProFields(SAMPLE);
    expect(f.items[0]?.amount).toBe(9250);
    expect(f.items[1]?.amount).toBe(2800);
    const t = computeQuotationProTotals(f.items, 600, 80);
    expect(t.goodsAmount).toBe(12050);
    expect(t.totalAmount).toBe(12730);
    expect(t.totalQuantity).toBe(7000);
  });

  it('首行与总额同步回 15 项必填要素且通过既有缺项硬门', () => {
    const f = normalizeQuotationProFields(SAMPLE);
    const el = quotationProToElements(f, { dest_country: 'US' });
    expect(checkElementsComplete(el).ok).toBe(true);
    expect(el.product_name).toBe('玻璃香水瓶');
    expect(el.model).toBe('PB-100');
    expect(el.hs_code).toBe('701090');
    expect(el.spec).toBe('100ml 透明玻璃配喷雾泵');
    expect(el.quantity).toBe(7000);
    expect(el.unit_price).toBe(1.85);
    expect(el.dest_country).toBe('US');
  });

  it('缺项与非法价格给出中文门禁提示，绝不把客户目标价当单价', () => {
    const f = normalizeQuotationProFields({ ...SAMPLE, items: [{ productName: '香水瓶', quantity: 100, unitPrice: 0 }], paymentTerm: '' });
    const chk = checkQuotationProExport(f);
    expect(chk.ok).toBe(false);
    expect(chk.missing).toContain('付款条件');
    expect(chk.missing.some((m) => m.includes('单价'))).toBe(true);
  });

  it('纸面视图含买卖双方/大写金额/银行/签章；未批准带 DRAFT 标注，内部字段绝不外泄', () => {
    const raw = { ...SAMPLE, target_price_usd: 0.5, costPrice: 0.8, paymentRisk: 'high', discountRate: 0.15, amountUsd: 12000 };
    const f = normalizeQuotationProFields(raw);
    const fWithBank = { ...f, bankName: 'Bank of China, Ningbo Branch', bankAccount: '1234567890', bankSwift: 'BKCHCNBJ300A' };
    const draftSheet = buildQuotationProSheet(fWithBank, { status: 'pending_review' });
    const draftText = allSheetText(draftSheet);
    expect(draftSheet.kind).toBe('quotation');
    expect(draftText).toContain('DRAFT — FOR REVIEW ONLY');
    expect(draftText).toContain('QUO-20261224-0042');
    expect(draftText).toContain('Ningbo Example Glass Co., Ltd.');
    expect(draftText).toContain('Pacific Home Inc.');
    expect(draftText).toContain('SAY US DOLLARS TWELVE THOUSAND');
    expect(draftText).toContain('Bank of China, Ningbo Branch');
    expect(draftText).toContain('FOR THE SELLER');
    expect(draftText).not.toContain('target_price');
    expect(draftText).not.toContain('0.5');
    expect(draftText).not.toContain('0.8');
    expect(draftText).not.toContain('paymentRisk');
    expect(draftText).not.toContain('15%');

    const approvedSheet = buildQuotationProSheet(fWithBank, { status: 'approved' });
    expect(allSheetText(approvedSheet)).not.toContain('DRAFT');
    // 每一行 span 总和必须等于 12 栏网格，保证 Word/Excel 表格不错位
    for (const b of approvedSheet.blocks) {
      if (b.kind === 'table') for (const r of b.rows) expect(r.cells.reduce((s, x) => s + x.span, 0)).toBe(12);
    }
  });

  it('同一 DocSheet 可导出标准 .docx 与 .xlsx（含工作表名 Quotation）', () => {
    const f = normalizeQuotationProFields(SAMPLE);
    const sheet = buildQuotationProSheet(f, { status: 'approved' });
    const docx = renderOfficeDoc(sheet, 'docx');
    expect(docx.ext).toBe('docx');
    const docxEntries = readZipEntries(docx.bytes);
    expect(docxEntries.has('word/document.xml')).toBe(true);
    const docXml = new TextDecoder().decode(docxEntries.get('word/document.xml'));
    expect(docXml).toContain('QUOTATION');

    const xlsx = renderOfficeDoc(sheet, 'xlsx');
    expect(xlsx.ext).toBe('xlsx');
    const xlsxEntries = readZipEntries(xlsx.bytes);
    expect(new TextDecoder().decode(xlsxEntries.get('xl/workbook.xml'))).toContain('name="Quotation"');
  });
});

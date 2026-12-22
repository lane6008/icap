import { describe, expect, it } from 'vitest';
import {
  amountInWords,
  buildBulkProSheet,
  buildPiProDraft,
  buildPiProSheet,
  checkBulkProExport,
  checkPiProSubmit,
  computePiProTotals,
  normalizePiProFields,
} from './pi-pro.js';
import { readZipEntries, renderDocx, renderXlsx } from './pi-office.js';

const baseRaw: Record<string, unknown> = {
  piNo: 'PI-20261222-5979',
  piDate: '2026-12-22',
  sellerName: 'Ningbo ICAP Packaging Co., Ltd.',
  sellerAddress: 'No. 88 Industry Ave, Ningbo, China',
  buyerName: 'Muster GmbH',
  buyerAddress: 'Hamburg, Germany',
  currency: 'USD',
  incoterm: 'FOB',
  incotermPlace: 'Ningbo, China',
  portLoading: 'Ningbo, China',
  portDestination: 'Hamburg, Germany',
  paymentTerm: 'T/T 30% deposit, 70% against B/L copy',
  leadTime: '30 days after deposit',
  validityDays: 30,
  packing: 'Standard export carton',
  paymentDueDate: '2027-01-06',
  items: [
    { productName: 'Glass Perfume Bottle 50ml', modelSpec: 'FOA-50', quantity: 20000, unit: 'pcs', unitPrice: 0.66, cartons: 40, grossWeight: 800, netWeight: 720, volumeCbm: 12.5 },
    { productName: 'Plastic Cap', modelSpec: 'CAP-50', quantity: 20000, unit: 'pcs', unitPrice: 0.12, cartons: 20, grossWeight: 300, netWeight: 260, volumeCbm: 6.4 },
  ],
  bulkNo: 'SC-20261222-5979',
  bulkDate: '2026-12-22',
  deliveryDate: '2027-01-22',
  factoryName: 'Ningbo ICAP Factory',
};

describe('专业 PI / 大货单模型与勾稽', () => {
  it('明细行金额、总额（含运费保险）与包装汇总正确计算', () => {
    const f = normalizePiProFields({ ...baseRaw, freightAmount: 500, insuranceAmount: 80, totalAmount: 999999 });
    expect(f.items[0]!.amount).toBe(13200);
    expect(f.items[1]!.amount).toBe(2400);
    const totals = computePiProTotals(f.items, f.freightAmount, f.insuranceAmount);
    expect(totals.goodsAmount).toBe(15600);
    expect(totals.totalAmount).toBe(16180); // 不信任前端传入的 999999，强制按明细+运费+保险勾稽
    expect(f.totalAmount).toBe(16180);
    expect(totals.totalQuantity).toBe(40000);
    expect(totals.totalCartons).toBe(60);
    expect(totals.totalGrossWeight).toBe(1100);
    expect(totals.totalVolumeCbm).toBe(18.9);
    expect(f.productName).toBe('Glass Perfume Bottle 50ml'); // 首行镜像兼容旧字段
  });

  it('提交门禁：多行明细缺项给出行号中文提示；金额勾稽一致后放行', () => {
    const bad = normalizePiProFields({ ...baseRaw, items: [{ productName: 'A', quantity: 0, unitPrice: 1 }, { productName: '', quantity: 5, unitPrice: 2 }] });
    const chk = checkPiProSubmit(bad);
    expect(chk.ok).toBe(false);
    expect(chk.missing.join('、')).toContain('第1行明细数量');
    expect(chk.missing.join('、')).toContain('第2行明细品名');

    const ok = normalizePiProFields(baseRaw);
    expect(checkPiProSubmit(ok).ok).toBe(true);
  });

  it('向后兼容：只传旧平铺字段（无 items）时自动合成单行明细', () => {
    const f = normalizePiProFields({ productName: '乳液瓶', modelSpec: '30ml', quantity: 3000, unit: 'pcs', unitPrice: 1.25, totalAmount: 3750 });
    expect(f.items).toHaveLength(1);
    expect(f.items[0]!.quantity).toBe(3000);
    expect(checkPiProSubmit(f).ok).toBe(false); // 其他头部必填（piNo/sellerName 等）仍校验
    expect(checkPiProSubmit(f).missing.join('、')).not.toContain('品名');
  });

  it('大货单门禁：缺大货单号或交期/生产周期时给出中文缺项', () => {
    const f = normalizePiProFields({ ...baseRaw, bulkNo: '', deliveryDate: '', productionDays: null });
    const b = checkBulkProExport(f);
    expect(b.ok).toBe(false);
    expect(b.missing).toContain('大货单编号');
    expect(b.missing.some((m) => m.includes('大货交货日期或生产周期'))).toBe(true);
  });

  it('Agent 初稿：自动带报价要素、贸易保险默认、大货周期与交期，不拿目标价当单价', () => {
    const r = buildPiProDraft({
      inquiryId: 5979,
      today: '2026-12-22',
      inquiryElements: { product: '玻璃香水瓶', qty: 20000, target_price_usd: 0.1 },
      quoteElements: { product_name: '玻璃香水瓶', quantity: 20000, unit_price: 0.66, hs_code: '70109090', incoterm: 'CIF', incoterm_place: 'Hamburg', lead_time_days: 35, payment_term: 'T/T' },
      quoteCurrency: 'USD',
      companyName: 'Muster GmbH',
    });
    expect(r.fields.items[0]!.unitPrice).toBe(0.66);
    expect(r.fields.items[0]!.hsCode).toBe('70109090');
    expect(r.fields.insurance).toContain('seller');
    expect(r.fields.productionDays).toBe(35);
    expect(r.fields.deliveryDate).toBe('2027-01-26');
    expect(r.fields.bulkNo).toBe('SC-20261222-5979');
  });

  it('英文大写金额：常规金额、含美分、零金额与进位边界', () => {
    expect(amountInWords(13200, 'USD')).toBe('SAY US DOLLARS THIRTEEN THOUSAND TWO HUNDRED ONLY');
    expect(amountInWords(16830.67, 'USD')).toBe('SAY US DOLLARS SIXTEEN THOUSAND EIGHT HUNDRED THIRTY AND CENTS SIXTY-SEVEN ONLY');
    expect(amountInWords(0, 'USD')).toBe('SAY US DOLLARS ZERO ONLY');
    expect(amountInWords(9.999, 'USD')).toBe('SAY US DOLLARS TEN ONLY');
  });
});

describe('DocSheet 视图与 docx / xlsx 生成器', () => {
  const fields = normalizePiProFields(baseRaw);

  it('DocSheet 所有表格行严格满足 12 栏网格且 PI 与大货单共用同一明细', () => {
    for (const sheet of [buildPiProSheet(fields), buildBulkProSheet(fields)]) {
      expect(sheet.blocks.length).toBeGreaterThan(5);
      for (const b of sheet.blocks) {
        if (b.kind !== 'table') continue;
        for (const r of b.rows) {
          expect(r.cells.reduce((s, cell) => s + cell.span, 0)).toBe(12);
        }
      }
    }
  });

  it('docx：合法 ZIP 包、包含全部 OOXML 必需部件且正文含标题/大写金额/双方信息', () => {
    const bytes = renderDocx(buildPiProSheet(fields));
    const zip = readZipEntries(bytes);
    expect(zip.size).toBe(5);
    const doc = new TextDecoder().decode(zip.get('word/document.xml')!);
    expect(doc).toContain('PROFORMA INVOICE');
    expect(doc).toContain('Muster GmbH');
    expect(doc).toContain('SAY US DOLLARS');
    expect(doc).toContain('Glass Perfume Bottle 50ml');
    expect(doc).not.toContain('NaN');
  });

  it('xlsx：合法 ZIP 包、worksheet 含合并单元格/数值单元格/内联字符串且 XML 标签配对', () => {
    for (const sheet of [buildPiProSheet(fields), buildBulkProSheet(fields)]) {
      const bytes = renderXlsx(sheet);
      const zip = readZipEntries(bytes);
      expect(zip.size).toBe(6);
      const xml = new TextDecoder().decode(zip.get('xl/worksheets/sheet1.xml')!);
      const styles = new TextDecoder().decode(zip.get('xl/styles.xml')!);
      expect(xml).toContain('<mergeCells count=');
      expect(xml).toContain('t="inlineStr"');
      expect(xml).toContain('<v>13200</v>');
      expect(xml).toContain('orientation="landscape"');
      expect(styles).toContain('numFmts');
      expect(xml).toContain('</worksheet>');
    }
  });
});

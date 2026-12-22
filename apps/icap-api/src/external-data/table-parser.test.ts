import { describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { buildZipStore } from '@icap/domain';
import { ExternalFileParseError, parseExternalFile } from './table-parser.js';

function b64(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64');
}

/** 构造 DEFLATE 压缩 ZIP（模拟真实 Excel 保存的 .xlsx）。 */
function buildZipDeflate(entries: { name: string; content: string }[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const raw = Buffer.from(e.content, 'utf8');
    const comp = deflateRawSync(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(8, 8); // DEFLATE
    lh.writeUInt32LE(0, 14); // 解析器按数据描述符/解压内容读取，不校验 CRC，测试置 0
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    localParts.push(lh, nameBuf, comp);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cd, eocd]);
}

describe('外部资料文件解析 parseExternalFile', () => {
  it('CSV：BOM / 逗号引号 / 换行 / 前导零保留 / 数值列转数字', () => {
    const csv = '\uFEFF月份,地区,销售额,备注,邮编\r\n2026-10,欧洲,12500,"含""重点""客户",01234\r\n2026-11,北美,9800,平稳,10086\r\n';
    const r = parseExternalFile({ name: '外贸行业月度.csv', mime: 'text/csv', data: b64(csv) });
    expect(r.dataKind).toBe('table');
    expect(r.headers).toEqual(['月份', '地区', '销售额', '备注', '邮编']);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toEqual({ 月份: '2026-10', 地区: '欧洲', 销售额: 12500, 备注: '含"重点"客户', 邮编: '01234' });
  });

  it('XLSX（DEFLATE 真实压缩 + sharedStrings + 多类型单元格）解析成功', () => {
    const ss = `<?xml version="1.0"?><sst><si><t>国家</t></si><si><t>采购量</t></si><si><t>德国</t></si></sst>`;
    const sheet = `<?xml version="1.0"?><worksheet><sheetData>
      <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>占比</t></is></c></row>
      <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>3500</v></c><c r="C2"><v>0.25</v></c></row>
      <row r="3"></row>
    </sheetData></worksheet>`;
    const wb = `<?xml version="1.0"?><workbook><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`;
    const rels = `<?xml version="1.0"?><Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/></Relationships>`;
    const zip = buildZipDeflate([
      { name: 'xl/workbook.xml', content: wb },
      { name: 'xl/_rels/workbook.xml.rels', content: rels },
      { name: 'xl/sharedStrings.xml', content: ss },
      { name: 'xl/worksheets/sheet1.xml', content: sheet },
    ]);
    const r = parseExternalFile({
      name: '海关进口统计.xlsx',
      mime: 'application/octet-stream',
      data: zip.toString('base64'),
    });
    expect(r.dataKind).toBe('table');
    expect(r.fileMime).toContain('spreadsheetml');
    expect(r.headers).toEqual(['国家', '采购量', '占比']);
    expect(r.rows).toEqual([{ 国家: '德国', 采购量: 3500, 占比: 0.25 }]);
  });

  it('XLSX（STORE 打包 inlineStr）解析成功', () => {
    const sheet = `<?xml version="1.0"?><worksheet><sheetData>
      <row r="1"><c r="A1" t="inlineStr"><is><t>渠道</t></is></c><c r="B1" t="inlineStr"><is><t>投放费用</t></is></c></row>
      <row r="2"><c r="A2" t="inlineStr"><is><t>展会</t></is></c><c r="B2"><v>12000</v></c></row>
    </sheetData></worksheet>`;
    const zip = buildZipStore([{ name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheet, 'utf8') }]);
    const r = parseExternalFile({ name: '渠道费用.xlsx', data: Buffer.from(zip).toString('base64') });
    expect(r.headers).toEqual(['渠道', '投放费用']);
    expect(r.rows[0]?.['投放费用']).toBe(12000);
  });

  it('PDF 归为文档资料归档，不解析行列', () => {
    const pdf = Buffer.from('%PDF-1.4\nhello external report\n%%EOF\n', 'utf8');
    const r = parseExternalFile({ name: '行业白皮书.pdf', mime: 'application/pdf', data: pdf.toString('base64') });
    expect(r.dataKind).toBe('document');
    expect(r.rows).toEqual([]);
    expect(r.headers).toEqual([]);
    expect(r.fileSize).toBe(pdf.length);
  });

  it('拒绝 .xls 旧格式、伪装 .xlsx 的 OLE 文件、空表头与不支持扩展名', () => {
    expect(() => parseExternalFile({ name: '旧表.xls', data: b64('abc') })).toThrow(ExternalFileParseError);
    const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 1, 2, 3]);
    expect(() => parseExternalFile({ name: '伪装.xlsx', data: ole.toString('base64') })).toThrow('另存为 .xlsx');
    expect(() => parseExternalFile({ name: '无数据.csv', data: b64('列一,列二\n') })).toThrow('没有可导入的数据行');
    expect(() => parseExternalFile({ name: '压缩包.zip', data: b64('abc') })).toThrow('不支持的文件格式');
    expect(() => parseExternalFile({ name: '空.pdf', data: '' })).toThrow(ExternalFileParseError);
  });
});

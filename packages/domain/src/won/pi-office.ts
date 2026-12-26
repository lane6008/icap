// 零依赖 OOXML 文档生成器（.docx / .xlsx）：由 DocSheet（12 栏网格）直接渲染标准 ZIP 包。
//  - ZIP 容器采用 STORE（不压缩）方式 + CRC32 校验，UTF-8 文件名标志位 0x0800，无需任何第三方压缩依赖；
//  - .docx：A4 纵向、表格细边框、深色表头白字、合并单元格（gridSpan）、中英文混排（Arial + 宋体 eastAsia）；
//  - .xlsx：12 列网格 + mergeCells 合并、inlineStr 内联字符串（免 sharedStrings.xml）、数值单元格与数字格式、A4 横向 fitToWidth=1。
import type { DocBlock, DocCell, DocRow, DocSheet } from './pi-pro.js';

// —— CRC32 与 ZIP（STORE）——
const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = (CRC_TABLE[(c ^ (buf[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

export function buildZipStore(entries: ZipEntry[]): Uint8Array {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1; // 固定时间戳保证纯函数确定性

  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const crc = crc32(e.data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(4, 20, true); // version needed
    lh.setUint16(6, 0x0800, true); // UTF-8 flag
    lh.setUint16(8, 0, true); // STORE
    lh.setUint16(10, dosTime, true);
    lh.setUint16(12, dosDate, true);
    lh.setUint32(14, crc, true);
    lh.setUint32(18, e.data.length, true);
    lh.setUint32(22, e.data.length, true);
    lh.setUint16(26, nameBytes.length, true);
    lh.setUint16(28, 0, true);
    localParts.push(new Uint8Array(lh.buffer), nameBytes, e.data);

    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 20, true);
    ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, 0, true);
    ch.setUint16(12, dosTime, true);
    ch.setUint16(14, dosDate, true);
    ch.setUint32(16, crc, true);
    ch.setUint32(20, e.data.length, true);
    ch.setUint32(24, e.data.length, true);
    ch.setUint16(28, nameBytes.length, true);
    ch.setUint16(30, 0, true);
    ch.setUint16(32, 0, true);
    ch.setUint16(34, 0, true);
    ch.setUint16(36, 0, true);
    ch.setUint32(38, 0, true);
    ch.setUint32(42, offset, true);
    centralParts.push(new Uint8Array(ch.buffer), nameBytes);
    offset += 30 + nameBytes.length + e.data.length;
  }

  const central = concatBytes(centralParts);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(4, 0, true);
  eocd.setUint16(6, 0, true);
  eocd.setUint16(8, entries.length, true);
  eocd.setUint16(10, entries.length, true);
  eocd.setUint32(12, central.length, true);
  eocd.setUint32(16, offset, true);
  eocd.setUint16(20, 0, true);
  return concatBytes([...localParts, central, new Uint8Array(eocd.buffer)]);
}

/** 解析 STORE 模式 ZIP 的文件清单（供单测校验条目与内容）。 */
export function readZipEntries(zip: Uint8Array): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let pos = 0;
  while (pos + 30 <= zip.length && view.getUint32(pos, true) === 0x04034b50) {
    const method = view.getUint16(pos + 8, true);
    if (method !== 0) throw new Error('仅支持 STORE 模式 ZIP 解析');
    const size = view.getUint32(pos + 18, true);
    const nameLen = view.getUint16(pos + 26, true);
    const extraLen = view.getUint16(pos + 28, true);
    const name = new TextDecoder().decode(zip.subarray(pos + 30, pos + 30 + nameLen));
    const start = pos + 30 + nameLen + extraLen;
    out.set(name, zip.subarray(start, start + size));
    pos = start + size;
  }
  return out;
}

// —— XML 工具 ——
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

// —— .docx（WordprocessingML）——
const USABLE_WIDTH_DXA = 9638; // A4 11906 - 左右页边距各 1134
const COL_DXA = Math.floor(USABLE_WIDTH_DXA / 12); // 803

function docxRuns(text: string, opts: { bold?: boolean; color?: string; size?: number }): string {
  const sz = Math.round((opts.size ?? 9) * 2);
  const rpr = `<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="宋体"/>${opts.bold ? '<w:b/>' : ''}${opts.color ? `<w:color w:val="${opts.color}"/>` : ''}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr>`;
  const lines = String(text ?? '').split('\n');
  return lines.map((line, i) => `<w:r>${rpr}${i > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${esc(line)}</w:t></w:r>`).join('');
}

function docxPara(text: string, opts: { bold?: boolean; align?: string; color?: string; size?: number; spaceAfterPt?: number } = {}): string {
  const jc = opts.align ? `<w:jc w:val="${opts.align}"/>` : '';
  const after = Math.round((opts.spaceAfterPt ?? 2) * 20);
  return `<w:p><w:pPr><w:spacing w:before="0" w:after="${after}" w:line="240" w:lineRule="auto"/>${jc}</w:pPr>${docxRuns(text, opts)}</w:p>`;
}

function docxTable(rows: DocRow[]): string {
  const gridCols = Array.from({ length: 12 }, () => `<w:gridCol w:w="${COL_DXA}"/>`).join('');
  const trs = rows
    .map((row) => {
      const trPr = row.minHeightPt ? `<w:trPr><w:trHeight w:val="${Math.round(row.minHeightPt * 20)}" w:hRule="atLeast"/></w:trPr>` : '';
      const tcs = row.cells
        .map((cell) => {
          const span = Math.max(1, Math.min(12, cell.span || 1));
          const shd = cell.bg ? `<w:shd w:val="clear" w:color="auto" w:fill="${cell.bg}"/>` : '';
          const gridSpan = span > 1 ? `<w:gridSpan w:val="${span}"/>` : '';
          return `<w:tc><w:tcPr><w:tcW w:w="${COL_DXA * span}" w:type="dxa"/>${gridSpan}${shd}<w:vAlign w:val="center"/><w:tcMar><w:top w:w="70" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="70" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar></w:tcPr>${docxPara(cell.text, {
            bold: cell.bold,
            align: cell.align ?? 'left',
            color: cell.color,
            size: cell.size ?? 9,
            spaceAfterPt: 0,
          })}</w:tc>`;
        })
        .join('');
      return `<w:tr>${trPr}${tcs}</w:tr>`;
    })
    .join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="${COL_DXA * 12}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="BFBFBF"/><w:left w:val="single" w:sz="4" w:color="BFBFBF"/><w:bottom w:val="single" w:sz="4" w:color="BFBFBF"/><w:right w:val="single" w:sz="4" w:color="BFBFBF"/><w:insideH w:val="single" w:sz="4" w:color="BFBFBF"/><w:insideV w:val="single" w:sz="4" w:color="BFBFBF"/></w:tblBorders></w:tblPr><w:tblGrid>${gridCols}</w:tblGrid>${trs}</w:tbl>`;
}

function docxBlock(b: DocBlock): string {
  if (b.kind === 'para') return docxPara(b.text, b);
  if (b.kind === 'gap') return docxPara('', { size: 4, spaceAfterPt: b.heightPt });
  return docxTable(b.rows);
}

export function renderDocx(sheet: DocSheet): Uint8Array {
  const enc = new TextEncoder();
  const contentTypes =
    XML_DECL +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '</Types>';
  const rootRels =
    XML_DECL +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';
  const docRels =
    XML_DECL +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';
  const styles =
    XML_DECL +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="宋体"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="40" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    '</w:styles>';
  const body = sheet.blocks.map(docxBlock).join('');
  const documentXml =
    XML_DECL +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="850" w:right="1134" w:bottom="850" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body>` +
    '</w:document>';

  return buildZipStore([
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(rootRels) },
    { name: 'word/styles.xml', data: enc.encode(styles) },
    { name: 'word/_rels/document.xml.rels', data: enc.encode(docRels) },
    { name: 'word/document.xml', data: enc.encode(documentXml) },
  ]);
}

// —— .xlsx（SpreadsheetML）——
const COL_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];

function renderXlsxCell(cell: DocCell, rowIdx: number, colIdx: number, styleIdx: number): string {
  const ref = `${COL_LETTERS[colIdx]}${rowIdx}`;
  const isNum = cell.numeric === true && cell.value != null && Number.isFinite(cell.value);
  if (isNum) return `<c r="${ref}" s="${styleIdx}"><v>${cell.value}</v></c>`;
  const txt = esc(cell.text ?? '');
  return `<c r="${ref}" s="${styleIdx}" t="inlineStr"><is><t xml:space="preserve">${txt}</t></is></c>`;
}

export function renderXlsx(sheet: DocSheet): Uint8Array {
  const enc = new TextEncoder();
  const styleKeys: string[] = [];
  const styleIndex = new Map<string, number>();
  const numFmts: string[] = [];
  const numFmtIndex = new Map<string, number>();

  const registerStyle = (key: string, numFmt?: string): number => {
    let idx = styleIndex.get(key);
    if (idx === undefined) {
      idx = styleKeys.length + 1; // 0 留给默认样式
      styleIndex.set(key, idx);
      styleKeys.push(key);
    }
    if (numFmt && !numFmtIndex.has(numFmt)) {
      numFmtIndex.set(numFmt, 164 + numFmts.length);
      numFmts.push(numFmt);
    }
    return idx;
  };
  // 预注册保证 numFmts 收集完整
  const getStyleIdx = (cell: DocCell, isBlankFill = false): number => {
    const bold = Boolean(cell.bold);
    const color = cell.color ?? '';
    const bg = cell.bg ?? '';
    const align = cell.align ?? 'left';
    const size = cell.size ?? 10;
    const numFmt = !isBlankFill && cell.numeric ? (cell.numFmt ?? '#,##0.00') : undefined;
    return registerStyle(`${bold}|${color}|${bg}|${align}|${size}|${numFmt ?? ''}`, numFmt);
  };

  const merges: string[] = [];
  const rowXmlList: string[] = [];
  let rowIdx = 1;

  for (const block of sheet.blocks) {
    if (block.kind === 'gap') {
      rowXmlList.push(`<row r="${rowIdx}" ht="${Math.max(6, block.heightPt)}" customHeight="1"/>`);
      rowIdx += 1;
      continue;
    }
    if (block.kind === 'para') {
      const cell: DocCell = { text: block.text, span: 12, bold: block.bold, align: block.align ?? 'left', color: block.color, size: block.size ?? 10 };
      const s = getStyleIdx(cell);
      const cells = Array.from({ length: 12 }, (_, ci) =>
        ci === 0 ? renderXlsxCell(cell, rowIdx, ci, s) : `<c r="${COL_LETTERS[ci]}${rowIdx}" s="${s}"/>`,
      ).join('');
      merges.push(`A${rowIdx}:L${rowIdx}`);
      rowXmlList.push(`<row r="${rowIdx}" ht="22" customHeight="1">${cells}</row>`);
      rowIdx += 1;
      continue;
    }
    for (const r of block.rows) {
      const ht = r.minHeightPt ? Math.max(18, Math.round(r.minHeightPt * 1.25)) : 22;
      let col = 0;
      const cellsXml: string[] = [];
      for (const cell of r.cells) {
        const span = Math.max(1, Math.min(12 - col, cell.span || 1));
        const s = getStyleIdx(cell);
        cellsXml.push(renderXlsxCell(cell, rowIdx, col, s));
        for (let k = 1; k < span; k++) {
          cellsXml.push(`<c r="${COL_LETTERS[col + k]}${rowIdx}" s="${s}"/>`);
        }
        if (span > 1) merges.push(`${COL_LETTERS[col]}${rowIdx}:${COL_LETTERS[col + span - 1]}${rowIdx}`);
        col += span;
      }
      while (col < 12) {
        cellsXml.push(`<c r="${COL_LETTERS[col]}${rowIdx}" s="0"/>`);
        col += 1;
      }
      rowXmlList.push(`<row r="${rowIdx}" ht="${ht}" customHeight="1">${cellsXml.join('')}</row>`);
      rowIdx += 1;
    }
  }

  const lastRow = Math.max(1, rowIdx - 1);

  // 展开样式键到 OOXML styles.xml 结构
  const fontsXml: string[] = ['<font><sz val="10"/><name val="Arial"/></font>'];
  const fontMap = new Map<string, number>();
  const fontId = (bold: boolean, color: string, size: number): number => {
    const k = `${bold}|${color}|${size}`;
    let id = fontMap.get(k);
    if (id === undefined) {
      id = fontsXml.length;
      const rgb = !color ? 'FF000000' : color.length === 6 ? `FF${color}` : color;
      fontsXml.push(`<font>${bold ? '<b/>' : ''}<sz val="${size}"/><color rgb="${rgb}"/><name val="Arial"/><family val="2"/></font>`);
      fontMap.set(k, id);
    }
    return id;
  };

  const fillsXml: string[] = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
  ];
  const fillMap = new Map<string, number>();
  const fillId = (bg: string): number => {
    if (!bg) return 0;
    let id = fillMap.get(bg);
    if (id === undefined) {
      id = fillsXml.length;
      fillsXml.push(`<fill><patternFill patternType="solid"><fgColor rgb="FF${bg}"/><bgColor indexed="64"/></patternFill></fill>`);
      fillMap.set(bg, id);
    }
    return id;
  };

  const bordersXml =
    '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' +
    '<border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border></borders>';

  const xfsXml: string[] = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  for (const key of styleKeys) {
    const [boldS = '', color = '', bg = '', align = 'left', sizeS = '10', numFmt = ''] = key.split('|');
    const nfId = numFmt ? (numFmtIndex.get(numFmt) ?? 0) : 0;
    xfsXml.push(
      `<xf numFmtId="${nfId}" fontId="${fontId(boldS === 'true', color, Number(sizeS) || 10)}" fillId="${fillId(bg)}" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"${nfId ? ' applyNumberFormat="1"' : ''}><alignment horizontal="${align}" vertical="center" wrapText="1"/></xf>`,
    );
  }
  const numFmtsXml = numFmts.length
    ? `<numFmts count="${numFmts.length}">${[...numFmtIndex.entries()].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${esc(code)}"/>`).join('')}</numFmts>`
    : '';

  const stylesXml =
    XML_DECL +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    numFmtsXml +
    `<fonts count="${fontsXml.length}">${fontsXml.join('')}</fonts>` +
    `<fills count="${fillsXml.length}">${fillsXml.join('')}</fills>` +
    bordersXml +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${xfsXml.length}">${xfsXml.join('')}</cellXfs>` +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>';

  const colsXml = `<cols>${COL_LETTERS.map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="11.5" customWidth="1"/>`).join('')}</cols>`;
  const sheetName = sheet.kind === 'pi' ? 'Proforma Invoice' : sheet.kind === 'quotation' ? 'Quotation' : 'Sales Confirmation';
  const worksheetXml =
    XML_DECL +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
    `<dimension ref="A1:L${lastRow}"/>` +
    '<sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="18"/>' +
    colsXml +
    `<sheetData>${rowXmlList.join('')}</sheetData>` +
    (merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '') +
    '<pageMargins left="0.35" right="0.35" top="0.4" bottom="0.4" header="0.2" footer="0.2"/>' +
    '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>' +
    '</worksheet>';

  const contentTypes =
    XML_DECL +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>';
  const rootRels =
    XML_DECL +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';
  const workbookXml =
    XML_DECL +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets>` +
    '</workbook>';
  const workbookRels =
    XML_DECL +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  return buildZipStore([
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(rootRels) },
    { name: 'xl/workbook.xml', data: enc.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(workbookRels) },
    { name: 'xl/styles.xml', data: enc.encode(stylesXml) },
    { name: 'xl/worksheets/sheet1.xml', data: enc.encode(worksheetXml) },
  ]);
}

export function renderOfficeDoc(sheet: DocSheet, format: 'docx' | 'xlsx'): { bytes: Uint8Array; mime: string; ext: string } {
  if (format === 'xlsx') {
    return {
      bytes: renderXlsx(sheet),
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ext: 'xlsx',
    };
  }
  return {
    bytes: renderDocx(sheet),
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ext: 'docx',
  };
}

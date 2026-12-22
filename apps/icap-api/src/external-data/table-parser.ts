// 外部资料文件解析（零第三方依赖）：.csv / .xlsx 解析为首行表头 + 结构化对象行（供 BI 聚合读取）；
// .pdf / .doc / .docx / 常见图片仅做原件校验归档（data_kind='document'）。
// 严格边界：仅解析入内存并交给 external_bi_dataset 落库，绝不触碰知识库表或知识检索索引。
import { inflateRawSync } from 'node:zlib';

export const MAX_EXTERNAL_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_EXTERNAL_TABLE_ROWS = 5000;
export const MAX_EXTERNAL_TABLE_COLS = 100;

const BASE64_RE = /^[A-Za-z0-9+/=\s]+$/;
/** OLE2 复合文档魔数（旧版 .xls / .doc 二进制头）。 */
const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

const TABLE_EXTS = new Set(['xlsx', 'csv']);
const DOC_EXTS = new Set(['pdf', 'doc', 'docx', 'png', 'jpg', 'jpeg', 'webp', 'gif']);

const EXT_MIME: Record<string, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

export type CellValue = string | number | boolean | null;

export interface ParsedExternalFile {
  dataKind: 'table' | 'document';
  fileName: string;
  fileMime: string;
  fileSize: number;
  fileData: string;
  headers: string[];
  rows: Record<string, CellValue>[];
}

/** 解析失败：抛带中文原因的业务错误，由服务层转 BadRequestException。 */
export class ExternalFileParseError extends Error {}

interface ZipEntry {
  data: Buffer;
}

function readZipEntries(buf: Buffer): Map<string, ZipEntry> {
  const minPos = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ExternalFileParseError('Excel 文件结构不完整（未找到 ZIP 目录），请确认是有效的 .xlsx 文件');
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, ZipEntry>();
  for (let n = 0; n < count; n++) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buf.readUInt16LE(offset + 10);
    const compSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8');
    offset += 46 + nameLen + extraLen + commentLen;
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) continue;
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    if (dataStart + compSize > buf.length) continue;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    try {
      if (method === 0) out.set(name, { data: Buffer.from(raw) });
      else if (method === 8) out.set(name, { data: inflateRawSync(raw) });
    } catch {
      throw new ExternalFileParseError('Excel 内部条目解压失败，文件可能已损坏');
    }
  }
  return out;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractAllText(xml: string): string {
  const parts: string[] = [];
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) parts.push(decodeXmlEntities(m[1] ?? ''));
  return parts.join('');
}

function colLettersToIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function colIndexToLetters(idx: number): string {
  let s = '';
  let n = idx + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function attr(tag: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`);
  const m = re.exec(tag);
  return m ? (m[1] ?? null) : null;
}

function isBlank(v: CellValue | undefined): boolean {
  return v === undefined || v === null || v === '';
}

/** 把网格（稀疏二维行）整理为表头 + 对象数组。 */
function gridToDataset(grid: CellValue[][]): { headers: string[]; rows: Record<string, CellValue>[] } {
  const headerRowIdx = grid.findIndex((r) => r.some((v) => !isBlank(v)));
  if (headerRowIdx < 0) throw new ExternalFileParseError('表格内未识别到表头行，请确保第一行为列名');

  const rawHeader = grid[headerRowIdx] ?? [];
  const headers: string[] = [];
  const seen = new Map<string, number>();
  for (let c = 0; c < Math.min(rawHeader.length, MAX_EXTERNAL_TABLE_COLS); c++) {
    const base = String(rawHeader[c] ?? '').trim() || `第${colIndexToLetters(c)}列`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    headers.push(n === 1 ? base.slice(0, 100) : `${base.slice(0, 90)}_${n}`);
  }
  if (headers.length === 0) throw new ExternalFileParseError('表格表头为空，请检查文件首行列名');

  const out: Record<string, CellValue>[] = [];
  for (let r = headerRowIdx + 1; r < grid.length; r++) {
    const src = grid[r] ?? [];
    if (src.every((v) => isBlank(v))) continue;
    if (out.length >= MAX_EXTERNAL_TABLE_ROWS) {
      throw new ExternalFileParseError(`表格数据行数超过单次上限 ${MAX_EXTERNAL_TABLE_ROWS} 行，请拆分后分批导入`);
    }
    const obj: Record<string, CellValue> = {};
    for (let c = 0; c < headers.length; c++) {
      const v = src[c];
      if (typeof v === 'string') obj[headers[c]!] = v.length > 2000 ? v.slice(0, 2000) : v;
      else obj[headers[c]!] = v ?? null;
    }
    out.push(obj);
  }
  if (out.length === 0) throw new ExternalFileParseError('表格表头下没有可导入的数据行');
  return { headers, rows: out };
}

function parseCsvGrid(text: string): CellValue[][] {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // CSV 数值转换：纯数字且非前导零编号（避免邮编/手机号丢前导零）转 number 供 BI 求和
  return rows.map((r) =>
    r.map((s) => {
      const t = s.trim();
      if (t !== '' && t.length < 15 && /^-?\d+(\.\d+)?$/.test(t) && !/^0\d/.test(t)) return Number(t);
      return s;
    }),
  );
}

function normalizeTargetPath(target: string): string {
  const t = target.replace(/\\/g, '/').replace(/^\.\//, '');
  if (t.startsWith('/')) return t.slice(1);
  if (t.startsWith('xl/')) return t;
  return `xl/${t}`;
}

function parseXlsxGrid(buf: Buffer): CellValue[][] {
  if (OLE_MAGIC.every((b, i) => buf[i] === b)) {
    throw new ExternalFileParseError('检测到旧版 .xls 二进制文件，请在 Excel 中另存为 .xlsx 或导出 .csv 后导入');
  }
  const entries = readZipEntries(buf);
  const shared: string[] = [];
  const ssXml = entries.get('xl/sharedStrings.xml')?.data.toString('utf8');
  if (ssXml) {
    const re = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(ssXml)) !== null) shared.push(extractAllText(m[1] ?? ''));
  }

  // 优先按 workbook.xml 第一个工作表解析，fallback sheet1.xml
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wbXml = entries.get('xl/workbook.xml')?.data.toString('utf8');
  const relsXml = entries.get('xl/_rels/workbook.xml.rels')?.data.toString('utf8');
  if (wbXml && relsXml) {
    const sheetTag = /<sheet\b[^>]*>/.exec(wbXml)?.[0];
    const rid = sheetTag ? attr(sheetTag, 'r:id') : null;
    if (rid) {
      const relRe = /<Relationship\b[^>]*>/g;
      let rm: RegExpExecArray | null;
      while ((rm = relRe.exec(relsXml)) !== null) {
        const tag = rm[0];
        if (attr(tag, 'Id') === rid) {
          const target = attr(tag, 'Target');
          if (target) sheetPath = normalizeTargetPath(target);
          break;
        }
      }
    }
  }
  const sheetEntry = entries.get(sheetPath) ?? entries.get('xl/worksheets/sheet1.xml');
  if (!sheetEntry) throw new ExternalFileParseError('Excel 文件中未找到工作表内容');
  const sheetXml = sheetEntry.data.toString('utf8');

  const grid: CellValue[][] = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(sheetXml)) !== null) {
    if (grid.length > MAX_EXTERNAL_TABLE_ROWS * 2) break;
    const body = rm[1] ?? '';
    const cells: CellValue[] = [];
    const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>|<c\b([^>]*)\/>/g;
    let cm: RegExpExecArray | null;
    let autoCol = 0;
    while ((cm = cellRe.exec(body)) !== null) {
      const tag = cm[1] ?? cm[3] ?? '';
      const inner = cm[2] ?? '';
      const ref = attr(tag, 'r');
      const cIdx = ref ? colLettersToIndex(ref.replace(/[0-9]/g, '')) : autoCol;
      autoCol = cIdx + 1;
      if (cIdx < 0 || cIdx >= MAX_EXTERNAL_TABLE_COLS) continue;
      const t = attr(tag, 't');
      if (t === 'inlineStr') {
        cells[cIdx] = extractAllText(inner);
        continue;
      }
      const vm = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner);
      const rawV = vm ? decodeXmlEntities(vm[1] ?? '') : '';
      if (rawV === '' && t !== 'str') continue;
      if (t === 's') {
        const idx = Number(rawV);
        cells[cIdx] = Number.isInteger(idx) ? (shared[idx] ?? '') : '';
      } else if (t === 'b') {
        cells[cIdx] = rawV === '1';
      } else if (t === 'e') {
        cells[cIdx] = null;
      } else if (rawV !== '' && Number.isFinite(Number(rawV))) {
        cells[cIdx] = Number(rawV);
      } else {
        cells[cIdx] = rawV;
      }
    }
    grid.push(cells);
  }
  return grid;
}

/** 校验并解析外部资料文件：表格解析行列，文档保留原件 base64。 */
export function parseExternalFile(file: { name?: string; mime?: string; data?: string } | null | undefined): ParsedExternalFile {
  const fileName = String(file?.name ?? '').trim();
  const raw = String(file?.data ?? '').trim();
  if (!fileName) throw new ExternalFileParseError('请上传外部资料文件');
  if (raw.length === 0 || !BASE64_RE.test(raw)) throw new ExternalFileParseError('文件内容缺失或不是合法的 base64');
  const buf = Buffer.from(raw, 'base64');
  if (buf.length === 0) throw new ExternalFileParseError('文件内容为空');
  if (buf.length > MAX_EXTERNAL_FILE_BYTES) throw new ExternalFileParseError('文件超过 5MB 上限，请压缩或拆分后重试');

  const dot = fileName.lastIndexOf('.');
  const ext = dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : '';
  if (ext === 'xls') throw new ExternalFileParseError('不支持旧版 .xls 格式，请在 Excel 中另存为 .xlsx 或导出 .csv 后导入');
  if (!TABLE_EXTS.has(ext) && !DOC_EXTS.has(ext)) {
    throw new ExternalFileParseError('不支持的文件格式：表格请传 .xlsx / .csv，文档请传 .pdf / .doc / .docx 或常见图片');
  }

  const mimeRaw = String(file?.mime ?? '').trim().toLowerCase();
  const fileMime = !mimeRaw || mimeRaw === 'application/octet-stream' ? (EXT_MIME[ext] ?? 'application/octet-stream') : mimeRaw;
  const fileData = raw.replace(/\s+/g, '');

  if (TABLE_EXTS.has(ext)) {
    const grid = ext === 'xlsx' ? parseXlsxGrid(buf) : parseCsvGrid(buf.toString('utf8'));
    const { headers, rows } = gridToDataset(grid);
    return { dataKind: 'table', fileName, fileMime, fileSize: buf.length, fileData, headers, rows };
  }

  return { dataKind: 'document', fileName, fileMime, fileSize: buf.length, fileData, headers: [], rows: [] };
}

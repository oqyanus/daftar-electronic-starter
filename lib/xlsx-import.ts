import { unzipSync } from 'fflate';

export type ParsedXlsxImportRow = {
  name: string;
  mobile: string;
  email?: string;
  rowNumber: number;
};

export type ParsedXlsxImport = {
  rows: ParsedXlsxImportRow[];
  worksheetName: string;
};

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 500;
const MAX_UNCOMPRESSED_BYTES = 12 * 1024 * 1024;
const MAX_ENTRY_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_ROWS = 1000;
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;

export function validateXlsxZipArchive(bytes: Uint8Array): void {
  if (bytes.byteLength < 22) throw new Error('فایل انتخاب‌شده یک فایل Excel معتبر نیست.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const searchStart = Math.max(0, bytes.byteLength - 22 - 65_535);
  let eocd = -1;
  for (let offset = bytes.byteLength - 22; offset >= searchStart; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) {
      const commentLength = view.getUint16(offset + 20, true);
      if (offset + 22 + commentLength === bytes.byteLength) {
        eocd = offset;
        break;
      }
    }
  }
  if (eocd < 0) throw new Error('ساختار فایل Excel فشرده معتبر نیست.');

  const diskNumber = view.getUint16(eocd + 4, true);
  const centralDisk = view.getUint16(eocd + 6, true);
  const diskEntries = view.getUint16(eocd + 8, true);
  const entryCount = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (diskNumber !== 0 || centralDisk !== 0 || diskEntries !== entryCount
    || entryCount < 1 || entryCount > MAX_ZIP_ENTRIES
    || entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff
    || centralOffset + centralSize > eocd) {
    throw new Error('فایل Excel دارای ساختار فشرده پشتیبانی‌نشده یا بیش از حد بزرگ است.');
  }

  const decoder = new TextDecoder('utf-8', { fatal: true });
  let cursor = centralOffset;
  let totalUncompressed = 0;
  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > centralOffset + centralSize || view.getUint32(cursor, true) !== CENTRAL_SIGNATURE) {
      throw new Error('فهرست داخلی فایل Excel ناقص یا نامعتبر است.');
    }
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const entryEnd = cursor + 46 + nameLength + extraLength + commentLength;
    if (entryEnd > centralOffset + centralSize) throw new Error('نام یکی از فایل‌های داخلی Excel نامعتبر است.');

    let name = '';
    try { name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength)); }
    catch { throw new Error('نام فایل داخلی Excel رمزگذاری نامعتبر دارد.'); }
    const normalizedName = name.replace(/\\/g, '/');
    if (normalizedName.startsWith('/') || normalizedName.split('/').includes('..')
      || normalizedName.includes('\0')) {
      throw new Error('مسیر یکی از فایل‌های داخلی Excel مجاز نیست.');
    }
    if ((flags & 1) !== 0 || (method !== 0 && method !== 8)
      || uncompressedSize > MAX_ENTRY_BYTES
      || (compressedSize === 0 && uncompressedSize > 0)
      || (compressedSize > 0 && uncompressedSize > Math.max(1024, compressedSize * 200))) {
      throw new Error('فایل Excel رمزگذاری‌شده، فشرده‌سازی پشتیبانی‌نشده یا نسبت فشرده‌سازی غیرمجاز دارد.');
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('حجم بازشده فایل Excel از حد ایمن بیشتر است.');
    }
    cursor = entryEnd;
  }
  if (cursor !== centralOffset + centralSize) throw new Error('فهرست داخلی فایل Excel با اندازه اعلام‌شده مطابقت ندارد.');
}

function parseXml(source: string, label: string): XMLDocument {
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new Error('ساختار XML دارای تعریف موجودیت غیرمجاز است.');
  const document = new DOMParser().parseFromString(source, 'application/xml');
  if (document.getElementsByTagName('parsererror').length) {
    throw new Error(`ساختار XML بخش ${label} در فایل Excel معتبر نیست.`);
  }
  return document;
}

function xmlElements(parent: ParentNode, localName: string): Element[] {
  return Array.from((parent as Document).getElementsByTagNameNS
    ? (parent as Document).getElementsByTagNameNS('*', localName)
    : parent.querySelectorAll(localName));
}

function textOfFirst(parent: ParentNode, localName: string): string {
  return xmlElements(parent, localName)[0]?.textContent ?? '';
}

function resolveWorksheetPath(files: Record<string, Uint8Array>): string {
  const workbookBytes = files['xl/workbook.xml'];
  if (!workbookBytes) throw new Error('فایل Excel فاقد اطلاعات دفترکار است.');
  const workbook = parseXml(new TextDecoder().decode(workbookBytes), 'workbook');
  const firstSheet = xmlElements(workbook, 'sheet')[0];
  if (!firstSheet) throw new Error('هیچ برگه‌ای در فایل Excel پیدا نشد.');
  const relationshipId = firstSheet.getAttribute('r:id')
    || firstSheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
  if (!relationshipId) throw new Error('شناسه برگه اول فایل Excel معتبر نیست.');

  const relBytes = files['xl/_rels/workbook.xml.rels'];
  if (!relBytes) throw new Error('مسیر برگه در فایل Excel پیدا نشد.');
  const rels = parseXml(new TextDecoder().decode(relBytes), 'relationships');
  const relationship = xmlElements(rels, 'Relationship')
    .find((item) => item.getAttribute('Id') === relationshipId);
  if (!relationship || relationship.getAttribute('TargetMode') === 'External') {
    throw new Error('برگه اول به مسیر داخلی معتبر اشاره نمی‌کند.');
  }
  const target = relationship.getAttribute('Target') || '';
  if (!target || target.split(/[\\/]/).includes('..')) throw new Error('مسیر برگه Excel مجاز نیست.');
  const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  if (!path.startsWith('xl/worksheets/') || !path.endsWith('.xml') || !files[path]) {
    throw new Error('فایل XML برگه اول پیدا نشد یا مسیر آن پشتیبانی نمی‌شود.');
  }
  return path;
}

function columnIndex(reference: string): number | null {
  const match = /^([A-Z]+)\d+$/i.exec(reference);
  if (!match) return null;
  let value = 0;
  for (const char of match[1].toUpperCase()) value = value * 26 + char.charCodeAt(0) - 64;
  return value - 1;
}

function cellValue(cell: Element, sharedStrings: string[]): string {
  const type = cell.getAttribute('t') || '';
  if (type === 'inlineStr') {
    return xmlElements(cell, 't').map((item) => item.textContent ?? '').join('');
  }
  const raw = textOfFirst(cell, 'v');
  if (type === 's') {
    const index = Number(raw);
    return Number.isInteger(index) && index >= 0 && index < sharedStrings.length
      ? sharedStrings[index]
      : '';
  }
  return raw;
}

function headerKey(value: string): string {
  return value.toLocaleLowerCase().replace(/[\u200c\s_-]+/g, ' ').trim();
}

function findHeader(headers: string[], aliases: string[]): number {
  return headers.findIndex((header) => aliases.includes(headerKey(header)));
}

export async function parseXlsxImportFile(file: File): Promise<ParsedXlsxImport> {
  if (!file || !file.name.toLowerCase().endsWith('.xlsx')) {
    throw new Error('فعلاً فقط فایل Excel با پسوند .xlsx پشتیبانی می‌شود؛ فایل‌های قدیمی .xls را ابتدا به .xlsx تبدیل کنید.');
  }
  if (file.size < 22 || file.size > MAX_FILE_BYTES) {
    throw new Error('اندازه فایل باید حداکثر ۵ مگابایت باشد.');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('محتوای فایل با قالب .xlsx مطابقت ندارد.');
  validateXlsxZipArchive(bytes);

  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes); }
  catch { throw new Error('بازکردن فایل Excel ممکن نشد؛ فایل احتمالاً خراب است.'); }
  if (files['xl/vbaProject.bin']) throw new Error('فایل‌های Excel دارای ماکرو پذیرفته نمی‌شوند.');
  const worksheetPath = resolveWorksheetPath(files);
  const worksheet = parseXml(new TextDecoder().decode(files[worksheetPath]), 'worksheet');
  const sharedBytes = files['xl/sharedStrings.xml'];
  const sharedStrings = sharedBytes
    ? xmlElements(parseXml(new TextDecoder().decode(sharedBytes), 'sharedStrings'), 'si').map((item) => item.textContent ?? '')
    : [];
  const rows = xmlElements(worksheet, 'row');
  const matrix = rows.map((row) => {
    const cells = xmlElements(row, 'c');
    const values: string[] = [];
    for (const cell of cells) {
      const index = columnIndex(cell.getAttribute('r') || '');
      if (index === null || index > 100) continue;
      values[index] = cellValue(cell, sharedStrings);
    }
    return { rowNumber: Number(row.getAttribute('r')) || 0, values };
  });
  const headerPosition = matrix.findIndex((row) => row.values.some((value) => Boolean(value?.trim())));
  if (headerPosition < 0) throw new Error('ردیف عنوان ستون‌ها در فایل Excel خالی است.');
  const headers = matrix[headerPosition].values.map((value) => value ?? '');
  const nameIndex = findHeader(headers, ['نام', 'نام و نام خانوادگی', 'نام کامل', 'full name', 'name']);
  const mobileIndex = findHeader(headers, ['موبایل', 'شماره موبایل', 'شماره همراه', 'تلفن همراه', 'شماره تلفن', 'mobile', 'mobile number', 'phone', 'phone number']);
  const emailIndex = findHeader(headers, ['ایمیل', 'email', 'e-mail']);
  if (nameIndex < 0 || mobileIndex < 0) {
    throw new Error('ستون‌های «نام» و «شماره موبایل» الزامی هستند. ستون ایمیل اختیاری است.');
  }

  const nonEmptyRows = matrix.slice(headerPosition + 1).filter((row) => row.values.some((value) => Boolean(value?.trim())));
  if (nonEmptyRows.length < 1 || nonEmptyRows.length > MAX_IMPORT_ROWS) {
    throw new Error('فایل باید بین ۱ تا ۱۰۰۰ ردیف اطلاعات داشته باشد.');
  }
  const output = nonEmptyRows.map((row) => ({
    name: row.values[nameIndex] ?? '',
    mobile: row.values[mobileIndex] ?? '',
    rowNumber: row.rowNumber || headerPosition + nonEmptyRows.indexOf(row) + 2,
    ...(emailIndex >= 0 ? { email: row.values[emailIndex] ?? '' } : {}),
  }));
  return { rows: output, worksheetName: file.name };
}

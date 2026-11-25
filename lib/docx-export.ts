import type { InkStroke, Notebook, NotebookPage } from './types';
import type { CalendarType } from './dates';
import { formatCalendarDate } from './dates';
import { splitInlineContent } from './inline-content';
import { sanitizeRichHtml } from './rich-html';
import { getNotebookPaperSize } from './paper-sizes';
import { normalizeExportInkStroke } from './export-utils';

type ZipFolder = {
  file(path: string, data: string | Uint8Array, options?: { binary?: boolean; base64?: boolean }): ZipFolder;
  generateAsync(options: { type: 'blob'; mimeType: string; compression?: 'DEFLATE'; compressionOptions?: { level: number } }): Promise<Blob>;
};
type ZipConstructor = new () => ZipFolder;
type ZipBrowserApi = ZipConstructor & { loadAsync?: (data: ArrayBuffer) => Promise<unknown> };

type ImageAsset = { relId: string; fileName: string; bytes: Uint8Array; extension: string; mime: string };
type ExportContext = { zip: ZipFolder; images: ImageAsset[]; nextImageId: number; usedExtensions: Set<string>; contentWidthEmu: number };
type RunStyle = { fontFamily?: string; fontSize?: number; color?: string; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; verticalAlign?: 'superscript' | 'subscript'; rtl?: boolean };
type ParagraphStyle = { align?: string; direction?: string; marginTop?: string; marginBottom?: string; textIndent?: string };

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const EMU_PER_MM = 36000;
const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const esc = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');

function dataUrlToBytes(dataUrl: string): { mime: string; bytes: Uint8Array } | null {
  const match = dataUrl.match(/^data:(image\/(?:png|jpe?g|gif|bmp|webp));base64,([a-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const binary = atob(match[2].replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return { mime, bytes };
}

function extensionForMime(mime: string) {
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/gif') return 'gif';
  if (mime === 'image/bmp') return 'bmp';
  if (mime === 'image/webp') return 'webp';
  return 'png';
}

function safeHex(value: string | null | undefined) {
  if (!value) return undefined;
  const trimmed = value.trim();
  const cleaned = trimmed.replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(cleaned)) return cleaned.toUpperCase();
  if (/^[0-9a-f]{3}$/i.test(cleaned)) return cleaned.split('').map((char) => char + char).join('').toUpperCase();
  const rgb = trimmed.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
  if (rgb) return rgb.slice(1, 4).map((channel) => Math.min(255, Number(channel)).toString(16).padStart(2, '0')).join('').toUpperCase();
  const named: Record<string, string> = { black: '000000', white: 'FFFFFF', red: 'FF0000', blue: '0000FF', green: '008000', yellow: 'FFFF00', gray: '808080', grey: '808080', maroon: '800000', navy: '000080', purple: '800080', teal: '008080' };
  return named[trimmed.toLowerCase()];
}

function firstFontFamily(value: string | null | undefined) {
  if (!value) return undefined;
  const first = value.split(/,(?=(?:[^\"]*\"[^\"]*\")*[^\"]*$)/)[0]?.trim().replace(/^['"]|['"]$/g, '');
  return first && first.length <= 140 && !/[<>\r\n]/.test(first) ? first : undefined;
}

function cssLengthToTwips(value: string | null | undefined) {
  if (!value) return undefined;
  const match = value.trim().match(/^(-?\d+(?:\.\d+)?)(pt|px|mm|cm|in)?$/i);
  if (!match) return undefined;
  const amount = Number(match[1]);
  const unit = (match[2] || 'px').toLowerCase();
  const pt = unit === 'pt' ? amount : unit === 'px' ? amount * 0.75 : unit === 'mm' ? amount * 72 / 25.4 : unit === 'cm' ? amount * 72 / 2.54 : amount * 72;
  return Math.round(pt * 20);
}

function getRunStyle(element: Element, parent: RunStyle): RunStyle {
  const style = (element as HTMLElement).style;
  const tag = element.tagName.toUpperCase();
  const weight = style.fontWeight || '';
  const textDecoration = style.textDecorationLine || style.textDecoration || '';
  const direction = style.direction || element.getAttribute('dir') || '';
  return {
    fontFamily: firstFontFamily(style.fontFamily) || parent.fontFamily,
    fontSize: cssLengthToTwips(style.fontSize) ? (cssLengthToTwips(style.fontSize) || 220) / 20 : parent.fontSize,
    color: safeHex(style.color) || parent.color,
    bold: tag === 'B' || tag === 'STRONG' || Number.parseInt(weight, 10) >= 600 || weight === 'bold' || parent.bold,
    italic: tag === 'I' || tag === 'EM' || style.fontStyle === 'italic' || parent.italic,
    underline: tag === 'U' || /underline/i.test(textDecoration) || parent.underline,
    strike: tag === 'S' || /line-through/i.test(textDecoration) || parent.strike,
    verticalAlign: tag === 'SUP' || style.verticalAlign === 'super' ? 'superscript' : tag === 'SUB' || style.verticalAlign === 'sub' ? 'subscript' : parent.verticalAlign,
    rtl: direction.toLowerCase() === 'rtl' || parent.rtl,
  };
}

function runProperties(style: RunStyle) {
  const parts: string[] = [];
  if (style.fontFamily) {
    const family = esc(style.fontFamily);
    parts.push(`<w:rFonts w:ascii="${family}" w:hAnsi="${family}" w:eastAsia="${family}" w:cs="${family}"/>`);
  }
  if (style.bold) parts.push('<w:b/><w:bCs/>');
  if (style.italic) parts.push('<w:i/><w:iCs/>');
  if (style.underline) parts.push('<w:u w:val="single"/>');
  if (style.strike) parts.push('<w:strike/>');
  if (style.color) parts.push(`<w:color w:val="${style.color}"/>`);
  if (style.fontSize) {
    const halfPoints = Math.max(12, Math.min(144, Math.round(style.fontSize * 2)));
    parts.push(`<w:sz w:val="${halfPoints}"/><w:szCs w:val="${halfPoints}"/>`);
  }
  if (style.rtl) parts.push('<w:rtl/><w:lang w:val="fa-IR" w:bidi="fa-IR"/>');
  if (style.verticalAlign) parts.push(`<w:vertAlign w:val="${style.verticalAlign}"/>`);
  return parts.length ? `<w:rPr>${parts.join('')}</w:rPr>` : '';
}

function textRun(text: string, style: RunStyle) {
  if (!text) return '';
  const chunks = text.split(/\r?\n/);
  return chunks.map((chunk, index) => `${index ? '<w:r><w:br/></w:r>' : ''}${chunk ? `<w:r>${runProperties(style)}<w:t xml:space="preserve">${esc(chunk)}</w:t></w:r>` : ''}`).join('');
}

function paragraphProperties(style: ParagraphStyle, isList = false) {
  const parts: string[] = [];
  const align = style.align?.toLowerCase();
  const jc = align === 'center' ? 'center' : align === 'left' ? 'left' : align === 'justify' ? 'both' : align === 'right' ? 'right' : undefined;
  if (jc) parts.push(`<w:jc w:val="${jc}"/>`);
  if (style.direction === 'rtl') parts.push('<w:bidi/>');
  const before = cssLengthToTwips(style.marginTop);
  const after = cssLengthToTwips(style.marginBottom);
  const indent = cssLengthToTwips(style.textIndent);
  if (before !== undefined || after !== undefined) parts.push(`<w:spacing${before !== undefined ? ` w:before="${Math.max(0, before)}"` : ''}${after !== undefined ? ` w:after="${Math.max(0, after)}"` : ''}/>`);
  if (indent !== undefined || isList) parts.push(`<w:ind${isList ? ' w:right="360"' : ''}${indent !== undefined ? ` w:firstLine="${indent}"` : ''}/>`);
  return parts.length ? `<w:pPr>${parts.join('')}</w:pPr>` : '';
}

function emptyParagraph(style: ParagraphStyle = {}) {
  return `<w:p>${paragraphProperties(style)}<w:r><w:t xml:space="preserve"></w:t></w:r></w:p>`;
}

async function getImageSize(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth || 800, height: image.naturalHeight || 600 });
    image.onerror = () => resolve({ width: 800, height: 600 });
    image.src = dataUrl;
  });
}

async function normalizeImageForWord(dataUrl: string) {
  const payload = dataUrlToBytes(dataUrl);
  if (payload && (payload.mime === 'image/png' || payload.mime === 'image/jpeg')) return dataUrl;
  // Word/OOXML support for SVG, WebP, GIF and BMP differs by Office version.
  // Rasterize these to PNG in the browser to keep the DOCX portable.
  return new Promise<string | null>((resolve) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, image.naturalWidth || 800);
      canvas.height = Math.max(1, image.naturalHeight || 600);
      const drawing = canvas.getContext('2d');
      if (!drawing) { resolve(null); return; }
      drawing.drawImage(image, 0, 0, canvas.width, canvas.height);
      try { resolve(canvas.toDataURL('image/png')); } catch { resolve(null); }
    };
    image.onerror = () => resolve(null);
    image.src = dataUrl;
  });
}

async function addImageRun(dataUrl: string, alt: string, widthPercent: number | undefined, context: ExportContext) {
  const normalizedDataUrl = await normalizeImageForWord(dataUrl);
  const payload = normalizedDataUrl ? dataUrlToBytes(normalizedDataUrl) : null;
  if (!payload) return textRun(`[تصویر پشتیبانی‌نشده: ${alt}]`, { fontSize: 10, color: '777777' });
  const extension = extensionForMime(payload.mime);
  const imageNumber = context.nextImageId++;
  const fileName = `image${imageNumber}.${extension}`;
  const relId = `rId${imageNumber + 1}`;
  context.zip.file(`word/media/${fileName}`, payload.bytes, { binary: true });
  context.images.push({ relId, fileName, bytes: payload.bytes, extension, mime: payload.mime });
  context.usedExtensions.add(extension);
  const size = await getImageSize(normalizedDataUrl as string);
  const ratio = size.height > 0 ? size.width / size.height : 4 / 3;
  const percent = Math.min(100, Math.max(15, widthPercent || 70));
  const cx = Math.round(context.contentWidthEmu * percent / 100);
  const cy = Math.round(cx / Math.max(0.05, ratio));
  const id = imageNumber;
  const title = esc(alt || fileName);
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${id}" name="${title}" descr="${title}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${title}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr bwMode="auto"><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

async function renderInline(node: Node, style: RunStyle, context: ExportContext): Promise<string> {
  if (node.nodeType === Node.TEXT_NODE) return textRun(node.textContent || '', style);
  if (!(node instanceof Element)) return '';
  const tag = node.tagName.toUpperCase();
  if (tag === 'BR') return '<w:r><w:br/></w:r>';
  if (tag === 'IMG') {
    const src = (node as HTMLImageElement).getAttribute('src') || '';
    return addImageRun(src, (node as HTMLImageElement).alt || 'تصویر', Number.parseFloat((node as HTMLImageElement).style.width) || undefined, context);
  }
  if (tag === 'HR') return '<w:r><w:t>────────────────────</w:t></w:r>';
  const nextStyle = getRunStyle(node, style);
  let output = '';
  for (const child of Array.from(node.childNodes)) output += await renderInline(child, nextStyle, context);
  return output;
}

function paragraphStyle(element: Element): ParagraphStyle {
  const style = (element as HTMLElement).style;
  const align = style.textAlign || element.getAttribute('align') || '';
  const direction = style.direction || element.getAttribute('dir') || '';
  return { align, direction, marginTop: style.marginTop, marginBottom: style.marginBottom, textIndent: style.textIndent };
}

async function renderParagraph(element: Element, context: ExportContext, extraPrefix = '') {
  const pStyle = paragraphStyle(element);
  const runStyle = getRunStyle(element, { fontSize: 11, rtl: (pStyle.direction || '').toLowerCase() === 'rtl' });
  let content = extraPrefix ? textRun(extraPrefix, { ...runStyle, bold: true }) : '';
  for (const child of Array.from(element.childNodes)) content += await renderInline(child, runStyle, context);
  if (!content) content = '<w:r><w:t xml:space="preserve"></w:t></w:r>';
  return `<w:p>${paragraphProperties(pStyle, Boolean(extraPrefix))}${content}</w:p>`;
}

async function renderTable(element: Element, context: ExportContext) {
  const rows = Array.from(element.querySelectorAll(':scope > tr, :scope > thead > tr, :scope > tbody > tr, :scope > tfoot > tr'));
  if (!rows.length) return emptyParagraph();
  const columnCount = Math.max(1, ...rows.map((row) => Array.from(row.children).filter((cell) => ['TD', 'TH'].includes(cell.tagName)).reduce((sum, cell) => sum + Math.max(1, Number(cell.getAttribute('colspan') || 1)), 0)));
  const gridWidth = Math.floor(9600 / columnCount);
  const grid = `<w:tblGrid>${Array.from({ length: columnCount }, () => `<w:gridCol w:w="${gridWidth}"/>`).join('')}</w:tblGrid>`;
  const borders = '<w:tblBorders><w:top w:val="single" w:sz="4" w:color="AEB8C4"/><w:left w:val="single" w:sz="4" w:color="AEB8C4"/><w:bottom w:val="single" w:sz="4" w:color="AEB8C4"/><w:right w:val="single" w:sz="4" w:color="AEB8C4"/><w:insideH w:val="single" w:sz="4" w:color="AEB8C4"/><w:insideV w:val="single" w:sz="4" w:color="AEB8C4"/></w:tblBorders>';
  const tableRows: string[] = [];
  for (const row of rows) {
    const cells: string[] = [];
    for (const cell of Array.from(row.children).filter((item) => ['TD', 'TH'].includes(item.tagName))) {
      const shade = safeHex((cell as HTMLElement).style.backgroundColor || cell.getAttribute('bgcolor'));
      let cellContent = '';
      const childBlocks = Array.from(cell.children).filter((child) => ['P', 'DIV', 'UL', 'OL', 'TABLE'].includes(child.tagName));
      if (childBlocks.length) {
        for (const block of childBlocks) {
          if (block.tagName === 'TABLE') cellContent += await renderTable(block, context);
          else if (block.tagName === 'UL' || block.tagName === 'OL') {
            for (const li of Array.from(block.children)) if (li.tagName === 'LI') cellContent += await renderParagraph(li, context, block.tagName === 'OL' ? '1. ' : '• ');
          } else cellContent += await renderParagraph(block, context);
        }
      } else {
        const paragraph = document.createElement('p');
        paragraph.innerHTML = cell.innerHTML;
        cellContent = await renderParagraph(paragraph, context);
      }
      const colspan = Math.max(1, Math.min(20, Number(cell.getAttribute('colspan') || 1)));
      const cellProps = `${colspan > 1 ? `<w:gridSpan w:val="${colspan}"/>` : ''}${shade ? `<w:shd w:fill="${shade}" w:val="clear"/>` : ''}<w:vAlign w:val="center"/>`;
      cells.push(`<w:tc><w:tcPr>${cellProps}</w:tcPr>${cellContent || emptyParagraph()}</w:tc>`);
    }
    tableRows.push(`<w:tr>${cells.join('')}</w:tr>`);
  }
  return `<w:tbl><w:tblPr><w:tblW w:w="9600" w:type="dxa"/><w:jc w:val="center"/>${borders}<w:tblLayout w:type="autofit"/></w:tblPr>${grid}${tableRows.join('')}</w:tbl>`;
}

async function renderBlock(element: Element, context: ExportContext): Promise<string> {
  const tag = element.tagName.toUpperCase();
  if (tag === 'TABLE') return renderTable(element, context);
  if (tag === 'UL' || tag === 'OL') {
    const items: string[] = [];
    let count = 1;
    for (const child of Array.from(element.children)) {
      if (child.tagName !== 'LI') continue;
      items.push(await renderParagraph(child, context, tag === 'OL' ? `${count++}. ` : '• '));
    }
    return items.join('');
  }
  if (tag === 'FIGURE') {
    const content: string[] = [];
    for (const child of Array.from(element.children)) {
      if (child.tagName === 'FIGCAPTION') content.push(await renderParagraph(child, context));
      else if (['P', 'DIV', 'TABLE', 'UL', 'OL'].includes(child.tagName)) content.push(await renderBlock(child, context));
      else content.push(await renderParagraph(child, context));
    }
    return content.join('');
  }
  if (['P', 'H1', 'H2', 'H3', 'H4', 'BLOCKQUOTE', 'PRE', 'DIV', 'LI'].includes(tag)) {
    if (tag === 'DIV' && Array.from(element.children).some((child) => ['P', 'DIV', 'TABLE', 'UL', 'OL'].includes(child.tagName))) {
      let nested = '';
      for (const child of Array.from(element.childNodes)) {
        if (child instanceof Element && ['P', 'DIV', 'TABLE', 'UL', 'OL'].includes(child.tagName)) nested += await renderBlock(child, context);
        else if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) nested += `<w:p>${textRun(child.textContent || '', { fontFamily: 'Tahoma', fontSize: 11, rtl: true })}</w:p>`;
      }
      return nested;
    }
    const p = await renderParagraph(element, context);
    if (tag.startsWith('H')) {
      const pStyle = `<w:pStyle w:val="Heading${tag.slice(1)}"/>`;
      return p.includes('<w:pPr>') ? p.replace('<w:pPr>', `<w:pPr>${pStyle}`) : p.replace('<w:p>', `<w:p><w:pPr>${pStyle}</w:pPr>`);
    }
    return p;
  }
  if (tag === 'HR') return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:color="AEB8C4"/></w:pBdr></w:pPr><w:r><w:t> </w:t></w:r></w:p>';
  return renderParagraph(element, context);
}

function textToHtml(page: NotebookPage) {
  const parts = splitInlineContent(page.content || '', page.images || []);
  return parts.map((part) => {
    if (part.type === 'image') {
      const width = Math.min(100, Math.max(15, part.image.widthPercent || 70));
      return `<p><img src="${part.image.dataUrl}" alt="${esc(part.image.name)}" style="width:${width}%;height:auto"/></p>`;
    }
    return part.text.split(/\n{2,}/).map((paragraph) => `<p>${esc(paragraph).replaceAll('\n', '<br/>') || '<br/>'}</p>`).join('');
  }).join('') || '<p><br/></p>';
}

function handwritingSvg(strokes: InkStroke[]) {
  if (!strokes.length) return '';
  const paths = strokes.map((source) => {
    const stroke = normalizeExportInkStroke(source);
    const d = stroke.points.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
    return d ? `<path d="${d}" fill="none" stroke="${esc(stroke.color)}" stroke-width="${stroke.width}" stroke-linecap="round" stroke-linejoin="round"/>` : '';
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1414" viewBox="0 0 1000 1414"><rect width="1000" height="1414" fill="#ffffff"/>${paths}</svg>`;
  return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
}

async function svgDataUrlToPng(dataUrl: string) {
  return new Promise<string | null>((resolve) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1000; canvas.height = 1414;
      const context = canvas.getContext('2d');
      if (!context) { resolve(null); return; }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/png'));
    };
    image.onerror = () => resolve(null);
    image.src = dataUrl;
  });
}

async function ensureZip(): Promise<ZipConstructor> {
  const getApi = () => (window as unknown as { JSZip?: ZipBrowserApi }).JSZip;
  if (typeof window === 'undefined') throw new Error('خروجی DOCX فقط در مرورگر قابل ایجاد است.');
  if (getApi()) return getApi() as ZipConstructor;
  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-daftar-jszip="1"]');
    if (existing) {
      if (existing.dataset.loaded === 'true') { resolve(); return; }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('بارگذاری موتور فایل Word ناموفق بود.')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = '/vendor/jszip.min.js';
    script.async = true;
    script.dataset.daftarJszip = '1';
    script.onload = () => { script.dataset.loaded = 'true'; resolve(); };
    script.onerror = () => reject(new Error('فایل داخلی JSZip پیدا نشد. صفحه را تازه‌سازی کنید.'));
    document.head.appendChild(script);
  });
  const api = getApi();
  if (!api) throw new Error('موتور ساخت فایل Word بارگذاری نشد.');
  return api;
}

function normalizeHtml(html: string) {
  const sanitized = sanitizeRichHtml(html || '<p><br/></p>');
  return new DOMParser().parseFromString(sanitized, 'text/html').body;
}

function pageInfoParagraph(text: string, bold = false, color = '6E7783') {
  const style: RunStyle = { fontSize: 9, color, bold, rtl: true, fontFamily: 'Tahoma' };
  return `<w:p>${paragraphProperties({ direction: 'rtl', marginBottom: '5pt' })}${textRun(text, style)}</w:p>`;
}

export async function createNotebookDocx(notebook: Notebook, pages: NotebookPage[], calendar: CalendarType = 'persian') {
  const Zip = await ensureZip();
  const zip = new Zip();
  const paperSize = getNotebookPaperSize(notebook.paperSize);
  const context: ExportContext = { zip, images: [], nextImageId: 1, usedExtensions: new Set(), contentWidthEmu: Math.round((paperSize.widthMm - 30) * EMU_PER_MM) };
  const pageXml: string[] = [];

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex += 1) {
    const page = pages[pageIndex];
    if (pageIndex > 0) pageXml.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    pageXml.push(pageInfoParagraph(page.title || `صفحه ${page.pageNumber}`, true, '243247'));
    const meta = [page.subject ? `موضوع: ${page.subject}` : '', page.teacher ? `استاد/نویسنده: ${page.teacher}` : '', formatCalendarDate(page.pageDate || page.createdAt, calendar)].filter(Boolean).join('    |    ');
    if (meta) pageXml.push(pageInfoParagraph(meta, false, '6E7783'));

    if (page.inkStrokes?.length) {
      const svg = handwritingSvg(page.inkStrokes);
      const png = svg ? await svgDataUrlToPng(svg) : null;
      if (png) pageXml.push(`<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${await addImageRun(png, 'دست‌نوشته صفحه', 88, context)}</w:p>`);
    }

    const html = page.richHtml !== undefined ? page.richHtml : textToHtml(page);
    const body = normalizeHtml(html);
    for (const child of Array.from(body.childNodes)) {
      if (child instanceof Element) pageXml.push(await renderBlock(child, context));
      else if (child.textContent?.trim()) pageXml.push(`<w:p>${textRun(child.textContent || '', { fontFamily: 'Tahoma', fontSize: 11, rtl: true })}</w:p>`);
    }
    if (page.transcriptionText?.trim()) pageXml.push(pageInfoParagraph(`متن دست‌نویس بازبینی‌شده: ${page.transcriptionText}`, false, '40566E'));
    if (page.comment?.trim()) pageXml.push(pageInfoParagraph(`یادداشت: ${page.comment}`, false, '6E7783'));
  }

  const relationships = [
    '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    ...context.images.map((image) => `<Relationship Id="${image.relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${image.fileName}"/>`),
  ].join('');
  const contentTypes = [
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    ...Array.from(context.usedExtensions).map((extension) => `<Default Extension="${extension}" ContentType="${extension === 'jpg' ? 'image/jpeg' : `image/${extension}`}"/>`),
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>',
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
  ].join('');

  const documentXml = `${XML_HEADER}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${pageXml.join('')}<w:sectPr><w:pgSz w:w="${paperSize.docxWidth}" w:h="${paperSize.docxHeight}"/><w:pgMar w:top="850" w:right="850" w:bottom="850" w:left="850" w:header="425" w:footer="425" w:gutter="0"/><w:cols w:num="1"/><w:docGrid w:linePitch="360"/></w:sectPr></w:body></w:document>`;
  const stylesXml = `${XML_HEADER}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Tahoma" w:hAnsi="Tahoma" w:eastAsia="Tahoma" w:cs="Tahoma"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="fa-IR" w:bidi="fa-IR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style></w:styles>`;
  const coreXml = `${XML_HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(notebook.title)}</dc:title><dc:creator>داپ | دفتر الکترونیک پَلمه</dc:creator><cp:lastModifiedBy>داپ</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:created></cp:coreProperties>`;

  zip.file('[Content_Types].xml', `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${contentTypes}</Types>`);
  zip.file('_rels/.rels', `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`);
  zip.file('word/document.xml', documentXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/_rels/document.xml.rels', `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relationships}</Relationships>`);
  zip.file('docProps/core.xml', coreXml);

  const blob = await zip.generateAsync({ type: 'blob', mimeType: DOCX_MIME, compression: 'DEFLATE', compressionOptions: { level: 6 } });
  const safeName = notebook.title.trim().replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60) || 'daftar';
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${safeName}.docx`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 3000);
  return { size: blob.size, images: context.images.length };
}

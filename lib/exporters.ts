import type { InkStroke, Notebook, NotebookPage } from './types';
import type { CalendarType } from './dates';
import { formatCalendarDate } from './dates';
import { imageToken, plainTextFromInlineContent } from './inline-content';
import { sanitizeRichHtml } from './rich-html';
import { getNotebookPaperSize } from './paper-sizes';
import {
  isSafeEmbeddedImageDataUrl,
  normalizeExportFontSize,
  normalizeExportImageWidth,
  normalizeExportInkStroke,
} from './export-utils';

const escapeHtml = (value: string) => value
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function strokesSvg(strokes: InkStroke[] = []) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1414" width="100%" height="auto" role="img" aria-label="دست‌نوشته">${strokes.map((source) => {
    const stroke = normalizeExportInkStroke(source);
    const d = stroke.points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    return d ? `<path d="${d}" fill="none" stroke="${escapeHtml(stroke.color)}" stroke-width="${stroke.width}" stroke-linecap="round" stroke-linejoin="round"/>` : '';
  }).join('')}</svg>`;
}

function renderInlineContent(page: NotebookPage) {
  const content = page.content || '';
  const imageMap = new Map((page.images || []).map((image) => [image.id, image]));
  const used = new Set<string>();
  const pattern = /\[\[\[DAFTAR_IMAGE:([a-zA-Z0-9_-]+)\]\]\]/g;
  let result = '';
  let last = 0;
  let match: RegExpExecArray | null;
  pattern.lastIndex = 0;
  while ((match = pattern.exec(content)) !== null) {
    result += escapeHtml(content.slice(last, match.index)).replaceAll('\n', '<br>');
    const image = imageMap.get(match[1]);
    if (image && isSafeEmbeddedImageDataUrl(image.dataUrl)) {
      const width = normalizeExportImageWidth(image.widthPercent);
      result += `<figure class="inline-image" style="width:${width}%"><img src="${image.dataUrl}" alt="${escapeHtml(typeof image.name === 'string' ? image.name.slice(0, 200) : 'تصویر')}"><figcaption>${escapeHtml(typeof image.name === 'string' ? image.name.slice(0, 200) : 'تصویر')}</figcaption></figure>`;
      used.add(image.id);
    }
    last = match.index + match[0].length;
  }
  result += escapeHtml(content.slice(last)).replaceAll('\n', '<br>');
  const legacyImages = (page.images || []).filter((image) => !used.has(image.id) && isSafeEmbeddedImageDataUrl(image.dataUrl));
  if (legacyImages.length) {
    result += legacyImages.map((image) => `<figure class="inline-image" style="width:${normalizeExportImageWidth(image.widthPercent)}%"><img src="${image.dataUrl}" alt="${escapeHtml(image.name)}"><figcaption>${escapeHtml(image.name)}</figcaption></figure>`).join('');
  }
  return result;
}

export function createNotebookHtml(notebook: Notebook, pages: NotebookPage[], calendar: CalendarType = 'persian') {
  const allowedPageStyles = new Set(['ruled', 'ruled-narrow', 'ruled-wide', 'grid', 'dotted', 'english-two-line', 'english-three-line', 'plain']);
  const pageStyle = notebook.pageStyle && allowedPageStyles.has(notebook.pageStyle) ? notebook.pageStyle : 'ruled';
  const paperSize = getNotebookPaperSize(notebook.paperSize);
  const body = pages.map((page) => `
    <section class="page page-style-${pageStyle}">
      <header><strong>${escapeHtml(notebook.title)}</strong><span>${escapeHtml(formatCalendarDate(page.pageDate || page.createdAt, calendar))}</span></header>
      <h2>${escapeHtml(page.title || `صفحه ${page.pageNumber}`)}</h2>
      <div class="metadata">${page.subject ? `موضوع: ${escapeHtml(page.subject)}` : ''}${page.teacher ? `　 |　 استاد: ${escapeHtml(page.teacher)}` : ''}</div>
      <div class="writing-layout" data-paper-size="${paperSize.id}">
        ${page.inkStrokes?.length ? `<div class="ink">${strokesSvg(page.inkStrokes)}</div>` : ''}
        <div class="content" style="font-size:${normalizeExportFontSize(page.fontSize)}pt;color:${/^#[0-9a-f]{6}$/i.test(page.textColor || '') ? page.textColor : '#28394c'}">${page.richHtml !== undefined ? sanitizeRichHtml(page.richHtml) : renderInlineContent(page)}</div>
      </div>
      ${page.transcriptionText ? `<aside class="transcription"><strong>متن تشخیص‌شده:</strong><br>${escapeHtml(page.transcriptionText).replaceAll('\n', '<br>')}</aside>` : ''}
      ${page.comment ? `<aside>یادداشت: ${escapeHtml(page.comment)}</aside>` : ''}
      <footer>صفحه ${page.pageNumber}</footer>
    </section>`).join('');
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>${escapeHtml(notebook.title)}</title>
    <style>
      @page{size:${paperSize.widthMm}mm ${paperSize.heightMm}mm;margin:15mm}*{box-sizing:border-box}body{font-family:Tahoma,Arial,sans-serif;color:#243247;margin:0;direction:rtl}
      .page{width:${paperSize.widthMm - 30}mm;min-height:${paperSize.heightMm - 30}mm;position:relative;page-break-after:always;padding:0 0 16mm}
      .page:last-child{page-break-after:auto}header{display:flex;justify-content:space-between;border-bottom:1px solid #ddd;padding:0 0 8mm;color:#6e7783;font-size:10pt}
      h2{font-size:14pt;margin:8mm 0 3mm}.metadata{font-size:9pt;color:#777;margin-bottom:6mm}.content{font-size:12pt;line-height:2.1;white-space:normal;overflow-wrap:anywhere;min-height:40mm}
      .content table{border-collapse:collapse;width:100%;margin:4mm 0;break-inside:avoid}.content td,.content th{border:1px solid #aeb8c4;padding:2mm;vertical-align:top}.content img{max-width:100%;height:auto}.inline-image{display:block;margin:4mm auto;text-align:center;max-width:100%;break-inside:avoid}.inline-image img{display:block;max-width:100%;max-height:90mm;margin:auto;object-fit:contain}.inline-image figcaption{font-size:8pt;color:#777}
      .writing-layout{display:flex;flex-direction:column;gap:5mm;min-height:calc(${paperSize.heightMm - 72}mm)}.ink{height:calc(${Math.max(70, Math.round((paperSize.heightMm - 72) * 0.72))}mm);min-height:35mm;border:1px solid #eee;margin:0;overflow:hidden}.ink svg{display:block;width:100%;height:100%;max-height:none}.content{flex:1;min-height:38mm}.page aside{border-top:1px solid #ddd;padding-top:3mm;margin-top:5mm;font-size:9pt;color:#666}
      footer{position:absolute;bottom:0;left:0;right:0;border-top:1px solid #ddd;padding-top:3mm;color:#888;font-size:9pt}
      .page-style-ruled{background-image:repeating-linear-gradient(to bottom,transparent 0 31px,rgba(92,145,196,.22) 31px 32px,transparent 32px 34px);background-position:0 145px;background-repeat:repeat-y}
      .page-style-ruled-narrow{background-image:repeating-linear-gradient(to bottom,transparent 0 22px,rgba(92,145,196,.2) 22px 23px,transparent 23px 25px);background-position:0 145px;background-repeat:repeat-y}
      .page-style-ruled-wide{background-image:repeating-linear-gradient(to bottom,transparent 0 40px,rgba(92,145,196,.22) 40px 41px,transparent 41px 44px);background-position:0 145px;background-repeat:repeat-y}
      .page-style-grid{background-image:linear-gradient(rgba(92,145,196,.17) 1px,transparent 1px),linear-gradient(90deg,rgba(92,145,196,.17) 1px,transparent 1px);background-size:24px 24px;background-position:0 145px}
      .page-style-dotted{background-image:radial-gradient(rgba(92,145,196,.28) 1px,transparent 1.2px);background-size:18px 18px;background-position:0 145px}
      .page-style-english-two-line{background-color:#fff;background-image:repeating-linear-gradient(to bottom,rgba(43,111,174,.58) 0 1px,transparent 1px 48px,rgba(43,111,174,.58) 48px 49px,transparent 49px 64px);background-size:100% 64px;background-position:0 145px;background-repeat:repeat-y}
      .page-style-english-three-line{background-color:#fff;background-image:repeating-linear-gradient(to bottom,rgba(43,111,174,.58) 0 1px,transparent 1px 24px,rgba(104,157,205,.42) 24px 25px,transparent 25px 48px,rgba(43,111,174,.58) 48px 49px,transparent 49px 64px);background-size:100% 64px;background-position:0 145px;background-repeat:repeat-y}
      @media print{.page{background-color:#fff!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
      @media screen{body{background:#edf0f4;padding:18px}.page{background-color:white;max-width:${paperSize.widthMm}mm;margin:0 auto 18px;padding:15mm;box-shadow:0 2px 12px #0001;min-height:${paperSize.heightMm}mm}}
    </style></head><body>${body}</body></html>`;
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob(['\ufeff', content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename; anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

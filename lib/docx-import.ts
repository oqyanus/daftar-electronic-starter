export type ImportedWordPage = { html: string; text: string };
export type ImportedWordDocument = { title: string; pages: ImportedWordPage[]; images: number; ignoredHeadersFooters: boolean };

type ZipEntry = { async(type: 'string'): Promise<string>; async(type: 'uint8array'): Promise<Uint8Array>; dir?: boolean };
type ZipArchive = { file(path: string): ZipEntry | null };
type JSZipConstructor = { loadAsync(data: ArrayBuffer): Promise<ZipArchive> };
declare global { interface Window { JSZip?: JSZipConstructor } }

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
let jsZipLoad: Promise<void> | null = null;

async function ensureJsZip() {
  if (typeof window === 'undefined') throw new Error('واردسازی Word فقط در مرورگر انجام می‌شود.');
  if (window.JSZip) return;
  if (!jsZipLoad) {
    jsZipLoad = new Promise((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>('script[data-daftar-jszip="1"]');
      if (existing) {
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error('بارگذاری ابزار بازکردن Word ناموفق بود.')), { once: true });
        return;
      }
      const script = document.createElement('script');
      script.src = '/vendor/jszip.min.js';
      script.async = true;
      script.dataset.daftarJszip = '1';
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('فایل داخلی واردسازی Word پیدا نشد. یک‌بار صفحه را تازه‌سازی کنید.'));
      document.head.appendChild(script);
    });
  }
  await jsZipLoad;
  if (!window.JSZip) throw new Error('کتابخانه بازکردن فایل DOCX بارگذاری نشد.');
}

const local = (element: Element | null, name: string) => element?.getElementsByTagNameNS(W, name)[0] ?? null;
const direct = (element: Element, name: string) => Array.from(element.children).find((child) => child.namespaceURI === W && child.localName === name) ?? null;
const attr = (element: Element | null, name: string) => element?.getAttributeNS(W, name) ?? element?.getAttribute(`w:${name}`) ?? null;
const textOf = (element: Element) => Array.from(element.getElementsByTagNameNS(W, 't')).map((item) => item.textContent || '').join('');
const esc = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function parseXml(value: string, label: string) {
  const parsed = new DOMParser().parseFromString(value, 'application/xml');
  if (parsed.getElementsByTagName('parsererror').length) throw new Error(`ساختار بخش ${label} در فایل Word معتبر نیست.`);
  return parsed;
}

function normalizeTarget(target: string) {
  const cleaned = target.replaceAll('\\', '/');
  if (cleaned.startsWith('/')) return cleaned.replace(/^\/+/, '');
  const pieces = cleaned.split('/');
  const stack = ['word'];
  for (const part of pieces) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop(); else stack.push(part);
  }
  return stack.join('/');
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, Math.min(index + chunk, bytes.length)));
  }
  return btoa(binary);
}

function getImageMime(path: string) {
  const extension = path.split('.').pop()?.toLowerCase();
  const map: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' };
  return map[extension || ''] || 'application/octet-stream';
}

function relationMap(xml: Document) {
  const output = new Map<string, string>();
  Array.from(xml.getElementsByTagName('*')).filter((node) => node.localName === 'Relationship').forEach((node) => {
    const id = node.getAttribute('Id');
    const target = node.getAttribute('Target');
    const mode = node.getAttribute('TargetMode');
    if (id && target && mode !== 'External') output.set(id, normalizeTarget(target));
  });
  return output;
}

function enabledOnOff(element: Element | null) {
  if (!element) return false;
  const value = (attr(element, 'val') || '1').toLowerCase();
  return !['0', 'false', 'off', 'none'].includes(value);
}

function mergeCssDeclarations(...sources: string[]) {
  const properties = new Map<string, string>();
  for (const source of sources) {
    for (const item of source.split(';')) {
      const colon = item.indexOf(':');
      if (colon <= 0) continue;
      const name = item.slice(0, colon).trim().toLowerCase();
      const value = item.slice(colon + 1).trim();
      if (name && value) properties.set(name, value);
    }
  }
  return Array.from(properties, ([name, value]) => `${name}:${value}`).join(';');
}

function runStyleFromProperties(props: Element | null) {
  if (!props) return '';
  const css: string[] = [];
  const bold = direct(props, 'b');
  if (bold) css.push(`font-weight:${enabledOnOff(bold) ? 700 : 400}`);
  const italic = direct(props, 'i');
  if (italic) css.push(`font-style:${enabledOnOff(italic) ? 'italic' : 'normal'}`);
  const underline = direct(props, 'u');
  if (underline) css.push(`text-decoration:${attr(underline, 'val') === 'none' ? 'none' : 'underline'}`);
  const strike = direct(props, 'strike');
  if (strike) css.push(`text-decoration:${enabledOnOff(strike) ? 'line-through' : 'none'}`);
  const color = direct(props, 'color');
  const rawColor = attr(color, 'val');
  if (rawColor && /^[0-9a-f]{6}$/i.test(rawColor)) css.push(`color:#${rawColor}`);
  const highlight = direct(props, 'highlight');
  const rawHighlight = attr(highlight, 'val');
  const highlightColors: Record<string, string> = { yellow: '#ffff00', green: '#92d050', cyan: '#00b0f0', magenta: '#e5b8d1', red: '#ff0000', blue: '#00b0f0', darkYellow: '#ffc000', darkGreen: '#00b050', darkBlue: '#0070c0', darkRed: '#c00000', lightGray: '#d9e1f2', darkGray: '#a6a6a6', black: '#000000' };
  if (rawHighlight && highlightColors[rawHighlight]) css.push(`background-color:${highlightColors[rawHighlight]}`);
  const size = Number(attr(direct(props, 'sz'), 'val'));
  if (Number.isFinite(size) && size > 0) css.push(`font-size:${Math.min(72, Math.max(6, size / 2))}pt`);
  const fonts = direct(props, 'rFonts');
  // Preserve the font selected for complex scripts (Persian/Arabic) first,
  // then retain the separate Latin and East-Asian fallbacks from Word.
  const fontCandidates = [attr(fonts, 'cs'), attr(fonts, 'eastAsia'), attr(fonts, 'hAnsi'), attr(fonts, 'ascii')]
    .filter((value): value is string => Boolean(value && value.length <= 80 && !/[;{}<>`]/u.test(value)));
  const orderedFonts = [...new Set(fontCandidates)];
  if (orderedFonts.length) css.push(`font-family:${orderedFonts.map((name) => `"${name.replaceAll('\"', '')}"`).join(', ')},Tahoma,Arial,sans-serif`);
  const vertical = direct(props, 'vertAlign');
  if (vertical && attr(vertical, 'val') === 'superscript') css.push('vertical-align:super;font-size:smaller');
  if (vertical && attr(vertical, 'val') === 'subscript') css.push('vertical-align:sub;font-size:smaller');
  return css.join(';');
}

function runStyle(run: Element) {
  return runStyleFromProperties(direct(run, 'rPr'));
}

function paragraphStyle(paragraph: Element) {
  const props = direct(paragraph, 'pPr');
  if (!props) return { css: '', breakBefore: false, sectionBreakAfter: false };
  const css: string[] = [];
  const jc = attr(direct(props, 'jc'), 'val');
  if (jc === 'center') css.push('text-align:center');
  else if (jc === 'right' || jc === 'end') css.push('text-align:right');
  else if (jc === 'left' || jc === 'start') css.push('text-align:left');
  else if (jc === 'both' || jc === 'distribute') css.push('text-align:justify');
  const spacing = direct(props, 'spacing');
  const before = Number(attr(spacing, 'before'));
  const after = Number(attr(spacing, 'after'));
  const line = Number(attr(spacing, 'line'));
  if (before > 0) css.push(`margin-top:${Math.min(48, before / 20)}pt`);
  if (after > 0) css.push(`margin-bottom:${Math.min(48, after / 20)}pt`);
  if (line > 0 && line < 600) css.push(`line-height:${Math.max(1, line / 240).toFixed(2)}`);
  const indent = direct(props, 'ind');
  const left = Number(attr(indent, 'left'));
  const right = Number(attr(indent, 'right'));
  if (left > 0) css.push(`margin-left:${Math.min(120, left / 20)}pt`);
  if (right > 0) css.push(`margin-right:${Math.min(120, right / 20)}pt`);
  const styleId = attr(direct(props, 'pStyle'), 'val') || '';
  if (/heading\s*1/i.test(styleId)) css.push('font-size:20pt;font-weight:700;color:#16365c;margin-top:16pt;margin-bottom:9pt');
  if (/heading\s*2/i.test(styleId)) css.push('font-size:16pt;font-weight:700;color:#285987;margin-top:12pt;margin-bottom:7pt');
  if (/heading\s*3/i.test(styleId)) css.push('font-size:13pt;font-weight:700;color:#547493;margin-top:10pt;margin-bottom:5pt');
  return { css: css.join(';'), breakBefore: Boolean(direct(props, 'pageBreakBefore')), sectionBreakAfter: Boolean(direct(props, 'sectPr')) };
}

function buildParagraphRunStyles(stylesXml: Document | null) {
  const definitions = new Map<string, { basedOn: string; runCss: string }>();
  let defaultRunCss = '';
  if (!stylesXml) return { defaultRunCss, paragraphRunStyles: new Map<string, string>() };
  const defaults = stylesXml.getElementsByTagNameNS(W, 'docDefaults')[0] || null;
  const runDefaults = defaults ? direct(defaults, 'rPrDefault') : null;
  const defaultRunProperties = runDefaults ? direct(runDefaults, 'rPr') : (defaults ? direct(defaults, 'rPr') : null);
  defaultRunCss = runStyleFromProperties(defaultRunProperties);
  for (const style of Array.from(stylesXml.getElementsByTagNameNS(W, 'style'))) {
    if (attr(style, 'type') !== 'paragraph') continue;
    const id = attr(style, 'styleId');
    if (!id) continue;
    definitions.set(id, {
      basedOn: attr(direct(style, 'basedOn'), 'val') || '',
      runCss: runStyleFromProperties(direct(style, 'rPr')),
    });
  }
  const resolved = new Map<string, string>();
  const resolve = (id: string, visiting = new Set<string>()): string => {
    if (!id || visiting.has(id)) return '';
    const cached = resolved.get(id);
    if (cached !== undefined) return cached;
    const definition = definitions.get(id);
    if (!definition) return '';
    const nextVisiting = new Set(visiting);
    nextVisiting.add(id);
    const css = mergeCssDeclarations(resolve(definition.basedOn, nextVisiting), definition.runCss);
    resolved.set(id, css);
    return css;
  };
  for (const id of definitions.keys()) resolve(id);
  return { defaultRunCss, paragraphRunStyles: resolved };
}

type RenderContext = { archive: ZipArchive; relationships: Map<string, string>; imageCount: { value: number }; imageBytes: { value: number }; numbering: Map<string, string>; listCounters: Map<string, number>; defaultRunCss: string; paragraphRunStyles: Map<string, string> };
async function renderDrawing(node: Element, context: RenderContext) {
  const blip = node.getElementsByTagNameNS(A, 'blip')[0];
  const relationId = blip?.getAttributeNS(R, 'embed') || blip?.getAttribute('r:embed');
  if (!relationId) return '';
  const path = context.relationships.get(relationId);
  if (!path) return '';
  const file = context.archive.file(path);
  if (!file) return '';
  const bytes = await file.async('uint8array');
  context.imageBytes.value += bytes.length;
  if (context.imageBytes.value > 40 * 1024 * 1024) throw new Error('حجم مجموع تصاویر داخل سند از سقف ۴۰ مگابایت بیشتر است.');
  const mime = getImageMime(path);
  if (!mime.startsWith('image/')) return '';
  const extent = node.getElementsByTagNameNS(WP, 'extent')[0];
  const widthEmu = Number(extent?.getAttribute('cx') || 0);
  const widthMm = widthEmu > 0 ? Math.min(170, Math.max(20, widthEmu / 36000)) : 120;
  const docPr = node.getElementsByTagNameNS(WP, 'docPr')[0];
  const alt = docPr?.getAttribute('descr') || docPr?.getAttribute('title') || 'تصویر واردشده از Word';
  context.imageCount.value += 1;
  return `<img src="data:${mime};base64,${bytesToBase64(bytes)}" alt="${esc(alt)}" style="display:block;width:min(100%,${widthMm}mm);height:auto;max-width:100%;margin:8px auto"/>`;
}

async function renderRunLike(node: Element, context: RenderContext, inheritedRunCss = '') {
  if (node.namespaceURI === W && node.localName === 'r') {
    const css = mergeCssDeclarations(inheritedRunCss, runStyle(node));
    let content = '';
    for (const child of Array.from(node.children)) {
      if (child.namespaceURI === W && child.localName === 't') content += esc(child.textContent || '');
      else if (child.namespaceURI === W && child.localName === 'tab') content += '&emsp;&emsp;';
      else if (child.namespaceURI === W && child.localName === 'br') {
        const type = attr(child, 'type');
        content += type === 'page' ? '' : '<br/>';
      } else if (child.namespaceURI === W && (child.localName === 'drawing' || child.localName === 'pict')) content += await renderDrawing(child, context);
    }
    return css ? `<span style="${css}">${content}</span>` : content;
  }
  if (node.namespaceURI === W && node.localName === 'hyperlink') {
    let content = '';
    for (const child of Array.from(node.children)) if (child.namespaceURI === W && child.localName === 'r') content += await renderRunLike(child, context, inheritedRunCss);
    return `<span>${content}</span>`;
  }
  if (node.namespaceURI === W && node.localName === 'sdt') {
    const content = direct(node, 'sdtContent');
    if (!content) return '';
    return await renderInlineChildren(content, context, inheritedRunCss);
  }
  return '';
}

async function renderInlineChildren(parent: Element, context: RenderContext, inheritedRunCss = '') {
  let output = '';
  for (const child of Array.from(parent.children)) {
    if (child.namespaceURI === W && ['r', 'hyperlink', 'sdt'].includes(child.localName)) output += await renderRunLike(child, context, inheritedRunCss);
  }
  return output;
}

function paragraphText(paragraph: Element) {
  let value = textOf(paragraph);
  value = value.replace(/\s+/g, ' ').trim();
  return value;
}

function estimateHtmlHeight(html: string, text: string) {
  const imageCount = (html.match(/<img\b/g) || []).length;
  const tableRows = (html.match(/<tr\b/g) || []).length;
  const chars = text.length;
  const lines = Math.max(1, Math.ceil(chars / 82));
  const imageHeight = imageCount * 240;
  const tableHeight = tableRows * 34 + Math.ceil(chars / 55) * 17;
  return Math.max(28, lines * 27 + imageHeight + tableHeight);
}

async function renderParagraph(paragraph: Element, context: RenderContext) {
  const para = paragraphStyle(paragraph);
  const pPr = direct(paragraph, 'pPr');
  const styleId = attr(direct(pPr || paragraph, 'pStyle'), 'val') || '';
  const inheritedRunCss = mergeCssDeclarations(context.defaultRunCss, context.paragraphRunStyles.get(styleId) || '', runStyleFromProperties(direct(pPr || paragraph, 'rPr')));
  let html = await renderInlineChildren(paragraph, context, inheritedRunCss);
  if (!html.trim()) html = '&nbsp;';
  let text = paragraphText(paragraph);
  const numPr = direct(direct(paragraph, 'pPr') || paragraph, 'numPr');
  const numId = attr(direct(numPr || paragraph, 'numId'), 'val');
  let marker = '';
  if (numId) {
    const format = context.numbering.get(numId) || 'decimal';
    if (format === 'bullet') marker = '•';
    else { const next = (context.listCounters.get(numId) || 0) + 1; context.listCounters.set(numId, next); marker = `${next}.`; }
    html = `<span style="display:inline-block;min-width:24px;font-weight:600">${marker}</span> ${html}`;
    text = `${marker} ${text}`;
  }
  const pageBreakAfter = Array.from(paragraph.getElementsByTagNameNS(W, 'br')).some((node) => attr(node, 'type') === 'page')
    || paragraph.getElementsByTagNameNS(W, 'lastRenderedPageBreak').length > 0;
  const css = para.css ? ` style="${para.css}"` : '';
  const styleName = attr(direct(direct(paragraph, 'pPr') || paragraph, 'pStyle'), 'val') || '';
  const tag = /heading\s*1/i.test(styleName) ? 'h1' : /heading\s*2/i.test(styleName) ? 'h2' : /heading\s*3/i.test(styleName) ? 'h3' : 'p';
  return { html: `<${tag}${css}>${html}</${tag}>`, text, height: estimateHtmlHeight(html, text), breakBefore: para.breakBefore, breakAfter: pageBreakAfter || para.sectionBreakAfter };
}

async function renderTable(table: Element, context: RenderContext) {
  const rows = Array.from(table.children).filter((child) => child.namespaceURI === W && child.localName === 'tr');
  const renderedRows: string[] = [];
  const plainRows: string[] = [];
  for (const row of rows) {
    const cells = Array.from(row.children).filter((child) => child.namespaceURI === W && child.localName === 'tc');
    const renderedCells: string[] = [];
    const textCells: string[] = [];
    for (const cell of cells) {
      const content: string[] = [];
      const pNodes = Array.from(cell.children).filter((child) => child.namespaceURI === W && child.localName === 'p');
      for (const paragraph of pNodes) {
        const block = await renderParagraph(paragraph, context);
        content.push(block.html);
      }
      const gridSpan = attr(direct(direct(cell, 'tcPr') || cell, 'gridSpan'), 'val');
      const colspan = Number(gridSpan) > 1 ? ` colspan="${Math.min(12, Number(gridSpan))}"` : '';
      const shading = direct(direct(cell, 'tcPr') || cell, 'shd');
      const fill = attr(shading, 'fill');
      const bg = fill && /^[0-9a-f]{6}$/i.test(fill) ? `background-color:#${fill};` : '';
      const vAlign = attr(direct(direct(cell, 'tcPr') || cell, 'vAlign'), 'val');
      const vertical = vAlign === 'center' ? 'vertical-align:middle;' : 'vertical-align:top;';
      renderedCells.push(`<td${colspan} style="border:1px solid #aeb8c4;padding:6px 8px;${bg}${vertical}">${content.join('')}</td>`);
      textCells.push(textOf(cell));
    }
    renderedRows.push(`<tr>${renderedCells.join('')}</tr>`);
    plainRows.push(textCells.join(' | '));
  }
  const tableHtml = `<table style="border-collapse:collapse;width:100%;margin:10px 0;table-layout:auto;direction:rtl"><tbody>${renderedRows.join('')}</tbody></table>`;
  const text = plainRows.join(' | ');
  return { html: tableHtml, text, height: Math.max(48, rows.length * 36 + Math.ceil(text.length / 60) * 15), breakBefore: false, breakAfter: false };
}

function pageHeightPixels(documentXml: Document) {
  const section = documentXml.getElementsByTagNameNS(W, 'sectPr')[0];
  const pageSize = direct(section || documentXml.documentElement, 'pgSz');
  const margins = direct(section || documentXml.documentElement, 'pgMar');
  const heightTwips = Number(attr(pageSize, 'h')) || 16838;
  const top = Number(attr(margins, 'top')) || 1440;
  const bottom = Number(attr(margins, 'bottom')) || 1440;
  const points = Math.max(300, heightTwips / 20 - top / 20 - bottom / 20);
  return Math.max(620, Math.min(1250, points * 1.333));
}

function paginate(blocks: Array<{ html: string; text: string; height: number; breakBefore: boolean; breakAfter: boolean }>, maxHeight: number) {
  const pages: ImportedWordPage[] = [];
  let html: string[] = [];
  let text: string[] = [];
  let height = 0;
  const flush = () => {
    if (html.length || pages.length === 0) {
      const pageHtml = html.join('\n');
      pages.push({ html: pageHtml || '<p></p>', text: text.join('\n').trim() });
    }
    html = []; text = []; height = 0;
  };
  for (const block of blocks) {
    if (block.breakBefore && html.length) flush();
    if (html.length && height + block.height > maxHeight) flush();
    html.push(block.html);
    if (block.text) text.push(block.text);
    height += block.height;
    if (block.breakAfter) flush();
  }
  if (html.length || pages.length === 0) flush();
  return pages;
}

export async function importDocxFile(file: File): Promise<ImportedWordDocument> {
  if (!file.name.toLowerCase().endsWith('.docx')) throw new Error('فقط فایل Word با پسوند DOCX پشتیبانی می‌شود.');
  if (file.size > 50 * 1024 * 1024) throw new Error('حجم فایل بیش از ۵۰ مگابایت است.');
  await ensureJsZip();
  const archive = await window.JSZip!.loadAsync(await file.arrayBuffer());
  const documentFile = archive.file('word/document.xml');
  if (!documentFile) throw new Error('بخش اصلی سند Word (document.xml) پیدا نشد.');
  const documentXml = parseXml(await documentFile.async('string'), 'سند اصلی');
  const relFile = archive.file('word/_rels/document.xml.rels');
  const relationships = relFile ? relationMap(parseXml(await relFile.async('string'), 'پیوندهای سند')) : new Map<string, string>();
  const body = documentXml.getElementsByTagNameNS(W, 'body')[0];
  if (!body) throw new Error('بدنه سند Word خالی یا نامعتبر است.');
  const numberingFile = archive.file('word/numbering.xml');
  const numbering = new Map<string, string>();
  if (numberingFile) {
    const numberingXml = parseXml(await numberingFile.async('string'), 'شماره‌گذاری');
    const abstractFormats = new Map<string, string>();
    for (const abstract of Array.from(numberingXml.getElementsByTagNameNS(W, 'abstractNum'))) {
      const abstractId = attr(abstract, 'abstractNumId');
      const level = abstract.getElementsByTagNameNS(W, 'lvl')[0];
      const format = attr(direct(level || abstract, 'numFmt'), 'val') || 'decimal';
      if (abstractId) abstractFormats.set(abstractId, format);
    }
    for (const num of Array.from(numberingXml.getElementsByTagNameNS(W, 'num'))) {
      const numId = attr(num, 'numId');
      const abstractId = attr(direct(num, 'abstractNumId'), 'val');
      if (numId) numbering.set(numId, abstractFormats.get(abstractId || '') || 'decimal');
    }
  }
  const stylesFile = archive.file('word/styles.xml');
  const stylesXml = stylesFile ? parseXml(await stylesFile.async('string'), 'سبک‌های نوشتار') : null;
  const wordStyles = buildParagraphRunStyles(stylesXml);
  const context: RenderContext = { archive, relationships, imageCount: { value: 0 }, imageBytes: { value: 0 }, numbering, listCounters: new Map<string, number>(), defaultRunCss: wordStyles.defaultRunCss, paragraphRunStyles: wordStyles.paragraphRunStyles };
  const blocks: Array<{ html: string; text: string; height: number; breakBefore: boolean; breakAfter: boolean }> = [];
  for (const child of Array.from(body.children)) {
    if (child.namespaceURI !== W) continue;
    if (child.localName === 'p') blocks.push(await renderParagraph(child, context));
    if (child.localName === 'tbl') blocks.push(await renderTable(child, context));
  }
  const pages = paginate(blocks, pageHeightPixels(documentXml));
  const title = file.name.replace(/\.docx$/i, '').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) || 'سند واردشده از Word';
  return { title, pages, images: context.imageCount.value, ignoredHeadersFooters: true };
}

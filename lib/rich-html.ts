const ALLOWED_TAGS = new Set([
  'P', 'DIV', 'SPAN', 'BR', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'SUB', 'SUP',
  'H1', 'H2', 'H3', 'H4', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TFOOT',
  'TR', 'TH', 'TD', 'CAPTION', 'COLGROUP', 'COL', 'IMG', 'BLOCKQUOTE', 'PRE',
  'CODE', 'A', 'HR', 'FIGURE', 'FIGCAPTION', 'FONT'
]);

const ALLOWED_STYLE = new Set([
  'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'font-style',
  'font-variant', 'text-decoration', 'text-align', 'text-indent', 'vertical-align',
  'line-height', 'letter-spacing', 'word-spacing', 'word-break', 'white-space',
  'margin', 'margin-left', 'margin-right', 'margin-top', 'margin-bottom',
  'padding', 'padding-left', 'padding-right', 'padding-top', 'padding-bottom',
  'border', 'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-collapse', 'border-spacing', 'border-color', 'border-style', 'border-width',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'width', 'min-width', 'max-width', 'height', 'min-height', 'max-height',
  'table-layout', 'list-style-type', 'direction', 'unicode-bidi'
]);

const GENERIC_FONT_FAMILIES = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'emoji', 'math', 'fangsong']);

function splitFontFamilyList(value: string) {
  const names: string[] = [];
  let quote = '';
  let current = '';
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if ((char === '"' || char === "'") && value[index - 1] !== '\\') {
      if (!quote) quote = char;
      else if (quote === char) quote = '';
      current += char;
    } else if (char === ',' && !quote) {
      if (current.trim()) names.push(current.trim());
      current = '';
    } else current += char;
  }
  if (current.trim()) names.push(current.trim());
  return names.map((name) => name.replace(/^(["'])(.*)\1$/u, '$2').trim())
    .filter((name) => name.length > 0 && name.length <= 140 && !/[;{}<>`]/u.test(name));
}

function cssFontFamily(name: string) {
  const cleaned = name.replaceAll('\\', '').replaceAll('"', '').trim();
  if (GENERIC_FONT_FAMILIES.has(cleaned.toLowerCase())) return cleaned.toLowerCase();
  return `"${cleaned.replaceAll('"', '\\"')}"`;
}

function normalizeWordDeclarations(value: string) {
  const aliases: Record<string, string> = {
    'mso-bidi-font-size': 'font-size',
    'mso-para-margin-left': 'margin-left',
    'mso-para-margin-right': 'margin-right',
    'mso-para-margin-top': 'margin-top',
    'mso-para-margin-bottom': 'margin-bottom',
    'mso-line-height-alt': 'line-height',
    'mso-padding-alt': 'padding',
    'background': 'background-color',
  };
  const fontFamilies: { bidi: string[]; hansi: string[]; ascii: string[]; eastAsia: string[]; regular: string[] } = {
    bidi: [], hansi: [], ascii: [], eastAsia: [], regular: [],
  };
  const declarations = value
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(';')
    .map((rule) => rule.trim())
    .filter(Boolean)
    .map((rule) => {
      const colon = rule.indexOf(':');
      if (colon < 1) return '';
      const originalProperty = rule.slice(0, colon).trim().toLowerCase();
      const val = rule.slice(colon + 1).trim().replace(/!important\s*$/i, '').trim();
      if (!val || /url\s*\(|expression\s*\(|javascript:|vbscript:|behavior\s*:|@import/i.test(val)) return '';

      // Word declares separate font families for Persian/Arabic (bidi), Latin,
      // and East Asian scripts. Keep these names instead of letting the last
      // mso-* declaration silently replace the font used for all characters.
      if (originalProperty === 'mso-bidi-font-family') { fontFamilies.bidi.push(...splitFontFamilyList(val)); return ''; }
      if (originalProperty === 'mso-hansi-font-family') { fontFamilies.hansi.push(...splitFontFamilyList(val)); return ''; }
      if (originalProperty === 'mso-ascii-font-family') { fontFamilies.ascii.push(...splitFontFamilyList(val)); return ''; }
      if (originalProperty === 'mso-fareast-font-family') { fontFamilies.eastAsia.push(...splitFontFamilyList(val)); return ''; }
      if (originalProperty === 'font-family') { fontFamilies.regular.push(...splitFontFamilyList(val)); return ''; }

      const property = aliases[originalProperty] || originalProperty;
      if (!ALLOWED_STYLE.has(property)) return '';
      // Word sometimes emits a bare "windowtext" color which is not portable.
      if ((property === 'color' || property === 'background-color') && /^(windowtext|window|auto)$/i.test(val)) return '';
      return `${property}:${val}`;
    })
    .filter(Boolean);

  const uniqueFonts = [...fontFamilies.bidi, ...fontFamilies.eastAsia, ...fontFamilies.hansi, ...fontFamilies.ascii, ...fontFamilies.regular]
    .map((font) => font.trim())
    .filter((font, index, all) => font && all.indexOf(font) === index && font.length <= 140 && !/[;{}<>`]/u.test(font));
  if (uniqueFonts.length) declarations.push(`font-family:${uniqueFonts.map(cssFontFamily).join(', ')}`);
  return declarations.join(';');
}

function buildWordStyleMaps(parsed: Document) {
  const classStyles = new Map<string, string[]>();
  const tagStyles = new Map<string, string[]>();
  for (const styleElement of Array.from(parsed.querySelectorAll('style'))) {
    const css = styleElement.textContent || '';
    const rules = css.matchAll(/([^{}]+)\{([^{}]*)\}/g);
    for (const match of rules) {
      const selectors = match[1].replace(/<!--[\s\S]*?-->/g, '').trim();
      const declarations = normalizeWordDeclarations(match[2]);
      if (!declarations) continue;
      for (const selector of selectors.split(',')) {
        const classes = selector.match(/\.([\w-]+)/g) || [];
        for (const token of classes) {
          const key = token.slice(1).toLowerCase();
          const values = classStyles.get(key) || [];
          values.push(declarations);
          classStyles.set(key, values);
        }
        const tag = selector.trim().match(/^(?:html\s+)?(body|p|div|span|table|td|th|li|h[1-6])(?:\b|\.)/i)?.[1];
        if (tag) {
          const key = tag.toLowerCase();
          const values = tagStyles.get(key) || [];
          values.push(declarations);
          tagStyles.set(key, values);
        }
      }
    }
  }
  return { classStyles, tagStyles };
}

function setStyleDeclarations(element: Element, declarations: string[]) {
  // Re-normalize all Word class, tag and inline declarations together. This is
  // important because Word may place the Persian font in mso-bidi-font-family
  // while its inline font-family contains only the Latin fallback.
  const current = element.getAttribute('style') || '';
  const merged = normalizeWordDeclarations([...declarations, current].filter(Boolean).join(';'));
  if (merged) element.setAttribute('style', merged);
}

/** Converts the class-based CSS used by Microsoft Word's clipboard HTML to inline styles. */
export function normalizeWordClipboardHtml(input: string, pastedImageDataUrls: string[] = []) {
  if (typeof window === 'undefined' || !input) return '';
  const parsed = new DOMParser().parseFromString(input, 'text/html');
  const { classStyles, tagStyles } = buildWordStyleMaps(parsed);

  for (const element of Array.from(parsed.body.querySelectorAll('*'))) {
    const tag = element.tagName.toLowerCase();
    const declarations: string[] = [...(tagStyles.get(tag) || [])];
    for (const className of Array.from(element.classList || [])) declarations.push(...(classStyles.get(className.toLowerCase()) || []));

    const attributeStyles: string[] = [];
    const align = element.getAttribute('align');
    if (align && /^(left|right|center|justify)$/i.test(align)) attributeStyles.push(`text-align:${align.toLowerCase()}`);
    const background = element.getAttribute('bgcolor');
    if (background && /^(#[0-9a-f]{3,8}|[a-z]{3,20})$/i.test(background)) attributeStyles.push(`background-color:${background}`);
    const width = element.getAttribute('width');
    if (width && /^(\d+(?:\.\d+)?)(px|pt|%)?$/i.test(width)) attributeStyles.push(`width:${width.match(/%|px|pt/i) ? width : `${width}px`}`);
    const height = element.getAttribute('height');
    if (height && /^(\d+(?:\.\d+)?)(px|pt|%)?$/i.test(height)) attributeStyles.push(`height:${height.match(/%|px|pt/i) ? height : `${height}px`}`);
    const valign = element.getAttribute('valign');
    if (valign && /^(top|middle|bottom|baseline)$/i.test(valign)) attributeStyles.push(`vertical-align:${valign.toLowerCase() === 'middle' ? 'middle' : valign.toLowerCase()}`);
    const border = element.getAttribute('border');
    if (border && /^\d{1,2}$/.test(border) && Number(border) > 0 && ['table', 'td', 'th'].includes(tag)) attributeStyles.push(`border:${Math.min(4, Number(border))}px solid #888`);
    if (tag === 'font') {
      const face = element.getAttribute('face');
      if (face && /^[\p{L}\p{N}\s,'"-]{1,140}$/u.test(face)) attributeStyles.push(`font-family:"${face.replaceAll('\"', '')}"`);
      const color = element.getAttribute('color');
      if (color && /^(#[0-9a-f]{3,8}|[a-z]{3,20})$/i.test(color)) attributeStyles.push(`color:${color}`);
      const size = Number(element.getAttribute('size'));
      const legacyFontSizes: Record<number, string> = { 1: '8pt', 2: '10pt', 3: '12pt', 4: '14pt', 5: '18pt', 6: '24pt', 7: '32pt' };
      if (legacyFontSizes[size]) attributeStyles.push(`font-size:${legacyFontSizes[size]}`);
    }

    if (declarations.length || attributeStyles.length) setStyleDeclarations(element, [...declarations, ...attributeStyles]);

    if (tag === 'img') {
      const image = element as HTMLImageElement;
      const src = image.getAttribute('src') || '';
      if (!/^data:image\//i.test(src) && pastedImageDataUrls.length) {
        const replacement = pastedImageDataUrls.shift();
        if (replacement) image.setAttribute('src', replacement);
      }
    }

    // Word's empty o:p placeholders add unnecessary vertical gaps in browser editors.
    if (element.namespaceURI === 'http://www.w3.org/1999/xhtml' && element.tagName.toLowerCase() === 'o:p' && !element.textContent?.trim()) {
      element.remove();
    }
  }

  const bodyStyles = tagStyles.get('body') || [];
  if (bodyStyles.length) setStyleDeclarations(parsed.body, bodyStyles);

  // Some Word clipboard variants expose bitmap data separately from the HTML body.
  // If the HTML contains no image node, append those images at the insertion point rather than lose them.
  if (pastedImageDataUrls.length && !parsed.body.querySelector('img')) {
    for (const src of pastedImageDataUrls) {
      const paragraph = parsed.createElement('p');
      const image = parsed.createElement('img');
      image.src = src;
      image.alt = 'تصویر کپی‌شده از Word';
      image.style.cssText = 'display:block;max-width:100%;height:auto;margin:8px auto';
      paragraph.appendChild(image);
      parsed.body.appendChild(paragraph);
    }
  }

  // Remove metadata/style/script blocks before sanitization; the CSS has already been inlined.
  parsed.querySelectorAll('style,script,meta,link,title,xml').forEach((element) => element.remove());
  const bodyStyle = safeStyle(parsed.body.getAttribute('style') || '');
  const bodyContent = parsed.body.innerHTML;
  return bodyStyle ? `<div style="${bodyStyle}">${bodyContent}</div>` : bodyContent;
}

function safeStyle(value: string) {
  return normalizeWordDeclarations(value);
}

export function sanitizeRichHtml(input: string) {
  if (typeof window === 'undefined' || !input) return '';
  const parsed = new DOMParser().parseFromString(input, 'text/html');
  const cleanNode = (node: Node): Node | null => {
    if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.textContent || '');
    if (!(node instanceof HTMLElement)) return null;
    if (node.tagName === 'SCRIPT' || node.tagName === 'STYLE' || node.tagName === 'META' || node.tagName === 'LINK') return null;
    if (!ALLOWED_TAGS.has(node.tagName)) {
      const fragment = document.createDocumentFragment();
      Array.from(node.childNodes).forEach((child) => {
        const cleaned = cleanNode(child);
        if (cleaned) fragment.appendChild(cleaned);
      });
      return fragment;
    }
    const clean = document.createElement(node.tagName.toLowerCase());
    const style = safeStyle(node.getAttribute('style') || '');
    if (style) clean.setAttribute('style', style);
    const language = node.getAttribute('lang') || '';
    if (/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(language)) clean.setAttribute('lang', language);
    const direction = (node.getAttribute('dir') || '').toLowerCase();
    if (['ltr', 'rtl', 'auto'].includes(direction)) clean.setAttribute('dir', direction);
    if (node.tagName === 'IMG') {
      const src = node.getAttribute('src') || '';
      if (!/^data:image\/(png|jpe?g|gif|webp|bmp|svg\+xml);base64,/i.test(src)) return null;
      clean.setAttribute('src', src);
      clean.setAttribute('alt', (node.getAttribute('alt') || 'تصویر').slice(0, 200));
      clean.setAttribute('loading', 'lazy');
      clean.setAttribute('draggable', 'false');
    }
    if (node.tagName === 'A') {
      const href = node.getAttribute('href') || '';
      if (/^(https?:|mailto:)/i.test(href)) {
        clean.setAttribute('href', href);
        clean.setAttribute('target', '_blank');
        clean.setAttribute('rel', 'noopener noreferrer');
      }
    }
    if (node.tagName === 'TD' || node.tagName === 'TH') {
      for (const attribute of ['colspan', 'rowspan']) {
        const value = node.getAttribute(attribute);
        if (value && /^\d{1,2}$/.test(value)) clean.setAttribute(attribute, value);
      }
    }
    if (node.tagName === 'COL') {
      const span = node.getAttribute('span');
      if (span && /^\d{1,2}$/.test(span)) clean.setAttribute('span', span);
    }
    Array.from(node.childNodes).forEach((child) => {
      const cleaned = cleanNode(child);
      if (cleaned) clean.appendChild(cleaned);
    });
    return clean;
  };
  const output = document.createElement('div');
  Array.from(parsed.body.childNodes).forEach((child) => {
    const cleaned = cleanNode(child);
    if (cleaned) output.appendChild(cleaned);
  });
  return output.innerHTML;
}

export function plainTextFromHtml(input: string) {
  if (!input) return '';
  const withBreaks = input
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\s*\/(?:p|div|h[1-6]|li|tr|table|blockquote|pre|figure)\s*>/gi, '\n');
  if (typeof window === 'undefined') return withBreaks.replace(/<[^>]*>/g, ' ').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const parsed = new DOMParser().parseFromString(withBreaks, 'text/html');
  return (parsed.body.textContent || '').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

'use client';

import { ChangeEvent, ClipboardEvent as ReactClipboardEvent, MouseEvent as ReactMouseEvent, forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { AlignCenter, AlignLeft, AlignRight, Bold, ImagePlus, Italic, List, ListOrdered, Redo2, Undo2, Underline, Sigma, X } from 'lucide-react';
import { normalizeWordClipboardHtml, plainTextFromHtml, sanitizeRichHtml } from '@/lib/rich-html';
import katex from 'katex';

export type RichTextEditorHandle = { rememberSelection: () => void; insertCalculationResult: (expression: string, resultText: string) => boolean; insertFormulaText: (formulaText: string) => boolean; undo: () => void; redo: () => void };
type InsertTextRequest = { id: string; text: string };
type Props = { pageId: string; syncKey: number; initialHtml: string; onChange: (html: string, text: string) => void; onBlur: (html: string, text: string) => void; onOverflow: (currentHtml: string, overflowHtml: string) => Promise<void> | void; onUnderflow?: (currentHtml: string, nextPageRemainderHtml: string) => Promise<void> | void; nextPageHtml?: string; layoutKey?: string; insertTextRequest?: InsertTextRequest | null; onInsertTextHandled?: (id: string) => void; autoFocusEnd?: boolean; onAutoFocusEndDone?: () => void; initialCursorOffset?: number; onCaretChange?: (offset: number) => void };

function fileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('خواندن تصویر ناموفق بود.'));
    reader.onerror = () => reject(new Error('خواندن تصویر ناموفق بود.'));
    reader.readAsDataURL(file);
  });
}

function notifyEditor(message: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('daap:editor-message', { detail: { message } }));
}

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function plainTextToHtml(value: string) {
  return value.split(/\r?\n/).map((line) => `<p>${line.trim() ? escapeHtml(line) : '<br/>'}</p>`).join('');
}

type TextSplitPoint = { node: Text; offset: number };
const FLOW_BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'TABLE', 'BLOCKQUOTE', 'PRE', 'FIGURE', 'HR']);

function firstOverflowBlock(root: HTMLElement, bottom: number): HTMLElement | null {
  const hasDirectText = Array.from(root.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && Boolean(node.textContent?.trim()));
  if (hasDirectText) {
    const directTextRange = document.createRange();
    directTextRange.selectNodeContents(root);
    if (directTextRange.getBoundingClientRect().bottom > bottom + 1) return root;
  }
  for (const child of Array.from(root.children)) {
    if (!(child instanceof HTMLElement) || !FLOW_BLOCK_TAGS.has(child.tagName)) continue;
    if (child.tagName === 'TABLE') {
      if (child.getBoundingClientRect().bottom > bottom + 1) return child;
      continue;
    }
    const nestedBlocks = Array.from(child.children).some((nested) => nested instanceof HTMLElement && FLOW_BLOCK_TAGS.has(nested.tagName));
    if (nestedBlocks) {
      const nestedOverflow = firstOverflowBlock(child, bottom);
      if (nestedOverflow) return nestedOverflow;
    }
    if (child.getBoundingClientRect().bottom > bottom + 1) return child;
  }
  return null;
}

function lastTextSplitPoint(block: HTMLElement, pageBottom: number): TextSplitPoint | null {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let last: TextSplitPoint | null = null;
  let current = walker.nextNode();

  while (current) {
    const textNode = current as Text;
    const value = textNode.data;
    if (!value.length) { current = walker.nextNode(); continue; }

    const offsets: number[] = [0];
    for (let index = 0; index < value.length;) {
      const codePoint = value.codePointAt(index);
      index += codePoint !== undefined && codePoint > 0xffff ? 2 : 1;
      offsets.push(index);
    }

    const fits = (offset: number) => {
      if (offset <= 0) return false;
      const range = document.createRange();
      range.setStart(block, 0);
      range.setEnd(textNode, offset);
      const rects = Array.from(range.getClientRects());
      const lastRect = rects[rects.length - 1];
      return Boolean(lastRect && lastRect.height > 0 && lastRect.bottom <= pageBottom + 1);
    };

    let low = 1;
    let high = offsets.length - 1;
    let bestIndex = 0;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      if (fits(offsets[middle])) {
        bestIndex = middle;
        low = middle + 1;
      } else high = middle - 1;
    }

    if (bestIndex > 0) {
      let bestOffset = offsets[bestIndex];
      if (bestOffset < value.length) {
        const lookBackStart = Math.max(0, bestOffset - 100);
        const whitespace = value.slice(lookBackStart, bestOffset).search(/\s[^\s]*$/u);
        if (whitespace >= 0) {
          const candidate = lookBackStart + whitespace + 1;
          if (candidate > 0 && candidate <= bestOffset) bestOffset = candidate;
        }
      }
      last = { node: textNode, offset: bestOffset };
      if (bestOffset < value.length) return last;
    }

    if (bestIndex === 0) return last;
    current = walker.nextNode();
  }
  return last;
}

function rangeHtml(range: Range) {
  const holder = document.createElement('div');
  holder.appendChild(range.cloneContents());
  return holder.innerHTML.trim();
}

function hasRenderableContent(html: string) {
  return Boolean(plainTextFromHtml(html).trim() || /<(?:img|table|hr|svg)\b/i.test(html));
}

function splitBeforeNode(root: HTMLElement, node: HTMLElement) {
  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEndBefore(node);
  const after = document.createRange();
  after.selectNodeContents(root);
  after.setStartBefore(node);
  return { beforeHtml: rangeHtml(before), afterHtml: rangeHtml(after) };
}

function splitAtTextPoint(root: HTMLElement, point: TextSplitPoint) {
  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(point.node, point.offset);
  const after = document.createRange();
  after.selectNodeContents(root);
  after.setStart(point.node, point.offset);
  return { beforeHtml: rangeHtml(before), afterHtml: rangeHtml(after) };
}

function splitTableAtOverflow(root: HTMLElement, table: HTMLElement, bottom: number) {
  const rows = Array.from(table.querySelectorAll('tr'));
  const firstOverflow = rows.find((row) => row.getBoundingClientRect().bottom > bottom + 1);
  if (!firstOverflow) return null;
  const index = rows.indexOf(firstOverflow);
  if (index > 0) return splitBeforeNode(root, firstOverflow);
  return splitBeforeNode(root, table);
}

function splitRichEditorAtPageBoundary(root: HTMLElement) {
  if (root.clientHeight < 120 || root.scrollHeight <= root.clientHeight + 3) return null;
  const previousScrollTop = root.scrollTop;
  root.scrollTop = 0;
  const style = window.getComputedStyle(root);
  const bottomPadding = Number.parseFloat(style.paddingBottom) || 0;
  const rect = root.getBoundingClientRect();
  const visualScale = root.offsetWidth > 0 ? rect.width / root.offsetWidth : 1;
  const pageBottom = rect.top + (root.clientHeight - bottomPadding - 3) * visualScale;
  const target = firstOverflowBlock(root, pageBottom);
  let split: { beforeHtml: string; afterHtml: string } | null = null;
  if (target?.tagName === 'TABLE') split = splitTableAtOverflow(root, target, pageBottom);
  else if (target === root) {
    const point = lastTextSplitPoint(root, pageBottom);
    if (point) split = splitAtTextPoint(root, point);
  } else if (target) {
    if (target.getBoundingClientRect().top >= pageBottom - 1) split = splitBeforeNode(root, target);
    else {
      const point = lastTextSplitPoint(target, pageBottom);
      if (point) split = splitAtTextPoint(root, point);
      else split = splitBeforeNode(root, target);
    }
  }
  root.scrollTop = previousScrollTop;
  if (!split || !hasRenderableContent(split.beforeHtml) || !hasRenderableContent(split.afterHtml)) return null;
  return split;
}

function previewMergeFromNextPage(root: HTMLElement, nextHtml: string) {
  if (!nextHtml || !hasRenderableContent(nextHtml)) return null;
  const originalHtml = root.innerHTML;
  const originalTextLength = plainTextFromHtml(originalHtml).length;
  const holder = document.createElement('div');
  holder.innerHTML = sanitizeRichHtml(nextHtml);
  const fragment = document.createDocumentFragment();
  Array.from(holder.childNodes).forEach((node) => fragment.appendChild(node.cloneNode(true)));
  root.appendChild(fragment);

  const split = splitRichEditorAtPageBoundary(root);
  let result: { mergedHtml: string; remainderHtml: string } | null = null;
  if (!split) {
    result = { mergedHtml: root.innerHTML, remainderHtml: '' };
  } else {
    const mergedTextLength = plainTextFromHtml(split.beforeHtml).length;
    const originalVisualCount = (originalHtml.match(/<(?:img|table|hr)\b/gi) || []).length;
    const mergedVisualCount = (split.beforeHtml.match(/<(?:img|table|hr)\b/gi) || []).length;
    if (mergedTextLength > originalTextLength || mergedVisualCount > originalVisualCount) {
      result = { mergedHtml: split.beforeHtml, remainderHtml: split.afterHtml };
    }
  }
  root.innerHTML = originalHtml;
  return result;
}

const RichTextEditor = forwardRef<RichTextEditorHandle, Props>(function RichTextEditor({ pageId, syncKey, initialHtml, onChange, onBlur, onOverflow, onUnderflow, nextPageHtml, layoutKey, insertTextRequest, onInsertTextHandled, autoFocusEnd = false, onAutoFocusEndDone, initialCursorOffset = 0, onCaretChange }: Props, forwardedRef) {
  const editor = useRef<HTMLDivElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const imageWidthInput = useRef<HTMLInputElement>(null);
  const selectedImage = useRef<HTMLImageElement | null>(null);
  const savedRange = useRef<Range | null>(null);
  const onCaretChangeRef = useRef(onCaretChange);
  onCaretChangeRef.current = onCaretChange;
  const paginationFrame = useRef<number | null>(null);
  const changeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const paginationBusy = useRef(false);
  const underflowBusy = useRef(false);
  const handledInsertId = useRef<string | null>(null);
  const [hasSelectedImage, setHasSelectedImage] = useState(false);

  // Math formula modal state
  const [isMathModalOpen, setIsMathModalOpen] = useState(false);
  const [mathInput, setMathInput] = useState('');

  function checkPageOverflow() {
    const root = editor.current;
    if (!root || paginationBusy.current) return;
    const split = splitRichEditorAtPageBoundary(root);
    if (!split) {
      if (!onUnderflow || !nextPageHtml || underflowBusy.current) return;
      const merge = previewMergeFromNextPage(root, nextPageHtml);
      if (!merge) return;
      underflowBusy.current = true;
      paginationBusy.current = true;
      const originalHtml = root.innerHTML;
      root.innerHTML = sanitizeRichHtml(merge.mergedHtml);
      const mergedHtml = root.innerHTML;
      onChange(mergedHtml, plainTextFromHtml(mergedHtml));
      void Promise.resolve(onUnderflow(mergedHtml, sanitizeRichHtml(merge.remainderHtml)))
        .catch(() => {
          if (editor.current) {
            editor.current.innerHTML = sanitizeRichHtml(originalHtml);
            onChange(editor.current.innerHTML, plainTextFromHtml(editor.current.innerHTML));
          }
        })
        .finally(() => {
          underflowBusy.current = false;
          paginationBusy.current = false;
        });
      return;
    }
    paginationBusy.current = true;
    const originalHtml = root.innerHTML;
    root.innerHTML = sanitizeRichHtml(split.beforeHtml);
    root.scrollTop = 0;
    const currentHtml = root.innerHTML;
    const currentText = plainTextFromHtml(currentHtml);
    onChange(currentHtml, currentText);
    void Promise.resolve(onOverflow(currentHtml, sanitizeRichHtml(split.afterHtml)))
      .catch(() => {
        if (editor.current) {
          editor.current.innerHTML = sanitizeRichHtml(originalHtml);
          onChange(editor.current.innerHTML, plainTextFromHtml(editor.current.innerHTML));
        }
      })
      .finally(() => {
        paginationBusy.current = false;
      });
  }

  function scheduleOverflowCheck() {
    if (paginationFrame.current !== null) cancelAnimationFrame(paginationFrame.current);
    paginationFrame.current = requestAnimationFrame(() => {
      paginationFrame.current = null;
      checkPageOverflow();
    });
  }

  useEffect(() => {
    if (editor.current) editor.current.innerHTML = sanitizeRichHtml(initialHtml);
    selectedImage.current = null;
    paginationBusy.current = false;
    setHasSelectedImage(false);
    if (imageWidthInput.current) imageWidthInput.current.value = '70';
    if (editor.current) {
      const root = editor.current;
      const range = document.createRange();
      if (autoFocusEnd) {
        range.selectNodeContents(root);
        range.collapse(false);
        onAutoFocusEndDone?.();
      } else {
        const wanted = Math.max(0, Math.floor(initialCursorOffset || 0));
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let remaining = wanted;
        let node = walker.nextNode() as Text | null;
        let target: Text | null = null;
        let targetOffset = 0;
        while (node) {
          if (remaining <= node.length) { target = node; targetOffset = remaining; break; }
          remaining -= node.length;
          node = walker.nextNode() as Text | null;
        }
        if (target) range.setStart(target, targetOffset);
        else { range.selectNodeContents(root); range.collapse(false); }
        range.collapse(true);
      }
      root.focus({ preventScroll: true });
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      savedRange.current = range.cloneRange();
      const targetElement = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer as Element : range.startContainer.parentElement;
      targetElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    const frame = requestAnimationFrame(() => scheduleOverflowCheck());
    const imageListeners = new Map<HTMLImageElement, () => void>();
    const root = editor.current;
    const attachImageListeners = () => {
      if (!root) return;
      for (const image of Array.from(root.querySelectorAll('img'))) {
        if (imageListeners.has(image)) continue;
        const listener = () => scheduleOverflowCheck();
        image.addEventListener('load', listener);
        imageListeners.set(image, listener);
      }
    };
    const resizeObserver = root && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => scheduleOverflowCheck())
      : null;
    const mutationObserver = root && typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => {
          attachImageListeners();
          scheduleOverflowCheck();
        })
      : null;
    if (root) {
      resizeObserver?.observe(root);
      mutationObserver?.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'style'] });
      attachImageListeners();
    }
    if (document.fonts?.ready) {
      void document.fonts.ready.then(() => scheduleOverflowCheck()).catch(() => undefined);
    }
    window.addEventListener('resize', scheduleOverflowCheck);
    const captureDocumentSelection = () => rememberSelection();
    document.addEventListener('selectionchange', captureDocumentSelection);
    return () => {
      document.removeEventListener('selectionchange', captureDocumentSelection);
      cancelAnimationFrame(frame);
      if (paginationFrame.current !== null) cancelAnimationFrame(paginationFrame.current);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener('resize', scheduleOverflowCheck);
      imageListeners.forEach((listener, image) => image.removeEventListener('load', listener));
    };
  }, [pageId, syncKey, autoFocusEnd]);

  useEffect(() => {
    const first = requestAnimationFrame(() => {
      const second = requestAnimationFrame(() => scheduleOverflowCheck());
      paginationFrame.current = second;
    });
    return () => {
      cancelAnimationFrame(first);
      if (paginationFrame.current !== null) cancelAnimationFrame(paginationFrame.current);
    };
  }, [nextPageHtml, layoutKey]);

  function emitChange() {
    if (changeTimer.current) {
      clearTimeout(changeTimer.current);
      changeTimer.current = null;
    }
    if (!editor.current) return;
    const html = editor.current.innerHTML;
    onChange(html, plainTextFromHtml(html));
    scheduleOverflowCheck();
  }

  function scheduleChange() {
    if (changeTimer.current) clearTimeout(changeTimer.current);
    changeTimer.current = setTimeout(() => {
      changeTimer.current = null;
      if (!editor.current) return;
      const html = editor.current.innerHTML;
      onChange(html, plainTextFromHtml(html));
    }, 90);
    scheduleOverflowCheck();
  }

  function handleEditorBlur() {
    if (changeTimer.current) {
      clearTimeout(changeTimer.current);
      changeTimer.current = null;
    }
    const html = editor.current?.innerHTML ?? '';
    onBlur(html, plainTextFromHtml(html));
  }

  function rememberSelection() {
    const root = editor.current;
    if (!root) return;
    const selection = window.getSelection();
    if (selection?.rangeCount && selection.anchorNode && root.contains(selection.anchorNode)) {
      savedRange.current = selection.getRangeAt(0).cloneRange();
      const offsetRange = document.createRange();
      offsetRange.selectNodeContents(root);
      offsetRange.setEnd(selection.anchorNode, selection.anchorOffset);
      onCaretChangeRef.current?.(offsetRange.toString().length);
    }
  }

  function getSavedOrEndRange(): Range | null {
    const root = editor.current;
    if (!root) return null;
    if (savedRange.current && root.contains(savedRange.current.commonAncestorContainer)) {
      return savedRange.current.cloneRange();
    }
    const range = document.createRange();
    range.selectNodeContents(root);
    range.collapse(false);
    return range;
  }

  function restoreSelection() {
    if (!editor.current) return;
    const selection = window.getSelection();
    const range = getSavedOrEndRange();
    if (!range) return;
    selection?.removeAllRanges();
    selection?.addRange(range);
  }

  function insertCalculationResult(_expression: string, resultText: string): boolean {
    const root = editor.current;
    if (!root || !resultText) return false;
    root.focus({ preventScroll: true });
    const selection = window.getSelection();
    const range = getSavedOrEndRange();
    if (!range) return false;

    let insertionText = resultText;
    if (range.collapsed) {
      const startNode = range.startContainer;
      const startElement = startNode.nodeType === Node.ELEMENT_NODE
        ? startNode as Element
        : startNode.parentElement;
      const block = startElement?.closest('p,div,li,td,th,h1,h2,h3,h4,h5,h6,blockquote,pre') || root;
      const prefixRange = document.createRange();
      prefixRange.setStart(block, 0);
      prefixRange.setEnd(range.startContainer, range.startOffset);
      const textBeforeCaret = prefixRange.toString();

      const tailRange = document.createRange();
      tailRange.setStart(range.startContainer, range.startOffset);
      tailRange.setEnd(block, block.childNodes.length);
      const textAfterCaret = tailRange.toString();
      const equalsAhead = textAfterCaret.match(/^[\s\u00a0]*=([\s\u00a0]*)/u);

      if (equalsAhead) {
        const targetAbsoluteOffset = textBeforeCaret.length + equalsAhead[0].length;
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        let remaining = targetAbsoluteOffset;
        let targetNode: Text | null = null;
        let targetOffset = 0;
        let current = walker.nextNode();
        while (current) {
          const textNode = current as Text;
          if (remaining <= textNode.data.length) {
            targetNode = textNode;
            targetOffset = remaining;
            break;
          }
          remaining -= textNode.data.length;
          current = walker.nextNode();
        }
        if (targetNode) {
          range.setStart(targetNode, targetOffset);
          range.collapse(true);
        }
        if (!equalsAhead[1]) insertionText = ` ${resultText}`;
      } else {
        insertionText = textBeforeCaret.trimEnd().endsWith('=') ? ` ${resultText}` : ` = ${resultText}`;
      }
    }

    selection?.removeAllRanges();
    selection?.addRange(range);
    const inserted = document.execCommand('insertText', false, insertionText);
    if (!inserted) {
      const fallbackRange = selection?.rangeCount ? selection.getRangeAt(0) : range;
      fallbackRange.deleteContents();
      const node = document.createTextNode(insertionText);
      fallbackRange.insertNode(node);
      fallbackRange.setStartAfter(node);
      fallbackRange.collapse(true);
      selection?.removeAllRanges();
      selection?.addRange(fallbackRange);
    }
    rememberSelection();
    emitChange();
    return true;
  }

  function insertFormulaText(formulaText: string): boolean {
    const root = editor.current;
    if (!root || !formulaText) return false;
    root.focus({ preventScroll: true });
    const selection = window.getSelection();
    const range = getSavedOrEndRange();
    if (!range) return false;
    selection?.removeAllRanges();
    selection?.addRange(range);
    const inserted = document.execCommand('insertText', false, formulaText);
    if (!inserted) {
      const fallbackRange = selection?.rangeCount ? selection.getRangeAt(0) : range;
      fallbackRange.deleteContents();
      const node = document.createTextNode(formulaText);
      fallbackRange.insertNode(node);
      fallbackRange.setStartAfter(node);
      fallbackRange.collapse(true);
      selection?.removeAllRanges();
      selection?.addRange(fallbackRange);
    }
    rememberSelection();
    emitChange();
    return true;
  }

  function runHistoryCommand(name: 'undo' | 'redo') {
    const root = editor.current;
    if (!root) return;
    root.focus({ preventScroll: true });
    restoreSelection();
    document.execCommand(name);
    rememberSelection();
    emitChange();
  }

  useImperativeHandle(forwardedRef, () => ({
    rememberSelection,
    insertCalculationResult,
    insertFormulaText,
    undo: () => runHistoryCommand('undo'),
    redo: () => runHistoryCommand('redo'),
  }));

  useEffect(() => {
    if (!insertTextRequest || handledInsertId.current === insertTextRequest.id) return;
    handledInsertId.current = insertTextRequest.id;
    insertCalculationResult('', insertTextRequest.text);
    onInsertTextHandled?.(insertTextRequest.id);
  }, [insertTextRequest?.id]);

  function insertHtmlAtSavedRange(html: string) {
    if (!editor.current || !html) return;
    editor.current.focus();
    restoreSelection();
    document.execCommand('insertHTML', false, html);
    rememberSelection();
    emitChange();
  }

  function command(name: string, value?: string) {
    editor.current?.focus();
    restoreSelection();
    document.execCommand(name, false, value);
    rememberSelection();
    emitChange();
  }

  function openImagePicker() {
    rememberSelection();
    imageInput.current?.click();
  }

  async function insertImages(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []).filter((file) => file.type.startsWith('image/'));
    if (!editor.current || files.length === 0) return;
    const tooLarge = files.filter((file) => file.size > 8 * 1024 * 1024);
    if (tooLarge.length) notifyEditor('تصویرهای بزرگ‌تر از ۸ مگابایت وارد نشدند.');
    const accepted = files.filter((file) => file.size <= 8 * 1024 * 1024).slice(0, 10);
    try {
      const snippets = await Promise.all(accepted.map(async (file) => {
        const dataUrl = await fileAsDataUrl(file);
        return `<p><img src="${dataUrl}" alt="${escapeHtml(file.name)}" style="display:block;width:70%;max-width:100%;height:auto;margin:8px auto"/></p>`;
      }));
      if (!snippets.length) return;
      insertHtmlAtSavedRange(snippets.join(''));
      window.getSelection()?.collapseToEnd();
      rememberSelection();
    } catch (error) {
      notifyEditor(error instanceof Error ? error.message : 'افزودن تصویر ناموفق بود.');
    } finally {
      event.target.value = '';
    }
  }

  async function handlePaste(event: ReactClipboardEvent<HTMLDivElement>) {
    const clipboard = event.clipboardData;
    const html = clipboard.getData('text/html');
    const plain = clipboard.getData('text/plain');
    const imageFiles = Array.from(clipboard.items)
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null && file.size <= 8 * 1024 * 1024)
      .slice(0, 10);

    if (!html && imageFiles.length === 0) return;
    event.preventDefault();

    const selection = window.getSelection();
    const insertionRange = selection?.rangeCount && editor.current?.contains(selection.anchorNode)
      ? selection.getRangeAt(0).cloneRange()
      : null;
    savedRange.current = insertionRange;

    try {
      const imageDataUrls = await Promise.all(imageFiles.map((file) => fileAsDataUrl(file)));
      const normalized = html ? normalizeWordClipboardHtml(html, [...imageDataUrls]) : '';
      const cleaned = sanitizeRichHtml(normalized || (plain ? plainTextToHtml(plain) : imageDataUrls.map((src) => `<p><img src="${src}" alt="تصویر کپی‌شده" style="max-width:100%;height:auto"/></p>`).join('')));
      if (!cleaned.trim()) {
        if (plain.trim()) insertHtmlAtSavedRange(plainTextToHtml(plain));
        return;
      }
      insertHtmlAtSavedRange(cleaned);
      rememberSelection();
    } catch (error) {
      const fallback = plain ? plainTextToHtml(plain) : '';
      if (fallback) insertHtmlAtSavedRange(sanitizeRichHtml(fallback));
      notifyEditor(error instanceof Error ? `پیست قالب‌بندی‌شده کامل انجام نشد: ${error.message}` : 'پیست قالب‌بندی‌شده انجام نشد.');
    }
  }

  function onEditorClick(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    const image = target.closest('img');
    selectedImage.current = image instanceof HTMLImageElement ? image : null;
    setHasSelectedImage(Boolean(selectedImage.current));
    if (selectedImage.current && imageWidthInput.current) {
      const width = Number.parseFloat(selectedImage.current.style.width);
      imageWidthInput.current.value = String(Number.isFinite(width) ? Math.min(100, Math.max(15, width)) : 70);
    }
    rememberSelection();
  }

  function updateSelectedImageWidthLive(value: number) {
    if (!selectedImage.current || !editor.current?.contains(selectedImage.current)) return;
    selectedImage.current.style.width = `${Math.min(100, Math.max(15, value))}%`;
    selectedImage.current.style.maxWidth = '100%';
    selectedImage.current.style.height = 'auto';
  }

  function commitSelectedImageWidth() {
    const value = Number(imageWidthInput.current?.value || 70);
    updateSelectedImageWidthLive(value);
    emitChange();
  }

  // --- Math Formula Logic ---
  function insertMathFormula() {
    if (!mathInput.trim()) {
      setIsMathModalOpen(false);
      return;
    }
    try {
      const html = katex.renderToString(mathInput, {
        throwOnError: false,
        displayMode: false,
      });
      // Wrap in a contenteditable=false span so the user can't accidentally delete parts of the formula
      const mathSpan = `<span contenteditable="false" class="katex-embed" style="direction:ltr; display:inline-block; vertical-align:middle; margin: 0 4px;">${html}</span>`;
      insertHtmlAtSavedRange(mathSpan);
      setIsMathModalOpen(false);
      setMathInput('');
    } catch (error) {
      notifyEditor('فرمول وارد شده معتبر نیست.');
    }
  }

  return <div className="rich-editor-shell">
    <div className="rich-editor-tools" aria-label="ابزارهای قالب‌بندی متن">
      <button type="button" title="واگرد آخرین تغییر" aria-label="واگرد" onMouseDown={(event) => event.preventDefault()} onClick={() => command('undo')}><Undo2 size={15}/></button>
      <button type="button" title="بازانجام تغییر" aria-label="بازانجام" onMouseDown={(event) => event.preventDefault()} onClick={() => command('redo')}><Redo2 size={15}/></button>
      <button type="button" title="پررنگ" onMouseDown={(event) => event.preventDefault()} onClick={() => command('bold')}><Bold size={15}/></button>
      <button type="button" title="مورب" onMouseDown={(event) => event.preventDefault()} onClick={() => command('italic')}><Italic size={15}/></button>
      <button type="button" title="زیرخط" onMouseDown={(event) => event.preventDefault()} onClick={() => command('underline')}><Underline size={15}/></button>
      <button type="button" title="فهرست نشانه‌دار" onMouseDown={(event) => event.preventDefault()} onClick={() => command('insertUnorderedList')}><List size={15}/></button>
      <button type="button" title="فهرست شماره‌دار" onMouseDown={(event) => event.preventDefault()} onClick={() => command('insertOrderedList')}><ListOrdered size={15}/></button>
      <button type="button" title="راست‌چین" onMouseDown={(event) => event.preventDefault()} onClick={() => command('justifyRight')}><AlignRight size={15}/></button>
      <button type="button" title="وسط‌چین" onMouseDown={(event) => event.preventDefault()} onClick={() => command('justifyCenter')}><AlignCenter size={15}/></button>
      <button type="button" title="چپ‌چین" onMouseDown={(event) => event.preventDefault()} onClick={() => command('justifyLeft')}><AlignLeft size={15}/></button>
      <label className="rich-color" title="رنگ متن"><span>رنگ</span><input type="color" onMouseDown={rememberSelection} onChange={(event) => command('foreColor', event.target.value)} /></label>
      
      {/* New Math Button */}
      <button type="button" className="rich-insert-image" title="درج فرمول ریاضی" onMouseDown={(event) => { event.preventDefault(); rememberSelection(); }} onClick={() => setIsMathModalOpen(true)}><Sigma size={15}/><span>فرمول</span></button>
      
      <button type="button" className="rich-insert-image" title="درج تصویر در محل نشانگر" onMouseDown={(event) => event.preventDefault()} onClick={openImagePicker}><ImagePlus size={15}/><span>درج تصویر</span></button>
      <input ref={imageInput} type="file" accept="image/*" multiple hidden onChange={insertImages}/>
      <label className="rich-color rich-image-width" title="اندازه تصویر انتخاب‌شده"><span>اندازه تصویر</span><input ref={imageWidthInput} type="range" min="15" max="100" defaultValue={70} disabled={!hasSelectedImage} onInput={(event) => updateSelectedImageWidthLive(Number(event.currentTarget.value))} onPointerUp={commitSelectedImageWidth} onKeyUp={commitSelectedImageWidth} onBlur={commitSelectedImageWidth}/></label>
    </div>
    
    {/* Math Modal */}
    {isMathModalOpen && (
      <div className="modal-backdrop" style={{ zIndex: 1000 }}>
        <section className="settings-modal" dir="ltr" style={{ maxWidth: '400px' }}>
          <div className="modal-heading" style={{ display: 'flex', justifyContent: 'space-between' }}>
             <div style={{display: 'flex', alignItems: 'center', gap: '8px'}}>
                <Sigma size={20} />
                <h2 style={{margin: 0, fontSize: '1.2rem'}}>درج فرمول علمی</h2>
             </div>
             <button onClick={() => setIsMathModalOpen(false)} style={{background: 'none', border: 'none', cursor: 'pointer'}}><X size={20}/></button>
          </div>
          <p style={{ fontSize: '0.9rem', color: '#666', marginTop: '10px' }}>کد فرمول خود را با استاندارد LaTeX وارد کنید (مثلاً: <code>\frac{1}{2}</code> یا <code>E=mc^2</code>).</p>
          <input 
            dir="ltr" 
            value={mathInput} 
            onChange={(e) => setMathInput(e.target.value)} 
            placeholder="e.g., \sqrt{x^2 + y^2}" 
            style={{ width: '100%', padding: '10px', fontFamily: 'monospace', marginTop: '10px', borderRadius: '4px', border: '1px solid #ccc' }}
            autoFocus
            onKeyDown={(e) => { if (e.key === 'Enter') insertMathFormula(); }}
          />
          <div style={{ marginTop: '15px', padding: '10px', background: '#f9f9f9', borderRadius: '4px', minHeight: '40px', display: 'flex', alignItems: 'center', justifyContent: 'center', overflowX: 'auto' }}>
             {mathInput ? <span dangerouslySetInnerHTML={{ __html: katex.renderToString(mathInput, { throwOnError: false }) }} /> : <span style={{color: '#aaa'}}>پیش‌نمایش فرمول...</span>}
          </div>
          <div className="modal-actions" style={{ marginTop: '20px' }}>
            <button className="primary" onClick={insertMathFormula} style={{ width: '100%' }}>درج در متن</button>
          </div>
        </section>
      </div>
    )}

    <div
      ref={editor}
      className="rich-text-canvas"
      contentEditable
      suppressContentEditableWarning
      spellCheck={false}
      autoCorrect="off"
      autoCapitalize="off"
      lang="en"
      dir="auto"
      data-placeholder="متن سند را اینجا ویرایش کنید…"
      onInput={() => { rememberSelection(); scheduleChange(); }}
      onBlur={handleEditorBlur}
      onMouseUp={rememberSelection}
      onKeyUp={rememberSelection}
      onClick={onEditorClick}
      onPaste={handlePaste}
    />
  </div>;
});

export default RichTextEditor;
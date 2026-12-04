'use client';

import { ChangeEvent, ClipboardEvent as ReactClipboardEvent, type CSSProperties, FormEvent, PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  BookOpen, Cloud, CloudOff, FilePlus2, FolderOpen, Laptop, Plus, Search, Smartphone, Tablet,
  Trash2, Printer, FileText, Edit3, RotateCcw,
  Eraser, PenLine, Undo2, Redo2, ShieldCheck, UserRound, X, FileDown, BookMarked, ImagePlus, CalendarDays, Calculator as CalculatorIcon, FileUp,
  Archive, FolderUp, AppWindow, Palette, LogOut, Sparkles, LockKeyhole,
} from 'lucide-react';
import {
  exportLocalDocument, importLocalDocument, listNotebooks, listPages, listTrash, permanentlyDeleteTrash,
  renameNotebook, restoreTrash, saveNotebook, saveNotebookAndPages, savePage, trashNotebook, trashPage,
  listFormulas, saveFormula, deleteFormula,
} from '@/lib/local-db';
import { createNotebookHtml, downloadTextFile } from '@/lib/exporters';
import type { FormulaDomain, FormulaEntry, InkPoint, InkStroke, Notebook, NotebookPage, NotebookPageStyle, NotebookPaperSize, PageImage, TrashRecord } from '@/lib/types';
import { NOTEBOOK_PAGE_STYLES } from '@/lib/page-styles';
import { NOTEBOOK_PAPER_SIZES } from '@/lib/paper-sizes';
import { CALENDAR_LABELS, formatCalendarDate, type CalendarType } from '@/lib/dates';
import { getUserPreferences, saveUserPreferences, type HomeTheme } from '@/lib/preferences';
import { evaluateExpression, findCalculationInText, formatCalculationResult } from '@/lib/calculator';
import { composeInlineContent, imageToken, splitInlineContent, type InlinePart, plainTextFromInlineContent } from '@/lib/inline-content';
import { importDocxFile } from '@/lib/docx-import';
import { createNotebookDocx } from '@/lib/docx-export';
import {
  createInkRecognitionRequest,
  sendInkRecognitionRequest,
  validateNativeInkResult,
  validateNativeInkModelStatus,
  requestInkModelStatus,
  downloadInkModel,
  type InkRecognitionLanguage,
  type NativeInkModelState,
} from '@/lib/ink-recognition';
import { normalizeWordClipboardHtml, plainTextFromHtml, sanitizeRichHtml } from '@/lib/rich-html';
import RichTextEditor, { type RichTextEditorHandle } from '@/components/RichTextEditor';
import LocalVaultTransferDialog from '@/components/LocalVaultTransferDialog';
import CloudSyncDialog from '@/components/CloudSyncDialog';

const palette = ['#d9a441', '#5b8def', '#42a58a', '#a17ad1', '#df806c'];
const inkColors = ['#172b45', '#174ea6', '#26845b', '#a33b3b', '#111111'];
const makeId = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const today = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
const calendarFilename = (calendar: CalendarType) => calendar === 'persian' ? 'shamsi' : calendar === 'islamic' ? 'hijri' : 'gregorian';
const escapeHtml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\"', '&quot;').replaceAll("'", '&#39;');
const plainTextFragmentToHtml = (value: string) => value.split(/\n{2,}/).map((paragraph) => `<p>${escapeHtml(paragraph).replaceAll('\n', '<br/>') || '<br/>'}</p>`).join('');
const fileAsDataUrl = (file: File) => new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('خواندن تصویر کلیپ‌بورد ناموفق بود.')); reader.onerror = () => reject(new Error('خواندن تصویر کلیپ‌بورد ناموفق بود.')); reader.readAsDataURL(file); });

type SearchResult = { notebookId: string; pageId: string; notebookTitle: string; title: string; excerpt: string };
type DevicePreview = 'mobile' | 'tablet' | 'desktop';
type BeforeInstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }> };
type AppDialog =
  | { kind: 'prompt'; title: string; message: string; value: string; resolve: (value: string | null) => void }
  | { kind: 'confirm'; title: string; message: string; resolve: (value: boolean) => void };
const faCollator = new Intl.Collator('fa', { sensitivity: 'base', numeric: true });
const PAPER_COLORS = [
  { title: 'سفید گرم', color: '#fffefa' },
  { title: 'کرم بسیار ملایم', color: '#fff7e9' },
  { title: 'آبی مه‌آلود', color: '#f0f7ff' },
  { title: 'سبز نعنایی روشن', color: '#f0faf4' },
  { title: 'یاسی روشن', color: '#f7f3ff' },
  { title: 'صورتی بسیار ملایم', color: '#fff4f8' },
  { title: 'خاکستری روشن', color: '#f5f7fa' },
  { title: 'سفید خالص', color: '#ffffff' },
];
const HOME_THEMES: { id: HomeTheme; title: string; description: string; color: string }[] = [
  { id: 'lavender', title: 'یاسی آرام', description: 'لطیف و مینیمال', color: '#dcd5f6' },
  { id: 'mint', title: 'نعنایی', description: 'تازه و روشن', color: '#cceee3' },
  { id: 'rose', title: 'صورتی ملایم', description: 'گرم و دلنشین', color: '#f4d8e5' },
  { id: 'sky', title: 'آبی آسمانی', description: 'آرام و خنک', color: '#d4e8fa' },
  { id: 'sand', title: 'کرم طبیعی', description: 'گرم و کلاسیک', color: '#f0e3c9' },
];

function strokePath(stroke: InkStroke) {
  return stroke.points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ');
}

function isLegacyAutoContinuation(previous: NotebookPage, next: NotebookPage) {
  // v0.3.5 did not mark auto-created pages. Its overflow routine assigned the
  // exact same timestamp to the updated source page and the new continuation,
  // while imported/manual pages have their own matching create/update times.
  return next.autoContinuation !== false
    && next.title === `صفحه ${next.pageNumber}`
    && next.createdAt === previous.updatedAt
    && previous.createdAt !== previous.updatedAt
    && !next.subject && !next.teacher && !next.comment;
}

export default function NotebookApp() {
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [activeNotebook, setActiveNotebook] = useState<Notebook | null>(null);
  const [pages, setPages] = useState<NotebookPage[]>([]);
  const [activePage, setActivePage] = useState<NotebookPage | null>(null);
  const activePageRef = useRef<NotebookPage | null>(null);
  const preferredPageIdRef = useRef<string | null>(null);
  activePageRef.current = activePage;
  const [search, setSearch] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [status, setStatus] = useState('آماده');
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<'text' | 'ink'>('text');
  const [devicePreview, setDevicePreview] = useState<DevicePreview>('desktop');
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [appInstalled, setAppInstalled] = useState(false);
  const [homeTheme, setHomeTheme] = useState<HomeTheme>('lavender');
  const [homeCustomColor, setHomeCustomColor] = useState('#f0edff');
  const [paperColor, setPaperColor] = useState('#fffefa');
  const [themeDialogOpen, setThemeDialogOpen] = useState(false);
  const [installHelpOpen, setInstallHelpOpen] = useState(false);
  const [vaultCopyOpen, setVaultCopyOpen] = useState(false);
  const [cloudSyncOpen, setCloudSyncOpen] = useState(false);
  const [appDialog, setAppDialog] = useState<AppDialog | null>(null);
  const [notebookCreateOpen, setNotebookCreateOpen] = useState(false);
  const [newNotebookTitle, setNewNotebookTitle] = useState('دفتر جدید');
  const [newNotebookSubject, setNewNotebookSubject] = useState('یادداشت‌های شخصی');
  const [creatingNotebookCategory, setCreatingNotebookCategory] = useState(false);
  const [newNotebookCustomSubject, setNewNotebookCustomSubject] = useState('');
  const [newNotebookPageStyle, setNewNotebookPageStyle] = useState<NotebookPageStyle>('ruled');
  const [newNotebookPaperSize, setNewNotebookPaperSize] = useState<NotebookPaperSize>('a4');
  const [inkColor, setInkColor] = useState(inkColors[0]);
  const [penWidth, setPenWidth] = useState(3.5);
  const [draftStroke, setDraftStroke] = useState<InkStroke | null>(null);
  const strokeRef = useRef<InkStroke | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSave = useRef<Promise<void> | null>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const wordInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const paperRef = useRef<HTMLElement | null>(null);
  const richEditorRef = useRef<RichTextEditorHandle | null>(null);
  const [trashItems, setTrashItems] = useState<TrashRecord[]>([]);
  const [showTrash, setShowTrash] = useState(false);
  const [storageInfo, setStorageInfo] = useState('در حال بررسی فضای ذخیره‌سازی…');
  const [storageProtectionInfo, setStorageProtectionInfo] = useState('وضعیت نگهداری هنوز بررسی نشده است');
  const [calendarType, setCalendarType] = useState<CalendarType>('persian');
  const [inkWritingPercent, setInkWritingPercent] = useState(75);
  const [inkLanguage, setInkLanguage] = useState<InkRecognitionLanguage>('fa');
  const [inkRecognitionBusy, setInkRecognitionBusy] = useState(false);
  const [nativeInkAvailable, setNativeInkAvailable] = useState(false);
  const [inkModelStates, setInkModelStates] = useState<Partial<Record<InkRecognitionLanguage, NativeInkModelState>>>({});
  const selectedInkModelState: NativeInkModelState = inkModelStates[inkLanguage] || 'checking';
  const inkModelStateLabels: Record<NativeInkModelState, string> = {
    checking: 'در حال بررسی',
    'not-downloaded': 'دریافت نشده',
    downloading: 'در حال دریافت',
    ready: 'آماده',
    error: 'خطا در دریافت',
  };
  const pendingInkRecognitionRef = useRef<string | null>(null);
  const strokeStartedAtRef = useRef(0);
  const [calendarDialog, setCalendarDialog] = useState(false);
  const [calendarDraft, setCalendarDraft] = useState<CalendarType>('persian');
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const [calculatorExpression, setCalculatorExpression] = useState('');
  const [calculatorTab, setCalculatorTab] = useState<'calculate' | 'library'>('calculate');
  const [formulas, setFormulas] = useState<FormulaEntry[]>([]);
  const [formulaSearch, setFormulaSearch] = useState('');
  const [formulaTitle, setFormulaTitle] = useState('');
  const [formulaDomain, setFormulaDomain] = useState<FormulaDomain>('ریاضی');
  const [formulaExpression, setFormulaExpression] = useState('');
  const [formulaDescription, setFormulaDescription] = useState('');
  const [editingFormulaId, setEditingFormulaId] = useState<string | null>(null);
  const [dateDialogOpen, setDateDialogOpen] = useState(false);
  const [dateDraft, setDateDraft] = useState(today());
  const [richEditorRevision, setRichEditorRevision] = useState(0);
  const [calculatorInsertRequest, setCalculatorInsertRequest] = useState<{ id: string; text: string } | null>(null);
  const textSelection = useRef<number | null>(null);
  const focusNextPageRef = useRef<string | null>(null);
  const automaticPaginationLock = useRef(false);

  useEffect(() => {
    if (!calculatorOpen) return;
    let current = true;
    listFormulas().then((items) => { if (current) setFormulas(items); }).catch(() => { if (current) setStatus('بارگذاری کتابخانه فرمول‌ها ناموفق بود'); });
    return () => { current = false; };
  }, [calculatorOpen]);

  useEffect(() => {
    const handleEditorMessage = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail;
      if (detail?.message) setStatus(detail.message);
    };
    const handleInkRecognition = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (!validateNativeInkResult(detail)) return;
      if (detail.requestId !== pendingInkRecognitionRef.current) return;
      pendingInkRecognitionRef.current = null;
      setInkRecognitionBusy(false);
      const currentPage = activePageRef.current;
      if (detail.pageId !== currentPage?.id) {
        setStatus('نتیجه تشخیص دریافت شد، اما صفحه فعال تغییر کرده است؛ متن اصلی دست‌نویس حفظ شد.');
        return;
      }
      if (detail.error) {
        setStatus(`تبدیل دست‌خط انجام نشد: ${detail.error}`);
        return;
      }
      const candidates = (detail.candidates || []).filter((candidate) => candidate.trim()).slice(0, 5);
      const recognizedText = (detail.text || candidates[0] || '').trim();
      if (!recognizedText) {
        setStatus('متنی تشخیص داده نشد؛ دست‌نوشته اصلی بدون تغییر باقی ماند.');
        return;
      }
      if (!currentPage) return;
      const updatedPage: NotebookPage = {
        ...currentPage,
        transcriptionText: recognizedText,
        transcriptionLanguage: detail.language,
        transcriptionEngine: detail.engine || 'Google ML Kit Digital Ink',
        transcriptionUpdatedAt: now(),
        transcriptionCandidates: candidates,
        updatedAt: now(),
        syncState: 'local-only',
      };
      setActivePage(updatedPage);
      setPages((old) => old.map((page) => page.id === updatedPage.id ? updatedPage : page));
      persistImmediately(updatedPage);
      setStatus('متن تشخیص‌داده‌شده در بخش پایین قرار گرفت؛ دست‌نوشته اصلی حفظ شد.');
    };
    const handleInkModelStatus = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (!validateNativeInkModelStatus(detail)) return;
      setInkModelStates((current) => ({ ...current, [detail.language]: detail.state }));
      if (detail.error) setStatus(`وضعیت مدل تشخیص: ${detail.error}`);
    };
    window.addEventListener('daap:editor-message', handleEditorMessage);
    window.addEventListener('daap:ink-recognition-result', handleInkRecognition);
    window.addEventListener('daap:ink-model-status', handleInkModelStatus);
    return () => {
      window.removeEventListener('daap:editor-message', handleEditorMessage);
      window.removeEventListener('daap:ink-recognition-result', handleInkRecognition);
      window.removeEventListener('daap:ink-model-status', handleInkModelStatus);
    };
  }, []);

  useEffect(() => {
    const available = typeof window !== 'undefined' && !!window.DAAPNativeInk?.postMessage;
    setNativeInkAvailable(available);
    if (available) {
      setInkModelStates((current) => ({ ...current, [inkLanguage]: 'checking' }));
      if (!requestInkModelStatus(makeId(), inkLanguage)) {
        setInkModelStates((current) => ({ ...current, [inkLanguage]: 'error' }));
      }
    }
  }, [inkLanguage]);

  const refresh = useCallback(async () => {
    let timeoutId: number | undefined;
    try {
      const items = await Promise.race([
        listNotebooks(),
        new Promise<never>((_, reject) => {
          timeoutId = window.setTimeout(
            () => reject(new Error('Local database request timed out')),
            10000
          );
        }),
      ]);
      setNotebooks(items);
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      setReady(true);
    }
  }, []);

  const refreshTrash = useCallback(async () => setTrashItems(await listTrash()), []);

  function askPrompt(title: string, message: string, initialValue = ''): Promise<string | null> {
    return new Promise((resolve) => setAppDialog({ kind: 'prompt', title, message, value: initialValue, resolve }));
  }

  function askConfirm(title: string, message: string): Promise<boolean> {
    return new Promise((resolve) => setAppDialog({ kind: 'confirm', title, message, resolve }));
  }

  function acceptAppDialog() {
    const current = appDialog;
    if (!current) return;
    if (current.kind === 'prompt') current.resolve(current.value);
    else current.resolve(true);
    setAppDialog(null);
  }

  function cancelAppDialog() {
    const current = appDialog;
    if (!current) return;
    if (current.kind === 'prompt') current.resolve(null);
    else current.resolve(false);
    setAppDialog(null);
  }

  function chooseHomeTheme(theme: HomeTheme) {
    setHomeTheme(theme);
    saveUserPreferences({ calendar: calendarType, inkWritingPercent, homeTheme: theme, homeBackgroundColor: homeCustomColor, paperColor, savedAt: now() });
    setStatus(`رنگ صفحه دفترها روی «${HOME_THEMES.find((item) => item.id === theme)?.title ?? 'انتخاب شما'}» تنظیم شد`);
  }

  function chooseCustomHomeColor(color: string) {
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) return;
    setHomeCustomColor(color);
    setHomeTheme('custom');
    saveUserPreferences({ calendar: calendarType, inkWritingPercent, homeTheme: 'custom', homeBackgroundColor: color, paperColor, savedAt: now() });
    setStatus('رنگ دلخواه کتابخانه ذخیره شد');
  }

  function choosePaperColor(color: string) {
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) return;
    setPaperColor(color);
    saveUserPreferences({ calendar: calendarType, inkWritingPercent, homeTheme, paperColor: color, savedAt: now() });
    setStatus('رنگ کاغذ فقط برای نمایش ذخیره شد؛ خروجی‌ها سفید می‌مانند');
  }

  function saveCalendarChoice() {
    const preferences = { calendar: calendarDraft, inkWritingPercent, homeTheme, paperColor, savedAt: now() };
    saveUserPreferences(preferences);
    setCalendarType(calendarDraft);
    setCalendarDialog(false);
    setStatus(`تقویم تاریخ روی ${CALENDAR_LABELS[calendarDraft]} تنظیم شد`);
  }

  function changeInkWritingPercent(value: number) {
    const next = Math.min(90, Math.max(50, Math.round(value / 5) * 5));
    setInkWritingPercent(next);
    saveUserPreferences({ calendar: calendarType, inkWritingPercent: next, homeTheme, paperColor, savedAt: now() });
  }

  function rememberTextSelection(partIndex: number, selectionStart: number) {
    const parts = activePage ? splitInlineContent(activePage.content, activePage.images ?? []) : [];
    let offset = 0;
    for (let index = 0; index < partIndex; index += 1) {
      const part = parts[index];
      if (!part) continue;
      offset += part.type === 'text' ? part.text.length : imageToken(part.image.id).length;
    }
    textSelection.current = offset + selectionStart;
  }

  function updateTextPart(partIndex: number, value: string) {
    if (!activePage) return;
    setMode('text');
    const parts = splitInlineContent(activePage.content, activePage.images ?? []);
    const updatedParts: InlinePart[] = parts.map((part, index) => index === partIndex && part.type === 'text' ? { ...part, text: value } : part);
    updatePage({ content: composeInlineContent(updatedParts) });
  }

  function enableRichEditor() {
    if (!activePage || activePage.richHtml !== undefined) return;
    const parts = splitInlineContent(activePage.content || '', activePage.images || []);
    const html = parts.map((part) => {
      if (part.type === 'image') {
        const image = part.image;
        return `<p><img src="${image.dataUrl}" alt="${escapeHtml(image.name)}" style="display:block;width:${Math.min(100, Math.max(15, image.widthPercent || 70))}%;max-width:100%;height:auto;margin:8px auto"/></p>`;
      }
      return part.text.split(/\n{2,}/).map((paragraph) => `<p>${escapeHtml(paragraph).replaceAll('\n', '<br/>') || '<br/>'}</p>`).join('');
    }).join('') || '<p><br/></p>';
    updatePage({ richHtml: html, content: plainTextFromInlineContent(activePage.content), images: [] }, true);
    setRichEditorRevision((value) => value + 1);
    setStatus('ویرایشگر قالب‌بندی‌شده فعال شد؛ محتوای قبلی حفظ شده است');
  }

  async function pasteWordIntoLegacyPage(event: ReactClipboardEvent<HTMLTextAreaElement>, partIndex: number) {
    const clipboardHtml = event.clipboardData.getData('text/html');
    const clipboardPlainText = event.clipboardData.getData('text/plain');
    if (!clipboardHtml || !activePage) return;
    event.preventDefault();
    const target = event.currentTarget;
    const start = target.selectionStart;
    const end = target.selectionEnd;
    try {
      const imageFiles = Array.from(event.clipboardData.items)
        .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
        .map((item) => item.getAsFile())
        .filter((file): file is File => file !== null && file.size <= 8 * 1024 * 1024)
        .slice(0, 10);
      const imageDataUrls = await Promise.all(imageFiles.map((file) => fileAsDataUrl(file)));
      const pastedHtml = sanitizeRichHtml(normalizeWordClipboardHtml(clipboardHtml, [...imageDataUrls]));
      const parts = splitInlineContent(activePage.content || '', activePage.images || []);
      const htmlParts = parts.map((part, index) => {
        if (part.type === 'image') {
          const image = part.image;
          return `<p><img src="${image.dataUrl}" alt="${escapeHtml(image.name)}" style="display:block;width:${Math.min(100, Math.max(15, image.widthPercent || 70))}%;max-width:100%;height:auto;margin:8px auto"/></p>`;
        }
        if (index !== partIndex) return plainTextFragmentToHtml(part.text);
        const before = plainTextFragmentToHtml(part.text.slice(0, start));
        const after = plainTextFragmentToHtml(part.text.slice(end));
        return `${before}${pastedHtml || plainTextFragmentToHtml(clipboardPlainText)}${after}`;
      });
      const richHtml = htmlParts.join('') || '<p><br/></p>';
      updatePage({ richHtml, content: plainTextFromHtml(richHtml), images: [] }, true);
      setRichEditorRevision((value) => value + 1);
      setStatus('محتوای Word با قالب‌بندی به ویرایشگر صفحه منتقل شد');
    } catch (error) {
      setStatus(error instanceof Error ? `پیست Word کامل نشد: ${error.message}` : 'پیست Word ناموفق بود');
    }
  }

  function appendTranscriptionToText() {
    if (!activePage?.transcriptionText?.trim()) return;
    const existing = activePage.richHtml !== undefined ? plainTextFromHtml(activePage.richHtml) : plainTextFromInlineContent(activePage.content);
    const nextText = [existing, activePage.transcriptionText.trim()].filter(Boolean).join('\n');
    const nextHtml = activePage.richHtml !== undefined
      ? `${activePage.richHtml}<p>${escapeHtml(activePage.transcriptionText.trim()).replaceAll('\n', '<br/>')}</p>`
      : undefined;
    updatePage({ content: nextText, ...(nextHtml !== undefined ? { richHtml: nextHtml } : {}), transcriptionText: '' }, true);
    if (nextHtml !== undefined) setRichEditorRevision((value) => value + 1);
    setMode('text');
    setStatus('متن بازبینی‌شده به بخش تایپی منتقل شد');
  }

  useEffect(() => {
    const standalone = window.matchMedia('(display-mode: standalone)').matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    setAppInstalled(standalone);
    const beforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const installed = () => {
      setAppInstalled(true);
      setInstallPrompt(null);
      setStatus('داپ به برنامه‌های دستگاه افزوده شد');
    };
    window.addEventListener('beforeinstallprompt', beforeInstall);
    window.addEventListener('appinstalled', installed);
    return () => {
      window.removeEventListener('beforeinstallprompt', beforeInstall);
      window.removeEventListener('appinstalled', installed);
    };
  }, []);

  async function installPwa() {
    if (appInstalled) return;
    if (installPrompt) {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      setInstallPrompt(null);
      setStatus(choice.outcome === 'accepted' ? 'درخواست نصب ثبت شد' : 'نصب فعلاً انجام نشد؛ هر زمان خواستید از منوی مرورگر اقدام کنید');
      return;
    }
    setInstallHelpOpen(true);
  }

  useEffect(() => {
    refresh().catch(() => setStatus('خطا در دسترسی به حافظه محلی'));
    refreshTrash().catch(() => undefined);
    const savedPreferences = getUserPreferences();
    if (savedPreferences) {
      setCalendarType(savedPreferences.calendar);
      setCalendarDraft(savedPreferences.calendar);
      setInkWritingPercent(savedPreferences.inkWritingPercent ?? 75);
      setInkLanguage(savedPreferences.inkLanguage ?? 'fa');
      setHomeTheme(savedPreferences.homeTheme ?? 'lavender');
      setHomeCustomColor(savedPreferences.homeBackgroundColor ?? '#f0edff');
      setPaperColor(savedPreferences.paperColor ?? '#fffefa');
    } else {
      setCalendarDialog(true);
    }
    (async () => {
      try {
        const storage = navigator.storage;
        if (storage?.estimate) {
          const estimate = await storage.estimate();
          const used = estimate.usage ? `${(estimate.usage / 1024 / 1024).toFixed(1)} مگابایت` : 'نامشخص';
          const quota = estimate.quota ? `${(estimate.quota / 1024 / 1024).toFixed(0)} مگابایت` : 'نامشخص';
          setStorageInfo(`فضای استفاده‌شده: ${used} از ${quota}`);
        } else setStorageInfo('نمایش میزان فضای ذخیره‌سازی در این مرورگر در دسترس نیست');
        if (storage?.persisted) {
          const isPersisted = await storage.persisted();
          setStorageProtectionInfo(isPersisted
            ? 'وضعیت: مرورگر پذیرفته است داده‌های داپ را خودکار پاک نکند.'
            : 'وضعیت: هنوز از مرورگر درخواست نکرده‌اید.');
        } else {
          setStorageProtectionInfo('این مرورگر از این امکان پشتیبانی نمی‌کند؛ نسخه پشتیبان بگیرید.');
        }
      } catch {
        setStorageInfo('اطلاعات فضای ذخیره‌سازی در دسترس نیست');
        setStorageProtectionInfo('وضعیت نگهداری اطلاعات قابل بررسی نیست؛ نسخه پشتیبان بگیرید.');
      }
    })();
  }, [refresh, refreshTrash]);

  useEffect(() => {
    if (!search.trim() || search.trim().length < 2) { setSearchResults([]); return; }
    let cancelled = false;
    (async () => {
      const term = search.trim().toLocaleLowerCase();
      const matches: SearchResult[] = [];
      for (const notebook of notebooks) {
        const notebookMatch = `${notebook.title} ${notebook.subject}`.toLocaleLowerCase().includes(term);
        const notebookPages = await listPages(notebook.id);
        for (const page of notebookPages) {
          const haystack = [page.title, plainTextFromInlineContent(page.content), page.richHtml ? plainTextFromHtml(page.richHtml) : '', page.subject, page.teacher, page.comment, page.pageDate, page.transcriptionText].filter(Boolean).join(' ').toLocaleLowerCase();
          if (notebookMatch || haystack.includes(term)) {
            const source = (page.richHtml ? plainTextFromHtml(page.richHtml) : '') || plainTextFromInlineContent(page.content) || page.transcriptionText || page.comment || page.subject || page.teacher || notebook.subject || '';
            const index = source.toLocaleLowerCase().indexOf(term);
            const excerpt = index >= 0 ? source.slice(Math.max(0, index - 22), index + 70) : source.slice(0, 75);
            matches.push({ notebookId: notebook.id, pageId: page.id, notebookTitle: notebook.title, title: page.title, excerpt });
          }
        }
      }
      if (!cancelled) setSearchResults(matches.slice(0, 12));
    })().catch(() => { if (!cancelled) setSearchResults([]); });
    return () => { cancelled = true; };
  }, [notebooks, search]);

  useEffect(() => {
    if (!activeNotebook) { setPages([]); setActivePage(null); return; }
    let cancelled = false;
    const notebookId = activeNotebook.id;
    const preferredPageId = preferredPageIdRef.current;
    preferredPageIdRef.current = null;
    listPages(notebookId).then((items) => {
      if (cancelled) return;
      setPages(items);
      const preferred = items.find((page) => page.id === preferredPageId)
        ?? items.find((page) => page.id === activeNotebook.lastPageId)
        ?? items[0]
        ?? null;
      setActivePage(preferred);
    }).catch(() => {
      if (!cancelled) setStatus('بارگذاری صفحه‌های این دفتر ناموفق بود؛ اطلاعات ذخیره‌شده حذف نشده‌اند.');
    });
    return () => { cancelled = true; };
  }, [activeNotebook?.id]); // one cancellable page load per notebook selection

  // Upgrade older plain-text pages to the rich editor when opened so A4 pagination
  // and formatted Word paste behave consistently without losing existing text/images.
  useEffect(() => {
    if (!ready || mode !== 'text' || !activePage || activePage.richHtml !== undefined) return;
    enableRichEditor();
    // The page ID and richHtml sentinel intentionally control this one-time migration.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, mode, activePage?.id, activePage?.richHtml]);

  useEffect(() => {
    const paper = paperRef.current;
    if (!paper) return;
    const listener = (event: WheelEvent) => handlePaperWheel(event);
    // Use a non-passive native listener because React/browser passive wheel
    // handling can ignore preventDefault in some Chrome versions.
    paper.addEventListener('wheel', listener, { passive: false });
    return () => paper.removeEventListener('wheel', listener);
    // The handler reads the currently rendered page/editor from the paper node.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePage?.id, mode]);


  const filteredNotebooks = useMemo(() => notebooks.filter((notebook) =>
    `${notebook.title} ${notebook.subject}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())), [notebooks, search]);
  const groupedNotebooks = useMemo(() => {
    const groups = new Map<string, Notebook[]>();
    for (const notebook of filteredNotebooks) {
      const category = notebook.subject?.trim() || 'دفترهای شخصی';
      const items = groups.get(category) ?? [];
      items.push(notebook);
      groups.set(category, items);
    }
    return Array.from(groups.entries())
      .map(([category, items]) => [category, [...items].sort((a, b) => faCollator.compare(a.title, b.title))] as [string, Notebook[]])
      .sort((a, b) => faCollator.compare(a[0], b[0]));
  }, [filteredNotebooks]);
  const statusTone = /خطا|ناموفق|شکست|نشد|پشتیبانی نمی‌کند/u.test(status)
    ? 'error'
    : /موفق|ذخیره شد|انجام شد|بازیابی شد|واردسازی انجام شد|فعال/u.test(status)
      ? 'success'
      : 'info';

  const pagePlainText = activePage ? (activePage.richHtml !== undefined ? plainTextFromHtml(activePage.richHtml) : plainTextFromInlineContent(activePage.content)) : '';
  const activePageIndex = activePage ? pages.findIndex((page) => page.id === activePage.id) : -1;
  const followingPage = activePageIndex >= 0 ? pages[activePageIndex + 1] : undefined;
  const mergeableNextPage = activePage && followingPage && (followingPage.autoContinuation || isLegacyAutoContinuation(activePage, followingPage)) ? followingPage : undefined;
  const detectedCalculation = useMemo(() => findCalculationInText(pagePlainText), [pagePlainText]);
  const transcriptionCalculation = useMemo(() => findCalculationInText(activePage?.transcriptionText || ''), [activePage?.transcriptionText]);
  const calculatorValue = useMemo(() => calculatorExpression.trim() ? evaluateExpression(calculatorExpression) : null, [calculatorExpression]);

  function scheduleSave(page: NotebookPage) {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    // Avoid re-rendering the entire editor on every keystroke. The DOM editor
    // remains responsive; the latest content is persisted after a short idle pause.
    saveTimer.current = setTimeout(() => persistImmediately(page), 500);
  }

  function persistImmediately(page: NotebookPage) {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const previous = pendingSave.current;
    const task = (async () => {
      if (previous) await previous;
      try { await savePage(page); setStatus('ذخیره شد روی دستگاه'); }
      catch { setStatus('خطا در ذخیره‌سازی'); }
    })();
    pendingSave.current = task;
    void task.finally(() => { if (pendingSave.current === task) pendingSave.current = null; });
  }

  async function flushPage(page: NotebookPage) {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (pendingSave.current) await pendingSave.current;
    const task = savePage(page);
    pendingSave.current = task;
    try { await task; } finally { if (pendingSave.current === task) pendingSave.current = null; }
  }

  function updatePage(patch: Partial<NotebookPage>, immediate = false) {
    if (!activePage) return;
    const updated: NotebookPage = { ...activePage, ...patch, updatedAt: now(), syncState: 'local-only' };
    setActivePage(updated);
    setPages((old) => old.map((page) => page.id === updated.id ? updated : page));
    if (immediate) persistImmediately(updated); else scheduleSave(updated);
  }

  async function handleAutomaticPageOverflow(currentHtml: string, overflowHtml: string) {
    if (!activeNotebook || !activePage || automaticPaginationLock.current) return;
    const overflowText = plainTextFromHtml(overflowHtml).trim();
    if (!overflowText && !/<(?:img|table|hr)\b/i.test(overflowHtml)) return;
    automaticPaginationLock.current = true;
    try {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (pendingSave.current) await pendingSave.current;
      const stamp = now();
      const currentIndex = Math.max(0, pages.findIndex((page) => page.id === activePage.id));
      const updatedCurrent: NotebookPage = {
        ...activePage,
        richHtml: currentHtml,
        content: plainTextFromHtml(currentHtml),
        updatedAt: stamp,
        syncState: 'local-only',
      };
      const nextPage: NotebookPage = {
        id: makeId(),
        notebookId: activeNotebook.id,
        pageNumber: currentIndex + 2,
        title: `صفحه ${currentIndex + 2}`,
        content: overflowText,
        richHtml: overflowHtml,
        createdAt: stamp,
        updatedAt: stamp,
        pageDate: today(),
        syncState: 'local-only',
        autoContinuation: true,
      };
      const inserted = [...pages];
      inserted[currentIndex] = updatedCurrent;
      inserted.splice(currentIndex + 1, 0, nextPage);
      const normalized = inserted.map((page, index) => ({ ...page, pageNumber: index + 1 }));
      for (const page of normalized) await savePage(page);
      const updatedNotebook = { ...activeNotebook, lastPageId: nextPage.id, updatedAt: stamp };
      await saveNotebook(updatedNotebook);
      focusNextPageRef.current = nextPage.id;
      setPages(normalized);
      setActiveNotebook(updatedNotebook);
      setActivePage(nextPage);
      setMode('text');
      setStatus(`ادامه متن به‌طور خودکار به صفحه ${nextPage.pageNumber} منتقل شد`);
    } catch (error) {
      setStatus(error instanceof Error ? `انتقال خودکار صفحه انجام نشد: ${error.message}` : 'انتقال خودکار صفحه انجام نشد');
      throw error;
    } finally {
      automaticPaginationLock.current = false;
    }
  }

  async function handleAutomaticPageUnderflow(currentHtml: string, nextRemainderHtml: string) {
    if (!activeNotebook || !activePage || automaticPaginationLock.current) return;
    const currentIndex = pages.findIndex((page) => page.id === activePage.id);
    const nextPage = currentIndex >= 0 ? pages[currentIndex + 1] : undefined;
    if (!nextPage || !(nextPage.autoContinuation || isLegacyAutoContinuation(activePage, nextPage))) return;
    automaticPaginationLock.current = true;
    try {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (pendingSave.current) await pendingSave.current;
      const stamp = now();
      const updatedCurrent: NotebookPage = {
        ...activePage,
        richHtml: currentHtml,
        content: plainTextFromHtml(currentHtml),
        updatedAt: stamp,
        syncState: 'local-only',
      };
      const remainderText = plainTextFromHtml(nextRemainderHtml).trim();
      const remainderHasVisuals = /<(?:img|table|hr)\b/i.test(nextRemainderHtml);
      let normalized: NotebookPage[];
      if (remainderText || remainderHasVisuals) {
        const updatedNext: NotebookPage = {
          ...nextPage,
          richHtml: nextRemainderHtml,
          content: remainderText,
          updatedAt: stamp,
          syncState: 'local-only',
          autoContinuation: true,
        };
        const updated = [...pages];
        updated[currentIndex] = updatedCurrent;
        updated[currentIndex + 1] = updatedNext;
        normalized = updated.map((page, index) => ({ ...page, pageNumber: index + 1 }));
      } else {
        await trashPage(nextPage.id);
        const updated = [...pages];
        updated[currentIndex] = updatedCurrent;
        updated.splice(currentIndex + 1, 1);
        normalized = updated.map((page, index) => ({ ...page, pageNumber: index + 1 }));
        await refreshTrash();
      }
      for (const page of normalized) await savePage(page);
      const lastPageId = activeNotebook.lastPageId === nextPage.id ? activePage.id : activeNotebook.lastPageId;
      const updatedNotebook = { ...activeNotebook, lastPageId, updatedAt: stamp };
      await saveNotebook(updatedNotebook);
      setPages(normalized);
      setActiveNotebook(updatedNotebook);
      setActivePage(updatedCurrent);
      setStatus(remainderText || remainderHasVisuals ? 'محتوای جا‌شده از صفحه بعد به صفحه قبلی بازگردانده شد' : 'صفحه اضافیِ ایجادشده بر اثر تغییر اندازه به‌طور خودکار ادغام شد');
    } catch (error) {
      setStatus(error instanceof Error ? `بازچینی صفحه انجام نشد: ${error.message}` : 'بازچینی صفحه انجام نشد');
      throw error;
    } finally {
      automaticPaginationLock.current = false;
    }
  }

  async function createNotebook() {
    if (activePage) await flushPage(activePage);
    setNewNotebookTitle('دفتر جدید');
    setNewNotebookSubject('یادداشت‌های شخصی');
    setCreatingNotebookCategory(false);
    setNewNotebookCustomSubject('');
    setNewNotebookPageStyle('ruled');
    setNewNotebookPaperSize('a4');
    setNotebookCreateOpen(true);
  }

  async function confirmCreateNotebook() {
    const title = newNotebookTitle.trim();
    if (!title) { setStatus('برای دفتر، یک نام وارد کنید'); return; }
    const subject = (creatingNotebookCategory ? newNotebookCustomSubject : newNotebookSubject).trim() || 'دفترهای شخصی';
    const stamp = now();
    const notebook: Notebook = {
      id: makeId(), title, subject, color: palette[notebooks.length % palette.length],
      pageStyle: newNotebookPageStyle, paperSize: newNotebookPaperSize, createdAt: stamp, updatedAt: stamp,
    };
    const page: NotebookPage = { id: makeId(), notebookId: notebook.id, pageNumber: 1, title: 'صفحه اول', content: '', richHtml: '<p><br/></p>', createdAt: stamp, updatedAt: stamp, pageDate: today(), syncState: 'local-only', autoContinuation: false };
    await saveNotebook(notebook); await savePage(page); await refresh();
    setActiveNotebook({ ...notebook, lastPageId: page.id }); setPages([page]); setActivePage(page); setMode('text');
    setNotebookCreateOpen(false); setStatus(`دفتر ساخته شد؛ الگوی صفحه: ${NOTEBOOK_PAGE_STYLES.find((item) => item.id === newNotebookPageStyle)?.title ?? 'خط‌دار معمولی'}`);
  }

  async function openNotebook(notebook: Notebook, preferredPageId?: string) {
    if (activePage && activeNotebook?.id !== notebook.id) await flushPage(activePage);
    setMode('text');
    if (activeNotebook?.id === notebook.id) {
      // Re-selecting a page in the already-open notebook must not rely on the
      // notebook-change effect, because its dependency has not changed.
      const items = await listPages(notebook.id);
      setPages(items);
      setActivePage(items.find((page) => page.id === preferredPageId) ?? items.find((page) => page.id === notebook.lastPageId) ?? items[0] ?? null);
      return;
    }
    preferredPageIdRef.current = preferredPageId ?? null;
    setPages([]);
    setActivePage(null);
    setActiveNotebook(notebook);
  }

  async function closeNotebook() {
    if (activePage) await flushPage(activePage);
    setCalculatorOpen(false);
    setCalculatorExpression('');
    setActiveNotebook(null);
    setActivePage(null);
    setPages([]);
    setMode('text');
    setStatus('دفتر بسته شد؛ اطلاعات آن ذخیره شد');
  }

  async function addPage() {
    if (!activeNotebook) return;
    if (activePage) await flushPage(activePage);
    const stamp = now();
    const page: NotebookPage = { id: makeId(), notebookId: activeNotebook.id, pageNumber: pages.length + 1, title: `صفحه ${pages.length + 1}`, content: '', richHtml: '<p><br/></p>', createdAt: stamp, updatedAt: stamp, pageDate: today(), syncState: 'local-only', autoContinuation: false };
    await savePage(page); const updated = [...pages, page]; setPages(updated); setActivePage(page); setMode('text'); setStatus('صفحه جدید ذخیره شد'); await refresh();
  }

  async function removeNotebook(notebook: Notebook) {
    if (!(await askConfirm('انتقال دفتر به سطل بازیافت', `دفتر «${notebook.title}» و تمام صفحه‌هایش به سطل بازیافت منتقل شوند؟`))) return;
    if (activeNotebook?.id === notebook.id && activePage) await flushPage(activePage);
    await trashNotebook(notebook.id);
    if (activeNotebook?.id === notebook.id) { setActiveNotebook(null); setPages([]); setActivePage(null); }
    await refresh(); await refreshTrash(); setStatus('دفتر به سطل بازیافت منتقل شد');
  }

  async function removePage() {
    if (!activePage || pages.length <= 1) { setStatus('هر دفتر باید دست‌کم یک صفحه داشته باشد'); return; }
    if (!(await askConfirm('انتقال صفحه به سطل بازیافت', `صفحه «${activePage.title}» به سطل بازیافت منتقل شود؟`))) return;
    await flushPage(activePage);
    await trashPage(activePage.id);
    const remaining = await listPages(activePage.notebookId);
    const renumbered = remaining.map((page, index) => ({ ...page, pageNumber: index + 1 }));
    for (const page of renumbered) await savePage(page);
    setPages(renumbered); setActivePage(renumbered[0] ?? null); await refreshTrash(); await refresh(); setStatus('صفحه به سطل بازیافت منتقل شد');
  }

  async function editNotebook() {
    if (!activeNotebook) return;
    const title = await askPrompt('ویرایش مشخصات دفتر', 'نام دفتر:', activeNotebook.title);
    if (!title?.trim()) return;
    const subject = (await askPrompt('ویرایش دسته‌بندی دفتر', 'موضوع یا دسته‌بندی:', activeNotebook.subject)) ?? activeNotebook.subject;
    const updated = { ...activeNotebook, title: title.trim(), subject: subject.trim(), updatedAt: now() };
    await renameNotebook(updated); setActiveNotebook(updated); await refresh(); setStatus('مشخصات دفتر به‌روزرسانی شد');
  }

  async function selectPage(page: NotebookPage) {
    if (activePage) await flushPage(activePage);
    setActivePage(page); setMode('text');
    if (activeNotebook) {
      const updated = { ...activeNotebook, lastPageId: page.id, updatedAt: now() };
      setActiveNotebook(updated);
      await saveNotebook(updated);
      await refresh();
    }
  }

  async function changeDevicePreview(nextDevice: DevicePreview) {
    const rank: Record<DevicePreview, number> = { mobile: 0, tablet: 1, desktop: 2 };
    // Complete navigation to the preceding source page BEFORE the new preview
    // size is applied. This prevents a race in which the continuation remains
    // selected and the wider layout never gets a chance to merge it back.
    if (rank[nextDevice] > rank[devicePreview] && activePageIndex > 0 && activePage) {
      const previousPage = pages[activePageIndex - 1];
      if (previousPage && (activePage.autoContinuation || isLegacyAutoContinuation(previousPage, activePage))) {
        await selectPage(previousPage);
      }
    }
    setDevicePreview(nextDevice);
  }

  async function chooseSearchResult(result: SearchResult) {
    const notebook = notebooks.find((item) => item.id === result.notebookId);
    if (!notebook) return;
    await openNotebook(notebook, result.pageId);
    setSearch(''); setSearchResults([]);
  }

  async function exportBackup() {
    try {
      if (activePage) await flushPage(activePage);
      const data = await exportLocalDocument();
      downloadTextFile(`daftar-backup-${calendarFilename(calendarType)}.json`, JSON.stringify(data, null, 2), 'application/json;charset=utf-8');
      setStatus(`پشتیبان ${data.notebooks.length} دفتر، ${data.pages.length} صفحه و ${(data.formulas || []).length} فرمول دریافت شد`);
    } catch { setStatus('ساخت فایل پشتیبان ناموفق بود'); }
  }

  async function addImages(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    if (!activePage || files.length === 0) return;
    const accepted = files.filter((file) => file.type.startsWith('image/'));
    const tooLarge = accepted.filter((file) => file.size > 8 * 1024 * 1024);
    if (tooLarge.length) setStatus('تصویرهای بزرگ‌تر از ۸ مگابایت نادیده گرفته شدند');
    const usable = accepted.filter((file) => file.size <= 8 * 1024 * 1024);
    try {
      const images = await Promise.all(usable.map((file) => new Promise<PageImage>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ id: makeId(), name: file.name, mimeType: file.type, dataUrl: String(reader.result), widthPercent: 70 });
        reader.onerror = () => reject(new Error('خواندن یکی از تصاویر ناموفق بود'));
        reader.readAsDataURL(file);
      })));
      if (!images.length) return;
      if (activePage.richHtml !== undefined) {
        const inserted = images.map((image) => `<p><img src="${image.dataUrl}" alt="${escapeHtml(image.name)}" style="display:block;width:${image.widthPercent || 70}%;height:auto;max-width:100%;margin:8px auto"/></p>`).join('');
        const richHtml = `${activePage.richHtml}${inserted}`;
        updatePage({ richHtml, content: plainTextFromHtml(richHtml) }, true);
        setRichEditorRevision((value) => value + 1);
        setStatus(`${images.length} تصویر در ادامه متن سند درج شد`);
        return;
      }
      const existingContent = activePage.content || '';
      const cursor = Math.max(0, Math.min(textSelection.current === null ? existingContent.length : textSelection.current, existingContent.length));
      const inlineTokens = images.map((image) => imageToken(image.id)).join('\n');
      const separator = cursor > 0 && existingContent[cursor - 1] !== '\n' ? '\n' : '';
      const tailSeparator = cursor < existingContent.length && existingContent[cursor] !== '\n' ? '\n' : '';
      const nextContent = `${existingContent.slice(0, cursor)}${separator}${inlineTokens}${tailSeparator}${existingContent.slice(cursor)}`;
      updatePage({ images: [...(activePage.images ?? []), ...images], content: nextContent }, true);
      setStatus(`${images.length} تصویر در محل نشانگر متن درج شد؛ اندازه هر تصویر قابل تنظیم است`);
    } catch { setStatus('افزودن تصاویر ناموفق بود'); }
    finally { event.target.value = ''; }
  }

  function beginEditFormula(formula?: FormulaEntry) {
    setEditingFormulaId(formula?.id ?? null);
    setFormulaTitle(formula?.title ?? '');
    setFormulaDomain(formula?.domain ?? 'ریاضی');
    setFormulaExpression(formula?.expression ?? calculatorExpression);
    setFormulaDescription(formula?.description ?? '');
    setCalculatorTab('library');
  }

  async function persistFormula() {
    const title = formulaTitle.trim();
    const expression = formulaExpression.trim();
    if (!title || !expression) { setStatus('نام و عبارت فرمول را وارد کن'); return; }
    const previous = formulas.find((item) => item.id === editingFormulaId);
    const stamp = now();
    const entry: FormulaEntry = {
      id: editingFormulaId ?? makeId(), title, domain: formulaDomain, expression,
      description: formulaDescription.trim(), favorite: previous?.favorite ?? false,
      createdAt: previous?.createdAt ?? stamp, updatedAt: stamp,
    };
    try {
      await saveFormula(entry);
      setFormulas(await listFormulas());
      setEditingFormulaId(null); setFormulaTitle(''); setFormulaExpression(''); setFormulaDescription('');
      setStatus('فرمول در کتابخانه شخصی ذخیره شد');
    } catch { setStatus('ذخیره فرمول ناموفق بود'); }
  }

  async function removeSavedFormula(formula: FormulaEntry) {
    try { await deleteFormula(formula.id); setFormulas((items) => items.filter((item) => item.id !== formula.id)); setStatus('فرمول حذف شد'); }
    catch { setStatus('حذف فرمول ناموفق بود'); }
  }

  async function toggleFormulaFavorite(formula: FormulaEntry) {
    try {
      const updated = { ...formula, favorite: !formula.favorite, updatedAt: now() };
      await saveFormula(updated);
      setFormulas(await listFormulas());
    } catch { setStatus('تغییر وضعیت برگزیده ناموفق بود'); }
  }

  function insertSavedFormula(formula: FormulaEntry) {
    if (!activePage) { setStatus('ابتدا یک دفتر را باز کن'); return; }
    if (activePage.richHtml !== undefined) {
      const inserted = richEditorRef.current?.insertFormulaText(formula.expression) ?? false;
      if (!inserted) { setStatus('محل درج فرمول در صفحه در دسترس نیست؛ نشانگر را داخل متن قرار بده'); return; }
    } else {
      const content = activePage.content || '';
      const cursor = Math.max(0, Math.min(textSelection.current ?? content.length, content.length));
      const next = content.slice(0, cursor) + formula.expression + content.slice(cursor);
      updatePage({ content: next }, true);
      textSelection.current = cursor + formula.expression.length;
    }
    setCalculatorOpen(false);
    setStatus('فرمول «' + formula.title + '» در متن درج شد');
  }

  function appendCalculation(expression: string, result: number) {
    if (!activePage) return;
    const resultText = formatCalculationResult(result);
    if (activePage.richHtml !== undefined) {
      // The rich editor owns the real DOM selection. Calling it directly avoids
      // losing the caret when focus moves to the calculator input/button.
      const inserted = richEditorRef.current?.insertCalculationResult(expression, resultText) ?? false;
      if (!inserted) {
        setCalculatorInsertRequest({ id: makeId(), text: resultText });
      }
    } else {
      const existingContent = activePage.content || '';
      const cursor = Math.max(0, Math.min(textSelection.current ?? existingContent.length, existingContent.length));
      const before = existingContent.slice(0, cursor);
      const after = existingContent.slice(cursor);
      const equalsAhead = after.match(/^[\s\u00a0]*=[\s\u00a0]*/u);
      const insertAt = equalsAhead ? cursor + equalsAhead[0].length : cursor;
      const trailingSpaceAfterEquals = equalsAhead ? equalsAhead[0].slice(equalsAhead[0].indexOf('=') + 1) : '';
      const prefix = equalsAhead ? (trailingSpaceAfterEquals ? '' : ' ') : /=$/.test(before) ? ' ' : ' = ';
      const nextContent = `${existingContent.slice(0, insertAt)}${prefix}${resultText}${existingContent.slice(insertAt)}`;
      updatePage({ content: nextContent }, true);
      textSelection.current = insertAt + prefix.length + resultText.length;
    }
    setCalculatorOpen(false);
    setCalculatorExpression('');
    setStatus('نتیجه محاسبه بدون حذف عبارت اصلی در محل نشانگر درج شد');
  }

  function resizeInlineImageLive(event: FormEvent<HTMLInputElement>) {
    const width = Math.min(100, Math.max(15, Number(event.currentTarget.value)));
    const figure = event.currentTarget.closest('figure');
    if (figure instanceof HTMLElement) figure.style.width = `${width}%`;
  }

  function resizeInlineImage(imageId: string, widthPercent: number) {
    if (!activePage) return;
    updatePage({ images: (activePage.images || []).map((image) => image.id === imageId ? { ...image, widthPercent } : image) }, true);
  }

  async function importWord(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      setStatus('در حال خواندن ساختار و محتوای فایل Word…');
      if (activePage) await flushPage(activePage);
      const imported = await importDocxFile(file);
      if (!imported.pages.length) throw new Error('در فایل Word محتوای قابل واردسازی پیدا نشد.');
      const answer = await askConfirm('تأیید واردسازی Word', `فایل «${file.name}» شامل حدود ${imported.pages.length} صفحه در ساختار دفتر، ${imported.images} تصویر و جدول‌ها و قالب‌بندی‌های قابل‌استخراج است.

سند به‌صورت یک دفتر جدید وارد شود؟

سربرگ و پابرگ Word به‌صورت پیش‌فرض وارد نمی‌شوند.`);
      if (!answer) return;
      const stamp = now();
      const notebook: Notebook = {
        id: makeId(), title: imported.title, subject: 'سند واردشده از Word',
        color: palette[notebooks.length % palette.length], pageStyle: 'plain', createdAt: stamp, updatedAt: stamp,
      };
      const newPages: NotebookPage[] = imported.pages.map((item, index) => ({
        id: makeId(), notebookId: notebook.id, pageNumber: index + 1,
        title: `صفحه ${index + 1}`, content: item.text, richHtml: item.html,
        createdAt: stamp, updatedAt: stamp, pageDate: today(), syncState: 'local-only', autoContinuation: false,
      }));
      await saveNotebookAndPages({ ...notebook, lastPageId: newPages[0].id }, newPages);
      await refresh();
      const updatedNotebook = { ...notebook, lastPageId: newPages[0].id };
      setActiveNotebook(updatedNotebook); setPages(newPages); setActivePage(newPages[0]); setMode('text');
      setStatus(`واردسازی Word انجام شد: ${newPages.length} صفحه و ${imported.images} تصویر؛ قالب‌بندی، جدول‌ها و متن‌های قابل‌استخراج حفظ شدند`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'واردسازی فایل Word ناموفق بود');
    } finally { event.target.value = ''; }
  }

  async function importBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const summary = await importLocalDocument(parsed);
      await refresh(); setActiveNotebook(null); setStatus(`بازیابی انجام شد: ${summary.notebooks} دفتر، ${summary.pages} صفحه و ${summary.formulas} فرمول ادغام شد`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'بازیابی فایل پشتیبان ناموفق بود');
    } finally { event.target.value = ''; }
  }

  async function requestPersistentStorage() {
    try {
      const storage = navigator.storage;
      if (!storage?.persist) {
        const message = 'این مرورگر نمی‌تواند جلوی پاک‌شدن خودکار داده‌ها را بگیرد. داپ همچنان روی همین دستگاه ذخیره می‌کند؛ نسخه پشتیبان بگیرید.';
        setStorageProtectionInfo(message);
        setStatus('این مرورگر امکان جلوگیری از پاک‌سازی خودکار را ندارد');
        return;
      }
      if (storage.persisted && await storage.persisted()) {
        setStorageProtectionInfo('وضعیت: مرورگر قبلاً پذیرفته است داده‌های داپ را خودکار پاک نکند.');
        setStatus('نگهداری اطلاعات داپ در این مرورگر فعال است');
        return;
      }
      const granted = await storage.persist();
      setStorageProtectionInfo(granted
        ? 'وضعیت: مرورگر پذیرفت داده‌های داپ را خودکار پاک نکند.'
        : 'وضعیت: مرورگر این درخواست را نپذیرفت. دفترها ذخیره می‌شوند، اما برای اطمینان نسخه پشتیبان بگیرید.');
      setStatus(granted ? 'درخواست نگهداری اطلاعات پذیرفته شد' : 'درخواست پذیرفته نشد؛ نسخه پشتیبان بگیرید');
    } catch {
      setStorageProtectionInfo('درخواست انجام نشد. داپ همچنان اطلاعات را روی این دستگاه ذخیره می‌کند؛ نسخه پشتیبان بگیرید.');
      setStatus('درخواست نگهداری اطلاعات انجام نشد');
    }
  }

  async function restoreItem(item: TrashRecord) {
    await restoreTrash(item.id); await refreshTrash(); await refresh();
    if (item.kind === 'notebook') setStatus('دفتر و صفحه‌های آن بازیابی شدند'); else setStatus('صفحه بازیابی شد');
  }

  async function deleteForever(item: TrashRecord) {
    if (!(await askConfirm('حذف دائمی', `«${item.title}» برای همیشه حذف شود؟ این کار قابل بازگشت نیست.`))) return;
    await permanentlyDeleteTrash(item.id); await refreshTrash(); setStatus('مورد برای همیشه حذف شد');
  }

  async function exportCurrentDocx() {
    if (!activeNotebook) return;
    try {
      const currentPage = activePageRef.current;
      if (currentPage) await flushPage(currentPage);
      const exportPages = await listPages(activeNotebook.id);
      setStatus('در حال ساخت فایل استاندارد DOCX…');
      const result = await createNotebookDocx(activeNotebook, exportPages, calendarType);
      setStatus(`فایل DOCX استاندارد ساخته شد؛ ${exportPages.length} صفحه و ${result.images} تصویر در سند قرار گرفت`);
    } catch (error) {
      setStatus(error instanceof Error ? `ساخت DOCX انجام نشد: ${error.message}` : 'ساخت فایل DOCX ناموفق بود');
    }
  }

  async function printCurrentNotebook() {
    if (!activeNotebook) return;
    // Open synchronously from the click handler so the browser does not block
    // the print window while the latest page is flushed from the editor.
    const printWindow = window.open('', '_blank');
    if (!printWindow) { setStatus('پنجره چاپ مسدود شد؛ اجازه بازشدن پنجره جدید را بدهید'); return; }
    try {
      const currentPage = activePageRef.current;
      if (currentPage) await flushPage(currentPage);
      const exportPages = await listPages(activeNotebook.id);
      printWindow.document.open();
      printWindow.document.write(createNotebookHtml(activeNotebook, exportPages, calendarType));
      printWindow.document.close();

      const imageReady = Array.from(printWindow.document.images).map((image) => {
        if (image.complete) return Promise.resolve();
        return new Promise<void>((resolve) => {
          const done = () => resolve();
          image.addEventListener('load', done, { once: true });
          image.addEventListener('error', done, { once: true });
        });
      });
      await Promise.all(imageReady);
      if (printWindow.document.fonts?.ready) await printWindow.document.fonts.ready;
      await new Promise((resolve) => window.setTimeout(resolve, 150));
      if (!printWindow.closed) {
        printWindow.focus();
        printWindow.print();
        setStatus(`نسخه چاپی ${exportPages.length} صفحه آماده شد؛ برای PDF گزینه «ذخیره به‌صورت PDF» را انتخاب کنید.`);
      }
    } catch (error) {
      if (!printWindow.closed) printWindow.close();
      setStatus(error instanceof Error ? `آماده‌سازی چاپ انجام نشد: ${error.message}` : 'آماده‌سازی چاپ یا PDF ناموفق بود');
    }
  }

  function pointFromEvent(event: ReactPointerEvent<SVGSVGElement>): InkPoint {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1000, ((event.clientX - rect.left) / rect.width) * 1000)),
      y: Math.max(0, Math.min(1414, ((event.clientY - rect.top) / rect.height) * 1414)),
      pressure: event.pressure,
      t: Math.max(0, event.timeStamp - strokeStartedAtRef.current),
    };
  }

  function startStroke(event: ReactPointerEvent<SVGSVGElement>) {
    if (!activePage || !event.isPrimary || event.button !== 0) return;
    event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
    strokeStartedAtRef.current = event.timeStamp;
    const stroke: InkStroke = { id: makeId(), color: inkColor, width: penWidth, points: [pointFromEvent(event)] };
    setMode('ink');
    strokeRef.current = stroke; setDraftStroke(stroke);
  }

  function moveStroke(event: ReactPointerEvent<SVGSVGElement>) {
    if (!strokeRef.current) return;
    event.preventDefault();
    const updated = { ...strokeRef.current, points: [...strokeRef.current.points, pointFromEvent(event)] };
    strokeRef.current = updated; setDraftStroke(updated);
  }

  function finishStroke() {
    const stroke = strokeRef.current;
    if (!stroke) return;
    strokeRef.current = null; setDraftStroke(null);
    updatePage({ inkStrokes: [...(activePage?.inkStrokes ?? []), stroke] }, true);
    setStatus('دست‌نوشته ذخیره شد؛ برای تبدیل، زبان را انتخاب و دکمه تشخیص را بزنید.');
  }

  function changeInkLanguage(language: InkRecognitionLanguage) {
    setInkLanguage(language);
    saveUserPreferences({ calendar: calendarType, inkLanguage: language, savedAt: now() });
  }

  function downloadSelectedInkModel() {
    if (typeof window === 'undefined' || !window.DAAPNativeInk?.postMessage) {
      setStatus('دریافت مدل تشخیص فقط در نسخه Android داپ در دسترس است.');
      return;
    }
    setInkModelStates((current) => ({ ...current, [inkLanguage]: 'downloading' }));
    if (!downloadInkModel(makeId(), inkLanguage)) {
      setInkModelStates((current) => ({ ...current, [inkLanguage]: 'error' }));
      setStatus('ارسال درخواست دریافت مدل تشخیص انجام نشد.');
    }
  }

  function requestInkRecognition() {
    if (!activePage) return;
    const strokes = activePage.inkStrokes || [];
    if (strokes.length === 0) { setStatus('ابتدا در بخش بالایی صفحه چیزی بنویسید.'); return; }
    if (!window.DAAPNativeInk?.postMessage) {
      setStatus('موتور تبدیل آفلاین هنوز به نسخه مرورگر متصل نیست. این قابلیت پس از بسته‌بندی نسخه اندروید یا iOS فعال می‌شود؛ دست‌نوشته شما محفوظ است.');
      return;
    }
    const requestId = makeId();
    const request = createInkRecognitionRequest({
      requestId,
      pageId: activePage.id,
      language: inkLanguage,
      strokes,
      preContext: activePage.transcriptionText || '',
    });
    try {
      pendingInkRecognitionRef.current = requestId;
      setInkRecognitionBusy(true);
      const sent = sendInkRecognitionRequest(request);
      if (!sent) throw new Error('اتصال موتور تشخیص برقرار نیست.');
      setStatus('در حال تشخیص دست‌خط روی دستگاه…');
    } catch (error) {
      pendingInkRecognitionRef.current = null;
      setInkRecognitionBusy(false);
      setStatus(error instanceof Error ? error.message : 'ارسال دست‌نوشته برای تشخیص انجام نشد.');
    }
  }

  function handlePaperWheel(event: WheelEvent) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || !target.closest('.paper-a4')) return;
    // Do not hijack the wheel while the user is operating a toolbar or a control.
    if (target.closest('button, input, select, .rich-editor-tools, .device-switcher, input[type="range"]')) return;

    // A4 pages are fixed-height sheets. Their text is split into following
    // pages automatically, so the wheel should move the document vertically,
    // not scroll an invisible inner content area.
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE
      ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
        ? Math.max(240, paperRef.current?.clientHeight || window.innerHeight)
        : 1;
    const deltaY = event.deltaY * unit;
    const deltaX = event.deltaX * unit;
    if (!deltaY && !deltaX) return;

    const scroller = document.scrollingElement || document.documentElement;
    const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    const nextTop = Math.min(maxTop, Math.max(0, scroller.scrollTop + deltaY));
    const nextLeft = Math.min(maxLeft, Math.max(0, scroller.scrollLeft + deltaX));
    scroller.scrollTop = nextTop;
    scroller.scrollLeft = nextLeft;
    // Prevent the browser from also scrolling the contenteditable element.
    event.preventDefault();
  }

  async function enableOfflineStorage() {
    await requestPersistentStorage();
  }

  return <main className={`shell preview-${devicePreview} home-theme-${homeTheme}`} style={{ '--home-surface': homeTheme === 'custom' ? homeCustomColor : undefined, '--paper-user-color': paperColor } as CSSProperties}>
    <header className="topbar">
      <div className="brand"><div className="brand-mark"><img src="/daap-logo.png" alt="نشان داپ"/></div><div><strong className="brand-daap">داپ</strong><span>دفتر الکترونیک پَلمه</span></div></div>
      <div className="top-actions">
        <span className="offline-pill"><CloudOff size={15}/> ذخیره محلی فعال</span>
        <button className="tool-button" onClick={() => { setCalendarDraft(calendarType); setCalendarDialog(true); }} title="تنظیم نوع تقویم"><CalendarDays size={16}/> تقویم</button>
        <button className="tool-button" onClick={() => setThemeDialogOpen(true)} title="تغییر تم فهرست دفترها و رنگ کاغذ نوشتن"><Palette size={17}/> ظاهر و کاغذ</button>
        {!appInstalled && <button className="tool-button install-device-button" onClick={() => void installPwa()} title="افزودن نسخه وب دفتر به صفحه اصلی یا دسکتاپ دستگاه؛ فایل EXE یا APK نصب نمی‌کند"><AppWindow size={17}/> افزودن به دستگاه</button>}
        <button className="tool-button backup-button" onClick={exportBackup} title="ساخت و دریافت فایل پشتیبان JSON"><Archive size={18}/> پشتیبان‌گیری</button>
        <button className="tool-button vault-copy-button" onClick={() => setVaultCopyOpen(true)} title="تهیه فایل پشتیبان رمز‌شده یا بازیابی آن روی دستگاه دیگر"><LockKeyhole size={17}/> پشتیبان رمز‌شده</button>
        <button className="tool-button cloud-sync-button" onClick={() => setCloudSyncOpen(true)} title="وضعیت همگام‌سازی ابری و حل تعارض بین دستگاه‌ها"><Cloud size={17}/> همگام‌سازی</button>
        <button className="tool-button" onClick={() => wordInput.current?.click()} title="واردکردن فایل Word با قالب‌بندی"><FileUp size={17}/> ورود Word</button>
        <input ref={wordInput} type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" hidden onChange={importWord}/>
        <button className="tool-button restore-button" onClick={() => importInput.current?.click()} title="بازیابی دفترها از فایل پشتیبان JSON"><FolderUp size={18}/> بازیابی پشتیبان</button>
        <input ref={importInput} type="file" accept=".json,application/json" hidden onChange={importBackup}/>
        <Link href="/account" className="tool-button account-access-button" title="ورود و مدیریت حساب ابری"><UserRound size={16}/> حساب ابری</Link>
        <Link href="/admin" className="tool-button admin-access-button" title="ورود به مرکز مدیریت؛ دسترسی مدیر لازم است"><ShieldCheck size={16}/> مدیریت</Link>
        <button className="tool-button logout-button" onClick={() => window.dispatchEvent(new Event('daftar:logout'))} title="خروج از حساب محلی"><LogOut size={16}/> خروج</button>
      </div>
    </header>

    <section className="welcome"><div><p className="eyebrow">داپ · دفتر الکترونیک پَلمه · نسخه ۰٫۵٫۰</p><h1>اینجا بنویس؛<br/><em>بگذار درخت‌های بیشتری بمانند.</em></h1><p className="brand-definition"><strong>پَلمه:</strong> لوح یا تخته‌ای کهن برای نوشتن و مشق‌کردن.</p><p className="intro">دفترها، متن‌ها و دست‌نوشته‌ها ابتدا روی دستگاه ذخیره می‌شوند. برای انتقال به دستگاه دیگر، از نسخه پشتیبان استفاده کن.</p></div><div className="device-note"><div className="device-switcher" role="group" aria-label="انتخاب پیش‌نمایش دستگاه"><button type="button" className={devicePreview === 'mobile' ? 'active' : ''} aria-pressed={devicePreview === 'mobile'} onClick={() => changeDevicePreview('mobile')} title="پیش‌نمایش موبایل"><Smartphone/><small>موبایل</small></button><button type="button" className={devicePreview === 'tablet' ? 'active' : ''} aria-pressed={devicePreview === 'tablet'} onClick={() => changeDevicePreview('tablet')} title="پیش‌نمایش تبلت"><Tablet/><small>تبلت</small></button><button type="button" className={devicePreview === 'desktop' ? 'active' : ''} aria-pressed={devicePreview === 'desktop'} onClick={() => changeDevicePreview('desktop')} title="پیش‌نمایش رایانه"><Laptop/><small>رایانه</small></button></div><span>پیش‌نمایش چیدمان دستگاه</span></div></section>

    <section className={`workspace ${!activeNotebook ? 'library-home' : 'has-open-notebook'}`}>
      <aside className="library">
        <div className="section-head"><div><h2>کتابخانه دفترها</h2><span>{notebooks.length} دفتر در گروه‌های موضوعی</span></div><div className="library-head-actions"><button className="theme-picker-button" onClick={() => setThemeDialogOpen(true)} title="انتخاب تم کتابخانه و رنگ کاغذ دفتر"><Palette size={18}/><span>تم و کاغذ</span></button><button className="primary small" onClick={createNotebook}><Plus size={17}/> دفتر جدید</button></div></div>
        <label className="search"><Search size={17}/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="جست‌وجوی دفتر، متن، استاد…"/></label>
        {search.trim().length > 1 && <div className="search-results"><strong>نتایج جست‌وجو</strong>{searchResults.length ? searchResults.map((result) => <button key={result.pageId} onClick={() => chooseSearchResult(result)}><b>{result.notebookTitle} / {result.title}</b><small>{result.excerpt || 'بدون متن'}</small></button>) : <small>نتیجه‌ای پیدا نشد.</small>}</div>}
        <div className="book-list">{!ready ? <p className="empty">در حال آماده‌سازی فضای محلی…</p> : filteredNotebooks.length === 0 ? <div className="empty-state"><FolderOpen size={36}/><strong>هنوز دفتری نداری</strong><span>اولین دفتر خودت را بساز.</span></div> : groupedNotebooks.map(([category, items], groupIndex) => <section className="book-category" key={category}><div className="book-category-heading"><span className="category-bullet" style={{ background: palette[groupIndex % palette.length] }}/><h3>{category}</h3><small>{items.length} دفتر</small></div><div className="book-grid">{items.map((notebook, index) => { const NotebookIcon = [BookOpen, BookMarked, FileText, CalculatorIcon, PenLine][(index + groupIndex) % 5]; return <article key={notebook.id} className={`notebook-card ${activeNotebook?.id === notebook.id ? 'selected' : ''}`} style={{ '--book-accent': notebook.color } as CSSProperties}><button className="notebook-card-open" onClick={() => openNotebook(notebook)} aria-label={`باز کردن دفتر ${notebook.title}`} title={notebook.title}><span className="notebook-cover"><span className="notebook-cover-brand"><span>DAAP · پَلمه</span></span><span className="notebook-cover-center"><img className="notebook-cover-logo" src="/daap-logo.png" alt="نشان داپ" aria-hidden="true"/><strong>{notebook.title}</strong><small>{notebook.subject || 'دفتر شخصی'}</small></span><span className="notebook-cover-bottom"><span className="notebook-cover-ornament" aria-hidden="true">✦ ─ ✦</span><span className="notebook-card-date">{formatCalendarDate(notebook.updatedAt, calendarType)}</span></span></span></button><button className="notebook-card-delete" aria-label={`انتقال دفتر ${notebook.title} به سطل بازیافت`} title="انتقال به سطل بازیافت" onClick={() => removeNotebook(notebook)}><Trash2 size={15}/></button></article>; })}</div></section>)}</div>
        <div className="storage-card"><div><span className="storage-dot"/> <strong>نگهداری دفترها در این دستگاه</strong></div><p>داپ دفترها و نوشته‌ها را روی همین دستگاه ذخیره می‌کند. پس از ساخت اولین دفتر (یا همین حالا، اگر قبلاً دفتر ساخته‌ای)، یک‌بار روی «درخواست نگهداری» بزن تا از مرورگر بخواهی هنگام کمبود فضای دستگاه، اطلاعات داپ را خودکار پاک نکند. این کار جای پشتیبان‌گیری را نمی‌گیرد و مانع حذف دستی یا خرابی دستگاه نمی‌شود.</p><small className="storage-protection-status">{storageProtectionInfo}</small><small>{storageInfo}</small><button className="text-action" onClick={enableOfflineStorage} title="پس از ساخت اولین دفتر، یک‌بار درخواست کن تا مرورگر داده‌های داپ را در زمان کمبود فضا خودکار پاک نکند"><ShieldCheck size={14}/> درخواست نگهداری</button></div>
        <div className="trash-head"><button className="outline full" onClick={() => { setShowTrash(!showTrash); refreshTrash(); }}><Trash2 size={15}/> سطل بازیافت ({trashItems.length})</button></div>
        {showTrash && <div className="trash-list">{trashItems.length === 0 ? <small>سطل بازیافت خالی است.</small> : trashItems.map((item) => <div key={item.id}><span><b>{item.title}</b><small>{item.kind === 'notebook' ? 'دفتر' : 'صفحه'} · {formatCalendarDate(item.deletedAt, calendarType)}</small></span><button title="بازیابی" onClick={() => restoreItem(item)}><RotateCcw size={15}/></button><button title="حذف دائمی" onClick={() => deleteForever(item)}><X size={15}/></button></div>)}</div>}
      </aside>

      <section className="editor">
        {!activeNotebook || !activePage ? <div className="editor-empty"><img className="editor-empty-logo" src="/daap-logo.png" alt="نشان داپ"/><h2>یک دفتر را باز کن</h2><p>یا یک دفتر تازه بساز و اولین یادداشتت را بنویس.</p><button className="primary" onClick={createNotebook}><FilePlus2 size={17}/> ساخت دفتر جدید</button></div> : <>
          <div className="editor-head"><div><span className="crumb">دفترهای من / {activeNotebook.title}</span><h2>{activeNotebook.title}</h2><small className="subject-caption">{activeNotebook.subject}</small></div><div className="editor-actions"><span className="editor-brand-logo" aria-label="لوگوی داپ"><img src="/daap-logo.png" alt="نشان داپ"/></span><button className="outline" onClick={editNotebook}><Edit3 size={15}/> مشخصات دفتر</button><button className="outline" onClick={addPage}><FilePlus2 size={16}/> صفحه جدید</button><button className="outline close-notebook-button" onClick={() => void closeNotebook()} title="بستن دفتر و بازگشت به کتابخانه"><X size={15}/> بستن دفتر</button></div></div>
          <div className="page-tabs">{pages.map((page) => <button key={page.id} className={activePage.id === page.id ? 'active' : ''} onClick={() => { void selectPage(page); }}>{page.pageNumber}</button>)}</div>
          <div className="page-toolbar">
            <div className="mode-switch"><button className={mode === 'text' ? 'active' : ''} onClick={() => setMode('text')}><FileText size={15}/> تایپ</button><button className={mode === 'ink' ? 'active' : ''} onClick={() => setMode('ink')}><PenLine size={15}/> دست‌نویسی</button></div>
            <div className="text-style-tools"><label>اندازه <input type="range" min="11" max="24" value={activePage.fontSize || 14} onChange={(event) => updatePage({ fontSize: Number(event.target.value) }, true)}/></label><input aria-label="رنگ نوشته" type="color" value={activePage.textColor || '#28394c'} onChange={(event) => updatePage({ textColor: event.target.value }, true)} title="رنگ نوشته"/></div>
            <div className="page-actions">{mode === 'text' && <><button type="button" className="tool-button history-toolbar-button" onMouseDown={(event) => event.preventDefault()} onClick={() => { if (richEditorRef.current) richEditorRef.current.undo(); else document.execCommand('undo'); }} title="واگرد آخرین تغییر"><Undo2 size={15}/> واگرد</button><button type="button" className="tool-button history-toolbar-button" onMouseDown={(event) => event.preventDefault()} onClick={() => { if (richEditorRef.current) richEditorRef.current.redo(); else document.execCommand('redo'); }} title="بازانجام تغییر"><Redo2 size={15}/> بازانجام</button></>}{mode === 'text' && activePage.richHtml === undefined && <button className="tool-button" onClick={enableRichEditor} title="فعال‌کردن قالب‌بندی، جدول و پیست هوشمند Word"><Edit3 size={15}/> ویرایشگر قالب‌بندی</button>}<button className="tool-button" onMouseDown={(event) => { event.preventDefault(); richEditorRef.current?.rememberSelection(); }} onClick={() => setCalculatorOpen((value) => !value)} title="ماشین‌حساب"><CalculatorIcon size={15}/> ماشین‌حساب</button>{activePage.richHtml === undefined && <><button className="tool-button" onClick={() => imageInput.current?.click()} title="افزودن تصویر در محل نشانگر متن"><ImagePlus size={15}/> تصویر</button><input ref={imageInput} type="file" accept="image/*" multiple hidden onChange={addImages}/></>}<button className="tool-button" onClick={exportCurrentDocx} title="خروجی متن در قالب Word" aria-label="خروجی متن"><FileDown size={15}/> خروجی متن</button><button className="toolbar-icon" onClick={printCurrentNotebook} title="چاپ یا ذخیره PDF"><Printer size={16}/></button><button className="toolbar-icon danger" onClick={removePage} title="انتقال صفحه به سطل بازیافت"><Trash2 size={16}/></button></div>
          </div>
          {calculatorOpen && <div className="calculator-panel daap-calculator"><div className="calculator-heading"><strong><CalculatorIcon size={15}/> ماشین‌حساب و کتابخانه فرمول‌ها</strong><button onClick={() => setCalculatorOpen(false)} title="بستن"><X size={15}/></button></div><div className="formula-tabs"><button className={calculatorTab === 'calculate' ? 'active' : ''} onClick={() => setCalculatorTab('calculate')}>محاسبه علمی</button><button className={calculatorTab === 'library' ? 'active' : ''} onClick={() => setCalculatorTab('library')}>فرمول‌های من ({formulas.length})</button></div>{calculatorTab === 'calculate' ? <><div className="calculator-controls"><input value={calculatorExpression} onChange={(event) => setCalculatorExpression(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && calculatorValue !== null) appendCalculation(calculatorExpression, calculatorValue); }} placeholder="مثلاً: sqrt(25) + sin(30°) یا (۱۲۵ + ۷۵) × ۳" dir="auto"/><span>{calculatorValue === null ? 'عبارت قابل محاسبه را وارد کن' : 'نتیجه: ' + formatCalculationResult(calculatorValue)}</span><button className="primary small" disabled={calculatorValue === null} onMouseDown={(event) => event.preventDefault()} onClick={() => calculatorValue !== null && appendCalculation(calculatorExpression, calculatorValue)}>درج نتیجه پس از تأیید</button><button className="outline small" onClick={() => beginEditFormula()}>ذخیره عبارت به‌عنوان فرمول</button></div><p className="formula-help">توابع: sin، cos، tan، sqrt، ln، log، abs، exp · ثابت‌ها: pi، e، tau · توان: ^ · فاکتوریل: ! · زاویه: ° (درجه)</p></> : <><div className="formula-editor"><input value={formulaTitle} onChange={(event) => setFormulaTitle(event.target.value)} placeholder="نام فرمول؛ مثال: قانون دوم نیوتن"/><select value={formulaDomain} onChange={(event) => setFormulaDomain(event.target.value as FormulaDomain)}><option>ریاضی</option><option>فیزیک</option><option>شیمی</option><option>مهندسی</option><option>آمار</option><option>مالی</option><option>سایر</option></select><textarea value={formulaExpression} onChange={(event) => setFormulaExpression(event.target.value)} placeholder="عبارت یا قالب فرمول؛ مثال: F = m × a ، H₂O ، E = mc²" rows={2}/><input value={formulaDescription} onChange={(event) => setFormulaDescription(event.target.value)} placeholder="شرح، متغیرها یا واحدها (اختیاری)"/><div className="formula-editor-actions"><button className="primary small" onClick={() => void persistFormula()}>{editingFormulaId ? 'ذخیره ویرایش' : 'ذخیره فرمول'}</button><button className="outline small" onClick={() => { setEditingFormulaId(null); setFormulaTitle(''); setFormulaExpression(''); setFormulaDescription(''); }}>پاک‌کردن فرم</button></div></div><input className="formula-search" value={formulaSearch} onChange={(event) => setFormulaSearch(event.target.value)} placeholder="جست‌وجو در نام، حوزه و عبارت فرمول‌ها"/><div className="formula-list">{formulas.filter((item) => (item.title + ' ' + item.domain + ' ' + item.expression + ' ' + (item.description || '')).toLocaleLowerCase().includes(formulaSearch.trim().toLocaleLowerCase())).map((item) => <article className="formula-item" key={item.id}><div className="formula-item-main"><strong>{item.title}</strong><span>{item.domain}</span><code dir="auto">{item.expression}</code>{item.description && <small>{item.description}</small>}</div><div className="formula-item-actions"><button title={item.favorite ? 'برداشتن از برگزیده‌ها' : 'افزودن به برگزیده‌ها'} onClick={() => void toggleFormulaFavorite(item)}>{item.favorite ? '★' : '☆'}</button><button onClick={() => insertSavedFormula(item)}>درج در دفتر</button><button onClick={() => beginEditFormula(item)}>ویرایش</button><button onClick={() => void removeSavedFormula(item)}>حذف</button></div></article>)}{formulas.length === 0 && <p className="formula-empty">هنوز فرمولی ذخیره نشده است. اولین فرمول خودت را در فرم بالا ثبت کن.</p>}</div></>}</div>}{mode === 'text' && detectedCalculation && <div className="calculation-detected"><span>محاسبه تشخیص داده شد: <b>{detectedCalculation.expression}</b> = <b>{formatCalculationResult(detectedCalculation.result)}</b></span><button onMouseDown={(event) => { event.preventDefault(); richEditorRef.current?.rememberSelection(); }} onClick={() => appendCalculation(detectedCalculation.expression, detectedCalculation.result)}>درج نتیجه</button></div>}
          <div id="paper-viewport" className="paper-viewport">
          <article ref={paperRef} className="paper-a4" data-page-style={activeNotebook.pageStyle ?? 'ruled'} data-paper-size={activeNotebook.paperSize ?? 'a4'} style={{ '--paper-user-color': paperColor } as CSSProperties}>
            <div className="paper-meta"><input aria-label="عنوان صفحه" value={activePage.title} onChange={(event) => updatePage({ title: event.target.value })} onBlur={() => activePage && persistImmediately(activePage)}/><button className="date-display" aria-label="تاریخ صفحه" onClick={() => { setDateDraft(activePage.pageDate || today()); setDateDialogOpen(true); }}>{formatCalendarDate(activePage.pageDate || activePage.createdAt, calendarType)} · تغییر</button></div>
            <div className="page-meta-grid"><input value={activePage.subject || ''} onChange={(event) => updatePage({ subject: event.target.value })} placeholder="موضوع صفحه" aria-label="موضوع صفحه" onBlur={() => activePage && persistImmediately(activePage)}/><input value={activePage.teacher || ''} onChange={(event) => updatePage({ teacher: event.target.value })} placeholder="نام استاد / نویسنده" aria-label="نام استاد یا نویسنده" onBlur={() => activePage && persistImmediately(activePage)}/></div>
            <div className="ink-workspace mixed-writing-workspace" style={{ gridTemplateRows: `auto minmax(0, ${inkWritingPercent}fr) minmax(0, ${100 - inkWritingPercent}fr)` }}>
              <div className="ink-tools mixed-ink-tools">
                <div className="ink-colors">{inkColors.map((color) => <button key={color} aria-label={`رنگ ${color}`} className={inkColor === color ? 'chosen' : ''} style={{ background: color }} onClick={() => setInkColor(color)}/>)}</div>
                <label>ضخامت قلم <input type="range" min="1" max="12" step="0.5" value={penWidth} onChange={(event) => setPenWidth(Number(event.target.value))}/></label>
                <label className="ink-split-control">سهم دست‌نویس ${inkWritingPercent}% · سهم تایپ ${100 - inkWritingPercent}% <input type="range" min="50" max="90" step="5" value={inkWritingPercent} onChange={(event) => changeInkWritingPercent(Number(event.target.value))}/></label>
                <button onClick={() => { const strokes = [...(activePage.inkStrokes || [])]; strokes.pop(); updatePage({ inkStrokes: strokes }, true); }} title="واگرد آخرین خط"><Undo2 size={15}/></button>
                <button onClick={() => { void askConfirm('پاک‌کردن دست‌نوشته', 'تمام دست‌نوشته این صفحه پاک شود؟').then((confirmed) => { if (confirmed) updatePage({ inkStrokes: [] }, true); }); }} title="پاک‌کردن دست‌نوشته"><Eraser size={15}/></button>
                <label className="ink-language-control">زبان تشخیص <select value={inkLanguage} onChange={(event) => changeInkLanguage(event.target.value as InkRecognitionLanguage)}><option value="fa">فارسی</option><option value="en-US">English (US)</option></select></label>
                {nativeInkAvailable && <div className="ink-model-controls">
                  <small>مدل {inkLanguage === 'fa' ? 'فارسی' : 'انگلیسی'}: {inkModelStateLabels[selectedInkModelState]}</small>
                  <button type="button" className="outline" onClick={downloadSelectedInkModel} disabled={selectedInkModelState === 'downloading' || selectedInkModelState === 'ready'}>
                    {selectedInkModelState === 'downloading' ? 'در حال دریافت مدل…' : selectedInkModelState === 'ready' ? 'مدل آماده است' : selectedInkModelState === 'error' ? 'تلاش مجدد دریافت مدل' : 'دریافت مدل تشخیص'}
                  </button>
                </div>}
                <button type="button" className="outline" onClick={requestInkRecognition} disabled={inkRecognitionBusy || !(activePage.inkStrokes || []).length || (nativeInkAvailable && selectedInkModelState === 'downloading')}><Sparkles size={14}/>{inkRecognitionBusy ? 'در حال تشخیص…' : nativeInkAvailable && selectedInkModelState === 'downloading' ? 'در انتظار آماده‌شدن مدل…' : 'تشخیص دست‌خط'}</button>
              </div>
              <svg className="ink-canvas" viewBox="0 0 1000 1414" preserveAspectRatio="none" onPointerDown={startStroke} onPointerMove={moveStroke} onPointerUp={finishStroke} onPointerCancel={finishStroke} aria-label="ناحیه دست‌نویسی بالای همان صفحه؛ متن تایپی در پایین"><rect x="0" y="0" width="1000" height="1414" fill="transparent"/>{(activePage.inkStrokes || []).map((stroke) => <path key={stroke.id} d={strokePath(stroke)} fill="none" stroke={stroke.color} strokeWidth={stroke.width} strokeLinecap="round" strokeLinejoin="round"/>)}{draftStroke && <path d={strokePath(draftStroke)} fill="none" stroke={draftStroke.color} strokeWidth={draftStroke.width} strokeLinecap="round" strokeLinejoin="round"/>}</svg>
              <div className="ink-transcription mixed-text-area">
                <div className="mixed-text-heading">
                  <div><strong>متن تایپی همین صفحه</strong><small>دست‌نویس و تایپ در یک برگه ذخیره می‌شوند؛ سهم هر بخش قابل تنظیم است.</small></div>
                  {activePage.transcriptionEngine && <small className="ink-recognition-meta">موتور تشخیص: {activePage.transcriptionEngine} · {activePage.transcriptionLanguage === 'fa' ? 'فارسی' : 'انگلیسی'}</small>}
                  {transcriptionCalculation && <small className="transcription-calculation">{transcriptionCalculation.expression} = {formatCalculationResult(transcriptionCalculation.result)}</small>}
                </div>
                {activePage.transcriptionCandidates && activePage.transcriptionCandidates.length > 1 && <div className="ink-candidates"><span>پیشنهادهای تشخیص:</span>{activePage.transcriptionCandidates.map((candidate, index) => <button key={`${index}-${candidate}`} type="button" onClick={() => updatePage({ transcriptionText: candidate }, true)}>{candidate}</button>)}</div>}
                {activePage.transcriptionText?.trim() && <div className="legacy-transcription-field"><textarea rows={2} aria-label="متن تشخیص‌شده از دست‌نویس" value={activePage.transcriptionText} onChange={(event) => updatePage({ transcriptionText: event.target.value }, true)}/><button className="outline" onClick={appendTranscriptionToText}>افزودن متن تشخیص‌شده به نوشته تایپی</button></div>}
                <div className="mixed-text-editor-host">
                  {activePage.richHtml !== undefined ? <div className="rich-editor-host" style={{ fontSize: `${activePage.fontSize || 14}px`, color: activePage.textColor || '#28394c' }}><RichTextEditor ref={richEditorRef} key={activePage.id} pageId={activePage.id} syncKey={richEditorRevision} initialHtml={activePage.richHtml} initialCursorOffset={activePage.cursorPosition ?? 0} onCaretChange={(offset) => updatePage({ cursorPosition: offset })} autoFocusEnd={focusNextPageRef.current === activePage.id} nextPageHtml={mergeableNextPage?.richHtml} layoutKey={devicePreview} onAutoFocusEndDone={() => { if (focusNextPageRef.current === activePage.id) focusNextPageRef.current = null; }} insertTextRequest={calculatorInsertRequest} onInsertTextHandled={(id) => setCalculatorInsertRequest((current) => current?.id === id ? null : current)} onChange={(html, text) => { setMode('text'); updatePage({ richHtml: html, content: text }); }} onOverflow={(currentHtml, overflowHtml) => handleAutomaticPageOverflow(currentHtml, overflowHtml)} onUnderflow={(currentHtml, nextRemainderHtml) => handleAutomaticPageUnderflow(currentHtml, nextRemainderHtml)} onBlur={(html, text) => activePage && updatePage({ richHtml: html, content: text }, true)}/></div> : <div className="inline-text-editor" style={{ fontSize: `${activePage.fontSize || 14}px`, color: activePage.textColor || '#28394c' }}>{splitInlineContent(activePage.content, activePage.images || []).map((part, index) => part.type === 'text' ? <textarea key={part.key} className="text-canvas" dir="auto" spellCheck value={part.text} onSelect={(event) => rememberTextSelection(index, event.currentTarget.selectionStart)} onChange={(event) => { setMode('text'); updateTextPart(index, event.target.value); }} onPaste={(event) => pasteWordIntoLegacyPage(event, index)} onBlur={() => activePage && persistImmediately(activePage)} placeholder="از اینجا شروع به نوشتن کن…\n\nمی‌توانی فارسی یا English بنویسی. متن روی دستگاه ذخیره می‌شود."/> : <figure key={part.key} className="inline-image-item" style={{ width: `${part.image.widthPercent || 70}%` }}><img src={part.image.dataUrl} alt={part.image.name}/><figcaption><span>{part.image.name}</span><input type="range" min="15" max="100" defaultValue={part.image.widthPercent || 70} onInput={resizeInlineImageLive} onPointerUp={(event) => resizeInlineImage(part.image.id, Number(event.currentTarget.value))} onKeyUp={(event) => resizeInlineImage(part.image.id, Number(event.currentTarget.value))}/><button onClick={() => updatePage({ images: (activePage.images || []).filter((image) => image.id !== part.image.id), content: activePage.content.replace(imageToken(part.image.id), '') }, true)} title="حذف تصویر"><X size={13}/></button></figcaption></figure>)}</div>}
                </div>
              </div>
            </div>
            <input className="comment-input" value={activePage.comment || ''} onChange={(event) => updatePage({ comment: event.target.value })} onBlur={() => activePage && persistImmediately(activePage)} placeholder="توضیح یا یادداشت کوتاه این صفحه…" aria-label="توضیح صفحه"/>
            <div className="paper-footer"><span>صفحه {activePage.pageNumber} از {pages.length}</span><span className={`status-message status-${statusTone}`}>{status}</span></div>
          </article>
          </div>
          <div className="editor-bottom"><span><BookMarked size={14}/> صفحه‌بندی A4 · ذخیره خودکار محلی</span><span>تشخیص خودکار دست‌خط با اتصال موتور بومی دستگاه فعال می‌شود.</span></div>
        </>}
      </section>
    </section>
    {themeDialogOpen && <div className="modal-backdrop"><section className="settings-modal theme-settings-modal" dir="rtl"><div className="modal-heading"><Palette size={21}/><h2>ظاهر کتابخانه و رنگ کاغذ</h2></div><p>تم ملایم فهرست دفترها و رنگ زمینه برگه‌های نوشتن را جداگانه انتخاب کنید. رنگ کاغذ فقط در نمایش اعمال می‌شود و فایل‌های چاپ، PDF و Word با زمینه سفید تولید می‌شوند.</p><div className="theme-section-title">تم ملایم کتابخانه</div><div className="home-theme-choices">{HOME_THEMES.map((theme) => <button type="button" key={theme.id} className={`home-theme-choice ${homeTheme === theme.id ? 'selected' : ''}`} onClick={() => chooseHomeTheme(theme.id)}><span className="theme-color-swatch" style={{ background: theme.color }}/><span><b>{theme.title}</b><small>{theme.description}</small></span>{homeTheme === theme.id && <Sparkles size={17}/>}</button>)}</div><label className="custom-home-color"><span><b>رنگ دلخواه شما</b><small>یک رنگ ملایم انتخاب کنید؛ انتخاب شما ذخیره می‌شود.</small></span><input type="color" value={homeCustomColor} onChange={(event) => chooseCustomHomeColor(event.target.value)}/></label><div className="theme-section-title paper-theme-title">رنگ برگه‌های نوشتن</div><div className="paper-color-choices">{PAPER_COLORS.map((choice) => <button type="button" key={choice.color} className={`paper-color-choice ${paperColor === choice.color ? 'selected' : ''}`} onClick={() => choosePaperColor(choice.color)} aria-pressed={paperColor === choice.color}><span className="paper-color-swatch" style={{ background: choice.color }}/><b>{choice.title}</b>{paperColor === choice.color && <Sparkles size={15}/>}</button>)}</div><label className="custom-home-color paper-custom-color"><span><b>رنگ دلخواه برگه</b><small>رنگ انتخابی فقط در صفحه‌نمایش دیده می‌شود.</small></span><input type="color" value={paperColor} onChange={(event) => choosePaperColor(event.target.value)}/></label><div className="modal-actions"><button className="outline" onClick={() => setThemeDialogOpen(false)}>بستن</button></div></section></div>}
    {installHelpOpen && <div className="modal-backdrop"><section className="settings-modal install-help-modal" dir="rtl"><div className="modal-heading"><AppWindow size={22}/><h2>افزودن داپ به دستگاه یعنی چه؟</h2></div><p>این گزینه نسخه وب داپ را به صفحه اصلی موبایل یا دسکتاپ رایانه اضافه می‌کند تا با آیکون داپ و در پنجره‌ای مستقل باز شود.</p><div className="install-explain-list"><div><Smartphone size={20}/><span><b>موبایل و تبلت</b><small>در منوی مرورگر، «افزودن به صفحه اصلی» را انتخاب کنید.</small></span></div><div><Laptop size={20}/><span><b>رایانه</b><small>در Chrome یا Edge، گزینه «Install app» یا «نصب برنامه» را از منوی مرورگر انتخاب کنید.</small></span></div></div><p className="install-disclaimer">این کار فایل EXE یا APK نصب نمی‌کند، هزینه‌ای ندارد و حساب ابری ایجاد نمی‌کند. برای استفاده در این رایانه همچنان سرور محلی باید اجرا باشد.</p><div className="modal-actions"><button className="primary" onClick={() => setInstallHelpOpen(false)}>متوجه شدم</button></div></section></div>}
    {cloudSyncOpen && <CloudSyncDialog onClose={() => setCloudSyncOpen(false)} />}
    {vaultCopyOpen && <LocalVaultTransferDialog
      onClose={() => setVaultCopyOpen(false)}
      beforeStart={async () => {
        if (activePage) await flushPage(activePage);
        else if (pendingSave.current) await pendingSave.current;
      }}
    />}
    {notebookCreateOpen && <div className="modal-backdrop"><section className="settings-modal notebook-create-modal" dir="rtl" aria-label="ساخت دفتر جدید"><div className="modal-heading"><BookOpen size={22}/><h2>ساخت دفتر جدید</h2></div><p>نام، دسته‌بندی و نوع کاغذ دفتر را انتخاب کنید. این الگو به همه صفحه‌های همین دفتر اعمال می‌شود.</p><label className="create-field">نام دفتر<input value={newNotebookTitle} onChange={(event) => setNewNotebookTitle(event.target.value)} autoFocus maxLength={80} placeholder="مثلاً دفتر زبان انگلیسی"/></label><label className="create-field">دسته‌بندی دفتر<select value={creatingNotebookCategory ? '__new__' : newNotebookSubject} onChange={(event) => { if (event.target.value === '__new__') { setCreatingNotebookCategory(true); setNewNotebookCustomSubject(''); } else { setCreatingNotebookCategory(false); setNewNotebookSubject(event.target.value); } }}><option value="یادداشت‌های شخصی">یادداشت‌های شخصی</option>{Array.from(new Set(notebooks.map((notebook) => notebook.subject).filter(Boolean))).filter((subject) => subject !== 'یادداشت‌های شخصی').map((subject) => <option key={subject} value={subject}>{subject}</option>)}<option value="__new__">＋ ایجاد دسته‌بندی جدید</option></select>{creatingNotebookCategory && <input value={newNotebookCustomSubject} onChange={(event) => setNewNotebookCustomSubject(event.target.value)} maxLength={60} placeholder="نام دسته‌بندی جدید را وارد کن"/>}</label><label className="create-field">اندازه کاغذ<select value={newNotebookPaperSize} onChange={(event) => setNewNotebookPaperSize(event.target.value as NotebookPaperSize)}>{NOTEBOOK_PAPER_SIZES.map((paper) => <option key={paper.id} value={paper.id}>{paper.title} — {paper.dimensions}</option>)}</select><small>این اندازه برای نمایش دفتر، چاپ و خروجی Word/PDF ذخیره می‌شود.</small></label><div className="page-style-title"><strong>انتخاب نوع خط صفحه</strong><small>برای مثال، دفتر زبان انگلیسی می‌تواند الگوی دوخطی یا سه‌خطی داشته باشد.</small></div><div className="page-style-grid">{NOTEBOOK_PAGE_STYLES.map((style) => <button type="button" key={style.id} className={`page-style-choice ${newNotebookPageStyle === style.id ? 'selected' : ''}`} onClick={() => setNewNotebookPageStyle(style.id)} aria-pressed={newNotebookPageStyle === style.id}><span className={`page-style-swatch pattern-${style.id}`} aria-hidden="true"><i/><i/><i/></span><b>{style.title}</b><small>{style.description}</small></button>)}</div><div className="modal-actions"><button className="primary" onClick={() => void confirmCreateNotebook()}>ساخت دفتر</button><button className="outline" onClick={() => setNotebookCreateOpen(false)}>انصراف</button></div></section></div>}
    {appDialog && <div className="modal-backdrop"><section className="settings-modal app-dialog" dir="rtl"><div className="modal-heading"><ShieldCheck size={21}/><h2>{appDialog.title}</h2></div><p>{appDialog.message}</p>{appDialog.kind === 'prompt' && <input className="app-dialog-input" autoFocus value={appDialog.value} onChange={(event) => setAppDialog((current) => current?.kind === 'prompt' ? { ...current, value: event.target.value } : current)}/>}<div className="modal-actions"><button className="primary" onClick={acceptAppDialog}>{appDialog.kind === 'prompt' ? 'تأیید' : 'بله'}</button><button className="outline" onClick={cancelAppDialog}>انصراف</button></div></section></div>}
    {calendarDialog && <div className="modal-backdrop"><section className="settings-modal" dir="rtl"><div className="modal-heading"><CalendarDays size={20}/><h2>انتخاب نوع تقویم</h2></div><p>تاریخ‌ها در دفترها، صفحه‌ها، فهرست‌ها و گزارش‌ها با تقویم انتخابی نمایش داده می‌شوند. این انتخاب در تنظیمات محلی ذخیره می‌شود.</p><div className="calendar-choices">{(['persian','gregorian','islamic'] as CalendarType[]).map((type) => <label key={type} className={calendarDraft === type ? 'selected' : ''}><input type="radio" name="calendar" checked={calendarDraft === type} onChange={() => setCalendarDraft(type)}/><span><b>{CALENDAR_LABELS[type]}</b><small>{type === 'persian' ? 'پیش‌فرض برای کاربران فارسی‌زبان' : type === 'gregorian' ? 'تقویم میلادی برای نسخه بین‌المللی' : 'تقویم هجری قمری'}</small></span></label>)}</div><div className="modal-actions"><button className="primary" onClick={saveCalendarChoice}>ذخیره انتخاب</button><button className="outline" onClick={() => setCalendarDialog(false)}>بستن</button></div></section></div>}
    {dateDialogOpen && activePage && <div className="modal-backdrop"><section className="settings-modal date-modal" dir="rtl"><div className="modal-heading"><CalendarDays size={20}/><h2>تغییر تاریخ صفحه</h2></div><p>تاریخ ذخیره‌شده به‌صورت استاندارد نگهداری می‌شود و نمایش آن مطابق تقویم انتخابی شماست: <b>{CALENDAR_LABELS[calendarType]}</b>.</p><label className="date-picker-label">انتخاب تاریخ <input type="date" lang={calendarType === 'gregorian' ? 'en-GB' : 'fa-IR'} value={dateDraft} onChange={(event) => setDateDraft(event.target.value)}/></label><p className="date-preview">نمایش در دفتر: {formatCalendarDate(dateDraft, calendarType)}</p><div className="modal-actions"><button className="primary" onClick={() => { updatePage({ pageDate: dateDraft }, true); setDateDialogOpen(false); }}>ثبت تاریخ</button><button className="outline" onClick={() => setDateDialogOpen(false)}>انصراف</button></div></section></div>}
    <footer className="footer"><span>داپ · دفتر الکترونیک پَلمه · نسخه ۰٫۵٫۰</span><span>اطلاعات روی همین دستگاه ذخیره می‌شود؛ برای انتقال، پشتیبان JSON بگیرید.</span></footer>
  </main>;
}

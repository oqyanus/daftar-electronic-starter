import { openDB, type DBSchema } from 'idb';
import type { EncryptedLocalRecord, LocalRecordContext, WrappedLocalVaultKey } from './local-crypto';
import type { FormulaEntry, ImportableLocalDocument, LocalDocument, Notebook, NotebookPage, TrashRecord } from './types';
import { getUserPreferences, saveUserPreferences } from './preferences';
import { isNotebookPageStyle } from './page-styles';

export type LocalVaultMigrationReceipt = {
  status: 'in-progress' | 'verified';
  sourceDatabaseVersion: number;
  startedAt: string;
  completedAt?: string;
  recordCounts: Record<LocalRecordContext['store'], number>;
};

export type LocalVaultMetadata = {
  id: 'default';
  version: 1;
  envelope: WrappedLocalVaultKey;
  createdAt: string;
  migration?: LocalVaultMigrationReceipt;
};

export type LocalVaultStoredRecord = {
  id: string;
  store: LocalRecordContext['store'];
  recordId: string;
  envelope: EncryptedLocalRecord;
  updatedAt: string;
};

export interface DaftarDB extends DBSchema {
  notebooks: { key: string; value: Notebook; indexes: { 'by-updated': string } };
  pages: { key: string; value: NotebookPage; indexes: { 'by-notebook': string; 'by-updated': string } };
  trash: { key: string; value: TrashRecord; indexes: { 'by-deleted': string } };
  formulas: { key: string; value: FormulaEntry; indexes: { 'by-updated': string; 'by-domain': string } };
  vaultMeta: { key: string; value: LocalVaultMetadata };
  vaultRecords: { key: string; value: LocalVaultStoredRecord; indexes: { 'by-store': LocalRecordContext['store']; 'by-updated': string } };
}

// Keep the database name unchanged so existing v0.1 notebooks are retained.
const DB_NAME = 'daftar-electronic-local';
const DB_VERSION = 4;

export async function getLocalDB() {
  if (typeof window === 'undefined') throw new Error('Local database is available only in the browser.');
  return openDB<DaftarDB>(DB_NAME, DB_VERSION, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        const notebooks = db.createObjectStore('notebooks', { keyPath: 'id' });
        notebooks.createIndex('by-updated', 'updatedAt');
        const pages = db.createObjectStore('pages', { keyPath: 'id' });
        pages.createIndex('by-notebook', 'notebookId');
        pages.createIndex('by-updated', 'updatedAt');
      }
      if (oldVersion < 2 && !db.objectStoreNames.contains('trash')) {
        const trash = db.createObjectStore('trash', { keyPath: 'id' });
        trash.createIndex('by-deleted', 'deletedAt');
      }
      if (oldVersion < 3 && !db.objectStoreNames.contains('formulas')) {
        const formulas = db.createObjectStore('formulas', { keyPath: 'id' });
        formulas.createIndex('by-updated', 'updatedAt');
        formulas.createIndex('by-domain', 'domain');
      }
      // Version 4 adds isolated encrypted-vault stores. Existing plaintext stores
      // are deliberately left untouched; no records are copied, rewritten or deleted.
      if (oldVersion < 4) {
        if (!db.objectStoreNames.contains('vaultMeta')) {
          db.createObjectStore('vaultMeta', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('vaultRecords')) {
          const vaultRecords = db.createObjectStore('vaultRecords', { keyPath: 'id' });
          vaultRecords.createIndex('by-store', 'store');
          vaultRecords.createIndex('by-updated', 'updatedAt');
        }
      }
    },
  });
}

export async function listNotebooks() {
  const db = await getLocalDB();
  return (await db.getAll('notebooks')).filter((n) => !n.deletedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function listPages(notebookId: string) {
  const db = await getLocalDB();
  return (await db.getAllFromIndex('pages', 'by-notebook', notebookId)).filter((p) => !p.deletedAt).sort((a, b) => a.pageNumber - b.pageNumber);
}

export async function saveNotebook(notebook: Notebook) {
  const db = await getLocalDB();
  await db.put('notebooks', notebook);
}

export async function saveNotebookAndPages(notebook: Notebook, pages: NotebookPage[]) {
  const db = await getLocalDB();
  const tx = db.transaction(['notebooks', 'pages'], 'readwrite');
  tx.objectStore('notebooks').put(notebook);
  const pageStore = tx.objectStore('pages');
  for (const page of pages) pageStore.put(page);
  await tx.done;
}

export async function savePage(page: NotebookPage) {
  const db = await getLocalDB();
  const tx = db.transaction(['pages', 'notebooks'], 'readwrite');
  await tx.objectStore('pages').put(page);
  const notebook = await tx.objectStore('notebooks').get(page.notebookId);
  if (notebook) await tx.objectStore('notebooks').put({ ...notebook, updatedAt: page.updatedAt, lastPageId: page.id });
  await tx.done;
}

export async function renameNotebook(notebook: Notebook) {
  await saveNotebook({ ...notebook, updatedAt: new Date().toISOString() });
}

export async function trashNotebook(notebookId: string) {
  const db = await getLocalDB();
  const tx = db.transaction(['notebooks', 'pages', 'trash'], 'readwrite');
  const notebook = await tx.objectStore('notebooks').get(notebookId);
  if (!notebook) { await tx.done; return; }
  const pages = (await tx.objectStore('pages').index('by-notebook').getAll(notebookId)).filter((p) => !p.deletedAt);
  const deletedAt = new Date().toISOString();
  const record: TrashRecord = {
    id: `trash-notebook-${notebook.id}-${Date.now()}`,
    kind: 'notebook', title: notebook.title, deletedAt,
    payload: { notebook, pages },
  };
  await tx.objectStore('trash').put(record);
  await tx.objectStore('notebooks').delete(notebookId);
  for (const page of pages) await tx.objectStore('pages').delete(page.id);
  await tx.done;
}

export async function trashPage(pageId: string) {
  const db = await getLocalDB();
  const tx = db.transaction(['pages', 'trash'], 'readwrite');
  const page = await tx.objectStore('pages').get(pageId);
  if (!page) { await tx.done; return; }
  const deletedAt = new Date().toISOString();
  const record: TrashRecord = { id: `trash-page-${page.id}-${Date.now()}`, kind: 'page', title: page.title, deletedAt, payload: page };
  await tx.objectStore('trash').put(record);
  await tx.objectStore('pages').delete(pageId);
  await tx.done;
}

export async function listTrash() {
  const db = await getLocalDB();
  return (await db.getAll('trash')).sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

export async function restoreTrash(recordId: string) {
  const db = await getLocalDB();
  const tx = db.transaction(['notebooks', 'pages', 'trash'], 'readwrite');
  const record = await tx.objectStore('trash').get(recordId);
  if (!record) { await tx.done; return; }
  if (record.kind === 'notebook') {
    const payload = record.payload as { notebook: Notebook; pages: NotebookPage[] };
    await tx.objectStore('notebooks').put(payload.notebook);
    for (const page of payload.pages) await tx.objectStore('pages').put(page);
  } else {
    const page = record.payload as NotebookPage;
    const siblingPages = await tx.objectStore('pages').index('by-notebook').getAll(page.notebookId);
    const restored = { ...page, pageNumber: siblingPages.length + 1, updatedAt: new Date().toISOString() };
    await tx.objectStore('pages').put(restored);
    const notebook = await tx.objectStore('notebooks').get(page.notebookId);
    if (notebook) await tx.objectStore('notebooks').put({ ...notebook, updatedAt: restored.updatedAt, lastPageId: restored.id });
  }
  await tx.objectStore('trash').delete(recordId);
  await tx.done;
}

export async function permanentlyDeleteTrash(recordId: string) {
  const db = await getLocalDB();
  await db.delete('trash', recordId);
}

export async function listFormulas() {
  const db = await getLocalDB();
  return (await db.getAll('formulas')).sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) || b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveFormula(formula: FormulaEntry) {
  const db = await getLocalDB();
  await db.put('formulas', formula);
}

export async function deleteFormula(formulaId: string) {
  const db = await getLocalDB();
  await db.delete('formulas', formulaId);
}

export async function exportLocalDocument(): Promise<LocalDocument> {
  const db = await getLocalDB();
  const [notebooks, pages, formulas] = await Promise.all([db.getAll('notebooks'), db.getAll('pages'), db.getAll('formulas')]);
  return {
    format: 'daftar-electronic-backup', version: 4, exportedAt: new Date().toISOString(),
    preferences: getUserPreferences() ?? undefined,
    notebooks: notebooks.filter((n) => !n.deletedAt), pages: pages.filter((p) => !p.deletedAt), formulas,
  };
}

export async function importLocalDocument(value: unknown) {
  if (!value || typeof value !== 'object') throw new Error('ساختار فایل پشتیبان معتبر نیست.');
  const data = value as Partial<ImportableLocalDocument>;
  if (data.format !== 'daftar-electronic-backup' || (data.version !== 2 && data.version !== 3 && data.version !== 4) || !Array.isArray(data.notebooks) || !Array.isArray(data.pages)) {
    throw new Error('این فایل، پشتیبان معتبر داپ نیست.');
  }
  const notebookIds = new Set<string>();
  for (const notebook of data.notebooks) {
    if (!notebook || typeof notebook.id !== 'string' || typeof notebook.title !== 'string' || typeof notebook.subject !== 'string' || !/^#[0-9a-f]{6}$/i.test(notebook.color)) throw new Error('اطلاعات یکی از دفترها ناقص یا نامعتبر است.');
    if (notebook.pageStyle !== undefined && !isNotebookPageStyle(notebook.pageStyle)) throw new Error('الگوی کاغذ یکی از دفترها در فایل پشتیبان معتبر نیست.');
    notebookIds.add(notebook.id);
  }
  for (const page of data.pages) {
    if (!page || typeof page.id !== 'string' || typeof page.notebookId !== 'string' || typeof page.content !== 'string' || !Number.isFinite(page.pageNumber)) throw new Error('اطلاعات یکی از صفحه‌ها ناقص است.');
    if (page.cursorPosition !== undefined && (!Number.isFinite(page.cursorPosition) || page.cursorPosition < 0)) throw new Error('موقعیت نشانگر یک صفحه معتبر نیست.');
    if (page.richHtml !== undefined && (typeof page.richHtml !== 'string' || page.richHtml.length > 80_000_000)) throw new Error('محتوای قالب‌بندی‌شده یکی از صفحه‌ها نامعتبر یا بیش از حد بزرگ است.');
    if (!notebookIds.has(page.notebookId)) throw new Error('یک صفحه به دفتری متصل است که در فایل پشتیبان وجود ندارد.');
    if (page.textColor !== undefined && !/^#[0-9a-f]{6}$/i.test(page.textColor)) throw new Error('رنگ نوشته در یکی از صفحه‌ها معتبر نیست.');
    if (page.fontSize !== undefined && (!Number.isFinite(page.fontSize) || page.fontSize < 8 || page.fontSize > 40)) throw new Error('اندازه نوشته در یکی از صفحه‌ها معتبر نیست.');
    if (page.transcriptionText !== undefined && typeof page.transcriptionText !== 'string') throw new Error('متن تبدیل‌شده یک صفحه معتبر نیست.');
    if (page.transcriptionLanguage !== undefined && page.transcriptionLanguage !== 'fa' && page.transcriptionLanguage !== 'en-US') throw new Error('زبان متن تشخیص‌داده‌شده معتبر نیست.');
    if (page.transcriptionCandidates !== undefined && (!Array.isArray(page.transcriptionCandidates) || page.transcriptionCandidates.some((candidate) => typeof candidate !== 'string'))) throw new Error('پیشنهادهای تشخیص یک صفحه معتبر نیستند.');
    if (page.inkStrokes !== undefined) {
      if (!Array.isArray(page.inkStrokes)) throw new Error('ساختار دست‌نوشته یک صفحه معتبر نیست.');
      for (const stroke of page.inkStrokes) {
        if (!stroke || typeof stroke.id !== 'string' || typeof stroke.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(stroke.color) || !Number.isFinite(stroke.width) || !Array.isArray(stroke.points) || stroke.points.some((point) => !point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || (point.t !== undefined && (!Number.isFinite(point.t) || point.t < 0)))) throw new Error('یکی از مسیرهای دست‌نوشته در فایل پشتیبان معتبر نیست.');
      }
    }
    if (page.images !== undefined) {
      if (!Array.isArray(page.images)) throw new Error('ساختار تصاویر یک صفحه معتبر نیست.');
      for (const image of page.images) {
        if (!image || typeof image.id !== 'string' || typeof image.name !== 'string' || typeof image.mimeType !== 'string' || typeof image.dataUrl !== 'string' || image.dataUrl.length > 12_000_000 || !/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(image.dataUrl)) throw new Error('یکی از تصاویر فایل پشتیبان معتبر نیست یا بیش از حد بزرگ است.');
        if (image.widthPercent !== undefined && (!Number.isFinite(image.widthPercent) || image.widthPercent < 15 || image.widthPercent > 100)) throw new Error('اندازه یکی از تصاویر در فایل پشتیبان معتبر نیست.');
      }
    }
  }
  const formulas = data.formulas ?? [];
  if (data.formulas !== undefined && !Array.isArray(data.formulas)) throw new Error('فهرست فرمول‌های فایل پشتیبان معتبر نیست.');
  const validDomains = ['ریاضی', 'فیزیک', 'شیمی', 'مهندسی', 'آمار', 'مالی', 'سایر'];
  for (const formula of formulas) {
    if (!formula || typeof formula.id !== 'string' || typeof formula.title !== 'string' || !formula.title.trim() || !validDomains.includes(formula.domain) || typeof formula.expression !== 'string' || !formula.expression.trim() || formula.expression.length > 20000 || (formula.description !== undefined && typeof formula.description !== 'string')) throw new Error('یکی از فرمول‌های فایل پشتیبان نامعتبر است.');
  }
  const db = await getLocalDB();
  const tx = db.transaction(['notebooks', 'pages', 'formulas'], 'readwrite');
  for (const notebook of data.notebooks) await tx.objectStore('notebooks').put(notebook);
  for (const page of data.pages) await tx.objectStore('pages').put(page);
  for (const formula of formulas) await tx.objectStore('formulas').put(formula);
  await tx.done;
  if (data.preferences && (data.preferences.calendar === 'persian' || data.preferences.calendar === 'gregorian' || data.preferences.calendar === 'islamic')) {
    saveUserPreferences(data.preferences);
  }
  return { notebooks: data.notebooks.length, pages: data.pages.length, formulas: formulas.length };
}

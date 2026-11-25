import { openDB, type DBSchema } from 'idb';
import { decryptLocalRecord, encryptLocalRecord, type EncryptedLocalRecord, type LocalRecordContext, type WrappedLocalVaultKey } from './local-crypto';
import { getLocalVaultSessionKey } from './local-vault-session';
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
  /** Primary source mode. Legacy stores remain as a non-updated recovery snapshot until explicitly retired. */
  primaryStorage?: {
    mode: 'activating' | 'encrypted-v1';
    startedAt: string;
    activatedAt?: string;
    sourceDatabaseVersion?: number;
  };
};

export type LocalVaultStoredRecord = {
  id: string;
  store: LocalRecordContext['store'];
  recordId: string;
  envelope: EncryptedLocalRecord;
  updatedAt: string;
};

export type LocalCloudSyncMetadata = {
  id: 'default';
  enabled: boolean;
  cursor: string | null;
  lastSyncedAt: string | null;
};

export type LocalCloudSyncOutboxEntry = {
  clientDocumentId: string;
  store: LocalRecordContext['store'];
  recordId: string;
  operation: 'upsert' | 'delete';
  encryptedPayload: string;
  clientUpdatedAt: string;
  deletedAt: string | null;
  baseServerUpdatedAt: string | null;
  queuedAt: string;
  revision: string;
};

export type LocalCloudSyncVersion = {
  clientDocumentId: string;
  serverUpdatedAt: string;
  clientUpdatedAt: string;
  deletedAt: string | null;
};

export type LocalCloudSyncConflict = {
  clientDocumentId: string;
  store: LocalRecordContext['store'];
  recordId: string;
  localRevision: string | null;
  remoteEncryptedPayload: string;
  remoteClientUpdatedAt: string;
  remoteServerUpdatedAt: string;
  remoteDeletedAt: string | null;
  detectedAt: string;
};

export interface DaftarDB extends DBSchema {
  notebooks: { key: string; value: Notebook; indexes: { 'by-updated': string } };
  pages: { key: string; value: NotebookPage; indexes: { 'by-notebook': string; 'by-updated': string } };
  trash: { key: string; value: TrashRecord; indexes: { 'by-deleted': string } };
  formulas: { key: string; value: FormulaEntry; indexes: { 'by-updated': string; 'by-domain': string } };
  vaultMeta: { key: string; value: LocalVaultMetadata };
  vaultRecords: { key: string; value: LocalVaultStoredRecord; indexes: { 'by-store': LocalRecordContext['store']; 'by-updated': string } };
  cloudSyncMeta: { key: 'default'; value: LocalCloudSyncMetadata };
  cloudSyncOutbox: { key: string; value: LocalCloudSyncOutboxEntry; indexes: { 'by-queued-at': string } };
  cloudSyncVersions: { key: string; value: LocalCloudSyncVersion };
  cloudSyncConflicts: { key: string; value: LocalCloudSyncConflict; indexes: { 'by-detected-at': string } };
}

// Keep the database name unchanged so existing v0.1 notebooks are retained.
const DB_NAME = 'daftar-electronic-local';
const DB_VERSION = 5;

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
      // Version 5 adds an opt-in, ciphertext-only cloud sync outbox and version/conflict metadata.
      // Existing notebook and encrypted-vault stores remain unchanged.
      if (oldVersion < 5) {
        if (!db.objectStoreNames.contains('cloudSyncMeta')) db.createObjectStore('cloudSyncMeta', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('cloudSyncOutbox')) {
          const outbox = db.createObjectStore('cloudSyncOutbox', { keyPath: 'clientDocumentId' });
          outbox.createIndex('by-queued-at', 'queuedAt');
        }
        if (!db.objectStoreNames.contains('cloudSyncVersions')) db.createObjectStore('cloudSyncVersions', { keyPath: 'clientDocumentId' });
        if (!db.objectStoreNames.contains('cloudSyncConflicts')) {
          const conflicts = db.createObjectStore('cloudSyncConflicts', { keyPath: 'clientDocumentId' });
          conflicts.createIndex('by-detected-at', 'detectedAt');
        }
        db.transaction.objectStore('cloudSyncMeta').put({
          id: 'default', enabled: false, cursor: null, lastSyncedAt: null,
        } satisfies LocalCloudSyncMetadata);
      }
    },
  });
}


type VaultRecordValue = Notebook | NotebookPage | TrashRecord | FormulaEntry;

function vaultRecordId(store: LocalRecordContext['store'], id: string): string {
  return JSON.stringify([store, id]);
}

async function getEncryptedPrimaryKey(db: Awaited<ReturnType<typeof getLocalDB>>): Promise<CryptoKey | null> {
  const metadata = await db.get('vaultMeta', 'default');
  const mode = metadata?.primaryStorage?.mode;
  if (metadata?.primaryStorage && mode !== 'activating' && mode !== 'encrypted-v1') {
    throw new Error('وضعیت منبع اصلی صندوق رمز‌شده معتبر نیست؛ برای جلوگیری از خواندن نسخه اشتباه، عملیات متوقف شد.');
  }
  if (mode === 'activating') {
    throw new Error('انتقال ذخیره‌سازی رمز‌شده هنوز کامل نشده است. صفحه را تازه‌سازی کنید یا از صفحه بازیابی، حالت قبلی را برگردانید.');
  }
  if (mode !== 'encrypted-v1') return null;
  const key = getLocalVaultSessionKey();
  if (!key) throw new Error('صندوق رمز‌شده قفل است؛ برای ادامه، عبارت بازیابی صندوق را وارد کنید.');
  return key;
}

async function readEncryptedStore<T>(
  db: Awaited<ReturnType<typeof getLocalDB>>,
  store: LocalRecordContext['store'],
  key: CryptoKey,
): Promise<T[]> {
  const entries = await db.getAllFromIndex('vaultRecords', 'by-store', store);
  return Promise.all(entries.map((entry) => {
    if (entry.store !== store || typeof entry.recordId !== 'string' || entry.recordId.length === 0 || entry.id !== vaultRecordId(store, entry.recordId) || !entry.envelope) {
      throw new Error('ساختار یکی از رکوردهای صندوق رمز‌شده معتبر نیست.');
    }
    return decryptLocalRecord<T>(entry.envelope, key, { store, id: entry.recordId });
  }));
}

async function readEncryptedRecord<T>(
  db: Awaited<ReturnType<typeof getLocalDB>>,
  store: LocalRecordContext['store'],
  id: string,
  key: CryptoKey,
): Promise<T | null> {
  const entry = await db.get('vaultRecords', vaultRecordId(store, id));
  if (!entry) return null;
  if (entry.store !== store || entry.recordId !== id || !entry.envelope) {
    throw new Error('شناسه و فراداده رکورد صندوق با هم مطابقت ندارند.');
  }
  return decryptLocalRecord<T>(entry.envelope, key, { store, id });
}

async function applyEncryptedChanges(
  db: Awaited<ReturnType<typeof getLocalDB>>,
  key: CryptoKey,
  writes: Array<{ store: LocalRecordContext['store']; value: VaultRecordValue }>,
  deletes: LocalRecordContext[] = [],
): Promise<void> {
  const ids = [...writes.map((item) => vaultRecordId(item.store, item.value.id)), ...deletes.map((item) => vaultRecordId(item.store, item.id))];
  if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
    throw new Error('عملیات ذخیره‌سازی رمز‌شده دارای شناسه تکراری یا نامعتبر است.');
  }
  const entries = await Promise.all(writes.map(async ({ store, value }) => ({
    id: vaultRecordId(store, value.id),
    store,
    recordId: value.id,
    envelope: await encryptLocalRecord(value, key, { store, id: value.id }),
    updatedAt: new Date().toISOString(),
  })));
  const tx = db.transaction(
    ['vaultRecords', 'cloudSyncMeta', 'cloudSyncOutbox', 'cloudSyncVersions'],
    'readwrite',
  );
  const recordStore = tx.objectStore('vaultRecords');
  const outboxStore = tx.objectStore('cloudSyncOutbox');
  const versionStore = tx.objectStore('cloudSyncVersions');
  const syncMetadata = await tx.objectStore('cloudSyncMeta').get('default');
  const syncEnabled = syncMetadata?.enabled === true;

  if (syncEnabled) {
    const queuedAt = new Date().toISOString();
    for (const item of deletes) {
      const clientDocumentId = `${item.store}:${item.id}`;
      if (clientDocumentId.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(clientDocumentId)) {
        throw new Error('شناسه یکی از رکوردها برای همگام‌سازی ابری معتبر نیست.');
      }
      const previous = await outboxStore.get(clientDocumentId);
      const current = await recordStore.get(vaultRecordId(item.store, item.id));
      const encryptedPayload = current ? JSON.stringify(current.envelope) : previous?.encryptedPayload;
      if (!encryptedPayload) continue;
      const version = await versionStore.get(clientDocumentId);
      outboxStore.put({
        clientDocumentId,
        store: item.store,
        recordId: item.id,
        operation: 'delete',
        encryptedPayload,
        clientUpdatedAt: queuedAt,
        deletedAt: queuedAt,
        baseServerUpdatedAt: previous?.baseServerUpdatedAt ?? version?.serverUpdatedAt ?? null,
        queuedAt,
        revision: globalThis.crypto.randomUUID(),
      } satisfies LocalCloudSyncOutboxEntry);
    }
  }

  for (const entry of entries) {
    recordStore.put(entry);
    if (!syncEnabled) continue;
    const clientDocumentId = `${entry.store}:${entry.recordId}`;
    if (clientDocumentId.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(clientDocumentId)) {
      throw new Error('شناسه یکی از رکوردها برای همگام‌سازی ابری معتبر نیست.');
    }
    const previous = await outboxStore.get(clientDocumentId);
    const version = await versionStore.get(clientDocumentId);
    outboxStore.put({
      clientDocumentId,
      store: entry.store,
      recordId: entry.recordId,
      operation: 'upsert',
      encryptedPayload: JSON.stringify(entry.envelope),
      clientUpdatedAt: entry.updatedAt,
      deletedAt: null,
      baseServerUpdatedAt: previous?.baseServerUpdatedAt ?? version?.serverUpdatedAt ?? null,
      queuedAt: entry.updatedAt,
      revision: globalThis.crypto.randomUUID(),
    } satisfies LocalCloudSyncOutboxEntry);
  }

  for (const item of deletes) recordStore.delete(vaultRecordId(item.store, item.id));
  await tx.done;
}

export async function listNotebooks() {
  const db = await getLocalDB();
  const key = await getEncryptedPrimaryKey(db);
  const records = key
    ? await readEncryptedStore<Notebook>(db, 'notebooks', key)
    : await db.getAll('notebooks');
  return records.filter((n) => !n.deletedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function listPages(notebookId: string) {
  const db = await getLocalDB();
  const key = await getEncryptedPrimaryKey(db);
  const records = key
    ? await readEncryptedStore<NotebookPage>(db, 'pages', key)
    : await db.getAllFromIndex('pages', 'by-notebook', notebookId);
  return records.filter((p) => p.notebookId === notebookId && !p.deletedAt).sort((a, b) => a.pageNumber - b.pageNumber);
}

export async function saveNotebook(notebook: Notebook) {
  const db = await getLocalDB();
  const key = await getEncryptedPrimaryKey(db);
  if (key) await applyEncryptedChanges(db, key, [{ store: 'notebooks', value: notebook }]);
  else await db.put('notebooks', notebook);
}

export async function saveNotebookAndPages(notebook: Notebook, pages: NotebookPage[]) {
  const db = await getLocalDB();
  const key = await getEncryptedPrimaryKey(db);
  if (key) {
    await applyEncryptedChanges(db, key, [
      { store: 'notebooks', value: notebook },
      ...pages.map((page) => ({ store: 'pages' as const, value: page })),
    ]);
    return;
  }
  const tx = db.transaction(['notebooks', 'pages'], 'readwrite');
  tx.objectStore('notebooks').put(notebook);
  const pageStore = tx.objectStore('pages');
  for (const page of pages) pageStore.put(page);
  await tx.done;
}

export async function savePage(page: NotebookPage) {
  const db = await getLocalDB();
  const key = await getEncryptedPrimaryKey(db);
  if (key) {
    const notebook = await readEncryptedRecord<Notebook>(db, 'notebooks', page.notebookId, key);
    const writes: Array<{ store: LocalRecordContext['store']; value: VaultRecordValue }> = [{ store: 'pages', value: page }];
    if (notebook) writes.push({ store: 'notebooks', value: { ...notebook, updatedAt: page.updatedAt, lastPageId: page.id } });
    await applyEncryptedChanges(db, key, writes);
    return;
  }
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
  const key = await getEncryptedPrimaryKey(db);
  if (key) {
    const notebook = await readEncryptedRecord<Notebook>(db, 'notebooks', notebookId, key);
    if (!notebook) return;
    const pages = (await readEncryptedStore<NotebookPage>(db, 'pages', key))
      .filter((page) => page.notebookId === notebookId && !page.deletedAt);
    const deletedAt = new Date().toISOString();
    const record: TrashRecord = {
      id: `trash-notebook-${notebook.id}-${Date.now()}`,
      kind: 'notebook', title: notebook.title, deletedAt,
      payload: { notebook, pages },
    };
    await applyEncryptedChanges(db, key, [{ store: 'trash', value: record }], [
      { store: 'notebooks', id: notebookId },
      ...pages.map((page) => ({ store: 'pages' as const, id: page.id })),
    ]);
    return;
  }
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
  const key = await getEncryptedPrimaryKey(db);
  if (key) {
    const page = await readEncryptedRecord<NotebookPage>(db, 'pages', pageId, key);
    if (!page) return;
    const deletedAt = new Date().toISOString();
    const record: TrashRecord = { id: `trash-page-${page.id}-${Date.now()}`, kind: 'page', title: page.title, deletedAt, payload: page };
    await applyEncryptedChanges(db, key, [{ store: 'trash', value: record }], [{ store: 'pages', id: pageId }]);
    return;
  }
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
  const key = await getEncryptedPrimaryKey(db);
  const records = key ? await readEncryptedStore<TrashRecord>(db, 'trash', key) : await db.getAll('trash');
  return records.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

export async function restoreTrash(recordId: string) {
  const db = await getLocalDB();
  const key = await getEncryptedPrimaryKey(db);
  if (key) {
    const record = await readEncryptedRecord<TrashRecord>(db, 'trash', recordId, key);
    if (!record) return;
    const writes: Array<{ store: LocalRecordContext['store']; value: VaultRecordValue }> = [];
    if (record.kind === 'notebook') {
      const payload = record.payload as { notebook: Notebook; pages: NotebookPage[] };
      writes.push({ store: 'notebooks', value: payload.notebook });
      for (const page of payload.pages) writes.push({ store: 'pages', value: page });
    } else {
      const page = record.payload as NotebookPage;
      const siblings = (await readEncryptedStore<NotebookPage>(db, 'pages', key)).filter((item) => item.notebookId === page.notebookId);
      const restored = { ...page, pageNumber: siblings.length + 1, updatedAt: new Date().toISOString() };
      writes.push({ store: 'pages', value: restored });
      const notebook = await readEncryptedRecord<Notebook>(db, 'notebooks', page.notebookId, key);
      if (notebook) writes.push({ store: 'notebooks', value: { ...notebook, updatedAt: restored.updatedAt, lastPageId: restored.id } });
    }
    await applyEncryptedChanges(db, key, writes, [{ store: 'trash', id: recordId }]);
    return;
  }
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
  const key = await getEncryptedPrimaryKey(db);
  if (key) await applyEncryptedChanges(db, key, [], [{ store: 'trash', id: recordId }]);
  else await db.delete('trash', recordId);
}

export async function listFormulas() {
  const db = await getLocalDB();
  const key = await getEncryptedPrimaryKey(db);
  const records = key ? await readEncryptedStore<FormulaEntry>(db, 'formulas', key) : await db.getAll('formulas');
  return records.sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) || b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveFormula(formula: FormulaEntry) {
  const db = await getLocalDB();
  const key = await getEncryptedPrimaryKey(db);
  if (key) await applyEncryptedChanges(db, key, [{ store: 'formulas', value: formula }]);
  else await db.put('formulas', formula);
}

export async function deleteFormula(formulaId: string) {
  const db = await getLocalDB();
  const key = await getEncryptedPrimaryKey(db);
  if (key) await applyEncryptedChanges(db, key, [], [{ store: 'formulas', id: formulaId }]);
  else await db.delete('formulas', formulaId);
}

export async function exportLocalDocument(): Promise<LocalDocument> {
  const db = await getLocalDB();
  const key = await getEncryptedPrimaryKey(db);
  const [notebooks, pages, formulas] = key
    ? await Promise.all([
      readEncryptedStore<Notebook>(db, 'notebooks', key),
      readEncryptedStore<NotebookPage>(db, 'pages', key),
      readEncryptedStore<FormulaEntry>(db, 'formulas', key),
    ])
    : await Promise.all([db.getAll('notebooks'), db.getAll('pages'), db.getAll('formulas')]);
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
  const key = await getEncryptedPrimaryKey(db);
  if (key) {
    await applyEncryptedChanges(db, key, [
      ...data.notebooks.map((notebook) => ({ store: 'notebooks' as const, value: notebook })),
      ...data.pages.map((page) => ({ store: 'pages' as const, value: page })),
      ...formulas.map((formula) => ({ store: 'formulas' as const, value: formula })),
    ]);
    if (data.preferences && (data.preferences.calendar === 'persian' || data.preferences.calendar === 'gregorian' || data.preferences.calendar === 'islamic')) {
      saveUserPreferences(data.preferences);
    }
    return { notebooks: data.notebooks.length, pages: data.pages.length, formulas: formulas.length };
  }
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

import {
  decryptLocalRecord,
  type EncryptedLocalRecord,
  type LocalRecordContext,
} from './local-crypto';
import {
  getLocalDB,
  type LocalCloudSyncDocumentState,
  type LocalCloudSyncMetadata,
  type LocalCloudSyncQueueEntry,
  type LocalVaultStoredRecord,
} from './local-db';
import { getLocalVaultSessionKey } from './local-vault-session';

const API_PATH = '/api/cloud/documents';
const SESSION_PATH = '/api/auth/get-session';
const PAGE_SIZE = 50;
const MAX_PULL_PAGES_PER_RUN = 500;
const QUEUE_BATCH_SIZE = 25;

const STORES: readonly LocalRecordContext['store'][] = ['notebooks', 'pages', 'trash', 'formulas'];

export type LocalCloudSyncStatus = {
  encryptedPrimary: boolean;
  unlocked: boolean;
  cloudUserId: string | null;
  pending: number;
  conflicts: number;
  unsupported: number;
  lastSyncAt: string | null;
  lastSyncStatus: 'success' | 'partial' | 'error' | null;
  lastError: string | null;
};

export type LocalCloudSyncResult = {
  uploaded: number;
  downloaded: number;
  conflicts: number;
  pending: number;
  unsupported: number;
  lastSyncAt: string;
};

export type LocalCloudSyncProgress = {
  phase: 'checking' | 'downloading' | 'uploading' | 'finishing';
  completed: number;
  total: number;
  message: string;
};

type RemoteCloudDocument = {
  clientDocumentId: string;
  encryptedPayload: string;
  encryptionVersion: number;
  schemaVersion: number;
  clientUpdatedAt: string;
  serverUpdatedAt: string;
  deletedAt: string | null;
};

type RemoteDocumentPage = {
  items: RemoteCloudDocument[];
  nextCursor: string | null;
  syncCursor: string | null;
};

type LocalContextResult = {
  context: LocalRecordContext;
  cloudId: string;
};

function cloudIdFor(context: LocalRecordContext): string | null {
  if (!STORES.includes(context.store) || !/^[A-Za-z0-9._:-]{1,118}$/.test(context.id)) return null;
  return `${context.store}:${context.id}`;
}

function contextFromCloudId(value: unknown): LocalContextResult | null {
  if (typeof value !== 'string' || value.length > 128) return null;
  const separator = value.indexOf(':');
  if (separator <= 0) return null;
  const store = value.slice(0, separator) as LocalRecordContext['store'];
  const id = value.slice(separator + 1);
  if (!STORES.includes(store) || !/^[A-Za-z0-9._:-]{1,118}$/.test(id)) return null;
  return { context: { store, id }, cloudId: value };
}

function parseEnvelope(value: unknown): EncryptedLocalRecord {
  if (typeof value !== 'string' || value.length > 7 * 1024 * 1024) {
    throw new Error('قالب سند دریافتی از فضای ابری معتبر نیست.');
  }
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { throw new Error('قالب سند رمز‌شده از فضای ابری قابل خواندن نیست.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('ساختار سند رمز‌شده از فضای ابری معتبر نیست.');
  }
  const record = parsed as Record<string, unknown>;
  if (record.version !== 1 || record.cipher !== 'AES-256-GCM'
    || typeof record.iv !== 'string' || typeof record.ciphertext !== 'string') {
    throw new Error('نسخه رمزنگاری سند ابری پشتیبانی نمی‌شود.');
  }
  return record as unknown as EncryptedLocalRecord;
}

function sameEnvelope(left: EncryptedLocalRecord, right: EncryptedLocalRecord): boolean {
  return left.version === right.version
    && left.cipher === right.cipher
    && left.iv === right.iv
    && left.ciphertext === right.ciphertext;
}

function safeServerError(value: unknown, fallback: string): string {
  if (!value || typeof value !== 'object' || !('error' in value)) return fallback;
  const code = String((value as { error: unknown }).error);
  return /^[A-Z0-9_]{3,80}$/.test(code) ? code : fallback;
}

async function cloudUserId(): Promise<string> {
  let response: Response;
  try {
    response = await fetch(SESSION_PATH, { method: 'GET', credentials: 'same-origin', cache: 'no-store' });
  } catch {
    throw new Error('اتصال به حساب ابری برقرار نشد؛ اینترنت را بررسی کنید.');
  }
  if (!response.ok) {
    if (response.status === 503) throw new Error('سرویس حساب ابری هنوز پیکربندی نشده است.');
    throw new Error('وضعیت ورود ابری قابل بررسی نیست؛ دوباره وارد حساب شوید.');
  }
  const body = await response.json().catch(() => null) as { user?: { id?: unknown } } | null;
  if (typeof body?.user?.id !== 'string' || !body.user.id) {
    throw new Error('برای همگام‌سازی ابتدا از بخش حساب کاربری وارد فضای ابری شوید.');
  }
  return body.user.id;
}

async function getBoundMetadata(userId: string): Promise<LocalCloudSyncMetadata> {
  const db = await getLocalDB();
  try {
    const tx = db.transaction('vaultSyncMeta', 'readwrite');
    const store = tx.objectStore('vaultSyncMeta');
    const current = await store.get('default');
    if (current?.userId && current.userId !== userId) {
      tx.abort();
      throw new Error('این صندوق قبلاً به حساب ابری دیگری متصل شده است. برای جلوگیری از ترکیب اطلاعات، حساب فعلی پذیرفته نشد.');
    }
    const next: LocalCloudSyncMetadata = current ?? {
      id: 'default',
      userId,
      cursor: null,
      initialSeeded: false,
    };
    if (!current) await store.add(next);
    await tx.done;
    return next;
  } finally {
    db.close();
  }
}

function assertCloudDocument(value: unknown): asserts value is RemoteCloudDocument {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('پاسخ سند ابری ساختار معتبری ندارد.');
  const item = value as Record<string, unknown>;
  if (typeof item.clientDocumentId !== 'string'
    || typeof item.encryptedPayload !== 'string'
    || item.encryptionVersion !== 1
    || item.schemaVersion !== 1
    || typeof item.clientUpdatedAt !== 'string'
    || !Number.isFinite(Date.parse(item.clientUpdatedAt))
    || typeof item.serverUpdatedAt !== 'string'
    || !Number.isFinite(Date.parse(item.serverUpdatedAt))
    || (item.deletedAt !== null && (typeof item.deletedAt !== 'string' || !Number.isFinite(Date.parse(item.deletedAt))))) {
    throw new Error('فراداده یکی از اسناد ابری معتبر نیست.');
  }
}

async function seedInitialQueue(): Promise<number> {
  const db = await getLocalDB();
  try {
    const currentMeta = await db.get('vaultSyncMeta', 'default');
    if (currentMeta?.initialSeeded) return 0;
    const localRecords = await db.getAll('vaultRecords');
    const tx = db.transaction(['vaultSyncQueue', 'vaultSyncDocuments', 'vaultSyncMeta'], 'readwrite');
    const queue = tx.objectStore('vaultSyncQueue');
    const documents = tx.objectStore('vaultSyncDocuments');
    let added = 0;
    for (const record of localRecords) {
      const id = cloudIdFor({ store: record.store, id: record.recordId });
      if (!id) continue;
      const [existingQueue, knownDocument] = await Promise.all([queue.get(id), documents.get(id)]);
      if (existingQueue || knownDocument) continue;
      const entry: LocalCloudSyncQueueEntry = {
        id,
        store: record.store,
        recordId: record.recordId,
        envelope: record.envelope,
        clientUpdatedAt: record.updatedAt,
        baseServerUpdatedAt: null,
        deletedAt: null,
        status: 'pending',
        queuedAt: new Date().toISOString(),
      };
      queue.put(entry);
      added += 1;
    }
    const meta = currentMeta ?? { id: 'default', userId: '', cursor: null, initialSeeded: false };
    await tx.objectStore('vaultSyncMeta').put({ ...meta, initialSeeded: true });
    await tx.done;
    return added;
  } finally {
    db.close();
  }
}

async function applyRemotePage(page: RemoteDocumentPage, key: CryptoKey): Promise<{ downloaded: number; conflicts: number }> {
  const prepared = await Promise.all(page.items.map(async (item) => {
    assertCloudDocument(item);
    const parsed = contextFromCloudId(item.clientDocumentId);
    if (!parsed) throw new Error('یک شناسه سند ابری با قالب این نسخه داپ سازگار نیست.');
    const envelope = parseEnvelope(item.encryptedPayload);
    // Authenticate the ciphertext before storing it on this device.
    await decryptLocalRecord(envelope, key, parsed.context);
    return { item, ...parsed, envelope };
  }));

  const db = await getLocalDB();
  try {
    const tx = db.transaction(
      ['vaultRecords', 'vaultSyncQueue', 'vaultSyncDocuments', 'vaultSyncMeta'],
      'readwrite',
    );
    const records = tx.objectStore('vaultRecords');
    const queue = tx.objectStore('vaultSyncQueue');
    const documents = tx.objectStore('vaultSyncDocuments');
    let downloaded = 0;
    let conflicts = 0;

    for (const remote of prepared) {
      const queued = await queue.get(remote.cloudId);
      const state: LocalCloudSyncDocumentState = {
        id: remote.cloudId,
        serverUpdatedAt: remote.item.serverUpdatedAt,
        clientUpdatedAt: remote.item.clientUpdatedAt,
        deletedAt: remote.item.deletedAt,
      };

      if (queued) {
        if (sameEnvelope(queued.envelope, remote.envelope)) {
          // An archive imported on another device can contain exactly the same ciphertext.
          documents.put(state);
          queue.delete(remote.cloudId);
          continue;
        }
        if (queued.baseServerUpdatedAt === remote.item.serverUpdatedAt) {
          // The remote version is still the base this local edit was made from.
          documents.put(state);
          continue;
        }
        queue.put({
          ...queued,
          status: 'conflict',
          lastError: 'CLOUD_DOCUMENT_VERSION_CONFLICT',
          remoteConflict: {
            envelope: remote.envelope,
            serverUpdatedAt: remote.item.serverUpdatedAt,
            clientUpdatedAt: remote.item.clientUpdatedAt,
            deletedAt: remote.item.deletedAt,
          },
        });
        documents.put(state);
        conflicts += 1;
        continue;
      }

      if (remote.item.deletedAt) {
        records.delete(JSON.stringify([remote.context.store, remote.context.id]));
      } else {
        const localRecord: LocalVaultStoredRecord = {
          id: JSON.stringify([remote.context.store, remote.context.id]),
          store: remote.context.store,
          recordId: remote.context.id,
          envelope: remote.envelope,
          updatedAt: remote.item.clientUpdatedAt,
        };
        records.put(localRecord);
        downloaded += 1;
      }
      documents.put(state);
    }

    const meta = await tx.objectStore('vaultSyncMeta').get('default');
    if (meta) {
      await tx.objectStore('vaultSyncMeta').put({
        ...meta,
        cursor: page.syncCursor ?? meta.cursor ?? null,
      });
    }
    await tx.done;
    return { downloaded, conflicts };
  } finally {
    db.close();
  }
}

async function fetchRemotePage(cursor: string | null): Promise<RemoteDocumentPage> {
  const url = new URL(API_PATH, window.location.origin);
  url.searchParams.set('limit', String(PAGE_SIZE));
  if (cursor) url.searchParams.set('cursor', cursor);
  let response: Response;
  try {
    response = await fetch(url.toString(), { method: 'GET', credentials: 'same-origin', cache: 'no-store' });
  } catch {
    throw new Error('دریافت اسناد از فضای ابری ناموفق بود؛ اتصال اینترنت را بررسی کنید.');
  }
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok) {
    if (response.status === 401) throw new Error('برای همگام‌سازی ابتدا وارد حساب ابری شوید.');
    throw new Error(safeServerError(body, 'CLOUD_DOCUMENT_READ_FAILED'));
  }
  if (!body || !Array.isArray(body.items)
    || (body.nextCursor !== null && typeof body.nextCursor !== 'string')
    || (body.syncCursor !== null && typeof body.syncCursor !== 'string')) {
    throw new Error('پاسخ همگام‌سازی ابری با نسخه فعلی داپ سازگار نیست.');
  }
  return body as unknown as RemoteDocumentPage;
}

async function pullRemote(key: CryptoKey, onProgress?: (progress: LocalCloudSyncProgress) => void): Promise<{ downloaded: number; conflicts: number; pages: number }> {
  const db = await getLocalDB();
  let cursor: string | null;
  try {
    cursor = (await db.get('vaultSyncMeta', 'default'))?.cursor ?? null;
  } finally {
    db.close();
  }

  let downloaded = 0;
  let conflicts = 0;
  let pages = 0;
  let nextCursor: string | null = cursor;
  do {
    if (pages >= MAX_PULL_PAGES_PER_RUN) throw new Error('تعداد صفحات همگام‌سازی بیش از حد مجاز است؛ همگام‌سازی را دوباره اجرا کنید.');
    const page = await fetchRemotePage(nextCursor);
    const applied = await applyRemotePage(page, key);
    downloaded += applied.downloaded;
    conflicts += applied.conflicts;
    pages += 1;
    onProgress?.({
      phase: 'downloading',
      completed: downloaded,
      total: downloaded,
      message: `${downloaded.toLocaleString('fa-IR')} سند دریافت شد`,
    });
    nextCursor = page.nextCursor;
    if (!page.items.length && !page.nextCursor) break;
  } while (nextCursor);
  return { downloaded, conflicts, pages };
}

async function pendingQueueEntries(): Promise<LocalCloudSyncQueueEntry[]> {
  const db = await getLocalDB();
  try {
    return (await db.getAll('vaultSyncQueue'))
      .filter((entry) => entry.status === 'pending')
      .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
  } finally {
    db.close();
  }
}

async function markUploadSuccess(entry: LocalCloudSyncQueueEntry, serverUpdatedAt: string): Promise<void> {
  const db = await getLocalDB();
  try {
    const tx = db.transaction(['vaultSyncQueue', 'vaultSyncDocuments'], 'readwrite');
    const queue = tx.objectStore('vaultSyncQueue');
    const documents = tx.objectStore('vaultSyncDocuments');
    const current = await queue.get(entry.id);
    documents.put({
      id: entry.id,
      serverUpdatedAt,
      clientUpdatedAt: entry.clientUpdatedAt,
      deletedAt: entry.deletedAt,
    } satisfies LocalCloudSyncDocumentState);
    if (current && sameEnvelope(current.envelope, entry.envelope)
      && current.deletedAt === entry.deletedAt) {
      queue.delete(entry.id);
    } else if (current) {
      queue.put({ ...current, baseServerUpdatedAt: serverUpdatedAt, status: 'pending', lastError: undefined });
    }
    await tx.done;
  } finally {
    db.close();
  }
}

async function markUploadConflict(entry: LocalCloudSyncQueueEntry): Promise<void> {
  const db = await getLocalDB();
  try {
    const tx = db.transaction('vaultSyncQueue', 'readwrite');
    const store = tx.objectStore('vaultSyncQueue');
    const current = await store.get(entry.id);
    if (current) store.put({ ...current, status: 'conflict', lastError: 'CLOUD_DOCUMENT_VERSION_CONFLICT' });
    await tx.done;
  } finally {
    db.close();
  }
}

async function uploadPending(onProgress?: (progress: LocalCloudSyncProgress) => void): Promise<{ uploaded: number; conflicts: number; pending: number }> {
  let uploaded = 0;
  let conflicts = 0;
  const entries = await pendingQueueEntries();
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    let response: Response;
    try {
      response = await fetch(API_PATH, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientDocumentId: entry.id,
          encryptedPayload: JSON.stringify(entry.envelope),
          encryptionVersion: 1,
          schemaVersion: 1,
          clientUpdatedAt: entry.clientUpdatedAt,
          baseServerUpdatedAt: entry.baseServerUpdatedAt,
          deletedAt: entry.deletedAt,
        }),
      });
    } catch {
      throw new Error('ارسال تغییرات به فضای ابری ناموفق بود؛ صف محلی حفظ شده است.');
    }

    const body = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (response.status === 409) {
      await markUploadConflict(entry);
      conflicts += 1;
    } else if (!response.ok) {
      if (response.status === 401) throw new Error('نشست حساب ابری منقضی شده است؛ دوباره وارد شوید.');
      throw new Error(safeServerError(body, 'CLOUD_DOCUMENT_WRITE_FAILED'));
    } else {
      if (typeof body?.serverUpdatedAt !== 'string' || !Number.isFinite(Date.parse(body.serverUpdatedAt))) {
        throw new Error('پاسخ ذخیره‌سازی ابری فاقد نسخه معتبر سرور است.');
      }
      await markUploadSuccess(entry, body.serverUpdatedAt);
      uploaded += 1;
    }
    onProgress?.({
      phase: 'uploading',
      completed: index + 1,
      total: entries.length,
      message: `${(index + 1).toLocaleString('fa-IR')} از ${entries.length.toLocaleString('fa-IR')} تغییر بررسی شد`,
    });
  }
  const queue = await pendingQueueEntries();
  return { uploaded, conflicts, pending: queue.length };
}

async function updateSyncMetadata(
  patch: Partial<Pick<LocalCloudSyncMetadata, 'lastSyncAt' | 'lastSyncStatus' | 'lastError'>>,
): Promise<void> {
  const db = await getLocalDB();
  try {
    const tx = db.transaction('vaultSyncMeta', 'readwrite');
    const store = tx.objectStore('vaultSyncMeta');
    const current = await store.get('default');
    if (current) await store.put({ ...current, ...patch });
    await tx.done;
  } finally {
    db.close();
  }
}

export async function getLocalCloudSyncStatus(): Promise<LocalCloudSyncStatus> {
  const db = await getLocalDB();
  try {
    const metadata = await db.get('vaultMeta', 'default');
    const sync = await db.get('vaultSyncMeta', 'default');
    const queue = await db.getAll('vaultSyncQueue');
    return {
      encryptedPrimary: metadata?.primaryStorage?.mode === 'encrypted-v1',
      unlocked: getLocalVaultSessionKey() !== null,
      cloudUserId: sync?.userId || null,
      pending: queue.filter((item) => item.status === 'pending').length,
      conflicts: queue.filter((item) => item.status === 'conflict').length,
      unsupported: (await db.getAll('vaultRecords')).filter((record) => !cloudIdFor({ store: record.store, id: record.recordId })).length,
      lastSyncAt: sync?.lastSyncAt ?? null,
      lastSyncStatus: sync?.lastSyncStatus ?? null,
      lastError: sync?.lastError ?? null,
    };
  } finally {
    db.close();
  }
}

export async function syncLocalVaultWithCloud(
  onProgress?: (progress: LocalCloudSyncProgress) => void,
): Promise<LocalCloudSyncResult> {
  if (typeof window === 'undefined') throw new Error('همگام‌سازی ابری فقط در مرورگر قابل اجراست.');
  onProgress?.({ phase: 'checking', completed: 0, total: 0, message: 'بررسی صندوق و حساب ابری' });

  const db = await getLocalDB();
  let key: CryptoKey | null;
  try {
    const metadata = await db.get('vaultMeta', 'default');
    if (metadata?.primaryStorage?.mode !== 'encrypted-v1') {
      throw new Error('برای همگام‌سازی ابری ابتدا ذخیره‌سازی اصلی رمز‌شده را فعال کنید.');
    }
    key = getLocalVaultSessionKey();
  } finally {
    db.close();
  }
  if (!key) throw new Error('صندوق رمز‌شده قفل است؛ ابتدا آن را با عبارت بازیابی باز کنید.');

  const userId = await cloudUserId();
  await getBoundMetadata(userId);
  const seeded = await seedInitialQueue();
  const initialPull = await pullRemote(key, onProgress);
  const firstUpload = await uploadPending(onProgress);
  // A second pull catches changes made by another device during this upload pass.
  const finalPull = await pullRemote(key, onProgress);

  const status = await getLocalCloudSyncStatus();
  const lastSyncAt = new Date().toISOString();
  const hasIssues = status.conflicts > 0 || status.pending > 0 || status.unsupported > 0;
  await updateSyncMetadata({
    lastSyncAt,
    lastSyncStatus: hasIssues ? 'partial' : 'success',
    lastError: hasIssues ? 'برخی تغییرات نیازمند بررسی یا شناسه سازگار هستند.' : undefined,
  });

  return {
    uploaded: firstUpload.uploaded,
    downloaded: initialPull.downloaded + finalPull.downloaded,
    conflicts: status.conflicts,
    pending: status.pending,
    unsupported: status.unsupported,
    lastSyncAt,
  };
}

export async function resetLocalCloudSyncBinding(): Promise<never> {
  throw new Error('قطع اتصال حساب ابری از این نسخه پشتیبانی نمی‌شود؛ برای حفظ مالکیت و جلوگیری از اختلاط حساب‌ها، اتصال موجود قفل شده است.');
}

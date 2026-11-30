import { decryptLocalRecord, type EncryptedLocalRecord, type LocalRecordContext } from './local-crypto';
import { getLocalVaultSessionKey } from './local-vault-session';
import {
  getLocalDB,
  type LocalCloudSyncConflict,
  type LocalCloudSyncMetadata,
  type LocalCloudSyncOutboxEntry,
  type LocalCloudSyncVersion,
  type LocalVaultStoredRecord,
} from './local-db';
import { registerCurrentDevice } from './client-device';

const API_PATH = '/api/cloud/documents';
const PAGE_SIZE = 100;
const MAX_PULL_PAGES = 500;
const STORES: readonly LocalRecordContext['store'][] = ['notebooks', 'pages', 'trash', 'formulas'];

type RemoteCloudDocument = {
  clientDocumentId: string;
  encryptedPayload: string;
  encryptionVersion: number;
  schemaVersion: number;
  clientUpdatedAt: string;
  serverUpdatedAt: string;
  deletedAt: string | null;
};

type CloudListResponse = {
  items: RemoteCloudDocument[];
  nextCursor: string | null;
  checkpointCursor: string | null;
};

export type LocalCloudSyncStatus = {
  enabled: boolean;
  queued: number;
  conflicts: number;
  lastSyncedAt: string | null;
  cursor: string | null;
};

export type LocalCloudSyncResult = {
  pulled: number;
  pushed: number;
  conflicts: number;
  queued: number;
  lastSyncedAt: string;
};

function defaultMetadata(): LocalCloudSyncMetadata {
  return { id: 'default', enabled: false, cursor: null, lastSyncedAt: null };
}

function makeClientDocumentId(store: LocalRecordContext['store'], recordId: string): string {
  const value = `${store}:${recordId}`;
  if (!recordId || value.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)) {
    throw new Error('شناسه رکورد برای همگام‌سازی ابری معتبر نیست.');
  }
  return value;
}

function parseClientDocumentId(value: unknown): LocalRecordContext | null {
  if (typeof value !== 'string' || value.length > 128) return null;
  const separator = value.indexOf(':');
  if (separator <= 0) return null;
  const store = value.slice(0, separator);
  const id = value.slice(separator + 1);
  if (!STORES.includes(store as LocalRecordContext['store']) || !id || !/^[A-Za-z0-9._:-]+$/.test(id)) return null;
  return { store: store as LocalRecordContext['store'], id };
}

function parseEncryptedEnvelope(value: unknown): EncryptedLocalRecord | null {
  if (typeof value !== 'string' || value.length > 7_100_000) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    if (keys.length !== 4 || keys.join(',') !== 'cipher,ciphertext,iv,version'
      || record.version !== 1 || record.cipher !== 'AES-256-GCM'
      || typeof record.iv !== 'string' || typeof record.ciphertext !== 'string') return null;
    return parsed as EncryptedLocalRecord;
  } catch {
    return null;
  }
}

function isValidRemoteDocument(value: unknown): value is RemoteCloudDocument {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return parseClientDocumentId(item.clientDocumentId) !== null
    && parseEncryptedEnvelope(item.encryptedPayload) !== null
    && item.encryptionVersion === 1
    && item.schemaVersion === 1
    && typeof item.clientUpdatedAt === 'string'
    && Number.isFinite(Date.parse(item.clientUpdatedAt))
    && typeof item.serverUpdatedAt === 'string'
    && Number.isFinite(Date.parse(item.serverUpdatedAt))
    && (item.deletedAt === null || (typeof item.deletedAt === 'string' && Number.isFinite(Date.parse(item.deletedAt))));
}

function parseRecordUpdatedAt(value: unknown): number {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 0;
  const timestamp = (value as Record<string, unknown>).updatedAt;
  return typeof timestamp === 'string' ? Date.parse(timestamp) || 0 : 0;
}

async function requireUnlockedSyncContext() {
  if (typeof window === 'undefined') throw new Error('همگام‌سازی فقط در مرورگر امکان‌پذیر است.');
  const db = await getLocalDB();
  const metadata = await db.get('vaultMeta', 'default');
  if (metadata?.primaryStorage?.mode !== 'encrypted-v1') {
    db.close();
    throw new Error('برای همگام‌سازی، ابتدا صندوق رمز‌شده را به‌عنوان منبع اصلی فعال کن.');
  }
  const key = getLocalVaultSessionKey();
  if (!key) {
    db.close();
    throw new Error('صندوق رمز‌شده قفل است؛ ابتدا آن را با عبارت بازیابی باز کن.');
  }
  return { db, key };
}

async function readMetadata(db: Awaited<ReturnType<typeof getLocalDB>>) {
  return (await db.get('cloudSyncMeta', 'default')) ?? defaultMetadata();
}

async function saveVersion(
  db: Awaited<ReturnType<typeof getLocalDB>>,
  version: LocalCloudSyncVersion,
) {
  await db.put('cloudSyncVersions', version);
}

async function queueLocalEntry(
  db: Awaited<ReturnType<typeof getLocalDB>>,
  entry: LocalVaultStoredRecord,
  baseServerUpdatedAt: string | null,
) {
  const clientDocumentId = makeClientDocumentId(entry.store, entry.recordId);
  const previous = await db.get('cloudSyncOutbox', clientDocumentId);
  const queuedAt = new Date().toISOString();
  const queued: LocalCloudSyncOutboxEntry = {
    clientDocumentId,
    store: entry.store,
    recordId: entry.recordId,
    operation: 'upsert',
    encryptedPayload: JSON.stringify(entry.envelope),
    clientUpdatedAt: entry.updatedAt,
    deletedAt: null,
    baseServerUpdatedAt: previous?.baseServerUpdatedAt ?? baseServerUpdatedAt,
    queuedAt,
    revision: globalThis.crypto.randomUUID(),
  };
  await db.put('cloudSyncOutbox', queued);
}

async function saveRemoteConflict(
  db: Awaited<ReturnType<typeof getLocalDB>>,
  context: LocalRecordContext,
  remote: RemoteCloudDocument,
  localRevision: string | null,
  localEntry?: LocalVaultStoredRecord | null,
) {
  const clientDocumentId = makeClientDocumentId(context.store, context.id);
  const conflict: LocalCloudSyncConflict = {
    clientDocumentId,
    store: context.store,
    recordId: context.id,
    localRevision,
    localUpdatedAt: localEntry?.updatedAt ?? null,
    remoteEncryptedPayload: remote.encryptedPayload,
    remoteClientUpdatedAt: remote.clientUpdatedAt,
    remoteServerUpdatedAt: remote.serverUpdatedAt,
    remoteDeletedAt: remote.deletedAt,
    detectedAt: new Date().toISOString(),
  };
  await db.put('cloudSyncConflicts', conflict);
}

async function applyRemoteDocument(
  db: Awaited<ReturnType<typeof getLocalDB>>,
  key: CryptoKey,
  remote: RemoteCloudDocument,
): Promise<'applied' | 'unchanged' | 'conflict'> {
  if (!isValidRemoteDocument(remote)) throw new Error('پاسخ سرور برای یکی از سندهای ابری معتبر نیست.');
  const context = parseClientDocumentId(remote.clientDocumentId);
  if (!context) throw new Error('شناسه سند ابری معتبر نیست.');
  const localId = JSON.stringify([context.store, context.id]);
  const localEntry = await db.get('vaultRecords', localId);
  const pending = await db.get('cloudSyncOutbox', remote.clientDocumentId);
  const knownVersion = await db.get('cloudSyncVersions', remote.clientDocumentId);
  const remoteEnvelope = parseEncryptedEnvelope(remote.encryptedPayload);
  if (!remoteEnvelope) throw new Error('قالب رمز‌شده سند دریافتی معتبر نیست.');

  if (pending) {
    const sameOperation = pending.operation === (remote.deletedAt ? 'delete' : 'upsert');
    const samePayload = pending.encryptedPayload === remote.encryptedPayload;
    const sameDeleteState = (pending.deletedAt !== null) === (remote.deletedAt !== null);
    if (sameOperation && samePayload && sameDeleteState) {
      const tx = db.transaction(['cloudSyncOutbox', 'cloudSyncVersions', 'cloudSyncConflicts'], 'readwrite');
      const current = await tx.objectStore('cloudSyncOutbox').get(remote.clientDocumentId);
      if (current?.revision === pending.revision) tx.objectStore('cloudSyncOutbox').delete(remote.clientDocumentId);
      tx.objectStore('cloudSyncVersions').put({
        clientDocumentId: remote.clientDocumentId,
        serverUpdatedAt: remote.serverUpdatedAt,
        clientUpdatedAt: remote.clientUpdatedAt,
        deletedAt: remote.deletedAt,
      } satisfies LocalCloudSyncVersion);
      tx.objectStore('cloudSyncConflicts').delete(remote.clientDocumentId);
      await tx.done;
      return 'unchanged';
    }
    await saveRemoteConflict(db, context, remote, pending.revision, localEntry);
    return 'conflict';
  }

  if (knownVersion?.serverUpdatedAt === remote.serverUpdatedAt) return 'unchanged';

  let localValue: unknown = null;
  if (localEntry) {
    if (localEntry.store !== context.store || localEntry.recordId !== context.id) {
      throw new Error('شناسه رکورد محلی با سند ابری یکسان نیست.');
    }
    localValue = await decryptLocalRecord(localEntry.envelope, key, context);
  }

  const localTimestamp = parseRecordUpdatedAt(localValue);
  const remoteTimestamp = Date.parse(remote.clientUpdatedAt) || 0;

  // On a first pairing, preserve a demonstrably newer local copy, including
  // when the remote side contains a tombstone, instead of silently replacing it.
  if (!knownVersion && localEntry && localTimestamp > remoteTimestamp) {
    await queueLocalEntry(db, localEntry, remote.serverUpdatedAt);
    await saveVersion(db, {
      clientDocumentId: remote.clientDocumentId,
      serverUpdatedAt: remote.serverUpdatedAt,
      clientUpdatedAt: remote.clientUpdatedAt,
      deletedAt: remote.deletedAt,
    });
    return 'unchanged';
  }

  // A document modified locally outside the enabled sync window is never overwritten silently.
  if (knownVersion && localEntry && localTimestamp > (Date.parse(knownVersion.clientUpdatedAt) || 0)
    && remote.serverUpdatedAt !== knownVersion.serverUpdatedAt) {
    await saveRemoteConflict(db, context, remote, null, localEntry);
    return 'conflict';
  }

  if (remote.deletedAt) {
    const tx = db.transaction(['vaultRecords', 'cloudSyncVersions'], 'readwrite');
    tx.objectStore('vaultRecords').delete(localId);
    tx.objectStore('cloudSyncVersions').put({
      clientDocumentId: remote.clientDocumentId,
      serverUpdatedAt: remote.serverUpdatedAt,
      clientUpdatedAt: remote.clientUpdatedAt,
      deletedAt: remote.deletedAt,
    } satisfies LocalCloudSyncVersion);
    await tx.done;
    return 'applied';
  }

  const decrypted = await decryptLocalRecord<unknown>(remoteEnvelope, key, context);
  if (!decrypted || typeof decrypted !== 'object' || Array.isArray(decrypted)
    || (decrypted as { id?: unknown }).id !== context.id) {
    throw new Error('شناسه محتوای رمز‌شده با شناسه سند ابری مطابقت ندارد.');
  }
  const tx = db.transaction(['vaultRecords', 'cloudSyncVersions'], 'readwrite');
  tx.objectStore('vaultRecords').put({
    id: localId,
    store: context.store,
    recordId: context.id,
    envelope: remoteEnvelope,
    updatedAt: remote.clientUpdatedAt,
  } satisfies LocalVaultStoredRecord);
  tx.objectStore('cloudSyncVersions').put({
    clientDocumentId: remote.clientDocumentId,
    serverUpdatedAt: remote.serverUpdatedAt,
    clientUpdatedAt: remote.clientUpdatedAt,
    deletedAt: null,
  } satisfies LocalCloudSyncVersion);
  await tx.done;
  return 'applied';
}

function httpErrorMessage(status: number, code?: string) {
  if (status === 401) return 'برای همگام‌سازی باید وارد حساب ابری شوی.';
  if (status === 403 && code === 'ACTIVE_SUBSCRIPTION_REQUIRED') return 'برای همگام‌سازی ابری، ابتدا یک طرح فعال را در بخش اشتراک‌ها فعال کن؛ دفترهای محلی بدون اشتراک نیز در دسترس می‌مانند.';
  if (status === 403 && code === 'DEVICE_REVOKED_OR_NOT_REGISTERED') return 'دسترسی ابری این دستگاه فعال نیست؛ بخش دستگاه‌ها را باز کن و در صورت نیاز آن را دوباره ثبت کن.';
  if (status === 503 && code === 'CLOUD_AUTH_NOT_CONFIGURED') return 'سرویس احراز هویت ابری هنوز پیکربندی نشده است؛ صف رمز‌شده محلی محفوظ ماند.';
  if (status === 409) return 'نسخه سند روی سرور تغییر کرده است؛ تعارض ثبت شد و هیچ داده‌ای بازنویسی نشد.';
  return code ? `همگام‌سازی انجام نشد: ${code}` : `ارتباط با سرور همگام‌سازی ناموفق بود (HTTP ${status}).`;
}

async function readErrorCode(response: Response): Promise<string | undefined> {
  try {
    const value: unknown = await response.json();
    if (value && typeof value === 'object' && typeof (value as Record<string, unknown>).error === 'string') {
      return (value as Record<string, string>).error;
    }
  } catch {}
  return undefined;
}

export async function getLocalCloudSyncStatus(): Promise<LocalCloudSyncStatus> {
  const db = await getLocalDB();
  try {
    const metadata = await readMetadata(db);
    return {
      enabled: metadata.enabled,
      queued: await db.count('cloudSyncOutbox'),
      conflicts: await db.count('cloudSyncConflicts'),
      lastSyncedAt: metadata.lastSyncedAt,
      cursor: metadata.cursor,
    };
  } finally {
    db.close();
  }
}

export async function enableLocalCloudSync(): Promise<void> {
  const { db } = await requireUnlockedSyncContext();
  try {
    const current = await readMetadata(db);
    await db.put('cloudSyncMeta', { ...current, id: 'default', enabled: true });
  } finally {
    db.close();
  }
}

export async function disableLocalCloudSync(): Promise<void> {
  const db = await getLocalDB();
  try {
    const current = await readMetadata(db);
    await db.put('cloudSyncMeta', { ...current, id: 'default', enabled: false });
  } finally {
    db.close();
  }
}


export type LocalCloudSyncConflictSummary = {
  clientDocumentId: string;
  store: LocalRecordContext['store'];
  recordId: string;
  detectedAt: string;
  remoteDeletedAt: string | null;
};

export type LocalCloudSyncResolution = 'keep-local' | 'use-remote';

/** Exposes conflict identifiers and timestamps only; document content remains encrypted. */
export async function listLocalCloudSyncConflicts(): Promise<LocalCloudSyncConflictSummary[]> {
  const db = await getLocalDB();
  try {
    const items = await db.getAll('cloudSyncConflicts');
    return items
      .sort((a, b) => b.detectedAt.localeCompare(a.detectedAt))
      .map(({ clientDocumentId, store, recordId, detectedAt, remoteDeletedAt }) => ({
        clientDocumentId, store, recordId, detectedAt, remoteDeletedAt,
      }));
  } finally {
    db.close();
  }
}

/**
 * Resolves one conflict only when the local snapshot still matches the snapshot
 * that was present when the conflict was recorded. This prevents a late click
 * from replacing edits made after conflict detection.
 */
export async function resolveLocalCloudSyncConflict(
  clientDocumentId: string,
  resolution: LocalCloudSyncResolution,
): Promise<void> {
  if (resolution !== 'keep-local' && resolution !== 'use-remote') {
    throw new Error('روش حل تعارض معتبر نیست.');
  }
  const { db, key } = await requireUnlockedSyncContext();
  try {
    const context = parseClientDocumentId(clientDocumentId);
    if (!context || makeClientDocumentId(context.store, context.id) !== clientDocumentId) {
      throw new Error('شناسه تعارض همگام‌سازی معتبر نیست.');
    }
    const conflict = await db.get('cloudSyncConflicts', clientDocumentId);
    if (!conflict) throw new Error('این تعارض قبلاً حل شده یا دیگر وجود ندارد.');
    if (!Number.isFinite(Date.parse(conflict.remoteServerUpdatedAt))
      || !Number.isFinite(Date.parse(conflict.remoteClientUpdatedAt))) {
      throw new Error('نسخه سرور در اطلاعات تعارض معتبر نیست.');
    }

    const remoteEnvelope = parseEncryptedEnvelope(conflict.remoteEncryptedPayload);
    if (!remoteEnvelope) throw new Error('محتوای رمز‌شده نسخه سرور معتبر نیست.');
    if (resolution === 'use-remote' && !conflict.remoteDeletedAt) {
      const remoteValue = await decryptLocalRecord<unknown>(remoteEnvelope, key, context);
      if (!remoteValue || typeof remoteValue !== 'object' || Array.isArray(remoteValue)
        || (remoteValue as { id?: unknown }).id !== context.id) {
        throw new Error('شناسه محتوای رمز‌شده نسخه سرور با سند تعارض مطابقت ندارد.');
      }
    }

    const localId = JSON.stringify([context.store, context.id]);
    const tx = db.transaction(
      ['vaultRecords', 'cloudSyncOutbox', 'cloudSyncVersions', 'cloudSyncConflicts'],
      'readwrite',
    );
    const recordStore = tx.objectStore('vaultRecords');
    const outboxStore = tx.objectStore('cloudSyncOutbox');
    const versionStore = tx.objectStore('cloudSyncVersions');
    const conflictStore = tx.objectStore('cloudSyncConflicts');

    const currentConflict = await conflictStore.get(clientDocumentId);
    const currentOutbox = await outboxStore.get(clientDocumentId);
    const currentLocal = await recordStore.get(localId);
    if (!currentConflict
      || currentConflict.detectedAt !== conflict.detectedAt
      || currentConflict.remoteEncryptedPayload !== conflict.remoteEncryptedPayload) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new Error('تعارض هنگام اجرا تغییر کرده است؛ فهرست را تازه‌سازی و دوباره بررسی کن.');
    }

    if (conflict.localRevision !== null) {
      if (!currentOutbox || currentOutbox.revision !== conflict.localRevision) {
        tx.abort();
        await tx.done.catch(() => undefined);
        throw new Error('نسخه محلی پس از ثبت تعارض تغییر کرده است؛ برای جلوگیری از حذف ویرایش جدید، دوباره همگام‌سازی کن.');
      }
    } else {
      if (conflict.localUpdatedAt === undefined
        || (currentLocal?.updatedAt ?? null) !== (conflict.localUpdatedAt ?? null)) {
        tx.abort();
        await tx.done.catch(() => undefined);
        throw new Error('نسخه محلی پس از ثبت تعارض تغییر کرده یا اطلاعات قدیمی تعارض کافی نیست؛ دوباره همگام‌سازی کن.');
      }
    }

    if (resolution === 'use-remote') {
      if (conflict.remoteDeletedAt) {
        recordStore.delete(localId);
      } else {
        recordStore.put({
          id: localId,
          store: context.store,
          recordId: context.id,
          envelope: remoteEnvelope,
          updatedAt: conflict.remoteClientUpdatedAt,
        } satisfies LocalVaultStoredRecord);
      }
      outboxStore.delete(clientDocumentId);
    } else {
      let queued: LocalCloudSyncOutboxEntry | null = null;
      if (currentOutbox?.operation === 'delete') {
        queued = {
          ...currentOutbox,
          baseServerUpdatedAt: conflict.remoteServerUpdatedAt,
          queuedAt: new Date().toISOString(),
          revision: globalThis.crypto.randomUUID(),
        };
      } else if (currentLocal) {
        if (currentLocal.store !== context.store || currentLocal.recordId !== context.id) {
          tx.abort();
          await tx.done.catch(() => undefined);
          throw new Error('رکورد محلی با شناسه تعارض مطابقت ندارد.');
        }
        queued = {
          clientDocumentId,
          store: context.store,
          recordId: context.id,
          operation: 'upsert',
          encryptedPayload: JSON.stringify(currentLocal.envelope),
          clientUpdatedAt: currentLocal.updatedAt,
          deletedAt: null,
          baseServerUpdatedAt: conflict.remoteServerUpdatedAt,
          queuedAt: new Date().toISOString(),
          revision: globalThis.crypto.randomUUID(),
        };
      } else if (currentOutbox) {
        queued = {
          ...currentOutbox,
          baseServerUpdatedAt: conflict.remoteServerUpdatedAt,
          queuedAt: new Date().toISOString(),
          revision: globalThis.crypto.randomUUID(),
        };
      }
      if (!queued) {
        tx.abort();
        await tx.done.catch(() => undefined);
        throw new Error('نسخه محلی قابل نگهداری پیدا نشد؛ نسخه سرور را بررسی کن.');
      }
      outboxStore.put(queued);
    }

    versionStore.put({
      clientDocumentId,
      serverUpdatedAt: conflict.remoteServerUpdatedAt,
      clientUpdatedAt: conflict.remoteClientUpdatedAt,
      deletedAt: conflict.remoteDeletedAt,
    } satisfies LocalCloudSyncVersion);
    conflictStore.delete(clientDocumentId);
    await tx.done;
  } finally {
    db.close();
  }
}

/**
 * Opt-in, client-side sync. Only ciphertext envelopes are placed in the outbox or sent to the API.
 * A second device must first restore the same encrypted-vault archive so it holds the same data key.
 */
export async function syncLocalCloudDocuments(fetcher: typeof fetch = fetch): Promise<LocalCloudSyncResult> {
  const { db, key } = await requireUnlockedSyncContext();
  let pulled = 0;
  let pushed = 0;
  let conflicts = 0;
  let writeConflicts = 0;
  try {
    const initialMetadata = await readMetadata(db);
    if (!initialMetadata.enabled) throw new Error('همگام‌سازی ابری هنوز فعال نشده است؛ ابتدا آن را فعال کن.');

    // Every browser has an independent, revocable device registration. The
    // API accepts cloud sync only while this device registration is active.
    const device = await registerCurrentDevice(fetcher);
    const deviceHeaders = { 'X-DAAP-Device-Key': device.deviceKey };

    // Pull first so a stale local queue is compared with the latest server version before any write.
    let cursor = initialMetadata.cursor;
    let completedPull = false;
    for (let page = 0; page < MAX_PULL_PAGES; page += 1) {
      const url = `${API_PATH}?limit=${PAGE_SIZE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const response = await fetcher(url, { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: deviceHeaders });
      if (!response.ok) {
        const code = await readErrorCode(response);
        throw new Error(httpErrorMessage(response.status, code));
      }
      const data: unknown = await response.json();
      if (!data || typeof data !== 'object' || !Array.isArray((data as CloudListResponse).items)
        || ((data as CloudListResponse).nextCursor !== null && typeof (data as CloudListResponse).nextCursor !== 'string')
        || ((data as CloudListResponse).checkpointCursor !== null && typeof (data as CloudListResponse).checkpointCursor !== 'string')) {
        throw new Error('پاسخ صفحه‌بندی اسناد ابری معتبر نیست.');
      }
      const result = data as CloudListResponse;
      for (const remote of result.items) {
        if (!isValidRemoteDocument(remote)) throw new Error('ساختار یکی از سندهای دریافتی از سرور معتبر نیست.');
        const outcome = await applyRemoteDocument(db, key, remote);
        if (outcome === 'applied') pulled += 1;
        if (outcome === 'conflict') conflicts += 1;
      }
      cursor = result.nextCursor ?? result.checkpointCursor ?? cursor;
      const metadata = await readMetadata(db);
      await db.put('cloudSyncMeta', { ...metadata, id: 'default', cursor });
      if (!result.nextCursor) { completedPull = true; break; }
    }
    if (!completedPull) throw new Error('تعداد صفحه‌های دریافتی از حد ایمن بیشتر شد؛ همگام‌سازی در اجرای بعدی ادامه می‌یابد.');

    // First pairing: enqueue local ciphertext records that do not yet have a server version.
    const localEntries = await db.getAll('vaultRecords');
    for (const entry of localEntries) {
      const clientDocumentId = makeClientDocumentId(entry.store, entry.recordId);
      const [version, queued, conflict] = await Promise.all([
        db.get('cloudSyncVersions', clientDocumentId),
        db.get('cloudSyncOutbox', clientDocumentId),
        db.get('cloudSyncConflicts', clientDocumentId),
      ]);
      if (!version && !queued && !conflict) await queueLocalEntry(db, entry, null);
    }

    const queuedEntries = (await db.getAllFromIndex('cloudSyncOutbox', 'by-queued-at'))
      .filter((entry) => !entry.clientDocumentId || !STORES.includes(entry.store) ? false : true);
    for (const queued of queuedEntries) {
      if (await db.get('cloudSyncConflicts', queued.clientDocumentId)) continue;
      const body = {
        clientDocumentId: queued.clientDocumentId,
        encryptedPayload: queued.encryptedPayload,
        encryptionVersion: 1,
        schemaVersion: 1,
        clientUpdatedAt: queued.clientUpdatedAt,
        baseServerUpdatedAt: queued.baseServerUpdatedAt,
        deletedAt: queued.deletedAt,
      };
      const response = await fetcher(API_PATH, {
        method: 'PUT',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', ...deviceHeaders },
        body: JSON.stringify(body),
      });
      if (response.status === 409) { writeConflicts += 1; continue; }
      if (!response.ok) {
        const code = await readErrorCode(response);
        throw new Error(httpErrorMessage(response.status, code));
      }
      const saved: unknown = await response.json();
      if (!saved || typeof saved !== 'object' || typeof (saved as Record<string, unknown>).serverUpdatedAt !== 'string'
        || !Number.isFinite(Date.parse((saved as Record<string, string>).serverUpdatedAt))) {
        throw new Error('پاسخ تأیید ذخیره سند از سرور معتبر نیست.');
      }
      const serverUpdatedAt = (saved as Record<string, string>).serverUpdatedAt;
      const tx = db.transaction(['cloudSyncOutbox', 'cloudSyncVersions'], 'readwrite');
      const latest = await tx.objectStore('cloudSyncOutbox').get(queued.clientDocumentId);
      tx.objectStore('cloudSyncVersions').put({
        clientDocumentId: queued.clientDocumentId,
        serverUpdatedAt,
        clientUpdatedAt: queued.clientUpdatedAt,
        deletedAt: queued.deletedAt,
      } satisfies LocalCloudSyncVersion);
      if (latest?.revision === queued.revision) {
        tx.objectStore('cloudSyncOutbox').delete(queued.clientDocumentId);
      } else if (latest) {
        tx.objectStore('cloudSyncOutbox').put({ ...latest, baseServerUpdatedAt: serverUpdatedAt });
      }
      await tx.done;
      pushed += 1;
    }

    // A 409 means another device changed the document after our first pull.
    // Pull once more from the checkpoint so the latest ciphertext is recorded as
    // a conflict immediately instead of leaving an unexplained queued write.
    if (writeConflicts > 0) {
      const conflictsBeforeRefresh = conflicts;
      let refreshCursor = cursor;
      let completedRefresh = false;
      for (let page = 0; page < MAX_PULL_PAGES; page += 1) {
        const url = `${API_PATH}?limit=${PAGE_SIZE}${refreshCursor ? `&cursor=${encodeURIComponent(refreshCursor)}` : ''}`;
        const response = await fetcher(url, { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: deviceHeaders });
        if (!response.ok) {
          const code = await readErrorCode(response);
          throw new Error(httpErrorMessage(response.status, code));
        }
        const data: unknown = await response.json();
        if (!data || typeof data !== 'object' || !Array.isArray((data as CloudListResponse).items)
          || ((data as CloudListResponse).nextCursor !== null && typeof (data as CloudListResponse).nextCursor !== 'string')
          || ((data as CloudListResponse).checkpointCursor !== null && typeof (data as CloudListResponse).checkpointCursor !== 'string')) {
          throw new Error('پاسخ صفحه‌بندی اسناد ابری معتبر نیست.');
        }
        const result = data as CloudListResponse;
        for (const remote of result.items) {
          if (!isValidRemoteDocument(remote)) throw new Error('ساختار یکی از سندهای دریافتی از سرور معتبر نیست.');
          const outcome = await applyRemoteDocument(db, key, remote);
          if (outcome === 'applied') pulled += 1;
          if (outcome === 'conflict') conflicts += 1;
        }
        refreshCursor = result.nextCursor ?? result.checkpointCursor ?? refreshCursor;
        const metadata = await readMetadata(db);
        await db.put('cloudSyncMeta', { ...metadata, id: 'default', cursor: refreshCursor });
        if (!result.nextCursor) { completedRefresh = true; break; }
      }
      if (!completedRefresh) throw new Error('بازخوانی تعارض‌های ابری از حد ایمن بیشتر شد؛ صف محلی محفوظ ماند.');
      // Keep an explicit conflict count even if a server-side race is not visible
      // in the follow-up page (for example, if the competing update was deleted).
      const reconciledWriteConflicts = conflicts - conflictsBeforeRefresh;
      if (reconciledWriteConflicts < writeConflicts) conflicts += writeConflicts - reconciledWriteConflicts;
    }

    const lastSyncedAt = new Date().toISOString();
    const finalMetadata = await readMetadata(db);
    await db.put('cloudSyncMeta', { ...finalMetadata, id: 'default', enabled: true, lastSyncedAt });
    return {
      pulled,
      pushed,
      conflicts,
      queued: await db.count('cloudSyncOutbox'),
      lastSyncedAt,
    };
  } finally {
    db.close();
  }
}

import { decryptLocalRecord, type LocalRecordContext } from './local-crypto';
import { activateLocalVaultSession } from './local-vault-session';
import { getLocalDB, type LocalVaultMigrationReceipt, type LocalVaultStoredRecord } from './local-db';
import {
  createLocalVault,
  hasLocalVault,
  putLocalVaultRecordsAtomically,
  unlockLocalVault,
} from './local-vault-storage';

type VaultStore = LocalRecordContext['store'];
type LegacyRecord = { id: string; [key: string]: unknown };
type LocalDatabase = Awaited<ReturnType<typeof getLocalDB>>;

const SOURCE_STORES: readonly VaultStore[] = ['notebooks', 'pages', 'trash', 'formulas'];
const DEFAULT_BATCH_SIZE = 20;
const MAX_BATCH_SIZE = 100;

function storageKey(store: VaultStore, id: string): string {
  return JSON.stringify([store, id]);
}

function assertLegacyRecord(value: unknown, store: VaultStore): asserts value is LegacyRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`یکی از رکوردهای مخزن ${store} ساختار معتبری ندارد.`);
  }
  const record = value as { id?: unknown };
  if (typeof record.id !== 'string' || !record.id || record.id.length > 512) {
    throw new Error(`شناسه یکی از رکوردهای مخزن ${store} معتبر نیست.`);
  }
}

/** Mirrors JSON serialization while making object-key order irrelevant. */
function canonicalJson(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) throw new Error('یکی از رکوردها قابل تبدیل امن به JSON نیست.');
    return serialized;
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  const fields = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  return `{${fields.join(',')}}`;
}

async function fingerprint(value: unknown): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('مرورگر از بررسی رمزنگاری‌شده اطلاعات پشتیبانی نمی‌کند.');
  const bytes = new TextEncoder().encode(canonicalJson(value));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function* readBatches(
  db: LocalDatabase,
  store: VaultStore,
  batchSize: number,
): AsyncGenerator<LegacyRecord[]> {
  let lastId: string | null = null;
  while (true) {
    const range = lastId === null ? undefined : IDBKeyRange.lowerBound(lastId, true);
    const batch = await db.getAll(store, range, batchSize) as unknown as LegacyRecord[];
    if (batch.length === 0) return;
    for (const record of batch) assertLegacyRecord(record, store);
    yield batch;
    lastId = batch[batch.length - 1].id;
    if (batch.length < batchSize) return;
  }
}

async function verifyEncryptedBatch(
  db: LocalDatabase,
  store: VaultStore,
  records: LegacyRecord[],
  key: CryptoKey,
): Promise<void> {
  for (const record of records) {
    const context: LocalRecordContext = { store, id: record.id };
    const stored = await db.get('vaultRecords', storageKey(store, record.id)) as LocalVaultStoredRecord | undefined;
    if (!stored || stored.store !== store || stored.recordId !== record.id || !stored.envelope) {
      throw new Error('یکی از رکوردهای رمز‌شده پس از ذخیره‌سازی پیدا نشد.');
    }
    const restored = await decryptLocalRecord(stored.envelope, key, context);
    if (canonicalJson(restored) !== canonicalJson(record)) {
      throw new Error('بررسی محتوای یکی از رکوردهای رمز‌شده با داده اصلی یکسان نبود.');
    }
  }
}

function emptyCounts(): Record<VaultStore, number> {
  return { notebooks: 0, pages: 0, trash: 0, formulas: 0 };
}

export type LocalVaultMigrationProgress = {
  phase: 'copying' | 'verifying';
  store: VaultStore;
  completed: number;
  total: number;
};

export type LocalVaultCopyStatus = {
  configured: boolean;
  receipt: LocalVaultMigrationReceipt | null;
  primaryMode: 'legacy' | 'activating' | 'encrypted-v1';
};

export async function getLocalVaultCopyStatus(): Promise<LocalVaultCopyStatus> {
  const db = await getLocalDB();
  try {
    const metadata = await db.get('vaultMeta', 'default');
    return {
      configured: Boolean(metadata?.envelope),
      receipt: metadata?.migration ?? null,
      primaryMode: metadata?.primaryStorage?.mode ?? 'legacy',
    };
  } finally {
    db.close();
  }
}


export async function getLocalVaultPrimaryMode(): Promise<'legacy' | 'activating' | 'encrypted-v1'> {
  const db = await getLocalDB();
  try {
    const metadata = await db.get('vaultMeta', 'default');
    const mode = metadata?.primaryStorage?.mode;
    if (metadata?.primaryStorage && mode !== 'activating' && mode !== 'encrypted-v1') {
      throw new Error('وضعیت منبع اصلی صندوق رمز‌شده معتبر نیست.');
    }
    return mode ?? 'legacy';
  } finally {
    db.close();
  }
}

/**
 * Safely returns to the legacy source only while activation is incomplete.
 * It never deletes vault data or changes any notebook record.
 */
export async function revertInterruptedLocalVaultActivation(): Promise<void> {
  const db = await getLocalDB();
  try {
    const metadata = await db.get('vaultMeta', 'default');
    if (!metadata || metadata.primaryStorage?.mode !== 'activating') {
      throw new Error('انتقال ناتمامی برای بازگشت وجود ندارد.');
    }
    const { primaryStorage: _ignored, ...legacyMetadata } = metadata;
    await db.put('vaultMeta', legacyMetadata);
  } finally {
    db.close();
  }
}

async function verifyCompleteEncryptedSnapshot(
  db: LocalDatabase,
  key: CryptoKey,
  receipt: LocalVaultMigrationReceipt,
): Promise<void> {
  const stores: readonly VaultStore[] = ['notebooks', 'pages', 'trash', 'formulas'];
  const expectedTotal = Object.values(receipt.recordCounts).reduce((sum, count) => sum + count, 0);
  if (receipt.status !== 'verified' || db.version !== receipt.sourceDatabaseVersion) {
    throw new Error('رسید انتقال برای فعال‌سازی معتبر نیست.');
  }
  const allEntries = await db.getAll('vaultRecords');
  if (allEntries.length !== expectedTotal) {
    throw new Error('تعداد رکوردهای صندوق با تصویر تأییدشده داده‌های فعلی یکسان نیست.');
  }
  for (const store of stores) {
    const source = await db.getAll(store) as unknown as LegacyRecord[];
    const stored = await db.getAllFromIndex('vaultRecords', 'by-store', store);
    if (source.length !== receipt.recordCounts[store] || stored.length !== source.length) {
      throw new Error('تعداد رکوردهای یکی از مخازن هنگام فعال‌سازی تغییر کرده است.');
    }
    const byId = new Map(stored.map((entry) => [entry.recordId, entry]));
    for (const record of source) {
      assertLegacyRecord(record, store);
      const entry = byId.get(record.id);
      if (!entry || entry.store !== store || entry.id !== storageKey(store, record.id)) {
        throw new Error('یکی از رکوردهای منبع در صندوق رمز‌شده پیدا نشد.');
      }
      const restored = await decryptLocalRecord(entry.envelope, key, { store, id: record.id });
      if (canonicalJson(restored) !== canonicalJson(record)) {
        throw new Error('محتوای یکی از رکوردهای رمز‌شده با منبع فعلی یکسان نیست.');
      }
    }
  }
}

/**
 * Activates encrypted records as the application's primary read/write source.
 * Legacy plaintext stores are retained unchanged as a recovery snapshot.
 */
export async function enableEncryptedLocalVaultPrimaryStorage(
  passphrase: string,
  onProgress?: (progress: LocalVaultMigrationProgress) => void,
): Promise<LocalVaultMigrationReceipt> {
  if (passphrase.length < 8) throw new Error('عبارت بازیابی باید دست‌کم ۸ نویسه داشته باشد.');
  const transitionStartedAt = new Date().toISOString();
  const startDb = await getLocalDB();
  try {
    let metadata = await startDb.get('vaultMeta', 'default');
    if (!metadata) {
      await createLocalVault(passphrase);
      metadata = await startDb.get('vaultMeta', 'default');
    }
    if (metadata?.primaryStorage?.mode === 'encrypted-v1') {
      const key = await unlockLocalVault(passphrase);
      activateLocalVaultSession(key);
      if (!metadata.migration || metadata.migration.status !== 'verified') {
        throw new Error('رسید انتقال صندوق فعال معتبر نیست.');
      }
      return metadata.migration;
    }
    if (metadata?.primaryStorage?.mode === 'activating') {
      throw new Error('یک انتقال قبلی ناتمام مانده است؛ ابتدا آن را به حالت قبلی برگردانید.');
    }
    if (metadata && metadata.migration?.status === 'in-progress') {
      throw new Error('یک انتقال قبلی کامل نشده است؛ ابتدا کپی رمز‌شده را دوباره بررسی کنید.');
    }
    if (!metadata) throw new Error('فراداده صندوق پس از ساخت پیدا نشد.');
    await startDb.put('vaultMeta', {
      ...metadata,
      primaryStorage: { mode: 'activating', startedAt: transitionStartedAt },
    });
  } finally {
    startDb.close();
  }

  try {
    const receipt = await copyLegacyStoresToEncryptedVault(passphrase, DEFAULT_BATCH_SIZE, onProgress);
    const key = await unlockLocalVault(passphrase);
    const db = await getLocalDB();
    try {
      const metadata = await db.get('vaultMeta', 'default');
      if (!metadata || metadata.primaryStorage?.mode !== 'activating') {
        throw new Error('وضعیت انتقال هنگام فعال‌سازی تغییر کرده است.');
      }
      await verifyCompleteEncryptedSnapshot(db, key, receipt);
      const activatedAt = new Date().toISOString();
      await db.put('vaultMeta', {
        ...metadata,
        primaryStorage: {
          mode: 'encrypted-v1',
          startedAt: transitionStartedAt,
          activatedAt,
          sourceDatabaseVersion: db.version,
        },
      });
      activateLocalVaultSession(key);
    } finally {
      db.close();
    }
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('daap:local-vault-primary-enabled'));
    return receipt;
  } catch (cause) {
    const rollbackDb = await getLocalDB().catch(() => null);
    if (rollbackDb) {
      try {
        const metadata = await rollbackDb.get('vaultMeta', 'default');
        if (metadata?.primaryStorage?.mode === 'activating'
          && metadata.primaryStorage.startedAt === transitionStartedAt) {
          const { primaryStorage: _ignored, ...legacyMetadata } = metadata;
          await rollbackDb.put('vaultMeta', legacyMetadata);
        }
      } finally {
        rollbackDb.close();
      }
    }
    throw cause;
  }
}

/**
 * Creates and verifies a non-destructive encrypted copy of every legacy local
 * record. The original plaintext stores remain unchanged and remain the app's
 * active source of truth. This function does not enable encryption in the UI.
 *
 * Run only while the notebook app is idle (no other tab editing local records).
 * Re-running with the same passphrase safely refreshes the copied records.
 */
export async function copyLegacyStoresToEncryptedVault(
  passphrase: string,
  batchSize = DEFAULT_BATCH_SIZE,
  onProgress?: (progress: LocalVaultMigrationProgress) => void,
): Promise<LocalVaultMigrationReceipt> {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH_SIZE) {
    throw new Error(`اندازه بسته باید عددی بین ۱ و ${MAX_BATCH_SIZE} باشد.`);
  }

  const key = await (await hasLocalVault()
    ? unlockLocalVault(passphrase)
    : createLocalVault(passphrase));

  const db = await getLocalDB();
  try {
    const metadata = await db.get('vaultMeta', 'default');
    if (!metadata || metadata.id !== 'default' || metadata.version !== 1 || !metadata.envelope) {
      throw new Error('فراداده صندوق رمز‌شده پیدا نشد یا معتبر نیست.');
    }
    if (metadata.primaryStorage?.mode === 'encrypted-v1') {
      throw new Error('مخزن رمز‌شده اکنون منبع اصلی است؛ همگام‌سازی از نسخه قدیمی برای جلوگیری از بازنویسی داده‌های جدید متوقف شد.');
    }

    const startedAt = new Date().toISOString();
    const counts = emptyCounts();
    const sourceFingerprints = new Map<string, string>();
    const totals = await Promise.all(SOURCE_STORES.map((store) => db.count(store)));
    const totalRecords = totals.reduce((sum, count) => sum + count, 0);
    const inProgress: LocalVaultMigrationReceipt = {
      status: 'in-progress',
      sourceDatabaseVersion: db.version,
      startedAt,
      recordCounts: { ...counts },
    };
    await db.put('vaultMeta', { ...metadata, migration: inProgress });

    onProgress?.({ phase: 'copying', store: SOURCE_STORES[0], completed: 0, total: totalRecords });
    for (const store of SOURCE_STORES) {
      for await (const batch of readBatches(db, store, batchSize)) {
        const writes = batch.map((record) => ({
          context: { store, id: record.id } as LocalRecordContext,
          value: record,
        }));
        await putLocalVaultRecordsAtomically(writes, key);
        await verifyEncryptedBatch(db, store, batch, key);

        for (const record of batch) {
          sourceFingerprints.set(storageKey(store, record.id), await fingerprint(record));
        }
        counts[store] += batch.length;
        onProgress?.({
          phase: 'copying',
          store,
          completed: Object.values(counts).reduce((sum, count) => sum + count, 0),
          total: totalRecords,
        });
      }
    }

    // Re-read the legacy source and verify it did not change during the copy.
    // If another tab edited a record, do not issue a "verified" receipt.
    const finalCounts = emptyCounts();
    let verifiedRecords = 0;
    onProgress?.({ phase: 'verifying', store: SOURCE_STORES[0], completed: 0, total: totalRecords });
    for (const store of SOURCE_STORES) {
      for await (const batch of readBatches(db, store, batchSize)) {
        for (const record of batch) {
          const keyForRecord = storageKey(store, record.id);
          const originalFingerprint = sourceFingerprints.get(keyForRecord);
          const currentFingerprint = await fingerprint(record);
          if (!originalFingerprint || originalFingerprint !== currentFingerprint) {
            throw new Error('داده‌های محلی هنگام انتقال تغییر کرده‌اند؛ صندوق هنوز تأیید نهایی نشده است. برنامه را در حالت بی‌کاری دوباره اجرا کنید.');
          }
          finalCounts[store] += 1;
          verifiedRecords += 1;
        }
        onProgress?.({
          phase: 'verifying',
          store,
          completed: verifiedRecords,
          total: totalRecords,
        });
      }
    }

    for (const store of SOURCE_STORES) {
      if (finalCounts[store] !== counts[store]) {
        throw new Error('تعداد رکوردهای محلی هنگام انتقال تغییر کرده است؛ تأیید نهایی انجام نشد.');
      }
    }

    const receipt: LocalVaultMigrationReceipt = {
      status: 'verified',
      sourceDatabaseVersion: db.version,
      startedAt,
      completedAt: new Date().toISOString(),
      recordCounts: { ...counts },
    };
    const latestMetadata = await db.get('vaultMeta', 'default');
    if (!latestMetadata || latestMetadata.version !== 1) {
      throw new Error('فراداده صندوق هنگام انتقال تغییر کرده است؛ تأیید نهایی انجام نشد.');
    }
    await db.put('vaultMeta', { ...latestMetadata, migration: receipt });
    return receipt;
  } finally {
    db.close();
  }
}

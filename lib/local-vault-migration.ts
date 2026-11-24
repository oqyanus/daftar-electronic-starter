import { decryptLocalRecord, type LocalRecordContext } from './local-crypto';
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
};

export async function getLocalVaultCopyStatus(): Promise<LocalVaultCopyStatus> {
  const db = await getLocalDB();
  try {
    const metadata = await db.get('vaultMeta', 'default');
    return {
      configured: Boolean(metadata?.envelope),
      receipt: metadata?.migration ?? null,
    };
  } finally {
    db.close();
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

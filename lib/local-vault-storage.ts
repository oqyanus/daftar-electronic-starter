import {
  createLocalVaultKey,
  decryptLocalRecord,
  encryptLocalRecord,
  unlockLocalVaultKey,
  type LocalRecordContext,
} from './local-crypto';
import { getLocalDB, type LocalVaultMetadata, type LocalVaultStoredRecord } from './local-db';

const VAULT_METADATA_ID = 'default';
type LocalDatabase = Awaited<ReturnType<typeof getLocalDB>>;

export type LocalVaultRecordWrite<T = unknown> = {
  context: LocalRecordContext;
  value: T;
};

async function withLocalDB<T>(operation: (db: LocalDatabase) => Promise<T>): Promise<T> {
  const db = await getLocalDB();
  try {
    return await operation(db);
  } finally {
    db.close();
  }
}

function storageKey(context: LocalRecordContext): string {
  if (!context || !['notebooks', 'pages', 'trash', 'formulas'].includes(context.store)) {
    throw new Error('مخزن صندوق رمز‌شده معتبر نیست.');
  }
  if (typeof context.id !== 'string' || !context.id || context.id.length > 512) {
    throw new Error('شناسه رکورد برای ذخیره در صندوق معتبر نیست.');
  }
  return JSON.stringify([context.store, context.id]);
}

function assertMetadata(metadata: LocalVaultMetadata | undefined): asserts metadata is LocalVaultMetadata {
  if (!metadata || metadata.id !== VAULT_METADATA_ID || metadata.version !== 1 || !metadata.envelope) {
    throw new Error('فراداده صندوق محلی پیدا نشد یا معتبر نیست.');
  }
}

/** Returns true when a wrapped local-vault key is already stored on this device. */
export async function hasLocalVault(): Promise<boolean> {
  return withLocalDB(async (db) => Boolean(await db.get('vaultMeta', VAULT_METADATA_ID)));
}

/**
 * Creates the device-local vault key and persists only its wrapped envelope.
 * This does not migrate or modify any of the existing notebook stores.
 */
export async function createLocalVault(passphrase: string): Promise<CryptoKey> {
  return withLocalDB(async (db) => {
    if (await db.get('vaultMeta', VAULT_METADATA_ID)) {
      throw new Error('صندوق رمز‌شده قبلاً ساخته شده است.');
    }
    if (await db.count('vaultRecords')) {
      throw new Error('رکوردهای صندوق بدون فراداده کلید وجود دارند؛ برای جلوگیری از بازنویسی، ساخت صندوق متوقف شد.');
    }

    const created = await createLocalVaultKey(passphrase);
    const metadata: LocalVaultMetadata = {
      id: VAULT_METADATA_ID,
      version: 1,
      envelope: created.envelope,
      createdAt: new Date().toISOString(),
    };

    try {
      // add(), rather than put(), prevents a concurrent setup from replacing a key.
      await db.add('vaultMeta', metadata);
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'ConstraintError') {
        throw new Error('صندوق رمز‌شده هم‌زمان در این دستگاه ساخته شده است؛ صفحه را تازه‌سازی کنید.');
      }
      throw cause;
    }
    return created.key;
  });
}

/** Unlocks the persisted vault key into memory; the raw key is never stored. */
export async function unlockLocalVault(passphrase: string): Promise<CryptoKey> {
  const metadata = await withLocalDB((db) => db.get('vaultMeta', VAULT_METADATA_ID));
  assertMetadata(metadata);
  return unlockLocalVaultKey(passphrase, metadata.envelope);
}

/** Encrypts and persists a single record in the isolated vaultRecords store. */
export async function putLocalVaultRecord<T>(
  value: T,
  key: CryptoKey,
  context: LocalRecordContext,
): Promise<void> {
  const id = storageKey(context);
  const envelope = await encryptLocalRecord(value, key, context);
  const entry: LocalVaultStoredRecord = {
    id,
    store: context.store,
    recordId: context.id,
    envelope,
    updatedAt: new Date().toISOString(),
  };
  await withLocalDB(async (db) => { await db.put('vaultRecords', entry); });
}

/**
 * Encrypts every record before opening the write transaction, then commits the
 * complete batch atomically. A failed encryption writes none of the batch.
 */
export async function putLocalVaultRecordsAtomically(
  writes: LocalVaultRecordWrite[],
  key: CryptoKey,
): Promise<void> {
  if (!Array.isArray(writes) || writes.length === 0) return;

  const ids = writes.map(({ context }) => storageKey(context));
  if (new Set(ids).size !== ids.length) {
    throw new Error('در یک بسته ذخیره‌سازی، شناسه تکراری وجود دارد.');
  }

  const entries = await Promise.all(writes.map(async ({ context, value }, index): Promise<LocalVaultStoredRecord> => ({
    id: ids[index],
    store: context.store,
    recordId: context.id,
    envelope: await encryptLocalRecord(value, key, context),
    updatedAt: new Date().toISOString(),
  })));

  await withLocalDB(async (db) => {
    const tx = db.transaction('vaultRecords', 'readwrite');
    for (const entry of entries) tx.objectStore('vaultRecords').put(entry);
    await tx.done;
  });
}

/** Reads and authenticates one encrypted record. Returns null when it is absent. */
export async function getLocalVaultRecord<T>(
  key: CryptoKey,
  context: LocalRecordContext,
): Promise<T | null> {
  const entry = await withLocalDB((db) => db.get('vaultRecords', storageKey(context)));
  if (!entry) return null;
  if (entry.store !== context.store || entry.recordId !== context.id || !entry.envelope) {
    throw new Error('فراداده رکورد صندوق با شناسه درخواستی یکسان نیست.');
  }
  return decryptLocalRecord<T>(entry.envelope, key, context);
}

/** Lists encrypted envelopes only; this function never decrypts their contents. */
export async function listLocalVaultRecords(
  store: LocalRecordContext['store'],
): Promise<LocalVaultStoredRecord[]> {
  if (!['notebooks', 'pages', 'trash', 'formulas'].includes(store)) {
    throw new Error('مخزن صندوق رمز‌شده معتبر نیست.');
  }
  return withLocalDB(async (db) => (await db.getAllFromIndex('vaultRecords', 'by-store', store))
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)));
}

export async function deleteLocalVaultRecord(context: LocalRecordContext): Promise<void> {
  await withLocalDB(async (db) => { await db.delete('vaultRecords', storageKey(context)); });
}

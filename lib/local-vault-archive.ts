import { decryptLocalRecord, unlockLocalVaultKey, type LocalRecordContext } from './local-crypto';
import { getLocalDB, type LocalVaultMetadata, type LocalVaultStoredRecord } from './local-db';

const ARCHIVE_FORMAT = 'daap-encrypted-vault';
const ARCHIVE_VERSION = 1 as const;
const STORES: readonly LocalRecordContext['store'][] = ['notebooks', 'pages', 'trash', 'formulas'];

export type LocalVaultArchive = {
  format: typeof ARCHIVE_FORMAT;
  version: typeof ARCHIVE_VERSION;
  exportedAt: string;
  metadata: LocalVaultMetadata;
  records: LocalVaultStoredRecord[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function assertArchive(value: unknown): asserts value is LocalVaultArchive {
  if (!isRecord(value) || value.format !== ARCHIVE_FORMAT || value.version !== ARCHIVE_VERSION
    || typeof value.exportedAt !== 'string' || !isRecord(value.metadata)
    || !Array.isArray(value.records)) {
    throw new Error('ساختار فایل پشتیبان رمز‌شده داپ معتبر یا پشتیبانی‌شده نیست.');
  }
  const metadata = value.metadata as unknown as LocalVaultMetadata;
  if (metadata.id !== 'default' || metadata.version !== 1 || !metadata.envelope
    || metadata.envelope.version !== 1 || metadata.envelope.kdf !== 'PBKDF2-SHA-256'
    || metadata.envelope.cipher !== 'AES-256-GCM') {
    throw new Error('فراداده کلید در فایل پشتیبان معتبر نیست.');
  }
  if (metadata.primaryStorage !== undefined && (!isRecord(metadata.primaryStorage)
    || (metadata.primaryStorage.mode !== 'activating' && metadata.primaryStorage.mode !== 'encrypted-v1')
    || typeof metadata.primaryStorage.startedAt !== 'string'
    || (metadata.primaryStorage.activatedAt !== undefined && typeof metadata.primaryStorage.activatedAt !== 'string'))) {
    throw new Error('وضعیت ذخیره‌سازی اصلی در فایل پشتیبان معتبر نیست.');
  }
  const ids = new Set<string>();
  for (const entry of value.records) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.recordId !== 'string'
      || !STORES.includes(entry.store as LocalRecordContext['store'])
      || entry.id !== JSON.stringify([entry.store, entry.recordId])
      || !isRecord(entry.envelope) || entry.envelope.version !== 1
      || entry.envelope.cipher !== 'AES-256-GCM'
      || typeof entry.envelope.iv !== 'string' || typeof entry.envelope.ciphertext !== 'string'
      || typeof entry.updatedAt !== 'string') {
      throw new Error('یکی از رکوردهای فایل پشتیبان ساختار معتبر ندارد.');
    }
    if (ids.has(entry.id)) throw new Error('فایل پشتیبان دارای شناسه رکورد تکراری است.');
    ids.add(entry.id);
  }
}

/**
 * Exports only the encrypted vault envelope and ciphertext records.
 * The legacy notebook stores are neither read nor modified.
 */
export async function exportLocalVaultArchive(): Promise<LocalVaultArchive> {
  if (typeof window === 'undefined') throw new Error('تهیه نسخه پشتیبان فقط در مرورگر امکان‌پذیر است.');
  const db = await getLocalDB();
  try {
    const metadata = await db.get('vaultMeta', 'default');
    if (!metadata?.envelope) throw new Error('صندوق رمز‌شده این دستگاه هنوز ساخته نشده است.');
    const records = (await db.getAll('vaultRecords')).sort((a, b) => a.id.localeCompare(b.id));
    return {
      format: ARCHIVE_FORMAT,
      version: ARCHIVE_VERSION,
      exportedAt: new Date().toISOString(),
      metadata,
      records,
    };
  } finally {
    db.close();
  }
}

/**
 * Restores an encrypted archive onto a device with an empty vault.
 * Every record is authenticated before one atomic transaction writes anything.
 * Existing legacy notebook stores are deliberately left untouched.
 */
export async function importLocalVaultArchive(value: unknown, passphrase: string): Promise<{ records: number }> {
  if (typeof window === 'undefined') throw new Error('بازیابی نسخه پشتیبان فقط در مرورگر امکان‌پذیر است.');
  assertArchive(value);
  const key = await unlockLocalVaultKey(passphrase, value.metadata.envelope);

  for (const entry of value.records) {
    const context: LocalRecordContext = { store: entry.store, id: entry.recordId };
    await decryptLocalRecord(entry.envelope, key, context);
  }

  const db = await getLocalDB();
  try {
    if (await db.get('vaultMeta', 'default') || await db.count('vaultRecords') > 0) {
      throw new Error('برای جلوگیری از جایگزینی اطلاعات، بازیابی فقط روی دستگاهی با صندوق خالی مجاز است.');
    }
    const tx = db.transaction(['vaultMeta', 'vaultRecords'], 'readwrite');
    tx.objectStore('vaultMeta').add(value.metadata);
    for (const entry of value.records) tx.objectStore('vaultRecords').add(entry);
    await tx.done;
    return { records: value.records.length };
  } finally {
    db.close();
  }
}

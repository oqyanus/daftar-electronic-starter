/**
 * Cryptographic primitives for the DAAP local vault.
 *
 * This module is deliberately not wired into IndexedDB yet. It provides a
 * versioned, testable envelope format for the subsequent safe migration.
 * Never treat existing local records as encrypted until the storage adapter
 * and migration have been integrated and verified.
 */
export const LOCAL_VAULT_VERSION = 1 as const;
export const LOCAL_VAULT_KDF_ITERATIONS = 600_000;

const encoder = new TextEncoder();
const KEY_WRAP_AAD = encoder.encode('DAAP|local-vault-key|v1');

export type WrappedLocalVaultKey = {
  version: typeof LOCAL_VAULT_VERSION;
  kdf: 'PBKDF2-SHA-256';
  iterations: number;
  cipher: 'AES-256-GCM';
  salt: string;
  wrappingIv: string;
  wrappedKey: string;
};

export type EncryptedLocalRecord = {
  version: typeof LOCAL_VAULT_VERSION;
  cipher: 'AES-256-GCM';
  iv: string;
  ciphertext: string;
};

export type LocalRecordContext = {
  store: 'notebooks' | 'pages' | 'trash' | 'formulas';
  id: string;
};

function webCrypto(): Crypto {
  if (!globalThis.crypto?.subtle) {
    throw new Error('مرورگر یا محیط اجرا از Web Crypto پشتیبانی نمی‌کند.');
  }
  return globalThis.crypto;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function recordAad(context: LocalRecordContext): Uint8Array {
  if (!context.id || context.id.length > 512) throw new Error('شناسه رکورد برای رمزنگاری معتبر نیست.');
  return encoder.encode(`DAAP|local-record|v${LOCAL_VAULT_VERSION}|${context.store}|${context.id}`);
}

async function deriveWrappingKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  if (passphrase.length < 8) throw new Error('عبارت بازیابی باید دست‌کم ۸ نویسه داشته باشد.');
  if (!Number.isSafeInteger(iterations) || iterations < 310_000 || iterations > 2_000_000) {
    throw new Error('تنظیمات مشتق‌سازی کلید معتبر نیست.');
  }
  const crypto = webCrypto();
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: toArrayBuffer(salt), iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Creates a random data-encryption key and wraps it with a passphrase-derived key. */
export async function createLocalVaultKey(passphrase: string): Promise<{ key: CryptoKey; envelope: WrappedLocalVaultKey }> {
  const crypto = webCrypto();
  const rawDataKey = crypto.getRandomValues(new Uint8Array(32));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const wrappingIv = crypto.getRandomValues(new Uint8Array(12));
  try {
    const wrappingKey = await deriveWrappingKey(passphrase, salt, LOCAL_VAULT_KDF_ITERATIONS);
    const wrapped = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(wrappingIv), additionalData: toArrayBuffer(KEY_WRAP_AAD), tagLength: 128 },
      wrappingKey,
      rawDataKey,
    );
    const key = await crypto.subtle.importKey('raw', rawDataKey, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    return {
      key,
      envelope: {
        version: LOCAL_VAULT_VERSION,
        kdf: 'PBKDF2-SHA-256',
        iterations: LOCAL_VAULT_KDF_ITERATIONS,
        cipher: 'AES-256-GCM',
        salt: toBase64(salt),
        wrappingIv: toBase64(wrappingIv),
        wrappedKey: toBase64(new Uint8Array(wrapped)),
      },
    };
  } finally {
    rawDataKey.fill(0);
  }
}

/** Unlocks a previously wrapped data key. The returned CryptoKey is non-extractable. */
export async function unlockLocalVaultKey(passphrase: string, envelope: WrappedLocalVaultKey): Promise<CryptoKey> {
  if (!envelope || envelope.version !== LOCAL_VAULT_VERSION || envelope.kdf !== 'PBKDF2-SHA-256' || envelope.cipher !== 'AES-256-GCM') {
    throw new Error('ساختار کلید صندوق نیکی معتبر یا پشتیبانی‌شده نیست.');
  }
  try {
    const crypto = webCrypto();
    const salt = fromBase64(envelope.salt);
    const iv = fromBase64(envelope.wrappingIv);
    const wrapped = fromBase64(envelope.wrappedKey);
    if (salt.byteLength !== 16 || iv.byteLength !== 12 || wrapped.byteLength !== 48) throw new Error('invalid envelope');
    const wrappingKey = await deriveWrappingKey(passphrase, salt, envelope.iterations);
    const raw = new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(KEY_WRAP_AAD), tagLength: 128 },
      wrappingKey,
      toArrayBuffer(wrapped),
    ));
    try {
      if (raw.byteLength !== 32) throw new Error('invalid key size');
      return await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    } finally {
      raw.fill(0);
    }
  } catch {
    throw new Error('عبارت بازیابی نادرست است یا اطلاعات کلید آسیب دیده است.');
  }
}

/** Encrypts one JSON record using a fresh 96-bit nonce and record-bound AAD. */
export async function encryptLocalRecord<T>(
  value: T,
  key: CryptoKey,
  context: LocalRecordContext,
): Promise<EncryptedLocalRecord> {
  const crypto = webCrypto();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = encoder.encode(JSON.stringify(value));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(recordAad(context)), tagLength: 128 },
    key,
    plaintext,
  );
  return {
    version: LOCAL_VAULT_VERSION,
    cipher: 'AES-256-GCM',
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext)),
  };
}

/** Decrypts only when the same store and record ID are supplied. */
export async function decryptLocalRecord<T>(
  envelope: EncryptedLocalRecord,
  key: CryptoKey,
  context: LocalRecordContext,
): Promise<T> {
  if (!envelope || envelope.version !== LOCAL_VAULT_VERSION || envelope.cipher !== 'AES-256-GCM') {
    throw new Error('قالب رکورد رمزنگاری‌شده پشتیبانی نمی‌شود.');
  }
  try {
    const iv = fromBase64(envelope.iv);
    const ciphertext = fromBase64(envelope.ciphertext);
    if (iv.byteLength !== 12 || ciphertext.byteLength < 16) throw new Error('invalid envelope');
    const plaintext = await webCrypto().subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(recordAad(context)), tagLength: 128 },
      key,
      toArrayBuffer(ciphertext),
    );
    return JSON.parse(new TextDecoder().decode(plaintext)) as T;
  } catch {
    throw new Error('بازیابی رکورد ممکن نیست؛ کلید، شناسه یا محتوای رمزنگاری‌شده معتبر نیست.');
  }
}

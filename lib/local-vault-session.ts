/**
 * In-memory lifecycle for an unlocked local-vault key.
 * The key is never persisted here; callers activate it only after unlock.
 */
const LOCK_EVENT = 'daap:local-vault-locked';
let activeKey: CryptoKey | null = null;
let pageLifecycleInstalled = false;

function isUsableVaultKey(key: CryptoKey): boolean {
  return key.type === 'secret'
    && key.algorithm.name === 'AES-GCM'
    && key.extractable === false
    && key.usages.includes('encrypt')
    && key.usages.includes('decrypt');
}

export function lockLocalVaultSession(): boolean {
  const wasUnlocked = activeKey !== null;
  activeKey = null;
  if (wasUnlocked && typeof window !== 'undefined') {
    window.dispatchEvent(new Event(LOCK_EVENT));
  }
  return wasUnlocked;
}

function installPageLifecycleLock(): void {
  if (pageLifecycleInstalled || typeof window === 'undefined') return;
  window.addEventListener('pagehide', lockLocalVaultSession);
  pageLifecycleInstalled = true;
}

/** Activate only a non-extractable AES-GCM key returned by the vault unlock flow. */
export function activateLocalVaultSession(key: CryptoKey): void {
  if (!isUsableVaultKey(key)) {
    throw new Error('کلید صندوق برای فعال‌سازی نشست معتبر نیست.');
  }
  activeKey = key;
  installPageLifecycleLock();
}

/** Returns the in-memory key, or null while the vault is locked. */
export function getLocalVaultSessionKey(): CryptoKey | null {
  return activeKey;
}

export function isLocalVaultSessionUnlocked(): boolean {
  return activeKey !== null;
}

/** Subscribe to explicit lock and page-hide events. Returns an unsubscribe function. */
export function onLocalVaultSessionLocked(listener: EventListener): () => void {
  if (typeof listener !== 'function') throw new TypeError('تابع شنونده معتبر نیست.');
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(LOCK_EVENT, listener);
  return () => window.removeEventListener(LOCK_EVENT, listener);
}

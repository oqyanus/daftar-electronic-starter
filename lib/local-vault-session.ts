/**
 * In-memory lifecycle for an unlocked local-vault key.
 * The key is never persisted here; callers activate it only after unlock.
 * Same-origin tabs are notified when an unlocked session is locked.
 */
const LOCK_EVENT = 'daap:local-vault-locked';
const LOCK_SIGNAL_KEY = 'daap:local-vault-lock-signal-v1';
export const LOCAL_VAULT_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
let activeKey: CryptoKey | null = null;
let pageLifecycleInstalled = false;
let inactivityTimer: number | null = null;
let lockSignalSequence = 0;

function isUsableVaultKey(key: CryptoKey): boolean {
  return key.type === 'secret'
    && key.algorithm.name === 'AES-GCM'
    && key.extractable === false
    && key.usages.includes('encrypt')
    && key.usages.includes('decrypt');
}

function clearInactivityTimer(): void {
  if (inactivityTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(inactivityTimer);
  }
  inactivityTimer = null;
}

/** Best-effort same-origin notification; the signal contains no secret material. */
function signalOtherTabsToLock(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCK_SIGNAL_KEY, `${Date.now()}-${++lockSignalSequence}`);
  } catch {
    // The current tab must still lock if storage is unavailable or blocked.
  }
}

function handleCrossTabStorage(event: StorageEvent): void {
  if (event.key !== LOCK_SIGNAL_KEY || !event.newValue) return;
  const wasUnlocked = activeKey !== null;
  activeKey = null;
  clearInactivityTimer();
  if (wasUnlocked && typeof window !== 'undefined') {
    // Do not rebroadcast a lock received from another tab.
    window.dispatchEvent(new Event(LOCK_EVENT));
  }
}

function scheduleInactivityLock(): void {
  clearInactivityTimer();
  if (!activeKey || typeof window === 'undefined') return;
  inactivityTimer = window.setTimeout(() => {
    lockLocalVaultSession();
  }, LOCAL_VAULT_IDLE_TIMEOUT_MS);
}

function handleVisibilityChange(): void {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    lockLocalVaultSession();
  }
}

function handleActivity(): void {
  if (activeKey) scheduleInactivityLock();
}

export function lockLocalVaultSession(): boolean {
  const wasUnlocked = activeKey !== null;
  activeKey = null;
  clearInactivityTimer();
  if (wasUnlocked && typeof window !== 'undefined') {
    window.dispatchEvent(new Event(LOCK_EVENT));
    signalOtherTabsToLock();
  }
  return wasUnlocked;
}

function installPageLifecycleLock(): void {
  if (pageLifecycleInstalled || typeof window === 'undefined') return;
  window.addEventListener('pagehide', lockLocalVaultSession);
  window.addEventListener('pointerdown', handleActivity, { passive: true });
  window.addEventListener('keydown', handleActivity);
  window.addEventListener('touchstart', handleActivity, { passive: true });
  window.addEventListener('wheel', handleActivity, { passive: true });
  window.addEventListener('storage', handleCrossTabStorage);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }
  pageLifecycleInstalled = true;
}

/** Activate only a non-extractable AES-GCM key returned by the vault unlock flow. */
export function activateLocalVaultSession(key: CryptoKey): void {
  if (!isUsableVaultKey(key)) {
    throw new Error('کلید صندوق برای فعال‌سازی نشست معتبر نیست.');
  }
  activeKey = key;
  installPageLifecycleLock();
  scheduleInactivityLock();
}

/** Returns the in-memory key, or null while the vault is locked. */
export function getLocalVaultSessionKey(): CryptoKey | null {
  return activeKey;
}

export function isLocalVaultSessionUnlocked(): boolean {
  return activeKey !== null;
}

/** Subscribe to explicit lock, inactivity and page lifecycle events. */
export function onLocalVaultSessionLocked(listener: EventListener): () => void {
  if (typeof listener !== 'function') throw new TypeError('تابع شنونده معتبر نیست.');
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(LOCK_EVENT, listener);
  return () => window.removeEventListener(LOCK_EVENT, listener);
}

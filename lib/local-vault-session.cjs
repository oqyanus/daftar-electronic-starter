/**
 * In-memory lifecycle for an unlocked local-vault key.
 *
 * The key is intentionally never persisted by this module. Callers must
 * explicitly activate it after successful unlock and clear it on lock/logout.
 */
const LOCK_EVENT = 'daap:local-vault-locked';
let activeKey = null;
let pageLifecycleInstalled = false;

function isUsableVaultKey(key) {
  return Boolean(
    key
    && key.type === 'secret'
    && key.algorithm?.name === 'AES-GCM'
    && key.extractable === false
    && Array.isArray(key.usages)
    && key.usages.includes('encrypt')
    && key.usages.includes('decrypt')
  );
}

function lockLocalVaultSession() {
  const wasUnlocked = activeKey !== null;
  activeKey = null;
  if (wasUnlocked && typeof window !== 'undefined') {
    window.dispatchEvent(new Event(LOCK_EVENT));
  }
  return wasUnlocked;
}

function installPageLifecycleLock() {
  if (pageLifecycleInstalled || typeof window === 'undefined') return;
  window.addEventListener('pagehide', lockLocalVaultSession);
  pageLifecycleInstalled = true;
}

/** Activate only a non-extractable AES-GCM key returned by the vault unlock flow. */
function activateLocalVaultSession(key) {
  if (!isUsableVaultKey(key)) {
    throw new Error('کلید صندوق برای فعال‌سازی نشست معتبر نیست.');
  }
  activeKey = key;
  installPageLifecycleLock();
}

/** Returns the in-memory key, or null while the vault is locked. */
function getLocalVaultSessionKey() {
  return activeKey;
}

function isLocalVaultSessionUnlocked() {
  return activeKey !== null;
}

/** Subscribe to explicit lock and page-hide events. Returns an unsubscribe function. */
function onLocalVaultSessionLocked(listener) {
  if (typeof listener !== 'function') throw new TypeError('تابع شنونده معتبر نیست.');
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(LOCK_EVENT, listener);
  return () => window.removeEventListener(LOCK_EVENT, listener);
}

module.exports = {
  activateLocalVaultSession,
  getLocalVaultSessionKey,
  isLocalVaultSessionUnlocked,
  lockLocalVaultSession,
  onLocalVaultSessionLocked,
};

const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');

const {
  activateLocalVaultSession,
  getLocalVaultSessionKey,
  isLocalVaultSessionUnlocked,
  lockLocalVaultSession,
  onLocalVaultSessionLocked,
} = require('../.test-build/local-vault-session.js');

test('vault session accepts only a non-extractable AES-GCM secret key and clears it on lock', async () => {
  const key = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  assert.equal(isLocalVaultSessionUnlocked(), false);
  activateLocalVaultSession(key);
  assert.equal(isLocalVaultSessionUnlocked(), true);
  assert.equal(getLocalVaultSessionKey(), key);
  assert.equal(lockLocalVaultSession(), true);
  assert.equal(isLocalVaultSessionUnlocked(), false);
  assert.equal(getLocalVaultSessionKey(), null);
  assert.equal(lockLocalVaultSession(), false);
});

test('vault session rejects extractable or non-AES keys', async () => {
  const extractable = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const hmac = await webcrypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify']);
  assert.throws(() => activateLocalVaultSession(extractable), /کلید صندوق/);
  assert.throws(() => activateLocalVaultSession(hmac), /کلید صندوق/);
  assert.equal(isLocalVaultSessionUnlocked(), false);
});

test('vault session lock notifications can be subscribed and unsubscribed', async () => {
  const previousWindow = global.window;
  const listeners = new Map();
  global.window = {
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: (name, fn) => { if (listeners.get(name) === fn) listeners.delete(name); },
    dispatchEvent: (event) => { listeners.get(event.type)?.(event); },
  };
  try {
    const key = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    let notifications = 0;
    const unsubscribe = onLocalVaultSessionLocked(() => { notifications += 1; });
    activateLocalVaultSession(key);
    lockLocalVaultSession();
    assert.equal(notifications, 1);
    unsubscribe();
    activateLocalVaultSession(key);
    lockLocalVaultSession();
    assert.equal(notifications, 1);
  } finally {
    lockLocalVaultSession();
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
  }
});

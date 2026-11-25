const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const {
  activateLocalVaultSession,
  getLocalVaultSessionKey,
  isLocalVaultSessionUnlocked,
  lockLocalVaultSession,
  onLocalVaultSessionLocked,
  LOCAL_VAULT_IDLE_TIMEOUT_MS,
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

test('vault session locks on inactivity and when the document becomes hidden', async () => {
  const previousWindow = global.window;
  const previousDocument = global.document;
  const listeners = new Map();
  const timers = new Map();
  let nextTimerId = 1;
  let visibilityState = 'visible';
  const storageWrites = [];
  global.window = {
    localStorage: { setItem: (key, value) => storageWrites.push([key, value]) },
    addEventListener: (name, fn) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
    },
    removeEventListener: (name, fn) => listeners.get(name)?.delete(fn),
    dispatchEvent: (event) => {
      for (const listener of listeners.get(event.type) ?? []) listener(event);
    },
    setTimeout: (fn, delay) => {
      const id = nextTimerId++;
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
  };
  global.document = {
    get visibilityState() { return visibilityState; },
    addEventListener: (name, fn) => {
      if (!listeners.has('document:' + name)) listeners.set('document:' + name, new Set());
      listeners.get('document:' + name).add(fn);
    },
    removeEventListener: (name, fn) => listeners.get('document:' + name)?.delete(fn),
  };

  try {
    const key = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    let notifications = 0;
    const unsubscribe = onLocalVaultSessionLocked(() => { notifications += 1; });
    activateLocalVaultSession(key);

    const firstTimer = [...timers.entries()][0];
    assert.ok(firstTimer);
    assert.equal(firstTimer[1].delay, LOCAL_VAULT_IDLE_TIMEOUT_MS);

    // Any activity replaces the previous idle deadline.
    for (const listener of listeners.get('pointerdown') ?? []) listener(new Event('pointerdown'));
    assert.equal(timers.size, 1);
    const idleTimer = [...timers.values()][0];
    idleTimer.fn();
    assert.equal(isLocalVaultSessionUnlocked(), false);
    assert.equal(notifications, 1);
    assert.equal(timers.size, 0);
    assert.equal(storageWrites.length, 1);
    assert.equal(storageWrites[0][0], 'daap:local-vault-lock-signal-v1');

    // A lock signal from another same-origin tab clears this tab without rebroadcasting.
    activateLocalVaultSession(key);
    const crossTabStorageHandler = [...(listeners.get('storage') ?? [])][0];
    assert.equal(typeof crossTabStorageHandler, 'function');
    crossTabStorageHandler({ key: 'daap:local-vault-lock-signal-v1', newValue: 'remote-lock', type: 'storage' });
    assert.equal(isLocalVaultSessionUnlocked(), false);
    assert.equal(notifications, 2);
    assert.equal(storageWrites.length, 1);

    activateLocalVaultSession(key);
    visibilityState = 'hidden';
    for (const listener of listeners.get('document:visibilitychange') ?? []) listener(new Event('visibilitychange'));
    assert.equal(isLocalVaultSessionUnlocked(), false);
    assert.equal(notifications, 3);

    unsubscribe();
    activateLocalVaultSession(key);
    lockLocalVaultSession();
    assert.equal(notifications, 3);
  } finally {
    lockLocalVaultSession();
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
    if (previousDocument === undefined) delete global.document;
    else global.document = previousDocument;
  }
});


test('local account logout is broadcast to same-origin tabs without treating the signal as a token', () => {
  const auth = fs.readFileSync(path.join(__dirname, '../components/LocalAuthGate.tsx'), 'utf8');
  assert.match(auth, /AUTH_LOGOUT_SIGNAL_KEY/);
  assert.match(auth, /window\.addEventListener\('storage', handleStorage\)/);
  assert.match(auth, /event\.key === AUTH_LOGOUT_SIGNAL_KEY && event\.newValue/);
  assert.match(auth, /endSession\(false\)/);
  assert.match(auth, /lockLocalVaultSession\(\)/);
});

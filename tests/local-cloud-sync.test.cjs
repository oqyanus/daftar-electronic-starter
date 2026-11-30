const test = require('node:test');
const assert = require('node:assert/strict');
const { deleteDB } = require('idb');
require('fake-indexeddb/auto');
if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: require('node:crypto').webcrypto });
const DATABASE_NAME = 'daftar-electronic-local';
const { getLocalDB, saveNotebook, saveNotebookAndPages, listNotebooks } = require('../.test-build/local-db.js');
const { encryptLocalRecord } = require('../.test-build/local-crypto.js');
const { getLocalVaultSessionKey, lockLocalVaultSession } = require('../.test-build/local-vault-session.js');
const { enableEncryptedLocalVaultPrimaryStorage } = require('../.test-build/local-vault-migration.js');
const { enableLocalCloudSync, getLocalCloudSyncStatus, syncLocalCloudDocuments: syncLocalCloudDocumentsImpl, resolveLocalCloudSyncConflict, listLocalCloudSyncConflicts } = require('../.test-build/local-cloud-sync.js');

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}

async function syncLocalCloudDocuments(fetcher) {
  return syncLocalCloudDocumentsImpl(async (input, init = {}) => {
    if (String(input) === '/api/account/devices') {
      const identity = JSON.parse(init.body);
      assert.match(identity.deviceKey, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
      return jsonResponse({ message: 'دستگاه فعال است.', created: false });
    }
    const headers = new Headers(init.headers || {});
    assert.match(headers.get('X-DAAP-Device-Key') || '', /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    return fetcher(input, init);
  });
}

test('cloud sync queues ciphertext only, pushes, pulls remote documents and preserves conflicts', async () => {
  const previousWindow = global.window;
  const previousDocument = global.document;
  const listeners = new Map();
  let timerId = 1;
  const notebook = { id: 'sync-notebook-01', title: 'PRIVATE_NOTEBOOK_TITLE', subject: 'شخصی', color: '#123456', createdAt: '2026-11-25T10:00:00.000Z', updatedAt: '2026-11-25T10:00:00.000Z' };
  const page = { id: 'sync-page-01', notebookId: notebook.id, pageNumber: 1, title: 'PRIVATE_PAGE_TITLE', content: 'PRIVATE_PAGE_CONTENT_SHOULD_NEVER_REACH_OUTBOX', createdAt: '2026-11-25T10:00:00.000Z', updatedAt: '2026-11-25T10:00:00.000Z', syncState: 'local-only' };
  try {
    global.window = {
      addEventListener(name, listener) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(listener); },
      removeEventListener(name, listener) { listeners.get(name)?.delete(listener); },
      dispatchEvent(event) { for (const listener of listeners.get(event.type) ?? []) listener(event); return true; },
      setTimeout() { return timerId++; }, clearTimeout() {},
      localStorage: (() => {
        const values = new Map();
        return {
          getItem(key) { return values.has(key) ? values.get(key) : null; },
          setItem(key, value) { values.set(key, String(value)); },
          removeItem(key) { values.delete(key); },
        };
      })(),
    };
    global.document = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
    await deleteDB(DATABASE_NAME);
    const receipt = await enableEncryptedLocalVaultPrimaryStorage('cloud sync test passphrase');
    assert.equal(receipt.status, 'verified');
    await enableLocalCloudSync();
    await saveNotebookAndPages(notebook, [page]);

    let db = await getLocalDB();
    const queued = await db.getAll('cloudSyncOutbox');
    assert.equal(queued.length, 2);
    assert.ok(queued.every((entry) => entry.operation === 'upsert'));
    assert.equal(JSON.stringify(queued).includes(notebook.title), false);
    assert.equal(JSON.stringify(queued).includes(page.content), false);
    assert.ok(queued.every((entry) => JSON.parse(entry.encryptedPayload).cipher === 'AES-256-GCM'));
    db.close();

    const pushedBodies = [];
    const initialFetcher = async (_input, init = {}) => {
      if (init.method === 'PUT') {
        pushedBodies.push(JSON.parse(init.body));
        return jsonResponse({ serverUpdatedAt: '2026-11-25 12:00:00.000001+00' });
      }
      return jsonResponse({ items: [], nextCursor: null, checkpointCursor: null });
    };
    const firstResult = await syncLocalCloudDocuments(initialFetcher);
    assert.equal(firstResult.pushed, 2);
    assert.equal(firstResult.queued, 0);
    assert.equal(pushedBodies.length, 2);
    assert.ok(pushedBodies.every((body) => body.encryptionVersion === 1 && body.schemaVersion === 1));
    assert.ok(pushedBodies.every((body) => !body.encryptedPayload.includes(page.content)));
    assert.equal((await getLocalCloudSyncStatus()).queued, 0);

    const key = getLocalVaultSessionKey();
    assert.ok(key);
    const remoteNotebook = { id: 'remote-notebook-01', title: 'REMOTE_NOTEBOOK_TITLE', subject: 'از دستگاه دیگر', color: '#654321', createdAt: '2026-11-25T12:10:00.000Z', updatedAt: '2026-11-25T12:10:00.000Z' };
    const remoteEnvelope = await encryptLocalRecord(remoteNotebook, key, { store: 'notebooks', id: remoteNotebook.id });
    const remoteDocument = { clientDocumentId: `notebooks:${remoteNotebook.id}`, encryptedPayload: JSON.stringify(remoteEnvelope), encryptionVersion: 1, schemaVersion: 1, clientUpdatedAt: remoteNotebook.updatedAt, serverUpdatedAt: '2026-11-25 12:10:00.000001+00', deletedAt: null };
    const pullFetcher = async (_input, init = {}) => {
      assert.notEqual(init.method, 'PUT');
      return jsonResponse({ items: [remoteDocument], nextCursor: null, checkpointCursor: 'checkpoint-remote-1' });
    };
    const pulledResult = await syncLocalCloudDocuments(pullFetcher);
    assert.equal(pulledResult.pulled, 1);
    assert.equal(pulledResult.queued, 0);
    assert.equal((await listNotebooks()).some((item) => item.id === remoteNotebook.id && item.title === remoteNotebook.title), true);
    assert.equal((await getLocalCloudSyncStatus()).cursor, 'checkpoint-remote-1');

    const localUpdatedNotebook = { ...notebook, title: 'LOCAL_NEWER_TITLE', updatedAt: '2026-11-25T12:20:00.000Z' };
    await saveNotebook(localUpdatedNotebook);
    assert.equal((await getLocalCloudSyncStatus()).queued, 1);
    const remoteUpdatedNotebook = { ...notebook, title: 'REMOTE_NEWER_TITLE', updatedAt: '2026-11-25T12:21:00.000Z' };
    const remoteUpdatedEnvelope = await encryptLocalRecord(remoteUpdatedNotebook, key, { store: 'notebooks', id: remoteUpdatedNotebook.id });
    const newerRemoteDocument = { ...remoteDocument, clientDocumentId: `notebooks:${notebook.id}`, encryptedPayload: JSON.stringify(remoteUpdatedEnvelope), clientUpdatedAt: remoteUpdatedNotebook.updatedAt, serverUpdatedAt: '2026-11-25 12:21:00.000001+00' };
    const conflictFetcher = async (_input, init = {}) => {
      assert.notEqual(init.method, 'PUT');
      return jsonResponse({ items: [newerRemoteDocument], nextCursor: null, checkpointCursor: 'checkpoint-remote-2' });
    };
    const conflictResult = await syncLocalCloudDocuments(conflictFetcher);
    assert.equal(conflictResult.conflicts, 1);
    assert.equal(conflictResult.queued, 1);
    assert.equal((await getLocalCloudSyncStatus()).conflicts, 1);
    assert.equal((await listNotebooks()).find((item) => item.id === notebook.id).title, 'LOCAL_NEWER_TITLE');
    const conflictItems = await listLocalCloudSyncConflicts();
    assert.equal(conflictItems.some((item) => item.clientDocumentId === `notebooks:${notebook.id}`), true);

    // Choose the local copy: it remains encrypted and is queued against the
    // exact server version that caused the conflict.
    await resolveLocalCloudSyncConflict(`notebooks:${notebook.id}`, 'keep-local');
    assert.equal((await getLocalCloudSyncStatus()).conflicts, 0);
    assert.equal((await getLocalCloudSyncStatus()).queued, 1);
    db = await getLocalDB();
    const keptLocalQueue = await db.get('cloudSyncOutbox', `notebooks:${notebook.id}`);
    assert.equal(keptLocalQueue.baseServerUpdatedAt, newerRemoteDocument.serverUpdatedAt);
    assert.equal(keptLocalQueue.operation, 'upsert');
    db.close();
    db = undefined;

    const resolvedPush = await syncLocalCloudDocuments(async (_input, init = {}) => {
      if (init.method === 'PUT') return jsonResponse({ serverUpdatedAt: '2026-11-25 12:25:00.000001+00' });
      return jsonResponse({ items: [], nextCursor: null, checkpointCursor: 'checkpoint-after-resolution' });
    });
    assert.equal(resolvedPush.pushed, 1);
    assert.equal(resolvedPush.queued, 0);
    assert.equal((await listNotebooks()).find((item) => item.id === notebook.id).title, 'LOCAL_NEWER_TITLE');

    // A later conflict can explicitly accept the remote encrypted snapshot.
    const localAgain = { ...notebook, title: 'LOCAL_BEFORE_REMOTE_ACCEPT', updatedAt: '2026-11-25T12:35:00.000Z' };
    await saveNotebook(localAgain);
    const remoteAgain = { ...notebook, title: 'REMOTE_ACCEPTED_TITLE', updatedAt: '2026-11-25T12:36:00.000Z' };
    const remoteAgainEnvelope = await encryptLocalRecord(remoteAgain, key, { store: 'notebooks', id: remoteAgain.id });
    const remoteAgainDocument = { ...newerRemoteDocument, encryptedPayload: JSON.stringify(remoteAgainEnvelope), clientUpdatedAt: remoteAgain.updatedAt, serverUpdatedAt: '2026-11-25 12:36:00.000001+00' };
    const secondConflict = await syncLocalCloudDocuments(async (_input, init = {}) => {
      assert.notEqual(init.method, 'PUT');
      return jsonResponse({ items: [remoteAgainDocument], nextCursor: null, checkpointCursor: 'checkpoint-before-remote-accept' });
    });
    assert.equal(secondConflict.conflicts, 1);
    await resolveLocalCloudSyncConflict(`notebooks:${notebook.id}`, 'use-remote');
    assert.equal((await getLocalCloudSyncStatus()).conflicts, 0);
    assert.equal((await getLocalCloudSyncStatus()).queued, 0);
    assert.equal((await listNotebooks()).find((item) => item.id === notebook.id).title, 'REMOTE_ACCEPTED_TITLE');

    // If the server changes after the initial pull but before our PUT, the 409
    // path must immediately re-pull and persist the remote version as a conflict.
    const racedNotebook = { ...notebook, id: 'sync-race-notebook-02', title: 'LOCAL_RACE_TITLE', updatedAt: '2026-11-25T12:30:00.000Z' };
    await saveNotebook(racedNotebook);
    const racedRemote = { ...racedNotebook, title: 'REMOTE_RACE_TITLE', updatedAt: '2026-11-25T12:31:00.000Z' };
    const racedEnvelope = await encryptLocalRecord(racedRemote, key, { store: 'notebooks', id: racedNotebook.id });
    const racedDocument = { ...newerRemoteDocument, clientDocumentId: `notebooks:${racedNotebook.id}`, encryptedPayload: JSON.stringify(racedEnvelope), clientUpdatedAt: racedRemote.updatedAt, serverUpdatedAt: '2026-11-25 12:31:00.000001+00' };
    let racePulls = 0;
    const raceFetcher = async (_input, init = {}) => {
      if (init.method === 'PUT') return jsonResponse({ error: 'CLOUD_DOCUMENT_VERSION_CONFLICT' }, 409);
      racePulls += 1;
      if (racePulls === 1) return jsonResponse({ items: [], nextCursor: null, checkpointCursor: 'checkpoint-before-race' });
      return jsonResponse({ items: [racedDocument], nextCursor: null, checkpointCursor: 'checkpoint-after-race' });
    };
    const racedResult = await syncLocalCloudDocuments(raceFetcher);
    assert.equal(racePulls, 2);
    assert.equal(racedResult.conflicts, 1);
    db = await getLocalDB();
    assert.ok(await db.get('cloudSyncConflicts', `notebooks:${racedNotebook.id}`));
    db.close();
    db = undefined;

    db = await getLocalDB();
    const resolvedConflict = await db.get('cloudSyncConflicts', `notebooks:${notebook.id}`);
    assert.equal(resolvedConflict, undefined);
    const conflict = await db.get('cloudSyncConflicts', `notebooks:${racedNotebook.id}`);
    assert.ok(conflict);
    assert.equal(conflict.remoteEncryptedPayload.includes('REMOTE_RACE_TITLE'), false);
    db.close();
    db = undefined;
  } finally {
    lockLocalVaultSession();
    // Several public local-db read helpers intentionally keep their IndexedDB
    // connection open for the browser session. The test worker owns this DB,
    // so do not await deleteDB() here (it would wait for those connections).
    if (previousWindow === undefined) delete global.window; else global.window = previousWindow;
    if (previousDocument === undefined) delete global.document; else global.document = previousDocument;
  }
});

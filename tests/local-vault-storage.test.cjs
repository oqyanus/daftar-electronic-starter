const test = require('node:test');
const assert = require('node:assert/strict');
const { openDB, deleteDB } = require('idb');
require('fake-indexeddb/auto');

const DATABASE_NAME = 'daftar-electronic-local';

const {
  getLocalDB,
} = require('../.test-build/local-db.js');
const {
  createLocalVault,
  deleteLocalVaultRecord,
  getLocalVaultRecord,
  hasLocalVault,
  listLocalVaultRecords,
  putLocalVaultRecord,
  putLocalVaultRecordsAtomically,
  unlockLocalVault,
} = require('../.test-build/local-vault-storage.js');

test('IndexedDB v3 upgrade preserves every legacy store and adds isolated encrypted storage', async () => {
  const previousWindow = global.window;
  global.window = globalThis;
  let legacyDb;
  let currentDb;

  const notebook = {
    id: 'legacy-notebook-1',
    title: 'دفتر قدیمی',
    subject: 'یادداشت‌ها',
    color: '#123456',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-02T00:00:00.000Z',
  };
  const page = {
    id: 'legacy-page-1',
    notebookId: notebook.id,
    pageNumber: 1,
    title: 'صفحه قدیمی',
    content: 'محتوای قدیمی باید حفظ شود',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-02T00:00:00.000Z',
    syncState: 'local-only',
  };
  const trash = {
    id: 'legacy-trash-1',
    kind: 'page',
    title: page.title,
    deletedAt: '2026-11-03T00:00:00.000Z',
    payload: page,
  };
  const formula = {
    id: 'legacy-formula-1',
    title: 'فرمول قدیمی',
    domain: 'ریاضی',
    expression: 'x + 1',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-02T00:00:00.000Z',
  };

  try {
    await deleteDB(DATABASE_NAME);
    legacyDb = await openDB(DATABASE_NAME, 3, {
      upgrade(db) {
        const notebooks = db.createObjectStore('notebooks', { keyPath: 'id' });
        notebooks.createIndex('by-updated', 'updatedAt');
        const pages = db.createObjectStore('pages', { keyPath: 'id' });
        pages.createIndex('by-notebook', 'notebookId');
        pages.createIndex('by-updated', 'updatedAt');
        const trashStore = db.createObjectStore('trash', { keyPath: 'id' });
        trashStore.createIndex('by-deleted', 'deletedAt');
        const formulas = db.createObjectStore('formulas', { keyPath: 'id' });
        formulas.createIndex('by-updated', 'updatedAt');
        formulas.createIndex('by-domain', 'domain');
      },
    });

    await legacyDb.put('notebooks', notebook);
    await legacyDb.put('pages', page);
    await legacyDb.put('trash', trash);
    await legacyDb.put('formulas', formula);
    legacyDb.close();
    legacyDb = undefined;

    currentDb = await getLocalDB();
    assert.equal(currentDb.version, 5);
    for (const store of ['notebooks', 'pages', 'trash', 'formulas', 'vaultMeta', 'vaultRecords']) {
      assert.equal(currentDb.objectStoreNames.contains(store), true, `missing object store: ${store}`);
    }

    assert.deepEqual(await currentDb.get('notebooks', notebook.id), notebook);
    assert.deepEqual(await currentDb.get('pages', page.id), page);
    assert.deepEqual(await currentDb.get('trash', trash.id), trash);
    assert.deepEqual(await currentDb.get('formulas', formula.id), formula);
    assert.equal(await hasLocalVault(), false);
    assert.equal(await currentDb.count('vaultRecords'), 0);

    const key = await createLocalVault('correct horse battery');
    assert.equal(await hasLocalVault(), true);
    await assert.rejects(() => createLocalVault('another safe passphrase'), /قبلاً ساخته شده/);

    const privatePage = {
      id: 'private-page-1',
      notebookId: notebook.id,
      pageNumber: 2,
      title: 'صفحه محرمانه',
      content: 'این متن باید فقط در ciphertext ذخیره شود',
      inkStrokes: [{ id: 'stroke-1', color: '#112233', width: 2, points: [{ x: 10, y: 20 }] }],
      images: [{ id: 'image-1', name: 'private.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,AA==' }],
      createdAt: '2026-11-04T00:00:00.000Z',
      updatedAt: '2026-11-04T00:00:00.000Z',
      syncState: 'local-only',
    };
    await putLocalVaultRecord(privatePage, key, { store: 'pages', id: privatePage.id });

    const encryptedEntry = await currentDb.get('vaultRecords', JSON.stringify(['pages', privatePage.id]));
    assert.ok(encryptedEntry);
    assert.equal(JSON.stringify(encryptedEntry).includes(privatePage.content), false);
    assert.equal(JSON.stringify(encryptedEntry).includes('private.png'), false);
    assert.deepEqual(await getLocalVaultRecord(key, { store: 'pages', id: privatePage.id }), privatePage);
    assert.equal((await listLocalVaultRecords('pages')).length, 1);

    const reopenedKey = await unlockLocalVault('correct horse battery');
    assert.deepEqual(await getLocalVaultRecord(reopenedKey, { store: 'pages', id: privatePage.id }), privatePage);
    await assert.rejects(() => unlockLocalVault('incorrect passphrase'), /عبارت بازیابی نادرست است/);

    await putLocalVaultRecordsAtomically([
      { context: { store: 'notebooks', id: 'private-notebook-1' }, value: { id: 'private-notebook-1', title: 'دفتر رمز‌شده' } },
      { context: { store: 'formulas', id: 'private-formula-1' }, value: { id: 'private-formula-1', expression: 'a + b' } },
    ], key);
    assert.equal(await currentDb.count('vaultRecords'), 3);
    await assert.rejects(
      () => putLocalVaultRecordsAtomically([
        { context: { store: 'pages', id: 'duplicate-record' }, value: { value: 1 } },
        { context: { store: 'pages', id: 'duplicate-record' }, value: { value: 2 } },
      ], key),
      /شناسه تکراری/,
    );
    assert.equal(await currentDb.count('vaultRecords'), 3);

    await deleteLocalVaultRecord({ store: 'pages', id: privatePage.id });
    assert.equal(await getLocalVaultRecord(key, { store: 'pages', id: privatePage.id }), null);

    // Existing plaintext data remains present and unchanged after vault operations.
    assert.deepEqual(await currentDb.get('notebooks', notebook.id), notebook);
    assert.deepEqual(await currentDb.get('pages', page.id), page);
    assert.deepEqual(await currentDb.get('trash', trash.id), trash);
    assert.deepEqual(await currentDb.get('formulas', formula.id), formula);
  } finally {
    currentDb?.close();
    legacyDb?.close();
    await deleteDB(DATABASE_NAME);
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
  }
});

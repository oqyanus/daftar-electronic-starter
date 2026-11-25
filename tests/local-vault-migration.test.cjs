const test = require('node:test');
const assert = require('node:assert/strict');
const { deleteDB } = require('idb');
require('fake-indexeddb/auto');

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: require('node:crypto').webcrypto });
}

const DATABASE_NAME = 'daftar-electronic-local';
const { getLocalDB } = require('../.test-build/local-db.js');
const {
  copyLegacyStoresToEncryptedVault,
  getLocalVaultCopyStatus,
} = require('../.test-build/local-vault-migration.js');
const {
  getLocalVaultRecord,
  unlockLocalVault,
} = require('../.test-build/local-vault-storage.js');

test('legacy local records are copied, encrypted, verified, and never deleted or rewritten', async () => {
  const previousWindow = global.window;
  global.window = globalThis;
  let db;

  const notebook = {
    id: 'migration-notebook-1',
    title: 'دفتر قدیمی',
    subject: 'یادداشت‌ها',
    color: '#123456',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-02T00:00:00.000Z',
    lastPageId: 'migration-page-1',
  };
  const page = {
    id: 'migration-page-1',
    notebookId: notebook.id,
    pageNumber: 1,
    title: 'صفحهٔ قدیمی',
    content: 'این متن باید در نسخهٔ رمز‌شده آشکار نباشد.',
    richHtml: '<p>یادداشت آزمایشی</p>',
    inkStrokes: [{ id: 'stroke-1', color: '#112233', width: 2, points: [{ x: 10, y: 20, t: 0 }] }],
    images: [{ id: 'image-1', name: 'private.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,AA==' }],
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-02T00:00:00.000Z',
  };
  const trash = {
    id: 'migration-trash-1',
    kind: 'page',
    title: page.title,
    deletedAt: '2026-11-03T00:00:00.000Z',
    payload: page,
  };
  const formula = {
    id: 'migration-formula-1',
    title: 'فرمول آزمایشی',
    domain: 'ریاضی',
    expression: 'x + 1',
    description: 'توضیح آزمایشی',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-02T00:00:00.000Z',
  };

  try {
    await deleteDB(DATABASE_NAME);
    db = await getLocalDB();
    assert.deepEqual(await getLocalVaultCopyStatus(), { configured: false, receipt: null, primaryMode: 'legacy' });
    await db.put('notebooks', notebook);
    await db.put('pages', page);
    await db.put('trash', trash);
    await db.put('formulas', formula);
    db.close();
    db = undefined;

    const progressEvents = [];
    const receipt = await copyLegacyStoresToEncryptedVault('correct horse battery', 1, (progress) => progressEvents.push(progress));
    assert.equal(receipt.status, 'verified');
    assert.ok(progressEvents.some((progress) => progress.phase === 'copying'));
    assert.ok(progressEvents.some((progress) => progress.phase === 'verifying'));
    assert.equal(progressEvents.at(-1).completed, 4);
    assert.equal(progressEvents.at(-1).total, 4);
    const copyStatus = await getLocalVaultCopyStatus();
    assert.equal(copyStatus.configured, true);
    assert.equal(copyStatus.receipt.status, 'verified');
    assert.deepEqual(receipt.recordCounts, { notebooks: 1, pages: 1, trash: 1, formulas: 1 });
    assert.equal(receipt.sourceDatabaseVersion, 4);
    assert.ok(receipt.completedAt);

    db = await getLocalDB();
    assert.equal(db.version, 5, 'encrypted migration must use the current IndexedDB schema without another upgrade');
    assert.deepEqual(await db.get('notebooks', notebook.id), notebook);
    assert.deepEqual(await db.get('pages', page.id), page);
    assert.deepEqual(await db.get('trash', trash.id), trash);
    assert.deepEqual(await db.get('formulas', formula.id), formula);
    assert.equal(await db.count('vaultRecords'), 4);

    const encryptedPage = await db.get('vaultRecords', JSON.stringify(['pages', page.id]));
    assert.ok(encryptedPage);
    assert.equal(JSON.stringify(encryptedPage).includes(page.content), false);
    assert.equal(JSON.stringify(encryptedPage).includes('private.png'), false);

    const key = await unlockLocalVault('correct horse battery');
    assert.deepEqual(await getLocalVaultRecord(key, { store: 'notebooks', id: notebook.id }), notebook);
    assert.deepEqual(await getLocalVaultRecord(key, { store: 'pages', id: page.id }), page);
    assert.deepEqual(await getLocalVaultRecord(key, { store: 'trash', id: trash.id }), trash);
    assert.deepEqual(await getLocalVaultRecord(key, { store: 'formulas', id: formula.id }), formula);

    // Re-running the copy with the same passphrase is idempotent and refreshes
    // the encrypted snapshot without creating duplicate records.
    const repeated = await copyLegacyStoresToEncryptedVault('correct horse battery', 2);
    assert.equal(repeated.status, 'verified');
    assert.deepEqual(repeated.recordCounts, receipt.recordCounts);
    assert.equal(await db.count('vaultRecords'), 4);

    await assert.rejects(
      () => copyLegacyStoresToEncryptedVault('incorrect horse battery', 1),
      /عبارت بازیابی نادرست است/,
    );
    assert.deepEqual(await db.get('pages', page.id), page, 'wrong passphrase must not alter the original page');
  } finally {
    db?.close();
    await deleteDB(DATABASE_NAME);
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
  }
});

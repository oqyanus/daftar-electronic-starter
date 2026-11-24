const test = require('node:test');
const assert = require('node:assert/strict');
const { deleteDB } = require('idb');
require('fake-indexeddb/auto');

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: require('node:crypto').webcrypto });
}

const DATABASE_NAME = 'daftar-electronic-local';
const {
  getLocalDB,
  listNotebooks,
  listPages,
  savePage,
  saveNotebookAndPages,
  trashPage,
  listTrash,
  restoreTrash,
  trashNotebook,
  permanentlyDeleteTrash,
  listFormulas,
  saveFormula,
  deleteFormula,
  exportLocalDocument,
  importLocalDocument,
} = require('../.test-build/local-db.js');
const {
  enableEncryptedLocalVaultPrimaryStorage,
  getLocalVaultCopyStatus,
  copyLegacyStoresToEncryptedVault,
} = require('../.test-build/local-vault-migration.js');
const {
  unlockLocalVault,
} = require('../.test-build/local-vault-storage.js');
const {
  activateLocalVaultSession,
  lockLocalVaultSession,
  isLocalVaultSessionUnlocked,
} = require('../.test-build/local-vault-session.js');

test('encrypted primary mode routes all notebook CRUD through ciphertext and locks reads when session is locked', async () => {
  const previousWindow = global.window;
  const previousDocument = global.document;
  const listeners = new Map();
  let nextTimerId = 1;
  global.window = {
    addEventListener: (name, fn) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
    },
    removeEventListener: (name, fn) => listeners.get(name)?.delete(fn),
    dispatchEvent: (event) => {
      for (const listener of listeners.get(event.type) ?? []) listener(event);
    },
    setTimeout: () => nextTimerId++,
    clearTimeout: () => {},
  };
  global.document = {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  let db;

  const notebook = {
    id: 'primary-notebook-1',
    title: 'دفتر اولیه',
    subject: 'یادداشت‌ها',
    color: '#123456',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-02T00:00:00.000Z',
  };
  const page = {
    id: 'primary-page-1',
    notebookId: notebook.id,
    pageNumber: 1,
    title: 'صفحه اولیه',
    content: 'متن اولیه باید در منبع قدیمی باقی بماند.',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-02T00:00:00.000Z',
    syncState: 'local-only',
  };
  const formula = {
    id: 'primary-formula-1',
    title: 'فرمول اولیه',
    domain: 'ریاضی',
    expression: 'x + 1',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-02T00:00:00.000Z',
  };

  try {
    await deleteDB(DATABASE_NAME);
    db = await getLocalDB();
    await db.put('notebooks', notebook);
    await db.put('pages', page);
    await db.put('formulas', formula);
    db.close();
    db = undefined;

    const receipt = await enableEncryptedLocalVaultPrimaryStorage('correct horse battery');
    assert.equal(receipt.status, 'verified');
    assert.equal(isLocalVaultSessionUnlocked(), true);
    assert.deepEqual(receipt.recordCounts, { notebooks: 1, pages: 1, trash: 0, formulas: 1 });

    const modeStatus = await getLocalVaultCopyStatus();
    assert.equal(modeStatus.primaryMode, 'encrypted-v1');
    assert.equal(modeStatus.receipt.status, 'verified');

    assert.deepEqual(await listNotebooks(), [notebook]);
    assert.deepEqual(await listPages(notebook.id), [page]);
    assert.deepEqual(await listFormulas(), [formula]);

    const updatedPage = {
      ...page,
      content: 'متن جدید فقط در مخزن رمز‌شده نوشته می‌شود.',
      updatedAt: '2026-11-05T00:00:00.000Z',
    };
    await savePage(updatedPage);
    assert.deepEqual(await listPages(notebook.id), [updatedPage]);

    const extraNotebook = {
      id: 'primary-notebook-2',
      title: 'دفتر دوم',
      subject: 'آزمون',
      color: '#654321',
      createdAt: '2026-11-03T00:00:00.000Z',
      updatedAt: '2026-11-03T00:00:00.000Z',
    };
    const extraPage = {
      id: 'primary-page-2',
      notebookId: extraNotebook.id,
      pageNumber: 1,
      title: 'صفحه دوم',
      content: 'صفحه دوم رمز‌شده',
      createdAt: '2026-11-03T00:00:00.000Z',
      updatedAt: '2026-11-03T00:00:00.000Z',
      syncState: 'local-only',
    };
    await saveNotebookAndPages(extraNotebook, [extraPage]);
    assert.equal((await listNotebooks()).length, 2);
    assert.deepEqual(await listPages(extraNotebook.id), [extraPage]);

    await trashPage(updatedPage.id);
    assert.deepEqual(await listPages(notebook.id), []);
    let trash = await listTrash();
    const pageTrash = trash.find((item) => item.kind === 'page' && item.payload.id === updatedPage.id);
    assert.ok(pageTrash);
    await restoreTrash(pageTrash.id);
    assert.equal((await listPages(notebook.id))[0].content, updatedPage.content);

    await trashNotebook(extraNotebook.id);
    assert.equal((await listNotebooks()).some((item) => item.id === extraNotebook.id), false);
    trash = await listTrash();
    const notebookTrash = trash.find((item) => item.kind === 'notebook' && item.payload.notebook.id === extraNotebook.id);
    assert.ok(notebookTrash);
    await restoreTrash(notebookTrash.id);
    assert.equal((await listNotebooks()).some((item) => item.id === extraNotebook.id), true);

    const extraFormula = {
      id: 'primary-formula-2',
      title: 'فرمول دوم',
      domain: 'مالی',
      expression: 'a * b',
      createdAt: '2026-11-04T00:00:00.000Z',
      updatedAt: '2026-11-04T00:00:00.000Z',
    };
    await saveFormula(extraFormula);
    assert.equal((await listFormulas()).length, 2);
    await deleteFormula(extraFormula.id);
    assert.equal((await listFormulas()).some((item) => item.id === extraFormula.id), false);

    const exported = await exportLocalDocument();
    assert.equal(exported.notebooks.length, 2);
    assert.equal(exported.pages.length, 2);
    assert.equal(exported.formulas.length, 1);

    const importedNotebook = {
      id: 'primary-import-notebook',
      title: 'دفتر واردشده',
      subject: 'پشتیبان',
      color: '#abcdef',
      createdAt: '2026-11-06T00:00:00.000Z',
      updatedAt: '2026-11-06T00:00:00.000Z',
    };
    const importedPage = {
      id: 'primary-import-page',
      notebookId: importedNotebook.id,
      pageNumber: 1,
      title: 'صفحه واردشده',
      content: 'از پشتیبان JSON',
      createdAt: '2026-11-06T00:00:00.000Z',
      updatedAt: '2026-11-06T00:00:00.000Z',
      syncState: 'local-only',
    };
    await importLocalDocument({
      format: 'daftar-electronic-backup',
      version: 4,
      exportedAt: new Date().toISOString(),
      notebooks: [importedNotebook],
      pages: [importedPage],
      formulas: [],
    });
    assert.deepEqual(await listPages(importedNotebook.id), [importedPage]);

    db = await getLocalDB();
    assert.deepEqual(await db.get('notebooks', notebook.id), notebook, 'legacy notebook snapshot must remain unchanged');
    assert.deepEqual(await db.get('pages', page.id), page, 'legacy page snapshot must remain unchanged');
    const encryptedRecord = await db.get('vaultRecords', JSON.stringify(['pages', page.id]));
    assert.ok(encryptedRecord);
    assert.equal(JSON.stringify(encryptedRecord).includes(page.content), false, 'ciphertext record must not contain legacy plaintext');
    assert.equal(JSON.stringify(encryptedRecord).includes(updatedPage.content), false, 'ciphertext record must not contain updated plaintext');
    db.close();
    db = undefined;

    lockLocalVaultSession();
    assert.equal(isLocalVaultSessionUnlocked(), false);
    await assert.rejects(() => listNotebooks(), /صندوق رمز‌شده قفل است/);

    const key = await unlockLocalVault('correct horse battery');
    activateLocalVaultSession(key);
    assert.equal(isLocalVaultSessionUnlocked(), true);
    assert.equal((await listPages(notebook.id))[0].content, updatedPage.content);

    await assert.rejects(
      () => copyLegacyStoresToEncryptedVault('correct horse battery'),
      /منبع اصلی/,
      'a stale plaintext snapshot must never overwrite encrypted primary data',
    );
    const pageTrashToDelete = (await listTrash()).find((item) => item.kind === 'page' && item.payload.id === updatedPage.id);
    if (pageTrashToDelete) {
      await permanentlyDeleteTrash(pageTrashToDelete.id);
      assert.equal((await listTrash()).some((item) => item.id === pageTrashToDelete.id), false);
    }
  } finally {
    db?.close();
    lockLocalVaultSession();
    await deleteDB(DATABASE_NAME);
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
    if (previousDocument === undefined) delete global.document;
    else global.document = previousDocument;
  }
});

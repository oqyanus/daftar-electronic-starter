const test = require('node:test');
const assert = require('node:assert/strict');
const { deleteDB } = require('idb');
require('fake-indexeddb/auto');

const DATABASE_NAME = 'daftar-electronic-local';
const { getLocalDB } = require('../.test-build/local-db.js');
const {
  createLocalVault,
  getLocalVaultRecord,
  putLocalVaultRecord,
  unlockLocalVault,
} = require('../.test-build/local-vault-storage.js');
const {
  exportLocalVaultArchive,
  importLocalVaultArchive,
} = require('../.test-build/local-vault-archive.js');

test('encrypted archive restores ciphertext atomically on an empty device without touching legacy stores', async () => {
  const previousWindow = global.window;
  global.window = globalThis;
  const passphrase = 'portable recovery phrase 2026';
  const page = {
    id: 'archive-page-1',
    notebookId: 'archive-notebook-1',
    title: 'صفحه محرمانه',
    content: 'این متن فقط باید رمز‌شده منتقل شود',
    inkStrokes: [{ id: 's1', color: '#112233', width: 2, points: [{ x: 2, y: 3 }] }],
  };

  try {
    await deleteDB(DATABASE_NAME);
    const key = await createLocalVault(passphrase);
    await putLocalVaultRecord(page, key, { store: 'pages', id: page.id });
    const archive = await exportLocalVaultArchive();

    assert.equal(archive.format, 'daap-encrypted-vault');
    assert.equal(archive.version, 1);
    assert.equal(archive.records.length, 1);
    assert.equal(JSON.stringify(archive).includes(page.content), false);

    await deleteDB(DATABASE_NAME);
    await assert.rejects(
      () => importLocalVaultArchive(archive, 'incorrect recovery phrase'),
      /عبارت بازیابی نادرست است/,
    );

    const restored = await importLocalVaultArchive(archive, passphrase);
    assert.deepEqual(restored, { records: 1 });

    const restoredKey = await unlockLocalVault(passphrase);
    assert.deepEqual(await getLocalVaultRecord(restoredKey, { store: 'pages', id: page.id }), page);

    const db = await getLocalDB();
    try {
      assert.equal(await db.count('notebooks'), 0);
      assert.equal(await db.count('pages'), 0);
      assert.equal(await db.count('trash'), 0);
      assert.equal(await db.count('formulas'), 0);
      assert.equal(await db.count('vaultRecords'), 1);
    } finally {
      db.close();
    }

    await assert.rejects(
      () => importLocalVaultArchive(archive, passphrase),
      /صندوق خالی/,
    );
  } finally {
    await deleteDB(DATABASE_NAME);
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
  }
});

test('encrypted archive rejects tampered ciphertext before writing any vault data', async () => {
  const previousWindow = global.window;
  global.window = globalThis;
  try {
    await deleteDB(DATABASE_NAME);
    const key = await createLocalVault('another recovery phrase');
    await putLocalVaultRecord({ id: 'tamper-1', content: 'secret' }, key, { store: 'pages', id: 'tamper-1' });
    const archive = await exportLocalVaultArchive();
    archive.records[0].envelope.ciphertext = archive.records[0].envelope.ciphertext.slice(0, -4) + 'AAAA';

    await deleteDB(DATABASE_NAME);
    await assert.rejects(
      () => importLocalVaultArchive(archive, 'another recovery phrase'),
      /بازیابی رکورد ممکن نیست/,
    );
    const db = await getLocalDB();
    try {
      assert.equal(await db.count('vaultRecords'), 0);
      assert.equal(await db.get('vaultMeta', 'default'), undefined);
    } finally {
      db.close();
    }
  } finally {
    await deleteDB(DATABASE_NAME);
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
  }
});

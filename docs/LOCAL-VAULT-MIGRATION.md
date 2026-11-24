# Non-destructive local vault copy

## Purpose

This milestone adds a verified encrypted copy of existing local records. It is a preparation step for a later storage-adapter integration; it does **not** turn on encryption for the active notebook app.

## Source data

The existing IndexedDB stores remain the source of truth:

- `notebooks`
- `pages`
- `trash`
- `formulas`

The copy process does not delete, rewrite, rename, or migrate these stores. It does not change the IndexedDB database version (currently 4).

## Copy and verification

`copyLegacyStoresToEncryptedVault(passphrase, batchSize?)`:

1. Creates a device-local vault key if none exists, or unlocks the existing vault using the supplied passphrase.
2. Reads legacy records in bounded batches and writes encrypted envelopes to the isolated `vaultRecords` store.
3. Decrypts every written envelope and compares it with the source record.
4. Fingerprints the source records again after the copy. If a record was added, removed, or changed while the copy was running, the receipt remains `in-progress` and no verified result is returned.
5. Writes a `verified` receipt to `vaultMeta` only after all checks pass.

The default batch size is 20 and the accepted range is 1–100. Each batch is committed atomically. A failed or interrupted run leaves original records intact; it can be repeated with the same passphrase.

## Operational guardrails

- Run only while the notebook app is idle and no other tab is editing local records.
- Never reuse the local sign-in password automatically as the vault passphrase. The existing local sign-in is an access gate, not a content-encryption key.
- A wrong passphrase fails before the source stores are touched.
- Existing encrypted records not represented in the legacy stores are not deleted.
- The notebook library exposes an explicit «نسخه رمز‌شده» action. It asks for a separate recovery phrase, flushes the currently open page before starting, and shows copy/verification progress.
- If a first attempt is interrupted after the wrapped key has been saved, the same recovery phrase is required to resume. The UI refreshes the stored migration status after an error.

## What a verified receipt means

A `verified` receipt means the encrypted copies of the records observed in the legacy stores were decrypted and matched the source snapshot at the end of the copy. It does **not** mean:

- the notebook app now reads from or writes to the encrypted vault;
- plaintext has been removed (it has deliberately been retained);
- local backup/recovery, key rotation, or cross-device recovery is complete;
- cloud synchronization or end-to-end encryption is active.

Before encrypted storage becomes the app's primary storage, a later milestone must implement and test a vault-aware storage adapter, explicit opt-in and recovery UX, backup/restore drills, and safe handling of edits made during or after migration.

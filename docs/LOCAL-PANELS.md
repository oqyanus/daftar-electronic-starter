# DAAP local account and admin panels

## Development preview

When \`DAAP_DEV_PANEL_PASSWORD\` and \`DAAP_DEV_PANEL_SECRET\` enable the development-only gate, \`/account\` and \`/admin\` display \`InteractiveLocalPanel\`. The same component provides separate user and administrator workspaces.

The preview stores its test records under the localStorage key \`daap-local-panel-demo-v1\`. It is intentionally separate from the notebook IndexedDB database \`daftar-electronic-local\`. Clearing or changing preview records does not clear, migrate, or rewrite notebooks.

## Available local workflows

- User: edit the demo profile, request an enabled plan, view the request result, request an organization, inspect device/storage/security status.
- Administrator: add demo users, change their demo roles/status, create and enable/disable plans, review demo subscription requests, create and manage demo organizations, edit non-secret demo settings, and view the activity log.
- User and administrator views share the same local demo data, so a user plan or organization request can be reviewed from the admin view in the same browser.

## Explicitly unavailable in the preview

The preview does not create real accounts, send invitations or OTPs, connect PostgreSQL, process payments, upload documents, synchronize notebooks, revoke real devices, or alter real account roles. Payment and cloud synchronization remain visibly disabled until their providers and server-side flows are configured and tested.

## Production-backed panels

Outside the development-only gate, \`/account\` and \`/admin\` continue to use the PostgreSQL/Better Auth-backed pages, their guarded API routes, and audit records. Those functions require \`DATABASE_URL\`, a strong Better Auth secret, the DAAP SQL migration, verified email/SMS delivery configuration, and a separately configured payment provider before any corresponding service can operate.

Do not use the local preview's sample users, plans, requests, or settings as production data.

-- Safe, additive migration. Existing accounts are not forced to change their password.
ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;

INSERT INTO daap_schema_migrations (id)
VALUES ('0002_force_password_change')
ON CONFLICT (id) DO NOTHING;

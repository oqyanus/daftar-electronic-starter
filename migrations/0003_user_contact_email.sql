-- Separate optional contact email from the synthetic/internal login email.
ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS contact_email text;

CREATE UNIQUE INDEX IF NOT EXISTS user_contact_email_uq
  ON "user" (contact_email)
  WHERE contact_email IS NOT NULL;

INSERT INTO daap_schema_migrations (id)
VALUES ('0003_user_contact_email')
ON CONFLICT (id) DO NOTHING;

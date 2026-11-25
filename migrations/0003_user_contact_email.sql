-- Separate optional contact email from the synthetic/internal login email.
ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS contact_email text;

INSERT INTO daap_schema_migrations (id)
VALUES ('0003_user_contact_email')
ON CONFLICT (id) DO NOTHING;

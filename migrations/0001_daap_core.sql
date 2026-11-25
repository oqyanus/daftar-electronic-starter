-- DAAP core schema v1. Run only after DATABASE_URL points to the intended PostgreSQL database.
-- Monetary amounts are stored as decimal strings/numeric values with their currency code.
-- Notebook payloads in cloud_documents must be client-encrypted ciphertext only.

CREATE TABLE IF NOT EXISTS "user" (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  email_verified boolean NOT NULL DEFAULT false,
  image text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  phone_number text UNIQUE,
  phone_number_verified boolean NOT NULL DEFAULT false,
  role text NOT NULL DEFAULT 'user',
  banned boolean NOT NULL DEFAULT false,
  ban_reason text,
  ban_expires timestamptz
);

CREATE TABLE IF NOT EXISTS "session" (
  id text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  token text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  ip_address text,
  user_agent text,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  impersonated_by text
);
CREATE INDEX IF NOT EXISTS session_user_id_idx ON "session"(user_id);

CREATE TABLE IF NOT EXISTS "account" (
  id text PRIMARY KEY,
  account_id text NOT NULL,
  provider_id text NOT NULL,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  scope text,
  password text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS account_user_id_idx ON "account"(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS account_provider_account_uq ON "account"(provider_id, account_id);

CREATE TABLE IF NOT EXISTS "verification" (
  id text PRIMARY KEY,
  identifier text NOT NULL,
  value text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS verification_identifier_idx ON "verification"(identifier);

CREATE TABLE IF NOT EXISTS organizations (
  id text PRIMARY KEY,
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  owner_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS organization_memberships (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member',
  status text NOT NULL DEFAULT 'active',
  invited_by text REFERENCES "user"(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organization_memberships_org_user_uq UNIQUE (organization_id, user_id)
);
CREATE INDEX IF NOT EXISTS organization_memberships_user_idx ON organization_memberships(user_id);

CREATE TABLE IF NOT EXISTS currencies (
  code text PRIMARY KEY,
  name text NOT NULL,
  symbol text NOT NULL,
  kind text NOT NULL DEFAULT 'fiat',
  decimal_places integer NOT NULL DEFAULT 0 CHECK (decimal_places BETWEEN 0 AND 12),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS currency_exchange_rates (
  id text PRIMARY KEY,
  base_currency_code text NOT NULL REFERENCES currencies(code) ON DELETE RESTRICT,
  quote_currency_code text NOT NULL REFERENCES currencies(code) ON DELETE RESTRICT,
  rate numeric(24,10) NOT NULL CHECK (rate > 0),
  source text NOT NULL DEFAULT 'admin',
  valid_at timestamptz NOT NULL DEFAULT now(),
  enabled boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS currency_exchange_rates_pair_idx ON currency_exchange_rates(base_currency_code, quote_currency_code);

CREATE TABLE IF NOT EXISTS payment_providers (
  id text PRIMARY KEY,
  code text NOT NULL UNIQUE,
  title text NOT NULL,
  market text NOT NULL,
  provider_type text NOT NULL,
  supported_currencies jsonb NOT NULL DEFAULT '[]'::jsonb,
  network text,
  enabled boolean NOT NULL DEFAULT false,
  public_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS subscription_plans (
  id text PRIMARY KEY,
  code text NOT NULL UNIQUE,
  tier text NOT NULL,
  title text NOT NULL,
  duration_months integer,
  duration_days integer,
  trial_days integer NOT NULL DEFAULT 0,
  features jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_negotiable boolean NOT NULL DEFAULT false,
  enabled boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS plan_prices (
  id text PRIMARY KEY,
  plan_id text NOT NULL REFERENCES subscription_plans(id) ON DELETE CASCADE,
  currency_code text NOT NULL REFERENCES currencies(code) ON DELETE RESTRICT,
  amount numeric(20,6) NOT NULL CHECK (amount >= 0),
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT plan_prices_plan_currency_uq UNIQUE (plan_id, currency_code)
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  plan_id text NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending',
  currency_code text NOT NULL REFERENCES currencies(code) ON DELETE RESTRICT,
  amount numeric(20,6) NOT NULL CHECK (amount >= 0),
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS subscriptions_user_idx ON subscriptions(user_id);
CREATE INDEX IF NOT EXISTS subscriptions_status_idx ON subscriptions(status);

CREATE TABLE IF NOT EXISTS payment_transactions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  subscription_id text REFERENCES subscriptions(id) ON DELETE SET NULL,
  provider text NOT NULL,
  currency_code text NOT NULL REFERENCES currencies(code) ON DELETE RESTRICT,
  amount numeric(20,6) NOT NULL CHECK (amount >= 0),
  status text NOT NULL DEFAULT 'pending',
  idempotency_key text NOT NULL UNIQUE,
  provider_reference text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_transactions_user_idx ON payment_transactions(user_id);
CREATE INDEX IF NOT EXISTS payment_transactions_status_idx ON payment_transactions(status);

CREATE TABLE IF NOT EXISTS user_devices (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  device_key text NOT NULL,
  device_name text,
  platform text NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_devices_user_key_uq UNIQUE (user_id, device_key)
);
CREATE INDEX IF NOT EXISTS user_devices_user_idx ON user_devices(user_id);

CREATE TABLE IF NOT EXISTS cloud_documents (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  client_document_id text NOT NULL,
  encrypted_payload text NOT NULL,
  encryption_version integer NOT NULL DEFAULT 1,
  schema_version integer NOT NULL DEFAULT 1,
  client_updated_at timestamptz NOT NULL,
  server_updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT cloud_documents_user_client_uq UNIQUE (user_id, client_document_id)
);
CREATE INDEX IF NOT EXISTS cloud_documents_user_idx ON cloud_documents(user_id);
CREATE INDEX IF NOT EXISTS cloud_documents_user_sync_idx ON cloud_documents(user_id, server_updated_at, id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id text PRIMARY KEY,
  actor_user_id text REFERENCES "user"(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity_type text,
  entity_id text,
  ip_address text,
  user_agent text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_actor_idx ON audit_logs(actor_user_id);
CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs(created_at);

CREATE TABLE IF NOT EXISTS bulk_import_jobs (
  id text PRIMARY KEY,
  created_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  file_name text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  total_rows integer NOT NULL DEFAULT 0,
  created_count integer NOT NULL DEFAULT 0,
  skipped_count integer NOT NULL DEFAULT 0,
  failed_count integer NOT NULL DEFAULT 0,
  report jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS system_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by text REFERENCES "user"(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS daap_schema_migrations (
  id text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO currencies (code, name, symbol, kind, decimal_places) VALUES
  ('IRR', 'ریال ایران', 'ریال', 'fiat', 0),
  ('IRT', 'تومان', 'تومان', 'fiat', 0),
  ('USD', 'US Dollar', '$', 'fiat', 2),
  ('EUR', 'Euro', '€', 'fiat', 2),
  ('GBP', 'Pound Sterling', '£', 'fiat', 2),
  ('AED', 'UAE Dirham', 'د.إ', 'fiat', 2),
  ('TRY', 'Turkish Lira', '₺', 'fiat', 2),
  ('CAD', 'Canadian Dollar', 'C$', 'fiat', 2),
  ('AUD', 'Australian Dollar', 'A$', 'fiat', 2),
  ('USDT', 'Tether USD', 'USDT', 'crypto', 6)
ON CONFLICT (code) DO NOTHING;

INSERT INTO subscription_plans (id, code, tier, title, duration_months, duration_days, trial_days, features, is_negotiable, sort_order)
VALUES
  ('plan-free-5d', 'free-5d', 'free', 'رایگان · ۵ روز', NULL, 5, 5, '["امکانات کامل شخصی در دوره آزمایشی"]'::jsonb, false, 1),
  ('plan-personal-1m', 'personal-1m', 'personal', 'شخصی · ۱ ماهه', 1, NULL, 0, '["امکانات کامل شخصی"]'::jsonb, false, 10),
  ('plan-personal-3m', 'personal-3m', 'personal', 'شخصی · ۳ ماهه', 3, NULL, 0, '["امکانات کامل شخصی"]'::jsonb, false, 11),
  ('plan-personal-6m', 'personal-6m', 'personal', 'شخصی · ۶ ماهه', 6, NULL, 0, '["امکانات کامل شخصی"]'::jsonb, false, 12),
  ('plan-personal-9m', 'personal-9m', 'personal', 'شخصی · ۹ ماهه', 9, NULL, 0, '["امکانات کامل شخصی"]'::jsonb, false, 13),
  ('plan-personal-12m', 'personal-12m', 'personal', 'شخصی · یک‌ساله', 12, NULL, 0, '["امکانات کامل شخصی"]'::jsonb, false, 14),
  ('plan-pro-1m', 'professional-1m', 'professional', 'حرفه‌ای · ۱ ماهه', 1, NULL, 0, '["فضای ابری و امکانات پیشرفته"]'::jsonb, false, 20),
  ('plan-pro-3m', 'professional-3m', 'professional', 'حرفه‌ای · ۳ ماهه', 3, NULL, 0, '["فضای ابری و امکانات پیشرفته"]'::jsonb, false, 21),
  ('plan-pro-6m', 'professional-6m', 'professional', 'حرفه‌ای · ۶ ماهه', 6, NULL, 0, '["فضای ابری و امکانات پیشرفته"]'::jsonb, false, 22),
  ('plan-pro-9m', 'professional-9m', 'professional', 'حرفه‌ای · ۹ ماهه', 9, NULL, 0, '["فضای ابری و امکانات پیشرفته"]'::jsonb, false, 23),
  ('plan-pro-12m', 'professional-12m', 'professional', 'حرفه‌ای · یک‌ساله', 12, NULL, 0, '["فضای ابری و امکانات پیشرفته"]'::jsonb, false, 24),
  ('plan-org-1m', 'organization-1m', 'organization', 'سازمانی · ۱ ماهه', 1, NULL, 0, '["چند کاربر و مدیریت سازمان"]'::jsonb, true, 30),
  ('plan-org-3m', 'organization-3m', 'organization', 'سازمانی · ۳ ماهه', 3, NULL, 0, '["چند کاربر و مدیریت سازمان"]'::jsonb, true, 31),
  ('plan-org-6m', 'organization-6m', 'organization', 'سازمانی · ۶ ماهه', 6, NULL, 0, '["چند کاربر و مدیریت سازمان"]'::jsonb, true, 32),
  ('plan-org-9m', 'organization-9m', 'organization', 'سازمانی · ۹ ماهه', 9, NULL, 0, '["چند کاربر و مدیریت سازمان"]'::jsonb, true, 33),
  ('plan-org-12m', 'organization-12m', 'organization', 'سازمانی · یک‌ساله', 12, NULL, 0, '["چند کاربر و مدیریت سازمان"]'::jsonb, true, 34)
ON CONFLICT (code) DO NOTHING;

INSERT INTO plan_prices (id, plan_id, currency_code, amount, enabled)
VALUES
  ('price-free-irr', 'plan-free-5d', 'IRR', 0, true),
  ('price-personal-1m-irr', 'plan-personal-1m', 'IRR', 1000000, true),
  ('price-personal-3m-irr', 'plan-personal-3m', 'IRR', 2800000, true),
  ('price-personal-6m-irr', 'plan-personal-6m', 'IRR', 5400000, true),
  ('price-personal-9m-irr', 'plan-personal-9m', 'IRR', 8000000, true),
  ('price-personal-12m-irr', 'plan-personal-12m', 'IRR', 10000000, true),
  ('price-pro-1m-irr', 'plan-pro-1m', 'IRR', 2000000, true),
  ('price-pro-3m-irr', 'plan-pro-3m', 'IRR', 5600000, true),
  ('price-pro-6m-irr', 'plan-pro-6m', 'IRR', 10800000, true),
  ('price-pro-9m-irr', 'plan-pro-9m', 'IRR', 16000000, true),
  ('price-pro-12m-irr', 'plan-pro-12m', 'IRR', 20000000, true)
ON CONFLICT (plan_id, currency_code) DO NOTHING;

INSERT INTO system_settings (key, value)
VALUES
  ('domestic_display_currency', '"IRR"'::jsonb),
  ('default_trial_days', '5'::jsonb),
  ('cloud_sync_enabled', 'false'::jsonb),
  ('bulk_user_import_enabled', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO daap_schema_migrations (id) VALUES ('0001_daap_core') ON CONFLICT (id) DO NOTHING;

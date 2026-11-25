import {
  pgTable,
  text,
  boolean,
  timestamp,
  integer,
  numeric,
  jsonb,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// Better Auth core tables. Property names intentionally match Better Auth;
// physical PostgreSQL columns use snake_case.
export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  contactEmail: text('contact_email'),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  phoneNumber: text('phone_number').unique(),
  phoneNumberVerified: boolean('phone_number_verified').notNull().default(false),
  role: text('role').notNull().default('user'),
  banned: boolean('banned').notNull().default(false),
  banReason: text('ban_reason'),
  banExpires: timestamp('ban_expires', { withTimezone: true }),
  mustChangePassword: boolean('must_change_password').notNull().default(false),
}, (table) => ({
  contactEmailUnique: uniqueIndex('user_contact_email_uq').on(table.contactEmail),
}));

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  token: text('token').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  impersonatedBy: text('impersonated_by'),
}, (table) => ({ userIdx: index('session_user_id_idx').on(table.userId) }));

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({ userIdx: index('account_user_id_idx').on(table.userId), providerAccountUnique: uniqueIndex('account_provider_account_uq').on(table.providerId, table.accountId) }));

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({ identifierIdx: index('verification_identifier_idx').on(table.identifier) }));

// DAAP business tables.
export const organizations = pgTable('organizations', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  ownerUserId: text('owner_user_id').notNull().references(() => user.id, { onDelete: 'restrict' }),
  status: text('status').notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const organizationMemberships = pgTable('organization_memberships', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  role: text('role').notNull().default('member'),
  status: text('status').notNull().default('active'),
  invitedBy: text('invited_by').references(() => user.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  orgUserUnique: uniqueIndex('organization_memberships_org_user_uq').on(table.organizationId, table.userId),
  userIdx: index('organization_memberships_user_idx').on(table.userId),
}));

export const currencies = pgTable('currencies', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  symbol: text('symbol').notNull(),
  kind: text('kind').notNull().default('fiat'),
  decimalPlaces: integer('decimal_places').notNull().default(0),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const currencyExchangeRates = pgTable('currency_exchange_rates', {
  id: text('id').primaryKey(),
  baseCurrencyCode: text('base_currency_code').notNull().references(() => currencies.code, { onDelete: 'restrict' }),
  quoteCurrencyCode: text('quote_currency_code').notNull().references(() => currencies.code, { onDelete: 'restrict' }),
  rate: numeric('rate', { precision: 24, scale: 10 }).notNull(),
  source: text('source').notNull().default('admin'),
  validAt: timestamp('valid_at', { withTimezone: true }).notNull().defaultNow(),
  enabled: boolean('enabled').notNull().default(true),
}, (table) => ({ pairIdx: index('currency_exchange_rates_pair_idx').on(table.baseCurrencyCode, table.quoteCurrencyCode) }));

export const paymentProviders = pgTable('payment_providers', {
  id: text('id').primaryKey(),
  code: text('code').notNull().unique(),
  title: text('title').notNull(),
  market: text('market').notNull(),
  providerType: text('provider_type').notNull(),
  supportedCurrencies: jsonb('supported_currencies').$type<string[]>().notNull().default([]),
  network: text('network'),
  enabled: boolean('enabled').notNull().default(false),
  publicConfig: jsonb('public_config').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const subscriptionPlans = pgTable('subscription_plans', {
  id: text('id').primaryKey(),
  code: text('code').notNull().unique(),
  tier: text('tier').notNull(),
  title: text('title').notNull(),
  durationMonths: integer('duration_months'),
  durationDays: integer('duration_days'),
  trialDays: integer('trial_days').notNull().default(0),
  features: jsonb('features').$type<string[]>().notNull().default([]),
  isNegotiable: boolean('is_negotiable').notNull().default(false),
  enabled: boolean('enabled').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const planPrices = pgTable('plan_prices', {
  id: text('id').primaryKey(),
  planId: text('plan_id').notNull().references(() => subscriptionPlans.id, { onDelete: 'cascade' }),
  currencyCode: text('currency_code').notNull().references(() => currencies.code, { onDelete: 'restrict' }),
  amount: numeric('amount', { precision: 20, scale: 6 }).notNull(),
  enabled: boolean('enabled').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({ planCurrencyUnique: uniqueIndex('plan_prices_plan_currency_uq').on(table.planId, table.currencyCode) }));

export const subscriptions = pgTable('subscriptions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'restrict' }),
  planId: text('plan_id').notNull().references(() => subscriptionPlans.id, { onDelete: 'restrict' }),
  status: text('status').notNull().default('pending'),
  currencyCode: text('currency_code').notNull().references(() => currencies.code, { onDelete: 'restrict' }),
  amount: numeric('amount', { precision: 20, scale: 6 }).notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({ userIdx: index('subscriptions_user_idx').on(table.userId), statusIdx: index('subscriptions_status_idx').on(table.status) }));

export const paymentTransactions = pgTable('payment_transactions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'restrict' }),
  subscriptionId: text('subscription_id').references(() => subscriptions.id, { onDelete: 'set null' }),
  provider: text('provider').notNull(),
  currencyCode: text('currency_code').notNull().references(() => currencies.code, { onDelete: 'restrict' }),
  amount: numeric('amount', { precision: 20, scale: 6 }).notNull(),
  status: text('status').notNull().default('pending'),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  providerReference: text('provider_reference'),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({ userIdx: index('payment_transactions_user_idx').on(table.userId), statusIdx: index('payment_transactions_status_idx').on(table.status) }));

export const userDevices = pgTable('user_devices', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  deviceKey: text('device_key').notNull(),
  deviceName: text('device_name'),
  platform: text('platform').notNull(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({ userDeviceUnique: uniqueIndex('user_devices_user_key_uq').on(table.userId, table.deviceKey), userIdx: index('user_devices_user_idx').on(table.userId) }));

// Cloud documents are ciphertext-only. The server must not receive plaintext notebook content.
export const cloudDocuments = pgTable('cloud_documents', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  clientDocumentId: text('client_document_id').notNull(),
  encryptedPayload: text('encrypted_payload').notNull(),
  encryptionVersion: integer('encryption_version').notNull().default(1),
  schemaVersion: integer('schema_version').notNull().default(1),
  clientUpdatedAt: timestamp('client_updated_at', { withTimezone: true }).notNull(),
  serverUpdatedAt: timestamp('server_updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (table) => ({ userClientUnique: uniqueIndex('cloud_documents_user_client_uq').on(table.userId, table.clientDocumentId), userIdx: index('cloud_documents_user_idx').on(table.userId), syncIdx: index('cloud_documents_user_sync_idx').on(table.userId, table.serverUpdatedAt, table.id) }));

export const auditLogs = pgTable('audit_logs', {
  id: text('id').primaryKey(),
  actorUserId: text('actor_user_id').references(() => user.id, { onDelete: 'set null' }),
  action: text('action').notNull(),
  entityType: text('entity_type'),
  entityId: text('entity_id'),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({ actorIdx: index('audit_logs_actor_idx').on(table.actorUserId), createdIdx: index('audit_logs_created_idx').on(table.createdAt) }));

export const bulkImportJobs = pgTable('bulk_import_jobs', {
  id: text('id').primaryKey(),
  createdBy: text('created_by').notNull().references(() => user.id, { onDelete: 'restrict' }),
  fileName: text('file_name').notNull(),
  status: text('status').notNull().default('queued'),
  totalRows: integer('total_rows').notNull().default(0),
  createdCount: integer('created_count').notNull().default(0),
  skippedCount: integer('skipped_count').notNull().default(0),
  failedCount: integer('failed_count').notNull().default(0),
  report: jsonb('report').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const systemSettings = pgTable('system_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<unknown>().notNull(),
  updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const authSchema = { user, session, account, verification };
export const schema = {
  user, session, account, verification,
  organizations, organizationMemberships, currencies, currencyExchangeRates, paymentProviders, subscriptionPlans, planPrices,
  subscriptions, paymentTransactions, userDevices, cloudDocuments, auditLogs,
  bulkImportJobs, systemSettings,
};

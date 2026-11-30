import { and, count, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { getDb } from './db';
import {
  auditLogs, bulkImportJobs, cloudDocuments, currencies, currencyExchangeRates, organizationMemberships,
  organizations, paymentProviders, paymentTransactions, planPrices, subscriptionPlans,
  subscriptions, systemSettings, user, userDevices,
} from './schema';

export async function getAccountPanelData(userId: string) {
  const db = getDb();
  const [subs, payments, devices, memberships, docs, plans, prices, sandboxSetting, sandboxProviderRows, freeTrialRows] = await Promise.all([
    db.select({ id: subscriptions.id, status: subscriptions.status, amount: subscriptions.amount, currencyCode: subscriptions.currencyCode, startsAt: subscriptions.startsAt, endsAt: subscriptions.endsAt, createdAt: subscriptions.createdAt, planTitle: subscriptionPlans.title, planTier: subscriptionPlans.tier })
      .from(subscriptions).leftJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id)).where(eq(subscriptions.userId, userId)).orderBy(desc(subscriptions.createdAt)).limit(20),
    db.select({ id: paymentTransactions.id, provider: paymentTransactions.provider, amount: paymentTransactions.amount, currencyCode: paymentTransactions.currencyCode, status: paymentTransactions.status, providerReference: paymentTransactions.providerReference, createdAt: paymentTransactions.createdAt })
      .from(paymentTransactions).where(eq(paymentTransactions.userId, userId)).orderBy(desc(paymentTransactions.createdAt)).limit(20),
    db.select({ id: userDevices.id, deviceKey: userDevices.deviceKey, deviceName: userDevices.deviceName, platform: userDevices.platform, lastSeenAt: userDevices.lastSeenAt, createdAt: userDevices.createdAt, revokedAt: userDevices.revokedAt })
      .from(userDevices).where(eq(userDevices.userId, userId)).orderBy(desc(userDevices.lastSeenAt)).limit(30),
    db.select({ id: organizationMemberships.id, organizationName: organizations.name, organizationStatus: organizations.status, role: organizationMemberships.role, status: organizationMemberships.status, createdAt: organizationMemberships.createdAt })
      .from(organizationMemberships).innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id)).where(eq(organizationMemberships.userId, userId)).orderBy(desc(organizationMemberships.createdAt)).limit(20),
    db.select({ documents: count(), bytes: sql<number>`coalesce(sum(octet_length(${cloudDocuments.encryptedPayload})), 0)` })
      .from(cloudDocuments).where(and(eq(cloudDocuments.userId, userId), isNull(cloudDocuments.deletedAt))),
    db.select({ id: subscriptionPlans.id, code: subscriptionPlans.code, tier: subscriptionPlans.tier, title: subscriptionPlans.title, durationMonths: subscriptionPlans.durationMonths, durationDays: subscriptionPlans.durationDays, trialDays: subscriptionPlans.trialDays, features: subscriptionPlans.features, isNegotiable: subscriptionPlans.isNegotiable })
      .from(subscriptionPlans).where(eq(subscriptionPlans.enabled, true)).orderBy(subscriptionPlans.sortOrder).limit(50),
    db.select({ id: planPrices.id, planId: planPrices.planId, currencyCode: planPrices.currencyCode, amount: planPrices.amount })
      .from(planPrices).innerJoin(currencies, eq(planPrices.currencyCode, currencies.code))
      .where(and(eq(planPrices.enabled, true), eq(currencies.enabled, true))).limit(100),
    db.select({ value: systemSettings.value }).from(systemSettings)
      .where(eq(systemSettings.key, 'sandbox_payments_enabled')).limit(1),
    db.select({
      id: paymentProviders.id,
      code: paymentProviders.code,
      title: paymentProviders.title,
      supportedCurrencies: paymentProviders.supportedCurrencies,
    }).from(paymentProviders)
      .where(and(eq(paymentProviders.enabled, true), eq(paymentProviders.providerType, 'sandbox')))
      .orderBy(paymentProviders.title).limit(20),
    db.select({ id: subscriptions.id }).from(subscriptions)
      .innerJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id))
      .where(and(eq(subscriptions.userId, userId), eq(subscriptionPlans.tier, 'free'), isNotNull(subscriptions.startsAt)))
      .limit(1),
  ]);
  const now = Date.now();
  const normalizedSubscriptions = subs.map((item) => ({
    ...item,
    status: item.status === 'active' && item.endsAt && item.endsAt.getTime() <= now ? 'expired' : item.status,
  }));
  const activeSubscriptions = normalizedSubscriptions.filter((item) => item.status === 'active').length;
  const pendingPayments = payments.filter((x) => x.status === 'pending').length;
  const activeDevices = devices.filter((x) => !x.revokedAt).length;
  return {
    summary: { cloudDocuments: Number(docs[0]?.documents ?? 0), cloudBytes: Number(docs[0]?.bytes ?? 0), activeSubscriptions, pendingPayments, activeDevices },
    hasUsedFreeTrial: freeTrialRows.length > 0,
    subscriptions: normalizedSubscriptions.map((x) => ({ ...x, amount: String(x.amount), startsAt: x.startsAt?.toISOString() ?? null, endsAt: x.endsAt?.toISOString() ?? null, createdAt: x.createdAt.toISOString() })),
    payments: payments.map((x) => ({ ...x, amount: String(x.amount), createdAt: x.createdAt.toISOString() })),
    devices: devices.map((x) => ({ ...x, lastSeenAt: x.lastSeenAt.toISOString(), createdAt: x.createdAt.toISOString(), revokedAt: x.revokedAt?.toISOString() ?? null })),
    memberships: memberships.map((x) => ({ ...x, createdAt: x.createdAt.toISOString() })),
    plans: plans.map((x) => ({ ...x, features: x.features ?? [] })),
    prices: prices.map((x) => ({ ...x, amount: String(x.amount) })),
    sandboxPaymentsEnabled: sandboxSetting[0]?.value === true,
    sandboxProviders: sandboxProviderRows.map((provider) => ({
      ...provider,
      supportedCurrencies: Array.isArray(provider.supportedCurrencies) ? provider.supportedCurrencies : [],
    })),
  };
}

export async function getAdminPanelData() {
  const db = getDb();
  const [usersCount, activeUsers, bannedUsers, organizationsCount, subscriptionsCount, pendingSubscriptions, paymentsCount, pendingPayments, documentsCount, users, subscriptionsRows, payments, organizationsRows, plans, prices, audits, imports, settings, currencyRows, exchangeRateRows, providerRows] = await Promise.all([
    db.select({ value: count() }).from(user),
    db.select({ value: count() }).from(user).where(eq(user.banned, false)),
    db.select({ value: count() }).from(user).where(eq(user.banned, true)),
    db.select({ value: count() }).from(organizations),
    db.select({ value: count() }).from(subscriptions),
    db.select({ value: count() }).from(subscriptions).where(eq(subscriptions.status, 'pending')),
    db.select({ value: count() }).from(paymentTransactions),
    db.select({ value: count() }).from(paymentTransactions).where(eq(paymentTransactions.status, 'pending')),
    db.select({ value: count() }).from(cloudDocuments).where(isNull(cloudDocuments.deletedAt)),
    db.select({ id: user.id, name: user.name, email: user.email, contactEmail: user.contactEmail, phoneNumber: user.phoneNumber, phoneNumberVerified: user.phoneNumberVerified, mustChangePassword: user.mustChangePassword, role: user.role, banned: user.banned, createdAt: user.createdAt }).from(user).orderBy(desc(user.createdAt)).limit(100),
    db.select({ id: subscriptions.id, status: subscriptions.status, amount: subscriptions.amount, currencyCode: subscriptions.currencyCode, createdAt: subscriptions.createdAt, userId: user.id, userName: user.name, planTitle: subscriptionPlans.title, planTier: subscriptionPlans.tier, startsAt: subscriptions.startsAt, endsAt: subscriptions.endsAt, isSandbox: sql<boolean>`exists (select 1 from payment_transactions where payment_transactions.subscription_id = ${subscriptions.id} and payment_transactions.provider like 'sandbox:%')` }).from(subscriptions).leftJoin(user, eq(subscriptions.userId, user.id)).leftJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id)).orderBy(desc(subscriptions.createdAt)).limit(100),
    db.select({ id: paymentTransactions.id, status: paymentTransactions.status, provider: paymentTransactions.provider, amount: paymentTransactions.amount, currencyCode: paymentTransactions.currencyCode, providerReference: paymentTransactions.providerReference, createdAt: paymentTransactions.createdAt, userName: user.name, userId: user.id }).from(paymentTransactions).leftJoin(user, eq(paymentTransactions.userId, user.id)).orderBy(desc(paymentTransactions.createdAt)).limit(100),
    db.select({ id: organizations.id, name: organizations.name, slug: organizations.slug, status: organizations.status, ownerUserId: organizations.ownerUserId, ownerName: user.name, createdAt: organizations.createdAt }).from(organizations).leftJoin(user, eq(organizations.ownerUserId, user.id)).orderBy(desc(organizations.createdAt)).limit(100),
    db.select({ id: subscriptionPlans.id, code: subscriptionPlans.code, tier: subscriptionPlans.tier, title: subscriptionPlans.title, durationMonths: subscriptionPlans.durationMonths, durationDays: subscriptionPlans.durationDays, trialDays: subscriptionPlans.trialDays, features: subscriptionPlans.features, enabled: subscriptionPlans.enabled, isNegotiable: subscriptionPlans.isNegotiable, sortOrder: subscriptionPlans.sortOrder }).from(subscriptionPlans).orderBy(subscriptionPlans.sortOrder).limit(100),
    db.select({ id: planPrices.id, planId: planPrices.planId, currencyCode: planPrices.currencyCode, amount: planPrices.amount, enabled: planPrices.enabled }).from(planPrices).limit(200),
    db.select({ id: auditLogs.id, action: auditLogs.action, entityType: auditLogs.entityType, entityId: auditLogs.entityId, actorUserId: auditLogs.actorUserId, actorName: user.name, createdAt: auditLogs.createdAt, metadata: auditLogs.metadata }).from(auditLogs).leftJoin(user, eq(auditLogs.actorUserId, user.id)).orderBy(desc(auditLogs.createdAt)).limit(100),
    db.select({ id: bulkImportJobs.id, fileName: bulkImportJobs.fileName, status: bulkImportJobs.status, totalRows: bulkImportJobs.totalRows, createdCount: bulkImportJobs.createdCount, skippedCount: bulkImportJobs.skippedCount, failedCount: bulkImportJobs.failedCount, report: bulkImportJobs.report, createdAt: bulkImportJobs.createdAt }).from(bulkImportJobs).orderBy(desc(bulkImportJobs.createdAt)).limit(50),
    db.select({ key: systemSettings.key, value: systemSettings.value, updatedAt: systemSettings.updatedAt }).from(systemSettings).orderBy(systemSettings.key).limit(100),
    db.select({ code: currencies.code, name: currencies.name, symbol: currencies.symbol, kind: currencies.kind, decimalPlaces: currencies.decimalPlaces, enabled: currencies.enabled })
      .from(currencies).orderBy(currencies.code).limit(100),
    db.select({
      id: currencyExchangeRates.id,
      baseCurrencyCode: currencyExchangeRates.baseCurrencyCode,
      quoteCurrencyCode: currencyExchangeRates.quoteCurrencyCode,
      rate: currencyExchangeRates.rate,
      source: currencyExchangeRates.source,
      validAt: currencyExchangeRates.validAt,
    }).from(currencyExchangeRates).where(eq(currencyExchangeRates.enabled, true))
      .orderBy(desc(currencyExchangeRates.validAt)).limit(200),
    db.select({
      id: paymentProviders.id,
      code: paymentProviders.code,
      title: paymentProviders.title,
      market: paymentProviders.market,
      providerType: paymentProviders.providerType,
      supportedCurrencies: paymentProviders.supportedCurrencies,
      network: paymentProviders.network,
      enabled: paymentProviders.enabled,
    }).from(paymentProviders).orderBy(paymentProviders.title).limit(100),
  ]);
  return {
    summary: { users: Number(usersCount[0]?.value ?? 0), activeUsers: Number(activeUsers[0]?.value ?? 0), bannedUsers: Number(bannedUsers[0]?.value ?? 0), organizations: Number(organizationsCount[0]?.value ?? 0), subscriptions: Number(subscriptionsCount[0]?.value ?? 0), pendingSubscriptions: Number(pendingSubscriptions[0]?.value ?? 0), payments: Number(paymentsCount[0]?.value ?? 0), pendingPayments: Number(pendingPayments[0]?.value ?? 0), cloudDocuments: Number(documentsCount[0]?.value ?? 0) },
    users: users.map((x) => ({ ...x, createdAt: x.createdAt.toISOString() })),
    subscriptions: subscriptionsRows.map((x) => ({ ...x, status: x.status === 'active' && x.endsAt && x.endsAt.getTime() <= Date.now() ? 'expired' : x.status, amount: String(x.amount), startsAt: x.startsAt?.toISOString() ?? null, endsAt: x.endsAt?.toISOString() ?? null, createdAt: x.createdAt.toISOString() })),
    payments: payments.map((x) => ({ ...x, amount: String(x.amount), createdAt: x.createdAt.toISOString() })),
    organizations: organizationsRows.map((x) => ({ ...x, createdAt: x.createdAt.toISOString() })),
    plans: plans.map((x) => ({ ...x, features: x.features ?? [] })),
    prices: prices.map((x) => ({ ...x, amount: String(x.amount) })),
    audits: audits.map((x) => ({ ...x, createdAt: x.createdAt.toISOString() })),
    imports: imports.map((x) => ({ ...x, createdAt: x.createdAt.toISOString() })),
    settings: settings.filter((x) => !/(secret|token|password|private|api.?key)/i.test(x.key)).map((x) => ({ ...x, updatedAt: x.updatedAt.toISOString() })),
    currencies: currencyRows,
    exchangeRates: exchangeRateRows.filter((item, index, rows) =>
      rows.findIndex((candidate) => candidate.baseCurrencyCode === item.baseCurrencyCode
        && candidate.quoteCurrencyCode === item.quoteCurrencyCode) === index,
    ).map((item) => ({ ...item, rate: String(item.rate), validAt: item.validAt.toISOString() })),
    providers: providerRows.map((item) => ({ ...item, supportedCurrencies: item.supportedCurrencies ?? [] })),
  };
}
import { createHash } from 'node:crypto';

export type SandboxPaymentStartInput = {
  planId: string;
  currencyCode: string;
  providerId: string;
  requestId: string;
};

export type SandboxPaymentDecision = 'approved' | 'declined';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseSandboxPaymentStartInput(value: unknown): SandboxPaymentStartInput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (typeof input.planId !== 'string' || !UUID_PATTERN.test(input.planId)
    || typeof input.providerId !== 'string' || !UUID_PATTERN.test(input.providerId)
    || typeof input.requestId !== 'string' || !UUID_PATTERN.test(input.requestId)
    || typeof input.currencyCode !== 'string') return null;
  const currencyCode = input.currencyCode.trim().toUpperCase();
  if (!/^[A-Z]{3,8}$/.test(currencyCode)) return null;
  return {
    planId: input.planId,
    providerId: input.providerId,
    requestId: input.requestId,
    currencyCode,
  };
}

export function parseSandboxPaymentDecision(value: unknown): SandboxPaymentDecision | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const decision = (value as Record<string, unknown>).result;
  return decision === 'approved' || decision === 'declined' ? decision : null;
}

/** Hashes the account ID and client request UUID; the key never exposes account identifiers. */
export function createSandboxPaymentIdempotencyKey(userId: string, requestId: string): string {
  return createHash('sha256').update(userId).update('\0').update(requestId).digest('hex');
}

export function isPositiveDecimalAmount(value: unknown): value is string {
  if (typeof value !== 'string' || !/^(?:0|[1-9][0-9]{0,13})(?:\.[0-9]{1,6})?$/.test(value)) return false;
  return /[1-9]/.test(value);
}

export function isSandboxPaymentMetadata(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const metadata = value as Record<string, unknown>;
  return metadata.mode === 'sandbox' && metadata.noFundsMoved === true;
}

export function createSandboxPaymentReference(paymentId: string, decision: SandboxPaymentDecision): string {
  const prefix = decision === 'approved' ? 'SIMULATED-APPROVED' : 'SIMULATED-DECLINED';
  return `${prefix}-${paymentId.replace(/-/g, '').slice(0, 12).toUpperCase()}`;
}

import {
  getCloudConfigStatus,
  isSafeWebhookEndpoint,
  resolveAuthBaseUrl,
  type CloudConfigEnvironment,
} from './cloud-config';

export function isBulkInvitationConfigured(env: CloudConfigEnvironment = process.env): boolean {
  const config = getCloudConfigStatus(env);
  return config.authReady
    && config.smsDeliveryConfigured
    && Boolean(env.DAAP_SMS_IMPORT_TEMPLATE?.trim());
}

export async function sendBulkInvitation(phoneNumber: string): Promise<void> {
  const env = process.env;
  if (!isBulkInvitationConfigured(env)) {
    throw new Error('DAAP_BULK_INVITATION_NOT_CONFIGURED');
  }

  const url = env.DAAP_SMS_WEBHOOK_URL?.trim() || '';
  const token = env.DAAP_SMS_WEBHOOK_TOKEN?.trim() || '';
  const template = env.DAAP_SMS_IMPORT_TEMPLATE?.trim() || '';
  if (!isSafeWebhookEndpoint(url, env) || !token || !template) {
    throw new Error('DAAP_BULK_INVITATION_CONFIGURATION_INVALID');
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
    },
    body: JSON.stringify({
      to: phoneNumber,
      sender: env.DAAP_SMS_SENDER?.trim() || 'DAAP',
      template,
      loginUrl: resolveAuthBaseUrl(env) + '/account',
      app: 'DAAP',
      messageType: 'bulk-invitation',
    }),
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
    redirect: 'error',
  });

  if (!response.ok) {
    throw new Error('DAAP_BULK_INVITATION_DELIVERY_FAILED_' + response.status);
  }
}

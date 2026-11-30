'use client';

export type ClientDeviceIdentity = {
  deviceKey: string;
  deviceName: string;
  platform: 'web' | 'android' | 'ios' | 'windows' | 'macos' | 'linux';
};

const STORAGE_KEY = 'daap-account-device-key-v1';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function createDeviceKey(): string {
  if (!globalThis.crypto?.randomUUID) {
    throw new Error('برای ثبت امن دستگاه، مرورگر باید در یک مبدأ امن HTTPS یا localhost اجرا شود.');
  }
  return globalThis.crypto.randomUUID();
}

function detectPlatform(userAgent: string): ClientDeviceIdentity['platform'] {
  if (/android/i.test(userAgent)) return 'android';
  if (/iPad|iPhone|iPod/i.test(userAgent)) return 'ios';
  if (/Windows NT/i.test(userAgent)) return 'windows';
  if (/Macintosh|Mac OS X/i.test(userAgent)) return 'macos';
  if (/Linux/i.test(userAgent)) return 'linux';
  return 'web';
}

function detectBrowser(userAgent: string): string {
  if (/Edg\//i.test(userAgent)) return 'Edge';
  if (/Firefox\//i.test(userAgent)) return 'Firefox';
  if (/Chrome\//i.test(userAgent)) return 'Chrome';
  if (/Safari\//i.test(userAgent)) return 'Safari';
  return 'مرورگر وب';
}

export function getCurrentDeviceIdentity(): ClientDeviceIdentity {
  if (typeof window === 'undefined') throw new Error('شناسه دستگاه فقط در مرورگر قابل دسترسی است.');
  const userAgent = window.navigator?.userAgent || '';
  let deviceKey = window.localStorage.getItem(STORAGE_KEY) || '';
  if (!UUID_PATTERN.test(deviceKey)) {
    deviceKey = createDeviceKey();
    window.localStorage.setItem(STORAGE_KEY, deviceKey);
  }
  const platform = detectPlatform(userAgent);
  return {
    deviceKey,
    deviceName: `${detectBrowser(userAgent)} · ${platform}`.slice(0, 80),
    platform,
  };
}

export function rotateCurrentDeviceIdentity(): ClientDeviceIdentity {
  if (typeof window === 'undefined') throw new Error('شناسه دستگاه فقط در مرورگر قابل دسترسی است.');
  const deviceKey = createDeviceKey();
  window.localStorage.setItem(STORAGE_KEY, deviceKey);
  return getCurrentDeviceIdentity();
}

export async function registerCurrentDevice(fetcher: typeof fetch = fetch): Promise<ClientDeviceIdentity> {
  const identity = getCurrentDeviceIdentity();
  const response = await fetcher('/api/account/devices', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(identity),
  });
  const result = await response.json().catch(() => ({})) as { error?: string; message?: string };
  if (!response.ok) {
    if (result.error === 'DEVICE_REVOKED') {
      throw new Error('دسترسی این دستگاه قبلاً لغو شده است. از بخش دستگاه‌ها، ثبت مجدد همین دستگاه را انتخاب کنید.');
    }
    throw new Error(result.message || result.error || 'ثبت دستگاه انجام نشد.');
  }
  return identity;
}

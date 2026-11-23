// DAAP_LOCAL_TEST_PASSWORD_LAYOUT_V1
import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
const COOKIE = 'daap_dev_panel';
export function devPanelEnabled(): boolean {
  return process.env.NODE_ENV === 'development'
    && process.env.DAAP_DEV_PANEL_PASSWORD === '123456'
    && (process.env.DAAP_DEV_PANEL_SECRET?.length ?? 0) >= 32;
}
function token(): string {
  const secret = process.env.DAAP_DEV_PANEL_SECRET;
  if (!secret) throw new Error('Missing local panel secret');
  return createHmac('sha256', secret).update('DAAP_LOCAL_TEST_PASSWORD_LAYOUT_V1').digest('hex');
}
export async function hasDevPanelAccess(): Promise<boolean> {
  if (!devPanelEnabled()) return false;
  const supplied = (await cookies()).get(COOKIE)?.value ?? '';
  const expected = token();
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function createDevPanelToken(): string { return token(); }
export const DEV_PANEL_COOKIE = COOKIE;
import type { ReactNode } from 'react';
import { devPanelEnabled, hasDevPanelAccess } from '@/lib/server/dev-panel';
import DevPanelAccess from '@/components/DevPanelAccess';
import DevPanelPreview from '@/components/DevPanelPreview';
export default async function AccountLayout({children}:{children:ReactNode}) {
  if (devPanelEnabled()) return (await hasDevPanelAccess()) ? <DevPanelPreview panel="account" /> : <DevPanelAccess panel="account" />;
  return children;
}
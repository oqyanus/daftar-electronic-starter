import type { ReactNode } from 'react';
import { devPanelEnabled, hasDevPanelAccess } from '@/lib/server/dev-panel';
import DevPanelAccess from '@/components/DevPanelAccess';
import InteractiveLocalPanel from '@/components/InteractiveLocalPanel';
export default async function AccountLayout({children}:{children:ReactNode}) {
  if (devPanelEnabled()) return (await hasDevPanelAccess()) ? <InteractiveLocalPanel panel="account" /> : <DevPanelAccess panel="account" />;
  return children;
}
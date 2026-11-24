import type { ReactNode } from 'react';
import { devPanelEnabled, hasDevPanelAccess } from '@/lib/server/dev-panel';
import DevPanelAccess from '@/components/DevPanelAccess';
import InteractiveLocalPanel from '@/components/InteractiveLocalPanel';
export default async function AdminLayout({children}:{children:ReactNode}) {
  if (devPanelEnabled()) return (await hasDevPanelAccess()) ? <InteractiveLocalPanel panel="admin" /> : <DevPanelAccess panel="admin" />;
  return children;
}
import type { ReactNode } from 'react';
import { devPanelEnabled, hasDevPanelAccess } from '@/lib/server/dev-panel';
import DevPanelAccess from '@/components/DevPanelAccess';
import DevPanelPreview from '@/components/DevPanelPreview';
export default async function AdminLayout({children}:{children:ReactNode}) {
  if (devPanelEnabled()) return (await hasDevPanelAccess()) ? <DevPanelPreview panel="admin" /> : <DevPanelAccess panel="admin" />;
  return children;
}
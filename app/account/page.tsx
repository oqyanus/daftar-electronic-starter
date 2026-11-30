import Link from 'next/link';
import { getAuth, isCloudAuthConfigured } from '@/lib/server/auth';
import { getCloudConfigStatus } from '@/lib/server/cloud-config';
import { headers } from 'next/headers';
import CloudAccountPanel from '@/components/CloudAccountPanel';
import AccountDashboard from '@/components/AccountDashboard';
import { getAccountPanelData } from '@/lib/server/panels';
import { hasCredentialPassword, isPasswordChangeRequired } from '@/lib/server/authorization';
import ForcedPasswordChangePanel from '@/components/ForcedPasswordChangePanel';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'حساب کاربری | DAAP' };

function CloudAccountPrompt() {
  const readiness = getCloudConfigStatus();
  return <CloudAccountPanel
    smsDeliveryConfigured={readiness.smsDeliveryConfigured}
    emailDeliveryConfigured={readiness.emailDeliveryConfigured}
    stagingTestAuthEnabled={readiness.stagingTestAuthEnabled}
  />;
}

export default async function AccountPage() {
  if (!isCloudAuthConfigured()) return <CloudAccountPrompt />;
  try {
    const auth = getAuth();
    const current = await auth.api.getSession({ headers: await headers() });
    if (!current?.user?.id) return <CloudAccountPrompt />;
    const hasPassword = await hasCredentialPassword(current.user.id);
    if (await isPasswordChangeRequired(current.user.id)) {
      return <ForcedPasswordChangePanel userName={current.user.name || ''} loginIdentifier={current.user.email} requiresCurrentPassword={hasPassword} />;
    }
    let data: Awaited<ReturnType<typeof getAccountPanelData>> | null = null;
    let dataError = '';
    try { data = await getAccountPanelData(current.user.id); }
    catch { dataError = 'اتصال به پایگاه داده ابری برقرار نیست. دفترهای محلی شما مستقل و محفوظ هستند.'; }
    return <AccountDashboard user={{ id: current.user.id, name: current.user.name, email: current.user.email }} data={data} dataError={dataError} hasPassword={hasPassword} />;
  } catch {
    return <main className="daap-panel-screen" dir="rtl"><section className="daap-panel-card"><h1>حساب ابری در دسترس نیست</h1><p>برای ورود، اتصال سرویس ابری و پایگاه داده باید پیکربندی شود.</p><Link href="/">بازگشت به دفترها</Link></section></main>;
  }
}
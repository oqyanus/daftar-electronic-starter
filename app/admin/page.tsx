import Link from 'next/link';
import { headers } from 'next/headers';
import { getAuth, isCloudAuthConfigured } from '@/lib/server/auth';
import { hasCredentialPassword, isCurrentUserAdmin, isPasswordChangeRequired } from '@/lib/server/authorization';
import ForcedPasswordChangePanel from '@/components/ForcedPasswordChangePanel';
import { getAdminPanelData } from '@/lib/server/panels';
import { getCloudConfigStatus } from '@/lib/server/cloud-config';
import { isBulkInvitationConfigured } from '@/lib/server/bulk-import-invitations';
import AdminDashboard from '@/components/AdminDashboard';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'پنل مدیریت | DAAP' };

function Notice({ title, body }: { title: string; body: string }) {
  return <main className="daap-panel-screen" dir="rtl"><section className="daap-panel-card daap-panel-notice"><img src="/daap-logo.png" alt="DAAP"/><h1>{title}</h1><p>{body}</p><Link href="/account">حساب کاربری</Link><Link href="/">بازگشت به دفترها</Link></section></main>;
}

export default async function AdminPage() {
  if (!isCloudAuthConfigured()) return <Notice title="پنل مدیریت آماده اتصال نیست" body="برای فعال‌سازی مدیریت ابری، سرویس احراز هویت و پایگاه داده PostgreSQL باید پیکربندی شوند. دفترهای محلی بدون این اتصال قابل استفاده‌اند." />;
  try {
    const auth = getAuth();
    const current = await auth.api.getSession({ headers: await headers() });
    if (!current?.user) return <Notice title="ورود مدیر لازم است" body="برای دسترسی به مرکز مدیریت، ابتدا با حساب مجاز وارد شوید." />;
    if (await isPasswordChangeRequired(current.user.id)) {
      return <ForcedPasswordChangePanel userName={current.user.name || ''} loginIdentifier={current.user.email} requiresCurrentPassword={await hasCredentialPassword(current.user.id)} />;
    }
    if (!(await isCurrentUserAdmin())) return <Notice title="دسترسی مجاز نیست" body="این حساب مجوز مدیریت DAAP را ندارد." />;
    const data = await getAdminPanelData();
    const readiness = getCloudConfigStatus();
    return <AdminDashboard data={data} currentUserId={current.user.id} smsDeliveryConfigured={readiness.smsDeliveryConfigured} emailDeliveryConfigured={readiness.emailDeliveryConfigured} bulkInvitationConfigured={isBulkInvitationConfigured()} />;
  } catch {
    return <Notice title="داده‌های مدیریت در دسترس نیست" body="اتصال پایگاه داده یا ساختار جداول آماده نیست. هیچ مهاجرت یا تغییری در پایگاه داده به‌صورت خودکار اجرا نشده است." />;
  }
}
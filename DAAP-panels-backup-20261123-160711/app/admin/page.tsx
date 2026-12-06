import Link from 'next/link';
import { headers } from 'next/headers';
import { getAuth, isCloudAuthConfigured } from '@/lib/server/auth';
import { isCurrentUserAdmin } from '@/lib/server/authorization';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'پنل مدیریت | DAAP' };

const modules = [
  ['کاربران و ورود گروهی', 'حساب‌ها، دعوت‌نامه‌ها و واردسازی فایل Excel'],
  ['طرح‌ها و اشتراک‌ها', 'مدت، قیمت، امکانات و محدودیت هر طرح'],
  ['ارزها و پرداخت‌ها', 'ریال، تومان، ارزهای خارجی و وضعیت تراکنش‌ها'],
  ['سازمان‌ها و اعضا', 'ساختار سازمانی و سطح دسترسی اعضا'],
  ['فضای ابری و دستگاه‌ها', 'ظرفیت، همگام‌سازی و مدیریت دستگاه‌های کاربر'],
  ['امنیت و گزارش وقایع', 'نشست‌ها، رویدادهای حساس و گزارش امنیتی'],
];

export default async function AdminPage() {
  if (!isCloudAuthConfigured()) {
    return <main className="daap-admin-screen" dir="rtl"><section className="daap-admin-card"><div className="daap-admin-logo"><img src="/daap-logo.png" alt="نشان داپ"/></div><p className="daap-admin-eyebrow">DAAP CONTROL CENTER</p><h1>پنل مدیریت داپ</h1><p>هسته مدیریت ایجاد شده است؛ برای فعال‌شدن ورود مدیر، ابتدا PostgreSQL ابری و کلید امنیتی را در فایل تنظیمات سرور وارد و مهاجرت پایگاه داده را اجرا کنید.</p><div className="daap-admin-notice">وضعیت فعلی: سرویس ابری هنوز پیکربندی نشده است. هیچ داده یا حساب آزمایشی ایجاد نشده.</div><Link href="/account" className="daap-admin-link">صفحه حساب کاربری</Link><Link href="/" className="daap-admin-back">بازگشت به برنامه محلی</Link></section></main>;
  }
  const auth = getAuth();
  const current = await auth.api.getSession({ headers: await headers() });
  if (!current?.user) {
    return <main className="daap-admin-screen" dir="rtl"><section className="daap-admin-card"><div className="daap-admin-logo"><img src="/daap-logo.png" alt="نشان داپ"/></div><h1>ورود مدیر لازم است</h1><p>برای دسترسی به پنل مدیریت باید با حساب دارای نقش مدیر وارد شوید.</p><Link href="/account" className="daap-admin-link">ورود به حساب</Link></section></main>;
  }
  if (!(await isCurrentUserAdmin())) {
    return <main className="daap-admin-screen" dir="rtl"><section className="daap-admin-card"><div className="daap-admin-logo"><img src="/daap-logo.png" alt="نشان داپ"/></div><h1>دسترسی مجاز نیست</h1><p>این حساب مجوز مدیریت DAAP را ندارد.</p><Link href="/" className="daap-admin-link">بازگشت</Link></section></main>;
  }
  return <main className="daap-admin-screen" dir="rtl"><section className="daap-admin-dashboard"><div className="daap-admin-dashboard-brand"><img src="/daap-logo.png" alt="نشان داپ"/></div><header><div><p className="daap-admin-eyebrow">DAAP CONTROL CENTER</p><h1>پنل مدیریت مرکزی</h1><p>خوش آمدید، {current.user.name}</p></div><Link href="/" className="daap-admin-back">برنامه دفترها</Link></header><div className="daap-admin-notice">هسته احراز هویت و پایگاه داده آماده اتصال است. ماژول‌های عملیاتی در مراحل بعدی توسعه فعال می‌شوند.</div><div className="daap-admin-grid">{modules.map(([title, description]) => <article key={title}><h2>{title}</h2><p>{description}</p><span>در حال آماده‌سازی</span></article>)}</div><footer>دسترسی این صفحه فقط برای حساب دارای نقش admin مجاز است.</footer></section></main>;
}

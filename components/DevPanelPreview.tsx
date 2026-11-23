'use client';
import { useState } from 'react';
import { Activity, BookOpen, Building2, Cloud, CreditCard, HardDrive, Laptop, LogOut, RefreshCw, Settings, ShieldCheck, UserRound, Users, Wallet } from 'lucide-react';

export default function DevPanelPreview({ panel }: { panel: 'account' | 'admin' }) {
  const admin = panel === 'admin';
  const [busy, setBusy] = useState(false);
  const items = admin
    ? [
        { title: 'کاربران و دسترسی‌ها', detail: 'مدیریت حساب‌ها، نقش‌ها و وضعیت دسترسی کاربران', Icon: Users },
        { title: 'سازمان‌ها و اعضا', detail: 'مدیریت فضای کاری، اعضا و دعوت‌نامه‌ها', Icon: Building2 },
        { title: 'طرح‌های اشتراک', detail: 'تعریف طرح‌ها، قیمت‌ها و محدودیت‌های اشتراک', Icon: CreditCard },
        { title: 'پرداخت‌ها و تراکنش‌ها', detail: 'پیگیری وضعیت پرداخت‌ها و سوابق تراکنش', Icon: Wallet },
        { title: 'دستگاه‌های متصل', detail: 'مشاهده و مدیریت دستگاه‌های کاربران', Icon: Laptop },
        { title: 'گزارش‌های امنیتی', detail: 'مشاهده رویدادها و سوابق امنیتی', Icon: ShieldCheck },
        { title: 'تنظیمات سامانه', detail: 'پیکربندی عمومی و تنظیمات برنامه', Icon: Settings },
        { title: 'وضعیت سرویس‌ها', detail: 'نمای کلی وضعیت سرویس‌ها و همگام‌سازی', Icon: Activity },
      ]
    : [
        { title: 'مشخصات کاربری', detail: 'اطلاعات حساب، مشخصات و تنظیمات امنیتی', Icon: UserRound },
        { title: 'دفترهای من', detail: 'مدیریت دفترهای ذخیره‌شده روی این دستگاه', Icon: BookOpen },
        { title: 'دستگاه‌های من', detail: 'مشاهده دستگاه‌های متصل به فضای ابری', Icon: Laptop },
        { title: 'همگام‌سازی', detail: 'وضعیت پشتیبان‌گیری و همگام‌سازی دفترها', Icon: RefreshCw },
        { title: 'اشتراک من', detail: 'مشاهده طرح، اعتبار و وضعیت اشتراک', Icon: CreditCard },
        { title: 'فضای ذخیره‌سازی', detail: 'بررسی فضای محلی و فضای ابری', Icon: HardDrive },
        { title: 'امنیت حساب', detail: 'بررسی نشست‌ها و تنظیمات حفاظت حساب', Icon: ShieldCheck },
        { title: 'فضای ابری', detail: 'وضعیت اتصال و نگهداری نسخه رمزگذاری‌شده', Icon: Cloud },
      ];

  async function logout() {
    setBusy(true);
    try {
      await fetch('/api/dev-panel-logout', { method: 'DELETE' });
      window.location.reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="daap-dev-shell" dir="rtl">
      <div className="daap-dev-container">
        <header className="daap-dev-header">
          <div className="daap-dev-brand">
            <span className="daap-dev-logo"><img src="/daap-logo.png" alt="نشان داپ" /></span>
            <div>
              <div className="daap-dev-kicker">DAAP <span>·</span> محیط آزمایشی محلی</div>
              <h1>{admin ? 'پنل مدیریت داپ' : 'پنل کاربری داپ'}</h1>
              <p>{admin ? 'مرکز کنترل و مدیریت فضای کاری' : 'مدیریت حساب و خدمات دفتر الکترونیک'}</p>
            </div>
          </div>
          <button className="daap-dev-logout" onClick={() => void logout()} disabled={busy}>
            <LogOut size={17} /> {busy ? 'در حال خروج...' : 'خروج'}
          </button>
        </header>

        <section className="daap-dev-welcome">
          <div>
            <span className="daap-dev-eyebrow">{admin ? 'CONTROL CENTER' : 'MY WORKSPACE'}</span>
            <h2>{admin ? 'مدیریت یکپارچه داپ' : 'به فضای شخصی داپ خوش آمدید'}</h2>
            <p>{admin ? 'بخش‌های مدیریتی در این محیط آزمایشی قابل مشاهده‌اند.' : 'از این بخش می‌توانید وضعیت حساب و امکانات خود را دنبال کنید.'}</p>
          </div>
          <span className="daap-dev-status"><i /> نسخه آزمایشی فعال</span>
        </section>

        <div className="daap-dev-grid">
          {items.map(({ title, detail, Icon }, index) => (
            <article className="daap-dev-card" key={title}>
              <div className="daap-dev-card-top">
                <span className="daap-dev-card-icon"><Icon size={21} strokeWidth={1.8} /></span>
                <span className="daap-dev-card-index">{String(index + 1).padStart(2, '0')}</span>
              </div>
              <h3>{title}</h3>
              <p>{detail}</p>
              <span className="daap-dev-card-foot">بخش آزمایشی</span>
            </article>
          ))}
        </div>

        <footer className="daap-dev-footer">
          <span>داپ · دفتر الکترونیک</span>
          <span>دفترهای محلی مستقل و رمزگذاری‌شده باقی می‌مانند.</span>
        </footer>
      </div>
    </main>
  );
}
$ErrorActionPreference = 'Stop'
if (!(Test-Path 'package.json')) { throw 'Run this script from the DAAP project folder.' }
$targets = @('components\DevPanelPreview.tsx','components\DevPanelAccess.tsx','app\globals.css')
foreach ($file in $targets) { if (!(Test-Path $file)) { throw "Missing file: $file. No files changed." } }
$preview = @'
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
'@
$login = @'
'use client';
import { useState, type FormEvent } from 'react';
import { KeyRound, LockKeyhole, ShieldCheck } from 'lucide-react';

export default function DevPanelAccess({ panel }: { panel: 'account' | 'admin' }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/dev-panel-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'ورود انجام نشد. رمز را بررسی کنید.');
      window.location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'خطا در ورود آزمایشی');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="daap-dev-login" dir="rtl">
      <form className="daap-dev-login-card" onSubmit={submit}>
        <span className="daap-dev-login-logo"><img src="/daap-logo.png" alt="نشان داپ" /></span>
        <span className="daap-dev-kicker">DAAP <span>·</span> LOCAL TEST</span>
        <h1>{panel === 'admin' ? 'ورود آزمایشی پنل مدیریت' : 'ورود آزمایشی پنل کاربری'}</h1>
        <p>این ورود فقط در اجرای محلی برنامه فعال است.</p>
        <label className="daap-dev-password-label" htmlFor="daap-dev-password"><KeyRound size={16} /> رمز ورود</label>
        <input
          id="daap-dev-password"
          className="daap-dev-password"
          type="password"
          inputMode="numeric"
          autoComplete="current-password"
          placeholder="رمز آزمایشی را وارد کنید"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
          dir="ltr"
        />
        {error && <p className="daap-dev-error" role="alert">{error}</p>}
        <button className="daap-dev-login-submit" type="submit" disabled={busy || !password}>
          <LockKeyhole size={17} /> {busy ? 'در حال بررسی...' : 'ورود به پنل'}
        </button>
        <div className="daap-dev-login-security"><ShieldCheck size={16} /> دسترسی آزمایشی فقط روی همین دستگاه و در حالت توسعه فعال است.</div>
        <a className="daap-dev-login-back" href="/">بازگشت به دفترهای من</a>
      </form>
    </main>
  );
}
'@
$css = @'
/* DAAP_LOCAL_PANEL_THEME_V2 */
.daap-dev-shell,.daap-dev-login{min-height:100vh;color:#eaf3ff;font-family:Tahoma,Arial,sans-serif;background:radial-gradient(ellipse at 12% 8%,rgba(37,112,177,.34),transparent 34%),radial-gradient(ellipse at 88% 88%,rgba(19,94,126,.2),transparent 36%),linear-gradient(145deg,#06162d 0%,#0b2545 48%,#102f52 100%);}
.daap-dev-shell{position:relative;overflow:hidden;padding:clamp(18px,3.2vw,42px);}
.daap-dev-container{position:relative;z-index:1;width:min(100%,1180px);margin:0 auto;}
.daap-dev-header{display:flex;align-items:center;justify-content:space-between;gap:18px;flex-wrap:wrap;padding-bottom:25px;border-bottom:1px solid rgba(157,194,231,.2);}
.daap-dev-brand{display:flex;align-items:center;gap:16px;}
.daap-dev-logo,.daap-dev-login-logo{display:grid;place-items:center;width:66px;height:66px;padding:4px;border-radius:19px;background:linear-gradient(145deg,#1b5689,#081c38);border:1px solid rgba(244,199,98,.66);box-shadow:0 9px 28px rgba(0,0,0,.24),0 0 25px rgba(49,143,220,.17),inset 0 1px 0 rgba(255,255,255,.22);}
.daap-dev-logo img,.daap-dev-login-logo img{display:block;width:100%;height:100%;object-fit:contain;}
.daap-dev-kicker{font-size:10px;font-weight:800;letter-spacing:1.3px;color:#f4ca70;}
.daap-dev-kicker span{padding:0 5px;color:#7bbce8;}
.daap-dev-brand h1{margin:7px 0 4px;color:#fff1c9;font-size:clamp(20px,2.5vw,27px);font-weight:800;}
.daap-dev-brand p{margin:0;color:#a9c3df;font-size:11px;line-height:1.8;}
.daap-dev-logout{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:10px 17px;border:1px solid rgba(185,207,231,.28);border-radius:11px;background:linear-gradient(145deg,rgba(31,72,111,.86),rgba(12,39,70,.9));color:#eaf3ff;font:700 12px Tahoma;cursor:pointer;box-shadow:0 5px 15px #0002;}
.daap-dev-logout:hover{border-color:#e8bd61;color:#ffdf9a;}
.daap-dev-logout:disabled{opacity:.6;cursor:wait;}
.daap-dev-welcome{display:flex;align-items:center;justify-content:space-between;gap:18px;flex-wrap:wrap;margin:27px 0 20px;padding:22px 24px;border:1px solid rgba(207,173,100,.28);border-radius:18px;background:linear-gradient(120deg,rgba(20,59,96,.9),rgba(12,36,67,.92));box-shadow:0 15px 34px rgba(0,0,0,.16),inset 0 1px 0 rgba(255,255,255,.08);}
.daap-dev-eyebrow{font-size:9px;font-weight:800;letter-spacing:1.4px;color:#6fe2bd;}
.daap-dev-welcome h2{margin:7px 0;color:#ffdfa0;font-size:clamp(17px,2vw,23px);}
.daap-dev-welcome p{margin:0;color:#b6cce3;font-size:11px;line-height:1.9;}
.daap-dev-status{display:inline-flex;align-items:center;gap:8px;padding:9px 13px;border:1px solid rgba(89,218,166,.28);border-radius:999px;background:rgba(17,107,86,.2);color:#8af0c3;font-size:10px;white-space:nowrap;}
.daap-dev-status i{width:7px;height:7px;border-radius:50%;background:#62e4ac;box-shadow:0 0 11px #62e4ac;}
.daap-dev-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;}
.daap-dev-card{position:relative;min-width:0;min-height:184px;padding:17px;border:1px solid rgba(139,178,216,.22);border-radius:16px;background:linear-gradient(150deg,rgba(26,65,103,.94),rgba(9,30,57,.97));box-shadow:0 10px 24px rgba(0,0,0,.18),inset 0 1px 0 rgba(255,255,255,.09);transition:transform .18s ease,border-color .18s ease,box-shadow .18s ease;}
.daap-dev-card:hover{transform:translateY(-3px);border-color:rgba(241,195,100,.62);box-shadow:0 16px 30px rgba(0,0,0,.25),0 0 18px rgba(50,139,208,.12);}
.daap-dev-card-top{display:flex;align-items:center;justify-content:space-between;}
.daap-dev-card-icon{display:grid;place-items:center;width:42px;height:42px;border:1px solid rgba(243,199,107,.43);border-radius:13px;background:linear-gradient(145deg,rgba(224,177,78,.2),rgba(22,58,91,.6));color:#ffdc91;box-shadow:inset 0 1px 0 rgba(255,255,255,.12);}
.daap-dev-card-index{color:rgba(161,193,224,.55);font-size:10px;font-weight:700;letter-spacing:1px;}
.daap-dev-card h3{margin:15px 0 7px;color:#ffe5ad;font-size:14px;}
.daap-dev-card p{min-height:40px;margin:0;color:#b6cce2;font-size:10px;line-height:2;}
.daap-dev-card-foot{display:inline-block;margin-top:11px;color:#6fe2bd;font-size:9px;}
.daap-dev-footer{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:23px;padding-top:15px;border-top:1px solid rgba(157,194,231,.18);color:#8faac6;font-size:10px;line-height:1.8;}
.daap-dev-login{display:grid;place-items:center;padding:22px;}
.daap-dev-login-card{width:min(100%,420px);display:flex;flex-direction:column;align-items:stretch;gap:14px;padding:32px;border:1px solid rgba(234,193,103,.38);border-radius:23px;background:linear-gradient(150deg,rgba(19,55,91,.98),rgba(6,25,49,.99));box-shadow:0 28px 80px rgba(0,0,0,.4),inset 0 1px 0 rgba(255,255,255,.1);}
.daap-dev-login-logo{align-self:center;width:82px;height:82px;margin-bottom:3px;border-radius:23px;}
.daap-dev-login-card>.daap-dev-kicker{text-align:center;}
.daap-dev-login-card h1{margin:0;text-align:center;color:#ffe0a0;font-size:21px;line-height:1.7;}
.daap-dev-login-card>p{margin:0;text-align:center;color:#b4cbe3;font-size:11px;line-height:2;}
.daap-dev-password-label{display:flex;align-items:center;gap:7px;margin-top:5px;color:#d9e8f8;font-size:11px;font-weight:700;}
.daap-dev-password{width:100%;box-sizing:border-box;padding:13px 14px;border:1px solid rgba(157,190,222,.36);border-radius:11px;outline:none;background:rgba(3,19,39,.64);color:#fff;font:18px Tahoma;text-align:center;letter-spacing:5px;}
.daap-dev-password:focus{border-color:#eac46d;box-shadow:0 0 0 3px rgba(234,196,109,.13);}
.daap-dev-login-submit{display:flex;align-items:center;justify-content:center;gap:8px;padding:13px;border:1px solid #e6bd68;border-radius:11px;background:linear-gradient(145deg,#f3d486,#c99739);color:#162b44;font:800 13px Tahoma;cursor:pointer;box-shadow:0 7px 18px rgba(0,0,0,.2),inset 0 1px 0 rgba(255,255,255,.48);}
.daap-dev-login-submit:disabled{opacity:.6;cursor:wait;}
.daap-dev-error{padding:9px 11px!important;border:1px solid rgba(255,112,112,.35);border-radius:9px;background:rgba(146,37,37,.2);color:#ffb6b6!important;}
.daap-dev-login-security{display:flex;align-items:flex-start;gap:7px;color:#93cdbb;font-size:10px;line-height:1.9;}
.daap-dev-login-back{align-self:center;color:#a9c8e8;font-size:11px;text-decoration:none;}
.daap-dev-login-back:hover{color:#ffdfa0;}
@media(max-width:950px){.daap-dev-grid{grid-template-columns:repeat(2,minmax(0,1fr));}}
@media(max-width:560px){.daap-dev-shell{padding:16px 12px;}.daap-dev-header{align-items:flex-start;}.daap-dev-brand{gap:11px;}.daap-dev-logo{width:54px;height:54px;border-radius:15px;}.daap-dev-brand h1{font-size:19px;}.daap-dev-welcome{padding:17px;margin-top:18px;}.daap-dev-grid{grid-template-columns:1fr;gap:10px;}.daap-dev-card{min-height:unset;padding:15px;}.daap-dev-card p{min-height:unset;}.daap-dev-footer{flex-direction:column;}.daap-dev-login-card{padding:24px 19px;}}
'@
$cssPath = Join-Path (Get-Location) 'app\globals.css'
$currentCss = [IO.File]::ReadAllText($cssPath)
if ($currentCss.Contains('DAAP_LOCAL_PANEL_THEME_V2')) { throw 'Theme marker already exists. No files changed.' }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = "DAAP-local-theme-backup-$stamp"
New-Item -ItemType Directory -Path $backup | Out-Null
Copy-Item 'components\DevPanelPreview.tsx','components\DevPanelAccess.tsx','app\globals.css' -Destination $backup
$utf8 = [System.Text.UTF8Encoding]::new($false)
[IO.File]::WriteAllText((Join-Path (Get-Location) 'components\DevPanelPreview.tsx'), $preview, $utf8)
[IO.File]::WriteAllText((Join-Path (Get-Location) 'components\DevPanelAccess.tsx'), $login, $utf8)
[IO.File]::AppendAllText($cssPath, [Environment]::NewLine + $css, $utf8)
Write-Host 'DAAP_THEME_APPLIED=true'
Write-Host "BACKUP=$backup"
npm run typecheck
if ($LASTEXITCODE -ne 0) { throw 'TYPECHECK_FAILED' }
npm run test
if ($LASTEXITCODE -ne 0) { throw 'TEST_FAILED' }
npm run build
if ($LASTEXITCODE -ne 0) { throw 'BUILD_FAILED' }
Write-Host 'ALL_CHECKS_PASSED=true'

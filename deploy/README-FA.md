# استقرار امن DAAP روی VPS لینوکس

این بسته برای اجرای برنامه Next.js همراه PostgreSQL داخلی و HTTPS خودکار Caddy آماده شده است. پایگاه داده به اینترنت عمومی منتشر نمی‌شود و فقط سرویس برنامه به آن دسترسی دارد.

## پیش‌نیازهای سرور

- VPS لینوکسی با Ubuntu 22.04/24.04 یا توزیع سازگار
- Docker Engine و افزونه Docker Compose
- یک دامنه یا زیردامنه مانند `app.example.com`
- رکورد DNS از نوع A که به IP عمومی VPS اشاره کند
- بازبودن ورودی TCP روی پورت‌های 80 و 443؛ برای HTTP/3 پورت UDP 443 نیز استفاده می‌شود

برای DAAP از هاست اشتراکی PHP/cPanel استفاده نکنید؛ برنامه به اجرای دائمی Node.js و قابلیت‌های سمت سرور Next.js نیاز دارد.

## آماده‌سازی تنظیمات محرمانه

در پوشه اصلی مخزن روی VPS، فایل نمونه را کپی کنید:

```bash
cp deploy/env.production.example deploy/env.production
chmod 600 deploy/env.production
```

مقادیر فایل `deploy/env.production` را روی خود سرور تنظیم کنید. این فایل عمداً در Git ثبت نمی‌شود.

برای ساخت دو مقدار تصادفی و URL-safe، روی VPS دستور زیر را دو بار جداگانه اجرا کنید و خروجی‌ها را در `POSTGRES_PASSWORD` و `BETTER_AUTH_SECRET` قرار دهید:

```bash
openssl rand -hex 32
```

برای `DAAP_DOMAIN` دامنه‌ای را وارد کنید که رکورد DNS آن به همین VPS اشاره می‌کند. رمز پایگاه داده و کلید Better Auth باید متفاوت باشند. هیچ‌کدام را در GitHub، پیام عمومی یا فایل‌های قابل انتشار قرار ندهید.

## راه‌اندازی

پس از نصب Docker و تنظیم DNS و فایل محرمانه، از پوشه اصلی مخزن اجرا کنید:

```bash
docker compose --env-file deploy/env.production -f deploy/compose.yml up -d --build
```

در اولین اجرا، سرویس برنامه پس از آماده‌شدن PostgreSQL، مهاجرت‌های SQL موجود را اجرا می‌کند و سپس Next.js را بالا می‌آورد. Caddy گواهی HTTPS را برای دامنه تنظیم‌شده دریافت و تمدید می‌کند؛ پورت‌های 80 و 443 باید از اینترنت قابل دسترسی باشند.

بررسی وضعیت سرویس‌ها:

```bash
docker compose --env-file deploy/env.production -f deploy/compose.yml ps
```

مشاهده گزارش اجرا:

```bash
docker compose --env-file deploy/env.production -f deploy/compose.yml logs --tail=100 app caddy
```

پس از آماده‌شدن TLS، این نشانی باید وضعیت اتصال را برگرداند:

```text
https://app.example.com/api/health
```

به‌جای `app.example.com` دامنه واقعی خود را قرار دهید. مقدار `database: connected` نشانه اتصال موفق به PostgreSQL است. برای آماده‌شدن کامل ورود با تلفن و ایمیل، webhookهای SMS و ایمیل نیز باید جداگانه در فایل محرمانه تنظیم شوند.

## نکات امنیتی و نگهداری

- پورت PostgreSQL در Compose منتشر نشده است؛ آن را مستقیماً به اینترنت باز نکنید.
- داده پایگاه در volume پایدار `daap_postgres` ذخیره می‌شود. حذف volume باعث ازبین‌رفتن داده‌های پایگاه می‌شود.
- برای خاموش‌کردن سرویس‌ها از `docker compose down` استفاده کنید؛ از گزینه `-v` استفاده نکنید.
- پیش از هر ارتقا، از volume پایگاه داده نسخه پشتیبان خارج از VPS تهیه کنید و بازیابی نسخه پشتیبان را دوره‌ای آزمایش کنید.
- اجرای migration در شروع کانتینر برنامه انجام می‌شود؛ در استقرار چندنمونه‌ای باید migration به job مستقل یک‌باره منتقل شود.
- فعال‌بودن HTTPS شرط استفاده امن از PWA و WebView اندروید است.
- این بسته هنوز سرور یا DNS واقعی را تغییر نمی‌دهد و جایگزین تنظیم کلیدها، اتصال webhookها، پشتیبان‌گیری و آزمون روی VPS نیست.

## به‌روزرسانی نسخه

پس از دریافت نسخه تأییدشده روی سرور، از پوشه اصلی مخزن اجرا کنید:

```bash
docker compose --env-file deploy/env.production -f deploy/compose.yml up -d --build
```

این دستور کانتینرها را با کد فعلی بازسازی می‌کند و volume پایگاه را نگه می‌دارد.

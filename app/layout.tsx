import type { Metadata, Viewport } from 'next';
import './globals.css';
import './paper-workspace.css';
import ServiceWorkerRegister from './ServiceWorkerRegister';

export const metadata: Metadata = {
  title: 'داپ | دفتر الکترونیک پَلمه',
  description: 'داپ، دفتر الکترونیک پَلمه؛ دفتر یادداشت و دست‌نویسی هوشمند با کاغذهای قابل تنظیم، ذخیره‌سازی محلی و آفلاین',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [{ url: '/daap-logo.png', sizes: '318x311', type: 'image/png' }],
    apple: [{ url: '/daap-logo.png', sizes: '318x311', type: 'image/png' }],
  },
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'داپ' },
};

export const viewport: Viewport = {
  themeColor: '#081d40',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="fa" dir="rtl"><body><ServiceWorkerRegister />{children}</body></html>;
}

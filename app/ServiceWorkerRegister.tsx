'use client';

import { useEffect } from 'react';

export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    // A service worker is meaningful for the production build. Keeping it out
    // of Next.js dev mode avoids caching HMR and development responses.
    if (process.env.NODE_ENV !== 'production') return;

    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((registration) => registration.update().catch(() => undefined))
      .catch((error) => console.error('Service worker registration failed', error));
  }, []);

  return null;
}

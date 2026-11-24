'use client';

import { useEffect } from 'react';

export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    // A previously installed production service worker can remain active when
    // the same origin is later opened with "npm run dev". Its cache-first asset
    // handler can then serve stale CSS/JS to the development page.
    if (process.env.NODE_ENV === 'development') {
      const isDaapWorker = (scriptURL: string | undefined) => {
        if (!scriptURL) return false;
        try {
          const url = new URL(scriptURL);
          return url.origin === window.location.origin && url.pathname === '/sw.js';
        } catch {
          return false;
        }
      };

      const controlledByDaapWorker = isDaapWorker(navigator.serviceWorker.controller?.scriptURL);
      navigator.serviceWorker.getRegistrations()
        .then(async (registrations) => {
          const daapRegistrations = registrations.filter((registration) =>
            [registration.active, registration.waiting, registration.installing]
              .some((worker) => isDaapWorker(worker?.scriptURL)),
          );

          if (daapRegistrations.length === 0) return;
          await Promise.all(daapRegistrations.map((registration) => registration.unregister()));

          // Unregistering does not detach the current document from its
          // controller. Reload once so development assets are fetched directly.
          if (controlledByDaapWorker) window.location.reload();
        })
        .catch((error) => console.error('Could not disable the DAAP service worker in development', error));

      return;
    }

    // A service worker is meaningful for the production build. Keeping it out
    // of Next.js dev mode avoids caching HMR and development responses.
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((registration) => registration.update().catch(() => undefined))
      .catch((error) => console.error('Service worker registration failed', error));
  }, []);

  return null;
}

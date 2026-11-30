const CACHE_PREFIX = 'daftar-';
const CACHE_NAME = 'daftar-shell-v28';
const APP_ROOT = '/';
const OFFLINE_FALLBACK = '/offline.html';
const PRIVATE_PAGE_PREFIXES = ['/account', '/admin'];

function isPrivatePagePath(pathname) {
  return PRIVATE_PAGE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

async function precacheOptionalAsset(cache, assetUrl) {
  try {
    const response = await fetch(assetUrl, { cache: 'reload', credentials: 'same-origin' });
    if (response.ok && response.type === 'basic') {
      await cache.put(assetUrl, response.clone());
      return true;
    }
  } catch (error) {
    console.warn('[DAAP SW] Optional asset was not precached:', assetUrl, error);
  }
  return false;
}

async function cacheHtmlAssets(htmlResponse, cache) {
  try {
    const html = await htmlResponse.clone().text();
    const urls = new Set();
    const attributePattern = /(?:src|href)=["']([^"']+)["']/gi;
    let match;

    while ((match = attributePattern.exec(html)) !== null) {
      try {
        const assetUrl = new URL(match[1], self.location.origin);
        if (assetUrl.origin === self.location.origin && assetUrl.pathname.startsWith('/_next/static/')) {
          urls.add(assetUrl.href);
        }
      } catch {
        // Ignore malformed or unsupported asset URLs.
      }
    }

    await Promise.allSettled([...urls].map(async (assetUrl) => {
      const response = await fetch(assetUrl, { credentials: 'same-origin' });
      if (response.ok && response.type === 'basic') {
        await cache.put(assetUrl, response.clone());
      }
    }));
  } catch (error) {
    console.warn('[DAAP SW] Could not precache page assets:', error);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);

    // The offline fallback is essential for installation; optional assets must
    // never prevent the worker from installing on a restricted/slow connection.
    await cache.add(OFFLINE_FALLBACK);
    await Promise.all([
      precacheOptionalAsset(cache, '/daap-logo.png'),
      // DOCX import can load this later when online if initial precaching fails.
      precacheOptionalAsset(cache, '/vendor/jszip.min.js'),
    ]);

    // Cache the app document and its Next.js build assets on first online install.
    try {
      const response = await fetch(APP_ROOT, { cache: 'reload', credentials: 'same-origin' });
      if (response.ok && response.type === 'basic') {
        await cache.put(APP_ROOT, response.clone());
        await cacheHtmlAssets(response, cache);
      }
    } catch (error) {
      console.warn('[DAAP SW] App shell will be cached after the first successful visit:', error);
    }

    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Do not cache Next.js development/HMR or server-component transport requests.
  if (url.pathname.includes('/_next/webpack-hmr') || url.searchParams.has('_rsc')) return;

  if (request.mode === 'navigate') {
    // Account and admin HTML can contain private user, subscription, payment,
    // or organization data. Never put these pages in Cache Storage or serve a
    // previously cached copy after logout / on a shared device.
    if (isPrivatePagePath(url.pathname)) {
      event.respondWith((async () => {
        try {
          return await fetch(request, { cache: 'no-store' });
        } catch {
          const cache = await caches.open(CACHE_NAME);
          return (await cache.match(OFFLINE_FALLBACK));
        }
      })());
      return;
    }

    // Only the public notebook shell and its static assets are eligible for
    // offline navigation caching.
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(request);
        if (response.ok && response.type === 'basic') {
          await cache.put(APP_ROOT, response.clone());
          if (url.pathname !== APP_ROOT) await cache.put(request, response.clone());
          await cacheHtmlAssets(response, cache);
        }
        return response;
      } catch {
        return (await cache.match(request))
          || (await cache.match(APP_ROOT))
          || (await cache.match(OFFLINE_FALLBACK));
      }
    })());
    return;
  }

  // Cache same-origin app assets after a successful response. Hashed Next.js
  // build assets are immutable for this build and can be served cache-first.
  const isBuildAsset = url.pathname.startsWith('/_next/static/');
  const isAppAsset = isBuildAsset
    || url.pathname === '/manifest.webmanifest'
    || url.pathname === '/daap-logo.png'
    || url.pathname === '/sw.js'
    || url.pathname === '/vendor/jszip.min.js'
    || url.pathname === OFFLINE_FALLBACK;

  if (isAppAsset) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) return cached;

      const response = await fetch(request);
      if (response.ok && response.type === 'basic') {
        await cache.put(request, response.clone());
      }
      return response;
    })());
  }
});

/* Tactile Studio Service Worker (W2.7a)
 * Strict Privacy, Cache Isolation & Safe Multi-Window Update Policy:
 * - ONLY caches same-origin static app shell resources.
 * - NEVER caches blob:, data:, cross-origin, POST, or user image content.
 * - Each Service Worker version reads/writes ONLY its own CACHE_NAME.
 * - NEVER calls skipWaiting() during install or on forced cross-tab messages.
 *   Updates remain in "waiting" state until ALL old clients have safely exited,
 *   guaranteeing zero forced reloads, zero lost jobs, zero interrupted audio,
 *   and zero premature cache eviction across multiple windows.
 */

const CACHE_NAME = 'tactile-studio-shell-dev';
const APP_SHELL_URLS = [
  '/',
  '/manifest.webmanifest',
  '/icons/icon-192.svg',
  '/icons/icon-512.svg',
  '/icons/icon-maskable.svg',
];
// Replaced at build time by tactilePwaPrecachePlugin in vite.config.ts with all
// hashed /assets/*.{js,css} chunks (including lazy /play/shredly) for 100% offline cold start.
const EXTRA_PRECACHE_ASSETS = [];

function isCacheableStaticRequest(request, url) {
  if (request.method !== 'GET') return false;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.origin !== self.location.origin) return false;
  return (
    url.pathname === '/' ||
    url.pathname === '/index.html' ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/')
  );
}

self.addEventListener('install', (event) => {
  // Atomic precache: if any asset fails to fetch, delete ONLY this failed
  // version's cache entry and reject install so the existing active SW and
  // its cache remain completely intact.
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const urls = [...new Set([...APP_SHELL_URLS, ...EXTRA_PRECACHE_ASSETS])];
      try {
        await cache.addAll(urls);
      } catch (err) {
        await caches.delete(CACHE_NAME);
        throw err;
      }
    }),
  );
});

self.addEventListener('activate', (event) => {
  // Runs on first install (claims uncontrolled page so immediate offline entry
  // to /play/shredly works) OR after ALL clients of the previous SW have exited.
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('tactile-studio-shell-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Strictly ignore blob:, data:, chrome-extension:, and cross-origin requests
  if (url.origin !== self.location.origin) return;

  // SPA navigation requests (e.g. /, /play/shredly):
  // network-first, falling back ONLY to this SW version's cached '/' shell.
  // Re-wrap if a host returned a redirected response (e.g. /index.html -> /).
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = (await cache.match('/')) || (await cache.match('/index.html'));
        if (cached && cached.redirected) {
          return new Response(await cached.blob(), {
            status: cached.status,
            statusText: cached.statusText,
            headers: cached.headers,
          });
        }
        return cached;
      }),
    );
    return;
  }

  if (!isCacheableStaticRequest(request, url)) return;

  // Strictly scope lookups and writes to THIS Service Worker's CACHE_NAME
  // so old and new versions never mix cached assets.
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(url.pathname, { ignoreSearch: true });
      if (cached) return cached;
      const response = await fetch(request);
      const ct = response.headers.get('content-type') || '';
      const isHtmlForAsset = url.pathname.startsWith('/assets/') && ct.includes('text/html');
      if (response && response.status === 200 && response.type === 'basic' && !isHtmlForAsset) {
        await cache.put(url.pathname, response.clone());
      }
      return response;
    }),
  );
});

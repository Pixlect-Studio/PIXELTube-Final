/* PIXELTube service worker
   - caches the app JS (cache-first)
   - caches the app shell (HTML, CSS, icons) so the installed app opens
     without a network
   - keeps the offline video download range handler
*/
const CACHE_NAME = 'pixeltube-app-js-v36';
const SHELL_CACHE = 'pixeltube-shell-v36';

/* Config scripts must never be served from the cache without revalidating.
   firebase-configs.js used to be stored cache-first, so a rotated Firebase
   key or API base kept the old values until the user hard-refreshed. These
   are fetched network-first and only fall back to cache when offline. */
const LIVE_SCRIPTS = new Set([
  '/js/firebase-configs.js',
  '/js/env.js'
]);

const APP_SCRIPTS = [
  './js/main.js?v=127',
  './js/helpers.js',
  './js/storage.js?v=108',
  './js/firebase-configs.js',
  './js/env.js',
  './js/boot.js?v=105',
  './js/boot-cinema.js?v=101',
  './js/channel.js?v=2',
  './js/sec.js?v=32',
  './js/studio.js',
  './js/legal.js',
  './js/offline.js?v=2',
  './js/coins.js?v=4',
  './js/login.js?v=102',
  './js/settings.js?v=103',
  './js/game.js?v=2',
  './js/apps.js?v=104',
  './js/embeds.js?v=1',
  './js/ai.js?v=102'
];

const SHELL_ASSETS = [
  './',
  './index.html',
  './styles/styles.css?v=116',
  './logo.png',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const [appCache, shellCache] = await Promise.all([
      caches.open(CACHE_NAME),
      caches.open(SHELL_CACHE)
    ]);
    /* Cache each URL independently: a single 404 must not abort the install. */
    await Promise.all([
      ...APP_SCRIPTS.map(url => appCache.add(url).catch(() => {})),
      ...SHELL_ASSETS.map(url => shellCache.add(url).catch(() => {}))
    ]);
    await self.skipWaiting();
  })());
});

/* The page asks a waiting worker to take over immediately (auto-update). */
self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => (key.startsWith('pixeltube-app-js-') || key.startsWith('pixeltube-shell-')) &&
                       key !== CACHE_NAME && key !== SHELL_CACHE)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

function isShellAsset(pathname) {
  return pathname === '/logo.png' ||
    pathname === '/manifest.webmanifest' ||
    pathname.endsWith('/favicon.ico') ||
    pathname.startsWith('/styles/') ||
    pathname.startsWith('/icons/');
}

self.addEventListener('fetch', event => {
  const requestUrl = new URL(event.request.url);
  if (event.request.method !== 'GET' || requestUrl.origin !== self.location.origin) return;

  /* --- offline video downloads (with range support) --- */
  if (requestUrl.pathname.startsWith('/__pixeltube_offline__/')) {
    event.respondWith(caches.open('pixeltube-video-downloads-v1')
      .then(cache => cache.match(new Request(event.request.url)))
      .then(async response => {
        if (!response) return new Response('Offline download not found', { status: 404 });
        const range = event.request.headers.get('range')?.match(/^bytes=(\d*)-(\d*)$/);
        const size = Number(response.headers.get('content-length'));
        if (!range || !size || !response.body) return response;

        const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
        const end = range[2] && range[1] ? Math.min(size - 1, Number(range[2])) : size - 1;
        if (start > end || start >= size) {
          return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
        }

        const reader = response.body.getReader();
        const parts = [];
        let offset = 0;
        let remaining = end - start + 1;
        while (remaining > 0) {
          const { value, done } = await reader.read();
          if (done) break;
          const chunkStart = offset;
          const chunkEnd = chunkStart + value.length;
          offset = chunkEnd;
          const from = Math.max(0, start - chunkStart);
          const to = Math.min(value.length, end + 1 - chunkStart);
          if (to > from) {
            const part = value.slice(from, to);
            parts.push(part);
            remaining -= part.length;
          }
          if (offset > end) {
            await reader.cancel();
            break;
          }
        }
        const headers = new Headers(response.headers);
        headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
        headers.set('Content-Length', String(end - start + 1));
        headers.set('Accept-Ranges', 'bytes');
        return new Response(new Blob(parts), { status: 206, headers });
      }));
    return;
  }

  /* --- config scripts: network-first so edits apply on the next load --- */
  if (LIVE_SCRIPTS.has(requestUrl.pathname)) {
    event.respondWith(caches.open(CACHE_NAME).then(async cache => {
      try {
        const response = await fetch(event.request, { cache: 'no-store' });
        if (response && response.ok) await cache.put(event.request, response.clone()).catch(() => {});
        return response;
      } catch (error) {
        const cached = await cache.match(event.request, { ignoreSearch: true });
        if (cached) return cached;
        throw error;
      }
    }));
    return;
  }

  /* --- app JS: cache-first (URLs carry a ?v= build stamp) --- */
  if (requestUrl.pathname.startsWith('/js/') && requestUrl.pathname.endsWith('.js')) {
    event.respondWith(caches.open(CACHE_NAME).then(async cache => {
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    }));
    return;
  }

  /* --- navigations: network-first, fall back to the cached shell ---
     no-store: the HTML must never come from the browser HTTP cache, otherwise
     a deploy (new ?v= stamps) is invisible until a hard refresh. */
  if (event.request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        const response = await fetch(event.request, { cache: 'no-store' });
        if (response.ok) await cache.put(event.request, response.clone());
        return response;
      } catch (error) {
        const cached = await cache.match(event.request, { ignoreSearch: true });
        if (cached) return cached;
        return (await cache.match('./index.html')) || (await cache.match('./')) ||
          new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
      }
    })());
    return;
  }

  /* --- CSS / icons / manifest: network-first, cache for offline --- */
  if (isShellAsset(requestUrl.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        const response = await fetch(event.request);
        if (response.ok) await cache.put(event.request, response.clone());
        return response;
      } catch (error) {
        const cached = await cache.match(event.request, { ignoreSearch: true });
        return cached || new Response('', { status: 504 });
      }
    })());
  }
});

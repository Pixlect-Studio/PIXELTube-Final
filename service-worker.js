/* PIXELTube service worker
   - caches the app JS (cache-first)
   - caches the app shell (HTML, CSS, icons) so the installed app and the
     offline Arcade open without a network
   - keeps the offline video download range handler
*/
const CACHE_NAME = 'pixeltube-app-js-v26';
const SHELL_CACHE = 'pixeltube-shell-v26';

const APP_SCRIPTS = [
  './js/main.js?v=105',
  './js/helpers.js',
  './js/storage.js?v=106',
  './js/env.js',
  './js/boot.js?v=105',
  './js/boot-cinema.js?v=101',
  './js/channel.js',
  './js/sec.js?v=32',
  './js/studio.js',
  './js/legal.js',
  './js/offline.js',
  './js/login.js?v=101',
  './js/settings.js?v=103',
  './js/arcade.js?v=102',
  './js/apps.js?v=104',
  './js/ai.js?v=101'
];

const SHELL_ASSETS = [
  './',
  './index.html',
  './arcade.html',
  './styles/styles.css?v=109',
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

  /* --- app JS: cache-first --- */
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

  /* --- navigations: network-first, fall back to the cached shell --- */
  if (event.request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        const response = await fetch(event.request);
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

  /* --- CSS / icons / manifest: stale-while-revalidate --- */
  if (isShellAsset(requestUrl.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      const cached = await cache.match(event.request, { ignoreSearch: true });
      const network = fetch(event.request).then(response => {
        if (response.ok) cache.put(event.request, response.clone());
        return response;
      }).catch(() => null);
      if (cached) return cached;
      const response = await network;
      return response || new Response('', { status: 504 });
    })());
  }
});

/* Generated into dist/sw.js with the exact file list and hash of this build. */
const scope = self.registration.scope;
const namespace = `brace:${scope}:`;
const name = namespace + '__BUILD_ID__';
const files = /* BUILD_FILES */ [];
const assets = new Set(files.map(path => new URL(path, scope).href));
const entry = new URL('index.html', scope).href;
self.addEventListener('message', event => { if (event.data?.type === 'RICETTARIO_ACTIVATE') self.skipWaiting(); });

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(name);
    try {
      await cache.addAll([...assets].map(url => new Request(url, {cache: 'reload'})));
    } catch (error) {
      await caches.delete(name);
      throw error;
    }
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(namespace) && key !== name).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  const url = new URL(request.url);
  url.search = '';
  url.hash = '';
  const isEntry = request.mode === 'navigate' && (url.href === entry || url.href === scope);
  if (!isEntry && !assets.has(url.href) && !url.pathname.endsWith('.webp')) return;
  event.respondWith((async () => {
    if (url.pathname.endsWith('.webp')) {
      return (await caches.match(url.href, {cacheName:'ricettario.approved-photos.v1'})) ||
        (await caches.match(url.href, {cacheName:'ricettario.demo-photos.v1'})) || fetch(request);
    }
    const cache = await caches.open(name);
    return (await cache.match(isEntry ? entry : url.href)) || fetch(request);
  })());
});

// Serve as /sw.js only when restoring the site that predates the PWA.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const prefix = 'brace:' + self.registration.scope + ':';
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) || key === 'ricettario.public-photos.v1') await caches.delete(key);
    }
    await self.registration.unregister();
  })());
});

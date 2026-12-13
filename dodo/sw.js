// Ancienne adresse de CN Genius : ce service worker se retire et efface son cache.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(k => Promise.all(k.filter(x => x.startsWith('kevmag-gestion-')).map(x => caches.delete(x))))
    .then(() => self.registration.unregister())
    .then(() => self.clients.matchAll())
    .then(cl => cl.forEach(c => c.navigate('../cn-genius/'))));
});

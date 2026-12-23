// Inkwheel service worker: caches the app shell and the last 3 worlds' track files (Client UI spec).
const SHELL = 'iw-shell-v1';
const TRACKS = 'iw-tracks-v1';
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/manifest.webmanifest', '/icon.svg'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL && k !== TRACKS).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/v1/') || url.pathname.startsWith('/game') || url.pathname.startsWith('/rt')) return;
  if (url.pathname.startsWith('/tracks/')) {
    e.respondWith(
      caches.open(TRACKS).then(async (c) => {
        const hit = await c.match(e.request);
        if (hit) return hit;
        const res = await fetch(e.request);
        if (res.ok) {
          await c.put(e.request, res.clone());
          // Keep the tracks of the last 3 worlds used.
          const keys = await c.keys();
          const worlds = [...new Set(keys.map((k) => new URL(k.url).pathname.slice(8, 11)))];
          if (worlds.length > 3) for (const k of keys) if (new URL(k.url).pathname.slice(8, 11) === worlds[0]) await c.delete(k);
        }
        return res;
      }),
    );
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    // Hashed build files never change.
    e.respondWith(caches.open(SHELL).then(async (c) => (await c.match(e.request)) ?? fetch(e.request).then((r) => (r.ok && c.put(e.request, r.clone()), r))));
    return;
  }
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).catch(() => caches.match('/')));
});
self.addEventListener('push', (e) => {
  const d = e.data ? e.data.json() : {};
  e.waitUntil(self.registration.showNotification(d.title || 'Inkwheel', { body: d.body || '', icon: '/icon.svg', tag: d.tag, data: { url: d.url || '/' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((ws) => (ws[0] ? ws[0].focus().then((w) => w.navigate(url)) : self.clients.openWindow(url))));
});

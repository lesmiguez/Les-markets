/* NEXUS service worker. Built by vite.config.ts, which injects the precache list. */
const VERSION = '__VERSION__';
const SHELL = `nexus-shell-${VERSION}`;
const RUNTIME = 'nexus-runtime';
const PRECACHE = "__PRECACHE__";

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(SHELL)
      .then((c) => Promise.all(PRECACHE.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => undefined))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('nexus-shell-') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Third-party API calls are cached by the app's own data engine (IndexedDB),
  // which knows each source's freshness rules. The worker only handles same-origin.
  if (url.origin !== self.location.origin) return;
  // Latency probes carry an `nx` marker and must really cross the network.
  if (url.searchParams.has('nx')) return;

  // Market snapshot: network first so a new publish is seen, cache as fallback.
  if (url.pathname.includes('/data/')) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(RUNTIME).then((c) => c.put(url.pathname, copy));
          }
          return res;
        })
        .catch(() => caches.match(url.pathname).then((r) => r || Response.error())),
    );
    return;
  }

  // Navigations: serve the cached shell immediately, refresh it in the background.
  if (req.mode === 'navigate') {
    e.respondWith(
      caches.match('index.html', { ignoreVary: true }).then((cached) => {
        const net = fetch(req)
          .then((res) => {
            if (res.ok) caches.open(SHELL).then((c) => c.put('index.html', res.clone()));
            return res.clone();
          })
          .catch(() => cached || Response.error());
        return cached || net;
      }),
    );
    return;
  }

  // Hashed assets and static files: cache first.
  e.respondWith(
    caches.match(req, { ignoreSearch: true, ignoreVary: true }).then(
      (cached) =>
        cached ||
        fetch(req).then((res) => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(SHELL).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((list) => (list[0] ? list[0].focus() : self.clients.openWindow('./'))),
  );
});

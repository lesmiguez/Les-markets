// Lets Home OS open instantly and show a clear offline screen. Device data is never cached:
// a cached status could be mistaken for a current one.
const SHELL = 'home-os-shell-v1';
const FILES = ['/', '/css/app.css', '/js/app.js', '/js/ui.js', '/js/api.js', '/js/store.js', '/js/router.js', '/js/devices.js',
  '/js/views/auth.js', '/js/views/home.js', '/js/views/security.js', '/js/views/climate.js', '/js/views/lighting.js',
  '/js/views/cameras.js', '/js/views/activity.js', '/js/views/automations.js', '/js/views/settings.js',
  '/vendor/simplewebauthn-browser.js', '/fonts/manrope-latin.woff2', '/icon.svg', '/manifest.webmanifest'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (/^\/(api|oauth|hooks)\//.test(url.pathname)) return;
  // Network first, so updates arrive immediately; the cached shell is only a fallback.
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(e.request.mode === 'navigate' ? '/' : e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request.mode === 'navigate' ? '/' : e.request)));
});

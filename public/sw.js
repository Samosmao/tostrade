// Tos Trade service worker.
// 1. Network-first for /app (with 4s timeout) so new Next.js deploys never serve stale HTML pointing to removed JS chunks.
// 2. Falls back to cached shell or offline page when truly offline.
// 3. Handles Web Push notifications for signals and pre-news AI alerts.
const CACHE = 'tos-trade-offline-v2';
const SHELL = 'tos-trade-shell-v3';
const OFFLINE = '/offline.html';
const APP = '/app';

async function fetchWithTimeout(request, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(request, { signal: controller.signal, cache: 'no-store' });
  } finally {
    clearTimeout(timer);
  }
}

async function appShell(event) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetchWithTimeout(event.request, 4500);
    if (res.ok && res.type === 'basic') {
      event.waitUntil(cache.put(APP, res.clone()).catch(() => undefined));
    }
    return res;
  } catch {
    const saved = await cache.match(APP);
    if (saved) return saved;
    return caches.match(OFFLINE);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([OFFLINE, '/icons/icon-192.png'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => ![CACHE, SHELL].includes(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.mode !== 'navigate' || request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === APP) { event.respondWith(appShell(event)); return; }
  event.respondWith(fetch(request).catch(() => caches.match(OFFLINE)));
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { /* not ours */ }
  const title = typeof data.title === 'string' && data.title ? data.title : 'Tos Trade';
  const url = typeof data.url === 'string' && data.url.startsWith('/') && !data.url.startsWith('//') ? data.url : '/app';
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof data.body === 'string' ? data.body : '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: typeof data.tag === 'string' ? data.tag : undefined,
    data: { url },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/app';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) return client.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});

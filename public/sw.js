// Tos Trade service worker.
// 1. Opens the app at once: the app page is kept on the phone and refreshed in the background. Script files are
//    left to the browser's own cache, which already keeps them and is faster than a second copy here. Prices, signals and account data are never cached; they always come from the server.
// 2. Shows an offline page when a page cannot load.
// 3. Shows push notifications for new signals and opens the app when one is tapped.
const CACHE = 'tos-trade-offline-v1';
const SHELL = 'tos-trade-shell-v2';
const OFFLINE = '/offline.html';
const APP = '/app';

// The app page holds no account data (sign-in is checked after it loads), so the saved copy is shown first
// and replaced by the server's copy for next time.
async function appShell(event) {
  const cache = await caches.open(SHELL);
  const saved = await cache.match(APP);
  const fresh = fetch(event.request).then((res) => {
    if (res.ok && res.type === 'basic') return cache.put(APP, res.clone()).then(() => res);
    return res;
  });
  if (saved) { event.waitUntil(fresh.catch(() => undefined)); return saved; }
  return fresh.catch(() => caches.match(OFFLINE));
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
  // Everything but opening a page goes straight to the network, untouched.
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
  // Only paths inside this site are opened.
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

const CACHE = 'connect-pro-v5';
// Runtime cache holds JS/CSS and other same-origin responses fetched while
// online. It is capped (see trimRuntimeCache) so it cannot grow forever.
// NOTE: CACHE is still bumped by hand on releases — a forgotten bump ships
// stale precached assets. Keep this in step with the app version.
const RUNTIME_CACHE = 'connect-pro-v5-runtime';
const MAX_RUNTIME_ENTRIES = 60;
const ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/favicon.png',
];

// Same-origin built assets referenced by index.html (hashed /assets/*.js|css).
// Discovered at install time so the app shell works offline after first load.
async function discoverBuiltAssets() {
  try {
    const res = await fetch('/');
    if (!res.ok) return [];
    const html = await res.text();
    const urls = new Set();
    const re = /(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g;
    let m;
    while ((m = re.exec(html)) !== null) urls.add(m[1]);
    return [...urls];
  } catch (err) {
    return [];
  }
}

// Delete the oldest runtime entries once the cap is exceeded.
async function trimRuntimeCache() {
  try {
    const cache = await caches.open(RUNTIME_CACHE);
    const keys = await cache.keys();
    if (keys.length > MAX_RUNTIME_ENTRIES) {
      const stale = keys.slice(0, keys.length - MAX_RUNTIME_ENTRIES);
      await Promise.all(stale.map(k => cache.delete(k)));
    }
  } catch (err) { /* cache trimming is best-effort */ }
}

// Install: cache core assets + the built JS/CSS the shell references
self.addEventListener('install', e => {
  e.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(ASSETS);
      const built = await discoverBuiltAssets();
      if (built.length) await cache.addAll(built).catch(() => {});
      await self.skipWaiting();
    })()
  );
});

// Activate: clean old caches (anything that isn't the current pair)
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE && k !== RUNTIME_CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Push: show native notification when server sends a push
self.addEventListener('push', e => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch (err) { data = { title: 'Connect Pro', body: e.data ? e.data.text() : '' }; }

  const title = data.title || 'Connect Pro';
  const options = {
    body: data.body || '',
    icon: data.icon || '/icon.svg',
    badge: '/icon.svg',
    // `type` tells the click handler what this is about: 'sale' notifications
    // carry a ?celebrate=… url, so tapping one replays the celebration overlay.
    data: { url: data.url || '/', type: data.type || 'general' },
    vibrate: [200, 100, 200],
    tag: data.tag || undefined,
    renotify: !!data.tag,
  };

  e.waitUntil(self.registration.showNotification(title, options));
});

// Notification click: if the app is already open, focus it and tell it where to go
// (postMessage is more reliable than client.navigate on installed PWAs); otherwise open it.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const rawUrl = (e.notification.data && e.notification.data.url) || '/';
  const destUrl = new URL(rawUrl, self.location.origin).href;

  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = all.find(c => new URL(c.url).origin === self.location.origin);
    if (existing) {
      try {
        await existing.focus();
        existing.postMessage({ type: 'NOTIFICATION_CLICK', url: rawUrl });
        return;
      } catch (err) { /* fall through to opening a new window */ }
    }
    return self.clients.openWindow(destUrl);
  })());
});

// Fetch: network first, fallback to cache.
// Same-origin JS/CSS and other static assets are cached in the capped runtime
// cache; Supabase/API calls are never cached (always need fresh data).
self.addEventListener('fetch', e => {
  // Skip non-GET and Supabase API calls (always need fresh data)
  if (e.request.method !== 'GET') return;
  if (e.request.url.includes('supabase.co')) return;
  if (e.request.url.includes('/api/')) return;

  e.respondWith(
    fetch(e.request)
      .then(res => {
        // Cache successful same-origin static responses in the runtime cache
        if (res.ok && new URL(e.request.url).origin === self.location.origin) {
          const clone = res.clone();
          caches.open(RUNTIME_CACHE).then(c =>
            c.put(e.request, clone).then(() => trimRuntimeCache())
          );
        }
        return res;
      })
      .catch(() =>
        // Offline: serve from cache or fallback to index.html
        caches.match(e.request).then(cached => cached || caches.match('/index.html'))
      )
  );
});

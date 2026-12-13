// Offline shell for the installed app. The page: network first, the last copy when offline.
// Built files (a hash in their name, so they never change): cache first. Icons, the manifest and
// the legal pages' style: the cached copy at once, refreshed in the background. Everything else,
// including map tiles, Overpass and Supabase, goes straight to the network.
// The app registers this file as sw.js?v=<build>, so every release gets its own cache and the
// old one is deleted.
const CACHE = 'fpv-shell-' + (new URL(location.href).searchParams.get('v') || '0');
const HOME = new URL('./', self.registration.scope).href;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('fpv-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const keep = (key, res) => {
  if (res.ok) {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(key, copy));
  }
  return res;
};

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  if (req.mode === 'navigate') {
    // the app is one page: keep one copy of it, whatever the ?… part says
    const home = url.pathname === new URL(HOME).pathname;
    e.respondWith(
      fetch(req)
        .then((res) => keep(home ? HOME : url.origin + url.pathname, res))
        .catch(() => caches.match(home ? HOME : url.origin + url.pathname).then((r) => r || caches.match(HOME))),
    );
    return;
  }
  if (url.pathname.includes('/assets/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => keep(req, res))));
    return;
  }
  if (/\.(png|webmanifest|css)$/.test(url.pathname)) {
    e.respondWith(
      caches.match(req).then((hit) => {
        const fresh = fetch(req).then((res) => keep(req, res));
        if (hit) {
          e.waitUntil(fresh.catch(() => {}));
          return hit;
        }
        return fresh;
      }),
    );
  }
});

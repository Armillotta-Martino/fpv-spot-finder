// FPV Spot Finder offline support.
// The app itself: network first (so updates arrive), the saved copy when offline.
// Map tiles and satellite snapshots you have looked at: kept so the map still shows with a weak signal.
// Satellite photos of areas saved for offline live in their own cache and are never trimmed.
// Live data (OpenStreetMap search, weather, airspace) is never cached here.
const APP = 'fpv-app-v4', TILES = 'fpv-tiles-v1', OFFLINE = 'fpv-offline-v1', MAX_TILES = 1500;
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js'];
const TILE_HOSTS = /(^|\.)tile\.openstreetmap\.org$|(^|\.)tile\.opentopomap\.org$|^server\.arcgisonline\.com$/;
const STATIC_HOSTS = /^(cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|esm\.sh)$/;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== APP && k !== TILES && k !== OFFLINE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

let puts = 0;
async function trimTiles() {
  if (++puts % 50) return; // check the size now and then, not on every tile
  const c = await caches.open(TILES), keys = await c.keys();
  for (let i = 0; i < keys.length - MAX_TILES; i++) await c.delete(keys[i]); // oldest first
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // the app page: try the network for a few seconds, else the saved copy
  if (req.mode === 'navigate' || (url.origin === location.origin && /\/(index\.html)?$/.test(url.pathname))) {
    e.respondWith((async () => {
      const c = await caches.open(APP);
      try {
        const res = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 6000))]);
        if (res.ok) c.put('./index.html', res.clone());
        return res;
      } catch {
        return (await c.match('./index.html')) || (await c.match('./')) || Response.error();
      }
    })());
    return;
  }

  // icons, manifest, Leaflet and fonts: saved copy first
  if (url.origin === location.origin || STATIC_HOSTS.test(url.hostname)) {
    e.respondWith(caches.open(APP).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }

  // map tiles and satellite snapshots: saved copy first (areas saved for offline too), refreshed from the network when it answers
  if (TILE_HOSTS.test(url.hostname) && !/\/(query|identify)/.test(url.pathname)) {
    e.respondWith(caches.open(TILES).then(async c => {
      const hit = (await c.match(req)) || (await caches.open(OFFLINE).then(o => o.match(req)));
      const net = fetch(req).then(res => {
        if (res.ok) { c.put(req, res.clone()); trimTiles(); }
        return res;
      }).catch(() => hit || Response.error());
      return hit || net;
    }));
  }
});

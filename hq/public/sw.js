/* Plus One HQ service worker: keeps the closer app usable on a weak signal.
   - App pages (/closer...): network first, cached copy when offline.
   - Next.js static assets, fonts, map tiles: cache first (they're immutable or long-lived).
   - Supabase API calls are never cached here; the app queues saves itself (lib/offline.ts). */
const VERSION = "hq-v1";
const PAGES = "pages-" + VERSION, STATIC = "static-" + VERSION, TILES = "tiles-" + VERSION;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(PAGES).then((c) => c.addAll(["/closer", "/closer/leads", "/closer/visits", "/closer/today"]).catch(() => {})));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => !k.endsWith(VERSION)).map((k) => caches.delete(k)))));
  self.clients.claim();
});

async function trimTiles() {
  const c = await caches.open(TILES); const ks = await c.keys();
  for (const k of ks.slice(0, Math.max(0, ks.length - 1500))) await c.delete(k);
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const isTile = /basemaps\.cartocdn\.com|arcgisonline\.com/.test(url.host);
  const isStatic = url.origin === location.origin && (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/") || url.pathname.startsWith("/brand/"));
  const isFont = /fonts\.(googleapis|gstatic)\.com/.test(url.host);
  if (isTile || isStatic || isFont) {
    e.respondWith(caches.open(isTile ? TILES : STATIC).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === "opaque") { c.put(req, res.clone()); if (isTile) trimTiles(); }
      return res;
    }));
    return;
  }
  if (req.mode === "navigate" && url.origin === location.origin && url.pathname.startsWith("/closer")) {
    e.respondWith(fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(PAGES).then((c) => c.put(url.pathname, copy));
      return res;
    }).catch(async () => (await caches.match(url.pathname)) || (await caches.match("/closer")) || Response.error()));
  }
});

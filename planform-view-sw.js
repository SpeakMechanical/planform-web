// Planform Viewer service worker: keeps the viewer, Planform 3D (which builds parts for it) and their scripts so the
// viewer works offline once it has been opened. Network first, so a connected device always gets the current files;
// the cache is only the fallback. Requests to the local server's API are never touched.
importScripts('planform-render.js');
const CACHE = 'planform-view-v1';

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    let extra = [];
    try { const r = await fetch('planform-3d.html', { cache: 'no-cache' }); if (r.ok) extra = self.PlanformRender.scriptSrcs(await r.clone().text()); } catch (_) {}
    const all = [...new Set([...self.PlanformRender.PRECACHE, ...extra])];
    await Promise.all(all.map(u => c.add(new Request(u, { cache: 'no-cache' })).catch(() => {})));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('planform-view-') && k !== CACHE) await caches.delete(k); await self.clients.claim(); })());
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith((async () => {
    try {
      const r = await fetch(e.request);
      if (r.ok && r.type === 'basic') { const c = await caches.open(CACHE); c.put(e.request, r.clone()).catch(() => {}); }
      return r;
    } catch (err) {
      const hit = await caches.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});

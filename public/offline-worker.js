// Registered only after an explicit download. Updating this routing code never
// downloads a build. The page publishes /offline-active in a single cache put.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.cache === 'no-store' || request.headers.has('range')) return;
  const url = new URL(request.url);
  const local = url.origin === self.location.origin;
  const home = local && request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html');
  if (local && !home && !url.pathname.startsWith('/assets/') &&
      !['/favicon.ico', '/favicon.svg', '/apple-touch-icon.png', '/mascot.svg'].includes(url.pathname)) return;
  event.respondWith(serve(request, home));
});

async function serve(request, home) {
  try {
    const marker = await caches.match('/offline-active', { cacheName: 'zx84-offline' });
    if (marker) {
      const { name, previous } = await marker.json();
      const hit = await caches.match(home ? '/' : request, { cacheName: name });
      if (hit) return hit;
      // An already-open tab may still import a chunk from the preceding build.
      if (previous && new URL(request.url).origin === self.location.origin && !home) {
        const old = await caches.match(request, { cacheName: previous });
        if (old) return old;
      }
    }
  } catch {
    // Storage can disappear when the user clears site data.
  }
  return fetch(request);
}

const CACHE_NAME = 'logic-octopus-v16.31';
const ASSETS = [
  "./index.html",
  "./manifest.json",
  "./icons/icon.svg",
  "./icons/icon-maskable.svg"
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const scopeUrl = new URL(self.registration.scope);
    const indexUrl = new URL("./index.html", scopeUrl).href;
    const indexResponse = await fetch(indexUrl);
    if (!indexResponse.ok) {
      throw new Error(`Unable to precache app shell: HTTP ${indexResponse.status}`);
    }

    await cache.put(indexUrl, indexResponse.clone());
    const html = await indexResponse.text();
    const htmlAssets = [...html.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi)]
      .map((match) => match[1]);

    // The source-branch site uses /src and /index.css; a Vite build uses
    // hashed /assets chunks. Discover both from index.html instead of hardcoding
    // one deployment layout into the service worker.
    const candidates = [...new Set([...ASSETS, ...htmlAssets])];
    await Promise.allSettled(candidates.map(async (assetPath) => {
      const assetUrl = new URL(assetPath, indexUrl);
      if (
        assetUrl.origin !== scopeUrl.origin ||
        !assetUrl.href.startsWith(scopeUrl.href) ||
        assetUrl.href === indexUrl
      ) {
        return;
      }

      const response = await fetch(assetUrl.href);
      if (response.ok && response.type === "basic") {
        await cache.put(assetUrl.href, response.clone());
      }
    }));
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    await self.clients.claim();
    const keyList = await caches.keys();
    // CacheStorage is shared by the whole origin. Only retire this app's old caches.
    await Promise.all(keyList.map((key) => {
      if (key.startsWith('logic-octopus-') && key !== CACHE_NAME) {
        return caches.delete(key);
      }
    }));
  })());
});

self.addEventListener('fetch', (e) => {
  const request = e.request;
  const requestUrl = new URL(request.url);
  const scopeUrl = new URL(self.registration.scope);

  // Leave external requests, non-GET requests, and requests outside this app's
  // GitHub Pages subpath untouched.
  if (
    request.method !== 'GET' ||
    requestUrl.origin !== scopeUrl.origin ||
    !requestUrl.href.startsWith(scopeUrl.href)
  ) {
    return;
  }

  e.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Static app-shell assets are cacheable across equivalent same-origin
    // requests even when the preview/CDN adds Vary: Origin to the response.
    // The app cache contains only this app's public shell and static data.
    const cached = await cache.match(request, {
      ignoreSearch: true,
      ignoreVary: true,
    });
    const networkFirst = [
      "document",
      "script",
      "style",
      "worker",
      "sharedworker",
      "manifest"
    ].includes(request.destination);

    // Revalidate executable assets and HTML on every online visit so a new Pages
    // commit is not hidden behind an old cache. Static data remains cache-first.
    if (cached && !networkFirst) return cached;

    try {
      const response = await fetch(request, networkFirst ? { cache: "no-cache" } : {});
      if (response.ok && response.type === 'basic') {
        // Replace older query-string variants so offline matching returns the newest file.
        try {
          await cache.delete(request, { ignoreSearch: true });
          await cache.put(request, response.clone());
        } catch (cacheError) {
          // Keep the online response usable even when the browser cannot cache it.
        }
      }
      return response;
    } catch (error) {
      if (cached) return cached;

      // Only document navigations may fall back to the app shell. Returning HTML
      // for a failed JS/data request would mask the real network error.
      if (request.mode === 'navigate') {
        const fallback = await cache.match(new URL('./index.html', scopeUrl).href);
        if (fallback) return fallback;
      }
      return Response.error();
    }
  })());
});

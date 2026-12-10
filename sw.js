const CACHE_NAME = 'logic-octopus-v16.24';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './index.css',
  './src/main.js',
  './src/agent.js',
  './src/batcher.js',
  './src/BitIntel.js',
  './src/bus.js',
  './src/DataIngestor.js',
  './src/engine.js',
  './src/memory.js',
  './src/structs.js',
  './src/swarm.js',
  './src/ToolForge.js',
  './src/UI.js',
  './src/utils.js',
  './src/vfs.js',
  './src/VM.js',
  './src/cognition/GoalManager.js',
  './src/cognition/MemoryCondenser.js',
  './src/cognition/MetaprocessManager.js',
  './src/HierarchicalBinder.js',
  './src/FileExplorer.js',
  './src/cognition/BitwiseRL.js',
  './src/ui/BackupView.js',
  './src/ui/ChatView.js',
  './src/ui/Icons.js',
  './src/ui/LatticeView.js',
  './src/ui/SettingsView.js',
  './src/ui/SidebarView.js',
  './src/ui/SwarmView.js',
  './src/ui/TabManager.js',
  './src/ui/TerminalView.js',
  './src/ui/ToolsView.js',
  './src/ui/ViewManager.js',
  './src/tools/FSTools.js',
  './src/tools/LogicTools.js',
  './src/tools/MathTools.js',
  './src/tools/SwarmTools.js',
  './src/tools/WebTools.js',
  './icons/icon-72.png',
  './icons/icon.svg',
  './icons/icon-maskable.svg'
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
});

self.addEventListener('activate', (e) => {
  self.clients.claim();
  e.waitUntil(
    caches.keys().then((keyList) => {
      // CacheStorage is shared by the whole origin. Only retire this app's old caches.
      return Promise.all(keyList.map((key) => {
        if (key.startsWith('logic-octopus-') && key !== CACHE_NAME) {
          return caches.delete(key);
        }
      }));
    })
  );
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
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;

    try {
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') {
        // A storage/quota error must not turn a successful network response into a failure.
        try {
          await cache.put(request, response.clone());
        } catch (cacheError) {
          // Keep the online response usable even when the browser cannot cache it.
        }
      }
      return response;
    } catch (error) {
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

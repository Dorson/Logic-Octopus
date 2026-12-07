const CACHE_NAME = 'logic-octopus-v16.19';
const ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/index.css',
  '/src/main.js',
  '/src/agent.js',
  '/src/batcher.js',
  '/src/BitIntel.js',
  '/src/bus.js',
  '/src/DataIngestor.js',
  '/src/engine.js',
  '/src/memory.js',
  '/src/structs.js',
  '/src/swarm.js',
  '/src/ToolForge.js',
  '/src/UI.js',
  '/src/utils.js',
  '/src/vfs.js',
  '/src/VM.js',
  '/src/cognition/GoalManager.js',
  '/src/cognition/MemoryCondenser.js',
  '/src/cognition/MetaprocessManager.js',
  '/src/HierarchicalBinder.js',
  '/src/FileExplorer.js',
  '/src/cognition/BitwiseRL.js',
  '/src/ui/BackupView.js',
  '/src/ui/ChatView.js',
  '/src/ui/Icons.js',
  '/src/ui/LatticeView.js',
  '/src/ui/SettingsView.js',
  '/src/ui/SidebarView.js',
  '/src/ui/SwarmView.js',
  '/src/ui/TabManager.js',
  '/src/ui/TerminalView.js',
  '/src/ui/ToolsView.js',
  '/src/ui/ViewManager.js',
  '/src/tools/FSTools.js',
  '/src/tools/LogicTools.js',
  '/src/tools/MathTools.js',
  '/src/tools/SwarmTools.js',
  '/src/tools/WebTools.js',
  '/icons/icon-72.png',
  '/icons/icon.svg',
  '/icons/icon-maskable.svg'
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
      return Promise.all(keyList.map((key) => {
        if (key !== CACHE_NAME) {
          return caches.delete(key);
        }
      }));
    })
  );
});

self.addEventListener('fetch', (e) => {
  e.respondWith(
    caches.match(e.request).then((response) => response || fetch(e.request)).catch(() => caches.match('/index.html'))
  );
});

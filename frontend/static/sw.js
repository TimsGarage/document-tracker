/// Documentos service worker — offline app shell + background sync
// Cache name is versioned: bump it whenever the caching strategy changes so
// activate() purges stale entries (a hardcoded name once served old buggy JS
// to clients forever, making deployments invisible to returning users).
const CACHE = 'documentos-v2';
const SHELL = [
  '/',
  '/manifest.webmanifest',
  '/favicon.png',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/config.js',
  'https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600&family=JetBrains+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) =>
      // Cache individually so one failure doesn't abort the whole install
      Promise.allSettled(SHELL.map((url) => c.add(url)))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);

  // Never cache API calls, auth, or WebSocket — always go to network
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) {
    return;
  }

  // Cache Google Fonts (cross-origin) for offline use
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(
      caches.match(e.request).then((cached) => {
        if (cached) return cached;
        return fetch(e.request).then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, clone));
          }
          return res;
        }).catch(() => {
          // Return a minimal fallback CSS if fonts fail offline
          if (url.hostname === 'fonts.googleapis.com') {
            return new Response('/* offline: fonts unavailable */', {
              headers: { 'content-type': 'text/css' },
            });
          }
          throw new Error('offline');
        });
      })
    );
    return;
  }

  // App shell + static assets.
  //
  // Content-hashed immutable bundles (/_app/immutable/...): cache-first is
  // safe — the filename changes with the content, and fresh HTML (see below)
  // references the new hashes.
  //
  // Everything else (navigations, HTML, config.js, icons): NETWORK-FIRST.
  // Cache-first here meant a returning client kept running the previous
  // deployment's JS indefinitely — the fix for a bug never reached the
  // browser. Network-first picks up each new deployment on the next load
  // while still falling back to the cache when offline.
  if (e.request.method === 'GET') {
    const isImmutable = url.origin === location.origin && url.pathname.startsWith('/_app/immutable/');
    if (isImmutable) {
      e.respondWith(
        caches.match(e.request).then((cached) => {
          if (cached) return cached;
          return fetch(e.request).then((res) => {
            if (res.ok) {
              const clone = res.clone();
              caches.open(CACHE).then((c) => c.put(e.request, clone));
            }
            return res;
          });
        })
      );
      return;
    }
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          if (res.ok && url.origin === location.origin) {
            const clone = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, clone));
          }
          return res;
        })
        .catch(() =>
          caches.match(e.request).then((cached) => {
            if (cached) return cached;
            if (e.request.mode === 'navigate') return caches.match('/');
            throw new Error('offline');
          })
        )
    );
  }
});

// Background sync: flush pending ops when connectivity returns
self.addEventListener('sync', (e) => {
  if (e.tag === 'flush-ops') {
    e.waitUntil(flushPendingOps());
  }
});

async function flushPendingOps() {
  const db = await openDB();
  if (!db) return;
  return new Promise((resolve) => {
    const tx = db.transaction('pending-ops', 'readwrite');
    const store = tx.objectStore('pending-ops');
    const req = store.getAll();
    req.onsuccess = async () => {
      const pending = req.result || [];
      for (const entry of pending) {
        try {
          const res = await fetch(entry.url, {
            method: entry.method,
            headers: entry.headers,
            body: entry.body,
            credentials: 'include',
          });
          if (res.ok) store.delete(entry.id);
        } catch { /* still offline, keep for next sync */ }
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

// Open the SAME database the app uses. Do NOT create stores here —
// the app's db.ts owns the schema. If the DB doesn't exist yet, bail.
function openDB() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    const req = indexedDB.open('documentos-offline');
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('pending-ops')) {
        db.close();
        return resolve(null);
      }
      resolve(db);
    };
    req.onerror = () => resolve(null);
    // If the DB doesn't exist, onupgradeneeded fires — don't create anything,
    // just abort so the app creates the full schema on next launch.
    req.onupgradeneeded = () => {
      req.transaction.abort();
      resolve(null);
    };
  });
}

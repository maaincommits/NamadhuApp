// ═══════════════════════════════════════════════════════════════
//  Ibadah PWA — Service Worker
//  Maldives Prayer Times · v3.1.0
// ═══════════════════════════════════════════════════════════════

const APP_VERSION   = '3.1.0';
const STATIC_CACHE  = `ibadah-static-v${APP_VERSION}`;
const DYNAMIC_CACHE = `ibadah-dynamic-v${APP_VERSION}`;
const AZAN_CACHE    = `ibadah-azan-v${APP_VERSION}`;

// ── Assets to pre-cache at install time ─────────────────────────
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/styles.css',
  '/script.js',
  '/manifest.json',

  // Hero wallpapers (served from root — filenames match index.html exactly)
  '/lightwallapaper.jpg',
  '/warmwallpaper.jpg',
  '/night.jpg',
  '/abysswallapaper.jpeg',

  // App icons
  '/icons/icon-72x72.png',
  '/icons/icon-96x96.png',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
];

// ── Hosts / paths that bypass the cache and always go to network ─
const NETWORK_ONLY_PATTERNS = [
  /api\.aladhan\.com/,
  /\/api\//,
  /\/share-target/,
];

// ── Static file extensions that use cache-first strategy ────────
const STATIC_EXTENSIONS = [
  '.js', '.css',
  '.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif', '.ico',
  '.woff', '.woff2', '.ttf', '.otf',
  '.mp3', '.ogg', '.wav',           // Azan audio
];


// ════════════════════════════════════════════════════════════════
//  INSTALL — pre-cache static shell
// ════════════════════════════════════════════════════════════════
self.addEventListener('install', (event) => {
  console.log(`[SW ${APP_VERSION}] Installing…`);

  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => {
      console.log('[SW] Pre-caching static assets');
      // addAll is atomic — if one fails the whole install fails;
      // use individual puts to be resilient to missing optional assets.
      return Promise.allSettled(
        STATIC_ASSETS.map((url) =>
          cache.add(url).catch((err) =>
            console.warn(`[SW] Failed to cache ${url}:`, err)
          )
        )
      );
    })
  );

  // Activate immediately without waiting for old tabs to close
  self.skipWaiting();
});


// ════════════════════════════════════════════════════════════════
//  ACTIVATE — prune old caches
// ════════════════════════════════════════════════════════════════
self.addEventListener('activate', (event) => {
  console.log(`[SW ${APP_VERSION}] Activating…`);

  const VALID_CACHES = new Set([STATIC_CACHE, DYNAMIC_CACHE, AZAN_CACHE]);

  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => !VALID_CACHES.has(key))
          .map((key) => {
            console.log('[SW] Deleting old cache:', key);
            return caches.delete(key);
          })
      )
    )
  );

  // Take control of all open clients without a reload
  self.clients.claim();
});


// ════════════════════════════════════════════════════════════════
//  FETCH — routing logic
// ════════════════════════════════════════════════════════════════
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Only intercept GET requests over HTTP(S)
  if (request.method !== 'GET') return;
  if (!url.protocol.startsWith('http')) return;

  // 1 · Network-only for API calls (prayer time data, etc.)
  if (NETWORK_ONLY_PATTERNS.some((pattern) => pattern.test(request.url))) {
    event.respondWith(networkFirst(request, DYNAMIC_CACHE));
    return;
  }

  // 2 · Cache-first for static assets (images, fonts, JS/CSS)
  if (isStaticAsset(url.pathname)) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  // 3 · Cache-first for HTML navigation (app shell)
  if (request.mode === 'navigate') {
    event.respondWith(cacheFirst(request, STATIC_CACHE, '/index.html'));
    return;
  }

  // 4 · Network-first for everything else (fonts from Google, etc.)
  event.respondWith(networkFirst(request, DYNAMIC_CACHE));
});


// ════════════════════════════════════════════════════════════════
//  STRATEGY HELPERS
// ════════════════════════════════════════════════════════════════

/**
 * Cache-first: serve from cache, fill from network on miss.
 * @param {Request} request
 * @param {string}  cacheName
 * @param {string}  [fallbackUrl]  - URL to serve if both cache + network fail
 */
async function cacheFirst(request, cacheName, fallbackUrl) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    if (fallbackUrl) {
      const fallback = await caches.match(fallbackUrl);
      if (fallback) return fallback;
    }
    return offlineResponse(request);
  }
}

/**
 * Network-first: try network, fall back to cache.
 * @param {Request} request
 * @param {string}  cacheName
 */
async function networkFirst(request, cacheName) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    if (cached) return cached;
    if (request.mode === 'navigate') {
      const shell = await caches.match('/index.html');
      if (shell) return shell;
    }
    return offlineResponse(request);
  }
}

/** Returns a simple offline response based on the request type. */
function offlineResponse(request) {
  if (request.destination === 'image') {
    // Return a transparent 1×1 PNG as a placeholder
    return new Response(
      atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='),
      { headers: { 'Content-Type': 'image/png' } }
    );
  }
  return new Response(
    JSON.stringify({ offline: true, message: 'No internet connection' }),
    {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

/** Returns true for file types that should be served cache-first. */
function isStaticAsset(pathname) {
  return STATIC_EXTENSIONS.some((ext) => pathname.endsWith(ext));
}


// ════════════════════════════════════════════════════════════════
//  PUSH NOTIFICATIONS — Azan alerts
// ════════════════════════════════════════════════════════════════
self.addEventListener('push', (event) => {
  if (!event.data) return;

  let data;
  try {
    data = event.data.json();
  } catch {
    data = { title: 'Ibadah', body: event.data.text() };
  }

  const options = {
    body:             data.body    || 'It is time for prayer.',
    icon:             '/icons/icon-192x192.png',
    badge:            '/icons/icon-72x72.png',
    image:            data.image   || undefined,
    vibrate:          [300, 100, 300, 100, 300],
    sound:            data.sound   || undefined,
    tag:              data.tag     || 'azan-notification',
    renotify:         true,
    requireInteraction: true,
    silent:           false,
    timestamp:        data.timestamp || Date.now(),
    data: {
      url:    data.url    || '/?tab=home',
      prayer: data.prayer || '',
    },
    actions: [
      { action: 'open',    title: 'Open App' },
      { action: 'dismiss', title: 'Dismiss'  },
    ],
  };

  event.waitUntil(
    self.registration.showNotification(data.title || 'Ibadah — Prayer Time', options)
  );
});


// ════════════════════════════════════════════════════════════════
//  NOTIFICATION CLICK
// ════════════════════════════════════════════════════════════════
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'dismiss') return;

  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        // Focus an existing window if one already has the app open
        for (const client of clientList) {
          if (client.url.includes(self.registration.scope) && 'focus' in client) {
            client.postMessage({ type: 'NAVIGATE', url: targetUrl });
            return client.focus();
          }
        }
        // Otherwise open a new window
        if (clients.openWindow) return clients.openWindow(targetUrl);
      })
  );
});


// ════════════════════════════════════════════════════════════════
//  BACKGROUND SYNC — prayer log sync
// ════════════════════════════════════════════════════════════════
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-prayer-logs') {
    event.waitUntil(syncPrayerLogs());
  }
  if (event.tag === 'sync-dhikr-counts') {
    event.waitUntil(syncDhikrCounts());
  }
});

async function syncPrayerLogs() {
  console.log('[SW] Syncing prayer logs…');
  // Pull queued logs from IndexedDB and POST to your backend when ready.
  // Implementation depends on your storage / API design.
}

async function syncDhikrCounts() {
  console.log('[SW] Syncing dhikr counts…');
}


// ════════════════════════════════════════════════════════════════
//  MESSAGE HANDLER — runtime commands from the app
// ════════════════════════════════════════════════════════════════
self.addEventListener('message', (event) => {
  const { type, payload } = event.data || {};

  switch (type) {
    case 'SKIP_WAITING':
      self.skipWaiting();
      break;

    case 'CACHE_URLS':
      // Pre-cache a list of URLs sent from the app (e.g. downloaded Quran audio)
      if (Array.isArray(payload?.urls)) {
        caches.open(AZAN_CACHE).then((cache) => cache.addAll(payload.urls));
      }
      break;

    case 'CLEAR_DYNAMIC_CACHE':
      caches.delete(DYNAMIC_CACHE).then(() =>
        console.log('[SW] Dynamic cache cleared.')
      );
      break;

    default:
      break;
  }
});

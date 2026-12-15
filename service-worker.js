const CACHE_NAME = "sitc-jiaxiang-mobile-shell-v31";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./VERSION.txt",
  "./manifest.webmanifest",
  "./assets/mobile-v2.css",
  "./assets/showcase-ui.css",
  "./assets/mobile-v2.js",
  "./assets/sitc-live-app.js",
  "./assets/showcase-ui.js",
  "./assets/intent-search.js",
  "./assets/shipment-draft.js",
  "./assets/voyage-position.js",
  "./assets/tracking-status.js",
  "./assets/config.js",
  "./assets/config/quick-ports.json",
  "./assets/config/port-contacts.json",
  "./assets/contacts/east-my-card-en.png",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/icons/apple-touch-icon.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.allSettled(CORE_ASSETS.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

async function cacheResponse(request, response) {
  if (response && response.ok) {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(request, response.clone());
  }
  return response;
}

async function networkFirst(request, fallback) {
  try {
    const response = await fetch(request, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await cacheResponse(request, response);
  } catch {
    return (await caches.match(request)) || (fallback && await caches.match(fallback)) || Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;

  // Live API endpoints must never be satisfied by offline shell cache
  if (sameOrigin && url.pathname.startsWith("/api/")) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, "./index.html"));
    return;
  }

  if (!sameOrigin) {
    event.respondWith(fetch(request).catch(async () => (await caches.match(request)) || Response.error()));
    return;
  }

  const isShellFile = /\.(?:html|css|js)$/.test(url.pathname) || url.pathname.endsWith("/");
  if (isShellFile) {
    event.respondWith(networkFirst(request));
    return;
  }

  event.respondWith(
    caches.match(request).then(async (cached) => cached || cacheResponse(request, await fetch(request)))
  );
});

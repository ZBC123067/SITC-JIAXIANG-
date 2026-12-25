const CACHE_NAME = "sitc-jiaxiang-18.2.0-shell-v51";
const homePath = new URL("./", self.location.href).pathname;
const LEAFLET_PATH = "./assets/vendor/leaflet-1.9.4/";
const leafletAssetPrefix = new URL(LEAFLET_PATH, self.location.href).pathname;
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./admin.html",
  "./admin-writebacks.html",
  "./deploy-check.html",
  "./VERSION.txt",
  "./manifest.webmanifest",
  "./assets/typography.css?v=1",
  "./assets/brand.css?v=1",
  "./assets/mobile-v2.css?v=18.13",
  "./assets/mobile-v2.js?v=18.16",
  "./assets/homepage.css?v=5",
  "./assets/live.css?v=1",
  "./assets/live-ui.js?v=3",
  "./assets/live-controls.js",
  "./assets/live-rates.js",
  "./assets/live-schedules.js",
  "./assets/live-vessels.js",
  "./assets/live-tracking.js",
  "./assets/tracking-status.js",
  "./assets/intent-search.js",
  "./assets/voyage-position.js?v=2",
  "./assets/config/quick-ports.json",
  "./assets/map-place-labels.js?v=2",
  "./assets/homepage-ports.js?v=1",
  "./assets/online-booking.css?v=29",
  "./assets/ebooking.css?v=10",
  "./assets/ebooking-registration.js?v=2",
  "./assets/ebooking.js?v=19",
  "./assets/online-booking.js?v=22",
  "./assets/rate-engine.js?v=3",
  "./assets/rate-display.js?v=4",
  "./assets/rate-display.css?v=1",
  "./assets/rate-quote.js?v=2",
  "./assets/rate-quote.css?v=1",
  "./assets/admin-rates.js?v=4",
  "./assets/admin-rates.css?v=2",
  "./assets/rate-import.js?v=3",
  "./assets/rate-import.css?v=4",
  "./assets/booking-query.js?v=2",
  "./assets/sitc-booking-clipboard.js?v=3",
  "./assets/assistant-backup.js?v=2",
  "./assets/assistant-ai.js?v=1",
  "./assets/assistant-tasks.js?v=2",
  "./assets/assistant-manual-receipt.js?v=3",
  "./assets/assistant-receipts.js?v=3",
  "./assets/assistant-fields.js?v=2",
  "./assets/vendor/sitc-thai-dg.js?v=1",
  "./assets/assistant-cargo.js?v=1",
  "./assets/assistant-attachments.js?v=1",
  "./assets/assistant-review.js?v=14",
  "./assets/vendor/sitc-booking-ports/sitc-ports-data.js",
  "./assets/vendor/sitc-booking-ports/sitc-ports.js",
  "./assets/booking.css",
  "./assets/customer-account.css",
  "./assets/config.js",
  "./assets/vendor/supabase-2.120.1/supabase.js",
  "./assets/xlsx.js?v=1",
  "./assets/vendor/fflate-0.8.4/browser.js",
  LEAFLET_PATH + "leaflet.css",
  LEAFLET_PATH + "leaflet.js",
  LEAFLET_PATH + "images/layers-2x.png",
  LEAFLET_PATH + "images/layers.png",
  LEAFLET_PATH + "images/marker-icon-2x.png",
  LEAFLET_PATH + "images/marker-icon.png",
  LEAFLET_PATH + "images/marker-shadow.png",
  "./assets/local-test-data.js?v=1",
  "./assets/admin-schedules.js?v=1",
  "./assets/admin.js?v=33",
  "./assets/admin-agreement-import.js?v=3",
  "./assets/admin-ilog.css?v=24",
  "./assets/admin-ilog.js?v=21",
  "./assets/ilog-connection-fields.js",
  "./assets/admin-writebacks-page.js?v=27",
  "./assets/admin-writebacks.js?v=26",
  "./assets/admin-writebacks.css?v=27",
  "./assets/admin-writeback-orders.js",
  "./assets/admin-writeback-instructions.js",
  "./assets/admin-fees.css?v=1",
  "./assets/admin-fees.js",
  "./assets/admin-fee-controls.js",
  "./assets/admin-fee-editors.js",
  "./assets/admin-fee-queue.js",
  "./assets/admin-writeback-view.js",
  "./assets/admin-writeback-assignment.js",
  "./assets/admin-writeback-batch.js",
  "./assets/admin-writeback-voyages.js",
  "./assets/admin-writeback-suggestions.js",
  "./assets/admin.css?v=32",
  "./assets/admin-price-periods.css?v=20",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/icons/apple-touch-icon.png",
  "./data/map-coastlines.json",
  "./data/sea-lanes.json?v=2",
  "./data/fallback-public.json?v=shanghai-1"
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
    // Shell files must never be satisfied by an old HTTP cache entry, so the server is asked every time.
    // It answers briefly when the file has not changed. Together with the query versions in index.html,
    // a deployment self-heals.
    const response = await fetch(request, { cache: "no-cache" });
    if (request.mode === "navigate" && (response.type === "opaqueredirect" || response.status === 404)) return response;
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
  if (sameOrigin && (url.pathname.startsWith("/api/") || url.pathname.startsWith(homePath + "api/") || request.headers.has("Authorization"))) return;

  if (request.mode === "navigate") {
    const isHome = url.pathname === homePath || url.pathname === `${homePath}index.html`;
    event.respondWith(networkFirst(request, isHome ? "./index.html" : undefined));
    return;
  }

  if (!sameOrigin) {
    event.respondWith(fetch(request).catch(async () => (await caches.match(request)) || Response.error()));
    return;
  }

  const isVersionedMapAsset = url.pathname.startsWith(leafletAssetPrefix);
  const isShellFile = !isVersionedMapAsset && (/\.(?:html|css|js)$/.test(url.pathname) || url.pathname.endsWith("/"));
  if (url.pathname.endsWith("/data/fallback-public.json")) {
    event.respondWith(networkFirst(request));
    return;
  }
  if (isShellFile) {
    event.respondWith(networkFirst(request));
    return;
  }

  event.respondWith(
    caches.match(request).then(async (cached) => cached || cacheResponse(request, await fetch(request)))
  );
});

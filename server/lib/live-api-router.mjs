import path from "node:path";
import { createSitcScheduleService } from "../sitc-schedules.mjs";
import { createSitcClient } from "./sitc-client.mjs";
import { createSitcSyncService } from "./sitc-sync.mjs";
import { createPortSearchService } from "./port-search.mjs";
import { createEbusinessClient } from "./ebusiness-client.mjs";
import { createScheduleEnricher } from "./schedule-enrichment.mjs";
import { createMaritimeRouter } from "./maritime-router.mjs";
import { createTrackingService } from "./tracking/tracking-service.mjs";
import { createSlidingWindowLimiter, logApiMetadata, visitorAddress } from "./security-middleware.mjs";
import { serveSchedules, serveNavigation } from "./live-schedules.mjs";
import { serveTracking, serveExport } from "./live-documents.mjs";
import { serveEastMalaysia, serveMarket } from "./east-my-rates.mjs";
import { loadReference, serveAgreements } from "./live-agreements.mjs";

const routes = new Map([
  ["/api/health", ["GET", health]],
  ["/api/sitc/live/network", ["GET", serveNavigation]],
  ["/api/sitc/live/ports/search", ["GET", serveNavigation]],
  ["/api/sitc/live/ports/reachable", ["GET", serveNavigation]],
  ["/api/sitc/live/schedules", ["GET", serveSchedules]],
  ["/api/sitc/live/maritime-route", ["GET POST", serveNavigation]],
  ["/api/sitc/vessels/search", ["GET", serveNavigation]],
  ["/api/sitc/vessel-movement", ["GET", serveNavigation]],
  ["/api/tracking/query", ["POST", serveTracking]],
  ["/api/tracking/detail", ["POST", serveTracking]],
  ["/api/tracking/parse-file", ["POST", serveTracking]],
  ["/api/export/tracking-xlsx", ["POST", serveExport]],
  ["/api/export/schedules-xlsx", ["POST", serveExport]],
  ["/api/export/schedules", ["POST", serveExport]],
  ["/api/agreements/lookup", ["GET POST", serveAgreements]],
  ["/api/agreements", ["GET", serveAgreements]],
  ["/api/agreements/preview", ["POST", serveAgreements]],
  ["/api/agreements/template-xlsx", ["GET", serveAgreements]],
  ["/api/rates", ["GET", serveMarket]],
  ["/api/rates/template-xlsx", ["GET", serveEastMalaysia]],
  ["/api/rates/east-my", ["GET", serveEastMalaysia]],
  ["/api/rates/east-my/preview", ["POST", serveEastMalaysia]],
  ["/api/rates/east-my/template-xlsx", ["GET", serveEastMalaysia]]
]);
// Preserve read-only carrier aliases except for the site's original port and
// schedule lookups. Those two are handled by the existing booking bridge.
for (const suffix of ["network", "ports/search", "ports/reachable", "maritime-route"]) {
  routes.set("/api/sitc/" + suffix, routes.get("/api/sitc/live/" + suffix));
}
const routeFor = path => routes.get(path) ||
  (/^\/api\/sitc\/(?:live\/)?ports\/[A-Z]{2}[A-Z0-9]{3}$/i.test(path) && ["GET", serveNavigation]);

async function health({ network, sendJson }, req, res) {
  const { snapshot, meta } = await network();
  sendJson(res, 200, { ok: true, service: "sitc-jiaxiang", sync: meta, stats: snapshot?.stats || null });
}

function positive(value, fallback) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

export function createLiveApi({
  rootDir, requestProvider, readJson, sendJson, client, syncService, portSearchService,
  ebusinessClient, maritimeRouter, trackingService, ratesFile, logSink,
  rateLimits = {}, preview = false, agreementsFile, publishedAgreement, publishedDataset,
  siteSchedules = createSitcScheduleService({ requestProvider }), trustedProxies = new Set()
}) {
  const cacheDir = path.join(rootDir, "server/.cache");
  const sitcClient = client || createSitcClient({ cacheDir, fetchImpl: requestProvider });
  const ebusClient = ebusinessClient || createEbusinessClient({ fetchImpl: requestProvider });
  const sitcSync = syncService || createSitcSyncService({
    client: sitcClient, ebusinessClient: ebusClient, cacheDir,
    coordFilePath: path.join(rootDir, "server/data/port-coordinates.json")
  });
  const configured = () => Boolean(sitcClient.isConfigured?.());
  const getCoordRegistry = async () => sitcSync.loadCoordRegistry?.() ?? {};
  async function network() {
    const { snapshot, meta } = await sitcSync.getNetworkSnapshot();
    // Private authentication details and upstream exception text stay on the server.
    const { last_error, ...publicMeta } = meta || {};
    return { snapshot, meta: publicMeta };
  }
  const portSearch = portSearchService || createPortSearchService({
    sitcClient: configured() ? sitcClient : null, getNetworkSnapshot: network, getCoordRegistry
  });
  const trackingSvc = trackingService || createTrackingService({ ebusinessClient: ebusClient, getCoordRegistry });
  const limiter = (value, fallback) => createSlidingWindowLimiter({ maxRequests: positive(value, fallback) });
  const limits = {
    tracking: limiter(rateLimits.trackingPerMin ?? process.env.TRACKING_RATE_LIMIT_PER_MIN, 30),
    query: limiter(rateLimits.queryPerMin, 120),
    heavy: limiter(rateLimits.heavyPerMin, 30)
  };
  let reference;
  const context = {
    preview, publishedAgreement, publishedDataset, siteSchedules,
    reference: () => reference ??= loadReference(agreementsFile).catch(error => { reference = undefined; throw error; }),
    sendJson, readJson, network, configured, sitcSync, ebusClient, getCoordRegistry, portSearch,
    trackingSvc, ratesFile,
    scheduleEnricher: createScheduleEnricher({ ebusClient, fetchImpl: requestProvider }),
    seaRouter: maritimeRouter || createMaritimeRouter(),
    reachableCache: new Map(), scheduleRouteCache: new Map()
  };
  const logFor = (path, start = Date.now()) => (status, meta = {}) => logApiMetadata(path.split("/").at(-1), {
    status, elapsed_ms: Date.now() - start, ...meta
  }, { sink: logSink });
  // Each visitor has a number of requests per minute. Beyond that the answer is 429 and this returns false.
  function allow(req, res, group, log = logFor(new URL(req.url, "http://local").pathname)) {
    const quota = limits[group].check(visitorAddress(req, trustedProxies));
    if (quota.allowed) return true;
    log(429, { code: "RATE_LIMITED" });
    res.setHeader("retry-after", quota.retryAfterSec);
    sendJson(res, 429, { ok: false, code: "RATE_LIMITED", message: "请求过于频繁，请稍后重试。" });
    return false;
  }
  async function handle(req, res, url) {
    const [methods, serve] = routeFor(url.pathname);
    if (!methods.split(" ").includes(req.method)) {
      res.setHeader("allow", methods.replace(" ", ", "));
      return sendJson(res, 405, { ok: false, message: "该接口不支持此操作。" });
    }
    const path = url.pathname;
    const group = path.startsWith("/api/tracking/") ? "tracking"
      : path === "/api/agreements/lookup" ? "heavy"
      : (req.method === "POST" || serve === serveSchedules || path.endsWith("/maritime-route")) ? "heavy" : "query";
    const log = logFor(path);
    if (allow(req, res, group, log)) return serve({ ...context, log }, req, res, url);
  }

  function startSync(server) {
    if (!configured()) return;
    const interval = Number(process.env.SITC_SYNC_INTERVAL_MS || 1800000);
    async function refresh(initial = false) {
      try {
        if (initial && !(await network()).meta.is_stale) return;
        if (!server.listening) return;
        const result = await sitcSync.syncNow();
        if (result.error) console.warn("SITC V21 船期同步失败，保留上次快照。");
      } catch {
        console.warn("暂时无法同步 SITC V21 船期。");
      }
    }
    void refresh(true);
    if (Number.isSafeInteger(interval) && interval >= 300000 && interval <= 2147483647) {
      const timer = setInterval(refresh, interval).unref();
      server.once("close", () => clearInterval(timer));
    }
  }
  return { handles: path => Boolean(routeFor(path)), handle, allow, startSync };
}

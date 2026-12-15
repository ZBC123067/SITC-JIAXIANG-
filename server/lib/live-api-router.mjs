import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createSitcClient } from "./sitc-client.mjs";
import { createSitcSyncService } from "./sitc-sync.mjs";
import { createPortSearchService } from "./port-search.mjs";
import { createEbusinessClient } from "./ebusiness-client.mjs";
import { buildScheduleExcelXml, buildBatchTrackingExcelXml } from "./excel-export.mjs";
import { buildScheduleExportFilename, buildScheduleXlsxBuffer } from "./xlsx-schedule-export.mjs";
import { createScheduleEnricher } from "./schedule-enrichment.mjs";
import { createMaritimeRouter } from "./maritime-router.mjs";
import { createIntakeService } from "./intake/intake-service.mjs";
import { IntakeSecurityError, verifyUploadedFileBuffer } from "./intake/file-security.mjs";
import { parseVerifiedDocument } from "./intake/document-parser.mjs";
import { createTrackingService } from "./tracking/tracking-service.mjs";
import { buildTrackingExportFilename, buildTrackingXlsxBuffer } from "./tracking/xlsx-tracking-export.mjs";
import {
  DEFAULT_RATES_FILE,
  buildRateTemplateXlsxBuffer,
  deleteRateItem,
  importRatesIntoStore,
  loadRatesStore,
  lookupRate,
  summarizeOrigins,
  upsertRateItem
} from "./rate-engine.mjs";
import {
  DEFAULT_AGREEMENTS_FILE,
  buildAgreementTemplateXlsxBuffer,
  deleteAgreementItem,
  importAgreementsIntoStore,
  loadAgreementsStore,
  lookupAgreementRate,
  summarizeAgreements,
  upsertAgreementItem
} from "./agreement-engine.mjs";
import { parseBatchBlInput } from "../../assets/tracking-status.js";
import {
  applySecurityAndCorsHeaders,
  createConcurrencyGate,
  createSlidingWindowLimiter,
  getClientIp,
  logApiMetadata,
  parseAllowedOrigins
} from "./security-middleware.mjs";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon"
};

export function loadDotEnv(rootDir = process.cwd()) {
  const envPath = path.join(rootDir, ".env");
  try {
    const content = fs.readFileSync(envPath, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!Object.prototype.hasOwnProperty.call(process.env, key)) {
        process.env[key] = val;
      }
    }
  } catch {
    // .env is optional; env vars may be injected directly
  }
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    ...extraHeaders
  });
  res.end(body);
}

/**
 * Pure in-memory reachable destination statistics from the loaded snapshot (ZERO upstream calls).
 * Computes direct & 1-transfer voyage counts for every reachable destination from a given POL.
 */
function computeReachablePortsFromSnapshot(snapshot, originCode) {
  const pol = String(originCode || "").trim().toUpperCase();
  const voyages = Array.isArray(snapshot?.voyages) ? snapshot.voyages : [];
  if (!pol || !voyages.length) return [];

  const nowDate = new Date().toISOString().slice(0, 10);
  const directByDest = new Map();
  const originLegsByHub = new Map(); // hubCode -> [{ etdMs, arrivalMs, voyageKey }]
  const hubLegsByDest = new Map();   // hubCode -> Map<destCode, [{ depMs, voyageKey }]>

  const parseRawMs = (iso) => {
    const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (!m) return NaN;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0));
  };

  for (const v of voyages) {
    if (v?.is_sitc_operated === false) continue;
    const calls = Array.isArray(v?.port_calls) ? v.port_calls : [];
    if (calls.length < 2) continue;
    const vKey = `${v.vessel_name || ""}|${v.voyage_number || ""}`;

    // Index origin departures
    for (let i = 0; i < calls.length - 1; i += 1) {
      const c1 = calls[i];
      const p1 = String(c1?.portCode || "").toUpperCase();
      if (!p1) continue;
      const etd1 = c1.etd || c1.eta || "";
      if (etd1 && etd1.slice(0, 10) < nowDate) continue;
      const depMs = parseRawMs(etd1);
      if (!Number.isFinite(depMs)) continue;

      if (p1 === pol) {
        for (let j = i + 1; j < calls.length; j += 1) {
          const c2 = calls[j];
          const p2 = String(c2?.portCode || "").toUpperCase();
          if (!p2 || p2 === pol) continue;
          const eta2 = c2.eta || c2.etd || "";
          const arrMs = parseRawMs(eta2);
          if (!Number.isFinite(arrMs) || arrMs <= depMs) continue;
          if (!directByDest.has(p2)) directByDest.set(p2, new Set());
          directByDest.get(p2).add(`${vKey}|${etd1.slice(0, 10)}`);

          if (!originLegsByHub.has(p2)) originLegsByHub.set(p2, []);
          originLegsByHub.get(p2).push({ arrMs, vKey });
        }
      } else {
        for (let j = i + 1; j < calls.length; j += 1) {
          const c2 = calls[j];
          const p2 = String(c2?.portCode || "").toUpperCase();
          if (!p2 || p2 === p1 || p2 === pol) continue;
          const eta2 = c2.eta || c2.etd || "";
          const arrMs = parseRawMs(eta2);
          if (!Number.isFinite(arrMs) || arrMs <= depMs) continue;
          if (!hubLegsByDest.has(p1)) hubLegsByDest.set(p1, new Map());
          const destMap = hubLegsByDest.get(p1);
          if (!destMap.has(p2)) destMap.set(p2, []);
          destMap.get(p2).push({ depMs, vKey });
        }
      }
    }
  }

  const tsByDest = new Map();
  const MIN_LAYOVER_MS = 6 * 3600 * 1000;
  const MAX_LAYOVER_MS = 14 * 24 * 3600 * 1000;

  for (const [hub, leg1List] of originLegsByHub.entries()) {
    const destMap = hubLegsByDest.get(hub);
    if (!destMap) continue;
    for (const [dest, leg2List] of destMap.entries()) {
      let pairs = 0;
      for (const l1 of leg1List) {
        for (const l2 of leg2List) {
          if (l1.vKey === l2.vKey) continue;
          const gap = l2.depMs - l1.arrMs;
          if (gap >= MIN_LAYOVER_MS && gap <= MAX_LAYOVER_MS) {
            pairs += 1;
            if (pairs >= 20) break;
          }
        }
        if (pairs >= 20) break;
      }
      if (pairs > 0) {
        tsByDest.set(dest, Math.min(20, (tsByDest.get(dest) || 0) + pairs));
      }
    }
  }

  const allDests = new Set([...directByDest.keys(), ...tsByDest.keys()]);
  const rows = [];
  for (const code of allDests) {
    const directCount = directByDest.get(code)?.size || 0;
    const tsCount = tsByDest.get(code) || 0;
    if (directCount === 0 && tsCount === 0) continue;
    const portInfo = snapshot?.ports?.[code] || {};
    rows.push({
      port_code: code,
      port_name: portInfo.port_name || code,
      port_name_cn: portInfo.port_name_cn || portInfo.port_name || code,
      country_code: portInfo.country_code || "",
      direct_count: directCount,
      transshipment_count: tsCount,
      total_count: directCount + tsCount
    });
  }

  rows.sort((a, b) =>
    (b.direct_count - a.direct_count) ||
    (b.transshipment_count - a.transshipment_count) ||
    a.port_code.localeCompare(b.port_code)
  );
  return rows;
}

function sendExcel(res, filename, xml) {
  const safeName = String(filename || "SITC_Export.xls").replace(/[^A-Za-z0-9_.\-() ]+/g, "_");
  const bomBuffer = Buffer.concat([Buffer.from("\ufeff", "utf8"), Buffer.from(xml, "utf8")]);
  res.writeHead(200, {
    "Content-Type": "application/vnd.ms-excel; charset=utf-8",
    "Content-Disposition": `attachment; filename="${safeName}"`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(bomBuffer);
}

async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error("Request body too large");
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function isBlockedStaticPath(relPath) {
  const norm = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!norm) return false;
  const segments = norm.split("/");
  if (segments.some((s) => s.startsWith("."))) return true;
  if (segments[0] === "server" || segments[0] === "sql" || segments[0] === "node_modules") return true;
  if (norm === "package.json" || norm === "package-lock.json") return true;
  return false;
}

export function createLiveApiHandler({
  rootDir = process.cwd(),
  syncService = null,
  client = null,
  portSearchService = null,
  ebusinessClient = null,
  maritimeRouter = null,
  intakeService = null,
  trackingService = null,
  ratesFile = DEFAULT_RATES_FILE,
  agreementsFile = DEFAULT_AGREEMENTS_FILE,
  allowedOrigins = null,
  rateLimits = null,
  ocrConcurrency = null,
  logSink = null
} = {}) {
  const corsOrigins = allowedOrigins
    ? new Set(allowedOrigins)
    : parseAllowedOrigins(process.env.CORS_ALLOWED_ORIGINS || "");

  const intakeIpLimiter = createSlidingWindowLimiter({
    windowMs: 60_000,
    maxRequests: Math.max(1, Number(rateLimits?.intakePerMin ?? process.env.INTAKE_RATE_LIMIT_PER_MIN ?? 10))
  });
  const ocrIpLimiter = createSlidingWindowLimiter({
    windowMs: 60_000,
    maxRequests: Math.max(1, Number(rateLimits?.ocrPerMin ?? process.env.OCR_RATE_LIMIT_PER_MIN ?? 3))
  });
  const trackingIpLimiter = createSlidingWindowLimiter({
    windowMs: 60_000,
    maxRequests: Math.max(1, Number(rateLimits?.trackingPerMin ?? process.env.TRACKING_RATE_LIMIT_PER_MIN ?? 30))
  });
  const ocrGate = createConcurrencyGate({
    maxConcurrent: Math.max(1, Number(ocrConcurrency?.maxConcurrent ?? process.env.OCR_MAX_CONCURRENCY ?? 2)),
    maxQueue: Math.max(0, Number(ocrConcurrency?.maxQueue ?? 4)),
    queueTimeoutMs: Math.max(100, Number(ocrConcurrency?.queueTimeoutMs ?? 1500))
  });
  const reachableCache = new Map();
  const scheduleRouteCache = new Map();
  const sitcClient = client || createSitcClient({
    cacheDir: path.join(rootDir, "server/.cache")
  });
  const ebusClient = ebusinessClient || createEbusinessClient({});
  const scheduleEnricher = createScheduleEnricher({ ebusClient });
  const sitcSync = syncService || createSitcSyncService({
    client: sitcClient,
    ebusinessClient: ebusClient,
    coordFilePath: path.join(rootDir, "server/data/port-coordinates.json"),
    cacheDir: path.join(rootDir, "server/.cache")
  });
  const portSearch = portSearchService || createPortSearchService({
    sitcClient,
    getNetworkSnapshot: () => sitcSync.getNetworkSnapshot(),
    getCoordRegistry: () => (typeof sitcSync.loadCoordRegistry === "function" ? sitcSync.loadCoordRegistry() : {})
  });
  const seaRouter = maritimeRouter || createMaritimeRouter({});
  const trackingSvc = trackingService || createTrackingService({
    ebusinessClient: ebusClient,
    getCoordRegistry: () => (typeof sitcSync.loadCoordRegistry === "function" ? sitcSync.loadCoordRegistry() : Promise.resolve({}))
  });
  const docIntake = intakeService || createIntakeService({
    rootDir,
    getPortsContext: async () => {
      const [{ snapshot }, registry] = await Promise.all([
        sitcSync.getNetworkSnapshot(),
        typeof sitcSync.loadCoordRegistry === "function" ? sitcSync.loadCoordRegistry() : Promise.resolve({})
      ]);
      const portsMap = { ...(registry || {}), ...(snapshot?.ports || {}) };
      for (const [k, reg] of Object.entries(registry || {})) {
        if (portsMap[k] && reg?.port_name_cn && (!portsMap[k].port_name_cn || portsMap[k].port_name_cn === portsMap[k].port_name)) {
          portsMap[k] = { ...portsMap[k], port_name_cn: reg.port_name_cn };
        }
      }
      const activePortCodes = new Set();
      for (const v of snapshot?.voyages || []) {
        for (const pc of v.port_calls || []) {
          if (pc.portCode) activePortCodes.add(String(pc.portCode).toUpperCase());
        }
      }
      return { portsMap, activePortCodes };
    }
  });

  async function handleRequest(req, res, parsedUrl = null, { standalone = false } = {}) {
    applySecurityAndCorsHeaders(req, res, { allowedOrigins: corsOrigins });
    if (standalone && req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return true;
    }

    const url = parsedUrl || new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const rawPathname = decodeURIComponent(url.pathname);
    // Support non-conflicting /api/sitc/live/* alias when mounted alongside main's /api/sitc/schedules & /api/sitc/ports
    const isLiveAlias = rawPathname.startsWith("/api/sitc/live/");
    const pathname = isLiveAlias ? `/api/sitc/${rawPathname.slice("/api/sitc/live/".length)}` : rawPathname;

    // When mounted inside createIlogServer (standalone=false), never intercept main's own exact endpoints
    if (!standalone && !isLiveAlias) {
      if (
        pathname === "/api/sitc/ports" ||
        pathname === "/api/sitc/schedules" ||
        pathname === "/api/sitc/booking-options" ||
        pathname === "/api/sitc/assistant" ||
        pathname.startsWith("/api/sitc/assistant/") ||
        pathname === "/api/rates/preview" ||
        pathname.startsWith("/api/ilog/") ||
        pathname.startsWith("/api/ebooking")
      ) {
        return false;
      }
    }

    const handled = await (async () => {

      // API routes
      if (pathname === "/api/health" && req.method === "GET") {
        const auth = await sitcClient.getAuthMeta();
        const { snapshot, meta } = await sitcSync.getNetworkSnapshot();
        sendJson(res, 200, {
          ok: true,
          service: "sitc-jiaxiang-proxy",
          auth,
          sync: meta,
          stats: snapshot?.stats || null
        });
        return;
      }

      if (pathname === "/api/sitc/network" && req.method === "GET") {
        const { snapshot, meta } = await sitcSync.getNetworkSnapshot();
        if (!snapshot) {
          sendJson(res, 200, {
            ok: false,
            data_status: meta.data_status,
            meta,
            capabilities: {
              planned_schedules: true,
              actual_port_events: false,
              ais_realtime_position: false
            },
            stats: null,
            ports: {},
            vessels: [],
            voyages: []
          });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          data_status: meta.data_status,
          meta,
          source: snapshot.source,
          window: snapshot.window,
          capabilities: snapshot.capabilities,
          stats: snapshot.stats,
          ports: snapshot.ports,
          vessels: snapshot.vessels,
          voyages: snapshot.voyages
        });
        return;
      }

      if (pathname === "/api/sitc/ports/search" && req.method === "GET") {
        const q = url.searchParams.get("q") ?? url.searchParams.get("keyword") ?? "";
        const limit = Number(url.searchParams.get("limit") || 15);
        const useApi = url.searchParams.get("api") !== "0";
        const result = await portSearch.search(q, { limit, useApi });
        sendJson(res, 200, result);
        return;
      }

      if (pathname === "/api/sitc/ports/reachable" && req.method === "GET") {
        const origin = String(url.searchParams.get("origin") || "").trim().toUpperCase();
        if (!origin) {
          sendJson(res, 400, { ok: false, code: "MISSING_ORIGIN", message: "请提供起运港代码 (origin)" });
          return;
        }
        const { snapshot, meta } = await sitcSync.getNetworkSnapshot();
        if (!snapshot) {
          sendJson(res, 200, {
            ok: true,
            origin,
            snapshot_fetched_at: null,
            basis: "snapshot",
            items: []
          });
          return;
        }
        const cacheKey = `${snapshot.fetched_at || "none"}|${origin}`;
        let items = reachableCache.get(cacheKey);
        if (!items) {
          items = computeReachablePortsFromSnapshot(snapshot, origin);
          if (reachableCache.size > 120) reachableCache.clear();
          reachableCache.set(cacheKey, items);
        }
        sendJson(res, 200, {
          ok: true,
          origin,
          snapshot_fetched_at: snapshot.fetched_at || meta?.last_success_at || null,
          basis: "snapshot",
          count: items.length,
          items
        });
        return;
      }

      if (pathname === "/api/sitc/schedules" && req.method === "GET") {
        const { snapshot, meta } = await sitcSync.getNetworkSnapshot();
        const origin = url.searchParams.get("origin") || "";
        const destination = url.searchParams.get("destination") || "";
        const date = url.searchParams.get("date") || "";
        const dateFrom = url.searchParams.get("dateFrom") || date;
        const dateTo = url.searchParams.get("dateTo") || "";
        const maxTransfers = url.searchParams.has("maxTransfers") ? Number(url.searchParams.get("maxTransfers")) : 2;
        const limit = url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : 8;
        const minTransferHours = url.searchParams.has("minTransferHours") ? Number(url.searchParams.get("minTransferHours")) : undefined;
        const maxTransferHours = url.searchParams.has("maxTransferHours") ? Number(url.searchParams.get("maxTransferHours")) : undefined;

        const fastMode = url.searchParams.get("fast") === "1";
        const optimizeMode = url.searchParams.get("optimize") === "1";
        const includeCutoff = url.searchParams.get("includeCutoff") === "1";
        const todayParam = url.searchParams.get("today") || new Date().toISOString().slice(0, 10);
        const useExtended = !fastMode && url.searchParams.get("extended") !== "0" && typeof sitcSync.queryExtendedSchedules === "function";
        const cacheKey = `${origin.toUpperCase()}|${destination.toUpperCase()}|${dateFrom}|${dateTo}|${maxTransfers}|${limit}|${minTransferHours ?? ""}|${maxTransferHours ?? ""}|${fastMode ? "fast" : "live"}|${optimizeMode ? "opt" : "raw"}|${includeCutoff ? "all" : "cut"}|${snapshot?.fetched_at || ""}`;
        const cachedPayload = scheduleRouteCache.get(cacheKey);
        if (cachedPayload && (Date.now() - cachedPayload.at) < 180_000) {
          sendJson(res, 200, cachedPayload.payload);
          return;
        }

        if (!snapshot && (!useExtended || !origin || !destination)) {
          sendJson(res, 503, {
            ok: false,
            code: "DATA_UNAVAILABLE",
            message: meta.last_error || "SITC schedule data has not been synced yet.",
            meta
          });
          return;
        }

        let result;
        try {
          result = useExtended
            ? await sitcSync.queryExtendedSchedules(snapshot, {
                origin,
                destination,
                date,
                dateFrom,
                dateTo,
                maxTransfers,
                limit,
                minTransferHours,
                maxTransferHours
              })
            : sitcSync.buildSchedulesQuery(snapshot, {
                origin,
                destination,
                date,
                dateFrom,
                dateTo,
                maxTransfers,
                limit,
                minTransferHours,
                maxTransferHours
              });
        } catch (err) {
          const code = err?.code || "SITC_API_ERROR";
          const status = err?.statusCode || (code === "TIMEOUT" ? 504 : code === "AUTH_COOLDOWN" ? 503 : 502);
          sendJson(res, status, {
            ok: false,
            code,
            message: err?.message || "SITC schedule upstream request failed.",
            meta
          });
          return;
        }

        const totalMatched =
          (result?.total_found?.direct || 0) +
          (result?.total_found?.transshipment1 || 0) +
          (result?.total_found?.transshipment2 || 0);

        if (result?.query_window?.all_failed && totalMatched === 0) {
          const errCodes = result.query_window.error_codes || [];
          const primaryCode = errCodes[0] || "SITC_API_FAILED";
          const status = primaryCode === "TIMEOUT" ? 504 : (primaryCode === "AUTH_COOLDOWN" ? 503 : 502);
          sendJson(res, status, {
            ok: false,
            code: primaryCode,
            message: result.query_window.warnings?.[0] || "SITC V21 API 请求失败或超时，无法确认该日期区间是否存在船期",
            query_window: result.query_window,
            meta
          });
          return;
        }

        const registry = typeof sitcSync.loadCoordRegistry === "function" ? await sitcSync.loadCoordRegistry() : {};
        const mergedRegistry = { ...(snapshot?.ports || {}), ...(registry || {}) };
        const enriched = seaRouter.enrichSchedulesResult(result, mergedRegistry);

        const enforceMapRouteEvidenceGuard = (items = []) => {
          for (const s of items) {
            if (!s) continue;
            if (s.map_full_route_allowed === false || s.evidence_level === "QUERY_PAIR_EVIDENCE_ONLY") {
              const reason = s.ambiguity_reason || "仅命中查询港对片段证据，未完成整船全挂靠港序核验，禁止绘制完整海运航线";
              s.sea_route_status = "blocked_incomplete_rotation";
              s.sea_route_error = reason;
              for (const leg of s.legs || []) {
                leg.sea_path_status = "blocked_incomplete_rotation";
                leg.sea_points = [];
                leg.sea_segments = [];
                leg.sea_route_error = reason;
              }
            }
          }
        };
        enforceMapRouteEvidenceGuard(enriched.direct);
        enforceMapRouteEvidenceGuard(enriched.transshipment1);
        enforceMapRouteEvidenceGuard(enriched.transshipment2);
        enforceMapRouteEvidenceGuard(enriched.transshipment);

        let finalPayload = {
          ok: true,
          meta,
          fast_snapshot: fastMode,
          origin: origin.toUpperCase(),
          destination: destination.toUpperCase(),
          date: dateFrom,
          dateFrom,
          dateTo,
          auto_tier: enriched.auto_tier || (enriched.direct.length ? "direct" : (enriched.transshipment1?.length ? "transshipment1" : (enriched.transshipment2?.length ? "transshipment2" : "none"))),
          total_found: enriched.total_found || null,
          direct: enriched.direct,
          transshipment1: enriched.transshipment1 || [],
          transshipment2: enriched.transshipment2 || [],
          transshipment: enriched.transshipment,
          incomplete_voyages_count: result.incomplete_voyages_count || 0,
          incomplete_breakdown: result.incomplete_breakdown || result.query_window?.incomplete_breakdown || null,
          imprecise_date_transfers_skipped: result.imprecise_date_transfers_skipped || 0,
          ambiguous_schedules_count: result.ambiguous_schedules_count || 0,
          query_pair_only_count: result.query_pair_only_count || 0,
          query_pair_only_schedules_count: result.query_pair_only_schedules_count || 0,
          carrier_filter: result.carrier_filter || null,
          coverage: snapshot?.coverage || null,
          routing_rules: enriched.routingRules || null,
          query_window: enriched.query_window || null,
          sea_routing: {
            engine: "arcnautical_ocean_grid_0.05deg",
            independent_land_audit: "natural_earth_10m_land",
            strict_land_avoidance: true
          }
        };
        if (optimizeMode && origin && destination) {
          finalPayload = await scheduleEnricher.enrichAndOptimizeSchedules(finalPayload, {
            originCode: origin.toUpperCase(),
            destCode: destination.toUpperCase(),
            dateFrom,
            dateTo,
            todayIso: todayParam,
            portsMap: mergedRegistry,
            seaRouter,
            fastMode,
            includeCutoff
          });
        }
        if (origin && destination) {
          if (scheduleRouteCache.size > 120) scheduleRouteCache.clear();
          scheduleRouteCache.set(cacheKey, { at: Date.now(), payload: finalPayload });
        }
        sendJson(res, 200, finalPayload);
        return;
      }

      if (pathname === "/api/sitc/maritime-route" && (req.method === "GET" || req.method === "POST")) {
        const { snapshot } = await sitcSync.getNetworkSnapshot();
        const registry = typeof sitcSync.loadCoordRegistry === "function" ? await sitcSync.loadCoordRegistry() : {};
        const mergedRegistry = { ...(snapshot?.ports || {}), ...(registry || {}) };

        let stops = [];
        if (req.method === "POST") {
          const body = await readJsonBody(req);
          if (Array.isArray(body?.portCalls) && body.portCalls.length) {
            stops = body.portCalls;
          } else if (Array.isArray(body?.ports) && body.ports.length) {
            stops = body.ports;
          } else if (body?.origin && body?.destination) {
            stops = [body.origin, body.destination];
          }
        } else {
          const portsCsv = url.searchParams.get("ports") || "";
          if (portsCsv) {
            stops = portsCsv.split(",").map((s) => s.trim()).filter(Boolean);
          } else {
            const orig = url.searchParams.get("origin") || "";
            const dest = url.searchParams.get("destination") || "";
            if (orig && dest) stops = [orig, dest];
          }
        }

        if (stops.length < 2) {
          sendJson(res, 400, { ok: false, code: "MISSING_PORTS", message: "请至少提供两个港口代码或挂靠序列" });
          return;
        }

        const routeResult = seaRouter.routePortSequence(stops, mergedRegistry);
        const seaGeoJson = routeResult.sea_route_status === "ok" && typeof seaRouter.toSeaGeoJson === "function"
          ? seaRouter.toSeaGeoJson(routeResult.sea_points)
          : null;
        sendJson(res, 200, {
          ok: routeResult.sea_route_status === "ok",
          ...routeResult,
          sea_geojson: seaGeoJson
        });
        return;
      }

      if (pathname === "/api/sitc/vessels/search" && req.method === "GET") {
        const q = (url.searchParams.get("q") ?? url.searchParams.get("keyword") ?? "").trim();
        const { snapshot } = await sitcSync.getNetworkSnapshot();
        const itemsMap = new Map();

        try {
          const ebusItems = await ebusClient.searchVessels(q);
          for (const v of ebusItems) {
            const key = (v.vesselCode || v.vesselName).toUpperCase();
            if (key) itemsMap.set(key, { ...v, source: "sitc_ebusiness_vessel_list" });
          }
        } catch {
          // Fallback to local snapshot vessels on upstream transient error
        }

        const qUpper = q.toUpperCase();
        for (const v of snapshot?.vessels || []) {
          const name = String(v.vessel_name || "").toUpperCase();
          const code = String(v.vessel_code || "").toUpperCase();
          if (qUpper && !name.includes(qUpper) && !code.includes(qUpper)) continue;
          const dup = [...itemsMap.values()].find((it) => it.vesselName.toUpperCase() === name);
          if (!dup) {
            itemsMap.set(code || name, {
              vesselCode: v.vessel_code || "",
              vesselName: v.vessel_name,
              vesselNameCn: null,
              source: "sitc_snapshot"
            });
          }
        }

        const items = [...itemsMap.values()].slice(0, 20);
        sendJson(res, 200, { ok: true, query: q, count: items.length, items });
        return;
      }

      if (pathname === "/api/sitc/vessel-movement" && req.method === "GET") {
        const vesselCode = url.searchParams.get("vesselCode") || "";
        const vesselName = url.searchParams.get("vesselName") || "";
        const dateFrom = url.searchParams.get("dateFrom") || null;
        const dateTo = url.searchParams.get("dateTo") || null;
        if (!vesselCode && !vesselName) {
          sendJson(res, 400, { ok: false, code: "MISSING_VESSEL", message: "请提供船名 (vesselName) 或船舶代码 (vesselCode)" });
          return;
        }
        const coords = typeof sitcSync.loadCoordRegistry === "function" ? await sitcSync.loadCoordRegistry() : {};
        try {
          const data = await ebusClient.getVesselMovement({
            vesselCode,
            vesselName,
            dateFrom,
            dateTo,
            coordRegistry: coords
          });
          sendJson(res, data.ok ? 200 : 404, data);
        } catch (err) {
          sendJson(res, 502, { ok: false, code: "VESSEL_MOVEMENT_ERROR", message: err.message });
        }
        return;
      }

      if (pathname === "/api/tracking/query" && req.method === "POST") {
        const reqStartedAt = Date.now();
        const clientIp = getClientIp(req);
        const ipRate = trackingIpLimiter.check(clientIp);
        if (!ipRate.allowed) {
          logApiMetadata("tracking_query", { status: 429, elapsed_ms: Date.now() - reqStartedAt, code: "RATE_LIMITED" }, { sink: logSink });
          sendJson(res, 429, {
            ok: false,
            code: "RATE_LIMITED",
            message: `提单查询请求过于频繁，请 ${ipRate.retryAfterSec} 秒后重试`
          }, { "Retry-After": String(ipRate.retryAfterSec) });
          return;
        }

        let body;
        try {
          body = await readJsonBody(req, 512 * 1024);
        } catch (err) {
          sendJson(res, 400, { ok: false, code: "INVALID_JSON", message: "请求格式无效，请检查后重试" });
          return;
        }

        const wantStream = Boolean(body?.stream) || String(req.headers.accept || "").includes("application/x-ndjson");
        const abortCtrl = new AbortController();
        res.on("close", () => {
          if (!res.writableEnded) abortCtrl.abort();
        });

        try {
          if (wantStream) {
            res.writeHead(200, {
              "Content-Type": "application/x-ndjson; charset=utf-8",
              "Cache-Control": "no-store",
              "X-Accel-Buffering": "no",
              "X-Content-Type-Options": "nosniff",
              "Referrer-Policy": "strict-origin-when-cross-origin"
            });
            const summary = await trackingSvc.queryTracking({
              blNumbers: Array.isArray(body?.blNumbers) ? body.blNumbers : [],
              rawText: typeof body?.rawText === "string" ? body.rawText : (typeof body?.blNo === "string" ? body.blNo : ""),
              includeDetails: body?.includeDetails ?? null,
              signal: abortCtrl.signal,
              onProgress: ({ index, completed, total, item }) => {
                if (!res.writableEnded) {
                  res.write(`${JSON.stringify({ type: "item", index, completed, total, item })}\n`);
                }
              }
            });
            logApiMetadata("tracking_query", {
              status: 200,
              elapsed_ms: Date.now() - reqStartedAt,
              item_count: summary.total
            }, { sink: logSink });
            if (!res.writableEnded) {
              res.write(`${JSON.stringify({ type: "done", summary })}\n`);
              res.end();
            }
            return;
          }

          const summary = await trackingSvc.queryTracking({
            blNumbers: Array.isArray(body?.blNumbers) ? body.blNumbers : [],
            rawText: typeof body?.rawText === "string" ? body.rawText : (typeof body?.blNo === "string" ? body.blNo : ""),
            includeDetails: body?.includeDetails ?? null,
            signal: abortCtrl.signal
          });
          logApiMetadata("tracking_query", {
            status: 200,
            elapsed_ms: Date.now() - reqStartedAt,
            item_count: summary.total
          }, { sink: logSink });
          sendJson(res, 200, summary);
        } catch (err) {
          const status = err?.statusCode || 400;
          const code = err?.code || "TRACKING_QUERY_ERROR";
          logApiMetadata("tracking_query", { status, elapsed_ms: Date.now() - reqStartedAt, code }, { sink: logSink });
          if (res.headersSent) {
            if (!res.writableEnded) {
              res.write(`${JSON.stringify({ type: "error", code, message: err?.message || "提单查询失败" })}\n`);
              res.end();
            }
          } else {
            sendJson(res, status, {
              ok: false,
              code,
              message: err?.message || "提单查询失败，请检查提单号后重试"
            });
          }
        }
        return;
      }

      if (pathname === "/api/tracking/detail" && req.method === "POST") {
        const reqStartedAt = Date.now();
        const clientIp = getClientIp(req);
        const ipRate = trackingIpLimiter.check(clientIp);
        if (!ipRate.allowed) {
          sendJson(res, 429, {
            ok: false,
            code: "RATE_LIMITED",
            message: `查询过于频繁，请 ${ipRate.retryAfterSec} 秒后重试`
          }, { "Retry-After": String(ipRate.retryAfterSec) });
          return;
        }
        try {
          const body = await readJsonBody(req, 64 * 1024);
          const data = await trackingSvc.getContainerDetail(body?.blNo, body?.containerNo);
          logApiMetadata("tracking_detail", { status: 200, elapsed_ms: Date.now() - reqStartedAt, item_count: 1 }, { sink: logSink });
          sendJson(res, 200, data);
        } catch (err) {
          const status = err?.statusCode || 502;
          logApiMetadata("tracking_detail", { status, elapsed_ms: Date.now() - reqStartedAt, code: err?.code || "TRACKING_DETAIL_ERROR" }, { sink: logSink });
          sendJson(res, status, {
            ok: false,
            code: err?.code || "TRACKING_DETAIL_ERROR",
            message: status === 400 ? (err?.message || "参数无效") : "暂未能获取箱子流转节点，请稍后重试"
          });
        }
        return;
      }

      if (pathname === "/api/tracking/parse-file" && req.method === "POST") {
        const reqStartedAt = Date.now();
        try {
          const body = await readJsonBody(req, 6 * 1024 * 1024);
          const filename = String(body?.filename || "bl-list.txt");
          const base64 = String(body?.base64 || "").replace(/^data:[^;]+;base64,/, "");
          if (!base64) {
            sendJson(res, 400, { ok: false, code: "EMPTY_FILE", message: "上传文件内容为空" });
            return;
          }
          const buf = Buffer.from(base64, "base64");
          const verified = verifyUploadedFileBuffer(buf, filename, body?.mimeType || "");
          if (!["xlsx", "csv", "text"].includes(verified.kind)) {
            sendJson(res, 415, { ok: false, code: "UNSUPPORTED_TRACKING_FILE", message: "仅支持上传 .txt、.csv 或 .xlsx 文件导入提单号" });
            return;
          }
          const parsedDoc = await parseVerifiedDocument(verified, buf, { cacheDir: path.join(rootDir, "server/.cache") });
          // Extract candidate tokens from tables (preferring B/L column if header exists) or raw text
          let rawTokensText = parsedDoc.text || "";
          if (Array.isArray(parsedDoc.tables) && parsedDoc.tables.length) {
            const extractedCells = [];
            for (const tbl of parsedDoc.tables) {
              const rows = Array.isArray(tbl.rows) ? tbl.rows : [];
              if (!rows.length) continue;
              const header = rows[0].map((c) => String(c || "").toLowerCase());
              const blColIdx = header.findIndex((h) => /(?:^|\b)(?:b\/?l|bl\s*no|bill\s*of\s*lading|提单号?)(?:\b|$)/i.test(h));
              const startRow = blColIdx >= 0 ? 1 : 0;
              for (let r = startRow; r < rows.length; r += 1) {
                if (blColIdx >= 0) {
                  if (rows[r][blColIdx]) extractedCells.push(rows[r][blColIdx]);
                } else {
                  for (const cell of rows[r]) {
                    if (cell) extractedCells.push(cell);
                  }
                }
              }
            }
            if (extractedCells.length) rawTokensText = extractedCells.join("\n");
          }
          const parsed = parseBatchBlInput(rawTokensText);
          logApiMetadata("tracking_parse_file", {
            status: 200,
            elapsed_ms: Date.now() - reqStartedAt,
            total_bytes: buf.length,
            item_count: parsed.valid.length,
            kinds: [verified.kind]
          }, { sink: logSink });
          sendJson(res, 200, {
            ok: true,
            valid: parsed.valid,
            duplicate_count: parsed.duplicateCount,
            invalid_count: parsed.invalid.length
          });
        } catch (err) {
          const status = err instanceof IntakeSecurityError ? (err.statusCode || 400) : 400;
          sendJson(res, status, {
            ok: false,
            code: err?.code || "TRACKING_FILE_ERROR",
            message: err?.message || "无法从该文件中读取提单号"
          });
        }
        return;
      }

      if (pathname === "/api/export/tracking-xlsx" && req.method === "POST") {
        const reqStartedAt = Date.now();
        try {
          const body = await readJsonBody(req, 5 * 1024 * 1024);
          const items = Array.isArray(body?.items) ? body.items : [];
          if (!items.length) {
            sendJson(res, 400, { ok: false, code: "EMPTY_EXPORT", message: "没有可导出的提单查询结果" });
            return;
          }
          const xlsxBuf = buildTrackingXlsxBuffer(items);
          const filename = buildTrackingExportFilename();
          const encodedName = encodeURIComponent(filename);
          logApiMetadata("tracking_export_xlsx", {
            status: 200,
            elapsed_ms: Date.now() - reqStartedAt,
            item_count: items.length,
            total_bytes: xlsxBuf.length
          }, { sink: logSink });
          res.writeHead(200, {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": `attachment; filename="SITC_Tracking.xlsx"; filename*=UTF-8''${encodedName}`,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "strict-origin-when-cross-origin"
          });
          res.end(xlsxBuf);
        } catch (err) {
          sendJson(res, 400, { ok: false, code: "EXPORT_ERROR", message: "导出 Excel 失败，请重试" });
        }
        return;
      }

      if (pathname === "/api/sitc/tracking" && req.method === "GET") {
        const blNo = (url.searchParams.get("blNo") || "").trim().toUpperCase();
        const containerNo = (url.searchParams.get("containerNo") || "").trim().toUpperCase();
        if (!blNo && !containerNo) {
          sendJson(res, 400, { ok: false, code: "MISSING_QUERY", message: "请输入提单号或箱号" });
          return;
        }
        const coords = typeof sitcSync.loadCoordRegistry === "function" ? await sitcSync.loadCoordRegistry() : {};
        try {
          if (containerNo && !blNo) {
            const data = await ebusClient.trackContainerHistory(containerNo);
            sendJson(res, 200, { ok: true, mode: "container", ...data });
          } else {
            const data = await ebusClient.trackBillOfLading(blNo, { coordRegistry: coords, includeContainerDetails: true });
            sendJson(res, 200, { mode: "bl", ...data });
          }
        } catch (err) {
          sendJson(res, 502, { ok: false, code: "TRACKING_UPSTREAM_ERROR", message: err.message });
        }
        return;
      }

      if (pathname === "/api/sitc/tracking/batch" && req.method === "POST") {
        const body = await readJsonBody(req);
        const blNumbers = Array.isArray(body?.blNumbers) ? body.blNumbers : [];
        if (!blNumbers.length) {
          sendJson(res, 400, { ok: false, code: "EMPTY_BATCH", message: "请至少输入一个提单号" });
          return;
        }
        if (blNumbers.length > 50) {
          sendJson(res, 400, { ok: false, code: "BATCH_LIMIT_EXCEEDED", message: "单次批量最多查询 50 个提单号" });
          return;
        }
        const coords = typeof sitcSync.loadCoordRegistry === "function" ? await sitcSync.loadCoordRegistry() : {};
        const data = await ebusClient.batchTrackBills(blNumbers, { coordRegistry: coords, maxCount: 50 });
        sendJson(res, 200, data);
        return;
      }

      if (pathname === "/api/export/schedules-xlsx" && req.method === "POST") {
        const body = await readJsonBody(req);
        const { snapshot } = await sitcSync.getNetworkSnapshot();
        const originCode = String(body?.origin || "").trim().toUpperCase();
        const destinationCode = String(body?.destination || "").trim().toUpperCase();
        const schedules = Array.isArray(body?.schedules) ? body.schedules : [];
        if (!schedules.length) {
          sendJson(res, 400, { ok: false, code: "EMPTY_EXPORT", message: "没有可导出的船期方案" });
          return;
        }
        const portsMap = { ...(snapshot?.ports || {}), ...(body?.portsMap || {}) };
        const xlsxBuf = buildScheduleXlsxBuffer({
          originCode,
          destinationCode,
          schedules,
          portsMap,
          dateFrom: body?.dateFrom || "",
          dateTo: body?.dateTo || "",
          fetchedAt: body?.fetchedAt || snapshot?.fetched_at || ""
        });
        const fileName = buildScheduleExportFilename(originCode, destinationCode);
        res.writeHead(200, {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${fileName}"`,
          "Cache-Control": "no-store"
        });
        res.end(xlsxBuf);
        return;
      }

      if (pathname === "/api/export/schedules" && req.method === "POST") {
        const body = await readJsonBody(req);
        const { snapshot } = await sitcSync.getNetworkSnapshot();
        const originCode = String(body?.origin || "").trim().toUpperCase();
        const destinationCode = String(body?.destination || "").trim().toUpperCase();
        const schedules = Array.isArray(body?.schedules) ? body.schedules : [];
        const portsMap = { ...(snapshot?.ports || {}), ...(body?.portsMap || {}) };
        const xml = buildScheduleExcelXml({
          originCode,
          destinationCode,
          originLabel: body?.originLabel || "",
          destinationLabel: body?.destinationLabel || "",
          dateFrom: body?.dateFrom || "",
          dateTo: body?.dateTo || "",
          autoTier: body?.autoTier || "direct",
          schedules,
          portsMap,
          fetchedAt: body?.fetchedAt || snapshot?.fetched_at || ""
        });
        const today = new Date().toISOString().slice(0, 10);
        const fileName = `SITC_JIAXIANG_Schedule_${originCode || "POL"}_${destinationCode || "POD"}_${today}.xls`;
        sendExcel(res, fileName, xml);
        return;
      }

      if (pathname === "/api/export/tracking-batch" && req.method === "POST") {
        const body = await readJsonBody(req);
        let items = Array.isArray(body?.items) ? body.items : null;
        if (!items && Array.isArray(body?.blNumbers) && body.blNumbers.length) {
          const coords = typeof sitcSync.loadCoordRegistry === "function" ? await sitcSync.loadCoordRegistry() : {};
          const batchRes = await ebusClient.batchTrackBills(body.blNumbers, { coordRegistry: coords, maxCount: 50 });
          items = batchRes.items;
        }
        if (!items || !items.length) {
          sendJson(res, 400, { ok: false, code: "EMPTY_EXPORT", message: "没有可导出的提单查询结果" });
          return;
        }
        const xml = buildBatchTrackingExcelXml({ items });
        const today = new Date().toISOString().slice(0, 10);
        sendExcel(res, `SITC_JIAXIANG_Batch_BL_Tracking_${today}.xls`, xml);
        return;
      }

      if (pathname.startsWith("/api/sitc/ports/") && req.method === "GET") {
        const portCode = pathname.slice("/api/sitc/ports/".length).trim().toUpperCase();
        const { snapshot, meta } = await sitcSync.getNetworkSnapshot();
        if (!snapshot) {
          sendJson(res, 503, { ok: false, code: "DATA_UNAVAILABLE", meta });
          return;
        }
        const port = snapshot.ports?.[portCode] || null;
        if (!port) {
          sendJson(res, 404, { ok: false, code: "PORT_NOT_FOUND", message: `Port ${portCode} not found in synced SITC network`, meta });
          return;
        }
        const calls = [];
        for (const v of snapshot.voyages || []) {
          const rot = v.port_calls || [];
          rot.forEach((pc, idx) => {
            if (pc.portCode !== portCode) return;
            calls.push({
              voyage_id: v.voyage_id,
              vessel_name: v.vessel_name,
              vessel_code: v.vessel_code,
              voyage_number: v.voyage_number,
              carrier_name: v.carrier_name,
              item_no: pc.itemNo,
              eta: pc.eta,
              etd: pc.etd,
              ata: null,
              atd: null,
              prev_port: idx > 0 ? rot[idx - 1] : null,
              next_port: idx < rot.length - 1 ? rot[idx + 1] : null,
              port_calls: rot
            });
          });
        }
        calls.sort((a, b) => String(a.etd || a.eta || "").localeCompare(String(b.etd || b.eta || "")));
        sendJson(res, 200, {
          ok: true,
          meta,
          capabilities: snapshot.capabilities,
          port,
          calls
        });
        return;
      }

      if (pathname.startsWith("/api/sitc/vessels/") && req.method === "GET") {
        const queryName = decodeURIComponent(pathname.slice("/api/sitc/vessels/".length)).trim().toUpperCase();
        const { snapshot, meta } = await sitcSync.getNetworkSnapshot();
        if (!snapshot) {
          sendJson(res, 503, { ok: false, code: "DATA_UNAVAILABLE", meta });
          return;
        }
        const vessel = (snapshot.vessels || []).find((v) => v.vessel_key === queryName || v.vessel_name.toUpperCase() === queryName) || null;
        const voyages = (snapshot.voyages || []).filter((v) => v.vessel_key === queryName || v.vessel_name.toUpperCase() === queryName);
        if (!vessel && !voyages.length) {
          sendJson(res, 404, { ok: false, code: "VESSEL_NOT_FOUND", meta });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          meta,
          capabilities: snapshot.capabilities,
          vessel: vessel || { vessel_key: queryName, vessel_name: queryName },
          voyages,
          actual_events: { available: false, ata: null, atd: null },
          realtime_position: { available: false, latitude: null, longitude: null }
        });
        return;
      }

      if (pathname === "/api/sitc/sync" && req.method === "POST") {
        const force = url.searchParams.get("force") === "1";
        const result = await sitcSync.syncNow({ force });
        if (!result.error && typeof portSearch.clearCache === "function") {
          portSearch.clearCache();
        }
        const status = result.error && !result.snapshot ? 502 : 200;
        sendJson(res, status, {
          ok: !result.error,
          skipped: Boolean(result.skipped),
          error: result.error || null,
          meta: result.meta,
          stats: result.snapshot?.stats || null
        });
        return;
      }

      if (pathname === "/api/rates" && req.method === "GET") {
        const store = loadRatesStore(ratesFile);
        const originParam = url.searchParams.get("origin") || "";
        const destParam = url.searchParams.get("destination") || "";
        const matched = originParam && destParam ? lookupRate(store, originParam, destParam) : null;
        sendJson(res, 200, {
          ok: true,
          version: store.version,
          updated_at: store.updated_at,
          source_label: store.source_label,
          origins: summarizeOrigins(store.items),
          total_count: store.items.length,
          warnings: store.warnings || [],
          matched,
          items: store.items
        });
        return;
      }

      if (pathname === "/api/rates/item" && req.method === "PUT") {
        try {
          const body = await readJsonBody(req, 512 * 1024);
          const { item, store } = upsertRateItem(body || {}, ratesFile);
          sendJson(res, 200, {
            ok: true,
            item,
            updated_at: store.updated_at,
            origins: summarizeOrigins(store.items),
            total_count: store.items.length,
            warnings: store.warnings || [],
            items: store.items
          });
        } catch (err) {
          sendJson(res, 400, { ok: false, code: "RATE_UPSERT_ERROR", message: err?.message || "保存运价失败" });
        }
        return;
      }

      if (pathname === "/api/rates/item" && req.method === "DELETE") {
        try {
          const body = await readJsonBody(req, 64 * 1024);
          const originCode = body?.originCode || url.searchParams.get("origin") || "";
          const podCode = body?.podCode || url.searchParams.get("destination") || "";
          const { deleted, store } = deleteRateItem(originCode, podCode, ratesFile);
          sendJson(res, 200, {
            ok: true,
            deleted,
            updated_at: store.updated_at,
            origins: summarizeOrigins(store.items),
            total_count: store.items.length,
            warnings: store.warnings || [],
            items: store.items
          });
        } catch (err) {
          sendJson(res, 400, { ok: false, code: "RATE_DELETE_ERROR", message: err?.message || "删除运价失败" });
        }
        return;
      }

      if (pathname === "/api/rates/import" && req.method === "POST") {
        const reqStartedAt = Date.now();
        try {
          const body = await readJsonBody(req, 8 * 1024 * 1024);
          const filename = String(body?.filename || "rates.xlsx");
          const mode = ["replace_origins", "replace_all", "merge"].includes(body?.mode) ? body.mode : "replace_origins";
          let buffer = null;
          const csvText = typeof body?.csvText === "string" ? body.csvText : "";
          if (body?.base64) {
            const rawB64 = String(body.base64).replace(/^data:[^;]+;base64,/, "");
            buffer = Buffer.from(rawB64, "base64");
            const verified = verifyUploadedFileBuffer(buffer, filename, body?.mimeType || "");
            if (!["xlsx", "csv", "text"].includes(verified.kind)) {
              sendJson(res, 415, { ok: false, code: "UNSUPPORTED_RATE_FILE", message: "仅支持上传 .xlsx 或 .csv 格式运价表" });
              return;
            }
          } else if (!csvText.trim()) {
            sendJson(res, 400, { ok: false, code: "EMPTY_RATE_FILE", message: "上传文件内容为空" });
            return;
          }

          const result = importRatesIntoStore({ buffer, csvText, filename, mode }, ratesFile);
          logApiMetadata("rates_import", {
            status: 200,
            elapsed_ms: Date.now() - reqStartedAt,
            item_count: result.importedCount
          }, { sink: logSink });
          sendJson(res, 200, {
            ok: true,
            imported_count: result.importedCount,
            origins_affected: result.originsAffected,
            updated_at: result.store.updated_at,
            origins: summarizeOrigins(result.store.items),
            total_count: result.store.items.length,
            warnings: result.warnings || [],
            items: result.store.items
          });
        } catch (err) {
          const status = err instanceof IntakeSecurityError ? (err.statusCode || 400) : 400;
          sendJson(res, status, {
            ok: false,
            code: err?.code || "RATE_IMPORT_ERROR",
            message: err?.message || "导入运价表失败"
          });
        }
        return;
      }

      if (pathname === "/api/rates/template-xlsx" && req.method === "GET") {
        try {
          const mode = url.searchParams.get("mode") === "template" ? "template" : "current";
          const store = loadRatesStore(ratesFile);
          const xlsxBuf = buildRateTemplateXlsxBuffer(store, { mode });
          const fname = mode === "template"
            ? "SITC_运价维护模板.xlsx"
            : `SITC_市场运价表_${new Date().toISOString().slice(0, 10)}.xlsx`;
          res.writeHead(200, {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": `attachment; filename="sitc-rates.xlsx"; filename*=UTF-8''${encodeURIComponent(fname)}`,
            "Content-Length": String(xlsxBuf.length),
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "strict-origin-when-cross-origin"
          });
          res.end(xlsxBuf);
        } catch (err) {
          sendJson(res, 500, { ok: false, code: "RATE_EXPORT_ERROR", message: err?.message || "生成模板失败" });
        }
        return;
      }

      if (pathname === "/api/agreements/lookup" && req.method === "GET") {
        const code = url.searchParams.get("code") || "";
        const origin = url.searchParams.get("origin") || "";
        const destination = url.searchParams.get("destination") || "";
        const store = loadAgreementsStore(agreementsFile);
        const result = lookupAgreementRate(store, code, origin, destination);
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (pathname === "/api/agreements" && req.method === "GET") {
        const store = loadAgreementsStore(agreementsFile);
        sendJson(res, 200, {
          ok: true,
          version: store.version,
          updated_at: store.updated_at,
          source_label: store.source_label,
          agreements: summarizeAgreements(store.items),
          total_count: store.items.length,
          warnings: store.warnings || [],
          items: store.items
        });
        return;
      }

      if (pathname === "/api/agreements/item" && req.method === "PUT") {
        try {
          const body = await readJsonBody(req, 512 * 1024);
          const { item, store } = upsertAgreementItem(body || {}, agreementsFile);
          sendJson(res, 200, {
            ok: true,
            item,
            updated_at: store.updated_at,
            agreements: summarizeAgreements(store.items),
            total_count: store.items.length,
            warnings: store.warnings || [],
            items: store.items
          });
        } catch (err) {
          sendJson(res, 400, { ok: false, code: "AGREEMENT_UPSERT_ERROR", message: err?.message || "保存协议价失败" });
        }
        return;
      }

      if (pathname === "/api/agreements/item" && req.method === "DELETE") {
        try {
          const body = await readJsonBody(req, 64 * 1024);
          const agreementCode = body?.agreementCode || url.searchParams.get("code") || "";
          const originCode = body?.originCode || url.searchParams.get("origin") || "";
          const podCode = body?.podCode || url.searchParams.get("destination") || "";
          const { deleted, store } = deleteAgreementItem(agreementCode, originCode, podCode, agreementsFile);
          sendJson(res, 200, {
            ok: true,
            deleted,
            updated_at: store.updated_at,
            agreements: summarizeAgreements(store.items),
            total_count: store.items.length,
            warnings: store.warnings || [],
            items: store.items
          });
        } catch (err) {
          sendJson(res, 400, { ok: false, code: "AGREEMENT_DELETE_ERROR", message: err?.message || "删除协议价失败" });
        }
        return;
      }

      if (pathname === "/api/agreements/import" && req.method === "POST") {
        const reqStartedAt = Date.now();
        try {
          const body = await readJsonBody(req, 8 * 1024 * 1024);
          const filename = String(body?.filename || "agreements.xlsx");
          const mode = ["replace_codes", "replace_all", "merge"].includes(body?.mode) ? body.mode : "replace_codes";
          let buffer = null;
          const csvText = typeof body?.csvText === "string" ? body.csvText : "";
          if (body?.base64) {
            const rawB64 = String(body.base64).replace(/^data:[^;]+;base64,/, "");
            buffer = Buffer.from(rawB64, "base64");
            const verified = verifyUploadedFileBuffer(buffer, filename, body?.mimeType || "");
            if (!["xlsx", "csv", "text"].includes(verified.kind)) {
              sendJson(res, 415, { ok: false, code: "UNSUPPORTED_AGREEMENT_FILE", message: "仅支持上传 .xlsx 或 .csv 格式协议价表" });
              return;
            }
          } else if (!csvText.trim()) {
            sendJson(res, 400, { ok: false, code: "EMPTY_AGREEMENT_FILE", message: "上传文件内容为空" });
            return;
          }
          const result = importAgreementsIntoStore({ buffer, csvText, filename, mode }, agreementsFile);
          logApiMetadata("agreements_import", {
            status: 200,
            elapsed_ms: Date.now() - reqStartedAt,
            item_count: result.importedCount
          }, { sink: logSink });
          sendJson(res, 200, {
            ok: true,
            imported_count: result.importedCount,
            codes_affected: result.codesAffected,
            updated_at: result.store.updated_at,
            agreements: summarizeAgreements(result.store.items),
            total_count: result.store.items.length,
            warnings: result.warnings || [],
            items: result.store.items
          });
        } catch (err) {
          const status = err instanceof IntakeSecurityError ? (err.statusCode || 400) : 400;
          sendJson(res, status, {
            ok: false,
            code: err?.code || "AGREEMENT_IMPORT_ERROR",
            message: err?.message || "导入协议价表失败"
          });
        }
        return;
      }

      if (pathname === "/api/agreements/template-xlsx" && req.method === "GET") {
        try {
          const mode = url.searchParams.get("mode") === "template" ? "template" : "current";
          const store = loadAgreementsStore(agreementsFile);
          const xlsxBuf = buildAgreementTemplateXlsxBuffer(store, { mode });
          const fname = mode === "template"
            ? "SITC_客户协议价模板.xlsx"
            : `SITC_客户协议价表_${new Date().toISOString().slice(0, 10)}.xlsx`;
          res.writeHead(200, {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": `attachment; filename="sitc-agreements.xlsx"; filename*=UTF-8''${encodeURIComponent(fname)}`,
            "Content-Length": String(xlsxBuf.length),
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "strict-origin-when-cross-origin"
          });
          res.end(xlsxBuf);
        } catch (err) {
          sendJson(res, 500, { ok: false, code: "AGREEMENT_EXPORT_ERROR", message: err?.message || "导出协议表失败" });
        }
        return;
      }

      if (pathname === "/api/intake/capabilities" && req.method === "GET") {
        sendJson(res, 200, docIntake.getCapabilities());
        return;
      }

      if (pathname === "/api/intake/parse" && req.method === "POST") {
        const reqStartedAt = Date.now();
        const clientIp = getClientIp(req);
        const ipRate = intakeIpLimiter.check(clientIp);
        if (!ipRate.allowed) {
          logApiMetadata("intake_parse", { status: 429, elapsed_ms: Date.now() - reqStartedAt, code: "RATE_LIMITED" }, { sink: logSink });
          sendJson(res, 429, {
            ok: false,
            code: "RATE_LIMITED",
            message: `资料解析请求过于频繁，请 ${ipRate.retryAfterSec} 秒后重试`
          }, { "Retry-After": String(ipRate.retryAfterSec) });
          return;
        }

        const runOcrHook = async (ocrFn) => {
          const ocrRate = ocrIpLimiter.check(clientIp);
          if (!ocrRate.allowed) {
            throw new IntakeSecurityError(
              "OCR_RATE_LIMITED",
              `图片/扫描件识别频率较高，请 ${ocrRate.retryAfterSec} 秒后重试，或直接粘贴文字`,
              429
            );
          }
          const slot = await ocrGate.acquire();
          if (!slot.acquired) {
            throw new IntakeSecurityError(
              "OCR_CONCURRENCY_BUSY",
              "当前同时识别的图片较多，请稍候几秒再试",
              429
            );
          }
          try {
            return await ocrFn();
          } finally {
            slot.release();
          }
        };

        try {
          const payload = await docIntake.handleHttpParseRequest(req, { runOcrHook });
          const auditMeta = payload?._audit_meta || {};
          if (payload && "_audit_meta" in payload) delete payload._audit_meta;
          logApiMetadata("intake_parse", {
            status: 200,
            elapsed_ms: Date.now() - reqStartedAt,
            file_count: auditMeta.file_count,
            total_bytes: auditMeta.total_bytes,
            kinds: auditMeta.kinds
          }, { sink: logSink });
          sendJson(res, 200, payload);
        } catch (err) {
          const status = err instanceof IntakeSecurityError ? (err.statusCode || 400) : 400;
          const code = err?.code || "INTAKE_PARSE_ERROR";
          logApiMetadata("intake_parse", {
            status,
            elapsed_ms: Date.now() - reqStartedAt,
            code
          }, { sink: logSink });
          sendJson(res, status, {
            ok: false,
            code,
            message: err?.message || "资料识别失败，请检查文件格式或内容"
          });
        }
        return;
      }

      return false;
    })();

    return handled !== false;
  }

  return { handleRequest, sitcClient, sitcSync };
}

export function createAppServer(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const live = createLiveApiHandler(options);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const pathname = decodeURIComponent(url.pathname);
      const handled = await live.handleRequest(req, res, url, { standalone: true });
      if (handled || res.writableEnded) return;

      if (pathname.startsWith("/api/")) {
        sendJson(res, 404, { ok: false, code: "NOT_FOUND", message: "Unknown API endpoint" });
        return;
      }

      // Static file serving
      let rel = pathname === "/" ? "/index.html" : pathname;
      const safeRel = path.posix.normalize(rel).replace(/^(\.\.(\/|\\|$))+/, "");
      if (isBlockedStaticPath(safeRel)) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Forbidden");
        return;
      }

      const fullPath = path.join(rootDir, safeRel);
      if (!fullPath.startsWith(path.resolve(rootDir))) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }

      const stat = await fsp.stat(fullPath).catch(() => null);
      if (!stat || !stat.isFile()) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not Found");
        return;
      }

      const ext = path.extname(fullPath).toLowerCase();
      const mime = MIME_TYPES[ext] || "application/octet-stream";
      const data = await fsp.readFile(fullPath);
      res.writeHead(200, {
        "Content-Type": mime,
        "Cache-Control": ext === ".html" || ext === ".js" || ext === ".css" ? "no-cache" : "public, max-age=300"
      });
      res.end(data);
    } catch (err) {
      sendJson(res, 500, { ok: false, code: "INTERNAL_ERROR", message: err.message });
    }
  });

  return { server, sitcClient: live.sitcClient, sitcSync: live.sitcSync };
}

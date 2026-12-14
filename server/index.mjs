import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createSitcClient } from "./lib/sitc-client.mjs";
import { createSitcSyncService } from "./lib/sitc-sync.mjs";
import { createPortSearchService } from "./lib/port-search.mjs";
import { createEbusinessClient } from "./lib/ebusiness-client.mjs";
import { buildScheduleExcelXml, buildBatchTrackingExcelXml } from "./lib/excel-export.mjs";
import { createMaritimeRouter } from "./lib/maritime-router.mjs";
import { createIntakeService } from "./lib/intake/intake-service.mjs";
import { IntakeSecurityError } from "./lib/intake/file-security.mjs";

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

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(body);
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

export function createAppServer({
  rootDir = process.cwd(),
  syncService = null,
  client = null,
  portSearchService = null,
  ebusinessClient = null,
  maritimeRouter = null,
  intakeService = null
} = {}) {
  const sitcClient = client || createSitcClient({
    cacheDir: path.join(rootDir, "server/.cache")
  });
  const ebusClient = ebusinessClient || createEbusinessClient({});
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

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const pathname = decodeURIComponent(url.pathname);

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

        const useExtended = url.searchParams.get("extended") !== "0" && typeof sitcSync.queryExtendedSchedules === "function";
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

        sendJson(res, 200, {
          ok: true,
          meta,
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
        });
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

      if (pathname === "/api/intake/capabilities" && req.method === "GET") {
        sendJson(res, 200, docIntake.getCapabilities());
        return;
      }

      if (pathname === "/api/intake/parse" && req.method === "POST") {
        try {
          const payload = await docIntake.handleHttpParseRequest(req);
          sendJson(res, 200, payload);
        } catch (err) {
          const status = err instanceof IntakeSecurityError ? (err.statusCode || 400) : 400;
          const code = err?.code || "INTAKE_PARSE_ERROR";
          sendJson(res, status, {
            ok: false,
            code,
            message: err?.message || "资料识别失败，请检查文件格式或内容"
          });
        }
        return;
      }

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

  return { server, sitcClient, sitcSync };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  loadDotEnv(process.cwd());
  const port = Number(process.env.PORT || 3000);
  const syncIntervalMs = Number(process.env.SITC_SYNC_INTERVAL_MS || 30 * 60 * 1000);
  const { server, sitcSync } = createAppServer({ rootDir: process.cwd() });

  server.listen(port, "127.0.0.1", async () => {
    console.log(`[sitc-jiaxiang] Proxy & frontend server listening on http://127.0.0.1:${port}`);
    const existing = await sitcSync.getNetworkSnapshot();
    if (!existing.snapshot || existing.meta.is_stale) {
      console.log("[sitc-jiaxiang] Starting initial SITC V21 sync in background...");
      sitcSync.syncNow().then((res) => {
        if (res.error) console.warn("[sitc-jiaxiang] Initial sync error:", res.error);
        else console.log("[sitc-jiaxiang] Initial sync complete:", res.snapshot?.stats);
      });
    } else {
      console.log("[sitc-jiaxiang] Loaded fresh cached snapshot:", existing.snapshot.stats);
    }
    if (syncIntervalMs >= 300_000) {
      setInterval(() => {
        sitcSync.syncNow().catch((err) => console.warn("[sitc-jiaxiang] Scheduled sync error:", err.message));
      }, syncIntervalMs).unref();
    }
  });
}

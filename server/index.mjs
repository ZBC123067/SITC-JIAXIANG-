import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createSitcClient } from "./lib/sitc-client.mjs";
import { createSitcSyncService } from "./lib/sitc-sync.mjs";
import { createPortSearchService } from "./lib/port-search.mjs";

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
  portSearchService = null
} = {}) {
  const sitcClient = client || createSitcClient({
    cacheDir: path.join(rootDir, "server/.cache")
  });
  const sitcSync = syncService || createSitcSyncService({
    client: sitcClient,
    coordFilePath: path.join(rootDir, "server/data/port-coordinates.json"),
    cacheDir: path.join(rootDir, "server/.cache")
  });
  const portSearch = portSearchService || createPortSearchService({
    sitcClient,
    getNetworkSnapshot: () => sitcSync.getNetworkSnapshot(),
    getCoordRegistry: () => (typeof sitcSync.loadCoordRegistry === "function" ? sitcSync.loadCoordRegistry() : {})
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
        if (!snapshot) {
          sendJson(res, 503, {
            ok: false,
            code: "DATA_UNAVAILABLE",
            message: meta.last_error || "SITC schedule data has not been synced yet.",
            meta
          });
          return;
        }
        const origin = url.searchParams.get("origin") || "";
        const destination = url.searchParams.get("destination") || "";
        const date = url.searchParams.get("date") || "";
        const maxTransfers = url.searchParams.has("maxTransfers") ? Number(url.searchParams.get("maxTransfers")) : 2;
        const minTransferHours = url.searchParams.has("minTransferHours") ? Number(url.searchParams.get("minTransferHours")) : undefined;
        const maxTransferHours = url.searchParams.has("maxTransferHours") ? Number(url.searchParams.get("maxTransferHours")) : undefined;
        const result = sitcSync.buildSchedulesQuery(snapshot, {
          origin,
          destination,
          date,
          maxTransfers,
          minTransferHours,
          maxTransferHours
        });
        sendJson(res, 200, {
          ok: true,
          meta,
          origin: origin.toUpperCase(),
          destination: destination.toUpperCase(),
          date,
          direct: result.direct,
          transshipment1: result.transshipment1 || [],
          transshipment2: result.transshipment2 || [],
          transshipment: result.transshipment,
          routing_rules: result.routingRules || null
        });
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

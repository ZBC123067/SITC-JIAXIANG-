import { addCalendarDays } from "../../assets/intent-search.js";

import { searchSitcSchedules } from "../sitc-schedules.mjs";
import { applyBookingCutoffFilter } from "./schedule-enrichment.mjs";
import { agreementPorts } from "./agreement-engine.mjs";

const portPattern = /^[A-Z]{2}[A-Z0-9]{3}$/;
const businessDay = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date());
function validDate(day) {
  const ms = Date.parse(day + "T00:00:00Z");
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(ms) && new Date(ms).toISOString().startsWith(day);
}
function validPeriod(from, to, span) {
  return validDate(from) && validDate(to) && from <= to && to <= addCalendarDays(from, span);
}

function computeReachablePortsFromSnapshot(snapshot, originCode) {
  const pol = String(originCode || "").trim().toUpperCase();
  const voyages = Array.isArray(snapshot?.voyages) ? snapshot.voyages : [];
  if (!pol || !voyages.length) return [];

  const nowDate = businessDay();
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

// Only complete rotations can produce a route. Do this after commercial
// enrichment, which can introduce additional endpoint-only transfer plans.
function attachRoutes(result, seaRouter, registry) {
  const byId = new Map();
  function enrich(item) {
    if (item.id && byId.has(item.id)) return byId.get(item.id);
    const incomplete = part => part.map_full_route_allowed === false || part.full_rotation_verified === false ||
      ["QUERY_PAIR_EVIDENCE_ONLY", "AMBIGUOUS_CONFLICT"].includes(part.evidence_level);
    const blocked = incomplete(item) || item.legs.some(incomplete);
    const schedule = blocked ? {
      ...item, map_full_route_allowed: false, sea_route_status: "blocked_incomplete_rotation",
      sea_route_error: "挂靠顺序尚未核实，暂不绘制海路。",
      legs: item.legs.map(leg => ({ ...leg, sea_path_status: "blocked_incomplete_rotation", sea_points: [], sea_segments: [] }))
    } : seaRouter.enrichSchedule(item, registry);
    if (item.id) byId.set(item.id, schedule);
    return schedule;
  }
  const direct = result.direct.map(enrich);
  const transshipment1 = result.transshipment1.map(enrich);
  const transshipment2 = result.transshipment2.map(enrich);
  return { ...result, direct, transshipment1, transshipment2, transshipment: [...transshipment1, ...transshipment2] };
}

// Website searches cover 15 calendar days per request. The public response
// establishes a port pair, never a complete audited rotation or available space.
async function publicSchedules(ctx, res, query) {
  const { origin, destination, dateFrom, dateTo, maxTransfers, limit, todayIso, includeCutoff } = query;
  if (!validPeriod(dateFrom, dateTo, 34)) return ctx.sendJson(res, 400, { message: "官网船期最多查询 5 周。" });
  const controller = new AbortController();
  res.once("close", () => { if (!res.writableEnded) controller.abort(); });
  const groups = [[], [], []], seen = new Set();
  const modes = maxTransfers ? ["direct", "transfer"] : ["direct"];
  let problem, completed = 0;
  windows: for (let startDate = dateFrom; startDate <= dateTo; startDate = addCalendarDays(startDate, 15)) {
    for (const mode of modes) {
      if (controller.signal.aborted) return;
      let result;
      try {
        result = await searchSitcSchedules({ origin, destination, startDate, mode },
          { requestProvider: ctx.requestProvider, signal: controller.signal });
        completed++;
      } catch (error) {
        problem = error;
        if (error.status === 429 || error.status === 400 || controller.signal.aborted) break windows;
        continue;
      }
      for (const row of result.sailings) {
        const transfers = row.viaCodes.length;
        if (row.etd.slice(0, 10) > dateTo || seen.has(row.id) || transfers > maxTransfers) continue;
        if (row.legs.length !== transfers + 1) { problem ||= new Error("Incomplete transfer"); continue; }
        seen.add(row.id);
        const ports = [origin, ...row.viaCodes, destination];
        const services = row.service.split(" → ");
        const legs = row.legs.map((leg, i) => ({
          ...leg, from: ports[i], to: ports[i + 1], service_line_code: services[i] || "",
          depart: i === 0 ? row.etd : null, arrive: i === transfers ? row.eta : null,
          from_terminal_name: i === 0 ? row.terminal : null, sea_points: [], sea_path_status: "blocked_incomplete_rotation"
        }));
        groups[transfers].push({ ...row, legs, transfers, via: row.viaCodes,
          map_full_route_allowed: false, sea_route_status: "blocked_incomplete_rotation" });
      }
    }
  }
  if (controller.signal.aborted) return;
  if (problem && (!completed || !seen.size)) {
    return ctx.sendJson(res, problem.status || 502, { ok: false, code: problem.code || "WEBSITE_ERROR",
      message: problem.status ? problem.message : "官网中转航段不完整，请在 SITC 官网核对。" });
  }
  const [direct, transshipment1, transshipment2] = groups.map(rows =>
    applyBookingCutoffFilter(rows, { todayIso, dateFrom, includeCutoff }).kept.slice(0, limit));
  ctx.sendJson(res, 200, { ok: true, source: "website", origin, destination, dateFrom, dateTo,
    query_window: { partial_failure: Boolean(problem) }, direct, transshipment1, transshipment2 });
}

export async function serveSchedules(ctx, req, res, url) {
  const { network, configured, sitcSync, scheduleEnricher, scheduleRouteCache, seaRouter, sendJson } = ctx;
  const params = url.searchParams;
  const origin = (params.get("origin") || "").trim().toUpperCase();
  const destination = (params.get("destination") || "").trim().toUpperCase();
  const todayIso = businessDay();
  const dateFrom = params.get("dateFrom") || params.get("date") || todayIso;
  const dateTo = params.get("dateTo") || (validDate(dateFrom) && addCalendarDays(dateFrom, 45));
  const maxTransfers = Number(params.get("maxTransfers") ?? 2);
  const limit = Number(params.get("limit") ?? 8);
  const minTransferHours = Number(params.get("minTransferHours") ?? 6);
  const maxTransferHours = Number(params.get("maxTransferHours") ?? 336);
  if (!portPattern.test(origin) || !portPattern.test(destination) || origin === destination ||
      !validPeriod(dateFrom, dateTo, 365) || ![0, 1, 2].includes(maxTransfers) ||
      !Number.isInteger(limit) || limit < 1 || limit > 50 ||
      !(0 <= minTransferHours && minTransferHours <= maxTransferHours && maxTransferHours <= 720)) {
    return sendJson(res, 400, { ok: false, message: "请选择不同的港口，核对日期和中转条件。查询区间最长 365 天。" });
  }
  if (params.get("source") === "website") {
    return publicSchedules(ctx, res, { origin, destination, dateFrom, dateTo, maxTransfers, limit,
      todayIso, includeCutoff: params.get("includeCutoff") === "1" });
  }
  const { snapshot, meta } = await network();
  const fastMode = params.get("fast") === "1" || !configured();
  const optimize = params.get("optimize") === "1";
  const includeCutoff = params.get("includeCutoff") === "1";
  const extended = !fastMode && params.get("extended") !== "0" && !!sitcSync.queryExtendedSchedules;
  if (!snapshot && (!extended || !configured())) {
    return sendJson(res, 503, { ok: false, code: "DATA_UNAVAILABLE", meta,
      message: "暂无 V21 船期快照，请查询官网公开船期或使用已发布船期。" });
  }
  const query = { origin, destination, dateFrom, dateTo, maxTransfers, limit, minTransferHours, maxTransferHours };
  const cacheKey = JSON.stringify([query, extended, optimize, fastMode, includeCutoff, todayIso, snapshot?.fetched_at, meta.data_status]);
  const cached = scheduleRouteCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 180000) return sendJson(res, 200, cached.payload);

  let result;
  try {
    result = extended ? await sitcSync.queryExtendedSchedules(snapshot, query) : sitcSync.buildSchedulesQuery(snapshot, query);
  } catch (error) {
    const status = error.code === "TIMEOUT" ? 504 : error.code === "AUTH_COOLDOWN" ? 503 : 502;
    return sendJson(res, status, { ok: false, code: error.code || "SITC_API_ERROR", message: "暂时无法获取 SITC 船期。", meta });
  }
  const queryWindow = result.query_window ? { ...result.query_window } : null;
  if (queryWindow) delete queryWindow.warnings;
  if (queryWindow?.all_failed && !result.direct?.length && !result.transshipment?.length) {
    const code = queryWindow.error_codes?.[0] || "SITC_API_FAILED";
    return sendJson(res, code === "TIMEOUT" ? 504 : code === "AUTH_COOLDOWN" ? 503 : 502, {
      ok: false, code, message: "SITC 请求失败，暂时无法确认该区间的船期。", query_window: queryWindow, meta
    });
  }
  const registry = { ...snapshot?.ports, ...await ctx.getCoordRegistry() };
  let payload = {
    ok: true, meta, fast_snapshot: fastMode, origin, destination, date: dateFrom, dateFrom, dateTo,
    total_found: result.total_found, auto_tier: result.auto_tier,
    direct: result.direct || [], transshipment1: result.transshipment1 || [], transshipment2: result.transshipment2 || [],
    incomplete_voyages_count: result.incomplete_voyages_count || 0,
    incomplete_breakdown: result.incomplete_breakdown || queryWindow?.incomplete_breakdown,
    imprecise_date_transfers_skipped: result.imprecise_date_transfers_skipped || 0,
    ambiguous_schedules_count: result.ambiguous_schedules_count || 0,
    query_pair_only_count: result.query_pair_only_count || 0,
    query_pair_only_schedules_count: result.query_pair_only_schedules_count || 0,
    carrier_filter: result.carrier_filter, coverage: snapshot?.coverage,
    routing_rules: result.routingRules, query_window: queryWindow,
    sea_routing: { engine: "arcnautical_ocean_grid_0.05deg", independent_land_audit: "natural_earth_10m_land", strict_land_avoidance: true }
  };
  if (optimize) {
    payload = await scheduleEnricher.enrichAndOptimizeSchedules(payload, {
      originCode: origin, destCode: destination, dateFrom, dateTo, todayIso, portsMap: registry, fastMode, includeCutoff
    });
  }
  for (const [i, key] of ["direct", "transshipment1", "transshipment2"].entries()) {
    payload[key] = i > maxTransfers ? [] : payload[key].filter(item => {
      const day = item.etd?.slice(0, 10);
      return day >= dateFrom && day <= dateTo;
    }).slice(0, limit);
  }
  payload.auto_tier = ["direct", "transshipment1", "transshipment2"].find(key => payload[key].length) || "none";
  payload = attachRoutes(payload, seaRouter, registry);
  if (!queryWindow?.all_failed && !queryWindow?.partial_failure && !queryWindow?.budget_exhausted) {
    if (scheduleRouteCache.size >= 24) scheduleRouteCache.delete(scheduleRouteCache.keys().next().value);
    scheduleRouteCache.set(cacheKey, { at: Date.now(), payload });
  }
  return sendJson(res, 200, payload);
}

export async function serveNavigation(ctx, req, res, url) {
  const { sendJson, network, configured, portSearch, getCoordRegistry, ebusClient, seaRouter, reachableCache } = ctx;
  const { pathname, searchParams: params } = url;
  const q = (params.get("q") ?? params.get("keyword") ?? "").trim();
  if (q.length > 100) return sendJson(res, 400, { ok: false, message: "检索词过长。" });
  if (pathname.endsWith("/ports/search")) {
    const { api_error, ...result } = await portSearch.search(q, {
      limit: Number(params.get("limit") || 15), useApi: params.get("api") !== "0"
    });
    return sendJson(res, 200, result);
  }
  const { snapshot, meta } = await network();
  if (pathname.endsWith("/network")) {
    const compact = params.get("compact") === "1";
    return sendJson(res, 200, {
      ok: true, data_status: meta.data_status, meta, snapshot_available: Boolean(snapshot),
      live_available: configured(), preview: ctx.preview, window: snapshot?.window, stats: snapshot?.stats,
      capabilities: snapshot?.capabilities || { planned_schedules: false, ais_realtime_position: false },
      ports: { ...snapshot?.ports, ...await getCoordRegistry() },
      rate_ports: compact ? agreementPorts() : undefined,
      vessels: compact ? undefined : snapshot?.vessels || [], voyages: compact ? undefined : snapshot?.voyages || []
    });
  }
  if (pathname.endsWith("/ports/reachable")) {
    const origin = (params.get("origin") || "").trim().toUpperCase();
    if (!portPattern.test(origin)) return sendJson(res, 400, { ok: false, message: "请提供起运港代码。" });
    const key = [snapshot?.fetched_at, origin, businessDay()].join("|");
    if (!reachableCache.has(key)) {
      if (reachableCache.size >= 120) reachableCache.clear();
      reachableCache.set(key, computeReachablePortsFromSnapshot(snapshot, origin));
    }
    const items = reachableCache.get(key);
    return sendJson(res, 200, { ok: true, origin, basis: "snapshot", snapshot_fetched_at: snapshot?.fetched_at, count: items.length, items });
  }
  if (pathname.includes("/ports/")) {
    const portCode = pathname.split("/").at(-1).toUpperCase();
    const port = snapshot?.ports?.[portCode];
    if (!port) return sendJson(res, snapshot ? 404 : 503, { ok: false, meta, message: "暂无该港口的挂靠计划。" });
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
    return sendJson(res, 200, {
      ok: true,
      meta,
      capabilities: snapshot.capabilities,
      port,
      calls
    });
  }
  if (pathname.endsWith("/maritime-route")) {
    const input = req.method === "POST" ? await ctx.readJson(req, 32768) : Object.fromEntries(params);
    const route = input.portCalls || input.ports || [input.origin, input.destination];
    const stops = (Array.isArray(route) ? route : String(route).split(","))
      .map(entry => String(entry?.portCode || entry?.port_code || entry || "").trim().toUpperCase());
    if (stops.length < 2 || stops.length > 30 || !stops.every(code => portPattern.test(code))) {
      return sendJson(res, 400, { ok: false, message: "请提供 2 至 30 个有效的港口代码。" });
    }
    const result = seaRouter.routePortSequence(stops, { ...snapshot?.ports, ...await getCoordRegistry() });
    const ok = result.sea_route_status === "ok";
    return sendJson(res, 200, { ok, ...result, sea_geojson: ok ? seaRouter.toSeaGeoJson(result.sea_points) : null });
  }
  if (pathname.endsWith("/vessels/search")) {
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
  const vesselCode = params.get("vesselCode")?.trim() || "";
  const vesselName = params.get("vesselName")?.trim() || "";
  const dateFrom = params.get("dateFrom");
  const dateTo = params.get("dateTo");
  if ((!vesselName && !vesselCode) || vesselName.length > 100 || vesselCode.length > 30 ||
      ((dateFrom || dateTo) && !validPeriod(dateFrom, dateTo, 90))) {
    return sendJson(res, 400, { ok: false, message: "请核对船名、船舶代码和查询日期。" });
  }
  try {
    const data = await ebusClient.getVesselMovement({ vesselCode, vesselName, dateFrom, dateTo, coordRegistry: await getCoordRegistry() });
    const { error, ...movement } = data;
    // The public movement feed contains actual events, not a verified AIS
    // track. Do not publish a linear estimate between calls as a position.
    if (movement.deduced_position?.mode === "deduced_underway") movement.deduced_position = null;
    return sendJson(res, data.ok ? 200 : 404, movement);
  } catch (error) {
    return sendJson(res, error.status === 429 ? 429 : 502, { ok: false, code: "VESSEL_MOVEMENT_ERROR", message: "暂时无法获取船舶动态，请稍后重试。" });
  }
}

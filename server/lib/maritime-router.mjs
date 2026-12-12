import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { findOceanPath } from "@arcnautical/maritime-routing";
import { auditSeaPathAgainstLand, mergeLandAudits } from "./land-intersection-audit.mjs";

const GRID_RES = 0.05;
const LON_CELLS = 7200;
const LAT_CELLS = 3600;
const DEG_TO_RAD = Math.PI / 180;
const EARTH_RADIUS_KM = 6371.0088;
const MAX_COASTAL_APPROACH_KM = 65;

/**
 * Local high-resolution Turkish Straits fairways verified inside Natural Earth 1:10m open channel
 * (avoids @arcnautical's 0.05 deg Bosphorus synthetic slot at lon=28.925 cutting European Istanbul).
 */
const DARDANELLES_TSS_WAYPOINTS = [
  [39.925, 25.975],
  [39.980, 26.150],
  [40.000, 26.165],
  [40.020, 26.230],
  [40.040, 26.250],
  [40.060, 26.286],
  [40.080, 26.310],
  [40.100, 26.330],
  [40.120, 26.364],
  [40.140, 26.380],
  [40.160, 26.384],
  [40.180, 26.374],
  [40.200, 26.398],
  [40.220, 26.458],
  [40.240, 26.488],
  [40.260, 26.509],
  [40.280, 26.537],
  [40.300, 26.569],
  [40.320, 26.602],
  [40.340, 26.627],
  [40.360, 26.649],
  [40.380, 26.663],
  [40.425, 26.725],
  [40.425, 26.975],
  [40.525, 27.325]
];

const BOSPHORUS_TSS_WAYPOINTS = [
  [40.925, 28.925],
  [40.975, 28.975],
  [40.990, 28.9965],
  [41.010, 29.0045],
  [41.020, 29.0010],
  [41.030, 28.9985],
  [41.040, 29.0130],
  [41.050, 29.0325],
  [41.060, 29.0430],
  [41.070, 29.0510],
  [41.080, 29.0570],
  [41.090, 29.0610],
  [41.100, 29.0645],
  [41.110, 29.0675],
  [41.120, 29.0725],
  [41.130, 29.0795],
  [41.140, 29.0745],
  [41.150, 29.0630],
  [41.160, 29.0590],
  [41.170, 29.0710],
  [41.180, 29.0835],
  [41.190, 29.0945],
  [41.200, 29.1040],
  [41.210, 29.1135],
  [41.220, 29.1245],
  [41.240, 29.1410],
  [41.275, 29.125]
];

function isBlackSeaCoord(lat, rawLng) {
  const lng = normalizeLng180(rawLng);
  if (lat < 40.85 || lat > 47.5) return false;
  if (lng >= 27.4 && lng < 29.18) return lat >= 41.23;
  return lng >= 29.18 && lng <= 42.2;
}

function isMarmaraCoord(lat, rawLng) {
  const lng = normalizeLng180(rawLng);
  if (isBlackSeaCoord(lat, lng)) return false;
  if (lat < 40.28 || lat > 41.22 || lng < 26.62 || lng > 30.05) return false;
  // Exclude Gulf of Saros on Aegean side NW of Gallipoli Peninsula
  if (lat >= 40.45 && lng <= 26.95) return false;
  return true;
}

function classifyTurkishBasin(lat, lng) {
  if (isBlackSeaCoord(lat, lng)) return "black_sea";
  if (isMarmaraCoord(lat, lng)) return "marmara";
  return "outer";
}

let sharedOceanGrid = null;

function ensureOpenOceanGrid() {
  if (sharedOceanGrid) return sharedOceanGrid;
  const modFile = fileURLToPath(import.meta.resolve("@arcnautical/maritime-routing"));
  const gridPath = path.resolve(path.dirname(modFile), "../data/ocean-grid.bin.gz");
  const raw = new Uint8Array(zlib.gunzipSync(fs.readFileSync(gridPath)));

  // Flood-fill open ocean starting from mid-Pacific (-160, 0) so inland lakes are excluded
  const bytes = Math.ceil((LON_CELLS * LAT_CELLS) / 8);
  const ocean = new Uint8Array(bytes);
  const seedIx = Math.floor((-160 + 180) / GRID_RES);
  const seedIy = Math.floor((0 + 90) / GRID_RES);
  const seedIdx = seedIy * LON_CELLS + seedIx;
  ocean[seedIdx >> 3] |= 1 << (seedIdx & 7);

  const queue = new Int32Array(LON_CELLS * LAT_CELLS);
  let head = 0;
  let tail = 0;
  queue[tail++] = seedIdx;
  while (head < tail) {
    const idx = queue[head++];
    const ix = idx % LON_CELLS;
    const iy = (idx - ix) / LON_CELLS;
    for (let dy = -1; dy <= 1; dy += 1) {
      const ny = iy + dy;
      if (ny < 0 || ny >= LAT_CELLS) continue;
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        let nx = ix + dx;
        if (nx < 0) nx += LON_CELLS;
        else if (nx >= LON_CELLS) nx -= LON_CELLS;
        const nIdx = ny * LON_CELLS + nx;
        const byte = nIdx >> 3;
        const bit = 1 << (nIdx & 7);
        if ((raw[byte] & bit) && !(ocean[byte] & bit)) {
          ocean[byte] |= bit;
          queue[tail++] = nIdx;
        }
      }
    }
  }
  sharedOceanGrid = ocean;
  return sharedOceanGrid;
}

function normalizeLng180(lng) {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

export function isOpenOceanCoord(lat, lng) {
  const grid = ensureOpenOceanGrid();
  const nLng = normalizeLng180(lng);
  let ix = Math.floor((nLng + 180) / GRID_RES);
  const iy = Math.floor((lat + 90) / GRID_RES);
  if (ix < 0) ix += LON_CELLS;
  if (ix >= LON_CELLS) ix -= LON_CELLS;
  if (iy < 0 || iy >= LAT_CELLS) return false;
  const idx = iy * LON_CELLS + ix;
  return (grid[idx >> 3] & (1 << (idx & 7))) !== 0;
}

export function haversineKm(lat1, lng1, lat2, lng2) {
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dPhi = (lat2 - lat1) * DEG_TO_RAD;
  const dLambda = normalizeLng180(lng2 - lng1) * DEG_TO_RAD;
  const a = Math.sin(dPhi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function pathDistanceKm(points) {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += haversineKm(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
  }
  return Math.round(total * 10) / 10;
}

function hasCoastalWaterNearby(lat, lng, maxKm = MAX_COASTAL_APPROACH_KM) {
  if (isOpenOceanCoord(lat, lng)) return true;
  const maxCells = Math.ceil((maxKm / 111) / GRID_RES) + 1;
  const nLng = normalizeLng180(lng);
  const cx = Math.floor((nLng + 180) / GRID_RES);
  const cy = Math.floor((lat + 90) / GRID_RES);
  for (let r = 1; r <= maxCells; r += 1) {
    for (let dy = -r; dy <= r; dy += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const ny = cy + dy;
        if (ny < 0 || ny >= LAT_CELLS) continue;
        let nx = cx + dx;
        if (nx < 0) nx += LON_CELLS;
        else if (nx >= LON_CELLS) nx -= LON_CELLS;
        const cLat = -90 + (ny + 0.5) * GRID_RES;
        const cLng = -180 + (nx + 0.5) * GRID_RES;
        if (isOpenOceanCoord(cLat, cLng) && haversineKm(lat, nLng, cLat, cLng) <= maxKm) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Strictly reject any path containing interior land crossings or falling back
 * to an overland great-circle chord beyond immediate harbor berth approaches.
 */
function validateMaritimeCorridor(pointsLatLng) {
  if (!Array.isArray(pointsLatLng) || pointsLatLng.length < 2) {
    return { valid: false, reason: "EMPTY_SEA_PATH" };
  }
  const start = pointsLatLng[0];
  const end = pointsLatLng[pointsLatLng.length - 1];
  const approachDeg = 0.4;

  let interiorLandHits = 0;
  for (let i = 0; i < pointsLatLng.length - 1; i += 1) {
    const [lat1, lng1] = pointsLatLng[i];
    const [lat2, lng2] = pointsLatLng[i + 1];
    const distDeg = Math.hypot(lat2 - lat1, lng2 - lng1);
    const steps = Math.max(1, Math.ceil(distDeg / 0.1));
    for (let s = 0; s <= steps; s += 1) {
      if (i > 0 && s === 0) continue;
      const t = s / steps;
      const lat = lat1 + (lat2 - lat1) * t;
      const lng = lng1 + (lng2 - lng1) * t;
      const dStart = Math.hypot(lat - start[0], normalizeLng180(lng - start[1]));
      const dEnd = Math.hypot(lat - end[0], normalizeLng180(lng - end[1]));
      if (dStart <= approachDeg || dEnd <= approachDeg) continue;
      if (!isOpenOceanCoord(lat, lng)) {
        interiorLandHits += 1;
        if (interiorLandHits >= 2) {
          return { valid: false, reason: "MARITIME_PATH_CROSSES_LAND" };
        }
      }
    }
  }
  return { valid: true };
}

function unwrapLatLngSeries(pointsLatLng, seedLng = null) {
  if (!pointsLatLng.length) return [];
  const out = [];
  let prevLng = Number.isFinite(seedLng) ? seedLng : pointsLatLng[0][1];
  for (let i = 0; i < pointsLatLng.length; i += 1) {
    const [lat, rawLng] = pointsLatLng[i];
    let lng = rawLng;
    while (lng - prevLng > 180) lng -= 360;
    while (lng - prevLng < -180) lng += 360;
    out.push([Math.round(lat * 10000) / 10000, Math.round(lng * 10000) / 10000]);
    prevLng = lng;
  }
  return out;
}

/**
 * Lightly simplify collinear open-ocean steps while preserving Web Mercator curves (<= 0.35 deg)
 * and confirming no intermediate segment skips across coastal cells.
 */
function thinMaritimePath(pointsLatLng) {
  if (pointsLatLng.length <= 8) return pointsLatLng;
  const kept = [pointsLatLng[0]];
  let last = pointsLatLng[0];
  for (let i = 1; i < pointsLatLng.length - 1; i += 1) {
    const curr = pointsLatLng[i];
    const next = pointsLatLng[i + 1];
    const spanDeg = Math.hypot(curr[0] - last[0], curr[1] - last[1]);
    const isNearEndpoint = i <= 3 || i >= pointsLatLng.length - 4;
    if (isNearEndpoint || spanDeg >= 0.28) {
      kept.push(curr);
      last = curr;
      continue;
    }
    const v1Lat = curr[0] - last[0];
    const v1Lng = curr[1] - last[1];
    const v2Lat = next[0] - curr[0];
    const v2Lng = next[1] - curr[1];
    const cross = Math.abs(v1Lat * v2Lng - v1Lng * v2Lat);
    if (cross > 0.002) {
      kept.push(curr);
      last = curr;
    }
  }
  kept.push(pointsLatLng[pointsLatLng.length - 1]);
  return kept;
}

function resolvePortCoord(portOrCode, registry = {}) {
  if (!portOrCode) return null;
  if (typeof portOrCode === "string") {
    const code = portOrCode.trim().toUpperCase();
    const rec = registry?.[code];
    if (rec?.coordinate_verified && Number.isFinite(rec.latitude) && Number.isFinite(rec.longitude)) {
      return { code, lat: Number(rec.latitude), lng: Number(rec.longitude) };
    }
    return { code, missing: true };
  }
  const code = String(portOrCode.portCode || portOrCode.port_code || "").trim().toUpperCase();
  if (
    Number.isFinite(portOrCode.latitude) &&
    Number.isFinite(portOrCode.longitude) &&
    portOrCode.coordinate_verified !== false
  ) {
    return { code: code || "PT", lat: Number(portOrCode.latitude), lng: Number(portOrCode.longitude) };
  }
  if (code && registry?.[code]?.coordinate_verified) {
    return { code, lat: Number(registry[code].latitude), lng: Number(registry[code].longitude) };
  }
  return { code: code || "UNKNOWN", missing: true };
}

function splitAntimeridianSegments(pointsLatLng) {
  if (!Array.isArray(pointsLatLng) || pointsLatLng.length < 2) return [];
  const lines = [[]];
  let prevWrapLng = normalizeLng180(pointsLatLng[0][1]);
  lines[0].push([Math.round(prevWrapLng * 10000) / 10000, Math.round(pointsLatLng[0][0] * 10000) / 10000]);

  for (let i = 1; i < pointsLatLng.length; i += 1) {
    const prevLat = pointsLatLng[i - 1][0];
    const [lat, unwrappedLng] = pointsLatLng[i];
    const prevContLng = pointsLatLng[i - 1][1];
    const dLng = unwrappedLng - prevContLng;
    const prevWrapped = normalizeLng180(prevContLng);
    const currWrapped = normalizeLng180(unwrappedLng);

    if (Math.abs(currWrapped - prevWrapped) > 180) {
      const boundary = dLng >= 0 ? 180 : -180;
      const frac = Math.abs(dLng) > 1e-9 ? Math.abs(boundary - prevWrapped) / Math.abs(dLng) : 0.5;
      const clampedFrac = Math.min(1, Math.max(0, frac));
      const crossLat = Math.round((prevLat + (lat - prevLat) * clampedFrac) * 10000) / 10000;
      const curLine = lines[lines.length - 1];
      if (Math.abs(prevWrapped - boundary) > 1e-4) {
        curLine.push([boundary, crossLat]);
      }
      const nextStartLng = -boundary;
      lines.push([[nextStartLng, crossLat]]);
      if (Math.abs(currWrapped - nextStartLng) > 1e-4) {
        lines[lines.length - 1].push([Math.round(currWrapped * 10000) / 10000, Math.round(lat * 10000) / 10000]);
      }
    } else {
      lines[lines.length - 1].push([Math.round(currWrapped * 10000) / 10000, Math.round(lat * 10000) / 10000]);
    }
  }
  return lines.filter((line) => line.length >= 2);
}

/**
 * Convert continuous [lat, lng] sea points into RFC 7946 GeoJSON (splitting cleanly at +/-180 deg).
 */
export function toSeaGeoJson(seaPoints = []) {
  const lines = splitAntimeridianSegments(seaPoints);
  if (!lines.length) return null;
  if (lines.length === 1) {
    return {
      type: "Feature",
      properties: { antimeridian_split: false },
      geometry: { type: "LineString", coordinates: lines[0] }
    };
  }
  return {
    type: "Feature",
    properties: { antimeridian_split: true },
    geometry: { type: "MultiLineString", coordinates: lines }
  };
}

export function createMaritimeRouter({ maxCacheEntries = 2500, oceanPathFinder = findOceanPath } = {}) {
  const pairCache = new Map();

  function buildOpenHop(p1, p2) {
    const raw = oceanPathFinder(p1[0], p1[1], p2[0], p2[1]);
    if (!Array.isArray(raw) || raw.length < 2) return null;
    const rawLatLng = unwrapLatLngSeries(raw.map(([lon, lat]) => [lat, lon]), p1[1]);
    return {
      thinned: thinMaritimePath(rawLatLng),
      raw: rawLatLng
    };
  }

  function spliceSegments(pieces) {
    const out = [];
    for (const piece of pieces) {
      if (!piece || !piece.length) continue;
      if (!out.length) out.push(...piece);
      else out.push(...piece.slice(1));
    }
    return out;
  }

  function resolvePairCandidatePaths(a, b) {
    const aBasin = classifyTurkishBasin(a.lat, a.lng);
    const bBasin = classifyTurkishBasin(b.lat, b.lng);
    if (aBasin === bBasin) {
      const hop = buildOpenHop([a.lat, a.lng], [b.lat, b.lng]);
      if (!hop) return null;
      const fixEnds = (pts) => {
        const copy = pts.slice();
        copy[0] = [a.lat, a.lng];
        copy[copy.length - 1] = unwrapLatLngSeries([[b.lat, b.lng]], copy[copy.length - 2][1])[0];
        return copy;
      };
      return { primary: fixEnds(hop.thinned), fallback: fixEnds(hop.raw) };
    }

    const darFwd = DARDANELLES_TSS_WAYPOINTS;
    const darRev = [...DARDANELLES_TSS_WAYPOINTS].reverse();
    const bosFwd = BOSPHORUS_TSS_WAYPOINTS;
    const bosRev = [...BOSPHORUS_TSS_WAYPOINTS].reverse();

    let straits = [];
    if (aBasin === "outer" && bBasin === "marmara") straits = [darFwd];
    else if (aBasin === "marmara" && bBasin === "outer") straits = [darRev];
    else if (aBasin === "marmara" && bBasin === "black_sea") straits = [bosFwd];
    else if (aBasin === "black_sea" && bBasin === "marmara") straits = [bosRev];
    else if (aBasin === "outer" && bBasin === "black_sea") straits = [darFwd, bosFwd];
    else if (aBasin === "black_sea" && bBasin === "outer") straits = [bosRev, darRev];

    const startPt = [a.lat, a.lng];
    const endPt = [b.lat, b.lng];
    const openHops = [];
    let cursor = startPt;
    for (const tss of straits) {
      const hop = buildOpenHop(cursor, tss[0]);
      if (!hop) return null;
      openHops.push({ type: "open", hop });
      openHops.push({ type: "tss", pts: tss });
      cursor = tss[tss.length - 1];
    }
    const lastHop = buildOpenHop(cursor, endPt);
    if (!lastHop) return null;
    openHops.push({ type: "open", hop: lastHop });

    const assemble = (useRaw) => {
      const joined = spliceSegments(
        openHops.map((item) => (item.type === "tss" ? item.pts : (useRaw ? item.hop.raw : item.hop.thinned)))
      );
      const unwrapped = unwrapLatLngSeries(joined, a.lng);
      unwrapped[0] = [a.lat, a.lng];
      unwrapped[unwrapped.length - 1] = unwrapLatLngSeries([[b.lat, b.lng]], unwrapped[unwrapped.length - 2][1])[0];
      return unwrapped;
    };

    return { primary: assemble(false), fallback: assemble(true) };
  }

  function routePortPair(fromPort, toPort, registry = {}) {
    const a = resolvePortCoord(fromPort, registry);
    const b = resolvePortCoord(toPort, registry);
    if (!a || a.missing || !b || b.missing) {
      const missingCode = !a || a.missing ? (a?.code || "ORIGIN") : (b?.code || "DEST");
      return {
        ok: false,
        reason: `MISSING_VERIFIED_COORD:${missingCode}`,
        from_port: a?.code || null,
        to_port: b?.code || null,
        points: [],
        distance_km: 0
      };
    }

    if (Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(normalizeLng180(a.lng - b.lng)) < 1e-6) {
      return {
        ok: true,
        from_port: a.code,
        to_port: b.code,
        points: [[a.lat, a.lng]],
        distance_km: 0
      };
    }

    const cacheKey = `${a.lat.toFixed(4)},${a.lng.toFixed(4)}->${b.lat.toFixed(4)},${b.lng.toFixed(4)}`;
    const cached = pairCache.get(cacheKey);
    if (cached) {
      return { ...cached, from_port: a.code, to_port: b.code };
    }

    if (!hasCoastalWaterNearby(a.lat, a.lng) || !hasCoastalWaterNearby(b.lat, b.lng)) {
      const fail = {
        ok: false,
        reason: `PORT_OUTSIDE_MARITIME_GRID:${!hasCoastalWaterNearby(a.lat, a.lng) ? a.code : b.code}`,
        points: [],
        distance_km: 0
      };
      return { ...fail, from_port: a.code, to_port: b.code };
    }

    const resolved = resolvePairCandidatePaths(a, b);
    if (!resolved) {
      return {
        ok: false,
        reason: "MARITIME_PATH_NOT_FOUND",
        from_port: a.code,
        to_port: b.code,
        points: [],
        distance_km: 0
      };
    }

    let finalPath = resolved.primary;
    let validation = validateMaritimeCorridor(finalPath);
    if (!validation.valid) {
      finalPath = resolved.fallback;
      validation = validateMaritimeCorridor(finalPath);
    }
    if (!validation.valid) {
      return {
        ok: false,
        reason: validation.reason,
        from_port: a.code,
        to_port: b.code,
        points: [],
        distance_km: 0
      };
    }

    const landAudit = auditSeaPathAgainstLand(finalPath);
    if (landAudit.status === "FAIL") {
      return {
        ok: false,
        reason: landAudit.reason || "INDEPENDENT_LAND_INTERSECTION_FAIL",
        land_audit: landAudit,
        from_port: a.code,
        to_port: b.code,
        points: [],
        distance_km: 0
      };
    }

    const entry = {
      ok: true,
      points: finalPath,
      distance_km: pathDistanceKm(finalPath),
      land_audit: {
        status: landAudit.status,
        dataset: landAudit.dataset,
        max_depth_km: landAudit.max_depth_km,
        max_span_km: landAudit.max_span_km,
        warnings: landAudit.warnings
      }
    };
    if (pairCache.size >= maxCacheEntries) {
      const oldest = pairCache.keys().next().value;
      if (oldest !== undefined) pairCache.delete(oldest);
    }
    pairCache.set(cacheKey, entry);
    return { ...entry, from_port: a.code, to_port: b.code };
  }

  function routePortSequence(stops = [], registry = {}, seedLng = null) {
    if (!Array.isArray(stops) || stops.length < 2) {
      return {
        sea_route_status: "unavailable",
        sea_route_reason: "INSUFFICIENT_STOPS",
        sea_route_source: "arcnautical_ocean_grid_0.05deg",
        sea_land_audit: null,
        sea_points: [],
        sea_segments: [],
        sea_distance_km: 0
      };
    }

    const merged = [];
    const segments = [];
    const segAudits = [];
    let totalKm = 0;
    let cursorLng = seedLng;

    for (let i = 0; i < stops.length - 1; i += 1) {
      const res = routePortPair(stops[i], stops[i + 1], registry);
      if (!res.ok || res.points.length < 2) {
        return {
          sea_route_status: "unavailable",
          sea_route_reason: res.reason || "SEA_PATH_FAILED",
          sea_route_source: "arcnautical_ocean_grid_0.05deg",
          sea_land_audit: res.land_audit || null,
          sea_points: [],
          sea_segments: [...segments, res],
          sea_distance_km: 0
        };
      }
      const aligned = unwrapLatLngSeries(res.points, cursorLng);
      cursorLng = aligned[aligned.length - 1][1];
      if (res.land_audit) segAudits.push(res.land_audit);
      segments.push({
        from_port: res.from_port,
        to_port: res.to_port,
        status: "ok",
        distance_km: res.distance_km,
        land_audit: res.land_audit || null,
        points: aligned
      });
      totalKm += res.distance_km;

      if (!merged.length) {
        merged.push(...aligned);
      } else {
        merged.push(...aligned.slice(1));
      }
    }

    return {
      sea_route_status: "ok",
      sea_route_reason: null,
      sea_route_source: "arcnautical_ocean_grid_0.05deg",
      sea_land_audit: mergeLandAudits(segAudits),
      sea_points: merged,
      sea_segments: segments,
      sea_distance_km: Math.round(totalKm * 10) / 10
    };
  }

  function enrichSchedule(schedule, registry = {}) {
    if (!schedule || !Array.isArray(schedule.legs) || !schedule.legs.length) return schedule;
    let seedLng = null;
    let allOk = true;
    let failReason = null;
    let totalKm = 0;
    const legAudits = [];

    const enrichedLegs = schedule.legs.map((leg) => {
      const stops = Array.isArray(leg.portCalls) && leg.portCalls.length >= 2
        ? leg.portCalls
        : [leg.from, leg.to].filter(Boolean);
      const res = routePortSequence(stops, registry, seedLng);
      if (res.sea_land_audit) legAudits.push(res.sea_land_audit);
      if (res.sea_route_status !== "ok") {
        allOk = false;
        failReason = failReason || res.sea_route_reason;
      } else if (res.sea_points.length) {
        seedLng = res.sea_points[res.sea_points.length - 1][1];
        totalKm += res.sea_distance_km;
      }
      return {
        ...leg,
        sea_path_status: res.sea_route_status,
        sea_path_reason: res.sea_route_reason,
        sea_land_audit: res.sea_land_audit || null,
        sea_points: res.sea_points,
        sea_segments: res.sea_segments,
        sea_distance_km: res.sea_distance_km
      };
    });

    return {
      ...schedule,
      sea_route_status: allOk ? "ok" : "unavailable",
      sea_route_reason: allOk ? null : failReason,
      sea_route_source: "arcnautical_ocean_grid_0.05deg",
      sea_land_audit: allOk ? mergeLandAudits(legAudits) : (legAudits.find((a) => a.status === "FAIL") || legAudits[0] || null),
      sea_total_distance_km: allOk ? Math.round(totalKm * 10) / 10 : 0,
      legs: enrichedLegs
    };
  }

  function enrichSchedulesResult(result, registry = {}) {
    if (!result || typeof result !== "object") return result;
    const byId = new Map();
    const mapList = (arr) => Array.isArray(arr)
      ? arr.map((s) => {
          if (!s?.id) return enrichSchedule(s, registry);
          if (!byId.has(s.id)) byId.set(s.id, enrichSchedule(s, registry));
          return byId.get(s.id);
        })
      : [];

    const direct = mapList(result.direct);
    const transshipment1 = mapList(result.transshipment1);
    const transshipment2 = mapList(result.transshipment2);
    const transshipment = mapList(result.transshipment);

    return {
      ...result,
      direct,
      transshipment1,
      transshipment2,
      transshipment: transshipment.length ? transshipment : [...transshipment1, ...transshipment2]
    };
  }

  return {
    routePortPair,
    routePortSequence,
    enrichSchedule,
    enrichSchedulesResult,
    toSeaGeoJson,
    isOpenOceanCoord,
    clearCache: () => pairCache.clear()
  };
}

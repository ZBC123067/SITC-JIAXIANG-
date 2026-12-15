import fs from "node:fs";
import zlib from "node:zlib";

const DEG_TO_RAD = Math.PI / 180;
const EARTH_RADIUS_KM = 6371.0088;
const STRIPE_RES = 0.5;
const NUM_STRIPES = 360;
const DEFAULT_LAND_FILE_URL = new URL("../data/ne_10m_land.geojson.gz", import.meta.url);

const CANAL_CORRIDORS = [
  { name: "Suez Canal", minLat: 29.85, maxLat: 31.35, minLng: 32.15, maxLng: 32.65 },
  { name: "Panama Canal", minLat: 8.8, maxLat: 9.5, minLng: -80.05, maxLng: -79.45 }
];

let cachedLandIndex = null;

function normalizeLng180(lng) {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

function haversineKmLocal(lat1, lng1, lat2, lng2) {
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dPhi = (lat2 - lat1) * DEG_TO_RAD;
  const dLambda = normalizeLng180(lng2 - lng1) * DEG_TO_RAD;
  const a = Math.sin(dPhi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function indexRing(ring) {
  const stripes = new Array(NUM_STRIPES);
  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;

  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const x1 = ring[j][0];
    const y1 = ring[j][1];
    const x2 = ring[i][0];
    const y2 = ring[i][1];
    if (y2 < minLat) minLat = y2;
    if (y2 > maxLat) maxLat = y2;
    if (x2 < minLng) minLng = x2;
    if (x2 > maxLng) maxLng = x2;

    const lo = Math.max(0, Math.floor((Math.min(y1, y2) + 90) / STRIPE_RES));
    const hi = Math.min(NUM_STRIPES - 1, Math.floor((Math.max(y1, y2) + 90) / STRIPE_RES));
    const edge = [x1, y1, x2, y2, Math.max(x1, x2)];
    for (let s = lo; s <= hi; s += 1) {
      if (!stripes[s]) stripes[s] = [];
      stripes[s].push(edge);
    }
  }
  return { minLat, maxLat, minLng, maxLng, stripes };
}

/**
 * Lazily load and spatially index Natural Earth 1:10m land polygons (Public Domain).
 */
export function ensureLandIndex(fileUrl = DEFAULT_LAND_FILE_URL) {
  if (cachedLandIndex && fileUrl === DEFAULT_LAND_FILE_URL) return cachedLandIndex;
  const gz = fs.readFileSync(fileUrl);
  const geo = JSON.parse(zlib.gunzipSync(gz).toString("utf8"));

  const polys = [];
  const bucket = new Map();
  const addPoly = (coords) => {
    if (!Array.isArray(coords) || !coords.length) return;
    const outer = indexRing(coords[0]);
    const holes = coords.slice(1).map(indexRing);
    const idx = polys.length;
    polys.push({ ...outer, holes });
    const x0 = Math.floor(outer.minLng / 2);
    const x1 = Math.floor(outer.maxLng / 2);
    const y0 = Math.floor(outer.minLat / 2);
    const y1 = Math.floor(outer.maxLat / 2);
    for (let x = x0; x <= x1; x += 1) {
      for (let y = y0; y <= y1; y += 1) {
        const key = `${x},${y}`;
        if (!bucket.has(key)) bucket.set(key, []);
        bucket.get(key).push(idx);
      }
    }
  };

  for (const feat of geo.features || []) {
    const geom = feat?.geometry;
    if (!geom) continue;
    if (geom.type === "Polygon") addPoly(geom.coordinates);
    else if (geom.type === "MultiPolygon") (geom.coordinates || []).forEach(addPoly);
  }

  const index = { polys, bucket };
  if (fileUrl === DEFAULT_LAND_FILE_URL) cachedLandIndex = index;
  return index;
}

function pointInRing(lng, lat, ring) {
  if (lat < ring.minLat || lat > ring.maxLat || lng < ring.minLng || lng > ring.maxLng) return false;
  const s = Math.max(0, Math.min(NUM_STRIPES - 1, Math.floor((lat + 90) / STRIPE_RES)));
  const edges = ring.stripes[s];
  if (!edges) return false;
  let inside = false;
  for (let i = 0; i < edges.length; i += 1) {
    const [x1, y1, x2, y2, maxX] = edges[i];
    if (lng >= maxX) continue;
    if ((y2 > lat) !== (y1 > lat)) {
      const xInt = ((x1 - x2) * (lat - y2)) / (y1 - y2 || 1e-15) + x2;
      if (lng < xInt) inside = !inside;
    }
  }
  return inside;
}

/**
 * Determine whether a WGS84 point falls inside an independent Natural Earth 1:10m land polygon.
 */
export function isPointOnNaturalEarthLand(lat, rawLng, index = ensureLandIndex()) {
  if (!Number.isFinite(lat) || !Number.isFinite(rawLng) || lat < -90 || lat > 90) return false;
  const lng = normalizeLng180(rawLng);
  const candidates = index.bucket.get(`${Math.floor(lng / 2)},${Math.floor(lat / 2)}`);
  if (!candidates) return false;
  for (let i = 0; i < candidates.length; i += 1) {
    const poly = index.polys[candidates[i]];
    if (pointInRing(lng, lat, poly)) {
      let inHole = false;
      for (let h = 0; h < poly.holes.length; h += 1) {
        if (pointInRing(lng, lat, poly.holes[h])) {
          inHole = true;
          break;
        }
      }
      if (!inHole) return true;
    }
  }
  return false;
}

function findCanalCorridor(lat, rawLng) {
  const lng = normalizeLng180(rawLng);
  return CANAL_CORRIDORS.find(
    (c) => lat >= c.minLat && lat <= c.maxLat && lng >= c.minLng && lng <= c.maxLng
  ) || null;
}

function estimatePenetrationDepthKm(lat, lng, index) {
  const radiiKm = [2, 4, 6, 9, 12, 20];
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.707, 0.707], [0.707, -0.707], [-0.707, 0.707], [-0.707, -0.707]];
  const cosLat = Math.max(0.2, Math.cos(lat * DEG_TO_RAD));
  for (const km of radiiKm) {
    const dLat = km / 111.32;
    const dLng = km / (111.32 * cosLat);
    for (const [dy, dx] of dirs) {
      if (!isPointOnNaturalEarthLand(lat + dy * dLat, lng + dx * dLng, index)) {
        return km;
      }
    }
  }
  return 25;
}

/**
 * Independently audit a dense-sampled sea path against Natural Earth 1:10m land polygons.
 * Separates normal harbor berth approaches from canal corridors, river/coastal discrepancies (WARNING),
 * and true deep interior land crossings (FAIL).
 */
export function auditSeaPathAgainstLand(
  pointsLatLng,
  { sampleStepKm = 1.5, terminalApproachKm = 12, riverApproachKm = 45, index = ensureLandIndex() } = {}
) {
  if (!Array.isArray(pointsLatLng) || pointsLatLng.length < 2) {
    return {
      status: "FAIL",
      dataset: "natural_earth_10m_land",
      reason: "EMPTY_SEA_PATH",
      sample_count: 0,
      terminal_berth_hits: 0,
      river_approach_hits: 0,
      canal_corridor_hits: 0,
      coastal_graze_hits: 0,
      interior_fail_hits: 0,
      max_depth_km: 0,
      max_span_km: 0,
      warnings: [],
      sample_coords: []
    };
  }

  const start = pointsLatLng[0];
  const end = pointsLatLng[pointsLatLng.length - 1];
  let sampleCount = 0;
  let terminalBerthHits = 0;
  let riverApproachHits = 0;
  let canalCorridorHits = 0;
  let coastalGrazeHits = 0;
  let interiorFailHits = 0;
  let maxDepthKm = 0;
  let maxSpanKm = 0;
  let curRunStart = null;
  let curRunLast = null;
  const canalNames = new Set();
  const sampleCoords = [];

  const flushRun = () => {
    if (!curRunStart || !curRunLast) return;
    const spanKm = Math.round(haversineKmLocal(curRunStart[0], curRunStart[1], curRunLast[0], curRunLast[1]) * 10) / 10;
    if (spanKm > maxSpanKm) maxSpanKm = spanKm;
    curRunStart = null;
    curRunLast = null;
  };

  for (let i = 0; i < pointsLatLng.length - 1; i += 1) {
    const [aLat, aLng] = pointsLatLng[i];
    const [bLat, bLng] = pointsLatLng[i + 1];
    const segKm = haversineKmLocal(aLat, aLng, bLat, bLng);
    const steps = Math.max(2, Math.ceil(segKm / sampleStepKm));

    for (let s = 0; s < steps; s += 1) {
      if (i > 0 && s === 0) continue;
      sampleCount += 1;
      const t = s / steps;
      const lat = aLat + (bLat - aLat) * t;
      const lng = aLng + (bLng - aLng) * t;
      const nLng = normalizeLng180(lng);

      if (!isPointOnNaturalEarthLand(lat, nLng, index)) {
        flushRun();
        continue;
      }

      const endDistKm = Math.min(
        haversineKmLocal(lat, lng, start[0], start[1]),
        haversineKmLocal(lat, lng, end[0], end[1])
      );
      if (endDistKm <= terminalApproachKm) {
        terminalBerthHits += 1;
        flushRun();
        continue;
      }

      const canal = findCanalCorridor(lat, nLng);
      if (canal) {
        canalCorridorHits += 1;
        canalNames.add(canal.name);
        flushRun();
        continue;
      }

      const depthKm = estimatePenetrationDepthKm(lat, nLng, index);
      if (depthKm > maxDepthKm) maxDepthKm = depthKm;

      if (endDistKm <= riverApproachKm && depthKm < 12) {
        riverApproachHits += 1;
        flushRun();
        if (sampleCoords.length < 5) sampleCoords.push([Math.round(lat * 1000) / 1000, Math.round(nLng * 1000) / 1000]);
        continue;
      }

      if (!curRunStart) curRunStart = [lat, lng];
      curRunLast = [lat, lng];

      if (depthKm >= 12) {
        interiorFailHits += 1;
      } else {
        coastalGrazeHits += 1;
      }
      if (sampleCoords.length < 5) {
        sampleCoords.push([Math.round(lat * 1000) / 1000, Math.round(nLng * 1000) / 1000]);
      }
    }
  }
  flushRun();

  const warnings = [];
  if (canalCorridorHits > 0) {
    warnings.push(`CANAL_CORRIDOR_NE_LAND:${[...canalNames].join(",")}`);
  }
  if (riverApproachHits > 0) {
    warnings.push(`RIVER_APPROACH_DISCREPANCY:${riverApproachHits}samples`);
  }
  if (coastalGrazeHits > 0) {
    warnings.push(`COASTAL_DISCREPANCY_OR_GRAZE:${coastalGrazeHits}samples,depth<=${maxDepthKm}km,span=${maxSpanKm}km`);
  }

  const deepSpanViolation = maxSpanKm >= 30 || (maxDepthKm >= 6 && maxSpanKm >= 20);
  let status = "PASS";
  let reason = null;
  if (interiorFailHits > 0 || deepSpanViolation) {
    status = "FAIL";
    reason = "INDEPENDENT_LAND_INTERSECTION_FAIL";
  } else if (warnings.length > 0) {
    status = "WARNING";
  }

  return {
    status,
    dataset: "natural_earth_10m_land",
    reason,
    sample_count: sampleCount,
    terminal_berth_hits: terminalBerthHits,
    river_approach_hits: riverApproachHits,
    canal_corridor_hits: canalCorridorHits,
    coastal_graze_hits: coastalGrazeHits,
    interior_fail_hits: interiorFailHits,
    max_depth_km: maxDepthKm,
    max_span_km: maxSpanKm,
    warnings,
    sample_coords: sampleCoords
  };
}

/**
 * Aggregate per-segment/per-leg independent land audits into one conservative route summary.
 */
export function mergeLandAudits(audits = []) {
  const valid = audits.filter(Boolean);
  if (!valid.length) {
    return { status: "PASS", dataset: "natural_earth_10m_land", warnings: [], max_depth_km: 0, max_span_km: 0 };
  }
  let status = "PASS";
  let maxDepth = 0;
  let maxSpan = 0;
  const warnings = new Set();

  for (const a of valid) {
    if (a.status === "FAIL") status = "FAIL";
    else if (a.status === "WARNING" && status !== "FAIL") status = "WARNING";
    if (Number.isFinite(a.max_depth_km) && a.max_depth_km > maxDepth) maxDepth = a.max_depth_km;
    if (Number.isFinite(a.max_span_km) && a.max_span_km > maxSpan) maxSpan = a.max_span_km;
    for (const w of a.warnings || []) warnings.add(w);
  }

  return {
    status,
    dataset: "natural_earth_10m_land",
    max_depth_km: maxDepth,
    max_span_km: maxSpan,
    warnings: [...warnings].slice(0, 8)
  };
}

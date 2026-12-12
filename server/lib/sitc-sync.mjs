import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const REGIONAL_COUNTRIES = new Set([
  "MY", "SG", "TH", "VN", "ID", "PH", "KH", "BN", "MM", "LA",
  "CN", "HK", "TW", "MO",
  "JP", "KR"
]);

const DISCOVERY_HUBS = [
  "MYKCH", "MYBTU", "MYPKG", "MYWSP", "MYPEN", "SGSIN",
  "THLCH", "THBKK", "VNSGN", "VNHPH", "VNDAD",
  "IDJKT", "IDSUB", "IDBAT", "PHMNS", "PHCEB",
  "CNSHK", "CNNSA", "CNQZH", "CNXMN", "CNNGB", "CNSHA", "CNTAO", "CNTXG", "CNDLC",
  "HKHKG", "JPTYO", "JPOSA", "JPYOK", "JPNGO", "KRPUS", "KRINC"
];

const REGION_BY_COUNTRY = {
  MY: "SEA", SG: "SEA", TH: "SEA", VN: "SEA", ID: "SEA",
  PH: "SEA", KH: "SEA", BN: "SEA", MM: "SEA", LA: "SEA",
  CN: "CN", HK: "CN", TW: "CN", MO: "CN",
  JP: "JP",
  KR: "KR"
};

const SUBREGION_BY_COUNTRY = {
  MY: "Malaysia", SG: "Singapore", TH: "Thailand", VN: "Vietnam",
  ID: "Indonesia", PH: "Philippines", KH: "Cambodia", BN: "Brunei",
  MM: "Myanmar", LA: "Laos", HK: "Hong Kong / Macau", TW: "Taiwan",
  MO: "Hong Kong / Macau", JP: "Japan", KR: "South Korea"
};

const NOMINAL_SITC_TZ_OFFSET = "+08:00";

function isValidCalendarDate(year, month, day, hour = 0, minute = 0, second = 0) {
  if (![year, month, day, hour, minute, second].every(Number.isInteger)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

/**
 * Deterministic timestamp parser invariant to server process.env.TZ.
 * SITC V21 Base Data returns offsetless Java LocalDateTime strings/arrays without IANA TZ metadata;
 * anchoring offsetless strings to nominal +08:00 prevents host TZ / DST drift while preserving explicit offsets.
 */
export function parseSitcTimestampMs(value) {
  if (!value || typeof value !== "string") return null;
  const s = value.trim();
  if (!s) return null;

  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (dateOnly) {
    const [, y, m, d] = dateOnly.map(Number);
    if (!isValidCalendarDate(y, m, d)) return null;
    const ms = Date.parse(`${dateOnly[0]}T00:00:00${NOMINAL_SITC_TZ_OFFSET}`);
    return Number.isFinite(ms) ? ms : null;
  }

  const localIso = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.(\d+))?$/.exec(s);
  if (localIso) {
    const y = Number(localIso[1]);
    const m = Number(localIso[2]);
    const d = Number(localIso[3]);
    const hh = Number(localIso[4]);
    const mm = Number(localIso[5]);
    const ss = Number(localIso[6] || "0");
    if (!isValidCalendarDate(y, m, d, hh, mm, ss)) return null;
    const pad = (n) => String(n).padStart(2, "0");
    const ms = Date.parse(`${localIso[1]}-${pad(m)}-${pad(d)}T${pad(hh)}:${pad(mm)}:${pad(ss)}${NOMINAL_SITC_TZ_OFFSET}`);
    return Number.isFinite(ms) ? ms : null;
  }

  const explicitIso = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/.exec(s);
  if (explicitIso) {
    const y = Number(explicitIso[1]);
    const m = Number(explicitIso[2]);
    const d = Number(explicitIso[3]);
    if (!isValidCalendarDate(y, m, d)) return null;
  }

  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

function isoDateOffset(days) {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export function normalizeDateTime(val) {
  if (val === null || val === undefined || val === "") return null;
  if (Array.isArray(val) && val.length >= 3) {
    const [y, m, d, hh = 0, mm = 0, ss = 0] = val.map((x) => Math.trunc(Number(x)));
    if (!isValidCalendarDate(y, m, d, hh, mm, ss)) return null;
    const pad = (n) => String(n).padStart(2, "0");
    return `${String(y).padStart(4, "0")}-${pad(m)}-${pad(d)}T${pad(hh)}:${pad(mm)}:${pad(ss)}`;
  }
  const s = String(val).trim();
  const commaMatch = /^(\d{4}),(\d{1,2}),(\d{1,2})(?:,(\d{1,2}),(\d{1,2})(?:,(\d{1,2}))?)?$/.exec(s);
  if (commaMatch) {
    const y = Number(commaMatch[1]);
    const m = Number(commaMatch[2]);
    const d = Number(commaMatch[3]);
    const hh = Number(commaMatch[4] || "0");
    const mm = Number(commaMatch[5] || "0");
    const ss = Number(commaMatch[6] || "0");
    if (!isValidCalendarDate(y, m, d, hh, mm, ss)) return null;
    const pad = (n) => String(n).padStart(2, "0");
    return `${y}-${pad(m)}-${pad(d)}T${pad(hh)}:${pad(mm)}:${pad(ss)}`;
  }
  const slashNorm = s.replace(/\//g, "-");
  if (/^\d{4}-\d{1,2}-\d{1,2}(?:[T ]\d{1,2}:\d{2}(?::\d{2})?)?$/.test(slashNorm)) {
    const ms = parseSitcTimestampMs(slashNorm.replace(" ", "T"));
    if (!Number.isFinite(ms)) return null;
  }
  return s;
}

function isMidnightTimestamp(ts) {
  return typeof ts === "string" && /T00:00:00(?:\.0+)?$/.test(ts.trim());
}

function haversineKmCoords(a, b) {
  if (!a || !b) return null;
  const lat1 = Number(a.latitude ?? a.lat);
  const lon1 = Number(a.longitude ?? a.lon);
  const lat2 = Number(b.latitude ?? b.lat);
  const lon2 = Number(b.longitude ?? b.lon);
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return null;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export function normalizePortCalls(rawPorts = []) {
  if (!Array.isArray(rawPorts)) return [];
  const byKey = new Map();

  rawPorts.forEach((row, idx) => {
    if (!row || typeof row !== "object") return;
    const portCode = String(row.portId || row.portCode || "").trim().toUpperCase();
    const itemNo = Number(row.itemNo);
    if (!portCode || !Number.isFinite(itemNo)) return;

    const candidate = {
      itemNo,
      portCode,
      portName: String(row.portName || "").trim(),
      etd: normalizeDateTime(row.etd),
      eta: normalizeDateTime(row.eta),
      // V21 base-data/voyages has no ATA/ATD fields; never fabricate actual times
      ata: normalizeDateTime(row.ata),
      atd: normalizeDateTime(row.atd),
      _idx: idx
    };

    const key = `${itemNo}|${portCode}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, candidate);
      return;
    }

    // Prefer non-midnight timestamps over T00:00:00 booking-office placeholders, then preserve ATA/ATD if present
    const candHasTime = !isMidnightTimestamp(candidate.etd) || !isMidnightTimestamp(candidate.eta);
    const existHasTime = !isMidnightTimestamp(existing.etd) || !isMidnightTimestamp(existing.eta);
    if ((candHasTime && !existHasTime) || ((candidate.ata || candidate.atd) && !(existing.ata || existing.atd))) {
      byKey.set(key, { ...candidate, _idx: existing._idx });
    }
  });

  // Sort strictly by API itemNo, breaking same-itemNo collisions chronologically (NEVER alphabetically by portCode!)
  const sorted = [...byKey.values()].sort((a, b) => {
    if (a.itemNo !== b.itemNo) return a.itemNo - b.itemNo;
    const aMs = parseSitcTimestampMs(a.eta || a.etd) ?? parseSitcTimestampMs(a.etd || a.eta) ?? Infinity;
    const bMs = parseSitcTimestampMs(b.eta || b.etd) ?? parseSitcTimestampMs(b.etd || b.eta) ?? Infinity;
    if (aMs !== bMs) return aMs - bMs;
    const aRich = (!isMidnightTimestamp(a.etd) || !isMidnightTimestamp(a.eta)) ? 0 : 1;
    const bRich = (!isMidnightTimestamp(b.etd) || !isMidnightTimestamp(b.eta)) ? 0 : 1;
    if (aRich !== bRich) return aRich - bRich;
    return a._idx - b._idx;
  });

  // Deduplicate exact sequential duplicate portCode at same itemNo
  const deduped = [];
  for (const call of sorted) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.itemNo === call.itemNo && prev.portCode === call.portCode) {
      continue;
    }
    const { _idx, ...cleanCall } = call;
    deduped.push(cleanCall);
  }
  return deduped;
}

/**
 * Union port_calls returned across multiple V21 time windows / pagination chunks,
 * preserving richer non-midnight timestamps and full rotation stops without replacing partials.
 */
export function mergePortCalls(existingCalls = [], incomingCalls = []) {
  return normalizePortCalls([
    ...(Array.isArray(existingCalls) ? existingCalls : []),
    ...(Array.isArray(incomingCalls) ? incomingCalls : [])
  ]);
}

/**
 * Detect and separate conflicting parallel/office branches merged by V21 under a single (shipName, voyNo).
 * Uses longest strictly monotonic (itemNo + timestamp) chain partitioning; equal-length ties prefer lower
 * implied geographic hop speed when coordinates exist.
 */
export function splitVoyagePortCallBranches(rawPorts = [], coordRegistry = {}) {
  const normalized = normalizePortCalls(rawPorts);
  if (normalized.length <= 1) {
    return { branches: normalized.length ? [normalized] : [], hadConflict: false };
  }

  const annotated = normalized.map((c, idx) => ({
    call: c,
    idx,
    arrMs: parseSitcTimestampMs(c.eta || c.etd),
    depMs: parseSitcTimestampMs(c.etd || c.eta)
  }));

  const isCompatibleEdge = (u, v) => {
    if (v.call.itemNo < u.call.itemNo) return false;
    if (u.depMs !== null && v.arrMs !== null && v.arrMs < u.depMs) return false;
    return true;
  };

  const hopPenaltySpeed = (u, v) => {
    const km = haversineKmCoords(coordRegistry?.[u.call.portCode], coordRegistry?.[v.call.portCode]);
    if (!Number.isFinite(km) || u.depMs === null || v.arrMs === null) return 0;
    const hours = Math.max(0.5, (v.arrMs - u.depMs) / 3_600_000);
    return km / 1.852 / hours;
  };

  let remaining = [...annotated];
  const branches = [];

  while (remaining.length) {
    const n = remaining.length;
    const dpLen = new Array(n).fill(1);
    const dpMaxKts = new Array(n).fill(0);
    const prev = new Array(n).fill(-1);

    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < i; j += 1) {
        if (!isCompatibleEdge(remaining[j], remaining[i])) continue;
        const candLen = dpLen[j] + 1;
        const candMaxKts = Math.max(dpMaxKts[j], hopPenaltySpeed(remaining[j], remaining[i]));
        if (candLen > dpLen[i] || (candLen === dpLen[i] && candMaxKts < dpMaxKts[i])) {
          dpLen[i] = candLen;
          dpMaxKts[i] = candMaxKts;
          prev[i] = j;
        }
      }
    }

    let bestIdx = 0;
    for (let i = 1; i < n; i += 1) {
      if (dpLen[i] > dpLen[bestIdx] || (dpLen[i] === dpLen[bestIdx] && dpMaxKts[i] < dpMaxKts[bestIdx])) {
        bestIdx = i;
      }
    }

    const picked = new Set();
    const chain = [];
    for (let cur = bestIdx; cur !== -1; cur = prev[cur]) {
      picked.add(cur);
      chain.push(remaining[cur].call);
    }
    chain.reverse();
    branches.push(chain);
    remaining = remaining.filter((_, i) => !picked.has(i));
  }

  return {
    branches,
    hadConflict: branches.length > 1
  };
}

export function isSitcOperatedVoyage(voyage, knownSitcShips = new Set()) {
  const carrier = String(voyage?.carrierName || "").trim().toUpperCase();
  const ship = String(voyage?.shipName || "").trim().toUpperCase();
  if (carrier === "SITC" || carrier === "SITC CONTAINER LINES") return true;
  if (!carrier && (ship.startsWith("SITC ") || knownSitcShips.has(ship))) return true;
  return false;
}

function hashObject(value) {
  return crypto.createHash("sha1").update(JSON.stringify(value)).digest("hex").slice(0, 12);
}

function enrichPortRecord(code, cityMeta, coordRegistry) {
  const verified = coordRegistry[code] || null;
  const countryCode = String(
    verified?.country_code || cityMeta?.countryCode || code.slice(0, 2)
  ).trim().toUpperCase();

  const region = verified?.region || REGION_BY_COUNTRY[countryCode] || "OTHER";
  const subregion = verified?.subregion || SUBREGION_BY_COUNTRY[countryCode] || (region === "CN" ? "China" : countryCode);

  return {
    port_code: code,
    port_name: String(cityMeta?.cityName || verified?.port_name || code).trim(),
    port_name_cn: String(cityMeta?.cityNameCn || verified?.port_name_cn || cityMeta?.cityName || code).trim(),
    country_code: countryCode,
    region,
    subregion,
    latitude: verified?.latitude ?? null,
    longitude: verified?.longitude ?? null,
    coordinate_source: verified?.coordinate_source || null,
    coordinate_verified: Boolean(verified?.coordinate_verified && Number.isFinite(verified.latitude) && Number.isFinite(verified.longitude)),
    source: cityMeta ? "sitc_ilog_cities+port_registry" : (verified ? "sitc_ilog_voyages+port_registry" : "sitc_ilog_voyages_unverified")
  };
}

export function createSitcSyncService({
  client,
  coordFilePath = path.resolve(process.cwd(), "server/data/port-coordinates.json"),
  cacheDir = path.resolve(process.cwd(), "server/.cache"),
  staleAfterMs = Number(process.env.SITC_STALE_AFTER_MS || 60 * 60 * 1000),
  pastDays = Number(process.env.SITC_VOYAGE_PAST_DAYS || 21),
  futureDays = Number(process.env.SITC_VOYAGE_FUTURE_DAYS || 56),
  maxShipsPerSync = Number(process.env.SITC_MAX_SHIPS_PER_SYNC || 80)
} = {}) {
  const snapshotPath = path.join(cacheDir, "sitc-snapshot.json");
  let snapshot = null;
  let coordRegistry = null;
  let syncPromise = null;
  let lastError = null;
  let lastAttemptAt = null;

  async function loadCoordRegistry() {
    if (coordRegistry) return coordRegistry;
    try {
      const raw = await fs.readFile(coordFilePath, "utf8");
      const parsed = JSON.parse(raw);
      coordRegistry = parsed.ports || {};
    } catch (err) {
      console.warn("[sitc-sync] Failed to load port coordinate registry:", err.message);
      coordRegistry = {};
    }
    return coordRegistry;
  }

  async function loadSnapshotFromDisk() {
    if (snapshot) return snapshot;
    try {
      const raw = await fs.readFile(snapshotPath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && parsed.voyages) {
        snapshot = parsed;
      }
    } catch {
      // No cached snapshot yet
    }
    return snapshot;
  }

  async function saveSnapshotToDisk(data) {
    await fs.mkdir(cacheDir, { recursive: true });
    await fs.writeFile(snapshotPath, JSON.stringify(data, null, 2), "utf8");
  }

  function computeFreshness(snap) {
    if (!snap || !snap.fetched_at) {
      return {
        data_status: lastError ? "error" : "unavailable",
        is_stale: true,
        fetched_at: null,
        stale_after_ms: staleAfterMs,
        last_attempt_at: lastAttemptAt,
        last_error: lastError
      };
    }
    const ageMs = Date.now() - Date.parse(snap.fetched_at);
    const isStale = !Number.isFinite(ageMs) || ageMs > staleAfterMs;
    return {
      data_status: lastError ? "stale_on_error" : (isStale ? "stale" : "fresh"),
      is_stale: isStale || Boolean(lastError),
      fetched_at: snap.fetched_at,
      age_seconds: Number.isFinite(ageMs) ? Math.max(0, Math.round(ageMs / 1000)) : null,
      stale_after_ms: staleAfterMs,
      last_attempt_at: lastAttemptAt,
      last_error: lastError
    };
  }

  async function syncNow({ force = false, maxShips = maxShipsPerSync } = {}) {
    if (syncPromise) return syncPromise;
    await loadSnapshotFromDisk();
    const coords = await loadCoordRegistry();

    if (!force && snapshot?.fetched_at) {
      const age = Date.now() - Date.parse(snapshot.fetched_at);
      if (Number.isFinite(age) && age < 60_000) {
        return { snapshot, meta: computeFreshness(snapshot), skipped: true };
      }
    }

    if (!client.isConfigured()) {
      lastAttemptAt = new Date().toISOString();
      lastError = "Server SITC API credentials (SITC_CLIENT_ID / SITC_CLIENT_SECRET) are not configured.";
      return { snapshot, meta: computeFreshness(snapshot), error: lastError };
    }

    syncPromise = (async () => {
      lastAttemptAt = new Date().toISOString();
      const windowFrom = isoDateOffset(-Math.min(30, Math.max(0, pastDays)));
      const windowTo = isoDateOffset(Math.min(60, Math.max(1, futureDays)));
      const discoveryFrom = isoDateOffset(-5);
      const discoveryTo = isoDateOffset(18);

      const cityMap = new Map();
      const vesselMap = new Map();
      const shipPriority = new Map(); // shipName -> hit count across regional hubs
      const hubShipsMap = new Map(); // hubCode -> Set<vesselKey>
      const syncWarnings = [];

      // 1. Fetch SITC vessels catalog
      try {
        const shipsData = await client.getShips({ keyword: "SITC", page: 1, pageSize: 200 });
        for (const s of shipsData?.items || []) {
          const name = String(s.shipName || "").trim();
          const code = String(s.shipCode || "").trim();
          if (!name) continue;
          const upper = name.toUpperCase();
          if (!vesselMap.has(upper)) {
            vesselMap.set(upper, {
              vessel_key: upper,
              vessel_code: code || null,
              vessel_name: name,
              imo_number: s.imoId ? String(s.imoId).trim() : null,
              mmsi: null, // Not in V21
              source: "sitc_ilog_ships"
            });
          }
        }
      } catch (err) {
        syncWarnings.push(`ships(SITC): ${err.message}`);
      }

      const fetchAllPages = async (baseParams, maxPages = 5) => {
        const items = [];
        let lastSig = "";
        for (let page = 1; page <= maxPages; page += 1) {
          const res = await client.getVoyages({ ...baseParams, page });
          const pageItems = Array.isArray(res?.items) ? res.items : [];
          if (!pageItems.length) break;
          const sig = `${pageItems.length}|${pageItems[0]?.shipName || ""}|${pageItems[0]?.voyNo || ""}`;
          if (page > 1 && sig === lastSig && !res?.hasMore) break;
          lastSig = sig;
          items.push(...pageItems);
          if (!res?.hasMore) break;
        }
        return items;
      };

      // 2. Discover active SITC-operated vessels across regional hub ports (with pagination)
      for (const hub of DISCOVERY_HUBS) {
        try {
          const hubItems = await fetchAllPages({
            etdFrom: discoveryFrom,
            etdTo: discoveryTo,
            portId: hub,
            pageSize: 100
          }, 3);
          for (const item of hubItems) {
            if (!isSitcOperatedVoyage(item)) continue;
            const shipName = String(item.shipName || "").trim();
            if (!shipName) continue;
            const key = shipName.toUpperCase();
            shipPriority.set(key, (shipPriority.get(key) || 0) + 1);
            if (!hubShipsMap.has(hub)) hubShipsMap.set(hub, new Set());
            hubShipsMap.get(hub).add(key);
            if (!vesselMap.has(key)) {
              vesselMap.set(key, {
                vessel_key: key,
                vessel_code: item.shipCode ? String(item.shipCode).trim() : null,
                vessel_name: shipName,
                imo_number: null,
                mmsi: null,
                source: "sitc_ilog_voyages"
              });
            }
          }
        } catch (err) {
          syncWarnings.push(`hub(${hub}): ${err.message}`);
          if (err.code === "AUTH_COOLDOWN" || err.code === "ILG_429") throw err;
        }
      }

      // Select active vessels via round-robin per discovery hub first so ASEAN/Sarawak feeders aren't starved
      const selectedShipKeys = [];
      const selectedSet = new Set();
      for (let round = 0; round < 2 && selectedShipKeys.length < maxShips; round += 1) {
        for (const hub of DISCOVERY_HUBS) {
          if (selectedShipKeys.length >= maxShips) break;
          const hubKeys = [...(hubShipsMap.get(hub) || [])]
            .filter((k) => k && k !== "TBN" && !selectedSet.has(k))
            .sort((a, b) => (shipPriority.get(b) || 0) - (shipPriority.get(a) || 0) || a.localeCompare(b));
          if (hubKeys.length) {
            selectedSet.add(hubKeys[0]);
            selectedShipKeys.push(hubKeys[0]);
          }
        }
      }
      for (const [key] of [...shipPriority.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
        if (selectedShipKeys.length >= maxShips) break;
        if (!key || key === "TBN" || selectedSet.has(key)) continue;
        selectedSet.add(key);
        selectedShipKeys.push(key);
      }
      const rankedShips = selectedShipKeys.map((key) => vesselMap.get(key)?.vessel_name || key);

      if (!rankedShips.length) {
        throw new Error(`No active SITC voyages discovered (${syncWarnings.slice(0, 3).join("; ")})`);
      }

      // 3. Fetch complete multi-port rotations per active SITC ship & union across pages/entries
      const rawVoyageAccum = new Map();
      const knownShipsSet = new Set(vesselMap.keys());

      const accumulateVoyageItem = (item, fallbackShipName = "") => {
        if (!isSitcOperatedVoyage(item, knownShipsSet)) return;
        const voyNo = String(item.voyNo || "").trim();
        const vShipName = String(item.shipName || fallbackShipName).trim();
        if (!voyNo || !vShipName) return;

        const baseId = `${vShipName.toUpperCase()}|${voyNo.toUpperCase()}`;
        const prev = rawVoyageAccum.get(baseId);
        const mergedCalls = mergePortCalls(prev?.rawCalls || [], item.ports || []);
        if (!mergedCalls.length) return;

        rawVoyageAccum.set(baseId, {
          baseId,
          vessel_key: vShipName.toUpperCase(),
          vessel_code: item.shipCode ? String(item.shipCode).trim() : (prev?.vessel_code || null),
          vessel_name: vShipName,
          voyage_number: voyNo,
          carrier_name: item.carrierName ? String(item.carrierName).trim() : (prev?.carrier_name || "SITC"),
          fallbackEtd: normalizeDateTime(item.etd) || prev?.fallbackEtd || null,
          fallbackEta: normalizeDateTime(item.eta) || prev?.fallbackEta || null,
          rawCalls: mergedCalls
        });
      };

      for (const shipName of rankedShips) {
        try {
          const items = await fetchAllPages({
            etdFrom: windowFrom,
            etdTo: windowTo,
            shipName,
            pageSize: 100
          }, 5);
          for (const item of items) {
            accumulateVoyageItem(item, shipName);
          }
        } catch (err) {
          syncWarnings.push(`ship(${shipName}): ${err.message}`);
          if (err.code === "AUTH_COOLDOWN" || err.code === "ILG_429") throw err;
        }
      }

      // 3b. Backfill single-stop voyages caused by V21 query window boundary clipping (never fabricating stops)
      let singleStopBackfillBudget = 80;
      for (const entry of [...rawVoyageAccum.values()]) {
        if (entry.rawCalls.length !== 1 || singleStopBackfillBudget <= 0) continue;
        const singleDate = String(entry.rawCalls[0]?.etd || entry.rawCalls[0]?.eta || "").slice(0, 10);
        if (!singleDate) continue;
        const bfFrom = addIsoDays(singleDate, -28);
        const bfTo = addIsoDays(singleDate, 45);
        singleStopBackfillBudget -= 1;
        try {
          const items = await fetchAllPages({
            etdFrom: bfFrom,
            etdTo: bfTo,
            shipName: entry.vessel_name,
            voyNo: entry.voyage_number,
            pageSize: 50
          }, 2);
          for (const item of items) {
            accumulateVoyageItem(item, entry.vessel_name);
          }
        } catch (err) {
          syncWarnings.push(`backfill(${entry.baseId}): ${err.message}`);
          if (err.code === "AUTH_COOLDOWN" || err.code === "ILG_429") break;
        }
      }

      // 3c. Split any V21-merged parallel sub-branches and materialize final voyage records
      const voyageMap = new Map();
      const discoveredPortCodes = new Set();
      let branchSplitCount = 0;

      for (const entry of rawVoyageAccum.values()) {
        const { branches, hadConflict } = splitVoyagePortCallBranches(entry.rawCalls, coords);
        if (hadConflict) branchSplitCount += 1;

        branches.forEach((branchCalls, branchIdx) => {
          if (branchIdx > 0 && branchCalls.length < 2) {
            syncWarnings.push(`split_conflict_dropped(${entry.baseId}:${branchCalls[0]?.portCode || "?"})`);
            return;
          }
          for (const pc of branchCalls) discoveredPortCodes.add(pc.portCode);
          const voyageId = branchIdx === 0 ? entry.baseId : `${entry.baseId}#B${branchIdx + 1}`;
          const payload = {
            voyage_id: voyageId,
            vessel_key: entry.vessel_key,
            vessel_code: entry.vessel_code,
            vessel_name: entry.vessel_name,
            voyage_number: entry.voyage_number,
            carrier_name: entry.carrier_name,
            etd: branchCalls[0]?.etd || entry.fallbackEtd,
            eta: branchCalls[branchCalls.length - 1]?.eta || entry.fallbackEta,
            port_calls: branchCalls,
            incomplete_rotation: branchCalls.length < 2,
            completeness: branchCalls.length < 2 ? "single_stop_unpaired" : (hadConflict ? "branch_split_verified" : "complete"),
            branch_split: hadConflict,
            status: "planned",
            actual_events_available: false,
            realtime_position_available: false,
            source: "sitc_ilog_voyages"
          };
          payload.raw_hash = hashObject({
            etd: payload.etd,
            eta: payload.eta,
            port_calls: branchCalls
          });
          voyageMap.set(voyageId, payload);
        });
      }

      // 4. Resolve city metadata for discovered port codes not yet in registry
      const missingCityCodes = [...discoveredPortCodes].filter((code) => !coords[code]);
      for (const code of missingCityCodes.slice(0, 30)) {
        try {
          const cData = await client.getCities({ keyword: code, page: 1, pageSize: 20 });
          for (const c of cData?.items || []) {
            const cc = String(c.cityCode || "").trim().toUpperCase();
            if (cc) cityMap.set(cc, c);
          }
        } catch (err) {
          syncWarnings.push(`city(${code}): ${err.message}`);
        }
      }

      // Also fetch country city metadata for major regional countries (for Chinese names)
      for (const cc of ["MY", "SG", "TH", "VN", "ID", "PH", "CN", "JP", "KR"]) {
        try {
          const cData = await client.getCities({ countryCode: cc, page: 1, pageSize: 100 });
          for (const c of cData?.items || []) {
            const code = String(c.cityCode || "").trim().toUpperCase();
            if (code) cityMap.set(code, c);
          }
        } catch (err) {
          syncWarnings.push(`cities(${cc}): ${err.message}`);
        }
      }

      // 5. Build ports dictionary (only real ports appearing in synced SITC voyages!)
      const ports = {};
      for (const code of [...discoveredPortCodes].sort()) {
        ports[code] = enrichPortRecord(code, cityMap.get(code) || null, coords);
      }

      // Annotate each voyage port_call with resolved port name/country/region
      const voyages = [...voyageMap.values()].map((v) => {
        const enrichedCalls = v.port_calls.map((pc) => {
          const p = ports[pc.portCode];
          return {
            ...pc,
            portName: p?.port_name || pc.portName || pc.portCode,
            portNameCn: p?.port_name_cn || p?.port_name || pc.portName || pc.portCode,
            countryCode: p?.country_code || pc.portCode.slice(0, 2),
            region: p?.region || "OTHER"
          };
        });
        return { ...v, port_calls: enrichedCalls };
      }).sort((a, b) => String(a.etd || "").localeCompare(String(b.etd || "")));

      // Detect voyage changes / cancellations against previous snapshot
      const prevVoyages = new Map((snapshot?.voyages || []).map((v) => [v.voyage_id, v]));
      const activeIds = new Set(voyages.map((v) => v.voyage_id));
      let changedCount = 0;
      let cancelledCount = 0;

      for (const v of voyages) {
        const old = prevVoyages.get(v.voyage_id);
        if (old && old.raw_hash && old.raw_hash !== v.raw_hash) {
          v.status = "changed";
          changedCount += 1;
        }
      }
      for (const [id, old] of prevVoyages.entries()) {
        if (!activeIds.has(id) && old.etd && old.etd >= windowFrom) {
          cancelledCount += 1;
        }
      }

      // Build active vessels list (vessels that actually have voyages in this window)
      const activeVesselKeys = new Set(voyages.map((v) => v.vessel_key));
      const vessels = [...vesselMap.values()]
        .filter((v) => activeVesselKeys.has(v.vessel_key))
        .map((v) => {
          const vVoyages = voyages.filter((vy) => vy.vessel_key === v.vessel_key);
          return {
            ...v,
            voyage_count: vVoyages.length,
            next_voyage: vVoyages[0]?.voyage_number || null,
            actual_events_available: false,
            realtime_position_available: false
          };
        })
        .sort((a, b) => a.vessel_name.localeCompare(b.vessel_name));

      const regionalPorts = Object.values(ports).filter((p) => REGIONAL_COUNTRIES.has(p.country_code));
      const fetchedAt = new Date().toISOString();

      const nextSnapshot = {
        schema_version: 2,
        source: "SITC iLog MCP API V21",
        fetched_at: fetchedAt,
        window: { from: windowFrom, to: windowTo, etdFrom: windowFrom, etdTo: windowTo },
        capabilities: {
          planned_schedules: true,
          actual_port_events: false,
          ais_realtime_position: false,
          gap_notes: [
            "V21 GET /api/v1/base-data/voyages 仅返回计划 ETA/ETD 与 ports[].itemNo 挂靠顺序，无 ATA/ATD 或泊位状态字段。",
            "V21 全套接口（含 ships / voyages / bookings）均无船舶 AIS/GPS 实时经纬度、航速与航向字段。"
          ]
        },
        stats: {
          ports_total: Object.keys(ports).length,
          regional_ports_total: regionalPorts.length,
          verified_coord_ports: Object.values(ports).filter((p) => p.coordinate_verified).length,
          unverified_coord_ports: Object.values(ports).filter((p) => !p.coordinate_verified).length,
          vessels_total: vessels.length,
          voyages_total: voyages.length,
          single_stop_voyages: voyages.filter((v) => v.incomplete_rotation).length,
          branch_split_voyages: branchSplitCount,
          changed_voyages: changedCount,
          missing_prev_voyages: cancelledCount
        },
        warnings: syncWarnings.slice(0, 20),
        ports,
        vessels,
        voyages
      };

      snapshot = nextSnapshot;
      lastError = null;
      await saveSnapshotToDisk(nextSnapshot);
      return { snapshot: nextSnapshot, meta: computeFreshness(nextSnapshot), skipped: false };
    })().catch((err) => {
      lastError = err.message;
      // Preserve previous valid snapshot on transient failure!
      return { snapshot, meta: computeFreshness(snapshot), error: err.message };
    }).finally(() => {
      syncPromise = null;
    });

    return syncPromise;
  }

  async function getNetworkSnapshot() {
    await loadSnapshotFromDisk();
    return {
      snapshot,
      meta: computeFreshness(snapshot)
    };
  }

  const DEFAULT_MIN_TRANSFER_HOURS = 6;
  const DEFAULT_MAX_TRANSFER_HOURS = 14 * 24;

  function parseTimestampMs(value) {
    return parseSitcTimestampMs(value);
  }

  function roundHours(hours) {
    return Math.round(hours * 10) / 10;
  }

  function formatDaysFromHours(hours) {
    if (!Number.isFinite(hours) || hours <= 0) return null;
    return Math.max(1, Math.round(hours / 24));
  }

  function hasIntermediateSamePort(calls, i, j, code) {
    for (let k = i + 1; k < j; k += 1) {
      if (calls[k].portCode === code) return true;
    }
    return false;
  }

  function hasConsistentIntermediateTiming(calls, i, j) {
    let prevDep = parseTimestampMs(calls[i].etd || calls[i].eta);
    if (!Number.isFinite(prevDep)) return false;
    for (let k = i + 1; k <= j; k += 1) {
      const c = calls[k];
      const arr = parseTimestampMs(c.eta || c.etd);
      const dep = parseTimestampMs(c.etd || c.eta);
      if (Number.isFinite(arr) && arr < prevDep) return false;
      if (Number.isFinite(dep)) prevDep = dep;
      else if (Number.isFinite(arr)) prevDep = arr;
    }
    return true;
  }

  function buildSchedulesQuery(
    snap,
    {
      origin,
      destination,
      date,
      dateFrom,
      dateTo,
      minTransferHours = DEFAULT_MIN_TRANSFER_HOURS,
      maxTransferHours = DEFAULT_MAX_TRANSFER_HOURS,
      maxTransfers = 2,
      limit = 8
    } = {}
  ) {
    const minWaitH = Number.isFinite(Number(minTransferHours)) && Number(minTransferHours) >= 0
      ? Number(minTransferHours)
      : DEFAULT_MIN_TRANSFER_HOURS;
    const maxWaitH = Number.isFinite(Number(maxTransferHours)) && Number(maxTransferHours) >= minWaitH
      ? Number(maxTransferHours)
      : DEFAULT_MAX_TRANSFER_HOURS;
    const transferCap = Number.isFinite(Number(maxTransfers))
      ? Math.max(0, Math.min(2, Math.trunc(Number(maxTransfers))))
      : 2;
    const resultLimit = Number.isFinite(Number(limit)) && Number(limit) > 0
      ? Math.max(1, Math.min(50, Math.trunc(Number(limit))))
      : 8;

    const minDate = String(dateFrom || date || "").slice(0, 10);
    const maxDate = String(dateTo || "").slice(0, 10);

    const routingRules = {
      min_transfer_hours: minWaitH,
      max_transfer_hours: maxWaitH,
      max_transfers: transferCap,
      max_results: resultLimit,
      sort_by: "transfers_asc_etd_asc",
      date_from: minDate || null,
      date_to: maxDate || null,
      is_system_estimate: true,
      time_basis: "SITC V21 planned ETA/ETD (fixed +08:00 nominal basis; no port TZ tags or ATA/ATD in V21)",
      note: `直达优先 · 按开船时间(ETD)排序 · 最多显示 ${resultLimit} 条近期船期（中转衔接 ${minWaitH}h–${maxWaitH}h，系统估算）`
    };

    if (!snap || !Array.isArray(snap.voyages)) {
      return { direct: [], transshipment1: [], transshipment2: [], transshipment: [], auto_tier: "none", total_found: { direct: 0, transshipment1: 0, transshipment2: 0 }, incomplete_voyages_count: 0, routingRules };
    }

    const orig = String(origin || "").trim().toUpperCase();
    const dest = String(destination || "").trim().toUpperCase();

    if (!orig || !dest || orig === dest) {
      return { direct: [], transshipment1: [], transshipment2: [], transshipment: [], auto_tier: "none", total_found: { direct: 0, transshipment1: 0, transshipment2: 0 }, incomplete_voyages_count: 0, routingRules };
    }

    // Filter to SITC-operated voyages only and build valid directed sailing edges
    const edgesFromOrigin = [];
    const edgesToDestByFrom = new Map();
    const edgesByFrom = new Map();
    const direct = [];
    const seenEdgeSignatures = new Set();
    let incompleteVoyagesCount = 0;

    for (const v of snap.voyages) {
      if (v.is_sitc_operated === false) continue;
      if (v.carrier_name && !isSitcOperatedVoyage({ carrierName: v.carrier_name, shipName: v.vessel_name })) continue;

      const calls = Array.isArray(v.port_calls) ? v.port_calls : [];
      const touchesTargetPort = calls.some((c) => {
        const pc = String(c.portCode || "").trim().toUpperCase();
        return pc === orig || pc === dest;
      });
      if (calls.length < 2) {
        if (touchesTargetPort) incompleteVoyagesCount += 1;
        continue;
      }

      for (let i = 0; i < calls.length - 1; i += 1) {
        const fromCall = calls[i];
        const fromCode = String(fromCall.portCode || "").trim().toUpperCase();
        const depart = fromCall.etd || fromCall.eta || "";
        const depMs = parseTimestampMs(depart);
        if (!fromCode || !Number.isFinite(depMs)) {
          if (fromCode === orig || fromCode === dest) incompleteVoyagesCount += 1;
          continue;
        }

        for (let j = i + 1; j < calls.length; j += 1) {
          const toCall = calls[j];
          const toCode = String(toCall.portCode || "").trim().toUpperCase();
          if (!toCode || toCode === fromCode) continue;

          // Avoid looping past an intermediate re-call of the same boarding port on circular services
          if (hasIntermediateSamePort(calls, i, j, fromCode)) continue;

          const arrive = toCall.eta || toCall.etd || "";
          const arrMs = parseTimestampMs(arrive);
          if (!Number.isFinite(arrMs) || arrMs <= depMs) continue;
          if (!hasConsistentIntermediateTiming(calls, i, j)) continue;

          // Deduplicate repeated vessel/voyage/time edges from merged snapshot variants
          const edgeSig = `${v.vessel_name}|${v.voyage_number}|${fromCode}>${toCode}|${depart}|${arrive}`;
          if (seenEdgeSignatures.has(edgeSig)) continue;
          seenEdgeSignatures.add(edgeSig);

          const edge = {
            voyage_id: v.voyage_id,
            vessel: v.vessel_name,
            shipCode: v.vessel_code,
            voyage: v.voyage_number,
            carrier_name: v.carrier_name || "SITC",
            from: fromCode,
            to: toCode,
            depart,
            arrive,
            depMs,
            arrMs,
            transitHours: roundHours((arrMs - depMs) / 3_600_000),
            portCalls: calls.slice(i, j + 1),
            fullRotation: calls,
            source: v.source || "sitc_ilog_voyages"
          };

          if (!edgesByFrom.has(fromCode)) edgesByFrom.set(fromCode, []);
          edgesByFrom.get(fromCode).push(edge);

          const depDate = depart.slice(0, 10);
          if (fromCode === orig && (!minDate || depDate >= minDate) && (!maxDate || depDate <= maxDate)) {
            if (toCode === dest) {
              direct.push({
                id: `${v.voyage_id}:${orig}-${dest}#${fromCall.itemNo}-${toCall.itemNo}`,
                type: "direct",
                transfers: 0,
                transshipment_ports: [],
                via: null,
                origin: orig,
                destination: dest,
                etd: depart,
                eta: arrive,
                etdMs: depMs,
                etaMs: arrMs,
                wait_hours_list: [],
                total_wait_hours: 0,
                total_transit_hours: edge.transitHours,
                days: formatDaysFromHours(edge.transitHours),
                carrier_name: edge.carrier_name,
                legs: [edge],
                source: edge.source,
                fetched_at: snap.fetched_at
              });
            } else {
              edgesFromOrigin.push(edge);
            }
          }

          if (toCode === dest && fromCode !== orig) {
            if (!edgesToDestByFrom.has(fromCode)) edgesToDestByFrom.set(fromCode, []);
            edgesToDestByFrom.get(fromCode).push(edge);
          }
        }
      }
    }

    const transshipment1 = [];
    const seenOneStop = new Set();

    if (transferCap >= 1) {
      for (const e1 of edgesFromOrigin) {
        const hub1 = e1.to;
        const candidates2 = edgesToDestByFrom.get(hub1) || [];
        for (const e2 of candidates2) {
          if (e2.voyage_id === e1.voyage_id || (e2.vessel === e1.vessel && e2.voyage === e1.voyage)) continue;
          const gap1Hours = roundHours((e2.depMs - e1.arrMs) / 3_600_000);
          if (gap1Hours < minWaitH || gap1Hours > maxWaitH) continue;

          const dedupKey = `${e1.vessel}|${e1.voyage}>${hub1}>${e2.vessel}|${e2.voyage}|${e1.depart}|${e2.arrive}`;
          if (seenOneStop.has(dedupKey)) continue;
          seenOneStop.add(dedupKey);

          const totalTransitHours = roundHours((e2.arrMs - e1.depMs) / 3_600_000);
          transshipment1.push({
            id: `${e1.voyage_id}>${hub1}>${e2.voyage_id}`,
            type: "transshipment",
            transfers: 1,
            transshipment_ports: [hub1],
            via: hub1,
            origin: orig,
            destination: dest,
            etd: e1.depart,
            eta: e2.arrive,
            etdMs: e1.depMs,
            etaMs: e2.arrMs,
            wait_hours_list: [gap1Hours],
            total_wait_hours: gap1Hours,
            total_transit_hours: totalTransitHours,
            days: formatDaysFromHours(totalTransitHours),
            carrier_name: "SITC",
            legs: [
              e1,
              { ...e2, waitBeforeHours: gap1Hours }
            ],
            source: "sitc_ilog_voyages",
            fetched_at: snap.fetched_at
          });
        }
      }
    }

    const transshipment2 = [];
    const seenTwoStop = new Set();

    if (transferCap >= 2) {
      for (const e1 of edgesFromOrigin) {
        const hub1 = e1.to;
        if (hub1 === dest) continue;
        const secondHops = edgesByFrom.get(hub1) || [];
        for (const e2 of secondHops) {
          const hub2 = e2.to;
          if (e2.voyage_id === e1.voyage_id || (e2.vessel === e1.vessel && e2.voyage === e1.voyage)) continue;
          if (hub2 === orig || hub2 === dest || hub2 === hub1) continue;

          const gap1Hours = roundHours((e2.depMs - e1.arrMs) / 3_600_000);
          if (gap1Hours < minWaitH || gap1Hours > maxWaitH) continue;

          const thirdHops = edgesToDestByFrom.get(hub2) || [];
          for (const e3 of thirdHops) {
            if (
              e3.voyage_id === e2.voyage_id ||
              e3.voyage_id === e1.voyage_id ||
              (e3.vessel === e2.vessel && e3.voyage === e2.voyage) ||
              (e3.vessel === e1.vessel && e3.voyage === e1.voyage)
            ) continue;
            const gap2Hours = roundHours((e3.depMs - e2.arrMs) / 3_600_000);
            if (gap2Hours < minWaitH || gap2Hours > maxWaitH) continue;

            const dedupKey = `${e1.vessel}|${e1.voyage}>${hub1}>${e2.vessel}|${e2.voyage}>${hub2}>${e3.vessel}|${e3.voyage}|${e1.depart}|${e3.arrive}`;
            if (seenTwoStop.has(dedupKey)) continue;
            seenTwoStop.add(dedupKey);

            const totalWaitHours = roundHours(gap1Hours + gap2Hours);
            const totalTransitHours = roundHours((e3.arrMs - e1.depMs) / 3_600_000);
            transshipment2.push({
              id: `${e1.voyage_id}>${hub1}>${e2.voyage_id}>${hub2}>${e3.voyage_id}`,
              type: "transshipment",
              transfers: 2,
              transshipment_ports: [hub1, hub2],
              via: `${hub1} · ${hub2}`,
              origin: orig,
              destination: dest,
              etd: e1.depart,
              eta: e3.arrive,
              etdMs: e1.depMs,
              etaMs: e3.arrMs,
              wait_hours_list: [gap1Hours, gap2Hours],
              total_wait_hours: totalWaitHours,
              total_transit_hours: totalTransitHours,
              days: formatDaysFromHours(totalTransitHours),
              carrier_name: "SITC",
              legs: [
                e1,
                { ...e2, waitBeforeHours: gap1Hours },
                { ...e3, waitBeforeHours: gap2Hours }
              ],
              source: "sitc_ilog_voyages",
              fetched_at: snap.fetched_at
            });
          }
        }
      }
    }

    const compareSchedules = (a, b) => {
      if (a.transfers !== b.transfers) return a.transfers - b.transfers;
      if (a.etdMs !== b.etdMs) return a.etdMs - b.etdMs;
      if (a.etaMs !== b.etaMs) return a.etaMs - b.etaMs;
      const ta = a.total_transit_hours ?? Infinity;
      const tb = b.total_transit_hours ?? Infinity;
      if (ta !== tb) return ta - tb;
      return a.total_wait_hours - b.total_wait_hours;
    };

    const stripSortMeta = ({ etdMs, etaMs, legs, ...rest }) => ({
      ...rest,
      legs: legs.map(({ depMs, arrMs, ...legRest }) => legRest)
    });

    direct.sort(compareSchedules);
    transshipment1.sort(compareSchedules);
    transshipment2.sort(compareSchedules);

    const directOut = direct.slice(0, resultLimit).map(stripSortMeta);
    const trans1Out = transshipment1.slice(0, resultLimit).map(stripSortMeta);
    const trans2Out = transshipment2.slice(0, resultLimit).map(stripSortMeta);
    const autoTier = directOut.length > 0
      ? "direct"
      : trans1Out.length > 0
        ? "transshipment1"
        : trans2Out.length > 0
          ? "transshipment2"
          : "none";

    return {
      direct: directOut,
      transshipment1: trans1Out,
      transshipment2: trans2Out,
      transshipment: [...trans1Out, ...trans2Out],
      auto_tier: autoTier,
      total_found: {
        direct: direct.length,
        transshipment1: transshipment1.length,
        transshipment2: transshipment2.length
      },
      incomplete_voyages_count: incompleteVoyagesCount,
      routingRules
    };
  }

  const extendedRangeCache = new Map();
  const extendedPortChunkCache = new Map();
  const RANGE_CACHE_TTL_MS = 5 * 60 * 1000;

  function addIsoDays(isoDate, deltaDays) {
    const ms = Date.parse(`${String(isoDate).slice(0, 10)}T00:00:00Z`);
    if (!Number.isFinite(ms)) return isoDate;
    return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
  }

  function diffIsoDays(fromIso, toIso) {
    const a = Date.parse(`${String(fromIso).slice(0, 10)}T00:00:00Z`);
    const b = Date.parse(`${String(toIso).slice(0, 10)}T00:00:00Z`);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    return Math.round((b - a) / 86_400_000);
  }

  async function fetchPortVoyagesSegmented(portCode, rangeFrom, rangeTo, statsObj, budgetRef) {
    const cleanPort = String(portCode || "").trim().toUpperCase();
    const collected = [];
    const MAX_CHUNK_DAYS = 84; // V21 enforces hard 90-day ceiling per request

    async function fetchSlice(sFrom, sTo, depth = 0) {
      if (budgetRef.used >= budgetRef.max) return;
      let anyHasMore = false;
      for (let page = 1; page <= 3 && budgetRef.used < budgetRef.max; page += 1) {
        const cacheKey = `${cleanPort}|${sFrom}|${sTo}|p${page}`;
        const cached = extendedPortChunkCache.get(cacheKey);
        let res;
        if (cached && (Date.now() - cached.at) < RANGE_CACHE_TTL_MS) {
          res = cached.data;
          statsObj.cache_hits += 1;
        } else {
          budgetRef.used += 1;
          statsObj.chunks_queried += 1;
          try {
            res = await client.getVoyages({
              etdFrom: sFrom,
              etdTo: sTo,
              portId: cleanPort,
              page,
              pageSize: 100
            });
            if (extendedPortChunkCache.size >= 250) {
              const k0 = extendedPortChunkCache.keys().next().value;
              if (k0 !== undefined) extendedPortChunkCache.delete(k0);
            }
            extendedPortChunkCache.set(cacheKey, { at: Date.now(), data: res });
          } catch (err) {
            statsObj.chunks_failed += 1;
            statsObj.warnings.push(`${cleanPort} (${sFrom}..${sTo} p${page}): ${err.message}`);
            if (err.code) statsObj.error_codes.add(err.code);
            return;
          }
        }

        const items = Array.isArray(res?.items) ? res.items : [];
        collected.push(...items);
        if (!res?.hasMore || !items.length) {
          anyHasMore = false;
          break;
        }
        anyHasMore = true;
      }

      // If V21 still indicates saturation after pagination, adaptively subdivide date window
      const span = diffIsoDays(sFrom, sTo);
      if (anyHasMore && span > 6 && depth < 3 && budgetRef.used < budgetRef.max) {
        const mid = addIsoDays(sFrom, Math.floor(span / 2));
        const nextDay = addIsoDays(mid, 1);
        await fetchSlice(sFrom, mid, depth + 1);
        if (nextDay <= sTo) await fetchSlice(nextDay, sTo, depth + 1);
      }
    }

    let cursor = rangeFrom;
    while (cursor <= rangeTo && budgetRef.used < budgetRef.max) {
      const endCandidate = addIsoDays(cursor, MAX_CHUNK_DAYS);
      const chunkTo = endCandidate < rangeTo ? endCandidate : rangeTo;
      await fetchSlice(cursor, chunkTo, 0);
      cursor = addIsoDays(chunkTo, 1);
    }

    return collected;
  }

  /**
   * P4 Extended-range schedule query: supports future ranges beyond V21's 90-day single-call cap
   * via segmented chunks, union port-call merging, branch conflict separation, and API error distinction.
   */
  async function queryExtendedSchedules(
    snap,
    {
      origin,
      destination,
      date,
      dateFrom,
      dateTo,
      minTransferHours,
      maxTransferHours,
      maxTransfers = 2,
      limit = 8
    } = {}
  ) {
    const orig = String(origin || "").trim().toUpperCase();
    const dest = String(destination || "").trim().toUpperCase();
    const effFrom = String(dateFrom || date || isoDateOffset(0)).slice(0, 10);
    const effTo = String(dateTo || addIsoDays(effFrom, 45)).slice(0, 10);
    const spanDays = Math.max(0, diffIsoDays(effFrom, effTo));
    const clampedTo = spanDays > 365 ? addIsoDays(effFrom, 365) : effTo;
    const resultLimit = Number.isFinite(Number(limit)) && Number(limit) > 0
      ? Math.max(1, Math.min(50, Math.trunc(Number(limit))))
      : 8;

    const snapFrom = snap?.window?.from || snap?.window?.etdFrom || "9999-12-31";
    const snapTo = snap?.window?.to || snap?.window?.etdTo || "0000-01-01";
    const snapMissingPort = Boolean(snap?.ports && orig && dest && (!snap.ports[orig] || !snap.ports[dest]));
    const needsLiveFetch = Boolean(
      client &&
      typeof client.isConfigured === "function" &&
      client.isConfigured() &&
      orig && dest && orig !== dest &&
      (!snap || effFrom < snapFrom || clampedTo > snapTo || snapMissingPort)
    );

    const cacheKey = `${orig}|${dest}|${effFrom}|${clampedTo}|${maxTransfers}|${resultLimit}`;
    if (!needsLiveFetch) {
      const baseRes = buildSchedulesQuery(snap, {
        origin: orig,
        destination: dest,
        dateFrom: effFrom,
        dateTo: clampedTo,
        minTransferHours,
        maxTransferHours,
        maxTransfers,
        limit: resultLimit
      });
      const completeness = baseRes.incomplete_voyages_count > 0 ? "partial_incomplete_rotations" : "complete";
      return {
        ...baseRes,
        query_window: {
          date_from: effFrom,
          date_to: clampedTo,
          span_days: Math.max(1, diffIsoDays(effFrom, clampedTo) + 1),
          mode: "snapshot_covered",
          chunks_queried: 0,
          chunks_succeeded: 0,
          chunks_failed: 0,
          partial_failure: false,
          all_failed: false,
          data_completeness: completeness,
          incomplete_voyages_count: baseRes.incomplete_voyages_count || 0,
          merged_voyages_count: snap?.voyages?.length || 0,
          warnings: []
        }
      };
    }

    const cachedQuery = extendedRangeCache.get(cacheKey);
    if (cachedQuery && (Date.now() - cachedQuery.at) < RANGE_CACHE_TTL_MS) {
      return cachedQuery.result;
    }

    const coords = await loadCoordRegistry();
    const queryStats = { chunks_queried: 0, chunks_failed: 0, cache_hits: 0, warnings: [], error_codes: new Set() };
    const budgetRef = { used: 0, max: 18 };
    const canReuseSnapPrefix = Boolean(
      !snapMissingPort &&
      snap && Array.isArray(snap.voyages) && snap.voyages.length > 0 &&
      effFrom >= snapFrom && snapTo >= effFrom && clampedTo > snapTo
    );
    const fetchFrom = canReuseSnapPrefix ? addIsoDays(snapTo, -14) : addIsoDays(effFrom, -7);
    const fetchTo = clampedTo;

    const [origRaw, destRaw] = await Promise.all([
      fetchPortVoyagesSegmented(orig, fetchFrom, fetchTo, queryStats, budgetRef),
      fetchPortVoyagesSegmented(dest, fetchFrom, addIsoDays(fetchTo, 21), queryStats, budgetRef)
    ]);

    const mergedByBaseId = new Map();
    for (const v of snap?.voyages || []) {
      const baseId = String(v.voyage_id || "").replace(/#B\d+$/, "");
      if (!baseId) continue;
      const existing = mergedByBaseId.get(baseId);
      const mergedCalls = mergePortCalls(existing?.rawCalls || [], v.port_calls || []);
      mergedByBaseId.set(baseId, {
        baseId,
        vessel_key: v.vessel_key,
        vessel_code: v.vessel_code,
        vessel_name: v.vessel_name,
        voyage_number: v.voyage_number,
        carrier_name: v.carrier_name || "SITC",
        fallbackEtd: v.etd || existing?.fallbackEtd || null,
        fallbackEta: v.eta || existing?.fallbackEta || null,
        rawCalls: mergedCalls,
        source: v.source || "sitc_ilog_voyages"
      });
    }

    const knownShips = new Set(Object.values(snap?.vessels || []).map((v) => v.vessel_key));
    for (const item of [...origRaw, ...destRaw]) {
      if (!isSitcOperatedVoyage(item, knownShips)) continue;
      const shipName = String(item.shipName || "").trim();
      const voyNo = String(item.voyNo || "").trim();
      if (!shipName || !voyNo) continue;
      const baseId = `${shipName.toUpperCase()}|${voyNo.toUpperCase()}`;
      const existing = mergedByBaseId.get(baseId);
      const mergedCalls = mergePortCalls(existing?.rawCalls || [], item.ports || []).map((pc) => {
        const reg = coords[pc.portCode] || null;
        return {
          ...pc,
          portNameCn: pc.portNameCn || reg?.port_name_cn || snap?.ports?.[pc.portCode]?.port_name_cn || pc.portName,
          countryCode: pc.countryCode || reg?.country_code || pc.portCode.slice(0, 2),
          region: pc.region || reg?.region || "OTHER"
        };
      });
      if (!mergedCalls.length) continue;

      mergedByBaseId.set(baseId, {
        baseId,
        vessel_key: shipName.toUpperCase(),
        vessel_code: item.shipCode ? String(item.shipCode).trim() : (existing?.vessel_code || null),
        vessel_name: shipName,
        voyage_number: voyNo,
        carrier_name: item.carrierName ? String(item.carrierName).trim() : (existing?.carrier_name || "SITC"),
        fallbackEtd: normalizeDateTime(item.etd) || existing?.fallbackEtd || null,
        fallbackEta: normalizeDateTime(item.eta) || existing?.fallbackEta || null,
        rawCalls: mergedCalls,
        source: "sitc_ilog_voyages_extended"
      });
    }

    const materializedVoyages = [];
    for (const entry of mergedByBaseId.values()) {
      const { branches, hadConflict } = splitVoyagePortCallBranches(entry.rawCalls, coords);
      branches.forEach((branchCalls, branchIdx) => {
        if (branchIdx > 0 && branchCalls.length < 2) return;
        materializedVoyages.push({
          voyage_id: branchIdx === 0 ? entry.baseId : `${entry.baseId}#B${branchIdx + 1}`,
          vessel_key: entry.vessel_key,
          vessel_code: entry.vessel_code,
          vessel_name: entry.vessel_name,
          voyage_number: entry.voyage_number,
          carrier_name: entry.carrier_name,
          etd: branchCalls[0]?.etd || entry.fallbackEtd,
          eta: branchCalls[branchCalls.length - 1]?.eta || entry.fallbackEta,
          port_calls: branchCalls,
          incomplete_rotation: branchCalls.length < 2,
          branch_split: hadConflict,
          status: "planned",
          source: entry.source
        });
      });
    }

    const mergedSnap = {
      ...(snap || {}),
      fetched_at: snap?.fetched_at || new Date().toISOString(),
      voyages: materializedVoyages
    };

    const computed = buildSchedulesQuery(mergedSnap, {
      origin: orig,
      destination: dest,
      dateFrom: effFrom,
      dateTo: clampedTo,
      minTransferHours,
      maxTransferHours,
      maxTransfers,
      limit: resultLimit
    });

    const chunksSucceeded = Math.max(0, queryStats.chunks_queried - queryStats.chunks_failed);
    const allFailed = queryStats.chunks_queried > 0 && queryStats.chunks_failed >= queryStats.chunks_queried && queryStats.cache_hits === 0;
    const dataCompleteness = allFailed
      ? (snap?.voyages?.length ? "stale_snapshot_fallback" : "api_failed")
      : (queryStats.chunks_failed > 0 || computed.incomplete_voyages_count > 0 ? "partial" : "complete");

    const result = {
      ...computed,
      query_window: {
        date_from: effFrom,
        date_to: clampedTo,
        span_days: Math.max(1, diffIsoDays(effFrom, clampedTo) + 1),
        mode: "live_segmented_merged",
        chunks_queried: queryStats.chunks_queried,
        chunks_succeeded: chunksSucceeded,
        chunks_failed: queryStats.chunks_failed,
        cache_hits: queryStats.cache_hits,
        partial_failure: queryStats.chunks_failed > 0,
        all_failed: allFailed,
        error_codes: [...queryStats.error_codes],
        data_completeness: dataCompleteness,
        incomplete_voyages_count: computed.incomplete_voyages_count || 0,
        merged_voyages_count: mergedSnap.voyages.length,
        warnings: queryStats.warnings
      }
    };

    if (queryStats.chunks_failed === 0) {
      if (extendedRangeCache.size >= 120) {
        const oldestKey = extendedRangeCache.keys().next().value;
        if (oldestKey !== undefined) extendedRangeCache.delete(oldestKey);
      }
      extendedRangeCache.set(cacheKey, { at: Date.now(), result });
    }
    return result;
  }

  return {
    loadSnapshotFromDisk,
    loadCoordRegistry,
    getNetworkSnapshot,
    syncNow,
    buildSchedulesQuery,
    queryExtendedSchedules
  };
}

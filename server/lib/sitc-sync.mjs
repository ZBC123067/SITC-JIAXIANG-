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

function isoDateOffset(days) {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export function normalizeDateTime(val) {
  if (val === null || val === undefined || val === "") return null;
  if (Array.isArray(val) && val.length >= 3) {
    const [y, m, d, hh = 0, mm = 0, ss = 0] = val.map(Number);
    if (![y, m, d].every(Number.isFinite)) return null;
    const pad = (n) => String(Math.max(0, Math.trunc(n))).padStart(2, "0");
    return `${y}-${pad(m)}-${pad(d)}T${pad(hh)}:${pad(mm)}:${pad(ss)}`;
  }
  const s = String(val).trim();
  const commaMatch = /^(\d{4}),(\d{1,2}),(\d{1,2})(?:,(\d{1,2}),(\d{1,2})(?:,(\d{1,2}))?)?$/.exec(s);
  if (commaMatch) {
    const [, y, m, d, hh = "0", mm = "0", ss = "0"] = commaMatch;
    const pad = (n) => String(n).padStart(2, "0");
    return `${y}-${pad(m)}-${pad(d)}T${pad(hh)}:${pad(mm)}:${pad(ss)}`;
  }
  return s;
}

function isMidnightTimestamp(ts) {
  return typeof ts === "string" && /T00:00:00(?:\.0+)?$/.test(ts.trim());
}

export function normalizePortCalls(rawPorts = []) {
  if (!Array.isArray(rawPorts)) return [];
  const byKey = new Map();

  for (const row of rawPorts) {
    if (!row || typeof row !== "object") continue;
    const portCode = String(row.portId || row.portCode || "").trim().toUpperCase();
    const itemNo = Number(row.itemNo);
    if (!portCode || !Number.isFinite(itemNo)) continue;

    const candidate = {
      itemNo,
      portCode,
      portName: String(row.portName || "").trim(),
      etd: normalizeDateTime(row.etd),
      eta: normalizeDateTime(row.eta),
      // V21 base-data/voyages has no ATA/ATD fields; never fabricate actual times
      ata: normalizeDateTime(row.ata),
      atd: normalizeDateTime(row.atd)
    };

    const key = `${itemNo}|${portCode}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, candidate);
      continue;
    }

    // Prefer non-midnight timestamps over T00:00:00 booking-office placeholders
    const candHasTime = !isMidnightTimestamp(candidate.etd) || !isMidnightTimestamp(candidate.eta);
    const existHasTime = !isMidnightTimestamp(existing.etd) || !isMidnightTimestamp(existing.eta);
    if (candHasTime && !existHasTime) {
      byKey.set(key, candidate);
    }
  }

  // If duplicate itemNo exists for different portCodes (merged office/carrier rows),
  // keep the richer timestamp row first and preserve deterministic ordering
  const sorted = [...byKey.values()].sort((a, b) => {
    if (a.itemNo !== b.itemNo) return a.itemNo - b.itemNo;
    const aRich = (!isMidnightTimestamp(a.etd) || !isMidnightTimestamp(a.eta)) ? 0 : 1;
    const bRich = (!isMidnightTimestamp(b.etd) || !isMidnightTimestamp(b.eta)) ? 0 : 1;
    if (aRich !== bRich) return aRich - bRich;
    return a.portCode.localeCompare(b.portCode);
  });

  // Deduplicate exact sequential duplicate portCode at same itemNo
  const deduped = [];
  for (const call of sorted) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.itemNo === call.itemNo && isMidnightTimestamp(call.etd) && isMidnightTimestamp(call.eta)) {
      continue;
    }
    if (prev && prev.portCode === call.portCode && prev.itemNo === call.itemNo) {
      continue;
    }
    deduped.push(call);
  }
  return deduped;
}

export function isSitcOperatedVoyage(voyage, knownSitcShips = new Set()) {
  const carrier = String(voyage?.carrierName || "").trim().toUpperCase();
  const ship = String(voyage?.shipName || "").trim().toUpperCase();
  if (carrier === "SITC") return true;
  if (ship.startsWith("SITC ") && !carrier.includes("外订舱")) return true;
  if (knownSitcShips.has(ship) && (!carrier || carrier === "SITC")) return true;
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
  pastDays = Number(process.env.SITC_VOYAGE_PAST_DAYS || 7),
  futureDays = Number(process.env.SITC_VOYAGE_FUTURE_DAYS || 45),
  maxShipsPerSync = Number(process.env.SITC_MAX_SHIPS_PER_SYNC || 45)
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
      const discoveryFrom = isoDateOffset(-2);
      const discoveryTo = isoDateOffset(12);

      const cityMap = new Map();
      const vesselMap = new Map();
      const shipPriority = new Map(); // shipName -> hit count across regional hubs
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

      // 2. Discover active SITC-operated vessels across regional hub ports
      for (const hub of DISCOVERY_HUBS) {
        try {
          const vData = await client.getVoyages({
            etdFrom: discoveryFrom,
            etdTo: discoveryTo,
            portId: hub,
            page: 1,
            pageSize: 100
          });
          for (const item of vData?.items || []) {
            if (!isSitcOperatedVoyage(item)) continue;
            const shipName = String(item.shipName || "").trim();
            if (!shipName) continue;
            const key = shipName.toUpperCase();
            shipPriority.set(key, (shipPriority.get(key) || 0) + 1);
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

      // Rank active named vessels (excluding "TBN" placeholders from slot cap)
      const rankedShips = [...shipPriority.entries()]
        .filter(([key]) => key && key !== "TBN")
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, maxShips)
        .map(([key]) => vesselMap.get(key)?.vessel_name || key);

      if (!rankedShips.length) {
        throw new Error(`No active SITC voyages discovered (${syncWarnings.slice(0, 3).join("; ")})`);
      }

      // 3. Fetch complete multi-port rotations per active SITC ship
      const voyageMap = new Map();
      const discoveredPortCodes = new Set();

      for (const shipName of rankedShips) {
        try {
          const res = await client.getVoyages({
            etdFrom: windowFrom,
            etdTo: windowTo,
            shipName,
            page: 1,
            pageSize: 100
          });
          for (const item of res?.items || []) {
            if (!isSitcOperatedVoyage(item, new Set(vesselMap.keys()))) continue;
            const voyNo = String(item.voyNo || "").trim();
            const vShipName = String(item.shipName || shipName).trim();
            if (!voyNo || !vShipName) continue;

            const portCalls = normalizePortCalls(item.ports || []);
            if (!portCalls.length) continue;

            for (const pc of portCalls) discoveredPortCodes.add(pc.portCode);

            const voyageId = `${vShipName.toUpperCase()}|${voyNo.toUpperCase()}`;
            const payload = {
              voyage_id: voyageId,
              vessel_key: vShipName.toUpperCase(),
              vessel_code: item.shipCode ? String(item.shipCode).trim() : null,
              vessel_name: vShipName,
              voyage_number: voyNo,
              carrier_name: item.carrierName ? String(item.carrierName).trim() : "SITC",
              etd: portCalls[0]?.etd || normalizeDateTime(item.etd),
              eta: portCalls[portCalls.length - 1]?.eta || normalizeDateTime(item.eta),
              port_calls: portCalls,
              status: "planned",
              actual_events_available: false,
              realtime_position_available: false,
              source: "sitc_ilog_voyages"
            };
            payload.raw_hash = hashObject({
              etd: payload.etd,
              eta: payload.eta,
              port_calls: portCalls
            });

            // Keep the richer voyage if duplicate ship+voyNo appears
            const prev = voyageMap.get(voyageId);
            if (!prev || payload.port_calls.length > prev.port_calls.length) {
              voyageMap.set(voyageId, payload);
            }
          }
        } catch (err) {
          syncWarnings.push(`ship(${shipName}): ${err.message}`);
          if (err.code === "AUTH_COOLDOWN" || err.code === "ILG_429") throw err;
        }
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
        window: { etdFrom: windowFrom, etdTo: windowTo },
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

  function buildSchedulesQuery(snap, { origin, destination, date } = {}) {
    if (!snap || !Array.isArray(snap.voyages)) return { direct: [], transshipment: [] };
    const orig = String(origin || "").trim().toUpperCase();
    const dest = String(destination || "").trim().toUpperCase();
    const minDate = String(date || "").slice(0, 10);

    const direct = [];
    const firstLegs = [];
    const secondLegs = [];

    for (const v of snap.voyages) {
      const calls = v.port_calls || [];
      const oIdx = orig ? calls.findIndex((c) => c.portCode === orig) : -1;
      const dIdx = dest ? calls.findIndex((c) => c.portCode === dest) : -1;

      if (orig && dest && oIdx >= 0 && dIdx > oIdx) {
        const fromCall = calls[oIdx];
        const toCall = calls[dIdx];
        const etd = fromCall.etd || fromCall.eta || "";
        const eta = toCall.eta || toCall.etd || "";
        if (!minDate || etd.slice(0, 10) >= minDate) {
          const days = (etd && eta)
            ? Math.max(1, Math.round((Date.parse(eta) - Date.parse(etd)) / 86_400_000))
            : null;
          direct.push({
            id: `${v.voyage_id}:${orig}-${dest}`,
            type: "direct",
            transfers: 0,
            origin: orig,
            destination: dest,
            etd,
            eta,
            days,
            carrier_name: v.carrier_name,
            legs: [
              {
                voyage_id: v.voyage_id,
                vessel: v.vessel_name,
                shipCode: v.vessel_code,
                voyage: v.voyage_number,
                from: orig,
                to: dest,
                depart: etd,
                arrive: eta,
                portCalls: calls.slice(oIdx, dIdx + 1),
                fullRotation: calls
              }
            ],
            source: v.source,
            fetched_at: snap.fetched_at
          });
        }
      }

      if (orig && oIdx >= 0 && oIdx < calls.length - 1) {
        const fromCall = calls[oIdx];
        const etd = fromCall.etd || fromCall.eta || "";
        if (!minDate || etd.slice(0, 10) >= minDate) {
          for (let i = oIdx + 1; i < calls.length; i++) {
            const mid = calls[i];
            if (mid.portCode === dest) continue;
            firstLegs.push({
              voyage: v,
              oIdx,
              midIdx: i,
              hub: mid.portCode,
              etd,
              hubEta: mid.eta || mid.etd || "",
              portCalls: calls.slice(oIdx, i + 1)
            });
          }
        }
      }

      if (dest && dIdx > 0) {
        const toCall = calls[dIdx];
        const eta = toCall.eta || toCall.etd || "";
        for (let i = 0; i < dIdx; i++) {
          const mid = calls[i];
          if (mid.portCode === orig) continue;
          secondLegs.push({
            voyage: v,
            midIdx: i,
            dIdx,
            hub: mid.portCode,
            hubEtd: mid.etd || mid.eta || "",
            eta,
            portCalls: calls.slice(i, dIdx + 1)
          });
        }
      }
    }

    // Match feasible 1-transfer connections (buffer 6 hours .. 14 days)
    const transshipment = [];
    const seenPairs = new Set();
    for (const l1 of firstLegs) {
      const t1 = Date.parse(l1.hubEta);
      if (!Number.isFinite(t1)) continue;
      for (const l2 of secondLegs) {
        if (l1.hub !== l2.hub) continue;
        if (l1.voyage.voyage_id === l2.voyage.voyage_id) continue;
        const t2 = Date.parse(l2.hubEtd);
        if (!Number.isFinite(t2)) continue;
        const gapHours = (t2 - t1) / 3_600_000;
        if (gapHours < 6 || gapHours > 14 * 24) continue;

        const pairKey = `${l1.voyage.voyage_id}|${l1.hub}|${l2.voyage.voyage_id}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        const totalDays = (l1.etd && l2.eta)
          ? Math.max(1, Math.round((Date.parse(l2.eta) - Date.parse(l1.etd)) / 86_400_000))
          : null;

        transshipment.push({
          id: `${l1.voyage.voyage_id}>${l1.hub}>${l2.voyage.voyage_id}`,
          type: "transshipment",
          transfers: 1,
          via: l1.hub,
          origin: orig,
          destination: dest,
          etd: l1.etd,
          eta: l2.eta,
          days: totalDays,
          carrier_name: "SITC",
          legs: [
            {
              voyage_id: l1.voyage.voyage_id,
              vessel: l1.voyage.vessel_name,
              shipCode: l1.voyage.vessel_code,
              voyage: l1.voyage.voyage_number,
              from: orig,
              to: l1.hub,
              depart: l1.etd,
              arrive: l1.hubEta,
              portCalls: l1.portCalls,
              fullRotation: l1.voyage.port_calls
            },
            {
              voyage_id: l2.voyage.voyage_id,
              vessel: l2.voyage.vessel_name,
              shipCode: l2.voyage.vessel_code,
              voyage: l2.voyage.voyage_number,
              from: l2.hub,
              to: dest,
              depart: l2.hubEtd,
              arrive: l2.eta,
              portCalls: l2.portCalls,
              fullRotation: l2.voyage.port_calls
            }
          ],
          source: "sitc_ilog_voyages",
          fetched_at: snap.fetched_at
        });
      }
    }

    direct.sort((a, b) => String(a.etd).localeCompare(String(b.etd)));
    transshipment.sort((a, b) => String(a.etd).localeCompare(String(b.etd)) || (a.days ?? 999) - (b.days ?? 999));

    return {
      direct,
      transshipment: transshipment.slice(0, 30)
    };
  }

  return {
    loadSnapshotFromDisk,
    getNetworkSnapshot,
    syncNow,
    buildSchedulesQuery
  };
}

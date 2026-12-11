const REGIONAL_COUNTRIES = new Set([
  "MY", "SG", "TH", "VN", "ID", "PH", "KH", "BN", "MM", "LA",
  "CN", "HK", "TW", "MO",
  "JP", "KR"
]);

const REGION_BY_COUNTRY = {
  MY: "SEA", SG: "SEA", TH: "SEA", VN: "SEA", ID: "SEA",
  PH: "SEA", KH: "SEA", BN: "SEA", MM: "SEA", LA: "SEA",
  CN: "CN", HK: "CN", TW: "CN", MO: "CN",
  JP: "JP",
  KR: "KR"
};

/**
 * Normalize raw SITC city record or synced port record into a uniform shape.
 * Short 3-letter suffixes (e.g. KCH -> MYKCH, SHA -> CNSHA, SHK -> CNSHK)
 * are only derived from verified 5-character UN/LOCODEs present in real data.
 */
export function normalizePortCandidate(raw = {}, { hasSchedule = false, registryPort = null, source = "local" } = {}) {
  const code = String(raw.port_code || raw.cityCode || raw.portId || raw.portCode || "").trim().toUpperCase();
  if (!code) return null;
  const reg = registryPort || null;
  const countryCode = String(reg?.country_code || raw.country_code || raw.countryCode || code.slice(0, 2)).trim().toUpperCase();
  const region = reg?.region || raw.region || REGION_BY_COUNTRY[countryCode] || "OTHER";
  const portName = String(raw.port_name || raw.cityName || reg?.port_name || code).trim();
  const portNameCn = String(raw.port_name_cn || raw.cityNameCn || reg?.port_name_cn || portName || code).trim();

  return {
    port_code: code,
    port_name: portName,
    port_name_cn: portNameCn,
    country_code: countryCode,
    region,
    subregion: reg?.subregion || raw.subregion || countryCode,
    short_code: code.length === 5 ? code.slice(2) : null,
    coordinate_verified: Boolean(reg?.coordinate_verified || raw.coordinate_verified),
    latitude: reg?.latitude ?? raw.latitude ?? null,
    longitude: reg?.longitude ?? raw.longitude ?? null,
    has_schedule: Boolean(hasSchedule || raw.has_schedule),
    source
  };
}

/**
 * Compute priority ranking score for a port candidate against query keyword.
 * Higher score wins:
 *   1. Exact UN/LOCODE match (1000)
 *   2. Exact CN/EN port name match (900)
 *   3. Exact verified 3-letter short code suffix (820, e.g. KCH -> MYKCH, SHA -> CNSHA)
 *   4. UN/LOCODE prefix match (720)
 *   5. CN/EN port name prefix match (620)
 *   6. CN/EN port name or subregion substring match (500)
 *   7. UN/LOCODE substring match (320)
 */
export function scorePortCandidate(candidate, keyword) {
  const qRaw = String(keyword || "").trim();
  if (!qRaw) {
    return (candidate.has_schedule ? 200 : 0) + (candidate.coordinate_verified ? 50 : 0);
  }
  const qLower = qRaw.toLowerCase();
  const qUpper = qRaw.toUpperCase();

  const code = String(candidate.port_code || "").toUpperCase();
  const shortCode = code.length === 5 ? code.slice(2) : "";
  const en = String(candidate.port_name || "").toUpperCase();
  const cn = String(candidate.port_name_cn || "").toLowerCase();
  const sub = String(candidate.subregion || "").toLowerCase();

  let baseScore = 0;
  let matchType = "none";

  if (code === qUpper) {
    baseScore = 1000;
    matchType = "exact_code";
  } else if (cn === qLower || en === qUpper) {
    baseScore = 900;
    matchType = "exact_name";
  } else if (qUpper.length === 3 && shortCode === qUpper) {
    baseScore = 820;
    matchType = "verified_short_code";
  } else if (code.startsWith(qUpper)) {
    baseScore = 720;
    matchType = "code_prefix";
  } else if ((cn && cn.startsWith(qLower)) || (en && en.startsWith(qUpper))) {
    baseScore = 620;
    matchType = "name_prefix";
  } else if ((cn && cn.includes(qLower)) || (en && en.includes(qUpper)) || (sub && sub.includes(qLower))) {
    baseScore = 500;
    matchType = "name_contains";
  } else if (code.includes(qUpper)) {
    baseScore = 320;
    matchType = "code_contains";
  } else {
    return null;
  }

  // Maritime tie-breakers within the same match tier
  let bonus = 0;
  if (candidate.has_schedule) bonus += 80;
  if (candidate.coordinate_verified) bonus += 40;
  if (REGIONAL_COUNTRIES.has(candidate.country_code)) bonus += 15;
  // Slightly demote airport codes (e.g. CNPVG "PU DONG APT") when competing with seaports
  if (/\bAPT\b|AIRPORT/.test(en) && !candidate.coordinate_verified) bonus -= 35;

  return { score: baseScore + bonus, matchType };
}

export function extractCityItems(payload) {
  if (!payload || typeof payload !== "object") return [];
  if (Array.isArray(payload.items)) return payload.items;
  if (Array.isArray(payload.data?.records)) return payload.data.records;
  if (Array.isArray(payload.data?.items)) return payload.data.items;
  if (Array.isArray(payload.data)) return payload.data;
  if (Array.isArray(payload.records)) return payload.records;
  if (Array.isArray(payload.rows)) return payload.rows;
  return [];
}

export function createPortSearchService({
  sitcClient = null,
  getNetworkSnapshot = async () => ({ snapshot: null }),
  getCoordRegistry = async () => ({}),
  cacheTtlMs = 60_000,
  maxCacheEntries = 200
} = {}) {
  const queryCache = new Map();

  async function buildLocalPortMap() {
    const [{ snapshot }, registry] = await Promise.all([
      getNetworkSnapshot(),
      getCoordRegistry()
    ]);

    const schedulePorts = new Set();
    for (const v of snapshot?.voyages || []) {
      for (const pc of v.port_calls || []) {
        if (pc.portCode) schedulePorts.add(pc.portCode);
      }
    }

    const byCode = new Map();

    // First register verified regional ports from coordinate registry
    for (const [code, reg] of Object.entries(registry || {})) {
      const upper = code.toUpperCase();
      byCode.set(upper, normalizePortCandidate(reg, {
        hasSchedule: schedulePorts.has(upper),
        registryPort: reg,
        source: schedulePorts.has(upper) ? "sitc_snapshot+registry" : "port_registry"
      }));
    }

    // Merge live snapshot ports (preserves official V21 city names where enriched)
    for (const [code, snapPort] of Object.entries(snapshot?.ports || {})) {
      const upper = code.toUpperCase();
      const reg = registry?.[upper] || null;
      byCode.set(upper, normalizePortCandidate(snapPort, {
        hasSchedule: schedulePorts.has(upper) || Boolean(snapPort.coordinate_verified),
        registryPort: reg,
        source: snapPort.source || "sitc_snapshot"
      }));
    }

    return { byCode, schedulePorts, registry: registry || {}, snapshotAvailable: Boolean(snapshot) };
  }

  function rankPorts(candidates, keyword, limit) {
    const q = String(keyword || "").trim();
    const ranked = [];

    for (const c of candidates) {
      if (!q) {
        ranked.push({
          ...c,
          _score: (c.has_schedule ? 200 : 0) + (c.coordinate_verified ? 50 : 0),
          match_type: "browse"
        });
        continue;
      }
      const scored = scorePortCandidate(c, q);
      if (!scored) continue;
      ranked.push({
        ...c,
        _score: scored.score,
        match_type: scored.matchType
      });
    }

    ranked.sort((a, b) => {
      if (b._score !== a._score) return b._score - a._score;
      if (a.has_schedule !== b.has_schedule) return a.has_schedule ? -1 : 1;
      return a.port_code.localeCompare(b.port_code);
    });

    return ranked.slice(0, limit).map(({ _score, ...rest }) => rest);
  }

  async function search(keyword = "", { limit = 15, useApi = true } = {}) {
    const q = String(keyword || "").trim();
    const boundedLimit = Math.max(1, Math.min(30, Number(limit) || 15));
    const cacheKey = `${q.toUpperCase()}|${boundedLimit}|${useApi ? "1" : "0"}`;

    const cached = queryCache.get(cacheKey);
    if (cached && (Date.now() - cached.cachedAt) < cacheTtlMs) {
      return { ...cached.payload, cache_hit: true };
    }

    const { byCode, schedulePorts, registry } = await buildLocalPortMap();
    const localHits = rankPorts([...byCode.values()], q, boundedLimit);

    let apiStatus = useApi && sitcClient && q.length >= 1 ? "skipped" : "not_requested";
    let apiError = null;
    let apiItemsCount = 0;

    if (useApi && sitcClient && q.length >= 1) {
      // Live V21 verification showed English keywords are uppercase case-sensitive
      const apiKeyword = q.toUpperCase();
      try {
        const res = await sitcClient.getCities({ keyword: apiKeyword, page: 1, pageSize: 30 });
        const rawItems = extractCityItems(res);
        apiItemsCount = rawItems.length;
        apiStatus = rawItems.length > 0 ? "hit" : "empty";

        for (const item of rawItems) {
          const code = String(item?.cityCode || "").trim().toUpperCase();
          if (!code) continue;
          const existing = byCode.get(code);
          const reg = registry[code] || null;
          const normalized = normalizePortCandidate(item, {
            hasSchedule: schedulePorts.has(code),
            registryPort: reg,
            source: existing ? `${existing.source}+v21_cities` : "sitc_v21_cities"
          });
          if (!normalized) continue;
          // Preserve registry CN name if V21 returns English duplicate in cityNameCn
          if (existing?.port_name_cn && existing.port_name_cn !== existing.port_name && normalized.port_name_cn === normalized.port_name) {
            normalized.port_name_cn = existing.port_name_cn;
          }
          if (existing?.source?.includes("snapshot")) {
            normalized.source = `${existing.source}+v21_cities`;
          }
          byCode.set(code, normalized);
        }
      } catch (err) {
        apiStatus = "error_fallback";
        apiError = err?.message || "V21 cities lookup failed";
      }
    }

    const items = rankPorts([...byCode.values()], q, boundedLimit);
    const localMatchCount = localHits.length;

    const payload = {
      ok: true,
      query: q,
      api_status: apiStatus,
      api_error: apiError,
      api_raw_count: apiItemsCount,
      local_hits: localMatchCount,
      count: items.length,
      items
    };

    if (queryCache.size >= maxCacheEntries) {
      const oldestKey = queryCache.keys().next().value;
      if (oldestKey !== undefined) queryCache.delete(oldestKey);
    }
    queryCache.set(cacheKey, { cachedAt: Date.now(), payload });

    return { ...payload, cache_hit: false };
  }

  function clearCache() {
    queryCache.clear();
  }

  return {
    search,
    clearCache,
    buildLocalPortMap
  };
}

const DEFAULT_EBUS_BASE_URL = "https://ebusiness.sitcline.com/api";

function pad2(n) {
  return String(Math.trunc(n)).padStart(2, "0");
}

/**
 * Format Date or ISO date string into SITC ebusiness getSmiRateList format: YYYY-MM-DD-HH-mm-ss
 */
export function formatEbusRateDateTime(input, endOfDay = false) {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return null;
  const hh = endOfDay ? "23" : "00";
  const mm = endOfDay ? "59" : "00";
  const ss = endOfDay ? "59" : "00";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}-${hh}-${mm}-${ss}`;
}

export function cleanText(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return (!s || s === "-" || s === "—") ? null : s;
}

export function parseEbusDateTimeMs(val) {
  const s = cleanText(val);
  if (!s) return null;
  // Normalize "2026/12/11 23:10" or "2026-07-25 20:24" or "2026-07-15"
  let norm = s.replace(/\//g, "-");
  if (/^\d{4}-\d{2}-\d{2}$/.test(norm)) {
    norm = `${norm}T12:00:00`;
  } else if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(norm)) {
    norm = `${norm.replace(" ", "T")}:00`;
  } else if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(norm)) {
    norm = norm.replace(" ", "T");
  }
  const ms = Date.parse(norm);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Resolve forecast/actual priority matching official SITC ebusiness vesselMovement template:
 * 1. Actual (`ata` / `atb` / `atd`)
 * 2. Agent Forecast (`agta` / `agtb` / `agtd`)
 * 3. Carrier Forecast (`cta` / `ctb` / `ctd`)
 * 4. Current Schedule (`ccta` / `cctb` / `cctd`)
 * 5. Original Schedule (`eta` / `etb` / `etd`)
 */
export function resolveMovementEventTime(row, kind /* 'a' | 'b' | 'd' */) {
  const actual = cleanText(row[`at${kind}`]);
  const agent = cleanText(row[`agt${kind}`]);
  const carrier = cleanText(row[`ct${kind}`]);
  const current = cleanText(row[`cct${kind}`]);
  const original = cleanText(row[`et${kind}`]);
  const kUpper = kind === "a" ? "A" : kind === "b" ? "B" : "D";

  if (actual) return { time: actual, tier: "actual", label: `AT${kUpper}`, isActual: true };
  if (agent) return { time: agent, tier: "agent_forecast", label: `AGT${kUpper}`, isActual: false };
  if (carrier) return { time: carrier, tier: "carrier_forecast", label: `CT${kUpper}`, isActual: false };
  if (current) return { time: current, tier: "current_forecast", label: `CCT${kUpper}`, isActual: false };
  if (original) return { time: original, tier: "original_planned", label: `ET${kUpper}`, isActual: false };
  return { time: null, tier: "none", label: `ET${kUpper}`, isActual: false };
}

/**
 * Normalize official SITC vessel movement call records and deduce operational map position
 * strictly from confirmed ATA/ATB/ATD and forecast/planned timestamps (never fake GPS/AIS).
 */
export function normalizeVesselMovementPayload({
  vessel,
  rawResult1 = [],
  rawResult2 = [],
  coordRegistry = {},
  nowMs = Date.now()
}) {
  const calls = (Array.isArray(rawResult2) ? rawResult2 : []).map((row, idx) => {
    const portCode = String(row.portCode || "").trim().toUpperCase();
    const coord = coordRegistry[portCode] || null;
    const arrResolved = resolveMovementEventTime(row, "a");
    const berthResolved = resolveMovementEventTime(row, "b");
    const depResolved = resolveMovementEventTime(row, "d");

    const hasActualArrival = Boolean(cleanText(row.ata));
    const hasActualBerth = Boolean(cleanText(row.atb));
    const hasActualDeparture = Boolean(cleanText(row.atd));

    const effectiveArrMs = parseEbusDateTimeMs(arrResolved.time);
    const effectiveDepMs = parseEbusDateTimeMs(depResolved.time);

    let callPhase = "planned";
    if (hasActualDeparture) {
      callPhase = "departed";
    } else if (hasActualBerth || hasActualArrival) {
      callPhase = hasActualBerth ? "berthed" : "arrived";
    } else if (Number.isFinite(effectiveArrMs) && effectiveArrMs <= nowMs) {
      callPhase = "expected";
    }

    return {
      index: idx,
      vesselName: cleanText(row.vesselName) || vessel?.vesselName || null,
      voyageNo: cleanText(row.voyageNo),
      portCode,
      portName: cleanText(row.portName) || coord?.port_name || portCode,
      portNameCn: coord?.port_name_cn || cleanText(row.portName) || portCode,
      terminalCode: cleanText(row.terminalCode),
      // Original baseline
      eta: cleanText(row.eta),
      etb: cleanText(row.etb),
      etd: cleanText(row.etd),
      // Official forecasts
      cta: cleanText(row.cta),
      ctb: cleanText(row.ctb),
      ctd: cleanText(row.ctd),
      ccta: cleanText(row.ccta),
      cctb: cleanText(row.cctb),
      cctd: cleanText(row.cctd),
      agta: cleanText(row.agta),
      agtb: cleanText(row.agtb),
      agtd: cleanText(row.agtd),
      // Confirmed actual events
      ata: cleanText(row.ata),
      atb: cleanText(row.atb),
      atd: cleanText(row.atd),
      arrivalResolved: arrResolved,
      berthResolved: berthResolved,
      departureResolved: depResolved,
      effectiveArrMs,
      effectiveDepMs,
      callPhase,
      remark: cleanText(row.remark),
      updatedDtmLoc: cleanText(row.updatedDtmLoc),
      latitude: coord?.coordinate_verified ? coord.latitude : null,
      longitude: coord?.coordinate_verified ? coord.longitude : null,
      coordinate_verified: Boolean(coord?.coordinate_verified)
    };
  });

  // Deduce current active/last/next call and map position based strictly on confirmed events
  let inPortIdx = -1;
  let lastDepartedIdx = -1;
  for (let i = 0; i < calls.length; i += 1) {
    if (calls[i].callPhase === "berthed" || calls[i].callPhase === "arrived") {
      inPortIdx = i;
    }
    if (calls[i].callPhase === "departed") {
      lastDepartedIdx = i;
    }
  }

  let operationalStatus = "planned_only";
  let deducedPosition = null;
  let currentCallIndex = -1;
  let nextCallIndex = -1;

  if (inPortIdx >= 0 && inPortIdx >= lastDepartedIdx) {
    const c = calls[inPortIdx];
    operationalStatus = c.callPhase === "berthed" ? "berthed_in_port" : "arrived_in_port";
    currentCallIndex = inPortIdx;
    nextCallIndex = inPortIdx + 1 < calls.length ? inPortIdx + 1 : -1;
    if (c.coordinate_verified) {
      deducedPosition = {
        mode: "confirmed_port_call",
        latitude: c.latitude,
        longitude: c.longitude,
        portCode: c.portCode,
        portName: c.portNameCn || c.portName,
        voyageNo: c.voyageNo,
        referenceTime: c.atb || c.ata,
        nextPortCode: nextCallIndex >= 0 ? calls[nextCallIndex].portCode : null,
        nextPortName: nextCallIndex >= 0 ? (calls[nextCallIndex].portNameCn || calls[nextCallIndex].portName) : null,
        nextEta: nextCallIndex >= 0 ? calls[nextCallIndex].arrivalResolved.time : null,
        disclaimer: "根据官网船舶动态推算 · 非 GPS/AIS 实时定位"
      };
    }
  } else if (lastDepartedIdx >= 0) {
    const prevCall = calls[lastDepartedIdx];
    const nextCall = lastDepartedIdx + 1 < calls.length ? calls[lastDepartedIdx + 1] : null;
    currentCallIndex = lastDepartedIdx;
    nextCallIndex = nextCall ? lastDepartedIdx + 1 : -1;

    if (nextCall) {
      operationalStatus = "underway_between_ports";
      if (prevCall.coordinate_verified && nextCall.coordinate_verified) {
        const depMs = parseEbusDateTimeMs(prevCall.atd) ?? prevCall.effectiveDepMs;
        const arrMs = nextCall.effectiveArrMs;
        let ratio = 0.5;
        if (Number.isFinite(depMs) && Number.isFinite(arrMs) && arrMs > depMs) {
          ratio = Math.min(0.95, Math.max(0.05, (nowMs - depMs) / (arrMs - depMs)));
        }
        deducedPosition = {
          mode: "deduced_underway",
          latitude: prevCall.latitude + (nextCall.latitude - prevCall.latitude) * ratio,
          longitude: prevCall.longitude + (nextCall.longitude - prevCall.longitude) * ratio,
          progressRatio: Math.round(ratio * 1000) / 1000,
          fromPortCode: prevCall.portCode,
          fromPortName: prevCall.portNameCn || prevCall.portName,
          toPortCode: nextCall.portCode,
          toPortName: nextCall.portNameCn || nextCall.portName,
          voyageNo: nextCall.voyageNo || prevCall.voyageNo,
          referenceTime: prevCall.atd,
          nextEta: nextCall.arrivalResolved.time,
          disclaimer: "根据官网船舶动态推算 · 非 GPS/AIS 实时定位"
        };
      }
    } else {
      operationalStatus = "completed_window";
      if (prevCall.coordinate_verified) {
        deducedPosition = {
          mode: "last_confirmed_departure",
          latitude: prevCall.latitude,
          longitude: prevCall.longitude,
          portCode: prevCall.portCode,
          portName: prevCall.portNameCn || prevCall.portName,
          voyageNo: prevCall.voyageNo,
          referenceTime: prevCall.atd,
          disclaimer: "根据官网船舶动态推算 · 非 GPS/AIS 实时定位"
        };
      }
    }
  } else if (calls.length) {
    // Only future/planned calls in current window
    const upcomingIdx = calls.findIndex((c) => Number.isFinite(c.effectiveArrMs) && c.effectiveArrMs >= nowMs);
    const refCall = calls[upcomingIdx >= 0 ? upcomingIdx : 0];
    nextCallIndex = upcomingIdx >= 0 ? upcomingIdx : 0;
    if (refCall.coordinate_verified) {
      deducedPosition = {
        mode: "planned_next_call",
        latitude: refCall.latitude,
        longitude: refCall.longitude,
        portCode: refCall.portCode,
        portName: refCall.portNameCn || refCall.portName,
        voyageNo: refCall.voyageNo,
        nextEta: refCall.arrivalResolved.time,
        disclaimer: "仅含计划船期节点 · 非 GPS/AIS 实时定位"
      };
    }
  }

  const latestUpdated = calls.reduce((acc, c) => {
    if (!c.updatedDtmLoc) return acc;
    return !acc || c.updatedDtmLoc > acc ? c.updatedDtmLoc : acc;
  }, cleanText(rawResult1?.[0]?.updateDtmLoc));

  const voyagesList = [...new Set(calls.map((c) => c.voyageNo).filter(Boolean))];
  const hasActualEvents = calls.some((c) => c.ata || c.atb || c.atd);

  return {
    vessel: {
      vesselCode: vessel?.vesselCode || null,
      vesselName: vessel?.vesselName || calls[0]?.vesselName || null,
      vesselNameCn: vessel?.vesselNameCn || null
    },
    source: "sitc_ebusiness_vessel_movement",
    updated_at_official: latestUpdated,
    actual_events_available: hasActualEvents,
    ais_realtime_position: false,
    operational_status: operationalStatus,
    current_call_index: currentCallIndex,
    next_call_index: nextCallIndex,
    deduced_position: deducedPosition,
    voyages: voyagesList,
    calls
  };
}

export function createEbusinessClient({
  baseUrl = DEFAULT_EBUS_BASE_URL,
  fetchImpl = globalThis.fetch,
  timeoutMs = 15_000,
  cacheTtlMs = 10 * 60 * 1000,
  vesselListTtlMs = 12 * 3600 * 1000,
  batchConcurrency = 3
} = {}) {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const cache = new Map();

  function getCached(key, allowStale = false, ttlMs = cacheTtlMs) {
    const entry = cache.get(key);
    if (!entry) return null;
    if (allowStale || (Date.now() - entry.at) < ttlMs) {
      return entry;
    }
    return null;
  }

  function setCache(key, data) {
    if (cache.size >= 300) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { at: Date.now(), data });
  }

  async function requestJson(urlPath, { method = "GET", params = null, signal } = {}) {
    const url = new URL(`${cleanBase}/${urlPath.replace(/^\/+/, "")}`);
    if (params && typeof params === "object") {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null) {
          url.searchParams.set(k, String(v));
        }
      }
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetchImpl(url.toString(), {
        method,
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, ctrl.signal]) : ctrl.signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
          "Accept": "application/json, text/plain, */*",
          "Referer": "https://ebusiness.sitcline.com/"
        }
      });
      const text = await resp.text();
      if (!resp.ok) {
        const httpErr = new Error(`SITC ebusiness HTTP ${resp.status}`);
        httpErr.status = resp.status;
        httpErr.code = resp.status === 429 ? "EBUS_429" : `EBUS_HTTP_${resp.status}`;
        throw httpErr;
      }
      let payload;
      try { payload = JSON.parse(text); }
      catch { throw new Error("Invalid JSON from SITC ebusiness"); }
      if (Number(payload?.errorCode ?? payload?.code) === 429) {
        throw Object.assign(new Error("SITC ebusiness throttled"), { status: 429, code: "EBUS_429" });
      }
      if (payload && payload.success === false) {
        const err = new Error("SITC ebusiness rejected the request");
        err.errorCode = payload.errorCode;
        throw err;
      }
      return payload;
    } catch (err) {
      if (signal?.aborted) throw new Error("ABORTED");
      if (err?.name === "AbortError") {
        const timeoutErr = new Error(`SITC ebusiness request timed out (${timeoutMs}ms)`);
        timeoutErr.code = "EBUS_TIMEOUT";
        timeoutErr.status = 504;
        throw timeoutErr;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function searchVessels(keyword = "") {
    const q = String(keyword || "").trim();
    const cacheKey = `vessels:${q.toUpperCase()}`;
    const hit = getCached(cacheKey, false, vesselListTtlMs);
    if (hit) return hit.data;

    try {
      const res = await requestJson("/ebusiness/autocomplete/queryListMainVessel", {
        method: "GET",
        params: { vesselName: q.toUpperCase() }
      });
      const records = Array.isArray(res?.data?.records) ? res.data.records : [];
      const items = records.map((r) => ({
        vesselCode: String(r.vesselCode || "").trim().toUpperCase(),
        vesselName: String(r.vesselName || "").trim(),
        vesselNameCn: cleanText(r.vesselNameCn)
      })).filter((r) => r.vesselCode || r.vesselName);
      setCache(cacheKey, items);
      return items;
    } catch (err) {
      const stale = getCached(cacheKey, true);
      if (stale) return stale.data;
      throw err;
    }
  }

  async function getVesselMovement({
    vesselCode = "",
    vesselName = "",
    dateFrom = null,
    dateTo = null,
    coordRegistry = {},
    allowStaleOnError = true
  } = {}) {
    let code = String(vesselCode || "").trim().toUpperCase();
    let vesselMeta = { vesselCode: code, vesselName: String(vesselName || "").trim(), vesselNameCn: null };

    if (!code && vesselMeta.vesselName) {
      const found = await searchVessels(vesselMeta.vesselName);
      const keyword = vesselMeta.vesselName.toUpperCase();
      const exact = found.find(v => v.vesselName.toUpperCase() === keyword || v.vesselCode === keyword ||
        v.vesselNameCn === vesselMeta.vesselName) || (found.length === 1 ? found[0] : null);
      if (!exact && found.length > 1) {
        return { ok: false, code: "AMBIGUOUS_VESSEL", message: "匹配到多艘船，请从建议列表选择船名或代码。" };
      }
      if (!exact) {
        return {
          ok: false,
          notFound: true,
          message: `未在 SITC 官网船舶库找到船舶 ${vesselMeta.vesselName}`
        };
      }
      code = exact.vesselCode;
      vesselMeta = exact;
    } else if (code && !vesselMeta.vesselName) {
      const found = await searchVessels(code).catch(() => []);
      const exact = found.find((v) => v.vesselCode === code);
      if (exact) vesselMeta = exact;
    }

    if (!code) {
      throw new Error("请提供船名 (vesselName) 或船舶代码 (vesselCode)");
    }

    const now = new Date();
    const fromD = dateFrom ? new Date(`${String(dateFrom).slice(0, 10)}T00:00:00`) : new Date(now.getTime() - 21 * 86_400_000);
    const toD = dateTo ? new Date(`${String(dateTo).slice(0, 10)}T23:59:59`) : new Date(now.getTime() + 35 * 86_400_000);
    const fmtFrom = formatEbusRateDateTime(fromD, false);
    const fmtTo = formatEbusRateDateTime(toD, true);

    const cacheKey = `vm:${code}:${fmtFrom}:${fmtTo}`;
    const cached = getCached(cacheKey);
    if (cached) {
      return { ok: true, ...cached.data, cached: true };
    }

    try {
      const res = await requestJson("/equery/voyageInfo/getSmiRateList", {
        method: "POST",
        params: {
          vesselCode: code,
          sp: "",
          dateFrom: fmtFrom,
          dateTo: fmtTo
        }
      });

      const normalized = normalizeVesselMovementPayload({
        vessel: vesselMeta,
        rawResult1: res?.data?.result1 || [],
        rawResult2: res?.data?.result2 || [],
        coordRegistry
      });

      const result = {
        ...normalized,
        window: {
          from: fmtFrom.slice(0, 10),
          to: fmtTo.slice(0, 10)
        },
        fetched_at: new Date().toISOString()
      };
      setCache(cacheKey, result);
      return { ok: true, ...result, cached: false };
    } catch (err) {
      if (allowStaleOnError) {
        const stale = getCached(cacheKey, true);
        if (stale) {
          return {
            ok: true,
            ...stale.data,
            stale_on_error: true,
            error: err.message
          };
        }
      }
      throw err;
    }
  }

  function matchPortFromName(portNameRaw, coordRegistry = {}) {
    const raw = String(portNameRaw || "").trim();
    if (!raw) return null;
    const upper = raw.toUpperCase();
    if (coordRegistry[upper]) return coordRegistry[upper];

    // Exact English name match against verified registry only (with unambiguous city aliases)
    for (const p of Object.values(coordRegistry)) {
      const en = String(p.port_name || "").toUpperCase();
      const cn = String(p.port_name_cn || "");
      if (en === upper || cn === raw) return p;
    }
    // Check base city prefix (e.g. "kuching, sarawak" or "manila")
    const baseName = upper.split(",")[0].trim();
    for (const p of Object.values(coordRegistry)) {
      const enBase = String(p.port_name || "").toUpperCase().split(",")[0].trim();
      if (enBase === baseName) return p;
    }
    return null;
  }

  async function trackContainerHistory(containerNo) {
    const cntr = String(containerNo || "").trim().toUpperCase();
    if (!cntr) throw new Error("请输入箱号 (containerNo)");
    const cacheKey = `cntr:${cntr}`;
    const hit = getCached(cacheKey);
    if (hit) return { ok: true, ...hit.data, cached: true };

    const res = await requestJson("/equery/cmContainerHistory/movementSearch", {
      method: "POST",
      params: { containerNo: cntr }
    });
    const list = Array.isArray(res?.data?.list) ? res.data.list : [];
    const mappedEvents = list.map((e) => ({
      containerNo: cleanText(e.containerNo) || cntr,
      movementCode: cleanText(e.cc) || cleanText(e.movementCode),
      movementName: cleanText(e.movementName),
      movementNameEn: cleanText(e.movementCode),
      eventPort: cleanText(e.eventPort),
      portName: cleanText(e.eventPort),
      eventDate: cleanText(e.eventDate),
      vesselName: cleanText(e.vesselCode),
      voyageNo: cleanText(e.voyageNo),
      isActual: true
    }));
    const latest = mappedEvents[0] || {};
    const data = {
      found: mappedEvents.length > 0,
      source: "sitc_ebusiness_container_history",
      fetched_at: new Date().toISOString(),
      containerNo: cntr,
      currentStatus: latest.movementName || latest.movementCode || null,
      currentLocation: latest.eventPort || null,
      events: mappedEvents
    };
    setCache(cacheKey, data);
    return { ok: true, ...data, cached: false };
  }

  async function getContainerDetailForBl(blNo, containerNo, { signal } = {}) {
    const cleanBl = String(blNo || "").trim().toUpperCase();
    const cleanCntr = String(containerNo || "").trim().toUpperCase();
    const cacheKey = `blcntr:${cleanBl}:${cleanCntr}`;
    const hit = getCached(cacheKey);
    if (hit) return hit.data;

    const res = await requestJson("/equery/cargoTrack/movementDetail", {
      method: "POST",
      signal,
      params: { blNo: cleanBl, containerNo: cleanCntr }
    });
    const list = Array.isArray(res?.data?.list) ? res.data.list : [];
    const sorted = [...list]
      .map((ev, idx) => ({
        idx,
        ms: parseEbusDateTimeMs(ev.eventDate) ?? Number.MAX_SAFE_INTEGER,
        ev
      }))
      .sort((a, b) => (a.ms !== b.ms ? a.ms - b.ms : a.idx - b.idx))
      .map(({ ev }) => ({
        blNo: cleanText(ev.blNo) || cleanBl,
        containerNo: cleanText(ev.containerNo) || cleanCntr,
        eventDate: cleanText(ev.eventDate),
        portName: cleanText(ev.portName),
        movementCode: cleanText(ev.movementCode),
        movementName: cleanText(ev.movementName),
        movementNameEn: cleanText(ev.movementNameEn),
        isActual: true
      }));
    setCache(cacheKey, sorted);
    return sorted;
  }

  async function trackBillOfLading(blNo, { coordRegistry = {}, includeContainerDetails = true, signal } = {}) {
    const key = String(blNo || "").trim().toUpperCase();
    if (!key) throw new Error("请输入提单号 (B/L No.)");

    const cacheKey = `bl:${key}:${includeContainerDetails ? "full" : "summary"}`;
    const cached = getCached(cacheKey);
    if (cached) {
      return { ...cached.data, cached: true };
    }

    try {
      const res = await requestJson("/equery/cargoTrack/searchTrack", {
        method: "GET",
        signal,
        params: { blNo: key }
      });

      // A 200 transport status can still carry an API error or a partial payload.
      const { list1, list2 } = res?.data || {};
      if ([res?.code, res?.errorCode].some(code => Number(code) >= 400 && Number(code) <= 599) ||
          !Array.isArray(list1) || !Array.isArray(list2)) {
        throw new Error("Invalid SITC cargo tracking response");
      }
      const list3 = Array.isArray(res?.data?.list3) ? res.data.list3 : [];
      const movArr = Array.isArray(res?.data?.movementcode) ? res.data.movementcode : [];

      if (!list1.length && !list2.length) {
        return {
          ok: true,
          found: false,
          blNo: key,
          source: "sitc_ebusiness_cargo_track",
          fetched_at: new Date().toISOString(),
          message: "未查到该提单信息"
        };
      }

      const b0 = list1[0] || {};
      const stageRaw = movArr[0]?.movementCode ?? null;
      const stageNum = stageRaw !== null && stageRaw !== undefined ? Number(stageRaw) : null;

      const sailing = list2.map((row, idx) => {
        const fromCode = cleanText(row.portFrom)?.toUpperCase() || null;
        const toCode = cleanText(row.portTo)?.toUpperCase() || null;
        const fromCoord = fromCode ? coordRegistry[fromCode] : matchPortFromName(row.portFromName, coordRegistry);
        const toCoord = toCode ? coordRegistry[toCode] : matchPortFromName(row.portToName, coordRegistry);
        return {
          legIndex: idx + 1,
          vessel: cleanText(row.vesselName),
          voyage: `${cleanText(row.voyageNo) || ""}${cleanText(row.voyageLeg) || ""}`.trim(),
          voyageNoRaw: cleanText(row.voyageNo),
          voyageLegRaw: cleanText(row.voyageLeg),
          pol: fromCode || cleanText(row.portFromName),
          polName: cleanText(row.portFromName) || fromCode,
          polNameCn: fromCoord?.port_name_cn || cleanText(row.portFromName),
          polCoord: fromCoord?.coordinate_verified ? { lat: fromCoord.latitude, lng: fromCoord.longitude, code: fromCoord.port_code } : null,
          pod: toCode || cleanText(row.portToName),
          podName: cleanText(row.portToName) || toCode,
          podNameCn: toCoord?.port_name_cn || cleanText(row.portToName),
          podCoord: toCoord?.coordinate_verified ? { lat: toCoord.latitude, lng: toCoord.longitude, code: toCoord.port_code } : null,
          scheduleETD: cleanText(row.etd),
          scheduleETA: cleanText(row.eta),
          atd: cleanText(row.atd),
          ata: cleanText(row.ata),
          atb: cleanText(row.atb),
          etb: cleanText(row.agtb) || cleanText(row.ctb) || cleanText(row.cctb),
          departureResolved: resolveMovementEventTime(row, "d"),
          arrivalResolved: resolveMovementEventTime(row, "a"),
          cta: cleanText(row.cta),
          ccta: cleanText(row.ccta),
          agta: cleanText(row.agta),
          remark: cleanText(row.remark)
        };
      });

      const containers = list3.map((c) => ({
        rowNo: c.rowNo,
        no: cleanText(c.containerNo),
        seal: cleanText(c.sealNo1),
        voyage: cleanText(c.voyageNo),
        type: cleanText(c.containerType),
        qty: c.quantity ?? null,
        measurement: c.cntrSize ?? null,
        gross: c.weight ?? null,
        currentPort: cleanText(c.currentPort),
        status: cleanText(c.movementName) || cleanText(c.movementNameEn) || "—",
        statusEn: cleanText(c.movementNameEn) || cleanText(c.movementName) || "—"
      }));

      // Fetch chronological container events for primary container (and additional containers up to 5)
      let primaryEvents = [];
      const containerEventsByNo = {};
      if (includeContainerDetails && containers.length) {
        const targetContainers = containers.slice(0, 5).map((c) => c.no).filter(Boolean);
        const results = await Promise.allSettled(
          targetContainers.map((cno) => getContainerDetailForBl(key, cno, { signal }))
        );
        results.forEach((r, i) => {
          const cno = targetContainers[i];
          if (r.status === "fulfilled") {
            const evs = r.value.map((ev) => {
              const p = matchPortFromName(ev.portName, coordRegistry);
              return {
                ...ev,
                portCode: p?.port_code || null,
                portNameCn: p?.port_name_cn || ev.portName,
                coordinate: p?.coordinate_verified ? { lat: p.latitude, lng: p.longitude } : null
              };
            });
            containerEventsByNo[cno] = evs;
            if (i === 0) primaryEvents = evs;
          }
        });
      }

      // Build unified map timeline combining confirmed container milestones & sailing legs
      const firstContainer = containers[0];
      const currentLabel = firstContainer?.status
        ? `${firstContainer.status}${firstContainer.currentPort ? ` · ${firstContainer.currentPort}` : ""}`
        : (sailing[sailing.length - 1]?.ata ? "已到港 / Arrived" : "运输中 / In Transit");

      const firstLeg = sailing[0] || {};
      const lastLeg = sailing[sailing.length - 1] || {};
      const mapNodes = [];
      for (const leg of sailing) {
        if (leg.polCoord) {
          mapNodes.push({
            kind: "sailing_departure",
            portCode: leg.pol,
            portName: leg.polNameCn || leg.polName,
            latitude: leg.polCoord.lat,
            longitude: leg.polCoord.lng,
            vessel: leg.vessel,
            voyage: leg.voyage,
            plannedTime: leg.scheduleETD,
            actualTime: leg.atd,
            isActual: Boolean(leg.atd),
            label: `${leg.polNameCn || leg.polName} · ${leg.atd ? `ATD ${leg.atd}` : `ETD ${leg.scheduleETD || "—"}`}`
          });
        }
        if (leg.podCoord) {
          mapNodes.push({
            kind: "sailing_arrival",
            portCode: leg.pod,
            portName: leg.podNameCn || leg.podName,
            latitude: leg.podCoord.lat,
            longitude: leg.podCoord.lng,
            vessel: leg.vessel,
            voyage: leg.voyage,
            plannedTime: leg.scheduleETA,
            actualTime: leg.ata,
            isActual: Boolean(leg.ata),
            remark: leg.remark,
            label: `${leg.podNameCn || leg.podName} · ${leg.ata ? `ATA ${leg.ata}` : `ETA ${leg.scheduleETA || "—"}`}`
          });
        }
      }

      const payload = {
        ok: true,
        found: true,
        blNo: cleanText(b0.blNo) || key,
        pol: firstLeg.pol || cleanText(b0.polEn) || cleanText(b0.pol),
        polNameCn: cleanText(b0.pol),
        polNameEn: cleanText(b0.polEn),
        final: lastLeg.pod || cleanText(b0.delEn) || cleanText(b0.del),
        finalNameCn: cleanText(b0.del),
        finalNameEn: cleanText(b0.delEn),
        movementStage: Number.isFinite(stageNum) ? stageNum : null,
        currentLabel,
        volUnit: containers.length ? `${containers.length}*${containers[0]?.type || "CNTR"}` : "",
        sailing,
        containers,
        events: primaryEvents,
        containerEventsByNo,
        mapNodes,
        source: "sitc_ebusiness_cargo_track",
        fetched_at: new Date().toISOString()
      };

      setCache(cacheKey, payload);
      return { ...payload, cached: false };
    } catch (err) {
      if (signal?.aborted || !includeContainerDetails) throw err;
      const stale = getCached(cacheKey, true);
      if (stale) {
        return {
          ...stale.data,
          stale_on_error: true,
          error: err.message
        };
      }
      throw err;
    }
  }

  /**
   * Execute batch B/L queries with bounded concurrency (default 3 workers).
   * Preserves input order and isolates individual failures so 1 failure never fails the batch.
   */
  async function batchTrackBills(blNumbers = [], { coordRegistry = {}, maxCount = 50 } = {}) {
    const cleanList = [...new Set(
      (Array.isArray(blNumbers) ? blNumbers : [])
        .map((s) => String(s || "").trim().toUpperCase())
        .filter(Boolean)
    )].slice(0, maxCount);

    const results = new Array(cleanList.length);
    let nextIdx = 0;

    async function worker() {
      while (nextIdx < cleanList.length) {
        const i = nextIdx++;
        const blNo = cleanList[i];
        try {
          const item = await trackBillOfLading(blNo, { coordRegistry, includeContainerDetails: true });
          results[i] = item.found
            ? { blNo, status: "found", data: item }
            : { blNo, status: "not_found", data: item, error: item.message || "未查到" };
        } catch (err) {
          results[i] = {
            blNo,
            status: "error",
            data: null,
            error: err?.message || "查询异常"
          };
        }
      }
    }

    const workers = Array.from({ length: Math.min(batchConcurrency, Math.max(1, cleanList.length)) }, () => worker());
    await Promise.all(workers);

    return {
      ok: true,
      source: "sitc_ebusiness_cargo_track",
      fetched_at: new Date().toISOString(),
      total: cleanList.length,
      found_count: results.filter((r) => r.status === "found").length,
      not_found_count: results.filter((r) => r.status === "not_found").length,
      error_count: results.filter((r) => r.status === "error").length,
      items: results
    };
  }

  async function searchEbusSchedule({ polName, podName, dateFrom, dateTo, ts = false } = {}) {
    if (!polName || !podName) return [];
    const endpoint = ts ? "/equery/voyageInfo/searchTsPlan" : "/equery/voyageInfo/searchPlan";
    const res = await requestJson(endpoint, {
      method: "POST",
      params: {
        pol: polName,
        pod: podName,
        datefrom: dateFrom,
        dateto: dateTo,
        type: false
      }
    });
    return Array.isArray(res?.data?.list) ? res.data.list : [];
  }

  return {
    searchVessels,
    getVesselMovement,
    trackBillOfLading,
    trackContainerHistory,
    getContainerDetailForBl,
    batchTrackBills,
    searchEbusSchedule
  };
}

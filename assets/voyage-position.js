/* SITC JIAXIANG · Pure Estimated Voyage Position Calculator (P10-R3.1 Work Package D)
 * Calculates estimated vessel position along P8 verified sea geometry strictly using
 * official SITC raw calendar timestamps (NO timezone conversions, NO AIS claims).
 *
 * Four explicit operational states:
 *   - "not_departed" : t < first leg ETD (parked at origin port)
 *   - "in_port"      : eta <= t < etd at an intermediate call or transshipment hub
 *   - "underway"     : sailing along P8 sea_points polyline between two consecutive stops
 *   - "arrived"      : t >= final leg ETA (parked at destination port)
 */

export const VOYAGE_POSITION_DISCLAIMER = "根据官方船期推算的预估位置，非实时定位";

export const VOYAGE_STATE_LABELS = Object.freeze({
  not_departed: "未开航",
  underway: "航行中",
  in_port: "在港停靠",
  arrived: "已抵达"
});

/**
 * Parse official SITC calendar timestamp as pure UTC-epoch milliseconds WITHOUT local TZ offset.
 * Consistent with P9-R4 official raw calendar time semantics.
 */
export function parseOfficialCalendarMs(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  const s = String(raw || "").trim();
  if (!s) return NaN;
  const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return NaN;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4] || 0);
  const minute = Number(m[5] || 0);
  const second = Number(m[6] || 0);
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return NaN;
  }
  return ms;
}

/**
 * Current local wall-clock expressed on the same raw-calendar epoch axis (no TZ shift).
 */
export function currentWallClockAsCalendarMs(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  return Date.UTC(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    d.getHours(),
    d.getMinutes(),
    d.getSeconds()
  );
}

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

function haversineDist(a, b) {
  const R = 6371;
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const lat1 = toRad(a[0]);
  const lat2 = toRad(b[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function computeBearing(a, b) {
  const lat1 = toRad(a[0]);
  const lat2 = toRad(b[0]);
  const dLng = toRad(b[1] - a[1]);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * Interpolate a point + heading along a polyline of [lat, lng] coordinates by normalized progress [0..1].
 */
export function interpolatePolyline(points, progress) {
  if (!Array.isArray(points) || points.length === 0) return null;
  if (points.length === 1) {
    return { lat: points[0][0], lng: points[0][1], bearingDeg: 0 };
  }
  const p = Math.max(0, Math.min(1, Number(progress) || 0));
  const cumDist = [0];
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += haversineDist(points[i - 1], points[i]);
    cumDist.push(total);
  }
  if (total <= 1e-6) {
    return { lat: points[0][0], lng: points[0][1], bearingDeg: 0 };
  }
  const target = total * p;
  for (let i = 1; i < points.length; i += 1) {
    if (cumDist[i] >= target || i === points.length - 1) {
      const segLen = Math.max(1e-6, cumDist[i] - cumDist[i - 1]);
      const localT = Math.max(0, Math.min(1, (target - cumDist[i - 1]) / segLen));
      const a = points[i - 1];
      const b = points[i];
      return {
        lat: a[0] + (b[0] - a[0]) * localT,
        lng: a[1] + (b[1] - a[1]) * localT,
        bearingDeg: Math.round(computeBearing(a, b))
      };
    }
  }
  const last = points[points.length - 1];
  const prev = points[points.length - 2];
  return { lat: last[0], lng: last[1], bearingDeg: Math.round(computeBearing(prev, last)) };
}

// Leaflet doesn't wrap vector overlays. Keep registry coordinates in the same
// copy of the world as the uninterrupted sea path returned by the router.
function longitudeNear(lng, reference) {
  if (!Number.isFinite(reference) || Math.abs(lng - reference) <= 180) return lng;
  return lng + 360 * Math.round((reference - lng) / 360);
}

// Match the port to the path, even when the route spans over 180 degrees
// or the response has only the combined polyline and no per-call segments.
export function portLongitude(lat, lng, points, previousLng) {
  let aligned = longitudeNear(lng, previousLng);
  let best = Infinity;
  for (const [y, x] of points) {
    const candidate = longitudeNear(lng, x);
    const distance = (lat - y) ** 2 + (candidate - x) ** 2;
    if (distance >= best) continue;
    best = distance;
    aligned = candidate;
    if (best < 1e-8) break;
  }
  return aligned;
}

// A separately routed leg may start one world away. Translate the whole leg
// together so that its audited geometry is unchanged.
export function alignSeaPath(points, reference) {
  const start = points[0]?.[1];
  if (!Number.isFinite(start)) return points;
  const shift = longitudeNear(start, reference) - start;
  return shift ? points.map(([lat, lng]) => [lat, lng + shift]) : points;
}

function getPortCoord(portCode, portsMap, fallbackPoint, path) {
  const code = String(portCode || "").trim().toUpperCase();
  const info = portsMap?.[code];
  if (info && Number.isFinite(Number(info.latitude)) && Number.isFinite(Number(info.longitude))) {
    const lat = Number(info.latitude), lng = Number(info.longitude);
    return [lat, fallbackPoint ? longitudeNear(lng, fallbackPoint[1]) : portLongitude(lat, lng, path)];
  }
  if (Array.isArray(fallbackPoint) && fallbackPoint.length >= 2) {
    return [Number(fallbackPoint[0]), Number(fallbackPoint[1])];
  }
  return null;
}

/**
 * Normalize a schedule (direct, 1-transfer, or 2-transfer) into ordered time intervals:
 *   - Sailing intervals between consecutive port stops (carrying P8 sea_points)
 *   - In-port dwell intervals (intermediate stops where eta <= t < etd, and transshipment waits)
 */
export function buildVoyageTrack(schedule, portsMap = {}) {
  const legs = Array.isArray(schedule?.legs) && schedule.legs.length
    ? schedule.legs
    : (schedule ? [schedule] : []);

  const timelineStops = [];
  const intervals = [];

  for (let legIdx = 0; legIdx < legs.length; legIdx += 1) {
    const leg = legs[legIdx];
    const previousLng = timelineStops.at(-1)?.coord?.[1];
    const legSeaPoints = alignSeaPath(Array.isArray(leg.sea_points) ? leg.sea_points : [], previousLng);
    let cursor = legSeaPoints[0]?.[1] ?? previousLng;
    const legSeaSegments = (Array.isArray(leg.sea_segments) ? leg.sea_segments : []).map(segment => {
      if (!Array.isArray(segment?.points) || segment.points.length < 2) return null;
      const points = alignSeaPath(segment.points, cursor);
      cursor = points.at(-1)[1];
      return points;
    });
    const vesselName = leg.vessel_name || leg.vessel || schedule?.vessel_name || schedule?.vessel || "";
    const voyageNumber = leg.voyage_number || leg.voyage || schedule?.voyage_number || schedule?.voyage || "";
    const rawCalls = Array.isArray(leg.port_calls) && leg.port_calls.length >= 2
      ? leg.port_calls
      : (Array.isArray(leg.portCalls) && leg.portCalls.length >= 2 ? leg.portCalls : null);

    // Build stop sequence for this leg
    let stops = rawCalls
      ? rawCalls.map((pc, idx, arr) => ({
          portCode: String(pc.portCode || pc.port_code || "").toUpperCase(),
          portName: pc.portNameCn || pc.portName || pc.port_name_cn || pc.portCode || "",
          etaMs: parseOfficialCalendarMs(pc.eta),
          etdMs: parseOfficialCalendarMs(pc.etd),
          eta: pc.eta || null,
          etd: pc.etd || null,
          isLegOrigin: idx === 0,
          isLegDest: idx === arr.length - 1,
          legIndex: legIdx,
          vesselName,
          voyageNumber
        }))
      : [
          {
            portCode: String(leg.origin || leg.from || schedule?.origin || "").toUpperCase(),
            portName: leg.origin_name_cn || leg.origin_name || leg.origin || leg.from || "",
            etaMs: NaN,
            etdMs: parseOfficialCalendarMs(leg.etd || leg.depart || schedule?.etd),
            eta: null,
            etd: leg.etd || leg.depart || schedule?.etd || null,
            isLegOrigin: true,
            isLegDest: false,
            legIndex: legIdx,
            vesselName,
            voyageNumber
          },
          {
            portCode: String(leg.destination || leg.to || schedule?.destination || "").toUpperCase(),
            portName: leg.destination_name_cn || leg.destination_name || leg.destination || leg.to || "",
            etaMs: parseOfficialCalendarMs(leg.eta || leg.arrive || schedule?.eta),
            etdMs: NaN,
            eta: leg.eta || leg.arrive || schedule?.eta || null,
            etd: null,
            isLegOrigin: false,
            isLegDest: true,
            legIndex: legIdx,
            vesselName,
            voyageNumber
          }
        ];

    // Attach coordinates to stops
    stops = stops.map((st, sIdx) => {
      const fallback = legSeaSegments[sIdx]?.[0] ?? legSeaSegments[sIdx - 1]?.at(-1) ??
        (sIdx === 0 ? legSeaPoints[0] : sIdx === stops.length - 1 ? legSeaPoints.at(-1) : null);
      const coord = getPortCoord(st.portCode, portsMap, fallback, legSeaPoints);
      return { ...st, coord };
    });

    // Transshipment dwell between previous leg destination and this leg origin
    if (legIdx > 0 && timelineStops.length > 0 && stops.length > 0) {
      const prevDest = timelineStops[timelineStops.length - 1];
      const currOrig = stops[0];
      const waitStart = Number.isFinite(prevDest.etaMs) ? prevDest.etaMs : prevDest.etdMs;
      const waitEnd = Number.isFinite(currOrig.etdMs) ? currOrig.etdMs : currOrig.etaMs;
      if (Number.isFinite(waitStart) && Number.isFinite(waitEnd) && waitEnd > waitStart) {
        intervals.push({
          kind: "in_port",
          isTransshipmentWait: true,
          legIndex: legIdx - 1,
          nextLegIndex: legIdx,
          startMs: waitStart,
          endMs: waitEnd,
          portCode: currOrig.portCode || prevDest.portCode,
          portName: currOrig.portName || prevDest.portName,
          coord: currOrig.coord || prevDest.coord,
          vesselName: currOrig.vesselName,
          voyageNumber: currOrig.voyageNumber,
          nextDepartureTime: currOrig.etd
        });
      }
    }

    // Build per-hop sailing & intermediate in-port dwell intervals within this leg
    const hopCount = Math.max(1, stops.length - 1);
    const legStartMs = Number.isFinite(stops[0]?.etdMs) ? stops[0].etdMs : stops[0]?.etaMs;
    const legEndMs = Number.isFinite(stops[stops.length - 1]?.etaMs)
      ? stops[stops.length - 1].etaMs
      : stops[stops.length - 1]?.etdMs;

    for (let sIdx = 0; sIdx < stops.length - 1; sIdx += 1) {
      const fromStop = stops[sIdx];
      const toStop = stops[sIdx + 1];

      // Intermediate dwell at fromStop if sIdx > 0 and eta <= etd
      if (sIdx > 0 && Number.isFinite(fromStop.etaMs) && Number.isFinite(fromStop.etdMs) && fromStop.etdMs > fromStop.etaMs) {
        intervals.push({
          kind: "in_port",
          isTransshipmentWait: false,
          legIndex: legIdx,
          startMs: fromStop.etaMs,
          endMs: fromStop.etdMs,
          portCode: fromStop.portCode,
          portName: fromStop.portName,
          coord: fromStop.coord,
          vesselName,
          voyageNumber,
          nextDepartureTime: fromStop.etd
        });
      }

      // Sailing hop fromStop -> toStop
      let depMs = Number.isFinite(fromStop.etdMs) ? fromStop.etdMs : fromStop.etaMs;
      let arrMs = Number.isFinite(toStop.etaMs) ? toStop.etaMs : toStop.etdMs;
      if (!Number.isFinite(depMs) && Number.isFinite(legStartMs) && Number.isFinite(legEndMs)) {
        depMs = legStartMs + ((legEndMs - legStartMs) * sIdx) / hopCount;
      }
      if (!Number.isFinite(arrMs) && Number.isFinite(legStartMs) && Number.isFinite(legEndMs)) {
        arrMs = legStartMs + ((legEndMs - legStartMs) * (sIdx + 1)) / hopCount;
      }

      // Match P8 sea_segments polyline for this specific hop if available
      let hopPoints = null;
      const segMatch = legSeaSegments[sIdx];
      if (segMatch) {
        hopPoints = segMatch;
      } else if (hopCount === 1 && legSeaPoints.length >= 2) {
        hopPoints = legSeaPoints;
      } else if (legSeaPoints.length >= 2) {
        // Slice legSeaPoints proportionally across stops
        const startIdx = Math.floor(((legSeaPoints.length - 1) * sIdx) / hopCount);
        const endIdx = Math.max(startIdx + 1, Math.ceil(((legSeaPoints.length - 1) * (sIdx + 1)) / hopCount));
        hopPoints = legSeaPoints.slice(startIdx, endIdx + 1);
      }

      if (Number.isFinite(depMs) && Number.isFinite(arrMs) && arrMs > depMs) {
        intervals.push({
          kind: "underway",
          legIndex: legIdx,
          startMs: depMs,
          endMs: arrMs,
          fromPortCode: fromStop.portCode,
          fromPortName: fromStop.portName,
          toPortCode: toStop.portCode,
          toPortName: toStop.portName,
          points: hopPoints || [],
          vesselName,
          voyageNumber
        });
      }
    }

    timelineStops.push(...stops);
  }

  const firstStop = timelineStops[0] || null;
  const lastStop = timelineStops.length ? timelineStops[timelineStops.length - 1] : null;
  const startMs = intervals.length
    ? intervals[0].startMs
    : (Number.isFinite(firstStop?.etdMs) ? firstStop.etdMs : parseOfficialCalendarMs(schedule?.etd));
  const endMs = intervals.length
    ? intervals[intervals.length - 1].endMs
    : (Number.isFinite(lastStop?.etaMs) ? lastStop.etaMs : parseOfficialCalendarMs(schedule?.eta));

  return {
    startMs,
    endMs,
    firstStop,
    lastStop,
    stops: timelineStops,
    intervals
  };
}

/**
 * Pure function: positionAt(voyageOrSchedule, timeInput, portsMap)
 * Returns { state, stateLabel, lat, lng, bearingDeg, progress, legIndex, currentPortCode,
 *           currentPortName, fromPortCode, toPortCode, vesselName, voyageNumber,
 *           isTransshipmentWait, disclaimer }
 */
export function positionAt(schedule, timeInput, portsMap = {}) {
  const track = schedule && Array.isArray(schedule.intervals) && "startMs" in schedule
    ? schedule
    : buildVoyageTrack(schedule, portsMap);

  const tMs = typeof timeInput === "number"
    ? timeInput
    : (timeInput instanceof Date ? currentWallClockAsCalendarMs(timeInput) : parseOfficialCalendarMs(timeInput));

  if (!Number.isFinite(tMs) || !Number.isFinite(track.startMs) || !Number.isFinite(track.endMs)) {
    const fallbackCoord = track.firstStop?.coord || null;
    return {
      state: "not_departed",
      stateLabel: VOYAGE_STATE_LABELS.not_departed,
      lat: fallbackCoord ? fallbackCoord[0] : null,
      lng: fallbackCoord ? fallbackCoord[1] : null,
      bearingDeg: 0,
      progress: 0,
      legIndex: 0,
      currentPortCode: track.firstStop?.portCode || null,
      currentPortName: track.firstStop?.portName || null,
      fromPortCode: track.firstStop?.portCode || null,
      toPortCode: track.lastStop?.portCode || null,
      vesselName: track.firstStop?.vesselName || "",
      voyageNumber: track.firstStop?.voyageNumber || "",
      isTransshipmentWait: false,
      disclaimer: VOYAGE_POSITION_DISCLAIMER
    };
  }

  const totalSpan = Math.max(1, track.endMs - track.startMs);
  const overallProgress = Math.max(0, Math.min(1, (tMs - track.startMs) / totalSpan));

  // 1. Not departed yet
  if (tMs < track.startMs) {
    const c = track.firstStop?.coord || track.intervals[0]?.points?.[0] || null;
    return {
      state: "not_departed",
      stateLabel: VOYAGE_STATE_LABELS.not_departed,
      lat: c ? c[0] : null,
      lng: c ? c[1] : null,
      bearingDeg: 0,
      progress: 0,
      legIndex: 0,
      currentPortCode: track.firstStop?.portCode || null,
      currentPortName: track.firstStop?.portName || null,
      fromPortCode: track.firstStop?.portCode || null,
      toPortCode: track.lastStop?.portCode || null,
      vesselName: track.firstStop?.vesselName || "",
      voyageNumber: track.firstStop?.voyageNumber || "",
      isTransshipmentWait: false,
      disclaimer: VOYAGE_POSITION_DISCLAIMER
    };
  }

  // 2. Arrived at destination
  if (tMs >= track.endMs) {
    const lastInterval = track.intervals[track.intervals.length - 1];
    const lastPts = lastInterval?.points;
    const c = track.lastStop?.coord || (lastPts?.length ? lastPts[lastPts.length - 1] : null);
    return {
      state: "arrived",
      stateLabel: VOYAGE_STATE_LABELS.arrived,
      lat: c ? c[0] : null,
      lng: c ? c[1] : null,
      bearingDeg: 0,
      progress: 1,
      legIndex: track.lastStop?.legIndex ?? 0,
      currentPortCode: track.lastStop?.portCode || null,
      currentPortName: track.lastStop?.portName || null,
      fromPortCode: track.firstStop?.portCode || null,
      toPortCode: track.lastStop?.portCode || null,
      vesselName: track.lastStop?.vesselName || "",
      voyageNumber: track.lastStop?.voyageNumber || "",
      isTransshipmentWait: false,
      disclaimer: VOYAGE_POSITION_DISCLAIMER
    };
  }

  // 3. Locate active interval: [startMs, endMs)
  for (const iv of track.intervals) {
    if (tMs >= iv.startMs && tMs < iv.endMs) {
      if (iv.kind === "in_port") {
        return {
          state: "in_port",
          stateLabel: iv.isTransshipmentWait ? "中转港候船" : VOYAGE_STATE_LABELS.in_port,
          lat: iv.coord ? iv.coord[0] : null,
          lng: iv.coord ? iv.coord[1] : null,
          bearingDeg: 0,
          progress: Number(overallProgress.toFixed(4)),
          legIndex: iv.legIndex,
          currentPortCode: iv.portCode,
          currentPortName: iv.portName,
          fromPortCode: iv.portCode,
          toPortCode: track.lastStop?.portCode || null,
          vesselName: iv.vesselName,
          voyageNumber: iv.voyageNumber,
          isTransshipmentWait: Boolean(iv.isTransshipmentWait),
          nextDepartureTime: iv.nextDepartureTime || null,
          disclaimer: VOYAGE_POSITION_DISCLAIMER
        };
      }

      // Underway sailing segment
      const localP = (tMs - iv.startMs) / Math.max(1, iv.endMs - iv.startMs);
      const interp = interpolatePolyline(iv.points, localP);
      return {
        state: "underway",
        stateLabel: VOYAGE_STATE_LABELS.underway,
        lat: interp ? interp.lat : null,
        lng: interp ? interp.lng : null,
        bearingDeg: interp ? interp.bearingDeg : 0,
        progress: Number(overallProgress.toFixed(4)),
        legIndex: iv.legIndex,
        currentPortCode: null,
        currentPortName: null,
        fromPortCode: iv.fromPortCode,
        fromPortName: iv.fromPortName,
        toPortCode: iv.toPortCode,
        toPortName: iv.toPortName,
        vesselName: iv.vesselName,
        voyageNumber: iv.voyageNumber,
        isTransshipmentWait: false,
        disclaimer: VOYAGE_POSITION_DISCLAIMER
      };
    }
  }

  // Fallback between tiny adjacent timestamp gap: stay at nearest preceding interval end
  const prevIv = [...track.intervals].reverse().find((iv) => tMs >= iv.endMs) || track.intervals[0];
  const fallbackCoord = prevIv?.coord || (prevIv?.points?.length ? prevIv.points[prevIv.points.length - 1] : track.firstStop?.coord);
  return {
    state: "in_port",
    stateLabel: VOYAGE_STATE_LABELS.in_port,
    lat: fallbackCoord ? fallbackCoord[0] : null,
    lng: fallbackCoord ? fallbackCoord[1] : null,
    bearingDeg: 0,
    progress: Number(overallProgress.toFixed(4)),
    legIndex: prevIv?.legIndex ?? 0,
    currentPortCode: prevIv?.toPortCode || prevIv?.portCode || null,
    currentPortName: prevIv?.toPortName || prevIv?.portName || null,
    fromPortCode: prevIv?.fromPortCode || null,
    toPortCode: prevIv?.toPortCode || null,
    vesselName: prevIv?.vesselName || "",
    voyageNumber: prevIv?.voyageNumber || "",
    isTransshipmentWait: false,
    disclaimer: VOYAGE_POSITION_DISCLAIMER
  };
}

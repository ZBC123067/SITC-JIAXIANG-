/* SITC JIAXIANG · Commercial Schedule Enrichment, Cutoff Filter, Optimal Plan Selector & Terminal Guard
 * Non-intrusive post-processing layer mounted in server/index.mjs — ZERO edits to protected P8/P9 modules.
 *
 * Capabilities:
 * 1. Official SITC ebusiness public endpoints:
 *      - POST /api/equery/voyageInfo/searchPlan   (direct schedules: serviceLineCode, polTerminalName, podTerminalName)
 *      - POST /api/equery/voyageInfo/searchTsPlan (official commercial transshipment plans with exact terminal chains)
 * 2. Booking cutoff filter:
 *      - When querying from today (default), filters out sailings departing today or already past (ETD <= today),
 *        matching real freight-forwarder operations (empty pickup + stuffing + customs + gate-in require >= 1 day).
 * 3. Optimal plan selector (1-2 plans max per 1st-leg sailing):
 *      - Prevents combinatorial explosion of duplicate 1st-leg sailings with dozens of 2nd-leg permutations.
 *      - Prioritizes official searchTsPlan > same-terminal transfer > 1-transfer > shortest transit > ideal wait.
 * 4. Terminal enrichment & cross-terminal transshipment detection:
 *      - Populates terminal_name / terminal_code on legs & portCalls via searchPlan/searchTsPlan + Vessel Movement cache.
 *      - Detects & flags when Leg N arrives at Terminal A while Leg N+1 departs from Terminal B at the same port.
 */

const EBUS_API_BASE = "https://ebusiness.sitcline.com/api";

// Official SITC ebusiness port-name quirks where UN/LOCODE English name differs from ebusiness query param
const EBUS_PORT_NAME_OVERRIDES = {
  MYKCH: "KUCHING, SARAWAK",
  MYBTU: "BINTULU",
  MYBKI: "KOTA KINABALU",
  MYPKG: "PORT KLANG",
  MYWSP: "PORT KLANG WEST",
  CNSHA: "SHANGHAI",
  CNSHK: "SHEKOU",
  CNNSA: "NANSHA",
  CNTXG: "XINGANG",
  CNTAO: "QINGDAO",
  CNNGB: "NINGBO",
  CNXMN: "XIAMEN",
  CNQZH: "QINZHOU",
  JPTYO: "TOKYO",
  JPOSA: "OSAKA",
  JPUKB: "KOBE",
  JPNGO: "NAGOYA",
  JPYOK: "YOKOHAMA",
  VNSGN: "HO CHI MINH",
  VNHPH: "HAIPHONG",
  KRPUS: "BUSAN",
  KRINC: "INCHON",
  SGSIN: "SINGAPORE",
  THLCH: "LAEM CHABANG",
  THBKK: "BANGKOK",
  IDJKT: "JAKARTA",
  IDSUB: "SURABAYA",
  PHMNS: "MANILA SOUTH",
  PHMNN: "MANILA NORTH"
};

function cleanStr(v) {
  const s = String(v ?? "").trim();
  return (!s || s === "-" || s === "—") ? "" : s;
}

function normVesselKey(vessel = "", voyage = "") {
  const v = String(vessel || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const voy = String(voyage || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return `${v}|${voy}`;
}

function normTerminalKey(code = "", name = "") {
  const c = cleanStr(code).toUpperCase().replace(/[^A-Z0-9]/g, "");
  const n = cleanStr(name).toUpperCase().replace(/[^A-Z0-9]/g, "");
  // Normalize common aliases inside same terminal
  if (n.includes("HIEPPHUOC") || c === "HPP") return "HPP";
  if (n.includes("CATLAI") || c === "CLI") return "CLI";
  if (n.includes("PHUOCAN") || c === "PAP") return "PAP";
  if (n.includes("SPITC") || c === "ITC") return "SPITC";
  if (n.includes("WGQ4") || n.includes("WAIGAOQIAO4") || c === "WG4") return "WGQ4";
  if (n.includes("WGQ5") || c === "WG5") return "WGQ5";
  if (n.includes("MAWAN") || c === "MWT") return "MWT";
  if (n.includes("SHEKOUCONTAINER") || c === "SCT") return "SCT";
  if (n.includes("CHIWAN") || c === "CCT") return "CCT";
  if (n.includes("OHI") || c === "OHI") return "OHI";
  if (n.includes("Y2") || c === "TY2") return "TY2";
  if (n.includes("SHINAGAWA")) return "SHINAGAWA";
  return c || n || "";
}

export function resolveEbusPortName(portCode, portsMap = {}) {
  const upper = String(portCode || "").trim().toUpperCase();
  if (EBUS_PORT_NAME_OVERRIDES[upper]) return EBUS_PORT_NAME_OVERRIDES[upper];
  const rec = portsMap[upper];
  if (rec?.port_name) return String(rec.port_name).trim().toUpperCase();
  return upper;
}

function parseIsoDatePart(raw) {
  const s = String(raw || "").trim().replace(/\//g, "-");
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : "";
}

function normalizeEbusDateTime(raw) {
  const s = String(raw || "").trim().replace(/\//g, "-");
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)) return s.replace(" ", "T").slice(0, 16) + ":00";
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return s.slice(0, 16) + ":00";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return s;
}

function parseCalendarMs(iso) {
  const s = String(iso || "").trim().replace(/\//g, "-").replace(" ", "T");
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!m) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0));
}

function splitVesselAndVoyage(raw = "") {
  const clean = String(raw || "").trim();
  const parts = clean.split(/\s+/);
  if (parts.length <= 1) return { vessel: clean, voyage: "" };
  const voyage = parts.pop();
  return { vessel: parts.join(" "), voyage };
}

/**
 * Filter out sailings that are already departed or depart today (booking cutoff rule).
 * Only applies when the user's requested dateFrom is today (or earlier) and includeCutoff !== true.
 */
export function applyBookingCutoffFilter(schedules = [], {
  todayIso = new Date().toISOString().slice(0, 10),
  dateFrom = todayIso,
  includeCutoff = false
} = {}) {
  const list = Array.isArray(schedules) ? schedules : [];
  if (includeCutoff) return { kept: list, filteredCount: 0, cutoffApplied: false };
  // Only enforce booking cutoff when querying from today/current window
  if (dateFrom && dateFrom > todayIso) {
    return { kept: list, filteredCount: 0, cutoffApplied: false };
  }
  const kept = [];
  let filteredCount = 0;
  for (const s of list) {
    const etdDate = parseIsoDatePart(s?.etd || s?.legs?.[0]?.depart);
    if (etdDate && etdDate <= todayIso) {
      filteredCount += 1;
      continue;
    }
    kept.push(s);
  }
  return { kept, filteredCount, cutoffApplied: true };
}

/**
 * Evaluate terminal continuity across all transshipment points of a schedule.
 * Flags cross-terminal transfers (e.g. Leg 1 arrives at HPP, Leg 2 departs from CLI in Ho Chi Minh).
 */
export function evaluateScheduleTerminals(schedule) {
  const legs = Array.isArray(schedule?.legs) ? schedule.legs : [];
  if (legs.length <= 1) {
    schedule.has_cross_terminal = false;
    schedule.cross_terminal_warnings = [];
    schedule.terminal_transfer_checks = [];
    return schedule;
  }

  const checks = [];
  const warnings = [];
  let hasCross = false;

  for (let i = 0; i < legs.length - 1; i += 1) {
    const legA = legs[i];
    const legB = legs[i + 1];
    const hubCode = String(legA.to || legB.from || "").toUpperCase();
    const arrCode = cleanStr(legA.to_terminal_code);
    const arrName = cleanStr(legA.to_terminal_name);
    const depCode = cleanStr(legB.from_terminal_code);
    const depName = cleanStr(legB.from_terminal_name);
    const kArr = normTerminalKey(arrCode, arrName);
    const kDep = normTerminalKey(depCode, depName);

    let status = "unknown";
    if (kArr && kDep) {
      status = kArr === kDep ? "same_terminal" : "cross_terminal";
    }
    const arrDisplay = arrName || arrCode || "";
    const depDisplay = depName || depCode || "";
    if (status === "cross_terminal") {
      hasCross = true;
      warnings.push(`${hubCode} 跨码头换船：一程靠 ${arrDisplay}，二程开 ${depDisplay}（需口岸确认拖车/驳船衔接）`);
    }
    checks.push({
      hub_port: hubCode,
      arrival_terminal_code: arrCode || null,
      arrival_terminal_name: arrName || null,
      departure_terminal_code: depCode || null,
      departure_terminal_name: depName || null,
      status
    });
  }

  schedule.has_cross_terminal = hasCross;
  schedule.cross_terminal_warnings = warnings;
  schedule.terminal_transfer_checks = checks;
  return schedule;
}

/**
 * Prune transshipment combinatorial explosion down to 1-2 optimal plans per 1st-leg sailing.
 * Mirrors SITC official commercial recommendation logic (weekly vessel => 4-5 clean plans per month).
 */
export function pruneToOptimalPlans({
  direct = [],
  transshipment1 = [],
  transshipment2 = [],
  maxPerFirstLeg = 2
} = {}) {
  // Deduplicate direct sailings by (vessel, etdDate) so turnaround voyage pairs (e.g. 2634S/2635N on same ship+day) show once
  const directSeen = new Set();
  const cleanDirect = [];
  for (const s of direct || []) {
    const leg0 = s?.legs?.[0] || {};
    const vOnly = String(leg0.vessel || s.vessel || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const key = `${vOnly}|${parseIsoDatePart(s.etd)}`;
    if (directSeen.has(key)) continue;
    directSeen.add(key);
    cleanDirect.push(s);
  }

  const allTs = [...(transshipment1 || []), ...(transshipment2 || [])];
  if (!allTs.length) {
    return { direct: cleanDirect, transshipment1: [], transshipment2: [], prunedCount: 0 };
  }

  // Group all transshipment candidates by 1st-leg vessel + ETD date (collapses turnaround S/N duplicates on same sailing)
  const groups = new Map();
  for (const s of allTs) {
    evaluateScheduleTerminals(s);
    const leg0 = s?.legs?.[0] || {};
    const vOnly = String(leg0.vessel || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const key = `${vOnly}|${parseIsoDatePart(leg0.depart || s.etd)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }

  const scoreCandidate = (s) => {
    let score = 0;
    if (s.official_ts_plan) score += 1200;
    const transfers = Number(s.transfers ?? Math.max(0, (s.legs?.length || 1) - 1));
    if (transfers === 1) score += 300;
    else if (transfers === 2) score -= 120;

    // Terminal continuity scoring
    const checks = s.terminal_transfer_checks || [];
    if (s.has_cross_terminal) score -= 350;
    else if (checks.some((c) => c.status === "same_terminal")) score += 260;

    // Transit days (shorter is much better)
    const days = Number(s.days ?? 30);
    score -= days * 18;

    // Wait hours (18h - 144h is healthy transshipment buffer)
    const waitH = Number(s.total_wait_hours ?? 48);
    if (waitH >= 18 && waitH <= 144) score += 50;
    else if (waitH > 192) score -= 90;
    else if (waitH < 12) score -= 60;

    return score;
  };

  const keptTs1 = [];
  const keptTs2 = [];
  let totalKept = 0;

  for (const candidates of groups.values()) {
    candidates.sort((a, b) => scoreCandidate(b) - scoreCandidate(a) || (a.days ?? 99) - (b.days ?? 99));

    const hasOfficial = candidates.some((c) => c.official_ts_plan);
    const has1Ts = candidates.some((c) => (c.transfers ?? 1) === 1);
    const pool = hasOfficial
      ? candidates.filter((c) => c.official_ts_plan)
      : (has1Ts ? candidates.filter((c) => (c.transfers ?? 1) === 1) : candidates);

    const chosen = [];
    const seenHubOrLeg2 = new Set();
    const bestDays = Number(pool[0]?.days ?? 99);

    for (const c of pool) {
      if (chosen.length >= maxPerFirstLeg) break;
      const hubsKey = (c.transshipment_ports || c.legs?.slice(0, -1).map((l) => l.to) || []).join("/");
      const leg1 = c.legs?.[1] || {};
      const leg2Key = `${hubsKey}|${normVesselKey(leg1.vessel, leg1.voyage)}`;
      if (seenHubOrLeg2.has(leg2Key)) continue;

      if (chosen.length >= 1) {
        const cDays = Number(c.days ?? 99);
        const sameHubAsFirst = hubsKey === (chosen[0].transshipment_ports || chosen[0].legs?.slice(0, -1).map((l) => l.to) || []).join("/");
        // Allow 2nd option ONLY if it is official, OR uses a different hub / within <= 2 days of best
        if (!c.official_ts_plan && sameHubAsFirst && cDays > bestDays + 1) continue;
        if (!c.official_ts_plan && cDays > bestDays + 3) continue;
      }

      seenHubOrLeg2.add(leg2Key);
      chosen.push(c);
    }

    for (const item of chosen) {
      totalKept += 1;
      if ((item.transfers ?? 1) <= 1) keptTs1.push(item);
      else keptTs2.push(item);
    }
  }

  // Sort final kept lists by ETD ascending; for identical ETD keep highest-scored (official / same-terminal) plan first!
  const sortFinal = (arr) => arr.sort((a, b) =>
    String(a.etd || "").localeCompare(String(b.etd || "")) ||
    (scoreCandidate(b) - scoreCandidate(a)) ||
    (Number(a.days ?? 99) - Number(b.days ?? 99))
  );

  return {
    direct: cleanDirect,
    transshipment1: sortFinal(keptTs1),
    transshipment2: sortFinal(keptTs2),
    prunedCount: Math.max(0, allTs.length - totalKept)
  };
}

/**
 * Create a cached SITC ebusiness official schedule/terminal enricher.
 */
export function createScheduleEnricher({ ebusClient = null, fetchImpl = fetch } = {}) {
  const planCache = new Map();
  const tsPlanCache = new Map();
  const vesselTermCache = new Map();

  async function fetchEbusJson(pathStr, params, timeoutMs = 4500) {
    const qs = new URLSearchParams(params);
    const url = `${EBUS_API_BASE}${pathStr}?${qs.toString()}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetchImpl(url, {
        method: "POST",
        redirect: "error",
        headers: {
          Accept: "application/json",
          Referer: "https://ebusiness.sitcline.com/"
        },
        signal: ctrl.signal
      });
      if (!resp.ok) return null;
      const json = await resp.json().catch(() => null);
      return json?.data?.list || null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function getOfficialDirectPlans(originCode, destCode, dateFrom, dateTo, portsMap) {
    const pol = resolveEbusPortName(originCode, portsMap);
    const pod = resolveEbusPortName(destCode, portsMap);
    const key = `${pol}|${pod}|${dateFrom}|${dateTo}`;
    const hit = planCache.get(key);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.list;
    const list = await fetchEbusJson("/equery/voyageInfo/searchPlan", {
      pol,
      pod,
      datefrom: dateFrom,
      dateto: dateTo,
      type: "false"
    });
    const safeList = Array.isArray(list) ? list : [];
    if (planCache.size > 300) planCache.clear();
    planCache.set(key, { at: Date.now(), list: safeList });
    return safeList;
  }

  async function getOfficialTsPlans(originCode, destCode, dateFrom, dateTo, portsMap) {
    const pol = resolveEbusPortName(originCode, portsMap);
    const pod = resolveEbusPortName(destCode, portsMap);
    const key = `${pol}|${pod}|${dateFrom}|${dateTo}`;
    const hit = tsPlanCache.get(key);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.list;
    const list = await fetchEbusJson("/equery/voyageInfo/searchTsPlan", {
      pol,
      pod,
      datefrom: dateFrom,
      dateto: dateTo,
      type: "false"
    });
    const safeList = Array.isArray(list) ? list : [];
    if (tsPlanCache.size > 300) tsPlanCache.clear();
    tsPlanCache.set(key, { at: Date.now(), list: safeList });
    return safeList;
  }

  async function getVesselTerminalMap(vesselName) {
    const vKey = String(vesselName || "").trim().toUpperCase();
    if (!vKey || !ebusClient || typeof ebusClient.getVesselMovement !== "function") return null;
    const hit = vesselTermCache.get(vKey);
    if (hit && Date.now() - hit.at < 30 * 60_000) return hit.map;
    try {
      const mv = await Promise.race([
        ebusClient.getVesselMovement({ vesselName: vKey }),
        new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 3500))
      ]);
      const map = new Map();
      for (const c of mv?.calls || []) {
        const portCode = String(c.portCode || "").toUpperCase();
        const term = cleanStr(c.terminalCode);
        if (!portCode || !term) continue;
        const voy = String(c.voyageNo || "").toUpperCase();
        // Store both voyage-specific and port-level fallback
        for (const subVoy of voy.split(/[:/]/)) {
          const cleanVoy = subVoy.trim();
          if (cleanVoy) map.set(`${portCode}|${cleanVoy}`, term);
        }
        if (!map.has(portCode)) map.set(portCode, term);
      }
      if (vesselTermCache.size > 120) vesselTermCache.clear();
      vesselTermCache.set(vKey, { at: Date.now(), map });
      return map;
    } catch {
      return null;
    }
  }

  function convertOfficialTsItemToSchedule(item, originCode, destCode) {
    const ports = String(item.port || "").split("->").map((s) => s.trim().toUpperCase()).filter(Boolean);
    const vessels = String(item.vesselVoyageLeg || "").split("->").map((s) => s.trim()).filter(Boolean);
    const lines = String(item.serviceLineCode || "").split("->").map((s) => s.trim()).filter(Boolean);
    const times = String(item.etdEta || "").split("->").map((s) => normalizeEbusDateTime(s)).filter(Boolean);
    const termCodes = String(item.terminalCode || "").split("->").map((s) => cleanStr(s));
    const termNames = String(item.terminalName || "").split("->").map((s) => cleanStr(s));

    if (ports.length !== vessels.length + 1 || vessels.length < 2 || vessels.length > 3 ||
        ports[0] !== originCode || ports.at(-1) !== destCode || times.length !== vessels.length * 2) return null;

    const legs = [];
    for (let i = 0; i < vessels.length; i += 1) {
      const from = ports[i] || originCode;
      const to = ports[i + 1] || destCode;
      const { vessel, voyage } = splitVesselAndVoyage(vessels[i]);
      const depart = times[i * 2] || "";
      const arrive = times[i * 2 + 1] || "";
      const fromTermCode = termCodes[i * 2] || "";
      const toTermCode = termCodes[i * 2 + 1] || "";
      const fromTermName = termNames[i * 2] || "";
      const toTermName = termNames[i * 2 + 1] || "";
      legs.push({
        vessel,
        voyage,
        service_line_code: lines[i] || "",
        from,
        to,
        depart,
        arrive,
        from_terminal_code: fromTermCode,
        from_terminal_name: fromTermName,
        to_terminal_code: toTermCode,
        to_terminal_name: toTermName,
        portCalls: [
          { portCode: from, etd: depart, terminal_code: fromTermCode, terminal_name: fromTermName },
          { portCode: to, eta: arrive, terminal_code: toTermCode, terminal_name: toTermName }
        ]
      });
    }

    const etd = legs[0]?.depart || "";
    const eta = legs[legs.length - 1]?.arrive || "";
    const transfers = Math.max(0, legs.length - 1);
    const hubs = ports.slice(1, -1);
    let totalWaitHours = 0;
    for (let i = 0; i < legs.length - 1; i += 1) {
      const aMs = parseCalendarMs(legs[i].arrive);
      const dMs = parseCalendarMs(legs[i + 1].depart);
      if (Number.isFinite(aMs) && Number.isFinite(dMs) && dMs > aMs) {
        totalWaitHours += Math.round((dMs - aMs) / 3_600_000);
      }
    }
    const days = Number.isFinite(Number(item.underway)) ? Number(item.underway) : null;

    const sched = {
      id: `ebus_ts:${originCode}:${destCode}:${legs.map((l) => `${l.vessel}_${l.voyage}`).join("_")}:${parseIsoDatePart(etd)}`,
      origin: originCode,
      destination: destCode,
      etd,
      eta,
      days,
      transfers,
      via: hubs[0] || null,
      transshipment_ports: hubs,
      total_wait_hours: totalWaitHours,
      service_line_codes: lines,
      official_ts_plan: true,
      evidence_level: "OFFICIAL_EBUS_TS_PLAN",
      // Commercial port pairs alone do not prove the complete rotation.
      map_full_route_allowed: false,
      legs
    };
    return evaluateScheduleTerminals(sched);
  }

  /**
   * Apply official enrichment + cutoff filter + optimal plan selection onto a schedules response payload.
   * When fastMode=true, runs purely in-memory (0 network waits) using any cached official metadata + pruning + cutoff!
   */
  async function enrichAndOptimizeSchedules(payload, {
    originCode,
    destCode,
    dateFrom,
    dateTo,
    todayIso = new Date().toISOString().slice(0, 10),
    portsMap = {},
    seaRouter = null,
    fastMode = false,
    includeCutoff = false
  } = {}) {
    const out = {
      ...payload,
      direct: Array.isArray(payload.direct) ? payload.direct.map((s) => ({ ...s, legs: (s.legs || []).map((l) => ({ ...l })) })) : [],
      transshipment1: Array.isArray(payload.transshipment1) ? payload.transshipment1.map((s) => ({ ...s, legs: (s.legs || []).map((l) => ({ ...l })) })) : [],
      transshipment2: Array.isArray(payload.transshipment2) ? payload.transshipment2.map((s) => ({ ...s, legs: (s.legs || []).map((l) => ({ ...l })) })) : []
    };

    const directLookup = new Map();
    let officialTsSchedules = [];

    if (!fastMode && originCode && destCode) {
      const [officialDirect, officialTs] = await Promise.all([
        getOfficialDirectPlans(originCode, destCode, dateFrom, dateTo, portsMap),
        getOfficialTsPlans(originCode, destCode, dateFrom, dateTo, portsMap)
      ]);

      for (const row of officialDirect) {
        const voyFull = `${cleanStr(row.voyageNo)}${cleanStr(row.voyageLeg)}`;
        const key = normVesselKey(row.vesselName, voyFull);
        directLookup.set(key, row);
        // Also index by vessel + port pair for slight voyage suffix variations
        directLookup.set(`${String(row.vesselName || "").toUpperCase().replace(/[^A-Z0-9]/g, "")}|${originCode}|${destCode}`, row);
      }

      for (const item of officialTs) {
        const converted = convertOfficialTsItemToSchedule(item, originCode, destCode);
        if (converted) officialTsSchedules.push(converted);
      }

      // Enrich sea geometry for official TS plans if seaRouter provided
      if (officialTsSchedules.length && seaRouter && typeof seaRouter.enrichSchedulesResult === "function") {
        const enrichedTs = seaRouter.enrichSchedulesResult({
          direct: [],
          transshipment1: officialTsSchedules.filter((s) => s.transfers === 1),
          transshipment2: officialTsSchedules.filter((s) => s.transfers >= 2),
          transshipment: officialTsSchedules
        }, portsMap);
        officialTsSchedules = [...(enrichedTs.transshipment1 || []), ...(enrichedTs.transshipment2 || [])];
      }

      // Attach official direct metadata (serviceLineCode + terminals) onto direct schedules
      for (const s of out.direct) {
        for (const leg of s.legs || []) {
          const hit = directLookup.get(normVesselKey(leg.vessel, leg.voyage))
            || directLookup.get(`${String(leg.vessel || "").toUpperCase().replace(/[^A-Z0-9]/g, "")}|${leg.from}|${leg.to}`);
          if (hit) {
            if (hit.serviceLineCode) leg.service_line_code = cleanStr(hit.serviceLineCode);
            if (hit.polTerminalCode) leg.from_terminal_code = cleanStr(hit.polTerminalCode);
            if (hit.polTerminalName) leg.from_terminal_name = cleanStr(hit.polTerminalNameCn || hit.polTerminalName);
            if (hit.podTerminalCode) leg.to_terminal_code = cleanStr(hit.podTerminalCode);
            if (hit.podTerminalName) leg.to_terminal_name = cleanStr(hit.podTerminalNameCn || hit.podTerminalName);
          }
        }
        s.service_line_codes = (s.legs || []).map((l) => l.service_line_code).filter(Boolean);
      }

      // Merge official TS plans: match existing V21 plans to preserve full intermediate stops + attach serviceLineCode & terminals!
      for (const off of officialTsSchedules) {
        const offSig = (off.legs || []).map((l) => normVesselKey(l.vessel, l.voyage)).join(">");
        const bucket = off.transfers <= 1 ? out.transshipment1 : out.transshipment2;
        const existing = bucket.find((cand) =>
          (cand.legs || []).map((l) => normVesselKey(l.vessel, l.voyage)).join(">") === offSig
        );
        if (existing) {
          existing.official_ts_plan = true;
          existing.service_line_codes = off.service_line_codes;
          (existing.legs || []).forEach((leg, i) => {
            const oLeg = off.legs?.[i];
            if (!oLeg) return;
            if (oLeg.service_line_code) leg.service_line_code = oLeg.service_line_code;
            if (oLeg.from_terminal_code) leg.from_terminal_code = oLeg.from_terminal_code;
            if (oLeg.from_terminal_name) leg.from_terminal_name = oLeg.from_terminal_name;
            if (oLeg.to_terminal_code) leg.to_terminal_code = oLeg.to_terminal_code;
            if (oLeg.to_terminal_name) leg.to_terminal_name = oLeg.to_terminal_name;
          });
          evaluateScheduleTerminals(existing);
        } else {
          bucket.push(off);
        }
      }
    }

    // Step 1: Booking cutoff filter (exclude today/past ETD when querying from today)
    const fDirect = applyBookingCutoffFilter(out.direct, { todayIso, dateFrom, includeCutoff });
    const fTs1 = applyBookingCutoffFilter(out.transshipment1, { todayIso, dateFrom, includeCutoff });
    const fTs2 = applyBookingCutoffFilter(out.transshipment2, { todayIso, dateFrom, includeCutoff });
    const cutoffFilteredCount = fDirect.filteredCount + fTs1.filteredCount + fTs2.filteredCount;

    // Step 2: Optimal plan pruning (1-2 plans max per 1st-leg sailing)
    const pruned = pruneToOptimalPlans({
      direct: fDirect.kept,
      transshipment1: fTs1.kept,
      transshipment2: fTs2.kept,
      maxPerFirstLeg: 2
    });

    // Step 3 (live mode): Enrich remaining top kept legs with missing serviceLineCode & portCall terminal_names
    const finalSchedules = [...pruned.direct, ...pruned.transshipment1, ...pruned.transshipment2];
    if (!fastMode && finalSchedules.length) {
      // 3a. Fetch per-leg searchPlan for missing service_line_code (max 4 unique leg port-pairs, cached)
      const missingPairs = new Map();
      for (const s of finalSchedules.slice(0, 8)) {
        for (const leg of s.legs || []) {
          if (!leg.service_line_code && leg.from && leg.to) {
            const pKey = `${leg.from}|${leg.to}`;
            if (!missingPairs.has(pKey) && missingPairs.size < 4) {
              missingPairs.set(pKey, { from: leg.from, to: leg.to });
            }
          }
        }
      }
      if (missingPairs.size > 0) {
        const pairEntries = [...missingPairs.values()];
        const pairPlans = await Promise.all(
          pairEntries.map((p) => getOfficialDirectPlans(p.from, p.to, dateFrom, dateTo, portsMap))
        );
        const legLookup = new Map();
        pairEntries.forEach((p, idx) => {
          for (const row of pairPlans[idx] || []) {
            const voyFull = `${cleanStr(row.voyageNo)}${cleanStr(row.voyageLeg)}`;
            legLookup.set(`${normVesselKey(row.vesselName, voyFull)}|${p.from}|${p.to}`, row);
            legLookup.set(`${String(row.vesselName || "").toUpperCase().replace(/[^A-Z0-9]/g, "")}|${p.from}|${p.to}`, row);
          }
        });
        for (const s of finalSchedules) {
          for (const leg of s.legs || []) {
            const hit = legLookup.get(`${normVesselKey(leg.vessel, leg.voyage)}|${leg.from}|${leg.to}`)
              || legLookup.get(`${String(leg.vessel || "").toUpperCase().replace(/[^A-Z0-9]/g, "")}|${leg.from}|${leg.to}`);
            if (hit) {
              if (!leg.service_line_code && hit.serviceLineCode) leg.service_line_code = cleanStr(hit.serviceLineCode);
              if (!leg.from_terminal_code && hit.polTerminalCode) leg.from_terminal_code = cleanStr(hit.polTerminalCode);
              if (!leg.from_terminal_name && (hit.polTerminalNameCn || hit.polTerminalName)) {
                leg.from_terminal_name = cleanStr(hit.polTerminalNameCn || hit.polTerminalName);
              }
              if (!leg.to_terminal_code && hit.podTerminalCode) leg.to_terminal_code = cleanStr(hit.podTerminalCode);
              if (!leg.to_terminal_name && (hit.podTerminalNameCn || hit.podTerminalName)) {
                leg.to_terminal_name = cleanStr(hit.podTerminalNameCn || hit.podTerminalName);
              }
            }
          }
          s.service_line_codes = (s.legs || []).map((l) => l.service_line_code).filter(Boolean);
        }
      }

      // 3b. Fill intermediate portCall terminal names via cached Vessel Movement (max 4 unique vessels)
      const uniqueVessels = [];
      const seenV = new Set();
      for (const s of finalSchedules.slice(0, 6)) {
        for (const leg of s.legs || []) {
          const v = String(leg.vessel || "").trim().toUpperCase();
          if (v && !seenV.has(v) && uniqueVessels.length < 4) {
            seenV.add(v);
            uniqueVessels.push(v);
          }
        }
      }
      if (uniqueVessels.length) {
        const termMaps = await Promise.all(uniqueVessels.map((v) => getVesselTerminalMap(v)));
        const vesselToMap = new Map();
        uniqueVessels.forEach((v, idx) => {
          if (termMaps[idx]) vesselToMap.set(v, termMaps[idx]);
        });
        for (const s of finalSchedules) {
          for (const leg of s.legs || []) {
            const vMap = vesselToMap.get(String(leg.vessel || "").trim().toUpperCase());
            if (!vMap) continue;
            const voy = String(leg.voyage || "").toUpperCase();
            const findTerm = (pCode) => vMap.get(`${pCode}|${voy}`) || vMap.get(pCode) || "";
            if (!leg.from_terminal_name) leg.from_terminal_name = findTerm(String(leg.from || "").toUpperCase());
            if (!leg.to_terminal_name) leg.to_terminal_name = findTerm(String(leg.to || "").toUpperCase());
            for (const pc of leg.portCalls || leg.port_calls || []) {
              const pCode = String(pc.portCode || pc.port_code || "").toUpperCase();
              if (!pc.terminal_name && pCode) {
                const tm = findTerm(pCode);
                if (tm) pc.terminal_name = tm;
              }
            }
          }
          evaluateScheduleTerminals(s);
        }
      }
    }

    // Re-evaluate terminal checks on all final schedules & attach terminal names to portCalls endpoints
    for (const s of finalSchedules) {
      for (const leg of s.legs || []) {
        const pcs = leg.portCalls || leg.port_calls || [];
        for (const pc of pcs) {
          const code = String(pc.portCode || pc.port_code || "").toUpperCase();
          if (code === String(leg.from || "").toUpperCase() && !pc.terminal_name && leg.from_terminal_name) {
            pc.terminal_name = leg.from_terminal_name;
            pc.terminal_code = leg.from_terminal_code || "";
          }
          if (code === String(leg.to || "").toUpperCase() && !pc.terminal_name && leg.to_terminal_name) {
            pc.terminal_name = leg.to_terminal_name;
            pc.terminal_code = leg.to_terminal_code || "";
          }
        }
      }
      evaluateScheduleTerminals(s);
    }

    out.direct = pruned.direct;
    out.transshipment1 = pruned.transshipment1;
    out.transshipment2 = pruned.transshipment2;
    out.transshipment = [...pruned.transshipment1, ...pruned.transshipment2];
    out.auto_tier = out.direct.length
      ? "direct"
      : (out.transshipment1.length ? "transshipment1" : (out.transshipment2.length ? "transshipment2" : "none"));
    out.optimization = {
      booking_cutoff_applied: fDirect.cutoffApplied,
      cutoff_filtered_count: cutoffFilteredCount,
      pruned_redundant_plans: pruned.prunedCount,
      official_ts_plans_found: officialTsSchedules.length
    };
    return out;
  }

  return {
    enrichAndOptimizeSchedules,
    getOfficialDirectPlans,
    getOfficialTsPlans
  };
}

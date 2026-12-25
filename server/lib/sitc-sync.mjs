import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { chinaDay } from "./china-day.mjs";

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

// Official schedule timestamps are parsed deterministically as offsetless calendar tuples (Y, M, D, H, M, S)
// without UTC offset assumptions, timezone conversion, or OS process.env.TZ / DST dependence.
function isValidCalendarDate(year, month, day, hour = 0, minute = 0, second = 0) {
  if (![year, month, day, hour, minute, second].every(Number.isInteger)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

export function hasCalendarTimePrecision(value) {
  if (Array.isArray(value)) return value.length >= 5;
  if (typeof value !== "string") return false;
  const s = value.trim();
  if (!s) return false;
  return /(?:[T ]\d{1,2}:\d{2}|^\d{4},\d{1,2},\d{1,2},\d{1,2},\d{1,2})/.test(s);
}

/**
 * Deterministic calendar timestamp key independent of OS process.env.TZ and DST.
 * Computes pure linear calendar coordinates via Date.UTC(Y, M-1, D, hh, mm, ss) without attaching
 * any assumed UTC offset or converting across timezones.
 */
export function parseSitcTimestampMs(value) {
  if (!value || typeof value !== "string") return null;
  const s = value.trim();
  if (!s) return null;

  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (dateOnly) {
    const [, y, m, d] = dateOnly.map(Number);
    if (!isValidCalendarDate(y, m, d)) return null;
    return Date.UTC(y, m - 1, d, 0, 0, 0);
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
    return Date.UTC(y, m - 1, d, hh, mm, ss);
  }

  const explicitIso = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/.exec(s);
  if (explicitIso) {
    const y = Number(explicitIso[1]);
    const m = Number(explicitIso[2]);
    const d = Number(explicitIso[3]);
    if (!isValidCalendarDate(y, m, d)) return null;
    const ms = Date.parse(s);
    return Number.isFinite(ms) ? ms : null;
  }

  return null;
}

function isoDateOffset(days) {
  return chinaDay(Date.now() + days * 86_400_000);
}

export function normalizeDateTime(val) {
  if (val === null || val === undefined || val === "") return null;
  const pad = (n) => String(n).padStart(2, "0");
  if (Array.isArray(val) && val.length >= 3) {
    const nums = val.map((x) => Math.trunc(Number(x)));
    const [y, m, d] = nums;
    if (val.length === 3) {
      if (!isValidCalendarDate(y, m, d)) return null;
      return `${String(y).padStart(4, "0")}-${pad(m)}-${pad(d)}`;
    }
    const hh = nums[3] ?? 0;
    const mm = nums[4] ?? 0;
    const ss = nums[5] ?? 0;
    if (!isValidCalendarDate(y, m, d, hh, mm, ss)) return null;
    return `${String(y).padStart(4, "0")}-${pad(m)}-${pad(d)}T${pad(hh)}:${pad(mm)}:${pad(ss)}`;
  }
  const s = String(val).trim();
  const commaMatch = /^(\d{4}),(\d{1,2}),(\d{1,2})(?:,(\d{1,2}),(\d{1,2})(?:,(\d{1,2}))?)?$/.exec(s);
  if (commaMatch) {
    const y = Number(commaMatch[1]);
    const m = Number(commaMatch[2]);
    const d = Number(commaMatch[3]);
    if (commaMatch[4] === undefined) {
      if (!isValidCalendarDate(y, m, d)) return null;
      return `${y}-${pad(m)}-${pad(d)}`;
    }
    const hh = Number(commaMatch[4] || "0");
    const mm = Number(commaMatch[5] || "0");
    const ss = Number(commaMatch[6] || "0");
    if (!isValidCalendarDate(y, m, d, hh, mm, ss)) return null;
    return `${y}-${pad(m)}-${pad(d)}T${pad(hh)}:${pad(mm)}:${pad(ss)}`;
  }
  const slashNorm = s.replace(/\//g, "-").replace(" ", "T");
  const spaceTimeMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:T(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(slashNorm);
  if (spaceTimeMatch) {
    const y = Number(spaceTimeMatch[1]);
    const m = Number(spaceTimeMatch[2]);
    const d = Number(spaceTimeMatch[3]);
    if (spaceTimeMatch[4] === undefined) {
      if (!isValidCalendarDate(y, m, d)) return null;
      return `${y}-${pad(m)}-${pad(d)}`;
    }
    const hh = Number(spaceTimeMatch[4]);
    const mm = Number(spaceTimeMatch[5]);
    const ss = Number(spaceTimeMatch[6] || "0");
    if (!isValidCalendarDate(y, m, d, hh, mm, ss)) return null;
    return `${y}-${pad(m)}-${pad(d)}T${pad(hh)}:${pad(mm)}:${pad(ss)}`;
  }
  return s;
}

function preserveRawTimestampString(val) {
  if (val === null || val === undefined || val === "") return null;
  if (Array.isArray(val)) return val.join(",");
  return String(val).trim() || null;
}

function isMidnightTimestamp(ts) {
  return typeof ts === "string" && /T00:00:00(?:\.0+)?$/.test(ts.trim());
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
      etd_raw: row.etd_raw ?? preserveRawTimestampString(row.etd),
      eta_raw: row.eta_raw ?? preserveRawTimestampString(row.eta),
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

function scoreCandidateChain(chain, verifiedPortCodes = null) {
  let ebusHits = 0;
  let itemNoInversions = 0;
  let sameItemNoCollisions = 0;
  let countryTransitions = 0;
  for (let i = 0; i < chain.length; i += 1) {
    if (verifiedPortCodes && verifiedPortCodes.has(chain[i].call.portCode)) {
      ebusHits += 1;
    }
    if (i > 0) {
      if (chain[i].call.itemNo < chain[i - 1].call.itemNo) itemNoInversions += 1;
      else if (chain[i].call.itemNo === chain[i - 1].call.itemNo) sameItemNoCollisions += 1;
      const prevCc = String(chain[i - 1].call.portCode || "").slice(0, 2);
      const curCc = String(chain[i].call.portCode || "").slice(0, 2);
      if (prevCc && curCc && prevCc !== curCc) countryTransitions += 1;
    }
  }
  return {
    ebusHits,
    length: chain.length,
    itemNoAnomalies: itemNoInversions + sameItemNoCollisions,
    countryTransitions
  };
}

function compareEvidenceScores(a, b) {
  if (a.ebusHits !== b.ebusHits) return b.ebusHits - a.ebusHits;
  if (a.length !== b.length) return b.length - a.length;
  if (a.itemNoAnomalies !== b.itemNoAnomalies) return a.itemNoAnomalies - b.itemNoAnomalies;
  return a.countryTransitions - b.countryTransitions;
}

function enumerateMaximalNonOverlappingChains(nodes) {
  const n = nodes.length;
  if (!n) return [];
  const canFollow = (u, v) => u.depMs === null || v.arrMs === null || v.arrMs >= u.depMs;
  const hasPrev = new Array(n).fill(false);
  const nextEdges = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      if (canFollow(nodes[i], nodes[j])) {
        nextEdges[i].push(j);
        hasPrev[j] = true;
      }
    }
  }
  const results = [];
  const cap = 64;
  const dfs = (idx, path) => {
    if (results.length >= cap) return;
    if (!nextEdges[idx].length) {
      results.push([...path]);
      return;
    }
    for (const nxt of nextEdges[idx]) {
      path.push(nodes[nxt]);
      dfs(nxt, path);
      path.pop();
    }
  };
  for (let i = 0; i < n && results.length < cap; i += 1) {
    if (!hasPrev[i]) dfs(i, [nodes[i]]);
  }
  return results;
}

/**
 * Evidence-separated voyage branch resolution (fixes P9-R1 false drops & speed heuristic bias).
 * Layer 1 (Chronological consistency): if timestamps have ZERO overlaps, keep ALL ports even if itemNo is slightly out of order
 *         (prevents false deletion of SITC QINGDAO|2632S VNDAD and SITC XIN|2628S KRPUS).
 * Layer 2 (When real timestamp overlaps exist): decompose into maximal non-overlapping chains scored strictly by separated
 *         evidence (official ebusiness Vessel Movement matches -> chain coverage -> itemNo continuity; ZERO speed heuristic).
 *         Tied/ambiguous conflicting stops are explicitly retained as AMBIGUOUS candidates rather than silently dropped.
 */
export function splitVoyagePortCallBranches(rawPorts = [], options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const verifiedPortCodes = opts.verifiedPortCodes instanceof Set ? opts.verifiedPortCodes : null;

  const normalized = normalizePortCalls(rawPorts);
  if (normalized.length <= 1) {
    const calls = normalized;
    return {
      branches: calls.length ? [calls] : [],
      branch_details: calls.length ? [{
        calls,
        confidence: "CONFIRMED",
        branch_status: "SINGLE_STOP",
        itemno_reordered: false,
        ambiguity_reason: null,
        conflict_candidates: []
      }] : [],
      hadConflict: false,
      conflictStatus: "NONE"
    };
  }

  const chronological = normalized.map((c, idx) => ({
    call: c,
    idx,
    arrMs: parseSitcTimestampMs(c.eta || c.etd),
    depMs: parseSitcTimestampMs(c.etd || c.eta)
  })).sort((a, b) => {
    const ta = a.arrMs ?? a.depMs ?? Infinity;
    const tb = b.arrMs ?? b.depMs ?? Infinity;
    if (ta !== tb) return ta - tb;
    if (a.call.itemNo !== b.call.itemNo) return a.call.itemNo - b.call.itemNo;
    return a.idx - b.idx;
  });

  let hasTimeOverlap = false;
  let itemNoInversions = 0;
  for (let k = 1; k < chronological.length; k += 1) {
    const prev = chronological[k - 1];
    const cur = chronological[k];
    if (cur.call.itemNo < prev.call.itemNo) itemNoInversions += 1;
    if (prev.depMs !== null && cur.arrMs !== null && cur.arrMs < prev.depMs) {
      hasTimeOverlap = true;
    }
  }

  if (!hasTimeOverlap) {
    const calls = chronological.map((x) => x.call);
    return {
      branches: [calls],
      branch_details: [{
        calls,
        confidence: "CONFIRMED",
        branch_status: itemNoInversions > 0 ? "VERIFIED_CHRONOLOGICAL" : "CLEAN",
        itemno_reordered: itemNoInversions > 0,
        ambiguity_reason: null,
        conflict_candidates: []
      }],
      hadConflict: false,
      conflictStatus: "NONE"
    };
  }

  // Real chronological overlap exists -> score non-overlapping chains via separate evidence layers (zero speed metric)
  const candidates = enumerateMaximalNonOverlappingChains(chronological).map((chain) => ({
    chain,
    score: scoreCandidateChain(chain, verifiedPortCodes)
  }));
  candidates.sort((a, b) => compareEvidenceScores(a.score, b.score));

  const best = candidates[0];
  const bestScore = best.score;
  const bestCalls = best.chain.map((x) => x.call);
  const pickedIndices = new Set(best.chain.map((x) => x.idx));
  const tiedTopChains = candidates.filter((cand, idx) =>
    idx > 0 &&
    cand.score.ebusHits === bestScore.ebusHits &&
    cand.score.length === bestScore.length &&
    cand.score.itemNoAnomalies === bestScore.itemNoAnomalies &&
    cand.score.countryTransitions === bestScore.countryTransitions &&
    cand.chain.some((x) => !pickedIndices.has(x.idx))
  );

  const remainingNodes = chronological.filter((x) => !pickedIndices.has(x.idx));
  const secondaryChains = [];
  if (tiedTopChains.length > 0) {
    const altChain = tiedTopChains[0].chain;
    secondaryChains.push({
      calls: altChain.map((x) => x.call),
      reason: "Tied overlapping V21 candidate branch (no EBUS disambiguation available)"
    });
    for (const x of altChain) pickedIndices.add(x.idx);
  }

  let tailNodes = chronological.filter((x) => !pickedIndices.has(x.idx));
  while (tailNodes.length) {
    const subCands = enumerateMaximalNonOverlappingChains(tailNodes).map((chain) => ({
      chain,
      score: scoreCandidateChain(chain, verifiedPortCodes)
    }));
    subCands.sort((a, b) => compareEvidenceScores(a.score, b.score));
    const pick = subCands[0]?.chain || [tailNodes[0]];
    const pickSet = new Set(pick.map((x) => x.idx));
    if (pick.length === 1) {
      const singletonIdx = pick[0].idx;
      const altThroughSingleton = candidates.find((cand, idx) =>
        idx > 0 && cand.chain.some((x) => x.idx === singletonIdx) && cand.chain.length >= 2
      );
      if (altThroughSingleton) {
        secondaryChains.push({
          calls: altThroughSingleton.chain.map((x) => x.call),
          reason: `Overlapping alternative candidate containing ${pick[0].call.itemNo}:${pick[0].call.portCode} (unverified conflict)`
        });
        tailNodes = tailNodes.filter((x) => !pickSet.has(x.idx));
        continue;
      }
    }
    secondaryChains.push({
      calls: pick.map((x) => x.call),
      reason: "Separate overlapping V21 port-call sub-sequence"
    });
    tailNodes = tailNodes.filter((x) => !pickSet.has(x.idx));
  }

  const conflictCandidates = remainingNodes.map((x) => ({
    itemNo: x.call.itemNo,
    portCode: x.call.portCode,
    portName: x.call.portName,
    eta: x.call.eta,
    etd: x.call.etd,
    ebus_verified: Boolean(verifiedPortCodes && verifiedPortCodes.has(x.call.portCode)),
    reason: verifiedPortCodes && !verifiedPortCodes.has(x.call.portCode)
      ? "timestamp_overlap_not_in_ebus"
      : "timestamp_overlap_with_primary_chain"
  }));

  const overlappingConflictIndices = new Set();
  for (let i = 0; i < best.chain.length; i += 1) {
    const b = best.chain[i];
    const bStart = b.arrMs ?? b.depMs;
    const bEnd = b.depMs ?? b.arrMs ?? bStart;
    for (const r of remainingNodes) {
      const rStart = r.arrMs ?? r.depMs;
      const rEnd = r.depMs ?? r.arrMs ?? rStart;
      const sameItem = b.call.itemNo === r.call.itemNo;
      const overlapsTime = bStart !== null && rStart !== null && rStart < (bEnd ?? bStart) && (bStart < (rEnd ?? rStart));
      if (sameItem || overlapsTime) overlappingConflictIndices.add(i);
    }
  }
  const conflictZoneStops = bestCalls.filter((_, i) => overlappingConflictIndices.has(i));
  const lastVerifiedIdxInBest = verifiedPortCodes
    ? bestCalls.reduce((acc, c, i) => (verifiedPortCodes.has(c.portCode) ? i : acc), -1)
    : -1;
  const ebusUnverifiedStops = verifiedPortCodes
    ? bestCalls.filter((c) => !verifiedPortCodes.has(c.portCode)).map((c) => c.portCode)
    : [];
  // Detect an intermediate hole (port missing from EBUS even though later stops on the same chain exist in EBUS)
  const internalEbusHoles = verifiedPortCodes
    ? bestCalls.filter((c, i) => i <= lastVerifiedIdxInBest && !verifiedPortCodes.has(c.portCode)).map((c) => c.portCode)
    : [];

  const noConflictCandidateInEbus = conflictCandidates.length > 0 && conflictCandidates.every((c) => !c.ebus_verified);
  const conflictZoneVerified = Boolean(
    verifiedPortCodes &&
    noConflictCandidateInEbus &&
    conflictZoneStops.length > 0 &&
    conflictZoneStops.every((c) => verifiedPortCodes.has(c.portCode))
  );
  const fullEbusVerified = Boolean(conflictZoneVerified && internalEbusHoles.length === 0);
  const partialEbusEvidence = Boolean(conflictZoneVerified && internalEbusHoles.length > 0);
  const isAmbiguous = !fullEbusVerified;
  const ambiguityReason = partialEbusEvidence
    ? `Partial EBUS evidence: conflict zone confirmed, but intermediate stop(s) [${internalEbusHoles.join(", ")}] lack direct EBUS confirmation`
    : isAmbiguous
      ? `Timestamp overlap conflict across ${conflictCandidates.map((c) => `${c.itemNo}:${c.portCode}`).join(", ")}${verifiedPortCodes ? " (conflict-zone ports unconfirmed or present in EBUS alternatives)" : " (EBUS verification unavailable)"}`
      : null;

  const branchStatus = fullEbusVerified
    ? "EBUS_VERIFIED"
    : partialEbusEvidence
      ? "EBUS_PARTIAL"
      : "AMBIGUOUS";

  const branchDetails = [
    {
      calls: bestCalls,
      confidence: isAmbiguous ? "AMBIGUOUS" : "CONFIRMED",
      branch_status: branchStatus,
      itemno_reordered: false,
      ambiguity_reason: ambiguityReason,
      conflict_candidates: conflictCandidates,
      ebus_unverified_stops: ebusUnverifiedStops
    }
  ];
  const branches = [bestCalls];

  for (const sec of secondaryChains) {
    if (conflictZoneVerified && sec.calls.every((c) => (c.portCode && !verifiedPortCodes.has(c.portCode)) || bestCalls.some((b) => b.itemNo === c.itemNo && b.portCode === c.portCode))) {
      const onlyUnverifiedDelta = sec.calls.some((c) => !verifiedPortCodes.has(c.portCode) && remainingNodes.some((r) => r.call.itemNo === c.itemNo && r.call.portCode === c.portCode));
      if (onlyUnverifiedDelta) continue;
    }
    if (sec.calls.length >= 2 || tiedTopChains.length > 0) {
      branches.push(sec.calls);
      branchDetails.push({
        calls: sec.calls,
        confidence: "AMBIGUOUS",
        branch_status: "AMBIGUOUS",
        itemno_reordered: false,
        ambiguity_reason: sec.reason,
        conflict_candidates: conflictCandidates,
        ebus_unverified_stops: []
      });
    }
  }

  return {
    branches,
    branch_details: branchDetails,
    hadConflict: true,
    conflictStatus: fullEbusVerified ? "EBUS_DISAMBIGUATED" : (partialEbusEvidence ? "EBUS_PARTIAL" : "AMBIGUOUS")
  };
}

const VERIFIED_SITC_CARRIERS = new Set(["SITC", "SITC CONTAINER LINES"]);

export function classifyVoyageCarrier(voyage) {
  const rawCarrier = String(voyage?.carrierName ?? voyage?.carrier_name ?? "").trim();
  const upper = rawCarrier.toUpperCase();
  if (!upper || upper === "-" || upper === "UNKNOWN") {
    return { isSitcOperated: false, status: "UNVERIFIED_CARRIER", carrierName: null };
  }
  if (VERIFIED_SITC_CARRIERS.has(upper)) {
    return { isSitcOperated: true, status: "VERIFIED_SITC", carrierName: rawCarrier };
  }
  return { isSitcOperated: false, status: "THIRD_PARTY_CARRIER", carrierName: rawCarrier };
}

export function isSitcOperatedVoyage(voyage) {
  return classifyVoyageCarrier(voyage).isSitcOperated;
}

function hasRawChronologicalOverlap(rawCalls = []) {
  const normalized = normalizePortCalls(rawCalls);
  if (normalized.length <= 1) return false;
  const chronological = normalized.map((c, idx) => ({
    call: c,
    idx,
    arrMs: parseSitcTimestampMs(c.eta || c.etd),
    depMs: parseSitcTimestampMs(c.etd || c.eta)
  })).sort((a, b) => {
    const ta = a.arrMs ?? a.depMs ?? Infinity;
    const tb = b.arrMs ?? b.depMs ?? Infinity;
    if (ta !== tb) return ta - tb;
    if (a.call.itemNo !== b.call.itemNo) return a.call.itemNo - b.call.itemNo;
    return a.idx - b.idx;
  });
  for (let k = 1; k < chronological.length; k += 1) {
    const prev = chronological[k - 1];
    const cur = chronological[k];
    if (prev.depMs !== null && cur.arrMs !== null && cur.arrMs < prev.depMs) {
      return true;
    }
  }
  return false;
}

function extractEbusVerifiedPortsForVoyage(mv, voyageNumber) {
  // Never treat stale fallback cache (stale_on_error after 429/timeout) as real-time EBUS verification
  if (!mv || mv.ok === false || mv.stale_on_error) return null;
  const calls = Array.isArray(mv.calls) ? mv.calls : [];
  if (!calls.length) return null;
  const targetVoy = String(voyageNumber || "").trim().toUpperCase();
  const hasVoyTags = calls.some((c) => c?.voyageNo && String(c.voyageNo).trim());
  const relevant = hasVoyTags && targetVoy
    ? calls.filter((c) => {
        const rawVoy = String(c.voyageNo || "").trim().toUpperCase();
        if (!rawVoy) return false;
        if (rawVoy === targetVoy) return true;
        // Official EBUS turnaround voyage format joins adjacent voyages with ':' (e.g. "2619N:2620S")
        return rawVoy.split(/[:/,\s]+/).includes(targetVoy);
      })
    : calls;
  const codes = new Set(relevant.map((c) => String(c.portCode || "").trim().toUpperCase()).filter(Boolean));
  return codes.size ? codes : null;
}

function extractEbusRotationCallsForVoyage(mv, voyageNumber, coords = {}, snapPorts = null) {
  if (!mv || mv.ok === false || mv.stale_on_error) return [];
  const calls = Array.isArray(mv.calls) ? mv.calls : [];
  if (!calls.length) return [];
  const targetVoy = String(voyageNumber || "").trim().toUpperCase();
  const hasVoyTags = calls.some((c) => c?.voyageNo && String(c.voyageNo).trim());
  const relevant = hasVoyTags && targetVoy
    ? calls.filter((c) => {
        const rawVoy = String(c.voyageNo || "").trim().toUpperCase();
        if (!rawVoy) return false;
        if (rawVoy === targetVoy) return true;
        return rawVoy.split(/[:/,\s]+/).includes(targetVoy);
      })
    : calls;

  return relevant
    .map((c, idx) => {
      const portCode = String(c?.portCode || "").trim().toUpperCase();
      if (!portCode) return null;
      const rawArr = c?.arrivalResolved?.time || c?.eta || c?.departureResolved?.time || c?.etd || null;
      const rawDep = c?.departureResolved?.time || c?.etd || c?.arrivalResolved?.time || c?.eta || null;
      const eta = normalizeDateTime(rawArr);
      const etd = normalizeDateTime(rawDep);
      if (!eta && !etd) return null;
      const reg = coords?.[portCode] || null;
      const sp = snapPorts?.[portCode] || null;
      return {
        itemNo: Number.isFinite(Number(c?.itemNo)) ? Number(c.itemNo) : idx + 1,
        portCode,
        portName: sp?.port_name || reg?.port_name || c?.portName || portCode,
        portNameCn: sp?.port_name_cn || reg?.port_name_cn || c?.portNameCn || c?.portName || portCode,
        countryCode: sp?.country_code || reg?.country_code || portCode.slice(0, 2),
        region: sp?.region || reg?.region || REGION_BY_COUNTRY[portCode.slice(0, 2)] || "OTHER",
        eta: eta || etd,
        etd: etd || eta,
        eta_raw: rawArr ? String(rawArr) : (eta || etd),
        etd_raw: rawDep ? String(rawDep) : (etd || eta),
        ata: c?.ata ? normalizeDateTime(c.ata) : null,
        atd: c?.atd ? normalizeDateTime(c.atd) : null,
        source_evidence: "ebus_vessel_movement"
      };
    })
    .filter(Boolean);
}

function sleepMs(ms) {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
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

function materializeVoyageEntries(rawEntries, { verifiedPortsByBaseId = new Map(), syncWarnings = null, coords = {}, snapPorts = null } = {}) {
  const materialized = [];
  let branchSplitCount = 0;

  for (const entry of rawEntries) {
    const verifiedPortCodes = verifiedPortsByBaseId.get(entry.baseId) || null;
    const splitRes = splitVoyagePortCallBranches(entry.rawCalls, { verifiedPortCodes });
    if (splitRes.hadConflict) branchSplitCount += 1;

    splitRes.branches.forEach((rawBranchCalls, branchIdx) => {
      const detail = splitRes.branch_details[branchIdx] || {
        confidence: "CONFIRMED",
        branch_status: "CLEAN",
        itemno_reordered: false,
        ambiguity_reason: null,
        conflict_candidates: [],
        ebus_unverified_stops: []
      };

      if (branchIdx > 0 && rawBranchCalls.length < 2) {
        if (splitRes.conflictStatus === "EBUS_DISAMBIGUATED" || splitRes.conflictStatus === "EBUS_PARTIAL") {
          syncWarnings?.push(`split_conflict_resolved_by_ebus(${entry.baseId}:${rawBranchCalls[0]?.portCode || "?"})`);
          return;
        }
      }

      const branchCalls = rawBranchCalls.map((pc) => {
        const reg = coords[pc.portCode] || null;
        const snapPort = snapPorts?.[pc.portCode] || null;
        return {
          ...pc,
          portName: snapPort?.port_name || reg?.port_name || pc.portName || pc.portCode,
          portNameCn: pc.portNameCn || snapPort?.port_name_cn || reg?.port_name_cn || pc.portName || pc.portCode,
          countryCode: pc.countryCode || snapPort?.country_code || reg?.country_code || pc.portCode.slice(0, 2),
          region: pc.region || snapPort?.region || reg?.region || "OTHER"
        };
      });

      const voyageId = branchIdx === 0 ? entry.baseId : `${entry.baseId}#B${branchIdx + 1}`;
      const isSingleStop = branchCalls.length < 2;
      const rotationEvidence = isSingleStop
        ? "single_stop_incomplete"
        : (entry.rotation_evidence || "full_rotation");
      const isQueryPairOnly = rotationEvidence === "query_pair_only";
      const missingEbusIntermediates = Array.isArray(entry.ebus_missing_stops) && entry.ebus_missing_stops.length > 0;

      let finalConfidence = detail.confidence;
      let finalBranchStatus = detail.branch_status;
      let finalAmbiguityReason = detail.ambiguity_reason || null;
      let evidenceLevel = "FULL_ROTATION_VERIFIED";
      let fullRotationVerified = false;
      let mapFullRouteAllowed = false;

      if (isSingleStop) {
        finalConfidence = "AMBIGUOUS";
        evidenceLevel = "INCOMPLETE_SINGLE_STOP";
        fullRotationVerified = false;
        mapFullRouteAllowed = false;
      } else if (isQueryPairOnly) {
        finalConfidence = "AMBIGUOUS";
        finalBranchStatus = entry.ebus_missing_intermediate ? "EBUS_PARTIAL" : "QUERY_PAIR_ONLY";
        finalAmbiguityReason = entry.query_pair_downgrade_reason
          || detail.ambiguity_reason
          || "仅命中查询港对(portId)片段记录，尚未取得整船完整挂靠港序或分支核验，不能视为完整航次";
        evidenceLevel = "QUERY_PAIR_EVIDENCE_ONLY";
        fullRotationVerified = false;
        mapFullRouteAllowed = false;
      } else if (missingEbusIntermediates || entry.ebus_missing_intermediate) {
        finalConfidence = "AMBIGUOUS";
        finalBranchStatus = "EBUS_PARTIAL";
        finalAmbiguityReason = entry.query_pair_downgrade_reason
          || detail.ambiguity_reason
          || `EBUS missing intermediate confirmation for stop(s): ${(entry.ebus_missing_stops || []).join(", ") || "unknown"}`;
        evidenceLevel = "EBUS_PARTIAL";
        fullRotationVerified = false;
        mapFullRouteAllowed = true;
      } else if (detail.confidence === "AMBIGUOUS") {
        evidenceLevel = detail.branch_status === "EBUS_PARTIAL" ? "EBUS_PARTIAL" : "AMBIGUOUS_CONFLICT";
        fullRotationVerified = false;
        mapFullRouteAllowed = true;
      } else {
        evidenceLevel = entry.ebus_rotation_recovered
          ? "EBUS_FULL_ROTATION_RECOVERED"
          : (detail.branch_status === "EBUS_VERIFIED" ? "EBUS_VERIFIED" : "FULL_ROTATION_VERIFIED");
        fullRotationVerified = true;
        mapFullRouteAllowed = true;
      }

      const completeness = isSingleStop
        ? (detail.confidence === "AMBIGUOUS" ? "ambiguous_conflict_candidate" : "single_stop_unpaired")
        : isQueryPairOnly
          ? "query_pair_only"
          : (finalBranchStatus === "EBUS_VERIFIED"
            ? "branch_split_ebus_verified"
            : finalBranchStatus === "EBUS_PARTIAL"
              ? "branch_split_ebus_partial"
              : finalBranchStatus === "AMBIGUOUS"
                ? "branch_conflict_ambiguous"
                : finalBranchStatus === "VERIFIED_CHRONOLOGICAL"
                  ? "complete_itemno_reordered"
                  : "complete");

      const combinedUnverifiedStops = [...new Set([
        ...(detail.ebus_unverified_stops || []),
        ...(entry.ebus_missing_stops || [])
      ])];

      const payload = {
        voyage_id: voyageId,
        vessel_key: entry.vessel_key,
        vessel_code: entry.vessel_code,
        vessel_name: entry.vessel_name,
        voyage_number: entry.voyage_number,
        carrier_name: entry.carrier_name,
        carrier_status: "VERIFIED_SITC",
        is_sitc_operated: true,
        etd: branchCalls[0]?.etd || entry.fallbackEtd,
        eta: branchCalls[branchCalls.length - 1]?.eta || entry.fallbackEta,
        port_calls: branchCalls,
        incomplete_rotation: isSingleStop,
        incomplete_evidence: Boolean(isSingleStop || isQueryPairOnly),
        from_port_query: Boolean(entry.from_port_query),
        rotation_evidence: rotationEvidence,
        full_rotation_verified: fullRotationVerified,
        evidence_level: evidenceLevel,
        map_full_route_allowed: mapFullRouteAllowed,
        ebus_recovery_status: entry.ebus_recovery_status || null,
        completeness,
        branch_split: splitRes.hadConflict,
        branch_confidence: finalConfidence,
        branch_status: finalBranchStatus,
        itemno_reordered: Boolean(detail.itemno_reordered),
        ambiguity_reason: finalAmbiguityReason,
        conflict_candidates: detail.conflict_candidates || [],
        ebus_unverified_stops: combinedUnverifiedStops,
        verified_port_codes: verifiedPortCodes ? [...verifiedPortCodes] : [],
        status: "planned",
        actual_events_available: false,
        realtime_position_available: false,
        source: entry.source || "sitc_ilog_voyages"
      };
      payload.raw_hash = hashObject({
        etd: payload.etd,
        eta: payload.eta,
        port_calls: branchCalls
      });
      materialized.push(payload);
    });
  }

  return { materialized, branchSplitCount };
}

function createExcludedCarrierTracker() {
  const seenKeys = new Set();
  const byPort = new Map();
  const byPair = new Map();
  let unverifiedCount = 0;
  let thirdPartyCount = 0;

  const ensureBucket = (map, k) => {
    let b = map.get(k);
    if (!b) {
      b = { unverified: 0, third_party: 0, carriers: new Set() };
      map.set(k, b);
    }
    return b;
  };

  return {
    record(item, fallbackShipName = "", hubHint = "") {
      const carrierCheck = classifyVoyageCarrier(item);
      if (carrierCheck.isSitcOperated) return carrierCheck;
      const sName = String(item?.shipName || fallbackShipName || "").trim().toUpperCase();
      const vNo = String(item?.voyNo || "").trim().toUpperCase();
      const cLabel = carrierCheck.carrierName || "UNVERIFIED";
      const key = `${sName || "UNKNOWN_SHIP"}|${vNo || "?"}|${carrierCheck.status}|${cLabel}`;
      if (seenKeys.has(key)) return carrierCheck;
      seenKeys.add(key);

      if (carrierCheck.status === "UNVERIFIED_CARRIER") unverifiedCount += 1;
      else thirdPartyCount += 1;

      const rawPorts = Array.isArray(item?.ports || item?.port_calls) ? (item.ports || item.port_calls) : [];
      const codes = [...new Set(
        rawPorts.map((p) => String(p?.portId || p?.portCode || "").trim().toUpperCase()).filter(Boolean)
      )];
      if (!codes.length && hubHint) codes.push(String(hubHint).trim().toUpperCase());

      for (const pc of codes) {
        const b = ensureBucket(byPort, pc);
        if (carrierCheck.status === "UNVERIFIED_CARRIER") b.unverified += 1;
        else b.third_party += 1;
        if (b.carriers.size < 8) b.carriers.add(cLabel);
      }

      if (codes.length >= 2) {
        const ordered = normalizePortCalls(rawPorts);
        const pairSeen = new Set();
        for (let i = 0; i < ordered.length - 1; i += 1) {
          for (let j = i + 1; j < ordered.length; j += 1) {
            const pA = ordered[i].portCode;
            const pB = ordered[j].portCode;
            if (!pA || !pB || pA === pB) continue;
            const pk = `${pA}>${pB}`;
            if (pairSeen.has(pk)) continue;
            pairSeen.add(pk);
            const pb = ensureBucket(byPair, pk);
            if (carrierCheck.status === "UNVERIFIED_CARRIER") pb.unverified += 1;
            else pb.third_party += 1;
            if (pb.carriers.size < 8) pb.carriers.add(cLabel);
          }
        }
      }
      return carrierCheck;
    },
    exportData() {
      const serializeMap = (map) => Object.fromEntries(
        [...map.entries()].map(([k, v]) => [k, { unverified: v.unverified, third_party: v.third_party, carriers: [...v.carriers] }])
      );
      return {
        unverified_total: unverifiedCount,
        third_party_total: thirdPartyCount,
        by_port: serializeMap(byPort),
        by_pair: serializeMap(byPair)
      };
    }
  };
}

export function createSitcSyncService({
  client,
  ebusinessClient = null,
  ebusPaceMs = Number(process.env.SITC_EBUS_PACE_MS ?? 1200),
  coordFilePath = path.resolve(process.cwd(), "server/data/port-coordinates.json"),
  cacheDir = path.resolve(process.cwd(), "server/.cache"),
  staleAfterMs = Number(process.env.SITC_STALE_AFTER_MS || 60 * 60 * 1000),
  pastDays = Number(process.env.SITC_VOYAGE_PAST_DAYS || 21),
  futureDays = Number(process.env.SITC_VOYAGE_FUTURE_DAYS || 56),
  maxShipsPerSync = Number(process.env.SITC_MAX_SHIPS_PER_SYNC || 80),
  extendedBudgetMax = Number(process.env.SITC_EXTENDED_BUDGET_MAX || 18),
  maxRecoveryBatch = Number(process.env.SITC_MAX_RECOVERY_BATCH || 12)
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

      const unverifiedCarrierKeys = new Set();
      const thirdPartyRejectedKeys = new Set();
      const excludedTracker = createExcludedCarrierTracker();
      const checkAndRecordCarrier = (item, fallbackShipName = "", hubHint = "") => {
        const carrierCheck = excludedTracker.record(item, fallbackShipName, hubHint);
        if (carrierCheck.isSitcOperated) return carrierCheck;
        const sName = String(item?.shipName || fallbackShipName || "").trim().toUpperCase();
        const vNo = String(item?.voyNo || "").trim().toUpperCase();
        const key = `${sName || "UNKNOWN_SHIP"}|${vNo || "?"}`;
        if (carrierCheck.status === "UNVERIFIED_CARRIER") {
          unverifiedCarrierKeys.add(key);
        } else {
          thirdPartyRejectedKeys.add(key);
        }
        return carrierCheck;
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
            const carrierCheck = checkAndRecordCarrier(item, "", hub);
            if (!carrierCheck.isSitcOperated) continue;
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

      const accumulateVoyageItem = (item, fallbackShipName = "") => {
        const voyNo = String(item.voyNo || "").trim();
        const vShipName = String(item.shipName || fallbackShipName).trim();
        if (!voyNo || !vShipName) return;
        const carrierCheck = checkAndRecordCarrier(item, fallbackShipName);
        if (!carrierCheck.isSitcOperated) return;
        const rawBaseKey = `${vShipName.toUpperCase()}|${voyNo.toUpperCase()}`;

        const prev = rawVoyageAccum.get(rawBaseKey);
        const mergedCalls = mergePortCalls(prev?.rawCalls || [], item.ports || []);
        if (!mergedCalls.length) return;

        rawVoyageAccum.set(rawBaseKey, {
          baseId: rawBaseKey,
          vessel_key: vShipName.toUpperCase(),
          vessel_code: item.shipCode ? String(item.shipCode).trim() : (prev?.vessel_code || null),
          vessel_name: vShipName,
          voyage_number: voyNo,
          carrier_name: carrierCheck.carrierName || prev?.carrier_name,
          fallbackEtd: normalizeDateTime(item.etd) || prev?.fallbackEtd || null,
          fallbackEta: normalizeDateTime(item.eta) || prev?.fallbackEta || null,
          rawCalls: mergedCalls,
          rotation_evidence: "full_rotation",
          source: "sitc_ilog_voyages"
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

      // 3c. Query official EBUS Vessel Movement ONLY for voyages with real chronological overlaps (up to 12 vessels), then materialize
      const verifiedPortsByBaseId = new Map();
      const conflictedEntries = [...rawVoyageAccum.values()].filter((e) => hasRawChronologicalOverlap(e.rawCalls));
      if (conflictedEntries.length && ebusinessClient && typeof ebusinessClient.getVesselMovement === "function") {
        const conflictedShipNames = [...new Set(conflictedEntries.map((e) => e.vessel_name))].slice(0, 12);
        const mvByShipKey = new Map();
        for (let idx = 0; idx < conflictedShipNames.length; idx += 1) {
          const sName = conflictedShipNames[idx];
          if (idx > 0 && ebusPaceMs > 0) await sleepMs(ebusPaceMs);
          try {
            const mv = await ebusinessClient.getVesselMovement({ vesselName: sName, allowStaleOnError: false });
            if (mv?.stale_on_error) {
              syncWarnings.push(`ebus_disambig_stale_rejected(${sName})`);
              continue;
            }
            mvByShipKey.set(sName.toUpperCase(), mv);
          } catch (err) {
            syncWarnings.push(`ebus_disambig(${sName}): ${err?.message || "unavailable"}`);
          }
        }
        for (const entry of conflictedEntries) {
          const mv = mvByShipKey.get(entry.vessel_key);
          const vPorts = extractEbusVerifiedPortsForVoyage(mv, entry.voyage_number);
          if (vPorts) verifiedPortsByBaseId.set(entry.baseId, vPorts);
        }
      }

      if (unverifiedCarrierKeys.size > 0) {
        syncWarnings.push(`unverified_carrier_excluded(${unverifiedCarrierKeys.size})`);
      }

      const voyageMap = new Map();
      const discoveredPortCodes = new Set();
      const { materialized, branchSplitCount } = materializeVoyageEntries([...rawVoyageAccum.values()], {
        verifiedPortsByBaseId,
        syncWarnings,
        coords
      });
      for (const payload of materialized) {
        for (const pc of payload.port_calls) discoveredPortCodes.add(pc.portCode);
        voyageMap.set(payload.voyage_id, payload);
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
          discovered_ships_total: shipPriority.size,
          voyages_total: voyages.length,
          single_stop_voyages: voyages.filter((v) => v.incomplete_rotation).length,
          branch_split_voyages: branchSplitCount,
          ebus_disambiguated_voyages: voyages.filter((v) => v.branch_status === "EBUS_VERIFIED").length,
          ebus_partial_voyages: voyages.filter((v) => v.branch_status === "EBUS_PARTIAL").length,
          ambiguous_branch_voyages: voyages.filter((v) => v.branch_confidence === "AMBIGUOUS").length,
          itemno_reordered_voyages: voyages.filter((v) => v.itemno_reordered).length,
          unverified_carrier_voyages: unverifiedCarrierKeys.size,
          third_party_rejected_voyages: thirdPartyRejectedKeys.size,
          changed_voyages: changedCount,
          missing_prev_voyages: cancelledCount
        },
        coverage: {
          partial_fleet: shipPriority.size > vessels.length,
          discovered_ships_total: shipPriority.size,
          synced_ships_total: vessels.length,
          coverage_ratio: shipPriority.size > 0 ? Math.round((vessels.length / shipPriority.size) * 1000) / 1000 : 1
        },
        excluded_carriers: excludedTracker.exportData(),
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

  function evaluateIntermediateTiming(calls, i, j) {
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

  function evaluateTransferGap({ arrivingLeg, departingLeg, minWaitH, maxWaitH }) {
    const gapHours = roundHours((departingLeg.depMs - arrivingLeg.arrMs) / 3_600_000);
    const hasExactTime = hasCalendarTimePrecision(arrivingLeg.arrive) && hasCalendarTimePrecision(departingLeg.depart);
    if (!hasExactTime && minWaitH > 0 && gapHours >= 0 && gapHours < 24) {
      return { ok: false, impreciseDateOnly: true, gapHours };
    }
    return { ok: gapHours >= minWaitH && gapHours <= maxWaitH, impreciseDateOnly: false, gapHours };
  }

  function annotateScheduleMetadata(legs) {
    const reasons = [];
    let isAmbiguous = false;
    let isQueryPairOnly = false;
    let hasEbusPartial = false;
    let allFullRotationVerified = legs.length > 0;
    let mapFullRouteAllowed = legs.length > 0;
    let hasDateOnlyPrecision = false;

    for (const l of legs) {
      if (l.rotation_evidence === "query_pair_only" || l.evidence_level === "QUERY_PAIR_EVIDENCE_ONLY") {
        isQueryPairOnly = true;
        isAmbiguous = true;
      }
      if (l.branch_confidence === "AMBIGUOUS") isAmbiguous = true;
      if (l.branch_status === "EBUS_PARTIAL" || l.evidence_level === "EBUS_PARTIAL") hasEbusPartial = true;
      if (l.full_rotation_verified === false) allFullRotationVerified = false;
      if (l.map_full_route_allowed === false) mapFullRouteAllowed = false;
      if (l.ambiguity_reason && !reasons.includes(l.ambiguity_reason)) reasons.push(l.ambiguity_reason);
      if (!hasCalendarTimePrecision(l.depart) || !hasCalendarTimePrecision(l.arrive)) {
        hasDateOnlyPrecision = true;
      }
    }

    let evidenceLevel = "FULL_ROTATION_VERIFIED";
    if (isQueryPairOnly) {
      evidenceLevel = "QUERY_PAIR_EVIDENCE_ONLY";
      allFullRotationVerified = false;
      mapFullRouteAllowed = false;
    } else if (hasEbusPartial) {
      evidenceLevel = "EBUS_PARTIAL";
      allFullRotationVerified = false;
    } else if (isAmbiguous) {
      evidenceLevel = "AMBIGUOUS";
      allFullRotationVerified = false;
    } else if (legs.some((l) => l.evidence_level === "EBUS_FULL_ROTATION_RECOVERED")) {
      evidenceLevel = "EBUS_FULL_ROTATION_RECOVERED";
    } else if (legs.some((l) => l.evidence_level === "EBUS_VERIFIED")) {
      evidenceLevel = "EBUS_VERIFIED";
    }

    return {
      schedule_confidence: isAmbiguous ? "AMBIGUOUS" : "CONFIRMED",
      evidence_level: evidenceLevel,
      full_rotation_verified: Boolean(allFullRotationVerified && !isAmbiguous && !isQueryPairOnly),
      map_full_route_allowed: Boolean(mapFullRouteAllowed && !isQueryPairOnly),
      ambiguity_reason: reasons.length ? reasons.join("; ") : null,
      time_semantics: {
        tz_known: false,
        timezone_conversion_disabled: true,
        raw_calendar_preserved: true,
        has_date_only_precision: hasDateOnlyPrecision,
        time_basis: "SITC official published schedule time; timezone conversion disabled; raw calendar time preserved."
      }
    };
  }

  function summarizeCarrierFilterForRoute(snap, orig, dest, inSnapRejected) {
    const pairBucket = snap?.excluded_carriers?.by_pair?.[`${orig}>${dest}`] || null;
    const origBucket = snap?.excluded_carriers?.by_port?.[orig] || null;
    const destBucket = snap?.excluded_carriers?.by_port?.[dest] || null;

    const unverifiedCount = inSnapRejected.unverified + (pairBucket?.unverified || 0) + (origBucket?.unverified || 0) + (destBucket?.unverified || 0);
    const thirdPartyCount = inSnapRejected.thirdParty + (pairBucket?.third_party || 0) + (origBucket?.third_party || 0) + (destBucket?.third_party || 0);
    const carriers = new Set([
      ...inSnapRejected.carriers,
      ...(pairBucket?.carriers || []),
      ...(origBucket?.carriers || []),
      ...(destBucket?.carriers || [])
    ]);

    return {
      excluded_total: unverifiedCount + thirdPartyCount,
      excluded_unverified_count: unverifiedCount,
      excluded_third_party_count: thirdPartyCount,
      direct_pair_excluded: (pairBucket?.unverified || 0) + (pairBucket?.third_party || 0) + inSnapRejected.directPair,
      origin_port_excluded: (origBucket?.unverified || 0) + (origBucket?.third_party || 0),
      destination_port_excluded: (destBucket?.unverified || 0) + (destBucket?.third_party || 0),
      excluded_carriers_sample: [...carriers].slice(0, 8)
    };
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
      tz_semantics_known: false,
      time_basis: "SITC official published schedule time; timezone conversion disabled; raw calendar time preserved.",
      note: `直达优先 · 按开船时间(ETD)排序 · 最多显示 ${resultLimit} 条近期船期（中转衔接 ${minWaitH}h–${maxWaitH}h，按官网原始日历时间计算）`
    };

    const emptyCarrierFilter = {
      excluded_total: 0,
      excluded_unverified_count: 0,
      excluded_third_party_count: 0,
      direct_pair_excluded: 0,
      origin_port_excluded: 0,
      destination_port_excluded: 0,
      excluded_carriers_sample: [],
      hidden_by_carrier_filter_only: false
    };

    const emptyResponse = {
      direct: [],
      transshipment1: [],
      transshipment2: [],
      transshipment: [],
      auto_tier: "none",
      total_found: { direct: 0, transshipment1: 0, transshipment2: 0 },
      incomplete_voyages_count: 0,
      incomplete_breakdown: {
        origin_only_fragments: 0,
        destination_only_fragments: 0,
        relevant_incomplete_voyages: 0,
        unresolved_rotation_candidates: 0
      },
      imprecise_date_transfers_skipped: 0,
      ambiguous_schedules_count: 0,
      query_pair_only_count: 0,
      query_pair_only_schedules_count: 0,
      full_rotation_verified_count: 0,
      carrier_filter: emptyCarrierFilter,
      routingRules
    };

    if (!snap || !Array.isArray(snap.voyages)) return emptyResponse;

    const orig = String(origin || "").trim().toUpperCase();
    const dest = String(destination || "").trim().toUpperCase();

    if (!orig || !dest || orig === dest) return emptyResponse;

    // Filter strictly to VERIFIED SITC carriers only (never allow blank/unknown carrierName)
    const edgesFromOrigin = [];
    const edgesToDestByFrom = new Map();
    const edgesByFrom = new Map();
    const direct = [];
    const seenEdgeSignatures = new Set();
    let originOnlyFragments = 0;
    let destinationOnlyFragments = 0;
    let relevantIncompleteVoyages = 0;
    const seenIncompleteVoyageIds = new Set();
    let impreciseTransfersSkipped = 0;
    const queryPairOnlyVoyages = new Set();
    const inSnapRejected = { unverified: 0, thirdParty: 0, directPair: 0, carriers: new Set() };

    for (const v of snap.voyages) {
      const calls = Array.isArray(v.port_calls) ? v.port_calls : [];
      const origIdx = calls.findIndex((c) => String(c.portCode || "").trim().toUpperCase() === orig);
      const destIdx = calls.findIndex((c) => String(c.portCode || "").trim().toUpperCase() === dest);
      const touchesTargetPort = origIdx >= 0 || destIdx >= 0;

      const carrierMeta = classifyVoyageCarrier({ carrierName: v.carrier_name, carrier_name: v.carrier_name });
      if (v.is_sitc_operated === false || !carrierMeta.isSitcOperated) {
        if (touchesTargetPort) {
          if (carrierMeta.status === "UNVERIFIED_CARRIER") inSnapRejected.unverified += 1;
          else inSnapRejected.thirdParty += 1;
          if (origIdx >= 0 && destIdx > origIdx) inSnapRejected.directPair += 1;
          inSnapRejected.carriers.add(carrierMeta.carrierName || "UNVERIFIED");
        }
        continue;
      }

      if (calls.length < 2) {
        if (touchesTargetPort) {
          const isExtendedPortFragment = Boolean(v.from_port_query || String(v.source || "").includes("extended"));
          if (origIdx >= 0 && destIdx < 0) {
            if (isExtendedPortFragment) {
              originOnlyFragments += 1;
            } else if (!seenIncompleteVoyageIds.has(v.voyage_id)) {
              seenIncompleteVoyageIds.add(v.voyage_id);
              relevantIncompleteVoyages += 1;
            }
          } else if (destIdx >= 0 && origIdx < 0) {
            if (isExtendedPortFragment) {
              destinationOnlyFragments += 1;
            } else if (!seenIncompleteVoyageIds.has(v.voyage_id)) {
              seenIncompleteVoyageIds.add(v.voyage_id);
              relevantIncompleteVoyages += 1;
            }
          } else if (!seenIncompleteVoyageIds.has(v.voyage_id)) {
            seenIncompleteVoyageIds.add(v.voyage_id);
            relevantIncompleteVoyages += 1;
          }
        }
        continue;
      }

      const isQueryPairOnly = v.rotation_evidence === "query_pair_only" || v.evidence_level === "QUERY_PAIR_EVIDENCE_ONLY";
      if (isQueryPairOnly && touchesTargetPort) {
        queryPairOnlyVoyages.add(v.voyage_id);
      }

      for (let i = 0; i < calls.length - 1; i += 1) {
        const fromCall = calls[i];
        const fromCode = String(fromCall.portCode || "").trim().toUpperCase();
        const depart = fromCall.etd || fromCall.eta || "";
        const depMs = parseTimestampMs(depart);
        if (!fromCode || !Number.isFinite(depMs)) {
          if ((fromCode === orig || fromCode === dest) && !seenIncompleteVoyageIds.has(v.voyage_id)) {
            seenIncompleteVoyageIds.add(v.voyage_id);
            relevantIncompleteVoyages += 1;
          }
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
          if (!evaluateIntermediateTiming(calls, i, j)) continue;

          // Deduplicate repeated vessel/voyage/time edges from merged snapshot variants
          const edgeSig = `${v.vessel_name}|${v.voyage_number}|${fromCode}>${toCode}|${depart}|${arrive}`;
          if (seenEdgeSignatures.has(edgeSig)) continue;
          seenEdgeSignatures.add(edgeSig);

          const edge = {
            voyage_id: v.voyage_id,
            vessel: v.vessel_name,
            shipCode: v.vessel_code,
            voyage: v.voyage_number,
            carrier_name: carrierMeta.carrierName,
            branch_confidence: isQueryPairOnly ? "AMBIGUOUS" : (v.branch_confidence || "CONFIRMED"),
            branch_status: isQueryPairOnly ? (v.branch_status || "QUERY_PAIR_ONLY") : (v.branch_status || "CLEAN"),
            rotation_evidence: v.rotation_evidence || (v.incomplete_rotation ? "single_stop_incomplete" : "full_rotation"),
            full_rotation_verified: v.full_rotation_verified !== undefined ? Boolean(v.full_rotation_verified) : (!isQueryPairOnly && v.branch_confidence !== "AMBIGUOUS" && !v.incomplete_rotation),
            evidence_level: v.evidence_level || (isQueryPairOnly ? "QUERY_PAIR_EVIDENCE_ONLY" : (v.branch_confidence === "AMBIGUOUS" ? "AMBIGUOUS_CONFLICT" : "FULL_ROTATION_VERIFIED")),
            map_full_route_allowed: v.map_full_route_allowed !== undefined ? Boolean(v.map_full_route_allowed) : (!isQueryPairOnly && !v.incomplete_rotation),
            ambiguity_reason: v.ambiguity_reason || null,
            from: fromCode,
            to: toCode,
            depart,
            arrive,
            depart_raw: fromCall.etd_raw || fromCall.eta_raw || depart,
            arrive_raw: toCall.eta_raw || toCall.etd_raw || arrive,
            depMs,
            arrMs,
            transitHours: roundHours((arrMs - depMs) / 3_600_000),
            portCalls: calls.slice(i, j + 1),
            fullRotation: calls,
            source: v.source || "sitc_ilog_voyages"
          };

          // Strictly forbid unverified query-pair-only stubs from participating as transshipment hubs/legs
          if (!isQueryPairOnly) {
            if (!edgesByFrom.has(fromCode)) edgesByFrom.set(fromCode, []);
            edgesByFrom.get(fromCode).push(edge);
          }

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
                etd_raw: edge.depart_raw,
                eta_raw: edge.arrive_raw,
                etdMs: depMs,
                etaMs: arrMs,
                wait_hours_list: [],
                total_wait_hours: 0,
                total_transit_hours: edge.transitHours,
                days: formatDaysFromHours(edge.transitHours),
                carrier_name: carrierMeta.carrierName,
                ...annotateScheduleMetadata([edge]),
                legs: [edge],
                source: edge.source,
                fetched_at: snap.fetched_at
              });
            } else if (!isQueryPairOnly) {
              edgesFromOrigin.push(edge);
            }
          }

          if (toCode === dest && fromCode !== orig && !isQueryPairOnly) {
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
          const gapCheck = evaluateTransferGap({ arrivingLeg: e1, departingLeg: e2, minWaitH, maxWaitH });
          if (gapCheck.impreciseDateOnly) {
            impreciseTransfersSkipped += 1;
            continue;
          }
          if (!gapCheck.ok) continue;
          const gap1Hours = gapCheck.gapHours;

          const dedupKey = `${e1.vessel}|${e1.voyage}>${hub1}>${e2.vessel}|${e2.voyage}|${e1.depart}|${e2.arrive}`;
          if (seenOneStop.has(dedupKey)) continue;
          seenOneStop.add(dedupKey);

          const totalTransitHours = roundHours((e2.arrMs - e1.depMs) / 3_600_000);
          const leg2 = { ...e2, waitBeforeHours: gap1Hours };
          const legs = [e1, leg2];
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
            etd_raw: e1.depart_raw,
            eta_raw: e2.arrive_raw,
            etdMs: e1.depMs,
            etaMs: e2.arrMs,
            wait_hours_list: [gap1Hours],
            total_wait_hours: gap1Hours,
            total_transit_hours: totalTransitHours,
            days: formatDaysFromHours(totalTransitHours),
            carrier_name: e1.carrier_name,
            ...annotateScheduleMetadata(legs),
            legs,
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

          const gap1Check = evaluateTransferGap({ arrivingLeg: e1, departingLeg: e2, minWaitH, maxWaitH });
          if (gap1Check.impreciseDateOnly) {
            impreciseTransfersSkipped += 1;
            continue;
          }
          if (!gap1Check.ok) continue;
          const gap1Hours = gap1Check.gapHours;

          const thirdHops = edgesToDestByFrom.get(hub2) || [];
          for (const e3 of thirdHops) {
            if (
              e3.voyage_id === e2.voyage_id ||
              e3.voyage_id === e1.voyage_id ||
              (e3.vessel === e2.vessel && e3.voyage === e2.voyage) ||
              (e3.vessel === e1.vessel && e3.voyage === e1.voyage)
            ) continue;
            const gap2Check = evaluateTransferGap({ arrivingLeg: e2, departingLeg: e3, minWaitH, maxWaitH });
            if (gap2Check.impreciseDateOnly) {
              impreciseTransfersSkipped += 1;
              continue;
            }
            if (!gap2Check.ok) continue;
            const gap2Hours = gap2Check.gapHours;

            const dedupKey = `${e1.vessel}|${e1.voyage}>${hub1}>${e2.vessel}|${e2.voyage}>${hub2}>${e3.vessel}|${e3.voyage}|${e1.depart}|${e3.arrive}`;
            if (seenTwoStop.has(dedupKey)) continue;
            seenTwoStop.add(dedupKey);

            const totalWaitHours = roundHours(gap1Hours + gap2Hours);
            const totalTransitHours = roundHours((e3.arrMs - e1.depMs) / 3_600_000);
            const leg2 = { ...e2, waitBeforeHours: gap1Hours };
            const leg3 = { ...e3, waitBeforeHours: gap2Hours };
            const legs = [e1, leg2, leg3];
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
              etd_raw: e1.depart_raw,
              eta_raw: e3.arrive_raw,
              etdMs: e1.depMs,
              etaMs: e3.arrMs,
              wait_hours_list: [gap1Hours, gap2Hours],
              total_wait_hours: totalWaitHours,
              total_transit_hours: totalTransitHours,
              days: formatDaysFromHours(totalTransitHours),
              carrier_name: e1.carrier_name,
              ...annotateScheduleMetadata(legs),
              legs,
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

    const activeTierList = autoTier === "direct"
      ? directOut
      : autoTier === "transshipment1"
        ? trans1Out
        : autoTier === "transshipment2"
          ? trans2Out
          : [];

    const carrierBase = summarizeCarrierFilterForRoute(snap, orig, dest, inSnapRejected);
    const totalAnyTier = direct.length + transshipment1.length + transshipment2.length;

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
      incomplete_voyages_count: relevantIncompleteVoyages,
      incomplete_breakdown: {
        origin_only_fragments: originOnlyFragments,
        destination_only_fragments: destinationOnlyFragments,
        relevant_incomplete_voyages: relevantIncompleteVoyages,
        unresolved_rotation_candidates: 0
      },
      imprecise_date_transfers_skipped: impreciseTransfersSkipped,
      ambiguous_schedules_count: activeTierList.filter((s) => s.schedule_confidence === "AMBIGUOUS").length,
      query_pair_only_count: queryPairOnlyVoyages.size,
      query_pair_only_schedules_count: activeTierList.filter((s) => s.evidence_level === "QUERY_PAIR_EVIDENCE_ONLY").length,
      full_rotation_verified_count: activeTierList.filter((s) => s.full_rotation_verified === true).length,
      carrier_filter: {
        ...carrierBase,
        hidden_by_carrier_filter_only: totalAnyTier === 0 && carrierBase.excluded_total > 0
      },
      routingRules
    };
  }

  const extendedRangeCache = new Map();
  const extendedPortChunkCache = new Map();
  const extendedVoyageRotationCache = new Map();
  const RANGE_CACHE_TTL_MS = 5 * 60 * 1000;
  const defaultBudgetMax = Number.isFinite(Number(extendedBudgetMax)) && Number(extendedBudgetMax) > 0
    ? Math.trunc(Number(extendedBudgetMax))
    : 18;
  const defaultRecoveryBatchMax = Number.isFinite(Number(maxRecoveryBatch)) && Number(maxRecoveryBatch) > 0
    ? Math.trunc(Number(maxRecoveryBatch))
    : 12;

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
    const markBudgetExhausted = (scope) => {
      budgetRef.exhausted = true;
      if (scope && budgetRef.exhaustedScopes) budgetRef.exhaustedScopes.add(scope);
    };

    async function fetchSlice(sFrom, sTo, depth = 0) {
      let anyHasMore = false;
      const span = diffIsoDays(sFrom, sTo);
      for (let page = 1; page <= 3; page += 1) {
        const cacheKey = `${cleanPort}|${sFrom}|${sTo}|p${page}`;
        const cached = extendedPortChunkCache.get(cacheKey);
        let res;
        if (cached && (Date.now() - cached.at) < RANGE_CACHE_TTL_MS) {
          res = cached.data;
          statsObj.cache_hits += 1;
        } else {
          if (budgetRef.used >= budgetRef.max) {
            markBudgetExhausted(`port:${cleanPort}(${sFrom}..${sTo}#p${page})`);
            break;
          }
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
            const errCode = err?.code || (err?.statusCode === 429 ? "ILG_429" : (/timed out|timeout/i.test(err?.message || "") ? "TIMEOUT" : "HTTP_ERROR"));
            statsObj.error_codes.add(errCode);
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
        // Fast-bisect coarse dense slices after page 1 instead of wasting pages 2-3 before splitting
        if (page === 1 && span > 6 && depth < 3) break;
      }

      // If V21 still indicates saturation after pagination, adaptively subdivide date window
      if (anyHasMore && span > 6 && depth < 3) {
        const mid = addIsoDays(sFrom, Math.floor(span / 2));
        const nextDay = addIsoDays(mid, 1);
        await fetchSlice(sFrom, mid, depth + 1);
        if (nextDay <= sTo) await fetchSlice(nextDay, sTo, depth + 1);
      }
    }

    let cursor = rangeFrom;
    while (cursor <= rangeTo) {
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
    const partialFleet = Boolean(snap?.coverage?.partial_fleet);
    const windowCovered = Boolean(snap && effFrom >= snapFrom && clampedTo <= snapTo && !snapMissingPort);
    const needsWindowFetch = !windowCovered;
    const needsLiveFetch = Boolean(
      client &&
      typeof client.isConfigured === "function" &&
      client.isConfigured() &&
      orig && dest && orig !== dest &&
      (needsWindowFetch || partialFleet)
    );

    const cacheKey = `${snap?.fetched_at || "none"}|${orig}|${dest}|${effFrom}|${clampedTo}|${maxTransfers}|${resultLimit}`;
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
          cache_hits: 0,
          budget_used: 0,
          budget_max: defaultBudgetMax,
          budget_exhausted: false,
          unfetched_scopes: [],
          query_pair_only_count: baseRes.query_pair_only_count || 0,
          full_rotation_recovered_count: 0,
          ebus_recovered_count: 0,
          ebus_error_count: 0,
          partial_failure: false,
          all_failed: false,
          supplemental_partial_fleet: false,
          data_completeness: completeness,
          incomplete_voyages_count: baseRes.incomplete_voyages_count || 0,
          incomplete_breakdown: baseRes.incomplete_breakdown || {
            origin_only_fragments: 0,
            destination_only_fragments: 0,
            relevant_incomplete_voyages: baseRes.incomplete_voyages_count || 0,
            unresolved_rotation_candidates: 0
          },
          recovery_queue: {
            candidates_total: 0,
            candidates_processed: 0,
            candidates_cached_reused: 0,
            candidates_succeeded: 0,
            candidates_unresolved: 0,
            deferred_by_budget: 0,
            deferred_by_queue_cap: 0,
            queue_cap_reached: false,
            batch_limit: defaultRecoveryBatchMax,
            deferred_candidates: []
          },
          candidates_total: 0,
          candidates_processed: 0,
          candidates_unresolved: 0,
          deferred_by_budget: 0,
          deferred_by_queue_cap: 0,
          queue_cap_reached: false,
          imprecise_date_transfers_skipped: baseRes.imprecise_date_transfers_skipped || 0,
          ambiguous_schedules_count: baseRes.ambiguous_schedules_count || 0,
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
    const recoveryStats = { v21Recovered: 0, ebusRecovered: 0, ebusErrors: 0 };
    const budgetRef = { used: 0, max: defaultBudgetMax, exhausted: false, exhaustedScopes: new Set() };
    const queueTracker = {
      seenIds: new Set(),
      processedIds: new Set(),
      cachedReusedIds: new Set(),
      succeededIds: new Set(),
      deferredMap: new Map(),
      queueCapScopes: new Set()
    };
    const canReuseSnapPrefix = Boolean(
      !partialFleet &&
      !snapMissingPort &&
      snap && Array.isArray(snap.voyages) && snap.voyages.length > 0 &&
      effFrom >= snapFrom && snapTo >= effFrom && clampedTo > snapTo
    );
    const fetchFrom = canReuseSnapPrefix ? addIsoDays(snapTo, -14) : addIsoDays(effFrom, -7);
    const fetchTo = clampedTo;
    const destFetchFrom = canReuseSnapPrefix ? addIsoDays(snapTo, -14) : effFrom;
    const destFetchTo = addIsoDays(fetchTo, maxTransfers === 0 ? 14 : 21);

    const [origRaw, destRaw] = await Promise.all([
      fetchPortVoyagesSegmented(orig, fetchFrom, fetchTo, queryStats, budgetRef),
      fetchPortVoyagesSegmented(dest, destFetchFrom, destFetchTo, queryStats, budgetRef)
    ]);

    const mergedByBaseId = new Map();
    const verifiedPortsByBaseId = new Map();
    for (const v of snap?.voyages || []) {
      const baseId = String(v.voyage_id || "").replace(/#B\d+$/, "");
      if (!baseId) continue;
      if (!classifyVoyageCarrier({ carrierName: v.carrier_name, carrier_name: v.carrier_name }).isSitcOperated) continue;
      const existing = mergedByBaseId.get(baseId);
      const mergedCalls = mergePortCalls(existing?.rawCalls || [], v.port_calls || []);
      if (Array.isArray(v.verified_port_codes) && v.verified_port_codes.length) {
        const set = verifiedPortsByBaseId.get(baseId) || new Set();
        for (const pc of v.verified_port_codes) set.add(pc);
        verifiedPortsByBaseId.set(baseId, set);
      }
      mergedByBaseId.set(baseId, {
        baseId,
        vessel_key: v.vessel_key,
        vessel_code: v.vessel_code,
        vessel_name: v.vessel_name,
        voyage_number: v.voyage_number,
        carrier_name: v.carrier_name,
        fallbackEtd: v.etd || existing?.fallbackEtd || null,
        fallbackEta: v.eta || existing?.fallbackEta || null,
        rawCalls: mergedCalls,
        rotation_evidence: v.rotation_evidence || (v.incomplete_rotation ? "single_stop_incomplete" : "full_rotation"),
        from_port_query: Boolean(existing?.from_port_query),
        v21_full_rotation: Boolean(existing?.v21_full_rotation),
        ebus_rotation_recovered: Boolean(v.evidence_level === "EBUS_FULL_ROTATION_RECOVERED" || existing?.ebus_rotation_recovered),
        ebus_missing_intermediate: Boolean(existing?.ebus_missing_intermediate),
        ebus_missing_stops: existing?.ebus_missing_stops || [],
        ebus_recovery_status: v.ebus_recovery_status || existing?.ebus_recovery_status || null,
        query_pair_downgrade_reason: existing?.query_pair_downgrade_reason || null,
        source: v.source || "sitc_ilog_voyages"
      });
    }

    const extExcludedTracker = createExcludedCarrierTracker();
    const mergeExtendedItems = (items, sourceScope = "port_query") => {
      for (const item of items) {
        const carrierCheck = extExcludedTracker.record(item);
        if (!carrierCheck.isSitcOperated) continue;
        const shipName = String(item.shipName || "").trim();
        const voyNo = String(item.voyNo || "").trim();
        if (!shipName || !voyNo) continue;
        const baseId = `${shipName.toUpperCase()}|${voyNo.toUpperCase()}`;
        const existing = mergedByBaseId.get(baseId);
        const mergedCalls = mergePortCalls(
          sourceScope === "full_voyage_recovery" ? (item.ports || []) : (existing?.rawCalls || []),
          sourceScope === "full_voyage_recovery" ? (existing?.rawCalls || []) : (item.ports || [])
        ).map((pc) => {
          const reg = coords[pc.portCode] || null;
          return {
            ...pc,
            portNameCn: pc.portNameCn || reg?.port_name_cn || snap?.ports?.[pc.portCode]?.port_name_cn || pc.portName,
            countryCode: pc.countryCode || reg?.country_code || pc.portCode.slice(0, 2),
            region: pc.region || reg?.region || "OTHER"
          };
        });
        if (!mergedCalls.length) continue;

        const nextEvidence = sourceScope === "full_voyage_recovery"
          ? "full_rotation"
          : (existing?.rotation_evidence === "full_rotation" ? "full_rotation" : "query_pair_only");

        mergedByBaseId.set(baseId, {
          baseId,
          vessel_key: shipName.toUpperCase(),
          vessel_code: item.shipCode ? String(item.shipCode).trim() : (existing?.vessel_code || null),
          vessel_name: shipName,
          voyage_number: voyNo,
          carrier_name: carrierCheck.carrierName || existing?.carrier_name,
          fallbackEtd: normalizeDateTime(item.etd) || existing?.fallbackEtd || null,
          fallbackEta: normalizeDateTime(item.eta) || existing?.fallbackEta || null,
          rawCalls: mergedCalls,
          rotation_evidence: nextEvidence,
          from_port_query: sourceScope === "port_query" ? true : Boolean(existing?.from_port_query),
          v21_full_rotation: sourceScope === "full_voyage_recovery" ? true : Boolean(existing?.v21_full_rotation),
          ebus_rotation_recovered: Boolean(existing?.ebus_rotation_recovered),
          ebus_missing_intermediate: Boolean(existing?.ebus_missing_intermediate),
          ebus_missing_stops: existing?.ebus_missing_stops || [],
          ebus_recovery_status: existing?.ebus_recovery_status || null,
          query_pair_downgrade_reason: existing?.query_pair_downgrade_reason || null,
          source: existing?.source || "sitc_ilog_voyages_extended"
        });
      }
    };

    const ebusMvByShipKey = new Map();
    const computeRotationWindow = (entry) => {
      const dates = entry.rawCalls
        .map((c) => String(c.etd || c.eta || "").slice(0, 10))
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
        .sort();
      const anchorDate = dates[0] || effFrom;
      const rotFrom = addIsoDays(anchorDate, -21);
      const rotTargetTo = addIsoDays(anchorDate > clampedTo ? anchorDate : clampedTo, 21);
      const rotTo = diffIsoDays(rotFrom, rotTargetTo) > 84 ? addIsoDays(rotFrom, 84) : rotTargetTo;
      return { rotFrom, rotTo, rotCacheKey: `${entry.vessel_key}|${entry.voyage_number}|${rotFrom}|${rotTo}` };
    };

    const recoverCandidateVoyages = async (candidateFilter = null, { includeOriginOnly = true } = {}) => {
      const allSorted = [...mergedByBaseId.values()]
        .filter((e) => {
          if (typeof candidateFilter === "function" && !candidateFilter(e)) return false;
          const needsRot = e.rotation_evidence === "query_pair_only";
          const needsConflictArbitration = Boolean(
            e.rotation_evidence === "full_rotation" &&
            (e.from_port_query || e.v21_full_rotation) &&
            hasRawChronologicalOverlap(e.rawCalls) &&
            !verifiedPortsByBaseId.has(e.baseId)
          );
          return needsRot || needsConflictArbitration;
        })
        .map((e) => {
          const norm = normalizePortCalls(e.rawCalls);
          const hasO = norm.some((c) => c.portCode === orig);
          const hasD = norm.some((c) => c.portCode === dest);
          const origCall = norm.find((c) => c.portCode === orig);
          const origDepDate = String(origCall?.etd || origCall?.eta || "").slice(0, 10);
          const inDepWindow = Boolean(origDepDate && (!effFrom || origDepDate >= effFrom) && (!clampedTo || origDepDate <= clampedTo));
          const depMs = origCall ? (parseSitcTimestampMs(origCall.etd || origCall.eta) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
          // Exclude isolated destination-only single-port coastal fragments and out-of-window origin-only stubs
          const touchesBoth = hasO && hasD;
          const isHubConnected = typeof candidateFilter === "function" && hasD && norm.length >= 2;
          const isRelevant = touchesBoth || isHubConnected || (includeOriginOnly && hasO && (inDepWindow || norm.length >= 2));
          return { entry: e, touchesBoth, isRelevant, depMs };
        })
        .filter((x) => x.isRelevant)
        .sort((a, b) => Number(b.touchesBoth) - Number(a.touchesBoth) || a.depMs - b.depMs);

      for (const { entry } of allSorted) {
        queueTracker.seenIds.add(entry.baseId);
      }

      // Zero-budget cache pre-hydration: reuse previously recovered full rotations without consuming live queue slots
      for (const { entry } of allSorted) {
        if (entry.rotation_evidence !== "query_pair_only") continue;
        const { rotCacheKey } = computeRotationWindow(entry);
        const cachedRot = extendedVoyageRotationCache.get(rotCacheKey);
        if (!cachedRot || (Date.now() - cachedRot.at) >= RANGE_CACHE_TTL_MS) continue;
        const rotItems = cachedRot.items;
        queryStats.cache_hits += 1;
        if (rotItems && rotItems.length) {
          const existingPortSet = new Set(entry.rawCalls.map((c) => c.portCode));
          const hasMultiPortItem = rotItems.some((it) => Array.isArray(it?.ports) && it.ports.length >= 2);
          const rotPortSet = new Set(normalizePortCalls(rotItems.flatMap((it) => it.ports || [])).map((c) => c.portCode));
          const addsNonPairStop = [...rotPortSet].some((pc) => pc && !existingPortSet.has(pc));
          if (hasMultiPortItem || addsNonPairStop) {
            mergeExtendedItems(rotItems, "full_voyage_recovery");
            recoveryStats.v21Recovered += 1;
            queueTracker.cachedReusedIds.add(entry.baseId);
            queueTracker.succeededIds.add(entry.baseId);
            queueTracker.deferredMap.delete(entry.baseId);
          } else {
            queueTracker.cachedReusedIds.add(entry.baseId);
            entry.query_pair_downgrade_reason = "V21 船名+航次查询未返回完整多港挂靠序列，保留为港对片段证据";
          }
        } else {
          queueTracker.cachedReusedIds.add(entry.baseId);
          entry.query_pair_downgrade_reason = entry.query_pair_downgrade_reason || "V21 船名+航次查询未返回完整挂靠序列，仅保留港对证据";
        }
      }

      // Filter strictly to candidates still needing live V21/EBUS network action (not already resolved from rotation cache)
      const pendingLive = allSorted
        .map((c) => ({ ...c, entry: mergedByBaseId.get(c.entry.baseId) || c.entry }))
        .filter(({ entry }) => {
          if (queueTracker.cachedReusedIds.has(entry.baseId) && entry.rotation_evidence !== "full_rotation") {
            return false;
          }
          const needsRot = entry.rotation_evidence === "query_pair_only";
          const needsConflict = Boolean(
            entry.rotation_evidence === "full_rotation" &&
            (entry.from_port_query || entry.v21_full_rotation) &&
            hasRawChronologicalOverlap(entry.rawCalls) &&
            !verifiedPortsByBaseId.has(entry.baseId)
          );
          return needsRot || needsConflict;
        });

      const remainingQueueCapacity = Math.max(0, defaultRecoveryBatchMax - queueTracker.processedIds.size);
      const batchCandidates = pendingLive.slice(0, remainingQueueCapacity);
      const deferredByQueueCap = pendingLive.slice(remainingQueueCapacity);

      for (const { entry } of deferredByQueueCap) {
        entry.rotation_recovery_state = "deferred_queue_cap";
        entry.query_pair_downgrade_reason = entry.query_pair_downgrade_reason || `单轮整船恢复队列已达上限 (${defaultRecoveryBatchMax})，当前候选暂缓恢复，仅保留港对证据`;
        queueTracker.deferredMap.set(entry.baseId, {
          baseId: entry.baseId,
          vessel_name: entry.vessel_name,
          voyage_number: entry.voyage_number,
          reason: "queue_cap_limit"
        });
        queueTracker.queueCapScopes.add(`queue_cap:rotation:${entry.baseId}`);
      }

      // Step R1: Recover full multi-port rotation via V21 getVoyages({ shipName, voyNo })
      for (const { entry } of batchCandidates) {
        if (entry.rotation_evidence !== "query_pair_only") continue;
        const { rotFrom, rotTo, rotCacheKey } = computeRotationWindow(entry);
        const cachedRot = extendedVoyageRotationCache.get(rotCacheKey);

        let rotItems = null;
        if (cachedRot && (Date.now() - cachedRot.at) < RANGE_CACHE_TTL_MS) {
          rotItems = cachedRot.items;
          queryStats.cache_hits += 1;
        } else {
          if (budgetRef.used >= budgetRef.max) {
            budgetRef.exhausted = true;
            budgetRef.exhaustedScopes.add(`rotation:${entry.baseId}`);
            entry.rotation_recovery_state = "deferred_budget_exhausted";
            entry.query_pair_downgrade_reason = entry.query_pair_downgrade_reason || "补拉预算耗尽，未完成 V21 整船全挂靠港序恢复，仅保留港对片段证据";
            queueTracker.deferredMap.set(entry.baseId, {
              baseId: entry.baseId,
              vessel_name: entry.vessel_name,
              voyage_number: entry.voyage_number,
              reason: "budget_exhausted"
            });
            continue;
          }
          budgetRef.used += 1;
          queryStats.chunks_queried += 1;
          queueTracker.processedIds.add(entry.baseId);
          try {
            const rotRes = await client.getVoyages({
              etdFrom: rotFrom,
              etdTo: rotTo,
              shipName: entry.vessel_name,
              voyNo: entry.voyage_number,
              page: 1,
              pageSize: 50
            });
            rotItems = Array.isArray(rotRes?.items) ? rotRes.items : [];
            if (extendedVoyageRotationCache.size >= 300) {
              const rk0 = extendedVoyageRotationCache.keys().next().value;
              if (rk0 !== undefined) extendedVoyageRotationCache.delete(rk0);
            }
            extendedVoyageRotationCache.set(rotCacheKey, { at: Date.now(), items: rotItems });
          } catch (err) {
            queryStats.chunks_failed += 1;
            const errCode = err?.code || (err?.statusCode === 429 ? "ILG_429" : (/timed out|timeout/i.test(err?.message || "") ? "TIMEOUT" : "HTTP_ERROR"));
            queryStats.error_codes.add(errCode);
            queryStats.warnings.push(`v21_rotation_failed(${entry.baseId}): ${err?.message || "unknown"}`);
            entry.rotation_recovery_state = "failed_http";
            entry.query_pair_downgrade_reason = `V21 整船港序请求失败 (${errCode})，仅保留港对证据`;
            queueTracker.deferredMap.set(entry.baseId, {
              baseId: entry.baseId,
              vessel_name: entry.vessel_name,
              voyage_number: entry.voyage_number,
              reason: "v21_http_failed"
            });
            continue;
          }
        }

        if (rotItems && rotItems.length) {
          const existingPortSet = new Set(entry.rawCalls.map((c) => c.portCode));
          const hasMultiPortItem = rotItems.some((it) => Array.isArray(it?.ports) && it.ports.length >= 2);
          const rotPortSet = new Set(normalizePortCalls(rotItems.flatMap((it) => it.ports || [])).map((c) => c.portCode));
          const addsNonPairStop = [...rotPortSet].some((pc) => pc && !existingPortSet.has(pc));
          if (hasMultiPortItem || addsNonPairStop) {
            mergeExtendedItems(rotItems, "full_voyage_recovery");
            recoveryStats.v21Recovered += 1;
            queueTracker.succeededIds.add(entry.baseId);
            queueTracker.deferredMap.delete(entry.baseId);
          } else {
            entry.query_pair_downgrade_reason = "V21 船名+航次查询未返回完整多港挂靠序列，保留为港对片段证据";
          }
        } else {
          entry.query_pair_downgrade_reason = entry.query_pair_downgrade_reason || "V21 船名+航次查询未返回完整挂靠序列，仅保留港对证据";
        }
      }

      // Step R2: Consult EBUS Vessel Movement for conflicted rotations or remaining query_pair_only fallback (within batch only)
      if (ebusinessClient && typeof ebusinessClient.getVesselMovement === "function") {
        const refreshedCandidates = batchCandidates.map((c) => mergedByBaseId.get(c.entry.baseId)).filter(Boolean);
        let ebusCallsUsed = 0;
        for (const entry of refreshedCandidates) {
          const stillQueryPair = entry.rotation_evidence === "query_pair_only" && entry.rotation_recovery_state !== "deferred_budget_exhausted" && entry.rotation_recovery_state !== "failed_http";
          const needsConflictCheck = entry.rotation_evidence === "full_rotation" && hasRawChronologicalOverlap(entry.rawCalls) && !verifiedPortsByBaseId.has(entry.baseId);
          if (!stillQueryPair && !needsConflictCheck) continue;
          queueTracker.processedIds.add(entry.baseId);

          if (!ebusMvByShipKey.has(entry.vessel_key)) {
            if (ebusCallsUsed > 0 && ebusPaceMs > 0) await sleepMs(ebusPaceMs);
            ebusCallsUsed += 1;
            try {
              const mv = await ebusinessClient.getVesselMovement({
                vesselName: entry.vessel_name,
                dateFrom: addIsoDays(fetchFrom, -14),
                dateTo: addIsoDays(destFetchTo, 7),
                coordRegistry: coords,
                allowStaleOnError: false
              });
              ebusMvByShipKey.set(entry.vessel_key, { mv, errCode: null, errMsg: null });
            } catch (err) {
              recoveryStats.ebusErrors += 1;
              const rawMsg = err?.message || "EBUS unavailable";
              const ebusCode = err?.code || (/429/.test(rawMsg) ? "EBUS_429" : (/timed out|timeout|abort/i.test(rawMsg) ? "EBUS_TIMEOUT" : "EBUS_ERROR"));
              queryStats.warnings.push(`ebus_recovery_failed(${entry.baseId}:${ebusCode}): ${rawMsg}`);
              ebusMvByShipKey.set(entry.vessel_key, { mv: null, errCode: ebusCode, errMsg: rawMsg });
            }
          }

          const ebusRes = ebusMvByShipKey.get(entry.vessel_key);
          if (!ebusRes || ebusRes.errCode || !ebusRes.mv || ebusRes.mv.ok === false || ebusRes.mv.stale_on_error) {
            const codeTag = ebusRes?.mv?.stale_on_error ? "EBUS_STALE_REJECTED" : (ebusRes?.errCode || "EBUS_UNAVAILABLE");
            if (ebusRes?.mv?.stale_on_error) {
              queryStats.warnings.push(`ebus_disambig_stale_rejected(${entry.baseId})`);
            }
            entry.ebus_recovery_status = codeTag;
            if (stillQueryPair) {
              entry.query_pair_downgrade_reason = `未获取有效整船航序 (${codeTag})，降级为港对片段证据`;
            }
            continue;
          }

          const vPorts = extractEbusVerifiedPortsForVoyage(ebusRes.mv, entry.voyage_number);
          if (vPorts) {
            const set = verifiedPortsByBaseId.get(entry.baseId) || new Set();
            for (const pc of vPorts) set.add(pc);
            verifiedPortsByBaseId.set(entry.baseId, set);
            if (needsConflictCheck) queueTracker.succeededIds.add(entry.baseId);
          }

          if (stillQueryPair) {
            const ebusCalls = extractEbusRotationCallsForVoyage(ebusRes.mv, entry.voyage_number, coords, snap?.ports);
            const curNorm = normalizePortCalls(entry.rawCalls);
            const curOrigIdx = curNorm.findIndex((c) => c.portCode === orig);
            const curDestIdx = curNorm.findIndex((c) => c.portCode === dest);
            const curMidStops = (curOrigIdx >= 0 && curDestIdx > curOrigIdx)
              ? curNorm.slice(curOrigIdx + 1, curDestIdx).map((c) => c.portCode)
              : [];
            const missingInEbus = curMidStops.filter((pc) => !vPorts || !vPorts.has(pc));
            if (missingInEbus.length > 0) {
              entry.ebus_missing_intermediate = true;
              entry.ebus_missing_stops = missingInEbus;
              entry.ebus_recovery_status = "EBUS_PARTIAL";
              entry.query_pair_downgrade_reason = `EBUS 缺少中间挂靠港 [${missingInEbus.join(", ")}]，无法验证完整挂靠港序`;
              continue;
            }

            const ebOrigIdx = ebusCalls.findIndex((c) => c.portCode === orig);
            const ebDestIdx = ebusCalls.findIndex((c) => c.portCode === dest);
            const ebMidStops = (ebOrigIdx >= 0 && ebDestIdx > ebOrigIdx)
              ? ebusCalls.slice(ebOrigIdx + 1, ebDestIdx)
              : [];
            const curPortSet = new Set(curNorm.map((c) => c.portCode));
            const addsNewEbusStop = ebusCalls.some((c) => !curPortSet.has(c.portCode));

            if (ebOrigIdx >= 0 && ebDestIdx > ebOrigIdx && ebMidStops.length >= 1 && addsNewEbusStop) {
              const curByPort = new Map(curNorm.map((c) => [c.portCode, c]));
              const completedCalls = ebusCalls.map((ec, idx) => {
                const prev = curByPort.get(ec.portCode);
                return {
                  ...ec,
                  itemNo: idx + 1,
                  eta: prev?.eta || ec.eta,
                  etd: prev?.etd || ec.etd,
                  eta_raw: prev?.eta_raw || ec.eta_raw,
                  etd_raw: prev?.etd_raw || ec.etd_raw
                };
              });
              entry.rawCalls = completedCalls;
              entry.rotation_evidence = "full_rotation";
              entry.ebus_rotation_recovered = true;
              entry.ebus_recovery_status = "EBUS_ROTATION_RECOVERED";
              entry.query_pair_downgrade_reason = null;
              recoveryStats.ebusRecovered += 1;
              queueTracker.succeededIds.add(entry.baseId);
              queueTracker.deferredMap.delete(entry.baseId);
            } else {
              entry.ebus_missing_intermediate = true;
              entry.ebus_recovery_status = "EBUS_NO_INTERMEDIATE_RECOVERY";
              entry.query_pair_downgrade_reason = "EBUS 未提供完整中间挂靠序列（仅端点或缺失中间港），保留为港对片段证据";
            }
          }
        }
      }
    };

    const hasVerifiedOrCandidateDirectPair = () => {
      for (const e of mergedByBaseId.values()) {
        const calls = normalizePortCalls(e.rawCalls);
        const oi = calls.findIndex((c) => c.portCode === orig);
        const di = calls.findIndex((c) => c.portCode === dest);
        if (oi >= 0 && di > oi) {
          const depD = String(calls[oi].etd || calls[oi].eta || "").slice(0, 10);
          if (!depD || ((!effFrom || depD >= effFrom) && (!clampedTo || depD <= clampedTo))) {
            return true;
          }
        }
      }
      return false;
    };

    mergeExtendedItems([...origRaw, ...destRaw], "port_query");
    // Phase 1a: Recover direct query-pair candidates touching BOTH origin & destination first;
    // Only also scan single-origin departures when no direct route exists & transfers are allowed (maxTransfers >= 1)
    await recoverCandidateVoyages(null, {
      includeOriginOnly: maxTransfers >= 1 && !hasVerifiedOrCandidateDirectPair()
    });

    const buildMergedAndQuery = () => {
      const { materialized: materializedVoyages } = materializeVoyageEntries([...mergedByBaseId.values()], {
        verifiedPortsByBaseId,
        coords,
        snapPorts: snap?.ports || null
      });
      const dynEx = extExcludedTracker.exportData();
      const baseEx = snap?.excluded_carriers || { by_port: {}, by_pair: {} };
      const mergeBucketMaps = (m1 = {}, m2 = {}) => {
        const out = { ...m1 };
        for (const [k, v] of Object.entries(m2)) {
          const prev = out[k];
          out[k] = prev
            ? {
                unverified: prev.unverified + v.unverified,
                third_party: prev.third_party + v.third_party,
                carriers: [...new Set([...(prev.carriers || []), ...(v.carriers || [])])].slice(0, 8)
              }
            : v;
        }
        return out;
      };
      const mergedSnap = {
        ...(snap || {}),
        fetched_at: snap?.fetched_at || new Date().toISOString(),
        voyages: materializedVoyages,
        excluded_carriers: {
          by_port: mergeBucketMaps(baseEx.by_port, dynEx.by_port),
          by_pair: mergeBucketMaps(baseEx.by_pair, dynEx.by_pair)
        }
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
      return { mergedSnap, computed };
    };

    let { mergedSnap, computed } = buildMergedAndQuery();

    // If no direct/1-T/S/2-T/S found yet on partial-fleet or uncovered fetch, adaptively inspect up to 2 downstream hubs from origin
    const totalInit = (computed.total_found?.direct || 0) + (computed.total_found?.transshipment1 || 0) + (computed.total_found?.transshipment2 || 0);
    let dynamicHubsProbed = [];
    if (totalInit === 0 && maxTransfers >= 1) {
      const hubCandidates = new Map();
      for (const entry of mergedByBaseId.values()) {
        if (entry.rotation_evidence === "query_pair_only") continue;
        const calls = normalizePortCalls(entry.rawCalls);
        const origIdx = calls.findIndex((c) => c.portCode === orig);
        if (origIdx < 0) continue;
        for (let k = origIdx + 1; k < calls.length; k += 1) {
          const hc = calls[k].portCode;
          if (!hc || hc === orig || hc === dest) continue;
          hubCandidates.set(hc, (hubCandidates.get(hc) || 0) + 1);
        }
      }
      const topHubs = [...hubCandidates.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([h]) => h);
      if (topHubs.length) {
        if (budgetRef.used >= budgetRef.max) {
          budgetRef.exhausted = true;
          for (const h of topHubs) budgetRef.exhaustedScopes.add(`hub:${h}`);
        } else {
          dynamicHubsProbed = topHubs;
          const hubFetches = [];
          for (const h of topHubs) {
            const hItems = await fetchPortVoyagesSegmented(h, fetchFrom, addIsoDays(fetchTo, 14), queryStats, budgetRef);
            hubFetches.push(hItems);
          }
          mergeExtendedItems(hubFetches.flat(), "port_query");
          await recoverCandidateVoyages((e) => e.rotation_evidence === "query_pair_only");
          ({ mergedSnap, computed } = buildMergedAndQuery());
        }
      }
    }

    const deferredList = [...queueTracker.deferredMap.values()];
    const deferredByBudgetCount = deferredList.filter((d) => d.reason === "budget_exhausted").length;
    const deferredByQueueCapCount = deferredList.filter((d) => d.reason === "queue_cap_limit").length;
    const candidatesTotal = queueTracker.seenIds.size;
    const candidatesUnresolved = deferredList.length;
    const candidatesProcessed = [...queueTracker.seenIds].filter((id) => !queueTracker.deferredMap.has(id)).length;
    const queueCapReached = deferredByQueueCapCount > 0;
    const allUnfetchedScopes = [...new Set([...budgetRef.exhaustedScopes, ...queueTracker.queueCapScopes])].slice(0, 24);
    const finalBreakdown = {
      ...(computed.incomplete_breakdown || {
        origin_only_fragments: 0,
        destination_only_fragments: 0,
        relevant_incomplete_voyages: computed.incomplete_voyages_count || 0
      }),
      unresolved_rotation_candidates: candidatesUnresolved
    };

    const totalAnyTier =
      (computed.total_found?.direct || 0) +
      (computed.total_found?.transshipment1 || 0) +
      (computed.total_found?.transshipment2 || 0);
    const chunksSucceeded = Math.max(0, queryStats.chunks_queried - queryStats.chunks_failed);
    const allFailed = queryStats.chunks_queried > 0 && queryStats.chunks_failed >= queryStats.chunks_queried && queryStats.cache_hits === 0;
    const dataCompleteness = allFailed
      ? (snap?.voyages?.length ? "stale_snapshot_fallback" : "api_failed")
      : budgetRef.exhausted
        ? (totalAnyTier > 0 ? "partial_budget_exhausted" : "budget_exhausted_empty")
        : (queryStats.chunks_failed > 0 || (computed.incomplete_voyages_count || 0) > 0 || candidatesUnresolved > 0 || (computed.query_pair_only_schedules_count || 0) > 0
          ? (queueCapReached && queryStats.chunks_failed === 0 && totalAnyTier > 0 ? "partial_queue_capped" : "partial")
          : "complete");

    const result = {
      ...computed,
      incomplete_breakdown: finalBreakdown,
      query_window: {
        date_from: effFrom,
        date_to: clampedTo,
        span_days: Math.max(1, diffIsoDays(effFrom, clampedTo) + 1),
        mode: needsWindowFetch ? "live_segmented_merged" : "live_supplemental_merged",
        supplemental_partial_fleet: partialFleet,
        dynamic_hubs_probed: dynamicHubsProbed,
        chunks_queried: queryStats.chunks_queried,
        chunks_succeeded: chunksSucceeded,
        chunks_failed: queryStats.chunks_failed,
        cache_hits: queryStats.cache_hits,
        budget_used: budgetRef.used,
        budget_max: budgetRef.max,
        budget_exhausted: Boolean(budgetRef.exhausted),
        unfetched_scopes: allUnfetchedScopes,
        query_pair_only_count: computed.query_pair_only_count || 0,
        query_pair_only_schedules_count: computed.query_pair_only_schedules_count || 0,
        full_rotation_recovered_count: recoveryStats.v21Recovered + recoveryStats.ebusRecovered,
        ebus_recovered_count: recoveryStats.ebusRecovered,
        ebus_error_count: recoveryStats.ebusErrors,
        candidates_total: candidatesTotal,
        candidates_processed: candidatesProcessed,
        candidates_unresolved: candidatesUnresolved,
        deferred_by_budget: deferredByBudgetCount,
        deferred_by_queue_cap: deferredByQueueCapCount,
        queue_cap_reached: queueCapReached,
        recovery_queue: {
          candidates_total: candidatesTotal,
          candidates_processed: candidatesProcessed,
          candidates_live_fetched: queueTracker.processedIds.size,
          candidates_cached_reused: queueTracker.cachedReusedIds.size,
          candidates_succeeded: queueTracker.succeededIds.size,
          candidates_unresolved: candidatesUnresolved,
          deferred_by_budget: deferredByBudgetCount,
          deferred_by_queue_cap: deferredByQueueCapCount,
          queue_cap_reached: queueCapReached,
          batch_limit: defaultRecoveryBatchMax,
          deferred_candidates: deferredList.slice(0, 24)
        },
        partial_failure: queryStats.chunks_failed > 0,
        all_failed: allFailed,
        error_codes: [...queryStats.error_codes],
        data_completeness: dataCompleteness,
        incomplete_voyages_count: computed.incomplete_voyages_count || 0,
        incomplete_breakdown: finalBreakdown,
        imprecise_date_transfers_skipped: computed.imprecise_date_transfers_skipped || 0,
        ambiguous_schedules_count: computed.ambiguous_schedules_count || 0,
        merged_voyages_count: mergedSnap.voyages.length,
        warnings: queryStats.warnings
      }
    };

    if (queryStats.chunks_failed === 0 && !budgetRef.exhausted && candidatesUnresolved === 0) {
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

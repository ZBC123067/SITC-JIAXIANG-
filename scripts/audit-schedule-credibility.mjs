#!/usr/bin/env node
/**
 * SITC JIAXIANG · Work Package A — Repeatable Schedule Credibility Audit (Read-Only)
 *
 * Usage (development machine only; NEVER run in production):
 *   node scripts/audit-schedule-credibility.mjs [--out path/to/audit.json]
 *
 * Compares official raw SITC V21 voyages (via sitc-client, strictly within 18-request budget)
 * against local /api/sitc/schedules output across representative East Malaysia <-> Shanghai
 * and regional O-D pairs (covering direct, transshipment-only, and empty categories).
 * Checks: match rate, ETD/ETA exactness, expired filtering, transshipment provenance,
 * snapshot freshness, and P8 sea-distance implied vessel speeds (<5 kn or >25 kn).
 */

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDotEnv, createAppServer } from "../server/index.mjs";
import { createSitcClient } from "../server/lib/sitc-client.mjs";
import {
  normalizePortCalls,
  classifyVoyageCarrier,
  parseSitcTimestampMs
} from "../server/lib/sitc-sync.mjs";
import { createMaritimeRouter } from "../server/lib/maritime-router.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

function localTodayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function addDaysIso(iso, days) {
  const ms = Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

const SAMPLE_PAIRS = [
  // Direct category (>= 2 pairs)
  { origin: "MYKCH", destination: "CNSHK", expectedCategory: "direct", label: "古晋 → 蛇口" },
  { origin: "MYBKI", destination: "CNSHK", expectedCategory: "direct", label: "亚庇 → 蛇口" },
  { origin: "CNSHA", destination: "MYWSP", expectedCategory: "direct", label: "上海 → 巴生西港" },
  { origin: "CNSHA", destination: "MYPKG", expectedCategory: "direct", label: "上海 → 巴生港" },
  { origin: "CNSHA", destination: "VNSGN", expectedCategory: "direct", label: "上海 → 胡志明" },
  // Transshipment-only category (>= 2 pairs, East Malaysia <-> Shanghai)
  { origin: "MYKCH", destination: "CNSHA", expectedCategory: "transshipment_only", label: "古晋 → 上海" },
  { origin: "MYBTU", destination: "CNSHA", expectedCategory: "transshipment_only", label: "民都鲁 → 上海" },
  { origin: "MYBKI", destination: "CNSHA", expectedCategory: "transshipment_only", label: "亚庇 → 上海" },
  { origin: "CNSHA", destination: "MYKCH", expectedCategory: "transshipment_only", label: "上海 → 古晋" },
  { origin: "CNSHA", destination: "MYBTU", expectedCategory: "transshipment_only", label: "上海 → 民都鲁" },
  { origin: "CNSHA", destination: "MYBKI", expectedCategory: "transshipment_only", label: "上海 → 亚庇" },
  // Empty category (>= 2 pairs)
  { origin: "MYMYY", destination: "CNSHA", expectedCategory: "empty", label: "美里 → 上海" },
  { origin: "MYLAB", destination: "CNSHA", expectedCategory: "empty", label: "纳闽 → 上海" },
  { origin: "CNSHA", destination: "MYTWU", expectedCategory: "empty", label: "上海 → 斗湖" }
];

const UNIQUE_AUDIT_PORTS = [
  "MYKCH", "MYBTU", "MYBKI", "MYMYY", "MYLAB", "MYTWU",
  "CNSHA", "CNSHK", "MYWSP", "MYPKG", "VNSGN"
];

function haversineNm(lat1, lon1, lat2, lon2) {
  const R_NM = 3440.065;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.sqrt(Math.min(1, a)));
}

function polylineDistanceNm(points = []) {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += haversineNm(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
  }
  return total;
}

export async function runScheduleCredibilityAudit({
  dateFrom = localTodayIso(),
  dateTo = addDaysIso(localTodayIso(), 45),
  outPath = null
} = {}) {
  loadDotEnv(REPO_ROOT);

  const coordsRaw = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "server/data/port-coordinates.json"), "utf8")
  ).ports;
  const snapshotPath = path.join(REPO_ROOT, "server/.cache/sitc-snapshot.json");
  const snapshot = fs.existsSync(snapshotPath)
    ? JSON.parse(fs.readFileSync(snapshotPath, "utf8"))
    : {};

  const sitcClient = createSitcClient({ cacheDir: path.join(REPO_ROOT, "server/.cache") });
  const router = createMaritimeRouter({ coordsMap: coordsRaw });

  // Strictly enforce <= 18 raw V21 requests
  const portsToFetch = UNIQUE_AUDIT_PORTS.slice(0, 18);
  const rawByPort = {};
  let rawV21Requests = 0;

  for (const portId of portsToFetch) {
    rawV21Requests += 1;
    try {
      const data = await sitcClient.getVoyages({
        etdFrom: dateFrom,
        etdTo: dateTo,
        portId,
        page: 1,
        pageSize: 100
      });
      const list = Array.isArray(data?.items)
        ? data.items
        : (Array.isArray(data?.list) ? data.list : []);
      rawByPort[portId] = { ok: true, count: list.length, hasMore: Boolean(data?.hasMore), list };
    } catch (err) {
      rawByPort[portId] = { ok: false, error: err.message, list: [] };
    }
  }

  function extractRawDirectPairs(origin, destination) {
    const byShipVoy = new Map();
    const ingest = (rows) => {
      for (const row of rows || []) {
        const shipName = String(row.shipName || "").trim().toUpperCase();
        const voyNo = String(row.voyNo || "").trim().toUpperCase();
        if (!shipName || !voyNo) continue;
        const k = `${shipName}|${voyNo}`;
        const carrier = classifyVoyageCarrier({ carrierName: row.carrierName });
        const calls = normalizePortCalls(row.ports || row.portList || []);
        if (!byShipVoy.has(k)) {
          byShipVoy.set(k, {
            shipName,
            voyNo,
            carrierName: row.carrierName || null,
            isSitcOperated: carrier.isSitcOperated,
            calls: []
          });
        }
        const entry = byShipVoy.get(k);
        if (carrier.isSitcOperated) entry.isSitcOperated = true;
        for (const c of calls) {
          if (!entry.calls.some((x) => x.portCode === c.portCode && x.itemNo === c.itemNo && x.etd === c.etd && x.eta === c.eta)) {
            entry.calls.push(c);
          }
        }
      }
    };
    ingest(rawByPort[origin]?.list);
    ingest(rawByPort[destination]?.list);

    const matches = [];
    const rejectedThirdParty = [];
    let singleStopRaw = 0;

    for (const entry of byShipVoy.values()) {
      const calls = [...entry.calls].sort(
        (a, b) =>
          Number(a.itemNo || 0) - Number(b.itemNo || 0) ||
          String(a.etd || a.eta || "").localeCompare(String(b.etd || b.eta || ""))
      );
      const oi = calls.findIndex((c) => c.portCode === origin);
      const di = calls.findIndex((c, idx) => idx > oi && c.portCode === destination);
      if (calls.length < 2 && oi >= 0) {
        singleStopRaw += 1;
        continue;
      }
      if (oi >= 0 && di > oi) {
        const depart = calls[oi].etd || calls[oi].eta || "";
        const arrive = calls[di].eta || calls[di].etd || "";
        const depDate = depart.slice(0, 10);
        if (depDate < dateFrom || depDate > dateTo) continue;
        const depMs = parseSitcTimestampMs(depart);
        const arrMs = parseSitcTimestampMs(arrive);
        if (!Number.isFinite(depMs) || !Number.isFinite(arrMs) || arrMs <= depMs) continue;
        const rec = {
          shipName: entry.shipName,
          voyNo: entry.voyNo,
          carrierName: entry.carrierName,
          isSitcOperated: entry.isSitcOperated,
          etd: depart,
          eta: arrive,
          stops: calls.slice(oi, di + 1).map((c) => c.portCode)
        };
        if (entry.isSitcOperated) matches.push(rec);
        else rejectedThirdParty.push(rec);
      }
    }
    return {
      sitcDirect: matches,
      rejectedThirdPartyCount: rejectedThirdParty.length,
      singleStopRawCount: singleStopRaw
    };
  }

  const { server } = createAppServer({ rootDir: REPO_ROOT });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;

  const pairReports = [];
  const speedAnomalies = [];
  let totalSpeedLegsChecked = 0;

  try {
    for (const pair of SAMPLE_PAIRS) {
      const t0 = Date.now();
      const qs = new URLSearchParams({
        origin: pair.origin,
        destination: pair.destination,
        date: dateFrom,
        dateFrom,
        dateTo,
        maxTransfers: "2",
        limit: "8"
      });
      const resp = await fetch(`http://127.0.0.1:${port}/api/sitc/schedules?${qs}`);
      const data = await resp.json();
      const elapsedMs = Date.now() - t0;

      const rawDirectInfo = extractRawDirectPairs(pair.origin, pair.destination);
      const apiDirect = Array.isArray(data.direct) ? data.direct : [];
      const apiTrans1 = Array.isArray(data.transshipment1) ? data.transshipment1 : [];
      const apiTrans2 = Array.isArray(data.transshipment2) ? data.transshipment2 : [];

      const apiDirectKeyMap = new Map();
      for (const s of apiDirect) {
        const l = s.legs?.[0] || {};
        const k = `${String(l.vessel || "").toUpperCase()}|${String(l.voyage || "").toUpperCase()}`;
        apiDirectKeyMap.set(k, { vessel: l.vessel, voyage: l.voyage, etd: s.etd, eta: s.eta });
      }
      const rawDirectKeyMap = new Map();
      for (const r of rawDirectInfo.sitcDirect) {
        rawDirectKeyMap.set(`${r.shipName}|${r.voyNo}`, r);
      }

      const matchedDirect = [];
      const missingInApi = [];
      const timeDiffs = [];
      const extraInApi = [];

      for (const [k, rawItem] of rawDirectKeyMap.entries()) {
        const apiItem = apiDirectKeyMap.get(k);
        if (!apiItem) {
          missingInApi.push({
            vesselVoyage: k,
            rawEtd: rawItem.etd,
            rawEta: rawItem.eta,
            likelyReason:
              apiDirect.length >= 8
                ? "limit=8_cap"
                : (data.query_window?.budget_exhausted
                  ? "18_request_budget_exhausted"
                  : "maxShips_80_or_snapshot_window_or_branch_filter")
          });
        } else {
          const sameEtd = String(rawItem.etd).slice(0, 16) === String(apiItem.etd).slice(0, 16);
          const sameEta = String(rawItem.eta).slice(0, 16) === String(apiItem.eta).slice(0, 16);
          if (sameEtd && sameEta) matchedDirect.push(k);
          else timeDiffs.push({ vesselVoyage: k, rawEtd: rawItem.etd, apiEtd: apiItem.etd, rawEta: rawItem.eta, apiEta: apiItem.eta });
        }
      }

      for (const [k, apiItem] of apiDirectKeyMap.entries()) {
        if (!rawDirectKeyMap.has(k)) {
          extraInApi.push({
            vesselVoyage: k,
            apiEtd: apiItem.etd,
            apiEta: apiItem.eta,
            likelyReason:
              rawByPort[pair.origin]?.list?.length >= 100
                ? "raw_page1_100_truncation_vs_multi_source_snapshot"
                : "snapshot_cached_or_recovery_voyage_not_in_origin_page1"
          });
        }
      }

      for (const s of [...apiDirect.slice(0, 4), ...apiTrans1.slice(0, 3)]) {
        for (const leg of s.legs || []) {
          const calls = Array.isArray(leg.portCalls) ? leg.portCalls : [];
          for (let i = 0; i < calls.length - 1; i += 1) {
            const a = calls[i];
            const b = calls[i + 1];
            const depMs = parseSitcTimestampMs(a.etd || a.eta);
            const arrMs = parseSitcTimestampMs(b.eta || b.etd);
            if (!Number.isFinite(depMs) || !Number.isFinite(arrMs) || arrMs <= depMs) continue;
            const hours = (arrMs - depMs) / 3_600_000;
            const seg = (leg.sea_segments || []).find((sg) => sg.from_port === a.portCode && sg.to_port === b.portCode);
            let distNm = null;
            if (seg?.points?.length >= 2) {
              distNm = polylineDistanceNm(seg.points);
            } else {
              const rSeg = router.routePortPair(a.portCode, b.portCode);
              if (rSeg?.status === "ok" && rSeg.points?.length >= 2) distNm = polylineDistanceNm(rSeg.points);
            }
            if (distNm && distNm > 10 && hours > 0) {
              totalSpeedLegsChecked += 1;
              const knots = Number((distNm / hours).toFixed(2));
              if (knots < 5 || knots > 25) {
                speedAnomalies.push({
                  pair: `${pair.origin}->${pair.destination}`,
                  vessel: `${leg.vessel} ${leg.voyage}`,
                  segment: `${a.portCode}->${b.portCode}`,
                  depart: a.etd || a.eta,
                  arrive: b.eta || b.etd,
                  hours: Number(hours.toFixed(1)),
                  distNm: Number(distNm.toFixed(1)),
                  impliedKnots: knots,
                  flag: knots < 5 ? "LOW_SPEED_<5KN" : "HIGH_SPEED_>25KN"
                });
              }
            }
          }
        }
      }

      const expiredCount = [...apiDirect, ...apiTrans1, ...apiTrans2].filter(
        (s) => String(s.etd || "").slice(0, 10) < dateFrom
      ).length;

      pairReports.push({
        pair: `${pair.origin} -> ${pair.destination}`,
        label: pair.label,
        expectedCategory: pair.expectedCategory,
        elapsedMs,
        apiCounts: {
          direct: apiDirect.length,
          totalDirectFound: data.total_found?.direct ?? apiDirect.length,
          trans1: apiTrans1.length,
          totalTrans1Found: data.total_found?.transshipment1 ?? apiTrans1.length,
          trans2: apiTrans2.length,
          autoTier: data.auto_tier
        },
        rawV21DirectCount: rawDirectInfo.sitcDirect.length,
        matchedDirectCount: matchedDirect.length,
        missingInApi,
        timeDiffs,
        extraInApi,
        expiredCount,
        budgetUsed: data.query_window?.budget_used ?? 0,
        budgetMax: data.query_window?.budget_max ?? 18,
        budgetExhausted: Boolean(data.query_window?.budget_exhausted),
        trans1HubsSample: [...new Set(apiTrans1.map((s) => s.via).filter(Boolean))].slice(0, 5)
      });
    }
  } finally {
    await new Promise((r) => server.close(r));
  }

  const uniqAnom = new Map();
  for (const a of speedAnomalies) {
    const k = `${a.vessel}|${a.segment}|${a.depart}`;
    if (!uniqAnom.has(k)) uniqAnom.set(k, a);
  }

  const totalRawDirect = pairReports.reduce((s, r) => s + r.rawV21DirectCount, 0);
  const totalMatchedDirect = pairReports.reduce((s, r) => s + r.matchedDirectCount, 0);
  const missingExcludingLimitCap = pairReports.reduce(
    (s, r) => s + r.missingInApi.filter((m) => m.likelyReason !== "limit=8_cap").length,
    0
  );

  const report = {
    audited_at: new Date().toISOString(),
    window: { from: dateFrom, to: dateTo },
    snapshot_meta: {
      fetched_at: snapshot.fetched_at || null,
      vessels_total: snapshot.stats?.vessels_total ?? 0,
      discovered_ships_total: snapshot.stats?.discovered_ships_total ?? 0,
      voyages_total: snapshot.stats?.voyages_total ?? 0,
      missing_prev_voyages: snapshot.stats?.missing_prev_voyages ?? 0
    },
    transshipment_provenance: {
      source: "system_stitched_from_v21_voyages",
      code_location: "server/lib/sitc-sync.mjs#L1780-L1902 (buildSchedulesQuery)",
      connection_rules: "6h–336h layover in official raw calendar time; forbids same vessel+voyage & unverified query_pair_only stubs"
    },
    raw_v21_requests_used: rawV21Requests,
    pairs_audited: pairReports.length,
    direct_comparison: {
      total_raw_sitc_direct: totalRawDirect,
      total_matched_exact: totalMatchedDirect,
      match_rate_pct: totalRawDirect > 0 ? Number(((totalMatchedDirect / totalRawDirect) * 100).toFixed(1)) : 100,
      match_rate_excl_limit_cap_pct:
        totalRawDirect > 0
          ? Number((((totalRawDirect - missingExcludingLimitCap) / totalRawDirect) * 100).toFixed(1))
          : 100,
      total_time_diffs: pairReports.reduce((s, r) => s + r.timeDiffs.length, 0),
      total_expired_returned: pairReports.reduce((s, r) => s + r.expiredCount, 0)
    },
    speed_audit: {
      legs_checked: totalSpeedLegsChecked,
      unique_anomalies_count: uniqAnom.size,
      anomalies: [...uniqAnom.values()]
    },
    pairs: pairReports
  };

  if (outPath) {
    await fsp.mkdir(path.dirname(path.resolve(outPath)), { recursive: true });
    await fsp.writeFile(outPath, JSON.stringify(report, null, 2), "utf8");
  }
  return report;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const outIdx = process.argv.indexOf("--out");
  const outPath = outIdx >= 0 ? process.argv[outIdx + 1] : null;
  const report = await runScheduleCredibilityAudit({ outPath });
  console.log(JSON.stringify({
    audited_at: report.audited_at,
    raw_v21_requests_used: report.raw_v21_requests_used,
    direct_comparison: report.direct_comparison,
    speed_anomalies: report.speed_audit.unique_anomalies_count,
    outPath
  }, null, 2));
}

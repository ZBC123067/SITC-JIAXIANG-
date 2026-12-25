import { chinaDay } from "../server/lib/china-day.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { execFileSync } from "node:child_process";

import {
  normalizePortCalls,
  normalizeDateTime,
  parseSitcTimestampMs,
  hasCalendarTimePrecision,
  mergePortCalls,
  splitVoyagePortCallBranches,
  classifyVoyageCarrier,
  isSitcOperatedVoyage,
  createSitcSyncService
} from "../server/lib/sitc-sync.mjs";
import { createSitcClient, SitcApiError } from "../server/lib/sitc-client.mjs";
import { createEbusinessClient } from "../server/lib/ebusiness-client.mjs";
import { createAppServer } from "./helpers/live.mjs";

test("normalizeDateTime converts Java LocalDateTime array and comma strings to ISO 8601", () => {
  assert.equal(normalizeDateTime([2026, 12, 10, 14, 0]), "2026-12-10T14:00:00");
  assert.equal(normalizeDateTime("2026,12,9,16,0"), "2026-12-09T16:00:00");
  assert.equal(normalizeDateTime("2026-12-15T10:00:00"), "2026-12-15T10:00:00");
  assert.equal(normalizeDateTime(null), null);
});

test("normalizePortCalls sorts by itemNo, normalizes portId, and deduplicates midnight placeholders", () => {
  const raw = [
    { itemNo: 3, portId: "CNSHK", portName: "SHEKOU", etd: "2026-12-13T12:00:00", eta: "2026-12-12T15:00:00" },
    { itemNo: 1, portId: "CNQZH", portName: "QINZHOU", etd: "2026-12-09T22:00:00", eta: "2026-12-09T03:00:00" },
    { itemNo: 1, portId: "CNQZH", portName: "QINZHOU", etd: "2026-12-09T00:00:00", eta: "2026-12-09T00:00:00" },
    { itemNo: 2, portCode: "CNNSA", portName: "NANSHA", etd: "2026-12-12T05:00:00", eta: "2026-12-11T02:00:00" }
  ];
  const calls = normalizePortCalls(raw);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map((c) => [c.itemNo, c.portCode]), [
    [1, "CNQZH"],
    [2, "CNNSA"],
    [3, "CNSHK"]
  ]);
  assert.equal(calls[0].etd, "2026-12-09T22:00:00");
  assert.equal(calls[0].ata, null);
  assert.equal(calls[0].atd, null);
});

test("isSitcOperatedVoyage distinguishes SITC from third-party carriers", () => {
  assert.equal(isSitcOperatedVoyage({ carrierName: "SITC", shipName: "NYK FUTAGO" }), true);
  assert.equal(isSitcOperatedVoyage({ carrierName: "SITC CONTAINER LINES", shipName: "SITC XIN" }), true);
  assert.equal(isSitcOperatedVoyage({ carrierName: "EVERGREEN SHIPPING", shipName: "EVER CLEVER" }), false);
  assert.equal(isSitcOperatedVoyage({ carrierName: "深圳外订舱", shipName: "SITC HAKATA" }), false);
  assert.equal(isSitcOperatedVoyage({ carrierName: "青岛海利安", shipName: "SITC RENDE" }), false);
  assert.equal(isSitcOperatedVoyage({ carrierName: "海伦达贸易", shipName: "SITC YOKKAICHI" }), false);
});

test("SitcClient enforces 90-day voyages window and unconfigured check", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sitc-test-"));
  try {
    const client = createSitcClient({ clientId: "", clientSecret: "", cacheDir: tmp });
    assert.equal(client.isConfigured(), false);
    await assert.rejects(
      () => client.getVoyages({ etdFrom: "2026-01-01", etdTo: "2026-06-01" }),
      (err) => err instanceof SitcApiError && err.code === "WINDOW_EXCEEDS_90_DAYS"
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("SitcSyncService builds direct and 1-transfer schedules from real portCalls and preserves cache on API failure", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sitc-sync-"));
  let failMode = false;

  const mockClient = {
    isConfigured: () => true,
    async getAuthMeta() { return { configured: true, tokenValid: true }; },
    async getShips() {
      if (failMode) throw new Error("Simulated SITC API outage");
      return { items: [{ shipCode: "SHK", shipName: "SITC HAKATA", imoId: "9999999" }] };
    },
    async getCities({ countryCode } = {}) {
      if (failMode) throw new Error("Simulated SITC API outage");
      if (countryCode === "MY") return { items: [{ cityCode: "MYKCH", cityName: "KUCHING, SARAWAK", cityNameCn: "古晋", countryCode: "MY" }] };
      if (countryCode === "VN") return { items: [{ cityCode: "VNSGN", cityName: "HO CHI MINH", cityNameCn: "胡志明", countryCode: "VN" }] };
      if (countryCode === "CN") return { items: [{ cityCode: "CNSHA", cityName: "SHANGHAI", cityNameCn: "上海", countryCode: "CN" }] };
      return { items: [] };
    },
    async getVoyages({ portId, shipName } = {}) {
      if (failMode) throw new Error("Simulated SITC API outage");
      if (portId === "MYKCH") {
        return { items: [{ shipName: "SITC HAKATA", shipCode: "SHK", voyNo: "2631N", carrierName: "SITC" }] };
      }
      if (portId === "VNSGN") {
        return { items: [{ shipName: "SITC SHANGHAI", shipCode: "SSH", voyNo: "2635N", carrierName: "SITC" }] };
      }
      if (shipName === "SITC HAKATA") {
        return {
          items: [{
            shipName: "SITC HAKATA",
            shipCode: "SHK",
            voyNo: "2631N",
            carrierName: "SITC",
            etd: "2026-12-15T10:00:00",
            eta: "2026-12-22T08:00:00",
            ports: [
              { itemNo: 1, portId: "MYKCH", portName: "KUCHING", etd: "2026-12-15T10:00:00", eta: "2026-12-15T06:00:00" },
              { itemNo: 2, portId: "VNSGN", portName: "HO CHI MINH", etd: "2026-12-18T12:00:00", eta: "2026-12-18T02:00:00" },
              { itemNo: 3, portId: "CNSHK", portName: "SHEKOU", etd: "2026-12-22T18:00:00", eta: "2026-12-22T08:00:00" }
            ]
          }]
        };
      }
      if (shipName === "SITC SHANGHAI") {
        return {
          items: [{
            shipName: "SITC SHANGHAI",
            shipCode: "SSH",
            voyNo: "2635N",
            carrierName: "SITC",
            etd: "2026-12-19T10:00:00",
            eta: "2026-12-25T09:00:00",
            ports: [
              { itemNo: 1, portId: "VNSGN", portName: "HO CHI MINH", etd: "2026-12-19T10:00:00", eta: "2026-12-19T01:00:00" },
              { itemNo: 2, portId: "CNSHA", portName: "SHANGHAI", etd: "2026-12-25T16:00:00", eta: "2026-12-25T09:00:00" }
            ]
          }]
        };
      }
      return { items: [] };
    }
  };

  try {
    const sync = createSitcSyncService({
      client: mockClient,
      coordFilePath: path.resolve(process.cwd(), "server/data/port-coordinates.json"),
      cacheDir: tmp
    });

    const first = await sync.syncNow({ force: true });
    assert.equal(first.error, undefined);
    assert.equal(first.snapshot.voyages.length, 2);
    assert.equal(first.snapshot.capabilities.actual_port_events, false);
    assert.equal(first.snapshot.capabilities.ais_realtime_position, false);

    const directRes = sync.buildSchedulesQuery(first.snapshot, { origin: "MYKCH", destination: "CNSHK", date: "2026-12-15" });
    assert.equal(directRes.direct.length, 1);
    assert.equal(directRes.direct[0].legs[0].portCalls.length, 3);

    const tsRes = sync.buildSchedulesQuery(first.snapshot, { origin: "MYKCH", destination: "CNSHA", date: "2026-12-15" });
    assert.equal(tsRes.direct.length, 0);
    assert.equal(tsRes.transshipment.length, 1);
    assert.equal(tsRes.transshipment[0].via, "VNSGN");

    // Simulate outage: valid previous cache MUST be preserved with stale_on_error
    failMode = true;
    const failed = await sync.syncNow({ force: true });
    assert.ok(failed.error);
    assert.equal(failed.meta.data_status, "stale_on_error");
    assert.equal(failed.snapshot.voyages.length, 2);

    // Verify HTTP server endpoints + security blocking
    const { server } = createAppServer({ rootDir: process.cwd(), syncService: sync, client: mockClient });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const net = await (await fetch(`${base}/api/sitc/live/network`)).json();
      assert.equal(net.ok, true);
      assert.equal(net.data_status, "stale_on_error");
      assert.equal(net.capabilities.ais_realtime_position, false);

      const portRes = await (await fetch(`${base}/api/sitc/live/ports/MYKCH`)).json();
      assert.equal(portRes.ok, true);
      assert.equal(portRes.calls[0].ata, null);
      assert.equal(portRes.calls[0].next_port.portCode, "VNSGN");

      const blockedEnv = await fetch(`${base}/.env`);
      assert.equal(blockedEnv.status, 404);
      const blockedServer = await fetch(`${base}/server/index.mjs`);
      assert.equal(blockedServer.status, 404);
      const indexResp = await fetch(`${base}/index.html`);
      assert.equal(indexResp.status, 200);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("buildSchedulesQuery covers all 12 routing scenarios including true 2-transshipment, gap bounds, time errors, same ship diff voyage, and carrier filtering", async () => {
  const sync = createSitcSyncService({
    client: {},
    coordFilePath: path.resolve(process.cwd(), "server/data/port-coordinates.json"),
    cacheDir: os.tmpdir()
  });

  const makeVoyage = (vessel, voy, carrier, calls) => ({
    voyage_id: `${vessel}|${voy}`,
    vessel_name: vessel,
    vessel_code: vessel.slice(0, 3),
    voyage_number: voy,
    carrier_name: carrier,
    is_sitc_operated: carrier === "SITC",
    source: "sitc_ilog_voyages",
    port_calls: calls
  });

  const snap = {
    fetched_at: "2026-12-12T00:00:00Z",
    voyages: [
      // 1 & 4: Direct + Multi-stop single voyage without counting intermediate stops as extra transfers
      makeVoyage("SITC RIZHAO", "2633N", "SITC", [
        { itemNo: 1, portCode: "MYKCH", eta: "2026-12-10T08:00:00", etd: "2026-12-10T14:00:00" },
        { itemNo: 2, portCode: "MYBTU", eta: "2026-12-11T08:00:00", etd: "2026-12-11T16:00:00" },
        { itemNo: 3, portCode: "CNNSA", eta: "2026-12-18T19:00:00", etd: "2026-12-19T05:00:00" },
        { itemNo: 4, portCode: "CNSHK", eta: "2026-12-19T11:00:00", etd: "2026-12-19T19:00:00" }
      ]),
      // 11: Same vessel, next voyage (2634S) returning CNNSA -> VNSGN -> IDBAT
      makeVoyage("SITC RIZHAO", "2634S", "SITC", [
        { itemNo: 1, portCode: "CNNSA", eta: "2026-12-19T02:00:00", etd: "2026-12-19T12:00:00" },
        { itemNo: 2, portCode: "VNSGN", eta: "2026-12-23T03:00:00", etd: "2026-12-23T18:00:00" }
      ]),
      // 3: Third leg for 2-transshipment MYKCH -> CNNSA -> PHMNN -> CNSHA (plus 10: faster T/S alternative)
      makeVoyage("SITC BOOM", "2638S", "SITC", [
        { itemNo: 1, portCode: "CNNSA", eta: "2026-12-21T08:00:00", etd: "2026-12-21T14:00:00" },
        { itemNo: 2, portCode: "PHMNN", eta: "2026-12-23T14:00:00", etd: "2026-12-23T22:00:00" }
      ]),
      makeVoyage("SITC SINGAPORE", "2626N", "SITC", [
        { itemNo: 1, portCode: "PHMNN", eta: "2026-12-24T04:00:00", etd: "2026-12-24T14:00:00" },
        { itemNo: 2, portCode: "CNSHA", eta: "2026-12-30T01:00:00", etd: "2026-12-30T14:00:00" }
      ]),
      // Slower alternative 2-T/S via VNSGN -> CNSHA
      makeVoyage("SITC WENDE", "2701N", "SITC", [
        { itemNo: 1, portCode: "VNSGN", eta: "2027-01-01T12:00:00", etd: "2027-01-02T15:00:00" },
        { itemNo: 2, portCode: "CNSHA", eta: "2027-01-10T18:00:00", etd: "2027-01-11T08:00:00" }
      ]),
      // 5 & 6: Boundary checks for minTransferHours = 6h at MYPKG (5.5h rejected, 6.0h accepted)
      makeVoyage("FEEDER ONE", "2601N", "SITC", [
        { itemNo: 1, portCode: "THLCH", eta: "2026-12-20T06:00:00", etd: "2026-12-20T10:00:00" },
        { itemNo: 2, portCode: "MYPKG", eta: "2026-12-22T10:00:00", etd: "2026-12-22T16:00:00" }
      ]),
      makeVoyage("TOO TIGHT", "2602N", "SITC", [
        { itemNo: 1, portCode: "MYPKG", eta: "2026-12-22T12:00:00", etd: "2026-12-22T15:30:00" }, // 5.5h after 10:00
        { itemNo: 2, portCode: "KRPUS", eta: "2026-12-28T10:00:00", etd: "2026-12-28T18:00:00" }
      ]),
      makeVoyage("EXACT GAP", "2603N", "SITC", [
        { itemNo: 1, portCode: "MYPKG", eta: "2026-12-22T12:00:00", etd: "2026-12-22T16:00:00" }, // exact 6.0h after 10:00
        { itemNo: 2, portCode: "KRPUS", eta: "2026-12-29T10:00:00", etd: "2026-12-29T18:00:00" }
      ]),
      // 7 & 8: Missing ETA/ETD and reversed intra-voyage timestamps
      makeVoyage("MISSING TIME", "2604N", "SITC", [
        { itemNo: 1, portCode: "VNHPH", eta: null, etd: null },
        { itemNo: 2, portCode: "JPTYO", eta: "2026-12-25T10:00:00", etd: "2026-12-25T18:00:00" }
      ]),
      makeVoyage("REVERSED TIME", "2605N", "SITC", [
        { itemNo: 1, portCode: "VNHPH", eta: "2026-12-25T10:00:00", etd: "2026-12-25T18:00:00" },
        { itemNo: 2, portCode: "JPTYO", eta: "2026-12-24T08:00:00", etd: "2026-12-24T12:00:00" }
      ]),
      // 9: Duplicate identical voyage
      makeVoyage("SITC RIZHAO", "2633N", "SITC", [
        { itemNo: 1, portCode: "MYKCH", eta: "2026-12-10T08:00:00", etd: "2026-12-10T14:00:00" },
        { itemNo: 2, portCode: "MYBTU", eta: "2026-12-11T08:00:00", etd: "2026-12-11T16:00:00" },
        { itemNo: 3, portCode: "CNNSA", eta: "2026-12-18T19:00:00", etd: "2026-12-19T05:00:00" },
        { itemNo: 4, portCode: "CNSHK", eta: "2026-12-19T11:00:00", etd: "2026-12-19T19:00:00" }
      ]),
      // 12: Third-party office carrier MUST be excluded
      makeVoyage("OTHER CARRIER", "9999X", "深圳外订舱", [
        { itemNo: 1, portCode: "MYKCH", eta: "2026-12-10T01:00:00", etd: "2026-12-10T05:00:00" },
        { itemNo: 2, portCode: "CNSHA", eta: "2026-12-15T08:00:00", etd: "2026-12-15T12:00:00" }
      ])
    ]
  };

  // Case 1, 4, 9, 12: Direct deduplicated, multi-stop preserves all 4 stops with 0 transfers, non-SITC excluded
  const direct = sync.buildSchedulesQuery(snap, { origin: "MYKCH", destination: "CNSHK", date: "2026-12-10" });
  assert.equal(direct.direct.length, 1);
  assert.equal(direct.direct[0].transfers, 0);
  assert.equal(direct.direct[0].legs[0].portCalls.length, 4);

  // Case 2 & 11: Same ship different voyages MYKCH -> VNSGN (1 transfer via CNNSA, RIZHAO 2633N -> RIZHAO 2634S, 17h wait)
  const oneStop = sync.buildSchedulesQuery(snap, { origin: "MYKCH", destination: "VNSGN", date: "2026-12-10" });
  assert.equal(oneStop.direct.length, 0);
  assert.equal(oneStop.transshipment1.length, 1);
  assert.equal(oneStop.transshipment1[0].legs[0].voyage, "2633N");
  assert.equal(oneStop.transshipment1[0].legs[1].voyage, "2634S");
  assert.equal(oneStop.transshipment1[0].total_wait_hours, 17);

  // Case 3, 10, 12: True 2-transshipment MYKCH -> CNSHA (non-SITC direct excluded; 2 real 3-leg chains sorted by transit hours)
  const twoStop = sync.buildSchedulesQuery(snap, { origin: "MYKCH", destination: "CNSHA", date: "2026-12-10" });
  assert.equal(twoStop.direct.length, 0);
  assert.equal(twoStop.transshipment1.length, 0);
  assert.equal(twoStop.transshipment2.length, 2);
  assert.deepEqual(twoStop.transshipment2[0].transshipment_ports, ["CNNSA", "PHMNN"]);
  assert.deepEqual(twoStop.transshipment2[0].wait_hours_list, [67, 24]);
  assert.equal(twoStop.transshipment2[0].legs.length, 3);
  assert.equal(twoStop.transshipment2[0].legs[1].waitBeforeHours, 67);
  assert.equal(twoStop.transshipment2[1].via, "CNNSA · VNSGN");

  // Case 5 & 6: Transfer buffer boundary 5.5h rejected, exact 6.0h accepted
  const gapTest = sync.buildSchedulesQuery(snap, { origin: "THLCH", destination: "KRPUS", date: "2026-12-20" });
  assert.equal(gapTest.transshipment1.length, 1);
  assert.equal(gapTest.transshipment1[0].legs[1].voyage, "2603N");
  assert.equal(gapTest.transshipment1[0].total_wait_hours, 6);

  // Case 7 & 8: Missing / reversed timestamps rejected cleanly
  const badTimes = sync.buildSchedulesQuery(snap, { origin: "VNHPH", destination: "JPTYO", date: "2026-12-01" });
  assert.equal(badTimes.direct.length, 0);
});

test("buildSchedulesQuery sorts by ETD ascending within tier, enforces 8-sailing default cap, and queryExtendedSchedules segments >90d windows", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sitc-p4-"));
  const requestedWindows = [];
  const mockClient = {
    isConfigured: () => true,
    async getAuthMeta() { return { configured: true, tokenValid: true }; },
    async getVoyages({ portId, etdFrom, etdTo } = {}) {
      requestedWindows.push({ portId, etdFrom, etdTo });
      // Assert every request chunk obeys <= 85 days (below V21 90-day ceiling)
      const diff = (Date.parse(`${etdTo}T00:00:00Z`) - Date.parse(`${etdFrom}T00:00:00Z`)) / 86_400_000;
      assert.ok(diff <= 85, `Expected chunk <= 85d, got ${diff}d (${etdFrom}..${etdTo})`);

      if (portId === "MYKCH" && etdFrom <= "2027-03-15" && etdTo >= "2027-03-15") {
        return {
          items: [
            // Sails earlier (Mar 02), takes LONGER (10 days) -> must rank BEFORE Mar 05 faster vessel!
            {
              shipName: "SITC EARLY SLOWER",
              shipCode: "SES",
              voyNo: "2702N",
              carrierName: "SITC",
              ports: [
                { itemNo: 1, portId: "MYKCH", portName: "KUCHING", eta: "2027-03-02T04:00:00", etd: "2027-03-02T10:00:00" },
                { itemNo: 2, portId: "CNSHK", portName: "SHEKOU", eta: "2027-03-12T10:00:00", etd: "2027-03-12T18:00:00" }
              ]
            },
            // Sails later (Mar 05), takes SHORTER (4 days)
            {
              shipName: "SITC LATER FASTER",
              shipCode: "SLF",
              voyNo: "2705N",
              carrierName: "SITC",
              ports: [
                { itemNo: 1, portId: "MYKCH", portName: "KUCHING", eta: "2027-03-05T04:00:00", etd: "2027-03-05T10:00:00" },
                { itemNo: 2, portId: "CNSHK", portName: "SHEKOU", eta: "2027-03-09T10:00:00", etd: "2027-03-09T18:00:00" }
              ]
            }
          ],
          hasMore: false
        };
      }
      return { items: [], hasMore: false };
    }
  };

  try {
    const sync = createSitcSyncService({ client: mockClient, dataDir: tmp });
    // Build snapshot with 12 direct voyages to verify max 8 cap and ETD sorting
    const twelveVoyages = Array.from({ length: 12 }, (_, idx) => {
      const day = String(10 + idx).padStart(2, "0");
      const arrDay = String(24 + Math.floor((11 - idx) / 2)).padStart(2, "0");
      return {
        voyage_id: `V_${idx}`,
        vessel_key: `SITC_CAP_${idx}`,
        vessel_name: `SITC CAP ${idx}`,
        voyage_number: `26${day}N`,
        carrier_name: "SITC",
        port_calls: [
          { itemNo: 1, portCode: "MYKCH", portName: "KUCHING", eta: `2026-12-${day}T06:00:00`, etd: `2026-12-${day}T12:00:00` },
          { itemNo: 2, portCode: "CNSHK", portName: "SHEKOU", eta: `2026-12-${arrDay}T08:00:00`, etd: `2026-12-${arrDay}T14:00:00` }
        ]
      };
    });
    const capRes = sync.buildSchedulesQuery(
      { fetched_at: "2026-12-01T00:00:00Z", voyages: twelveVoyages },
      { origin: "MYKCH", destination: "CNSHK", dateFrom: "2026-12-01", dateTo: "2026-12-31" }
    );
    assert.equal(capRes.total_found.direct, 12);
    assert.equal(capRes.direct.length, 8);
    assert.equal(capRes.auto_tier, "direct");
    assert.equal(capRes.direct[0].legs[0].voyage, "2610N");
    assert.equal(capRes.direct[7].legs[0].voyage, "2617N");

    // Extended 180-day live segmented fetch + ETD sort priority check
    const ext = await sync.queryExtendedSchedules(
      { fetched_at: "2026-12-01T00:00:00Z", window: { from: "2026-12-01", to: "2026-12-20" }, voyages: [] },
      { origin: "MYKCH", destination: "CNSHK", dateFrom: "2027-01-01", dateTo: "2027-06-30" }
    );
    assert.equal(ext.query_window.mode, "live_segmented_merged");
    assert.ok(ext.query_window.chunks_queried >= 4, "180-day POL+POD window should be segmented");
    assert.equal(ext.direct.length, 2);
    // Earlier sailing Mar 02 (10d transit) MUST appear before Mar 05 (4d transit)!
    assert.equal(ext.direct[0].legs[0].vessel, "SITC EARLY SLOWER");
    assert.equal(ext.direct[1].legs[0].vessel, "SITC LATER FASTER");
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("P9: parseSitcTimestampMs rejects invalid calendar dates and is invariant across host TZ settings", () => {
  assert.equal(parseSitcTimestampMs("2026-02-30T10:00:00"), null);
  assert.equal(parseSitcTimestampMs("2026-13-01"), null);
  assert.equal(parseSitcTimestampMs("2026-12-20T08:00:00"), Date.UTC(2026, 11, 20, 8, 0, 0));
  assert.equal(parseSitcTimestampMs("2026-12-20T00:00:00Z"), Date.parse("2026-12-20T00:00:00Z"));

  const probeScript = `
    import { parseSitcTimestampMs, createSitcSyncService } from "./server/lib/sitc-sync.mjs";
    const sync = createSitcSyncService({ client: {} });
    const res = sync.buildSchedulesQuery({
      fetched_at: "2026-12-10T00:00:00Z",
      voyages: [{
        voyage_id: "TZ|1", vessel_name: "SITC TZ", voyage_number: "1N", carrier_name: "SITC",
        port_calls: [
          { itemNo: 1, portCode: "MYKCH", eta: "2026-12-10T02:00:00", etd: "2026-12-10T10:00:00" },
          { itemNo: 2, portCode: "CNSHK", eta: "2026-12-14T16:00:00", etd: "2026-12-14T22:00:00" }
        ]
      }]
    }, { origin: "MYKCH", destination: "CNSHK", date: "2026-12-10" });
    console.log(JSON.stringify({ ms: parseSitcTimestampMs("2026-12-10T10:00:00"), h: res.direct[0].total_transit_hours }));
  `;
  const runTz = (tz) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", probeScript], {
    cwd: process.cwd(),
    env: { ...process.env, TZ: tz },
    encoding: "utf8"
  }));
  const utcOut = runTz("UTC");
  const nyOut = runTz("America/New_York");
  const shOut = runTz("Asia/Shanghai");
  assert.deepEqual(utcOut, shOut);
  assert.deepEqual(nyOut, shOut);
  assert.equal(utcOut.h, 102);
});

test("P9: normalizePortCalls never uses alphabetical tie-break on same itemNo and mergePortCalls unions cross-window stops", () => {
  // Real SITC KEELUNG 2629N pattern: CNSHK (Dec 13-14, itemNo 5) precedes CNQZJ (Dec 24-25, itemNo 5) despite 'CNQZJ' < 'CNSHK'
  const keelungCalls = normalizePortCalls([
    { itemNo: 4, portId: "CNNSA", eta: "2026-12-12T04:00:00", etd: "2026-12-13T08:00:00" },
    { itemNo: 5, portId: "CNQZJ", eta: "2026-12-24T17:00:00", etd: "2026-12-25T04:00:00" },
    { itemNo: 5, portId: "CNSHK", eta: "2026-12-13T17:00:00", etd: "2026-12-14T14:00:00" },
    { itemNo: 6, portId: "CNXMN", eta: "2026-12-25T10:00:00", etd: "2026-12-26T08:00:00" }
  ]);
  assert.deepEqual(keelungCalls.map((c) => `${c.itemNo}:${c.portCode}`), [
    "4:CNNSA",
    "5:CNSHK",
    "5:CNQZJ",
    "6:CNXMN"
  ]);

  const merged = mergePortCalls(
    [
      { itemNo: 1, portCode: "CNTAO", eta: "2026-12-10T00:00:00", etd: "2026-12-10T00:00:00" },
      { itemNo: 2, portCode: "CNSHA", eta: "2026-12-12T06:00:00", etd: "2026-12-12T18:00:00" }
    ],
    [
      { itemNo: 1, portCode: "CNTAO", eta: "2026-12-10T04:00:00", etd: "2026-12-10T16:00:00" },
      { itemNo: 3, portCode: "HKHKG", eta: "2026-12-15T08:00:00", etd: "2026-12-15T20:00:00" }
    ]
  );
  assert.deepEqual(merged.map((c) => `${c.itemNo}:${c.portCode}`), ["1:CNTAO", "2:CNSHA", "3:HKHKG"]);
  assert.equal(merged[0].etd, "2026-12-10T16:00:00");
});

test("P9: splitVoyagePortCallBranches isolates conflicting merged services and buildSchedulesQuery forbids intra-vessel cross-branch legs", async () => {
  const coords = JSON.parse(await fs.readFile(path.resolve(process.cwd(), "server/data/port-coordinates.json"), "utf8")).ports;
  // Real SITC TAICANG 2672S mixed China (CNLYG->CNTAO) + Japan-VN (JPTYO..VNHPH) pattern
  const mixedTaicang = [
    { itemNo: 1, portId: "CNLYG", eta: "2026-12-31T21:00:00", etd: "2027-01-01T20:00:00" },
    { itemNo: 1, portId: "JPTYO", eta: "2026-12-31T01:00:00", etd: "2026-12-31T19:00:00" },
    { itemNo: 2, portId: "CNTAO", eta: "2027-01-02T06:00:00", etd: "2027-01-02T23:00:00" },
    { itemNo: 2, portId: "JPYOK", eta: "2026-12-31T20:00:00", etd: "2027-01-01T04:00:00" },
    { itemNo: 3, portId: "JPKWS", eta: "2027-01-01T05:00:00", etd: "2027-01-01T16:00:00" },
    { itemNo: 4, portId: "JPNGO", eta: "2027-01-02T06:00:00", etd: "2027-01-02T20:00:00" }
  ];
  const { branches, hadConflict } = splitVoyagePortCallBranches(mixedTaicang, coords);
  assert.equal(hadConflict, true);
  assert.equal(branches.length, 2);
  assert.deepEqual(branches[0].map((c) => c.portCode), ["JPTYO", "JPYOK", "JPKWS", "JPNGO"]);
  assert.deepEqual(branches[1].map((c) => c.portCode), ["CNLYG", "CNTAO"]);

  // Real SITC KWANGYANG 2640W conflict: 5:JPOSA -> 6:JPUKB -> 7:JPMOJ vs overlapping 5:CNTAG
  const mixedKwang = [
    { itemNo: 1, portId: "JPTYO", eta: "2026-12-16T18:00:00", etd: "2026-12-17T05:00:00" },
    { itemNo: 3, portId: "JPYOK", eta: "2026-12-17T18:00:00", etd: "2026-12-18T04:00:00" },
    { itemNo: 5, portId: "CNTAG", eta: "2026-12-21T16:00:00", etd: "2026-12-23T12:00:00" },
    { itemNo: 5, portId: "JPOSA", eta: "2026-12-23T01:00:00", etd: "2026-12-24T03:00:00" },
    { itemNo: 6, portId: "JPUKB", eta: "2026-12-24T05:00:00", etd: "2026-12-24T14:00:00" }
  ];
  const kwangSplit = splitVoyagePortCallBranches(mixedKwang, coords);
  assert.equal(kwangSplit.hadConflict, true);
  assert.deepEqual(kwangSplit.branches[0].map((c) => c.portCode), ["JPTYO", "JPYOK", "JPOSA", "JPUKB"]);

  const sync = createSitcSyncService({ client: {} });
  const fakeSnap = {
    fetched_at: "2026-12-30T00:00:00Z",
    voyages: [
      {
        voyage_id: "SITC TAICANG|2672S",
        vessel_name: "SITC TAICANG",
        voyage_number: "2672S",
        carrier_name: "SITC",
        port_calls: branches[0]
      },
      {
        voyage_id: "SITC TAICANG|2672S#B2",
        vessel_name: "SITC TAICANG",
        voyage_number: "2672S",
        carrier_name: "SITC",
        port_calls: branches[1]
      }
    ]
  };
  // Must NOT build fake JPTYO -> CNTAO direct voyage
  const badDirect = sync.buildSchedulesQuery(fakeSnap, { origin: "JPTYO", destination: "CNTAO", dateFrom: "2026-12-30", dateTo: "2027-01-10" });
  assert.equal(badDirect.direct.length, 0);
  // Real JPTYO -> JPNGO works cleanly, real CNLYG -> CNTAO works cleanly
  assert.equal(sync.buildSchedulesQuery(fakeSnap, { origin: "JPTYO", destination: "JPNGO", dateFrom: "2026-12-30", dateTo: "2027-01-10" }).direct.length, 1);
  assert.equal(sync.buildSchedulesQuery(fakeSnap, { origin: "CNLYG", destination: "CNTAO", dateFrom: "2026-12-30", dateTo: "2027-01-10" }).direct.length, 1);
});

test("P9: syncNow paginates hasMore, backfills boundary single-stop voyages without fabricating stops, and queryExtendedSchedules respects window.etdFrom", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sitc-p9-bf-"));
  const today = chinaDay();
  const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const clippedDay = addDays(today, 55);
  const destDay = addDays(today, 62);
  let backfillQueried = 0;

  const mockClient = {
    isConfigured: () => true,
    async getAuthMeta() { return { configured: true, tokenValid: true }; },
    async getShips() { return { items: [{ shipCode: "STK", shipName: "SITC BOUNDARY" }] }; },
    async getCities() { return { items: [] }; },
    async getVoyages({ portId, shipName, voyNo, page = 1 } = {}) {
      if (portId === "MYKCH") {
        if (page === 1) return { items: [{ shipName: "SITC BOUNDARY", shipCode: "STK", voyNo: "2699N", carrierName: "SITC" }], hasMore: true };
        return { items: [{ shipName: "SITC UNPAIRED", shipCode: "SUP", voyNo: "2698N", carrierName: "SITC" }], hasMore: false };
      }
      if (shipName === "SITC BOUNDARY" && !voyNo) {
        return {
          items: [{
            shipName: "SITC BOUNDARY", shipCode: "STK", voyNo: "2699N", carrierName: "SITC",
            ports: [{ itemNo: 1, portId: "MYKCH", portName: "KUCHING", eta: `${clippedDay}T06:00:00`, etd: `${clippedDay}T12:00:00` }]
          }],
          hasMore: false
        };
      }
      if (shipName === "SITC BOUNDARY" && voyNo === "2699N") {
        backfillQueried += 1;
        return {
          items: [{
            shipName: "SITC BOUNDARY", shipCode: "STK", voyNo: "2699N", carrierName: "SITC",
            ports: [
              { itemNo: 1, portId: "MYKCH", portName: "KUCHING", eta: `${clippedDay}T06:00:00`, etd: `${clippedDay}T12:00:00` },
              { itemNo: 2, portId: "CNSHK", portName: "SHEKOU", eta: `${destDay}T08:00:00`, etd: `${destDay}T16:00:00` }
            ]
          }],
          hasMore: false
        };
      }
      if (shipName === "SITC UNPAIRED") {
        return {
          items: [{
            shipName: "SITC UNPAIRED", shipCode: "SUP", voyNo: "2698N", carrierName: "SITC",
            ports: [{ itemNo: 1, portId: "MYKCH", portName: "KUCHING", eta: `${clippedDay}T02:00:00`, etd: `${clippedDay}T04:00:00` }]
          }],
          hasMore: false
        };
      }
      return { items: [], hasMore: false };
    }
  };

  try {
    const sync = createSitcSyncService({ client: mockClient, cacheDir: tmp });
    const res = await sync.syncNow({ force: true });
    assert.equal(backfillQueried, 1);
    const recovered = res.snapshot.voyages.find((v) => v.voyage_id === "SITC BOUNDARY|2699N");
    assert.equal(recovered.port_calls.length, 2);
    assert.equal(recovered.incomplete_rotation, false);

    // Unpaired single-stop stays honestly flagged incomplete instead of fabricating stops
    const unpaired = res.snapshot.voyages.find((v) => v.voyage_id === "SITC UNPAIRED|2698N");
    assert.equal(unpaired.port_calls.length, 1);
    assert.equal(unpaired.incomplete_rotation, true);
    assert.equal(unpaired.completeness, "single_stop_unpaired");

    // Snapshots with window.etdFrom/etdTo MUST hit snapshot_covered without redundant V21 fetches
    const extHit = await sync.queryExtendedSchedules(res.snapshot, {
      origin: "MYKCH",
      destination: "CNSHK",
      dateFrom: addDays(today, 1),
      dateTo: addDays(today, 20)
    });
    assert.equal(extHit.query_window.mode, "snapshot_covered");
    assert.equal(extHit.query_window.chunks_queried, 0);
    assert.equal(extHit.incomplete_voyages_count, 1);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("P9: HTTP /api/sitc/live/schedules returns explicit 504/502 error on V21 failure/timeout instead of masquerading as empty schedules", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sitc-p9-err-"));
  const failingClient = {
    isConfigured: () => true,
    async getAuthMeta() { return { configured: true, tokenValid: true }; },
    async getVoyages() {
      throw new SitcApiError("SITC upstream timed out", { code: "TIMEOUT", statusCode: 504 });
    }
  };
  const sync = createSitcSyncService({ client: failingClient, cacheDir: tmp });
  const { server } = createAppServer({ rootDir: process.cwd(), syncService: sync, client: failingClient });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const resp = await fetch(`${base}/api/sitc/live/schedules?origin=MYKCH&destination=CNSHA&dateFrom=2027-02-01&dateTo=2027-03-15`);
    assert.equal(resp.status, 504);
    const body = await resp.json();
    assert.equal(body.ok, false);
    assert.equal(body.code, "TIMEOUT");
    assert.equal(body.query_window.all_failed, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("P9-R4 Time Semantics: official raw calendar comparisons without TZ conversion across JP->CN, CN->VN, IN->CN, same-port, OS TZ, EBUS, boundaries, and date-only fallback", () => {
  // 8a. Incomplete date-only precision is preserved verbatim without fabricating T00:00:00
  assert.equal(normalizeDateTime([2026, 12, 20]), "2026-12-20");
  assert.equal(normalizeDateTime("2026,12,20"), "2026-12-20");
  assert.equal(normalizeDateTime("2026-12-20"), "2026-12-20");
  assert.equal(hasCalendarTimePrecision("2026-12-20"), false);
  assert.equal(hasCalendarTimePrecision("2026-12-20T08:00:00"), true);

  // Raw V21 strings retained cleanly
  const calls = normalizePortCalls([
    { itemNo: 1, portId: "JPTYO", eta: "2026,12,31,18,0", etd: "2026-12-31T23:30:00" },
    { itemNo: 2, portId: "CNSHA", eta: "2027-01-03T05:30:00", etd: "2027-01-03T18:00:00" },
    { itemNo: 3, portId: "VNHPH", eta: "2027-01-07T10:30:00", etd: "2027-01-08T10:30:00" }
  ]);
  assert.equal(calls[0].eta_raw, "2026,12,31,18,0");
  assert.equal(calls[0].etd_raw, "2026-12-31T23:30:00");

  // 5. Cross-OS TZ invariance (UTC, America/New_York, Asia/Shanghai) for 1/2/3/4/6/7
  const probe = `
    import { createSitcSyncService, parseSitcTimestampMs } from "./server/lib/sitc-sync.mjs";
    const sync = createSitcSyncService({ client: {} });
    const snap = {
      fetched_at: "2026-12-12T00:00:00Z",
      voyages: [
        // JP -> CN -> VN (crossing midnight, Dec 31 -> Jan 01 month/year boundary, no TZ offset shifts!)
        {
          voyage_id: "SITC R4A|1", vessel_name: "SITC R4A", voyage_number: "1N", carrier_name: "SITC",
          port_calls: [
            { itemNo: 1, portCode: "JPTYO", eta: "2026-12-31T18:00:00", etd: "2026-12-31T23:30:00", etd_raw: "2026-12-31T23:30:00" },
            { itemNo: 2, portCode: "CNSHA", eta: "2027-01-03T05:30:00", etd: "2027-01-03T18:00:00", eta_raw: "2027-01-03T05:30:00" },
            { itemNo: 3, portCode: "VNHPH", eta: "2027-01-07T10:30:00", etd: "2027-01-08T10:30:00", eta_raw: "2027-01-07T10:30:00" }
          ]
        },
        // IN -> CN direct + 6.5h same-port JPTYO transfer (must accept exact 6.5h >= 6h without artificial TZ uncertainty!)
        {
          voyage_id: "SITC R4B|2", vessel_name: "SITC R4B", voyage_number: "2S", carrier_name: "SITC",
          port_calls: [
            { itemNo: 1, portCode: "INMAA", eta: "2026-12-20T06:00:00", etd: "2026-12-20T14:00:00" },
            { itemNo: 2, portCode: "JPTYO", eta: "2026-12-31T17:00:00", etd: "2026-12-31T18:00:00" },
            { itemNo: 3, portCode: "CNSHA", eta: "2027-01-05T14:00:00", etd: "2027-01-06T08:00:00" }
          ]
        },
        // Insufficient date-only precision on sub-day hop (must degrade safely instead of guessing 00:00:00)
        {
          voyage_id: "SITC R4C|3", vessel_name: "SITC R4C", voyage_number: "3N", carrier_name: "SITC",
          port_calls: [
            { itemNo: 1, portCode: "CNSHA", eta: "2027-01-04", etd: "2027-01-04" },
            { itemNo: 2, portCode: "KRPUS", eta: "2027-01-07T12:00:00", etd: "2027-01-08T12:00:00" }
          ]
        }
      ]
    };
    const jpCn = sync.buildSchedulesQuery(snap, { origin: "JPTYO", destination: "CNSHA", dateFrom: "2026-12-30" });
    const cnVn = sync.buildSchedulesQuery(snap, { origin: "CNSHA", destination: "VNHPH", dateFrom: "2027-01-01" });
    const inCn = sync.buildSchedulesQuery(snap, { origin: "INMAA", destination: "CNSHA", dateFrom: "2026-12-19" });
    const inToCnViaJp = sync.buildSchedulesQuery(snap, { origin: "INMAA", destination: "VNHPH", dateFrom: "2026-12-19" });
    const dateOnlySubday = sync.buildSchedulesQuery(snap, { origin: "JPTYO", destination: "KRPUS", dateFrom: "2026-12-30" });
    const ebusDiffHours = (parseSitcTimestampMs("2026-12-31T19:00:00") - parseSitcTimestampMs("2026-12-31T18:00:00")) / 3600000;
    const r4a = jpCn.direct.find((d) => d.legs[0].vessel === "SITC R4A");
    console.log(JSON.stringify({
      basis: jpCn.routingRules.time_basis,
      jpCnHours: r4a.total_transit_hours,
      cnVnHours: cnVn.direct[0].total_transit_hours,
      inCnHours: inCn.direct[0].total_transit_hours,
      sameHubWait: inToCnViaJp.transshipment1[0].total_wait_hours,
      impreciseSkipped: dateOnlySubday.imprecise_date_transfers_skipped,
      dateOnlyKrpusCount: dateOnlySubday.transshipment1.length,
      ebusDiffHours,
      hasUncertainField: "uncertain_connections" in jpCn
    }));
  `;
  const runTz = (tz) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", probe], {
    cwd: process.cwd(),
    env: { ...process.env, TZ: tz },
    encoding: "utf8"
  }));
  const sh = runTz("Asia/Shanghai");
  const ny = runTz("America/New_York");
  const utc = runTz("UTC");
  assert.deepEqual(utc, sh);
  assert.deepEqual(ny, sh);

  assert.equal(sh.basis, "SITC official published schedule time; timezone conversion disabled; raw calendar time preserved.");
  assert.equal(sh.jpCnHours, 54); // 2026-12-31 23:30 -> 2027-01-03 05:30 = exact 54h across year boundary!
  assert.equal(sh.cnVnHours, 88.5); // 2027-01-03 18:00 -> 2027-01-07 10:30 = exact 88.5h!
  assert.equal(sh.inCnHours, 384); // 16 days exact calendar time, zero UTC shift!
  assert.equal(sh.sameHubWait, 6.5); // 17:00 -> 23:30 = 6.5h accepted cleanly with zero artificial TZ uncertainty!
  assert.ok(sh.impreciseSkipped >= 1); // CNSHA 05:30 -> date-only 2027-01-04 (18.5h) skipped safely without inventing 00:00:00!
  assert.equal(sh.dateOnlyKrpusCount, 0);
  assert.equal(sh.ebusDiffHours, 1); // V21 vs EBUS direct comparison adds 0 offset
  assert.equal(sh.hasUncertainField, false);
});

test("P9-R2 Fix B: fixes all 4 false-drop/speed-bias cases (QINGDAO/XIN/CEBU/OSAKA), supports EBUS turnaround format, and preserves parallel splits", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sitc-p9r2-fixb-"));

  // Case 1: SITC QINGDAO|2632S — non-monotonic itemNo 8(CNSHK)->7(VNDAD)->8(VNHPH) with ZERO time overlap keeps ALL 8 stops
  const qingdaoRaw = [
    { itemNo: 1, portId: "JPOSA", eta: "2026-12-26T15:00:00", etd: "2026-12-27T04:00:00" },
    { itemNo: 2, portId: "JPUKB", eta: "2026-12-27T07:00:00", etd: "2026-12-27T13:00:00" },
    { itemNo: 3, portId: "JPNGO", eta: "2026-12-28T06:00:00", etd: "2026-12-28T18:00:00" },
    { itemNo: 4, portId: "JPYKK", eta: "2026-12-28T20:00:00", etd: "2026-12-29T05:00:00" },
    { itemNo: 6, portId: "CNSHA", eta: "2027-01-01T15:00:00", etd: "2027-01-02T23:00:00" },
    { itemNo: 7, portId: "VNDAD", eta: "2027-01-10T23:00:00", etd: "2027-01-11T12:00:00" },
    { itemNo: 8, portId: "CNSHK", eta: "2027-01-09T13:00:00", etd: "2027-01-10T08:00:00" },
    { itemNo: 8, portId: "VNHPH", eta: "2027-01-12T09:00:00", etd: "2027-01-13T12:00:00" }
  ];
  const qdSplit = splitVoyagePortCallBranches(qingdaoRaw);
  assert.equal(qdSplit.hadConflict, false);
  assert.equal(qdSplit.branches.length, 1);
  assert.deepEqual(qdSplit.branches[0].map((c) => c.portCode), [
    "JPOSA", "JPUKB", "JPNGO", "JPYKK", "CNSHA", "CNSHK", "VNDAD", "VNHPH"
  ]);
  assert.equal(qdSplit.branch_details[0].branch_status, "VERIFIED_CHRONOLOGICAL");
  assert.equal(qdSplit.branch_details[0].itemno_reordered, true);

  // Case 2: SITC XIN|2628S — itemNo 6(CNWNZ)->5(KRPUS)->6(CNSHA) keeps KRPUS cleanly
  const xinRaw = [
    { itemNo: 1, portId: "JPNGO", eta: "2026-12-14T07:00:00", etd: "2026-12-14T22:00:00" },
    { itemNo: 5, portId: "KRPUS", eta: "2026-12-23T06:30:00", etd: "2026-12-24T07:00:00" },
    { itemNo: 6, portId: "CNWNZ", eta: "2026-12-21T21:30:00", etd: "2026-12-22T15:00:00" },
    { itemNo: 6, portId: "CNSHA", eta: "2026-12-25T08:00:00", etd: "2026-12-26T20:00:00" },
    { itemNo: 7, portId: "KHSHV", eta: "2027-01-03T19:00:00", etd: "2027-01-05T00:00:00" }
  ];
  const xinSplit = splitVoyagePortCallBranches(xinRaw);
  assert.equal(xinSplit.hadConflict, false);
  assert.deepEqual(xinSplit.branches[0].map((c) => c.portCode), ["JPNGO", "CNWNZ", "KRPUS", "CNSHA", "KHSHV"]);

  // Case 3: SITC CEBU|2619N — CNNGB preserved (EBUS wins cleanly; offline keeps AMBIGUOUS candidate instead of silent deletion)
  const cebuRaw = [
    { itemNo: 1, portId: "INMAA", eta: "2026-12-01T08:00:00", etd: "2026-12-03T07:00:00" },
    { itemNo: 3, portId: "INHAL", eta: "2026-12-06T01:00:00", etd: "2026-12-08T06:00:00" },
    { itemNo: 4, portId: "CNSHA", eta: "2026-12-16T01:00:00", etd: "2026-12-19T06:00:00" },
    { itemNo: 4, portId: "CNTXG", eta: "2026-12-23T14:00:00", etd: "2026-12-24T19:00:00" },
    { itemNo: 5, portId: "CNTAO", eta: "2026-12-26T01:00:00", etd: "2026-12-27T11:00:00" },
    { itemNo: 6, portId: "CNNGB", eta: "2026-12-24T01:00:00", etd: "2026-12-25T10:00:00" },
    { itemNo: 7, portId: "CNWNZ", eta: "2026-12-31T11:00:00", etd: "2027-01-01T02:00:00" },
    { itemNo: 8, portId: "CNXMN", eta: "2027-01-02T12:00:00", etd: "2027-01-02T21:00:00" }
  ];
  const cebuOffline = splitVoyagePortCallBranches(cebuRaw);
  assert.equal(cebuOffline.branch_details[0].confidence, "AMBIGUOUS");
  assert.ok(cebuOffline.branches.some((b) => b.some((c) => c.portCode === "CNNGB")), "Offline CEBU must retain CNNGB candidate");
  const cebuEbus = splitVoyagePortCallBranches(cebuRaw, { verifiedPortCodes: new Set(["INMAA", "INHAL", "CNSHA", "CNNGB"]) });
  assert.equal(cebuEbus.branch_details[0].confidence, "CONFIRMED");
  assert.equal(cebuEbus.branch_details[0].branch_status, "EBUS_VERIFIED");
  assert.ok(cebuEbus.branches[0].some((c) => c.portCode === "CNNGB"));
  assert.equal(cebuEbus.branches[0].some((c) => c.portCode === "CNTXG"), false);
  assert.equal(cebuEbus.branch_details[0].conflict_candidates[0].portCode, "CNTXG");

  // Case 4: SITC OSAKA|2662W — offline retains CNSHA AND CNTAG as AMBIGUOUS candidates (zero speed heuristic); EBUS confirms CNSHA
  const osakaRaw = [
    { itemNo: 1, portId: "JPTYO", eta: "2026-12-22T09:00:00", etd: "2026-12-22T18:00:00" },
    { itemNo: 2, portId: "JPYOK", eta: "2026-12-22T21:00:00", etd: "2026-12-23T04:00:00" },
    { itemNo: 3, portId: "JPNGO", eta: "2026-12-23T19:00:00", etd: "2026-12-24T02:00:00" },
    { itemNo: 4, portId: "CNSHA", eta: "2026-12-24T10:00:00", etd: "2026-12-26T16:00:00" },
    { itemNo: 4, portId: "CNTAG", eta: "2026-12-26T14:00:00", etd: "2026-12-27T04:00:00" }
  ];
  const osakaOffline = splitVoyagePortCallBranches(osakaRaw);
  assert.equal(osakaOffline.branches.length, 2);
  assert.equal(osakaOffline.branch_details[0].confidence, "AMBIGUOUS");
  assert.equal(osakaOffline.branch_details[1].confidence, "AMBIGUOUS");
  assert.ok(osakaOffline.branches[0].some((c) => c.portCode === "CNSHA"));
  assert.ok(osakaOffline.branches[1].some((c) => c.portCode === "CNTAG"));

  // Full syncNow integration test proving colon-paired EBUS voyageNo ("2619N:2620S") resolves CEBU|2619N while graceful on EBUS error
  const mockClient = {
    isConfigured: () => true,
    async getAuthMeta() { return { configured: true, tokenValid: true }; },
    async getShips() { return { items: [{ shipCode: "CEB", shipName: "SITC CEBU" }, { shipCode: "QDO", shipName: "SITC QINGDAO" }] }; },
    async getCities() { return { items: [] }; },
    async getVoyages({ portId, shipName } = {}) {
      if (portId === "MYKCH") return { items: [] };
      if (portId === "CNSHA") {
        return {
          items: [
            { shipName: "SITC CEBU", shipCode: "CEB", voyNo: "2619N", carrierName: "SITC" },
            { shipName: "SITC QINGDAO", shipCode: "QDO", voyNo: "2632S", carrierName: "SITC" }
          ],
          hasMore: false
        };
      }
      if (shipName === "SITC CEBU") {
        return { items: [{ shipName: "SITC CEBU", shipCode: "CEB", voyNo: "2619N", carrierName: "SITC", ports: cebuRaw }], hasMore: false };
      }
      if (shipName === "SITC QINGDAO") {
        return { items: [{ shipName: "SITC QINGDAO", shipCode: "QDO", voyNo: "2632S", carrierName: "SITC", ports: qingdaoRaw }], hasMore: false };
      }
      return { items: [], hasMore: false };
    }
  };
  const mockEbus = {
    async getVesselMovement({ vesselName }) {
      if (vesselName === "SITC CEBU") {
        return {
          ok: true,
          calls: [
            { voyageNo: "2618S:2619N", portCode: "INMAA" },
            { voyageNo: "2618S:2619N", portCode: "INHAL" },
            { voyageNo: "2619N:2620S", portCode: "CNSHA" },
            { voyageNo: "2619N:2620S", portCode: "CNNGB" }
          ]
        };
      }
      return { ok: true, calls: [] };
    }
  };

  try {
    const sync = createSitcSyncService({ client: mockClient, ebusinessClient: mockEbus, ebusPaceMs: 0, cacheDir: tmp });
    const res = await sync.syncNow({ force: true });
    const cebuV = res.snapshot.voyages.find((v) => v.voyage_id === "SITC CEBU|2619N");
    const qingdaoV = res.snapshot.voyages.find((v) => v.voyage_id === "SITC QINGDAO|2632S");
    assert.ok(cebuV);
    assert.equal(cebuV.branch_status, "EBUS_VERIFIED");
    assert.ok(cebuV.port_calls.some((c) => c.portCode === "CNNGB"));
    assert.ok(qingdaoV);
    assert.ok(qingdaoV.port_calls.some((c) => c.portCode === "VNDAD"));

    const cnshaNg = sync.buildSchedulesQuery(res.snapshot, { origin: "CNSHA", destination: "CNNGB", dateFrom: "2026-12-15" });
    assert.equal(cnshaNg.direct.length, 1);
    const vndadDirect = sync.buildSchedulesQuery(res.snapshot, { origin: "CNSHK", destination: "VNDAD", dateFrom: "2027-01-01" });
    assert.equal(vndadDirect.direct.length, 1);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("P9-R2 Fix C: carrier classification covers all 4 categories and removes SITC ship-name shortcut for blank/unknown carriers", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sitc-p9r2-fixc-"));

  // 1. Direct classifier matrix across all 4 classes
  assert.deepEqual(classifyVoyageCarrier({ carrierName: "SITC", shipName: "NYK FUTAGO" }), { isSitcOperated: true, status: "VERIFIED_SITC", carrierName: "SITC" });
  assert.deepEqual(classifyVoyageCarrier({ carrierName: "SITC CONTAINER LINES", shipName: "SITC XIN" }), { isSitcOperated: true, status: "VERIFIED_SITC", carrierName: "SITC CONTAINER LINES" });
  assert.equal(classifyVoyageCarrier({ carrierName: "青岛海利安", shipName: "SITC RENDE" }).status, "THIRD_PARTY_CARRIER");
  assert.equal(classifyVoyageCarrier({ carrierName: "厦门外订舱", shipName: "SITC HAKATA" }).isSitcOperated, false);
  // Critical fix: empty / blank / null / "-" / "UNKNOWN" carrier MUST NOT pass via ship.startsWith("SITC ")!
  for (const blankVal of ["", "   ", null, undefined, "-", "UNKNOWN"]) {
    const cls = classifyVoyageCarrier({ carrierName: blankVal, shipName: "SITC HAKATA" });
    assert.equal(cls.isSitcOperated, false);
    assert.equal(cls.status, "UNVERIFIED_CARRIER");
    assert.equal(isSitcOperatedVoyage({ carrierName: blankVal, shipName: "SITC HAKATA" }), false);
  }

  // 2. End-to-end syncNow & buildSchedulesQuery reject unverified/blank-carrier SITC-named ships
  const mockClient = {
    isConfigured: () => true,
    async getAuthMeta() { return { configured: true, tokenValid: true }; },
    async getShips() { return { items: [{ shipCode: "SHK", shipName: "SITC HAKATA" }] }; },
    async getCities() { return { items: [] }; },
    async getVoyages({ portId, shipName } = {}) {
      if (portId === "MYKCH") {
        return {
          items: [
            { shipName: "SITC HAKATA", shipCode: "SHK", voyNo: "2631N", carrierName: "" },
            { shipName: "SITC SHANGHAI", shipCode: "SSH", voyNo: "2635N", carrierName: "SITC" }
          ],
          hasMore: false
        };
      }
      if (shipName === "SITC HAKATA") {
        return {
          items: [{
            shipName: "SITC HAKATA", shipCode: "SHK", voyNo: "2631N", carrierName: "",
            ports: [
              { itemNo: 1, portId: "MYKCH", eta: "2026-12-15T06:00:00", etd: "2026-12-15T12:00:00" },
              { itemNo: 2, portId: "CNSHK", eta: "2026-12-22T08:00:00", etd: "2026-12-22T18:00:00" }
            ]
          }]
        };
      }
      if (shipName === "SITC SHANGHAI") {
        return {
          items: [{
            shipName: "SITC SHANGHAI", shipCode: "SSH", voyNo: "2635N", carrierName: "SITC",
            ports: [
              { itemNo: 1, portId: "MYKCH", eta: "2026-12-16T06:00:00", etd: "2026-12-16T12:00:00" },
              { itemNo: 2, portId: "CNSHK", eta: "2026-12-23T08:00:00", etd: "2026-12-23T18:00:00" }
            ]
          }]
        };
      }
      return { items: [], hasMore: false };
    }
  };

  try {
    const sync = createSitcSyncService({ client: mockClient, ebusPaceMs: 0, cacheDir: tmp });
    const res = await sync.syncNow({ force: true });
    assert.equal(res.snapshot.voyages.some((v) => v.vessel_name === "SITC HAKATA"), false);
    assert.equal(res.snapshot.stats.unverified_carrier_voyages, 1);

    // Even if an unverified voyage object exists inside an older snapshot without carrier_name, buildSchedulesQuery must block it
    const dirtySnap = {
      fetched_at: "2026-12-12T00:00:00Z",
      voyages: [
        ...res.snapshot.voyages,
        {
          voyage_id: "SITC HAKATA|9999N",
          vessel_name: "SITC HAKATA",
          voyage_number: "9999N",
          carrier_name: "",
          port_calls: [
            { itemNo: 1, portCode: "MYKCH", eta: "2026-12-15T06:00:00", etd: "2026-12-15T12:00:00" },
            { itemNo: 2, portCode: "CNSHK", eta: "2026-12-20T08:00:00", etd: "2026-12-20T18:00:00" }
          ]
        }
      ]
    };
    const qRes = sync.buildSchedulesQuery(dirtySnap, { origin: "MYKCH", destination: "CNSHK", dateFrom: "2026-12-14" });
    assert.equal(qRes.direct.length, 1);
    assert.equal(qRes.direct[0].legs[0].vessel, "SITC SHANGHAI");

    // A route whose ONLY matching sailings are excluded/unverified MUST surface carrier_filter transparency
    const hiddenOnly = sync.buildSchedulesQuery(res.snapshot, { origin: "MYKCH", destination: "VNSGN", dateFrom: "2026-12-14" });
    assert.equal(hiddenOnly.auto_tier, "none");
    assert.ok(hiddenOnly.carrier_filter.excluded_unverified_count >= 1);
    assert.equal(hiddenOnly.carrier_filter.hidden_by_carrier_filter_only, true);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("P9-R4 Audit A & B: dynamic partial-fleet supplemental fetch recovers excluded vessels (OSAKA) and rejects stale/partial EBUS as CONFIRMED", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sitc-p9r4-ab-"));
  const today = chinaDay();
  const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const depDay = addDays(today, 5);
  const arrDay = addDays(today, 8);

  // 1. Audit A: maxShipsPerSync=1 omits SITC OSAKA from snapshot even though JPTYO & CNSHA are in snap.ports!
  const mockClient = {
    isConfigured: () => true,
    async getAuthMeta() { return { configured: true, tokenValid: true }; },
    async getShips() {
      return {
        items: [
          { shipCode: "TOP", shipName: "SITC TOP" },
          { shipCode: "OSA", shipName: "SITC OSAKA" }
        ]
      };
    },
    async getCities() { return { items: [] }; },
    async getVoyages({ portId, shipName } = {}) {
      // MYKCH is the first hub in DISCOVERY_HUBS and gives SITC TOP strictly higher hub rank than SITC OSAKA
      if (portId === "MYKCH") {
        return {
          items: [{ shipName: "SITC TOP", shipCode: "TOP", voyNo: "2601N", carrierName: "SITC" }],
          hasMore: false
        };
      }
      if (portId === "JPTYO" || portId === "CNSHA") {
        return {
          items: [
            {
              shipName: "SITC TOP", shipCode: "TOP", voyNo: "2601N", carrierName: "SITC",
              ports: [
                { itemNo: 1, portId: "JPTYO", eta: `${depDay}T06:00:00`, etd: `${depDay}T10:00:00` },
                { itemNo: 2, portId: "CNSHA", eta: `${arrDay}T08:00:00`, etd: `${arrDay}T18:00:00` }
              ]
            },
            {
              shipName: "SITC OSAKA", shipCode: "OSA", voyNo: "2662W", carrierName: "SITC",
              ports: [
                { itemNo: 1, portId: "JPTYO", eta: `${depDay}T12:00:00`, etd: `${depDay}T18:00:00` },
                { itemNo: 2, portId: "CNSHA", eta: `${arrDay}T12:00:00`, etd: `${arrDay}T20:00:00` }
              ]
            }
          ],
          hasMore: false
        };
      }
      if (shipName === "SITC TOP") {
        return {
          items: [{
            shipName: "SITC TOP", shipCode: "TOP", voyNo: "2601N", carrierName: "SITC",
            ports: [
              { itemNo: 1, portId: "JPTYO", eta: `${depDay}T06:00:00`, etd: `${depDay}T10:00:00` },
              { itemNo: 2, portId: "CNSHA", eta: `${arrDay}T08:00:00`, etd: `${arrDay}T18:00:00` }
            ]
          }],
          hasMore: false
        };
      }
      return { items: [], hasMore: false };
    }
  };

  // 2. Audit B: partial EBUS hole (SITC YIHE missing VNDAD) & stale_on_error must NOT yield CONFIRMED / EBUS_VERIFIED
  const yiheRaw = [
    { itemNo: 1, portId: "JPTYO", eta: "2026-12-24T01:00:00", etd: "2026-12-24T19:00:00" },
    { itemNo: 4, portId: "JPNGO", eta: "2026-12-26T06:00:00", etd: "2026-12-26T20:00:00" },
    { itemNo: 5, portId: "CNXMN", eta: "2027-01-02T07:00:00", etd: "2027-01-03T16:00:00" },
    { itemNo: 6, portId: "HKHKG", eta: "2027-01-02T01:00:00", etd: "2027-01-02T14:00:00" },
    { itemNo: 7, portId: "VNDAD", eta: "2027-01-03T23:00:00", etd: "2027-01-04T12:00:00" },
    { itemNo: 6, portId: "VNHPH", eta: "2027-01-05T09:00:00", etd: "2027-01-06T12:00:00" }
  ];
  const yihePartial = splitVoyagePortCallBranches(yiheRaw, {
    verifiedPortCodes: new Set(["JPTYO", "JPNGO", "CNXMN", "VNHPH"]) // VNDAD omitted between CNXMN & VNHPH!
  });
  assert.equal(yihePartial.branch_details[0].branch_status, "EBUS_PARTIAL");
  assert.equal(yihePartial.branch_details[0].confidence, "AMBIGUOUS");
  assert.deepEqual(yihePartial.branch_details[0].ebus_unverified_stops, ["VNDAD"]);

  try {
    const sync = createSitcSyncService({ client: mockClient, maxShipsPerSync: 1, ebusPaceMs: 0, cacheDir: tmp });
    const res = await sync.syncNow({ force: true });
    assert.equal(res.snapshot.coverage.partial_fleet, true);
    assert.equal(res.snapshot.coverage.discovered_ships_total, 2);
    assert.equal(res.snapshot.coverage.synced_ships_total, 1);

    // Even inside snapshot window with both ports present, partial_fleet triggers live_supplemental_merged to recover SITC OSAKA
    const supp = await sync.queryExtendedSchedules(res.snapshot, {
      origin: "JPTYO",
      destination: "CNSHA",
      dateFrom: today,
      dateTo: addDays(today, 15)
    });
    assert.equal(supp.query_window.mode, "live_supplemental_merged");
    assert.equal(supp.direct.length, 2);
    assert.ok(supp.direct.some((d) => d.legs[0].vessel === "SITC OSAKA"));

    // ebusinessClient with allowStaleOnError=false rejects cached data when upstream fails
    let callCount = 0;
    const ebusClient = createEbusinessClient({
      cacheTtlMs: 1,
      fetchImpl: async () => {
        callCount += 1;
        if (callCount <= 2) {
          return {
            ok: true,
            status: 200,
            async text() {
              if (callCount === 1) return JSON.stringify({ success: true, data: { records: [{ vesselCode: "YIHE", vesselName: "SITC YIHE" }] } });
              return JSON.stringify({ success: true, data: { result1: [], result2: [{ voyageNo: "2642S", portCode: "CNXMN" }] } });
            }
          };
        }
        return { ok: false, status: 429, async text() { return JSON.stringify({ errorMessages: ["需要验证"] }); } };
      }
    });
    const freshMv = await ebusClient.getVesselMovement({ vesselName: "SITC YIHE", allowStaleOnError: false });
    assert.equal(freshMv.ok, true);
    await new Promise((r) => setTimeout(r, 5));
    await assert.rejects(() => ebusClient.getVesselMovement({ vesselName: "SITC YIHE", allowStaleOnError: false }), /429/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("P9-R4.1 Integrity A1-A9: query-pair evidence vs full-rotation recovery, EBUS 429/timeout/missing-stop, conflict split, T/S exclusion, and HTTP map route block", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sitc-r41-int-"));
  const dep = "2027-02-10";
  const mid1 = "2027-02-11";
  const mid2 = "2027-02-12";
  const arr = "2027-02-14";

  // Helper to build a fragment-only V21 mock (portId returns single port only unless custom handlers supplied)
  function makeV21FragmentClient({ withFullShipVoy = null, extraHubVoy = false } = {}) {
    return {
      isConfigured: () => true,
      async getShips() { return { items: [{ shipCode: "GAP", shipName: "SITC SNAP" }] }; },
      async getCities() { return { items: [] }; },
      async getVoyages({ portId, shipName, voyNo } = {}) {
        if (typeof withFullShipVoy === "function" && shipName && voyNo) {
          return withFullShipVoy({ shipName, voyNo });
        }
        if (portId === "MYKCH") {
          return { items: [{ shipName: "SITC SNAP", shipCode: "GAP", voyNo: "9001N", carrierName: "SITC" }], hasMore: false };
        }
        if (portId === "JPTYO") {
          return {
            items: [{
              shipName: "SITC OSAKA", shipCode: "OSA", voyNo: "2662W", carrierName: "SITC",
              ports: [{ itemNo: 1, portId: "JPTYO", eta: `${dep}T09:00:00`, etd: `${dep}T18:00:00` }]
            }],
            hasMore: false
          };
        }
        if (portId === "CNSHA") {
          const items = [{
            shipName: "SITC OSAKA", shipCode: "OSA", voyNo: "2662W", carrierName: "SITC",
            ports: [{ itemNo: 4, portId: "CNSHA", eta: `${arr}T10:00:00`, etd: `${arr}T20:00:00` }]
          }];
          if (extraHubVoy) {
            items.push({
              shipName: "SITC BRIDGE", shipCode: "BRG", voyNo: "2670W", carrierName: "SITC",
              ports: [
                { itemNo: 1, portId: "CNSHA", eta: "2027-02-15T10:00:00", etd: "2027-02-15T18:00:00" },
                { itemNo: 2, portId: "VNHPH", eta: "2027-02-18T08:00:00", etd: "2027-02-18T16:00:00" }
              ]
            });
          }
          return { items, hasMore: false };
        }
        return { items: [], hasMore: false };
      }
    };
  }

  try {
    // A1 + A7 + A8 + A9: Query-pair only (no full rotation recovery) stays downgraded, blocks T/S bridging, blocks map trajectory
    const syncA1 = createSitcSyncService({ client: makeV21FragmentClient({ extraHubVoy: true }), cacheDir: path.join(tmp, "a1"), ebusPaceMs: 0 });
    const resA1 = await syncA1.queryExtendedSchedules(
      { fetched_at: "2027-02-01T00:00:00Z", coverage: { partial_fleet: true }, ports: {}, voyages: [] },
      { origin: "JPTYO", destination: "CNSHA", dateFrom: dep, dateTo: "2027-02-20" }
    );
    assert.equal(resA1.direct.length, 1);
    const osakaA1 = resA1.direct[0];
    assert.equal(osakaA1.schedule_confidence, "AMBIGUOUS");
    assert.equal(osakaA1.evidence_level, "QUERY_PAIR_EVIDENCE_ONLY");
    assert.equal(osakaA1.full_rotation_verified, false);
    assert.equal(osakaA1.map_full_route_allowed, false);
    assert.equal(resA1.query_window.data_completeness, "partial");
    assert.equal(resA1.query_pair_only_schedules_count, 1);
    assert.equal(resA1.query_window.query_pair_only_count, 2);

    // A8: Incomplete query-pair voyage JPTYO->CNSHA MUST NOT bridge onto full voyage CNSHA->VNHPH to form fake 1-T/S
    const resA8 = await syncA1.queryExtendedSchedules(
      {
        fetched_at: "2027-02-01T00:00:00Z",
        coverage: { partial_fleet: true },
        ports: {},
        voyages: [{
          voyage_id: "SITC BRIDGE|2670W",
          vessel_key: "SITC BRIDGE",
          vessel_name: "SITC BRIDGE",
          voyage_number: "2670W",
          carrier_name: "SITC",
          rotation_evidence: "full_rotation",
          port_calls: [
            { itemNo: 1, portCode: "CNSHA", eta: "2027-02-15T10:00:00", etd: "2027-02-15T18:00:00" },
            { itemNo: 2, portCode: "VNHPH", eta: "2027-02-18T08:00:00", etd: "2027-02-18T16:00:00" }
          ]
        }]
      },
      { origin: "JPTYO", destination: "VNHPH", dateFrom: dep, dateTo: "2027-02-25", maxTransfers: 2 }
    );
    assert.equal(resA8.transshipment1.length, 0, "Query-pair-only Leg 1 must never fabricate a 1-T/S combination");
    assert.equal(resA8.transshipment2.length, 0);

    // A9: HTTP /api/sitc/live/schedules enforces sea_route_status='blocked_incomplete_rotation' and empty sea_points
    const { server } = createAppServer({
      rootDir: process.cwd(),
      syncService: syncA1,
      client: makeV21FragmentClient()
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const httpRes = await fetch(`http://127.0.0.1:${server.address().port}/api/sitc/live/schedules?origin=JPTYO&destination=CNSHA&dateFrom=${dep}&dateTo=2027-02-20`);
      assert.equal(httpRes.status, 200);
      const body = await httpRes.json();
      assert.equal(body.direct[0].evidence_level, "QUERY_PAIR_EVIDENCE_ONLY");
      assert.equal(body.direct[0].map_full_route_allowed, false);
      assert.equal(body.direct[0].sea_route_status, "blocked_incomplete_rotation");
      assert.equal(body.direct[0].legs[0].sea_path_status, "blocked_incomplete_rotation");
      assert.deepEqual(body.direct[0].legs[0].sea_points, []);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }

    // A2: V21 fragment + EBUS recovers full intermediate sequence [JPTYO, JPYOK, JPNGO, CNSHA]
    const syncA2 = createSitcSyncService({
      client: makeV21FragmentClient(),
      ebusinessClient: {
        async getVesselMovement({ vesselName }) {
          assert.equal(vesselName, "SITC OSAKA");
          return {
            ok: true,
            calls: [
              { portCode: "JPTYO", portName: "TOKYO", voyageNo: "2661E:2662W", eta: `${dep} 09:00`, etd: `${dep} 18:00` },
              { portCode: "JPYOK", portName: "YOKOHAMA", voyageNo: "2661E:2662W", eta: `${mid1} 06:00`, etd: `${mid1} 14:00` },
              { portCode: "JPNGO", portName: "NAGOYA", voyageNo: "2662W", eta: `${mid2} 08:00`, etd: `${mid2} 19:00` },
              { portCode: "CNSHA", portName: "SHANGHAI", voyageNo: "2662W:2663E", eta: `${arr} 10:00`, etd: `${arr} 20:00` }
            ]
          };
        }
      },
      cacheDir: path.join(tmp, "a2"),
      ebusPaceMs: 0
    });
    const resA2 = await syncA2.queryExtendedSchedules(
      { fetched_at: "2027-02-01T00:00:00Z", coverage: { partial_fleet: true }, ports: {}, voyages: [] },
      { origin: "JPTYO", destination: "CNSHA", dateFrom: dep, dateTo: "2027-02-20" }
    );
    assert.equal(resA2.direct.length, 1);
    assert.deepEqual(resA2.direct[0].legs[0].fullRotation.map((c) => c.portCode), ["JPTYO", "JPYOK", "JPNGO", "CNSHA"]);
    assert.equal(resA2.direct[0].schedule_confidence, "CONFIRMED");
    assert.equal(resA2.direct[0].evidence_level, "EBUS_FULL_ROTATION_RECOVERED");
    assert.equal(resA2.direct[0].full_rotation_verified, true);
    assert.equal(resA2.direct[0].map_full_route_allowed, true);
    assert.equal(resA2.query_window.ebus_recovered_count, 1);

    // A3 & A4: EBUS 429 and EBUS Timeout degrade safely (never CONFIRMED)
    for (const [tag, errFactory] of [
      ["EBUS_429", () => Object.assign(new Error("SITC ebusiness error (429): rate limited"), { status: 429, code: "EBUS_429" })],
      ["EBUS_TIMEOUT", () => Object.assign(new Error("SITC ebusiness request timed out (15000ms)"), { status: 504, code: "EBUS_TIMEOUT" })]
    ]) {
      const syncErr = createSitcSyncService({
        client: makeV21FragmentClient(),
        ebusinessClient: { async getVesselMovement() { throw errFactory(); } },
        cacheDir: path.join(tmp, `err-${tag}`),
        ebusPaceMs: 0
      });
      const resErr = await syncErr.queryExtendedSchedules(
        { fetched_at: "2027-02-01T00:00:00Z", coverage: { partial_fleet: true }, ports: {}, voyages: [] },
        { origin: "JPTYO", destination: "CNSHA", dateFrom: dep, dateTo: "2027-02-20" }
      );
      assert.equal(resErr.direct[0].schedule_confidence, "AMBIGUOUS", `${tag} must stay AMBIGUOUS`);
      assert.equal(resErr.direct[0].evidence_level, "QUERY_PAIR_EVIDENCE_ONLY");
      assert.equal(resErr.direct[0].map_full_route_allowed, false);
      assert.ok(resErr.query_window.ebus_error_count >= 1);
      assert.ok(resErr.query_window.warnings.some((w) => w.includes(tag)), `${tag} warning expected`);
    }

    // A5 & A6: V21 ship+voyNo recovers full rotation with conflict (JPTYO->JPYOK->JPNGO->CNSHA vs 4:CNTAG):
    // (a) With EBUS lacking intermediate JPYOK -> EBUS_PARTIAL & AMBIGUOUS
    const conflictedFullClient = makeV21FragmentClient({
      withFullShipVoy: ({ shipName, voyNo }) => {
        if (shipName === "SITC OSAKA" && voyNo === "2662W") {
          return {
            items: [{
              shipName: "SITC OSAKA", shipCode: "OSA", voyNo: "2662W", carrierName: "SITC",
              ports: [
                { itemNo: 1, portId: "JPTYO", eta: `${dep}T09:00:00`, etd: `${dep}T18:00:00` },
                { itemNo: 2, portId: "JPYOK", eta: `${mid1}T06:00:00`, etd: `${mid1}T14:00:00` },
                { itemNo: 3, portId: "JPNGO", eta: `${mid2}T08:00:00`, etd: `${mid2}T19:00:00` },
                { itemNo: 4, portId: "CNSHA", eta: `${arr}T10:00:00`, etd: "2027-02-16T16:00:00" },
                { itemNo: 4, portId: "CNTAG", eta: "2027-02-16T14:00:00", etd: "2027-02-17T04:00:00" }
              ]
            }],
            hasMore: false
          };
        }
        return { items: [], hasMore: false };
      }
    });
    const syncA5 = createSitcSyncService({
      client: conflictedFullClient,
      ebusinessClient: {
        async getVesselMovement() {
          // Omits JPYOK internal intermediate stop!
          return {
            ok: true,
            calls: [
              { portCode: "JPTYO", voyageNo: "2662W" },
              { portCode: "JPNGO", voyageNo: "2662W" },
              { portCode: "CNSHA", voyageNo: "2662W" }
            ]
          };
        }
      },
      cacheDir: path.join(tmp, "a5"),
      ebusPaceMs: 0
    });
    const resA5 = await syncA5.queryExtendedSchedules(
      { fetched_at: "2027-02-01T00:00:00Z", coverage: { partial_fleet: true }, ports: {}, voyages: [] },
      { origin: "JPTYO", destination: "CNSHA", dateFrom: dep, dateTo: "2027-02-20" }
    );
    assert.equal(resA5.direct[0].schedule_confidence, "AMBIGUOUS");
    assert.equal(resA5.direct[0].evidence_level, "EBUS_PARTIAL");
    assert.equal(resA5.direct[0].full_rotation_verified, false);

    // (b) A6: With full EBUS confirmation [JPTYO, JPYOK, JPNGO, CNSHA] excluding CNTAG -> OSAKA primary confirmed & CNTAG isolated
    const syncA6 = createSitcSyncService({
      client: conflictedFullClient,
      ebusinessClient: {
        async getVesselMovement() {
          return {
            ok: true,
            calls: [
              { portCode: "JPTYO", voyageNo: "2661E:2662W" },
              { portCode: "JPYOK", voyageNo: "2661E:2662W" },
              { portCode: "JPNGO", voyageNo: "2662W" },
              { portCode: "CNSHA", voyageNo: "2662W:2663E" }
            ]
          };
        }
      },
      cacheDir: path.join(tmp, "a6"),
      ebusPaceMs: 0
    });
    const resA6 = await syncA6.queryExtendedSchedules(
      { fetched_at: "2027-02-01T00:00:00Z", coverage: { partial_fleet: true }, ports: {}, voyages: [] },
      { origin: "JPTYO", destination: "CNSHA", dateFrom: dep, dateTo: "2027-02-20" }
    );
    assert.equal(resA6.direct.length, 1);
    assert.equal(resA6.direct[0].schedule_confidence, "CONFIRMED");
    assert.equal(resA6.direct[0].evidence_level, "EBUS_VERIFIED");
    assert.equal(resA6.direct[0].full_rotation_verified, true);
    assert.deepEqual(resA6.direct[0].legs[0].fullRotation.map((c) => c.portCode), ["JPTYO", "JPYOK", "JPNGO", "CNSHA"]);
    assert.equal(resA6.query_window.data_completeness, "complete");
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("P9-R4.1 Budget B1-B8: 18-request cap completion, exhaustion with partial/empty results, cache hits, HTTP 429, timeout, and partial chunk failure", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sitc-r41-bud-"));

  try {
    // B1 & B3: <=18 requests complete normally + cache hits shrink chunks_queried on second query
    let apiCalls1 = 0;
    const clientB1 = {
      isConfigured: () => true,
      async getVoyages({ portId, shipName, voyNo } = {}) {
        apiCalls1 += 1;
        if (shipName === "SITC OK" && voyNo === "2701N") {
          return {
            items: [{
              shipName: "SITC OK", shipCode: "SOK", voyNo: "2701N", carrierName: "SITC",
              ports: [
                { itemNo: 1, portId: "MYKCH", eta: "2027-03-01T06:00:00", etd: "2027-03-01T14:00:00" },
                { itemNo: 2, portId: "CNSHA", eta: "2027-03-06T08:00:00", etd: "2027-03-06T18:00:00" }
              ]
            }],
            hasMore: false
          };
        }
        if (portId === "MYKCH") {
          return {
            items: [{
              shipName: "SITC OK", shipCode: "SOK", voyNo: "2701N", carrierName: "SITC",
              ports: [{ itemNo: 1, portId: "MYKCH", eta: "2027-03-01T06:00:00", etd: "2027-03-01T14:00:00" }]
            }],
            hasMore: false
          };
        }
        return { items: [], hasMore: false };
      }
    };
    const syncB1 = createSitcSyncService({ client: clientB1, cacheDir: path.join(tmp, "b1") });
    const resB1 = await syncB1.queryExtendedSchedules(
      { fetched_at: "2027-02-01T00:00:00Z", window: { from: "2027-02-01", to: "2027-02-10" }, voyages: [] },
      { origin: "MYKCH", destination: "CNSHA", dateFrom: "2027-03-01", dateTo: "2027-03-20" }
    );
    assert.ok(resB1.query_window.budget_used <= 18);
    assert.equal(resB1.query_window.budget_exhausted, false);
    assert.deepEqual(resB1.query_window.unfetched_scopes, []);
    assert.equal(resB1.query_window.data_completeness, "complete");

    // B3: Different dateTo/limit misses top-level cache, reuses port/rotation chunk caches!
    const callsBeforeB3 = apiCalls1;
    const resB3 = await syncB1.queryExtendedSchedules(
      { fetched_at: "2027-02-01T00:00:00Z", window: { from: "2027-02-01", to: "2027-02-10" }, voyages: [] },
      { origin: "MYKCH", destination: "CNSHA", dateFrom: "2027-03-01", dateTo: "2027-03-20", limit: 10 }
    );
    assert.ok(resB3.query_window.cache_hits >= 2);
    assert.equal(apiCalls1, callsBeforeB3, "Chunk cache hits should eliminate duplicate upstream V21 calls");

    // B2 & B4: Dense saturation exceeds default 18-request cap with partial direct result retained
    let denseCalls = 0;
    const clientB4 = {
      isConfigured: () => true,
      async getVoyages({ portId, page = 1 } = {}) {
        denseCalls += 1;
        if (portId === "MYKCH" && page === 1) {
          return {
            items: [{
              shipName: "SITC EARLY", shipCode: "SEA", voyNo: "2702N", carrierName: "SITC",
              ports: [
                { itemNo: 1, portId: "MYKCH", eta: "2027-04-02T06:00:00", etd: "2027-04-02T14:00:00" },
                { itemNo: 2, portId: "CNSHA", eta: "2027-04-07T08:00:00", etd: "2027-04-07T18:00:00" }
              ]
            }],
            hasMore: true
          };
        }
        return { items: [{ shipName: "SITC OTHER", shipCode: "OTH", voyNo: "999N", carrierName: "SITC", ports: [] }], hasMore: true };
      }
    };
    const syncB4 = createSitcSyncService({ client: clientB4, cacheDir: path.join(tmp, "b4") });
    const resB4 = await syncB4.queryExtendedSchedules(
      { fetched_at: "2027-02-01T00:00:00Z", window: { from: "2027-02-01", to: "2027-02-10" }, voyages: [] },
      { origin: "MYKCH", destination: "CNSHA", dateFrom: "2027-04-01", dateTo: "2027-11-30" }
    );
    assert.equal(denseCalls, 18);
    assert.equal(resB4.query_window.budget_used, 18);
    assert.equal(resB4.query_window.budget_max, 18);
    assert.equal(resB4.query_window.budget_exhausted, true);
    assert.ok(resB4.query_window.unfetched_scopes.length > 0);
    assert.equal(resB4.query_window.chunks_failed, 0);
    assert.equal(resB4.query_window.all_failed, false);
    assert.equal(resB4.direct.length, 1);
    assert.equal(resB4.query_window.data_completeness, "partial_budget_exhausted");

    // B5: Budget exhausted with 0 matches -> data_completeness='budget_exhausted_empty' and HTTP 200 distinct state
    const clientB5 = {
      isConfigured: () => true,
      async getVoyages() {
        return { items: [{ shipName: "SITC EMPTY", shipCode: "EMP", voyNo: "1N", carrierName: "SITC", ports: [] }], hasMore: true };
      }
    };
    const syncB5 = createSitcSyncService({ client: clientB5, cacheDir: path.join(tmp, "b5") });
    const { server: srvB5 } = createAppServer({ rootDir: process.cwd(), syncService: syncB5, client: clientB5 });
    await new Promise((resolve) => srvB5.listen(0, "127.0.0.1", resolve));
    try {
      const rB5 = await fetch(`http://127.0.0.1:${srvB5.address().port}/api/sitc/live/schedules?origin=MYKCH&destination=CNSHA&dateFrom=2027-04-01&dateTo=2027-11-30`);
      assert.equal(rB5.status, 200);
      const b5Body = await rB5.json();
      assert.equal(b5Body.direct.length, 0);
      assert.equal(b5Body.query_window.budget_exhausted, true);
      assert.equal(b5Body.query_window.all_failed, false);
      assert.equal(b5Body.query_window.data_completeness, "budget_exhausted_empty");
    } finally {
      await new Promise((resolve) => srvB5.close(resolve));
    }

    // B6 & B7: HTTP 429 and Timeout report explicit error codes (never confused with budget_exhausted)
    for (const [code, status] of [["ILG_429", 429], ["TIMEOUT", 504]]) {
      const failClient = {
        isConfigured: () => true,
        async getVoyages() { throw new SitcApiError(`Upstream ${code}`, { code, statusCode: status }); }
      };
      const syncFail = createSitcSyncService({ client: failClient, cacheDir: path.join(tmp, `fail-${code}`) });
      const resFail = await syncFail.queryExtendedSchedules(
        { fetched_at: "2027-02-01T00:00:00Z", window: { from: "2027-02-01", to: "2027-02-10" }, voyages: [] },
        { origin: "MYKCH", destination: "CNSHA", dateFrom: "2027-05-01", dateTo: "2027-05-20" }
      );
      assert.equal(resFail.query_window.budget_exhausted, false);
      assert.equal(resFail.query_window.all_failed, true);
      assert.ok(resFail.query_window.error_codes.includes(code));
      assert.equal(resFail.query_window.data_completeness, "api_failed");
    }

    // B8: Partial upstream failure retains succeeded schedules and marks partial_failure=true
    const partialClient = {
      isConfigured: () => true,
      async getVoyages({ portId, shipName, voyNo } = {}) {
        if (shipName === "SITC PART" && voyNo === "2708N") {
          return {
            items: [{
              shipName: "SITC PART", shipCode: "PRT", voyNo: "2708N", carrierName: "SITC",
              ports: [
                { itemNo: 1, portId: "MYKCH", eta: "2027-06-01T06:00:00", etd: "2027-06-01T14:00:00" },
                { itemNo: 2, portId: "CNSHA", eta: "2027-06-06T08:00:00", etd: "2027-06-06T18:00:00" }
              ]
            }],
            hasMore: false
          };
        }
        if (portId === "MYKCH") {
          return {
            items: [{
              shipName: "SITC PART", shipCode: "PRT", voyNo: "2708N", carrierName: "SITC",
              ports: [{ itemNo: 1, portId: "MYKCH", eta: "2027-06-01T06:00:00", etd: "2027-06-01T14:00:00" }]
            }],
            hasMore: false
          };
        }
        throw new SitcApiError("Dest port timeout", { code: "TIMEOUT", statusCode: 504 });
      }
    };
    const syncB8 = createSitcSyncService({ client: partialClient, cacheDir: path.join(tmp, "b8") });
    const resB8 = await syncB8.queryExtendedSchedules(
      { fetched_at: "2027-02-01T00:00:00Z", window: { from: "2027-02-01", to: "2027-02-10" }, voyages: [] },
      { origin: "MYKCH", destination: "CNSHA", dateFrom: "2027-06-01", dateTo: "2027-06-15" }
    );
    assert.equal(resB8.direct.length, 1);
    assert.equal(resB8.query_window.partial_failure, true);
    assert.equal(resB8.query_window.all_failed, false);
    assert.equal(resB8.query_window.budget_exhausted, false);
    assert.equal(resB8.query_window.chunks_failed, 1);
    assert.ok(resB8.query_window.chunks_succeeded >= 1);
    assert.equal(resB8.query_window.data_completeness, "partial");
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("P9-R4.1.2 P0-A: separates origin_only_fragments / destination_only_fragments from relevant_incomplete_voyages without false 222 inflation", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sitc-r412-p0a-"));
  const origFrags = Array.from({ length: 5 }, (_, i) => ({
    shipName: `SITC ORIGONLY ${i}`, shipCode: `O${i}`, voyNo: `271${i}E`, carrierName: "SITC",
    ports: [{ itemNo: 1, portId: "JPTYO", eta: "2027-07-05T06:00:00", etd: "2027-07-05T12:00:00" }]
  }));
  const destFrags = Array.from({ length: 20 }, (_, i) => ({
    shipName: `SITC DESTONLY ${i}`, shipCode: `D${i}`, voyNo: `272${i}N`, carrierName: "SITC",
    ports: [{ itemNo: 1, portId: "CNSHA", eta: "2027-07-06T06:00:00", etd: "2027-07-06T12:00:00" }]
  }));
  const client = {
    isConfigured: () => true,
    async getAuthMeta() { return { configured: true, tokenValid: true }; },
    async getCities() { return { items: [] }; },
    async getVoyages({ portId, shipName, voyNo } = {}) {
      if (shipName === "SITC GOOD" && voyNo === "2701W") {
        return {
          items: [{
            shipName: "SITC GOOD", shipCode: "SGD", voyNo: "2701W", carrierName: "SITC",
            ports: [
              { itemNo: 1, portId: "JPTYO", eta: "2027-07-02T09:00:00", etd: "2027-07-02T18:00:00" },
              { itemNo: 2, portId: "JPYOK", eta: "2027-07-03T06:00:00", etd: "2027-07-03T12:00:00" },
              { itemNo: 3, portId: "CNSHA", eta: "2027-07-05T10:00:00", etd: "2027-07-05T20:00:00" }
            ]
          }],
          hasMore: false
        };
      }
      if (portId === "JPTYO") {
        return {
          items: [
            {
              shipName: "SITC GOOD", shipCode: "SGD", voyNo: "2701W", carrierName: "SITC",
              ports: [{ itemNo: 1, portId: "JPTYO", eta: "2027-07-02T09:00:00", etd: "2027-07-02T18:00:00" }]
            },
            ...origFrags
          ],
          hasMore: false
        };
      }
      if (portId === "CNSHA") {
        return {
          items: [
            {
              shipName: "SITC GOOD", shipCode: "SGD", voyNo: "2701W", carrierName: "SITC",
              ports: [{ itemNo: 3, portId: "CNSHA", eta: "2027-07-05T10:00:00", etd: "2027-07-05T20:00:00" }]
            },
            ...destFrags
          ],
          hasMore: false
        };
      }
      return { items: [], hasMore: false };
    }
  };

  try {
    const sync = createSitcSyncService({ client, cacheDir: path.join(tmp, "p0a") });
    const snap = {
      fetched_at: "2027-07-01T00:00:00Z",
      window: { from: "2027-07-01", to: "2027-07-31", etdFrom: "2027-07-01", etdTo: "2027-07-31" },
      coverage: { partial_fleet: true },
      ports: {},
      voyages: []
    };
    const r = await sync.queryExtendedSchedules(snap, {
      origin: "JPTYO",
      destination: "CNSHA",
      dateFrom: "2027-07-01",
      dateTo: "2027-07-10"
    });
    assert.equal(r.direct.length, 1);
    assert.equal(r.direct[0].evidence_level, "FULL_ROTATION_VERIFIED");
    assert.equal(r.incomplete_voyages_count, 0, "Unrelated extended port fragments must not inflate incomplete_voyages_count");
    assert.equal(r.incomplete_breakdown.origin_only_fragments, 5);
    assert.equal(r.incomplete_breakdown.destination_only_fragments, 20);
    assert.equal(r.incomplete_breakdown.relevant_incomplete_voyages, 0);
    assert.equal(r.incomplete_breakdown.unresolved_rotation_candidates, 0);
    assert.equal(r.query_window.data_completeness, "complete");

    const { server } = createAppServer({ rootDir: process.cwd(), syncService: sync, client });
    await new Promise((res) => server.listen(0, "127.0.0.1", res));
    try {
      const h = await fetch(`http://127.0.0.1:${server.address().port}/api/sitc/live/schedules?origin=JPTYO&destination=CNSHA&dateFrom=2027-07-01&dateTo=2027-07-10`);
      const body = await h.json();
      assert.equal(body.incomplete_voyages_count, 0);
      assert.equal(body.incomplete_breakdown.destination_only_fragments, 20);
      assert.equal(body.incomplete_breakdown.origin_only_fragments, 5);
    } finally {
      await new Promise((res) => server.close(res));
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("P9-R4.1.2 P0-B: tracks recovery queue cap across 0/11/12/13/20 candidates, distinguishes queue_cap from budget_exhausted, and resumes without re-fetching recovered ships", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sitc-r412-p0b-"));

  function makeNDirectPortClient(n) {
    const shipCalls = [];
    const vessels = Array.from({ length: n }, (_, idx) => {
      const num = idx + 1;
      const day = String(1 + Math.floor(idx / 2)).padStart(2, "0");
      const arrDay = String(5 + Math.floor(idx / 2)).padStart(2, "0");
      const hour = String(8 + (idx % 2) * 6).padStart(2, "0");
      return {
        shipName: `SITC QSHIP ${String(num).padStart(2, "0")}`,
        shipCode: `Q${num}`,
        voyNo: `27${String(num).padStart(2, "0")}W`,
        dep: `2027-08-${day}T${hour}:00:00`,
        arr: `2027-08-${arrDay}T10:00:00`
      };
    });
    const client = {
      isConfigured: () => true,
      async getVoyages({ portId, shipName, voyNo } = {}) {
        if (shipName && voyNo) {
          shipCalls.push(`${shipName}|${voyNo}`);
          const found = vessels.find((v) => v.shipName === shipName && v.voyNo === voyNo);
          if (!found) return { items: [], hasMore: false };
          return {
            items: [{
              shipName: found.shipName, shipCode: found.shipCode, voyNo: found.voyNo, carrierName: "SITC",
              ports: [
                { itemNo: 1, portId: "JPTYO", eta: found.dep, etd: found.dep },
                { itemNo: 2, portId: "JPYOK", eta: found.dep.slice(0, 10) + "T20:00:00", etd: found.dep.slice(0, 10) + "T22:00:00" },
                { itemNo: 3, portId: "CNSHA", eta: found.arr, etd: found.arr }
              ]
            }],
            hasMore: false
          };
        }
        if (portId === "JPTYO") {
          return {
            items: vessels.map((v) => ({
              shipName: v.shipName, shipCode: v.shipCode, voyNo: v.voyNo, carrierName: "SITC",
              ports: [{ itemNo: 1, portId: "JPTYO", eta: v.dep, etd: v.dep }]
            })),
            hasMore: false
          };
        }
        if (portId === "CNSHA") {
          return {
            items: vessels.map((v) => ({
              shipName: v.shipName, shipCode: v.shipCode, voyNo: v.voyNo, carrierName: "SITC",
              ports: [{ itemNo: 3, portId: "CNSHA", eta: v.arr, etd: v.arr }]
            })),
            hasMore: false
          };
        }
        return { items: [], hasMore: false };
      }
    };
    return { client, shipCalls };
  }

  const snapBase = { fetched_at: "2027-08-01T00:00:00Z", window: { from: "2027-08-01", to: "2027-08-28" }, coverage: { partial_fleet: true }, voyages: [] };

  try {
    // 1) 0, 11, 12 candidates within batchLimit=12 and budgetMax=40 -> all processed cleanly without queue cap
    for (const count of [0, 11, 12]) {
      const { client } = makeNDirectPortClient(count);
      const sync = createSitcSyncService({ client, extendedBudgetMax: 40, cacheDir: path.join(tmp, `n-${count}`) });
      const r = await sync.queryExtendedSchedules(snapBase, { origin: "JPTYO", destination: "CNSHA", dateFrom: "2027-08-01", dateTo: "2027-08-20", limit: 20 });
      assert.equal(r.query_window.candidates_total, count);
      assert.equal(r.query_window.candidates_processed, count);
      assert.equal(r.query_window.candidates_unresolved, 0);
      assert.equal(r.query_window.queue_cap_reached, false);
      assert.equal(r.query_window.budget_exhausted, false);
      assert.equal(r.query_window.data_completeness, "complete");
    }

    // 2) 13 candidates with budgetMax=40 (budget NOT exhausted, queue cap=12 triggers cleanly -> 2nd query recovers #13 without re-calling #1..#12)
    const { client: c13, shipCalls: sc13 } = makeNDirectPortClient(13);
    const sync13 = createSitcSyncService({ client: c13, extendedBudgetMax: 40, cacheDir: path.join(tmp, "n-13") });
    const r13a = await sync13.queryExtendedSchedules(snapBase, { origin: "JPTYO", destination: "CNSHA", dateFrom: "2027-08-01", dateTo: "2027-08-20", limit: 20 });
    assert.equal(sc13.length, 12);
    assert.equal(r13a.query_window.candidates_total, 13);
    assert.equal(r13a.query_window.candidates_processed, 12);
    assert.equal(r13a.query_window.candidates_unresolved, 1);
    assert.equal(r13a.query_window.deferred_by_queue_cap, 1);
    assert.equal(r13a.query_window.deferred_by_budget, 0);
    assert.equal(r13a.query_window.queue_cap_reached, true);
    assert.equal(r13a.query_window.budget_exhausted, false);
    assert.equal(r13a.query_window.all_failed, false);
    assert.equal(r13a.query_window.data_completeness, "partial_queue_capped");
    assert.equal(r13a.query_window.recovery_queue.deferred_candidates[0].baseId, "SITC QSHIP 13|2713W");
    assert.equal(r13a.query_window.recovery_queue.deferred_candidates[0].reason, "queue_cap_limit");
    assert.equal(r13a.direct.find((d) => d.legs[0].vessel === "SITC QSHIP 13").evidence_level, "QUERY_PAIR_EVIDENCE_ONLY");

    // 2nd query: pre-hydrates 1..12 from cache (0 duplicate HTTP calls), fetches ONLY ship #13!
    const r13b = await sync13.queryExtendedSchedules(snapBase, { origin: "JPTYO", destination: "CNSHA", dateFrom: "2027-08-01", dateTo: "2027-08-20", limit: 20 });
    assert.equal(sc13.length, 13, "Second query must NOT re-request already recovered ships 1..12");
    assert.equal(r13b.query_window.candidates_total, 13);
    assert.equal(r13b.query_window.candidates_processed, 13);
    assert.equal(r13b.query_window.candidates_unresolved, 0);
    assert.equal(r13b.query_window.recovery_queue.candidates_cached_reused, 12);
    assert.equal(r13b.query_window.queue_cap_reached, false);
    assert.equal(r13b.query_window.data_completeness, "complete");
    assert.equal(r13b.direct.find((d) => d.legs[0].vessel === "SITC QSHIP 13").evidence_level, "FULL_ROTATION_VERIFIED");

    // 3) 20 candidates with generous budget=40 -> 12 + 8 across two queries
    const { client: c20, shipCalls: sc20 } = makeNDirectPortClient(20);
    const sync20 = createSitcSyncService({ client: c20, extendedBudgetMax: 40, cacheDir: path.join(tmp, "n-20-gen") });
    const r20a = await sync20.queryExtendedSchedules(snapBase, { origin: "JPTYO", destination: "CNSHA", dateFrom: "2027-08-01", dateTo: "2027-08-20", limit: 25 });
    assert.equal(r20a.query_window.candidates_total, 20);
    assert.equal(r20a.query_window.candidates_processed, 12);
    assert.equal(r20a.query_window.deferred_by_queue_cap, 8);
    assert.equal(r20a.query_window.queue_cap_reached, true);
    assert.equal(r20a.query_window.budget_exhausted, false);

    const r20b = await sync20.queryExtendedSchedules(snapBase, { origin: "JPTYO", destination: "CNSHA", dateFrom: "2027-08-01", dateTo: "2027-08-20", limit: 25 });
    assert.equal(sc20.length, 20);
    assert.equal(r20b.query_window.candidates_total, 20);
    assert.equal(r20b.query_window.candidates_processed, 20);
    assert.equal(r20b.query_window.candidates_unresolved, 0);
    assert.equal(r20b.query_window.recovery_queue.candidates_cached_reused, 12);
    assert.equal(r20b.query_window.data_completeness, "complete");

    // 4) 20 candidates hitting default budget=18 BEFORE batchCap=12? Let's test default 18 budget: 2 port chunks leave 16 budget slots, or budgetMax=10 leaves 8 recovery slots -> BOTH budget_exhausted (4 in batch) AND deferred_by_queue_cap (8 beyond 12) tracked simultaneously!
    const { client: c20Bud } = makeNDirectPortClient(20);
    const sync20Bud = createSitcSyncService({ client: c20Bud, extendedBudgetMax: 10, maxRecoveryBatch: 12, cacheDir: path.join(tmp, "n-20-bud") });
    const r20Bud = await sync20Bud.queryExtendedSchedules(snapBase, { origin: "JPTYO", destination: "CNSHA", dateFrom: "2027-08-01", dateTo: "2027-08-20", limit: 25 });
    assert.equal(r20Bud.query_window.candidates_total, 20);
    assert.equal(r20Bud.query_window.candidates_processed, 8); // 10 max - 2 port chunks = 8
    assert.equal(r20Bud.query_window.deferred_by_budget, 4); // slots 9..12 inside batch stopped by budget
    assert.equal(r20Bud.query_window.deferred_by_queue_cap, 8); // slots 13..20 deferred by queue cap
    assert.equal(r20Bud.query_window.candidates_unresolved, 12);
    assert.equal(r20Bud.query_window.budget_exhausted, true);
    assert.equal(r20Bud.query_window.queue_cap_reached, true);
    assert.equal(r20Bud.query_window.data_completeness, "partial_budget_exhausted");
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

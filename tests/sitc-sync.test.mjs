import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { normalizePortCalls, normalizeDateTime, isSitcOperatedVoyage, createSitcSyncService } from "../server/lib/sitc-sync.mjs";
import { createSitcClient, SitcApiError } from "../server/lib/sitc-client.mjs";
import { createAppServer } from "../server/index.mjs";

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
  assert.equal(isSitcOperatedVoyage({ carrierName: "EVERGREEN SHIPPING", shipName: "EVER CLEVER" }), false);
  assert.equal(isSitcOperatedVoyage({ carrierName: "深圳外订舱", shipName: "SITC HAKATA" }), false);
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
      const net = await (await fetch(`${base}/api/sitc/network`)).json();
      assert.equal(net.ok, true);
      assert.equal(net.data_status, "stale_on_error");
      assert.equal(net.capabilities.ais_realtime_position, false);

      const portRes = await (await fetch(`${base}/api/sitc/ports/MYKCH`)).json();
      assert.equal(portRes.ok, true);
      assert.equal(portRes.calls[0].ata, null);
      assert.equal(portRes.calls[0].next_port.portCode, "VNSGN");

      const blockedEnv = await fetch(`${base}/.env`);
      assert.equal(blockedEnv.status, 403);
      const blockedServer = await fetch(`${base}/server/index.mjs`);
      assert.equal(blockedServer.status, 403);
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

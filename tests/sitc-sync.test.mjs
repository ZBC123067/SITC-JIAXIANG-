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

import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import os from "node:os";
import { createPortSearchService } from "../server/lib/port-search.mjs";
import { createSitcSyncService } from "../server/lib/sitc-sync.mjs";
import { createAppServer } from "./helpers/live.mjs";

test("PortSearchService handles single Chinese char, full CN/EN names, mixed case, UN/LOCODE, validated 3-letter short codes, and API fallback", async () => {
  const apiQueries = [];
  let failApi = false;

  const mockClient = {
    async getCities({ keyword }) {
      apiQueries.push(keyword);
      if (failApi) throw new Error("V21 cities timeout");
      // Simulate V21 behavior: case-sensitive uppercase English & single-char CN match
      if (keyword === "古") {
        return {
          items: [
            { cityCode: "INSIL", cityName: "SILIGURI", cityNameCn: "西里古里", countryCode: "IN" },
            { cityCode: "MYKCH", cityName: "KUCHING, SARAWAK", cityNameCn: "古晋", countryCode: "MY" },
            { cityCode: "MYPGU", cityName: "PASIR GUDANG", cityNameCn: "巴西古当", countryCode: "MY" }
          ]
        };
      }
      if (keyword === "SHANGHAI") {
        return {
          items: [
            { cityCode: "CNPVG", cityName: "SHANGHAI PU DONG APT", cityNameCn: "SHANGHAI PU DONG APT", countryCode: "CN" },
            { cityCode: "CNSHA", cityName: "SHANGHAI", cityNameCn: "上海", countryCode: "CN" }
          ]
        };
      }
      if (keyword === "SHEKOU") {
        return {
          items: [{ cityCode: "CNSHK", cityName: "SHEKOU", cityNameCn: "蛇口", countryCode: "CN" }]
        };
      }
      if (keyword === "SHA") {
        // Simulate V21 alphabetical truncation where SHA page 1 returns unrelated A* codes
        return {
          items: [
            { cityCode: "AESHJ", cityName: "SHARJAH", cityNameCn: "SHARJAH", countryCode: "AE" }
          ]
        };
      }
      return { items: [] };
    }
  };

  const coordRaw = JSON.parse(
    await fs.readFile(path.resolve(process.cwd(), "server/data/port-coordinates.json"), "utf8")
  );
  const mockSnap = {
    ports: {
      MYKCH: { ...coordRaw.ports.MYKCH, port_name: "KUCHING, SARAWAK", port_name_cn: "古晋" },
      CNSHA: { ...coordRaw.ports.CNSHA, port_name: "SHANGHAI", port_name_cn: "上海" },
      CNSHK: { ...coordRaw.ports.CNSHK, port_name: "SHEKOU", port_name_cn: "蛇口" }
    },
    voyages: [
      { port_calls: [{ portCode: "MYKCH" }, { portCode: "CNSHK" }, { portCode: "CNSHA" }] }
    ]
  };

  const svc = createPortSearchService({
    sitcClient: mockClient,
    getNetworkSnapshot: async () => ({ snapshot: mockSnap }),
    getCoordRegistry: async () => coordRaw.ports
  });

  // 1. Single Chinese character
  const rSingleZh = await svc.search("古");
  assert.ok(rSingleZh.items.some((i) => i.port_code === "MYKCH"));

  // 2. Mixed-case English must normalize to uppercase for V21 API + prioritize seaport CNSHA over airport CNPVG
  const rShanghai = await svc.search("Shanghai");
  assert.ok(apiQueries.includes("SHANGHAI"));
  assert.equal(rShanghai.items[0].port_code, "CNSHA");

  // 3. Verified 3-letter short codes
  const rKch = await svc.search("KCH");
  assert.equal(rKch.items[0].port_code, "MYKCH");
  assert.equal(rKch.items[0].match_type, "verified_short_code");

  const rSha = await svc.search("SHA");
  assert.equal(rSha.items[0].port_code, "CNSHA");

  const rShk = await svc.search("SHK");
  assert.equal(rShk.items[0].port_code, "CNSHK");

  // 4. Non-existent port
  const rNone = await svc.search("ZZZZNONEXISTENT");
  assert.equal(rNone.items.length, 0);

  // 5. Outage fallback: API failure still returns real ports from local index with error_fallback marker
  svc.clearCache();
  failApi = true;
  const rFallback = await svc.search("Shekou");
  assert.equal(rFallback.api_status, "error_fallback");
  assert.equal(rFallback.items[0].port_code, "CNSHK");
});

test("HTTP route /api/sitc/live/ports/search matches before /api/sitc/live/ports/:portCode", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sitc-search-http-"));
  const sync = createSitcSyncService({
    client: {},
    coordFilePath: path.resolve(process.cwd(), "server/data/port-coordinates.json"),
    cacheDir: tmp
  });
  const portSearch = createPortSearchService({
    sitcClient: null,
    getNetworkSnapshot: async () => ({ snapshot: { ports: {}, voyages: [] } }),
    getCoordRegistry: () => sync.loadCoordRegistry()
  });

  const { server } = createAppServer({
    rootDir: process.cwd(),
    syncService: sync,
    portSearchService: portSearch,
    client: { getAuthMeta: async () => ({ ok: true }) }
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await (await fetch(`${base}/api/sitc/live/ports/search?q=${encodeURIComponent("古晋")}`)).json();
    assert.equal(res.ok, true);
    assert.equal(res.items[0].port_code, "MYKCH");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

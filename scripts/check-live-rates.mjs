// Only read the private server file. Never print a customer, agreement number or price.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { once } from "node:events";
import { createIlogServer } from "../server/index.mjs";
import { agreementPreview, loadReference } from "../server/lib/live-agreements.mjs";
import { buildAgreementTemplateXlsxBuffer, parseAgreementsFromXlsxBuffer } from "../server/lib/agreement-engine.mjs";
import { pricePorts } from "../server/lib/port-names.mjs";
import { eastMalaysiaPreview } from "../server/lib/east-my-rates.mjs";
import { buildRateTemplateXlsxBuffer, loadRatesStore, parseRatesFromXlsxBuffer } from "../server/lib/rate-engine.mjs";
import "../assets/rate-engine.js";

const market = loadRatesStore();
const source = await loadReference().catch(() => {
  // Filesystem and JSON parser errors can include a sensitive path or cell contents.
  console.error("无法读取协议原表，请检查 SITC_AGREEMENTS_FILE 或本机默认私有文件的路径、权限和 JSON 格式。");
  process.exit(1);
});
const review = agreementPreview(source);
assert.deepEqual(review.groups.map(g => g.lanes.length).sort((a,b) => a-b), [1, 3, 11, 15, 54]);
if (!market.items.length) {
  console.error("无法读取东马运价原表，请检查 SITC_EAST_MY_RATES_FILE 或本机默认私有文件的路径、权限和 JSON 格式。");
  process.exit(1);
}
assert.equal(source.items.length, 84);
const lane = row => [row.agreementCode, row.originCode, row.podCode].join("/");
function verifyRoundtrip(original, exported) {
  const rows = new Map(exported.items.map(row => [lane(row), row]));
  assert.equal(rows.size, original.items.length);
  assert.equal(exported.items.length, original.items.length);
  for (const [i, row] of original.items.entries()) {
    const value = rows.get(lane(row));
    assert.ok(value, `Missing port pair in row ${i + 1}`);
    for (const key of Object.keys(row)) {
      if (key === "updatedAt") continue;
      assert.ok(isDeepStrictEqual(row[key], value[key]), `Changed ${key} in row ${i + 1}`);
    }
  }
}
verifyRoundtrip(source, parseAgreementsFromXlsxBuffer(buildAgreementTemplateXlsxBuffer(source)));
verifyRoundtrip(market, parseRatesFromXlsxBuffer(buildRateTemplateXlsxBuffer(market)));
const { rows } = eastMalaysiaPreview(market);
const dataset = { base_rate_periods: rows.map(row => row.rate) };
for (const [index, row] of market.items.entries()) {
  const price = SitcRates.resolveGeneralRate(dataset, {
    origin_code: row.originCode, destination: row.podCode, etd: "2026-12-15"
  });
  assert.ok(price.of["20GP"] === row.rate20 && price.of["40GP"] === row.rate40 && price.of["40HC"] === row.rate40,
    `Market mismatch in row ${index + 1}`);
}
const server = createIlogServer({
  preview: true, requestProvider: async () => assert.fail("Unexpected external request"),
  live: { rateLimits: { heavyPerMin: 100 }, logSink: () => {} }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  const base = "http://127.0.0.1:" + server.address().port;
  const network = await (await fetch(base + "/api/sitc/live/network?compact=1")).json();
  const searchable = new Set([...Object.keys(network.ports), ...network.rate_ports.map(port => port.code)]);
  assert.equal(network.rate_ports.length, pricePorts().length);
  for (const [index, row] of source.items.entries()) {
    assert.ok(searchable.has(row.originCode) && searchable.has(row.podCode), `Unlisted port in row ${index + 1}`);
    const response = await fetch(base + "/api/agreements/lookup", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ origin: row.originCode, destination: row.podCode, code: row.agreementCode })
    });
    const price = await response.json();
    assert.ok(response.ok && price.matched, `No selling price for row ${index + 1}`);
    assert.ok(!/cost20|cost40|warnings|底价/i.test(JSON.stringify(price)));
    for (const field of ["rate20", "rate40", "via", "country", "terminalNote", "includes", "originDd", "destDd", "remarks"]) {
      assert.ok(row[field] === price[field], `Changed ${field} for row ${index + 1}`);
    }
  }
} finally {
  server.close();
  await once(server, "close");
}
console.log(`Verified ${market.items.length} market rows, ${source.items.length} selling-only lookups in ${review.groups.length} agreement groups, and lossless XLSX round trips.`);

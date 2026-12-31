import test from "node:test";
import assert from "node:assert/strict";
import { buildRateTemplateXlsxBuffer, loadRatesStore, lookupRate, parseRatesFromXlsxBuffer, summarizeOrigins } from "../server/lib/rate-engine.mjs";
import { parseXlsxBuffer } from "../server/lib/intake/xlsx-safe-reader.mjs";
import { createAppServer } from "./helpers/live.mjs";
import { marketFile } from "./helpers/market-table.mjs";

const prices = ({ hasRate, rate20, rate40 }) => [hasRate, rate20, rate40];

test("P10-R4: an East Malaysia table covers MYBKI, MYBTU and MYKCH with zero fabricated routes", async t => {
  const store = loadRatesStore(await marketFile(t));
  assert.deepEqual(summarizeOrigins(store.items).map(o => [o.code, o.count]), [["MYBKI", 7], ["MYBTU", 3], ["MYKCH", 8]]);

  // Direct and multi-port rows across all 3 origins, with port names in English or Chinese
  for (const pod of ["CNTXG", "CNDLC"]) assert.deepEqual(prices(lookupRate(store, "MYBKI", pod)), [true, 111, 222]);
  for (const pod of ["CNSHA", "CNNGB"]) assert.deepEqual(prices(lookupRate(store, "MYBKI", pod)), [true, 115, 225]);
  assert.equal(lookupRate(store, "MYBKI", "CNTXG").includes, "INCL LSS");
  assert.deepEqual(prices(lookupRate(store, "MYBTU", "JPTYO")), [true, 310, 620]);
  assert.deepEqual(prices(lookupRate(store, "MYKCH", "CNSHA")), [true, 105, 205]);
  assert.equal(lookupRate(store, "MYKCH", "KRPUS").includes, "INCL LSS/KRCIC/KREBS/KRCIS");
  for (const tw of ["TWKEL", "TWKHH", "TWTXG"]) {
    assert.deepEqual(prices(lookupRate(store, "MYKCH", tw)), [true, 170, 330], tw);
  }

  // Formula add-on evaluation
  const yantai = lookupRate(store, "MYBKI", "CNYNT");
  assert.deepEqual(prices(yantai), [true, 150, 290]);
  assert.match(yantai.formulaBreakdown, /QINGDAO/);
  assert.deepEqual(prices(lookupRate(store, "MYKCH", "CNFOC")), [true, 173, 315]);

  // A suspected typo keeps the sheet's value and gets a warning
  const manila = lookupRate(store, "MYBKI", "PHMNN");
  assert.deepEqual(prices(manila), [true, 260, 130]);
  assert.match(manila.warnings.join(), /40HQ \(130\) 低于 20GP \(260\)/);

  // An unmaintained origin must never fabricate a price
  assert.equal(lookupRate(store, "CNSHA", "MYKCH").hasRate, false);
});

test("P10-R4: the exported table has one sheet per origin and reads back with the same prices", async t => {
  const store = loadRatesStore(await marketFile(t));
  const buffer = buildRateTemplateXlsxBuffer(store, { mode: "current" });
  assert.equal(parseXlsxBuffer(buffer).tables.length, 3);
  const { items } = parseRatesFromXlsxBuffer(buffer);
  const table = rows => rows.map(({ originCode, podCode }) => [originCode, podCode, ...prices(lookupRate({ items: rows }, originCode, podCode))]).sort();
  assert.deepEqual(table(items), table(store.items));
});

test("P10-R4: Admin-only reference table, no direct mutation and XLSX template", async t => {
  async function app(ratesFile) {
    const { server } = createAppServer({ ratesFile });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    return (path, init) => fetch(`http://127.0.0.1:${server.address().port}/api/rates/east-my${path}`, init);
  }
  const file = await marketFile(t);
  const query = await app(file);
  const table = await (await query("?origin=MYBKI&destination=CNTXG")).json();
  assert.equal(table.ok, true);
  assert.deepEqual(prices(table.matched), [true, 111, 222]);
  assert.equal(table.total_count, 18);
  assert.equal(table.unread, "");
  const flagged = table.rows.filter(row => row.warning);
  assert.deepEqual(flagged.map(row => row.destination), ["PHMNN", "HKHKG"]);
  // The remark only repeats the origin, so no customer sees it. The row still asks for a check.
  assert.equal(flagged[1].rate.includes, "");
  assert.match(flagged[1].warning, /bintulu/);

  const change = { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ originCode: "MYBKI" }) };
  assert.equal((await query("/item", change)).status, 404);

  async function template(ask, mode) {
    const response = await ask("/template-xlsx?mode=" + mode);
    if (response.status !== 200) return response.status;
    assert.match(response.headers.get("content-type"), /spreadsheetml/);
    return Buffer.from(await response.arrayBuffer()).subarray(0, 2).toString();
  }
  assert.equal(await template(query, "template"), "PK");
  assert.equal(await template(query, "current"), "PK");

  // A server without the private table says so. The empty template and uploads still work.
  const empty = await app(file + ".missing");
  const missing = await empty("");
  assert.equal(missing.status, 503);
  assert.match((await missing.json()).message, /SITC_EAST_MY_RATES_FILE/);
  assert.equal(await template(empty, "current"), 503);
  assert.equal(await template(empty, "template"), "PK");
});

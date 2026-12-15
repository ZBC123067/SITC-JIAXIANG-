import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_RATES_FILE,
  buildRateTemplateXlsxBuffer,
  deleteRateItem,
  importRatesIntoStore,
  loadRatesStore,
  lookupRate,
  summarizeOrigins,
  upsertRateItem
} from "../server/lib/rate-engine.mjs";
import { parseXlsxBuffer } from "../server/lib/intake/xlsx-safe-reader.mjs";
import {
  auditAndDedupeAgreements,
  lookupAgreementRate,
  summarizeAgreements
} from "../server/lib/agreement-engine.mjs";
import { createAppServer } from "../server/index.mjs";

test("P10-R4: seeded East Malaysia rate table covers MYBKI, MYBTU, MYKCH accurately with zero fabricated routes", () => {
  const store = loadRatesStore(DEFAULT_RATES_FILE);
  assert.ok(store.items.length >= 215, `expected >= 215 expanded port rates, got ${store.items.length}`);

  const origins = summarizeOrigins(store.items);
  const byOrigin = new Map(origins.map((o) => [o.code, o.count]));
  assert.equal(byOrigin.get("MYBKI"), 73);
  assert.equal(byOrigin.get("MYBTU"), 72);
  assert.equal(byOrigin.get("MYKCH"), 73);

  // Spot-check direct & multi-port expanded rates across all 3 origins
  const kkTianjin = lookupRate(store, "MYBKI", "CNTXG");
  assert.equal(kkTianjin.hasRate, true);
  assert.equal(kkTianjin.rate20, 500);
  assert.equal(kkTianjin.rate40, 650);
  assert.equal(kkTianjin.includes, "INCL LSS");

  const kkDalian = lookupRate(store, "MYBKI", "CNDLC");
  assert.equal(kkDalian.hasRate, true);
  assert.equal(kkDalian.rate20, 500);
  assert.equal(kkDalian.rate40, 650);

  const btuTokyo = lookupRate(store, "MYBTU", "JPTYO");
  assert.equal(btuTokyo.hasRate, true);
  assert.equal(btuTokyo.rate20, 600);
  assert.equal(btuTokyo.rate40, 800);

  const kchShanghai = lookupRate(store, "MYKCH", "CNSHA");
  assert.equal(kchShanghai.hasRate, true);
  assert.equal(kchShanghai.rate20, 300);
  assert.equal(kchShanghai.rate40, 500);

  const kchBusan = lookupRate(store, "MYKCH", "KRPUS");
  assert.equal(kchBusan.hasRate, true);
  assert.equal(kchBusan.rate20, 400);
  assert.equal(kchBusan.rate40, 600);
  assert.equal(kchBusan.includes, "INCL LSS/KRCIC/KREBS/KRCIS");

  // Multi-port Taiwan splitting
  for (const tw of ["TWKEL", "TWKHH", "TWTXG"]) {
    const r = lookupRate(store, "MYKCH", tw);
    assert.equal(r.hasRate, true, `expected ${tw} rate`);
    assert.equal(r.rate20, 450);
    assert.equal(r.rate40, 700);
  }

  // Formula add-on evaluation
  const kkYantai = lookupRate(store, "MYBKI", "CNYNT");
  assert.equal(kkYantai.hasRate, true);
  assert.equal(kkYantai.rate20, 600);
  assert.equal(kkYantai.rate40, 750);
  assert.match(kkYantai.formulaBreakdown || "", /QINGDAO/);

  const kchFuzhou = lookupRate(store, "MYKCH", "CNFOC");
  assert.equal(kchFuzhou.hasRate, true);
  assert.equal(kchFuzhou.rate20, 440);
  assert.equal(kchFuzhou.rate40, 710);

  // Verbatim preservation + warning on suspected typo MYBKI -> MANILA NORTH (700/100)
  const kkManilaNorth = lookupRate(store, "MYBKI", "PHMNN");
  assert.equal(kkManilaNorth.hasRate, true);
  assert.equal(kkManilaNorth.rate20, 700);
  assert.equal(kkManilaNorth.rate40, 100);
  assert.ok(kkManilaNorth.warnings.length > 0, "expected anomaly warning for 40HQ < 20GP");

  // Unmaintained origin must never fabricate a price
  const unmaintained = lookupRate(store, "CNSHA", "MYKCH");
  assert.equal(unmaintained.hasRate, false);
});

test("P10-R4: CRUD persistence, dynamic formula recalculation & editable xlsx template round-trip", () => {
  const tmpFile = path.join(os.tmpdir(), `sitc-rates-test-${Date.now()}.json`);
  try {
    const seed = fs.readFileSync(DEFAULT_RATES_FILE, "utf8");
    fs.writeFileSync(tmpFile, seed, "utf8");

    // 1. Update base port QINGDAO for MYBKI -> YANTAI & RIZHAO formulas auto-recalculate!
    const { store: updated } = upsertRateItem({
      originCode: "MYBKI",
      podCode: "CNTAO",
      podNameEn: "QINGDAO",
      podNameCn: "青岛",
      area: "CHINA",
      rate20: 550,
      rate40: 600,
      includes: "INCL LSS"
    }, tmpFile);
    const yantaiAfter = lookupRate(updated, "MYBKI", "CNYNT");
    assert.equal(yantaiAfter.rate20, 650);
    assert.equal(yantaiAfter.rate40, 800);

    // 2. Delete a single port
    const { deleted, store: afterDel } = deleteRateItem("MYBKI", "CNQZH", tmpFile);
    assert.equal(deleted, true);
    assert.equal(lookupRate(afterDel, "MYBKI", "CNQZH").hasRate, false);

    // 3. Export current table to editable .xlsx and re-import cleanly
    const xlsxBuf = buildRateTemplateXlsxBuffer(afterDel, { mode: "current" });
    const parsedXlsx = parseXlsxBuffer(xlsxBuf);
    assert.ok(parsedXlsx.tables.length >= 3, "exported xlsx should keep 3 origin sheets");

    const importRes = importRatesIntoStore({
      buffer: xlsxBuf,
      filename: "roundtrip.xlsx",
      mode: "replace_all"
    }, tmpFile);
    assert.ok(importRes.importedCount >= 210);
    assert.equal(lookupRate(importRes.store, "MYBKI", "CNYNT").rate20, 650);

    // 4. CSV import with merge mode
    const csvRes = importRatesIntoStore({
      csvText: "启运港,目的港,AREA,运价,备注\nSHANGHAI,KUCHING,MALAYSIA,320/520,INCL LSS\n",
      filename: "shanghai-add.csv",
      mode: "merge"
    }, tmpFile);
    const shaKch = lookupRate(csvRes.store, "CNSHA", "MYKCH");
    assert.equal(shaKch.hasRate, true);
    assert.equal(shaKch.rate20, 320);
    assert.equal(shaKch.rate40, 520);
  } finally {
    try { fs.unlinkSync(tmpFile); } catch {}
  }
});

test("P10-R4: HTTP REST APIs (/api/rates, PUT/DELETE item, POST import, GET template-xlsx)", async () => {
  const tmpFile = path.join(os.tmpdir(), `sitc-rates-http-${Date.now()}.json`);
  fs.writeFileSync(tmpFile, fs.readFileSync(DEFAULT_RATES_FILE, "utf8"), "utf8");
  const { server } = createAppServer({ ratesFile: tmpFile });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const r1 = await fetch(`${base}/api/rates?origin=MYBKI&destination=CNTXG`);
    assert.equal(r1.status, 200);
    const d1 = await r1.json();
    assert.equal(d1.ok, true);
    assert.equal(d1.matched?.hasRate, true);
    assert.equal(d1.matched?.rate20, 500);
    assert.equal(d1.matched?.rate40, 650);

    const rPut = await fetch(`${base}/api/rates/item`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        originCode: "MYBKI",
        podCode: "PHMNN",
        podNameEn: "MANILA NORTH",
        podNameCn: "马尼拉北港",
        area: "PHILIPPINES",
        rate20: 700,
        rate40: 1000,
        includes: "INCL LSS"
      })
    });
    assert.equal(rPut.status, 200);
    const dPut = await rPut.json();
    assert.equal(dPut.item?.rate40, 1000);

    const rTpl = await fetch(`${base}/api/rates/template-xlsx?mode=template`);
    assert.equal(rTpl.status, 200);
    assert.match(rTpl.headers.get("content-type") || "", /spreadsheetml/);
    const buf = Buffer.from(await rTpl.arrayBuffer());
    assert.equal(buf[0], 0x50);
    assert.equal(buf[1], 0x4b);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    try { fs.unlinkSync(tmpFile); } catch {}
  }
});

test("P10-R4: Unified V19 UI bridge wires Vessel Movement, Live Tracking 2.0, East MY schedules & Rate/Agreement Admin cleanly onto main UI", () => {
  const html = fs.readFileSync(path.resolve("index.html"), "utf8");
  const bridgeJs = fs.readFileSync(path.resolve("assets/live-api-bridge.js"), "utf8");
  const bridgeCss = fs.readFileSync(path.resolve("assets/live-api-bridge.css"), "utf8");
  assert.match(html, /id="vesselView"/);
  assert.match(html, /id="lvEastMyPanel"/);
  assert.match(html, /id="lvRateAdminModal"/);
  assert.match(bridgeJs, /api\/sitc\/vessel-movement/);
  assert.match(bridgeJs, /api\/tracking\/query/);
  assert.match(bridgeJs, /api\/agreements\/lookup/);
  assert.match(bridgeCss, /\.lv-route-active \.leaflet-tooltip\.port-click-tooltip/);
});

// Synthetic inputs only. This suite must also work in a clean checkout.
function demoAgreements() {
  return { items: Array.from({ length: 5 }, (_, i) => ({
    agreementCode: "SAMPLE0" + (i + 1), originCode: i === 1 ? "BNMUA" : "MYKCH",
    podCode: "CNSHA", podNameEn: "SHANGHAI", currency: "USD",
    rate20: i === 1 ? null : 1111, rate40: i === 2 ? null : 2222,
    cost20: i === 1 ? null : 1011, cost40: i === 2 ? null : 2022,
    via: "DEMO HUB", includes: "INCL LSS", originDd: "2 DET", destDd: "3 DEM"
  })) };
}

test("P10-R4.1: Five synthetic groups keep per-box prices, terms and private costs separate", () => {
  const store = demoAgreements();
  assert.equal(summarizeAgreements(store.items).length, 5);
  for (const row of store.items) {
    const sale = lookupAgreementRate(store, row.agreementCode, row.originCode, row.podCode);
    assert.equal(sale.matched, true);
    for (const field of ["rate20", "rate40", "via", "includes", "originDd", "destDd"]) {
      assert.equal(sale[field], row[field]);
    }
    assert.doesNotMatch(JSON.stringify(sale), /cost20|cost40|1011|2022/);
    const missing = lookupAgreementRate(store, row.agreementCode, row.originCode, "JPTYO");
    assert.equal(missing.valid, true);
    assert.equal(missing.matched, false);
  }
  assert.equal(lookupAgreementRate(store, "UNKNOWN99", "MYKCH", "CNSHA").valid, false);
  const a = auditAndDedupeAgreements([
    { ...store.items[0], terminalNote: "Pier A", rate40: 888 },
    { ...store.items[0], terminalNote: "Pier B" }
  ]);
  assert.equal(a.items.length, 1);
  assert.match(a.items[0].terminalNote, /Pier A.*Pier B/);
  assert.ok(a.warnings.length > 0);
});

test("P10-R4.1: HTTP Agreement APIs (/api/agreements/lookup, /api/agreements, PUT/DELETE, template-xlsx)", async () => {
  const tmpAg = path.join(os.tmpdir(), `sitc-agreements-http-${Date.now()}.json`);
  fs.writeFileSync(tmpAg, JSON.stringify(demoAgreements()), "utf8");
  const { server } = createAppServer({ agreementsFile: tmpAg });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const rLookup = await fetch(`${base}/api/agreements/lookup?code=SAMPLE01&origin=MYKCH&destination=CNSHA`);
    assert.equal(rLookup.status, 200);
    const dLookup = await rLookup.json();
    assert.equal(dLookup.matched, true);
    assert.equal(dLookup.rate20, 1111);
    assert.equal(dLookup.rate40, 2222);
    assert.equal(dLookup.cost20, undefined);

    const rPut = await fetch(`${base}/api/agreements/item`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        agreementCode: "MYTEST001",
        originCode: "MYKCH",
        podNameEn: "SHANGHAI",
        rate20: 280,
        rate40: 460,
        cost20: 250,
        cost40: 420,
        includes: "INCL LSS"
      })
    });
    assert.equal(rPut.status, 200);
    const dPut = await rPut.json();
    assert.equal(dPut.item?.agreementCode, "MYTEST001");
    assert.equal(dPut.item?.rate40, 460);

    const rTpl = await fetch(`${base}/api/agreements/template-xlsx?mode=current`);
    assert.equal(rTpl.status, 200);
    const buf = Buffer.from(await rTpl.arrayBuffer());
    assert.equal(buf[0], 0x50);
    assert.equal(buf[1], 0x4b);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    try { fs.unlinkSync(tmpAg); } catch {}
  }
});

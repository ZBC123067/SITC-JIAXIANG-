import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, writeFile, unlink, rmdir } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createIlogServer } from "../server/index.mjs";
import { eastMalaysiaPreview } from "../server/lib/east-my-rates.mjs";
import { buildRateTemplateXlsxBuffer, lookupRate, parseRatesFromXlsxBuffer, parseRatesFromCsvText } from "../server/lib/rate-engine.mjs";
import { buildAgreementTemplateXlsxBuffer, lookupAgreementRate, parseAgreementsFromXlsxBuffer, parseAgreementsFromCsvText } from "../server/lib/agreement-engine.mjs";
import { findPort, pricePorts } from "../server/lib/port-names.mjs";
import { buildTrackingXlsxBuffer } from "../server/lib/tracking/xlsx-tracking-export.mjs";
import { createTrackingService } from "../server/lib/tracking/tracking-service.mjs";
import { createEbusinessClient } from "../server/lib/ebusiness-client.mjs";
import { auditedPath } from "../assets/live-ui.js";
import { rotationStops } from "../assets/live-vessels.js";
import "../assets/rate-engine.js";
import "../assets/rate-display.js";
import { marketFile, marketTable } from "./helpers/market-table.mjs";

const json = body => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const requestBlocked = async () => assert.fail("Unexpected external request");
async function app(t, options = {}) {
  const server = createIlogServer({ preview: true, requestProvider: requestBlocked, ...options });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port;
  return (path, init) => fetch(base + path, init);
}
const demo = {
  agreementCode: "DEMO-01", originCode: "MYKCH", podCode: "CNSHA",
  rate20: null, rate40: 605, cost20: null, cost40: 520, label: "Test group", country: "CHINA",
  terminalNote: "TERM-A / TERM-B", via: "HUB", podNameCn: "上海", podNameEn: "SHANGHAI",
  includes: "INCL LSS", originDd: "7 DET", destDd: "14 DEM", remarks: "OK", currency: "USD"
};
async function privateTable(t) {
  const folder = await mkdtemp(join(tmpdir(), "sitc-quote-"));
  const file = join(folder, "private.json");
  await writeFile(file, JSON.stringify({ items: [demo] }));
  t.after(async () => { await unlink(file); await rmdir(folder); });
  return file;
}
const look = { code: "DEMO-01", origin: "MYKCH", destination: "CNSHA", etd: "2031-03-20" };

test("Production approval and site boundaries apply to every new pricing route", async t => {
  const agreementsFile = await privateTable(t);
  let published = false;
  const requestProvider = async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.apikey, "test-key");
    if (url.endsWith("/is_admin")) return Response.json(options.headers.authorization === "Bearer test-admin");
    assert.equal(url, "https://db.invalid/rest/v1/rpc/lookup_agreement");
    assert.deepEqual(JSON.parse(options.body), { p_code: look.code });
    return Response.json({ valid: published, code: look.code, valid_from: "2031-03-10", valid_to: "2031-04-01",
      rates: { __lanes: [{ ...demo, rate40: 700, warnings: ["internal"], cost40: 600 }] } });
  };
  const query = await app(t, { preview: false, publicOrigin: "https://shop.invalid", supabaseUrl: "https://db.invalid",
    supabasePublishableKey: "test-key", requestProvider, live: { agreementsFile, ratesFile: await marketFile(t) } });
  for (const path of ["agreements", "agreements/template-xlsx", "rates/east-my", "rates/east-my/template-xlsx", "rates/template-xlsx"]) {
    assert.equal((await query("/api/" + path)).status, 401);
    assert.equal((await query("/api/" + path, { headers: { authorization: "Bearer ordinary" } })).status, 403);
    const allowed = await query("/api/" + path, { headers: { authorization: "Bearer test-admin" } });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get("cache-control"), "no-store");
    await allowed.arrayBuffer();
  }
  for (const path of ["agreements/preview", "rates/east-my/preview"]) {
    assert.equal((await query("/api/" + path, json({}))).status, 401);
  }
  const lookup = body => query("/api/agreements/lookup", json(body)).then(r => r.json());
  assert.equal((await lookup(look)).matched, false, "private seed must never bypass publication");
  published = true;
  const sale = await lookup(look);
  assert.equal(sale.reference, false);
  assert.equal(sale.rate20, null);
  assert.equal(sale.rate40, 700);
  assert.equal(sale.terminalNote, demo.terminalNote);
  assert.doesNotMatch(JSON.stringify(sale), /cost20|cost40|warnings|internal/);
  for (const change of [{ origin: "MYBTU" }, { destination: "CNTAO" }, { etd: "2031-04-02" }, { etd: "2031-01-01" }]) {
    assert.equal((await lookup({ ...look, ...change })).matched, false);
  }
  assert.equal((await query("/api/agreements/lookup", json({ ...look, code: "DEMO-01!" }))).status, 400);
  assert.equal((await query("/api/agreements/lookup", json({ ...look, etd: "2031-02-30" }))).status, 400);
  for (const file of ["agreements-table", "rates-table"]) {
    assert.equal((await query("/server/data/" + file + ".json")).status, 404);
  }
  assert.equal((await query("/server/.cache/token-cache.json")).status, 404);
  assert.equal((await query("/api/sitc/live/network", { headers: { origin: "https://other.invalid" } })).status, 403);
  assert.equal((await query("/api/agreements/lookup", { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
  const headers = { authorization: "Bearer test-admin" };
  assert.equal((await query("/api/agreements/item", { method: "PUT", headers })).status, 404);
  assert.equal((await query("/api/rates/east-my/item", { method: "DELETE", headers })).status, 404);
  assert.equal((await query("/api/intake/parse", { method: "POST", headers })).status, 404);
});

test("Live Shanghai quotes use the published matrix and sailing-specific periods without leaking other lanes", async t => {
  const rates = { Tokyo: { rate20: 120, rate40: 203, cost20: 88, remark: "SALE" },
    Osaka: { rate20: 555, rate40: 755 } };
  const query = await app(t, { preview: false, publicOrigin: "https://shop.invalid", supabaseUrl: "https://db.invalid",
    supabasePublishableKey: "test-key", requestProvider: async url => {
      if (url.endsWith("/get_public_dataset")) return Response.json({ data: {
        ports: { Shanghai: { code: "CNSHA" }, Tokyo: { code: "JPTYO" }, Osaka: { code: "JPOSA" } },
        destination_groups: [{ ports: ["Tokyo", "Osaka"] }]
      } });
      assert.ok(url.endsWith("/lookup_agreement"));
      return Response.json({ valid: true, code: look.code, valid_to: "2031-03-31", rates });
    } });
  const lookup = change => query("/api/agreements/lookup", json({ ...look, origin: "CNSHA",
    destination: "JPTYO", ...change })).then(r => r.json());
  const base = await lookup();
  assert.equal(base.matched, true);
  assert.deepEqual(base.of, { "20GP": 120, "40GP": null, "40HC": 203 });
  assert.equal(base.remark, "SALE");
  assert.doesNotMatch(JSON.stringify(base), /cost20|Osaka|555|755/);
  rates.__lanes = [demo];
  rates.__periods = [{ destination: "Tokyo", service: "J1", via: "direct",
    valid_from: "2031-03-20", valid_to: "2031-03-21", rate20: 0, rate40: 413 }];
  const sailing = { service: "J1", via: "direct" };
  assert.equal((await lookup(sailing)).rate20, 0);
  assert.equal((await lookup({ ...sailing, service: "J2" })).rate20, 120);
  assert.equal((await lookup({ ...sailing, etd: "2031-03-22" })).rate40, 203);
  assert.equal((await lookup({ ...sailing, etd: "2031-04-01" })).matched, false);
  assert.equal((await lookup({ origin: "MYKCH" })).matched, false);
  assert.equal((await lookup(look)).rate40, 605);
  delete rates.Tokyo;
  assert.equal((await lookup(sailing)).rate40, 413);
  assert.equal((await lookup({ ...sailing, via: "Osaka" })).matched, false);
});

test("The market API uses published, date-specific East Malaysia rows only, with the carrier's read-only aliases", async t => {
  const preview = await app(t, { live: { ratesFile: await marketFile(t) } });
  const path = "/api/rates?origin=MYKCH&destination=CNSHA&etd=2030-06-10";
  const local = await (await preview(path)).json();
  assert.equal(local.total_count, 18);
  assert.equal(local.reference, true);
  assert.equal(local.matched.hasRate, true);
  assert.equal((await preview("/api/sitc/network?compact=1")).status, 200);
  assert.equal((await preview("/api/sitc/ports/search?q=KCH&api=0")).status, 200);
  assert.equal((await preview("/api/sitc/ports/reachable?origin=MYKCH")).status, 200);
  assert.equal((await preview("/api/rates/item", { method: "PUT" })).status, 404);
  const query = await app(t, { preview: false, publicOrigin: "https://shop.invalid", supabaseUrl: "https://db.invalid",
    supabasePublishableKey: "test-key", requestProvider: async (url, options) => {
      assert.equal(url, "https://db.invalid/rest/v1/rpc/get_public_dataset");
      assert.equal(options.headers.apikey, "test-key");
      return Response.json({ version: "demo", data: {
        base_rates: { CNSHA: { rate20: 39, rate40: 99 } },
        base_rate_periods: [
          { destination: "Tokyo", rate20: 17, rate40: 19 },
          { origin_code: "MYKCH", destination: "CNSHA", of: { "20GP": 0, "40GP": 540, "40HC": 560 }, cost40: 123,
            valid_from: "2030-06-01", valid_to: "2030-06-30" },
          { origin_code: "MYBKI", destination: "CNSHA", of: { "20GP": null, "40HC": 620 } }
        ] } });
    } });
  const rates = await (await query(path)).json();
  assert.equal(rates.total_count, 2);
  assert.equal(rates.reference, false);
  assert.deepEqual(rates.matched.of, { "20GP": 0, "40GP": 540, "40HC": 560 });
  assert.doesNotMatch(JSON.stringify(rates), /cost40|Tokyo/);
  assert.equal((await (await query(path.replace("MYKCH", "MYBKI"))).json()).matched.rate20, null);
  assert.equal((await (await query(path.replace("06-10", "07-10"))).json()).matched.hasRate, false);
  assert.equal((await query(path.replace("06-10", "02-30"))).status, 400);
});

test("Agreement preview and customer lookup are selling-only and retain one-size contracts and D&D", async t => {
  const agreementsFile = await privateTable(t);
  const query = await app(t, { live: { agreementsFile } });
  const preview = await (await query("/api/agreements")).json();
  assert.equal(preview.groups.length, 1);
  assert.equal(preview.groups[0].lanes[0].originDd, "7 DET");
  assert.doesNotMatch(JSON.stringify(preview.groups), /cost20|cost40|520/);
  const price = await (await query("/api/agreements/lookup?" + new URLSearchParams(look))).json();
  assert.equal(price.valid, true);
  assert.equal(price.matched, true);
  assert.equal(price.rate20, null);
  assert.equal(price.rate40, 605);
  assert.doesNotMatch(JSON.stringify(price), /cost20|cost40|520/);
  const unknown = await (await query("/api/agreements/lookup", json({ ...look, code: "INVALID" }))).json();
  assert.equal(unknown.valid, false);
  const bytes = Buffer.from(await (await query("/api/agreements/template-xlsx")).arrayBuffer());
  const round = parseAgreementsFromXlsxBuffer(bytes).items[0];
  for (const [key, value] of Object.entries(demo)) assert.equal(round[key], value, key);
  const review = await (await query("/api/agreements/preview", json({ filename: "new.xlsx", base64: bytes.toString("base64") }))).json();
  assert.deepEqual(review.groups[0].lanes[0].terminalNote, demo.terminalNote);
  assert.doesNotMatch(JSON.stringify(review.groups), /cost20|cost40|520/);
  assert.equal((await query("/api/agreements/preview", json({ filename: "bad.xlsx", base64: "YQ==" }))).status, 422);
  const imported = parseAgreementsFromCsvText("协议号,起运港,目的港,20GP,40HC,备注\nTEST02,BRUNEI,NANSHA,0,,INCL LSS\n");
  assert.equal(imported.items[0].originCode, "BNMUA");
  assert.equal(imported.items[0].rate20, 0);
  assert.equal(imported.items[0].rate40, null);
  assert.equal(parseAgreementsFromXlsxBuffer(buildAgreementTemplateXlsxBuffer(imported)).items[0].rate40, null);
});

test("Workbooks distinguish cost and selling subheaders and reject invalid IDs or conflicting duplicate rows", () => {
  const header = "协议号,起运港,目的港,底价,,卖价,\n,,,20GP,40HC,20GP,40HC\n";
  const row = "DEMO-01,MYKCH,SHANGHAI,30,40,50,60\n";
  const [item] = parseAgreementsFromCsvText(header + row).items;
  assert.deepEqual([item.rate20, item.rate40, item.cost20, item.cost40], [50, 60, 30, 40]);
  assert.throws(() => parseAgreementsFromCsvText(header + row + row.replace("-01", "!01")), /第 4 行：协议号/);
  assert.throws(() => parseAgreementsFromCsvText(header + row + row.replace("MYKCH", "???")), /第 4 行：起运港/);
  assert.throws(() => parseAgreementsFromCsvText(header + row + "\n" + row.replace("50,60", "50,6O")), /第 5 行：协议价金额/);
  assert.throws(() => parseAgreementsFromCsvText(header + row + row.replace("50,60", "50,68")), /MYKCH → CNSHA/);
  const market = "起运港,目的港,国家,运价,备注\nKUCHING,SHANGHAI,CHINA,50/60,INCL LSS\n";
  assert.throws(() => parseRatesFromCsvText(market + "KUCHING,SHANGHAI,CHINA,60/80,INCL LSS"), /MYKCH → CNSHA/);
  assert.throws(() => parseRatesFromCsvText(market + "KUCHING,SHANGHAI,CHINA,INVALID,INCL LSS"), /第 3 行：运价格式/);
  assert.throws(() => parseRatesFromCsvText(market + "NOWHERE,SHANGHAI,CHINA,60/80,INCL LSS"), /第 3 行：起运港/);
});

test("One port has one code in both price tables, whichever name, spelling or code the sheet uses", async () => {
  for (const [code, ...names] of [
    ["CNSHA", "SHANGHAI", "上海", "上海港", "Shanghai (WGQ)", "CNSHA", "CNSHG"],
    ["IDBAT", "BATAM", "巴淡", "BATAM (BATU AMPAR)", "IDBTH"],
    ["CNTXG", "TIANJIN(XINGANG)", "天津（新港）", "天津", "CNTSN"],
    ["MYBKI", "KK", "亚庇", "哥打基纳巴卢(亚庇)"],
    ["CNCKG", "CHONG QING", "重庆"], ["INMAA", "钦奈"], ["BDCGP", "CHITTAGONG", "吉大港"], ["INCCU", "加尔各答"],
    ["THLKB", "LAT KRABANG", "莱卡邦", "拉卡邦", "THLKR"], ["JPTYO", "TOKYO", "东京"], ["CNCSX", "CHANGSHA", "长沙"]
  ]) for (const name of names) assert.equal(findPort(name)?.code, code, name);
  // Unknown names, and names that two ports share, are never guessed.
  for (const name of ["", "-", "某某港", "SHANGHAII", "XXYYY", "怀化", "MANILA"]) assert.equal(findPort(name), null, name);
  for (const { code, nameEn, nameCn } of pricePorts()) {
    assert.equal(findPort(nameEn).code, code, nameEn);
    assert.equal(findPort(nameCn).code, code, nameCn);
  }

  const agreement = parseAgreementsFromCsvText("协议号,起运港,目的港,20GP,40HC,备注\nDEMO01,古晋,重庆,1,2,INCL LSS\n,,上海,3,4,INCL LSS\n");
  const market = parseRatesFromCsvText("起运港,目的港,运价\n古晋,青岛,5/6\n,上海,青岛+USD1/2\n");
  for (const code of ["CNSHA", "CNSHG"]) {
    assert.equal(lookupAgreementRate(agreement, "DEMO01", "MYKCH", code).rate20, 3);
    assert.equal(lookupRate(market, "MYKCH", code).rate40, 8);
  }
  // A table saved by an earlier version still answers under the port's present code.
  const saved = parseAgreementsFromCsvText("协议号,起运港,目的港,目的港代码,20GP,40HC\nDEMO01,古晋,LAT KRABANG,THLKR,7,8\n");
  assert.equal(lookupAgreementRate(saved, "DEMO01", "MYKCH", "THLKB").rate20, 7);
});

test("Rows with an unknown destination are listed with their place in the sheet, and the others can be imported", async t => {
  const query = await app(t);
  const preview = (path, text) => query("/api/" + path + "/preview", json({ filename: "a.csv", base64: Buffer.from(text).toString("base64") }));
  const agreement = "协议号,起运港,目的港,20GP,40HC\nDEMO01,古晋,宁波/某某港,11,12\n\n,,NOWHERE,13,14\n";
  const read = await (await preview("agreements", agreement)).json();
  assert.deepEqual(read.groups[0].lanes.map(lane => lane.podCode), ["CNNGB"]);
  assert.match(read.unread, /^2 处目的港未识别，没有读入：第 2 行「某某港」、第 4 行「NOWHERE」。/);
  const market = "起运港,目的港,运价\n古晋,XIAMEN,21/22\n,某某港,23/24\n";
  const rates = await (await preview("rates/east-my", market)).json();
  assert.deepEqual(rates.rows.map(row => row.destination), ["CNXMN"]);
  assert.match(rates.unread, /第 3 行「某某港」/);

  // A workbook with several sheets names the sheet. Excel's own row numbers count empty rows.
  const book = marketTable();
  book.items.find(row => row.podCode === "HKHKG").podNameEn = "SOMEWHERE";
  const base64 = buildRateTemplateXlsxBuffer(book).toString("base64");
  const sheets = await (await query("/api/rates/east-my/preview", json({ filename: "a.xlsx", base64 }))).json();
  assert.equal(sheets.total_count, 17);
  assert.match(sheets.unread, /工作表「BINTULU」第 4 行「SOMEWHERE」/);

  // Nothing readable, a bad cell or the wrong origin: the message says which row or route.
  for (const [path, text, message] of [
    ["rates/east-my", "起运港,目的港,运价\n古晋,某某港,23/24\n", /第 2 行「某某港」/],
    ["rates/east-my", "起运港,目的港,运价\n上海,青岛,23/24\n", /CNSHA → CNTAO 不能导入/],
    ["agreements", "协议号,起运港,目的港,20GP,40HC\nDEMO01,古晋,宁波,1.234,\n", /第 2 行：协议价金额无效/],
    ["agreements", "no table", /第 1 行：协议号格式无效/]
  ]) {
    const response = await preview(path, text);
    assert.equal(response.status, 422);
    assert.match((await response.json()).message, message);
  }
});

test("All market lanes, grouped PODs and Qingdao add-ons survive import without matching Shanghai rows", () => {
  const store = marketTable();
  const round = parseRatesFromXlsxBuffer(buildRateTemplateXlsxBuffer(store));
  const same = items => items.map(({ updatedAt, ...row }) => row).sort((a,b) => (a.originCode + a.podCode).localeCompare(b.originCode + b.podCode));
  assert.deepEqual(same(round.items), same(store.items));
  const preview = eastMalaysiaPreview(round);
  const data = { base_rate_periods: preview.rows.map(x => x.rate), base_rates: { CNTAO: { rate20: 1, rate40: 2 } } };
  const scope = { origin_code: "MYBKI", destination: "CNYNT", etd: "2030-01-10" };
  for (const row of store.items) {
    const r = SitcRateView.general(data, { ...scope, origin_code: row.originCode, destination: row.podCode },
      { rates: { [row.podCode]: { rate20: 0, rate40: 0 } } });
    assert.deepEqual(r.of, { "20GP": row.rate20, "40GP": row.rate40, "40HC": row.rate40 });
  }
  const base = data.base_rate_periods.find(x => x.origin_code === "MYBKI" && x.destination === "CNTAO");
  base.of = { "20GP": 523, "40GP": 640, "40HC": 665 };
  assert.deepEqual(SitcRates.resolveGeneralRate(data, scope).of, { "20GP": 553, "40GP": 690, "40HC": 715 });
  data.base_rate_periods = data.base_rate_periods.filter(row => row !== base);
  assert.equal(SitcRateView.hasPrice(SitcRates.resolveGeneralRate(data, scope)), false);
  assert.equal(SitcRates.resolveGeneralRate(data, { ...scope, origin_code: "CNSHA", destination: "CNTAO" }).rate20, 1);
});

test("No V21 credentials never pass off public website rows as verified rotations or booking options", async t => {
  const calls = [];
  const requestProvider = async url => {
    url = new URL(url);
    calls.push(url.pathname);
    if (url.pathname.endsWith("/queryListPort")) {
      const code = url.searchParams.get("portCode").replaceAll("%", "");
      return Response.json({ success: true, data: { records: [{ portCode: code, portName: code }] } });
    }
    const direct = url.pathname.endsWith("searchPlan");
    const date = url.searchParams.get("datefrom");
    const list = direct ? [{ vesselName: "DEMO SHIP", voyageNo: "1234", voyageLeg: "N", polCode: "MYKCH",
      podCode: "CNSHA", weekEtd: date + " 14:30", weekEta: "2032-04-20", underway: 1 }] :
      [{ port: "MYKCH->VNSGN->CNSHA", vesselVoyageLeg: "SAMPLE A 1234N->SAMPLE B 1235N", etdEta: date + "->2032-04-26" }];
    return Response.json({ success: true, data: { list } });
  };
  const service = await app(t, { requestProvider, live: { client: { isConfigured: () => false },
    syncService: { getNetworkSnapshot: async () => ({ snapshot: null, meta: { last_error: "private" } }) } } });
  const url = "/api/sitc/live/schedules?origin=MYKCH&destination=CNSHA&dateFrom=2032-03-01&dateTo=2032-04-04";
  const missing = await service(url);
  assert.equal(missing.status, 503);
  assert.doesNotMatch(await missing.text(), /private/);
  assert.equal(calls.length, 0);
  const publicData = await (await service(url + "&source=website")).json();
  assert.equal(publicData.source, "website");
  // Five weeks take two requests of up to four weeks for each kind of sailing.
  assert.equal(calls.filter(path => path.endsWith("Plan")).length, 4);
  assert.equal(publicData.direct.length, 2);
  assert.equal(publicData.transshipment1.length, 2);
  assert.ok(Date.now() - Date.parse(publicData.queried_at) < 5000);
  assert.match(publicData.official_url, /^https:\/\/ebusiness\.sitcline\.com\/#\/topMenu\/voyagePlanSearch\?pol=KUCHING/);
  for (const sailing of [...publicData.direct, ...publicData.transshipment1]) {
    assert.equal(sailing.bookable, null);
    assert.equal(sailing.map_full_route_allowed, false);
    assert.deepEqual(auditedPath(sailing), []);
  }
  assert.equal((await service(url.replace("04-04", "04-05") + "&source=website")).status, 400);
  const old = await service("/api/sitc/schedules?origin=MYKCH&destination=CNSHA&startDate=2032-03-01&mode=direct");
  assert.equal((await old.json()).sailings.length, 1);
  assert.equal((await service("/api/sitc/schedules?origin=MYKCH&destination=CNSHA&startDate=never&mode=direct")).status, 400);
});

test("After SITC asks for a person, visitors get SITC's page at once and SITC gets no further requests", async t => {
  let calls = 0;
  const service = await app(t, { requestProvider: async () => {
    calls++;
    return Response.json({ code: 429, message: "需要验证", verify_token: "" });
  }, live: { client: { isConfigured: () => false }, syncService: { getNetworkSnapshot: async () => ({ snapshot: null, meta: {} }) } } });
  const search = async () => {
    const reply = await service("/api/sitc/live/schedules?origin=MYKCH&destination=CNSHA&dateFrom=2032-03-01&dateTo=2032-03-14&source=website");
    return { status: reply.status, wait: Number(reply.headers.get("retry-after")), ...await reply.json() };
  };
  for (let i = 0; i < 3; i++) {
    const { status, code, wait, retryAfterMs, official_url } = await search();
    assert.deepEqual([status, code, wait > 590 && wait <= 600, Math.ceil(retryAfterMs / 1000) === wait], [429, "verification-required", true, true]);
    assert.match(official_url, /pol=KUCHING.*&pod=SHANGHAI&datefrom=2032-03-01&dateto=2032-03-14/);
  }
  assert.equal(calls, 2);
});

test("Map drawing fails closed on missing, incomplete, disconnected or failed routing evidence", () => {
  const calls = ["MYKCH", "MYKCH", "CNSHK", "CNSHA"].map(portCode => ({ portCode, coordinate_verified: true }));
  assert.deepEqual(rotationStops(calls), ["MYKCH", "CNSHK", "CNSHA"]);
  assert.deepEqual(rotationStops([...calls, calls[0]]), ["MYKCH", "CNSHK", "CNSHA", "MYKCH"]);
  calls[2].coordinate_verified = false;
  assert.deepEqual(rotationStops(calls), []);
  const audit = { status: "PASS" };
  const leg = { sea_points: [[1,110],[2,111]], sea_path_status: "ok", sea_land_audit: audit };
  const row = { sea_route_status: "ok", sea_land_audit: audit, legs: [leg] };
  assert.deepEqual(auditedPath(row), leg.sea_points);
  for (const patch of [
    { map_full_route_allowed: false }, { evidence_level: "QUERY_PAIR_EVIDENCE_ONLY" },
    { sea_land_audit: { status: "FAIL" } }, { legs: [leg, leg] },
    { legs: [{ ...leg, sea_land_audit: null }] }, { legs: [{ ...leg, sea_points: [[null, 2], [3,4]] }] }
  ]) assert.deepEqual(auditedPath({ ...row, ...patch }), []);
});

test("Batch parser reads only B/L columns, streams 100 unique rows, limits requests and logs no identifiers", async t => {
  const logs = [];
  const ebusinessClient = { trackBillOfLading: async () => ({ found: false }) };
  const trackingService = createTrackingService({ ebusinessClient, minSpacingMs: 0, retryDelayMs: 0, upstreamMaxPerMin: 110 });
  const query = await app(t, { live: { trackingService, logSink: event => logs.push(event), rateLimits: { trackingPerMin: 6 } } });
  const file = (filename, bytes) => query("/api/tracking/parse-file", json({ filename, base64: Buffer.from(bytes).toString("base64") }));
  const csv = await file("test.csv", "Shipment Register\nB/L No,Container\nEXAMPLE0001,TESTBOX00\nEXAMPLE0001,TESTBOX01");
  assert.deepEqual((await csv.json()).valid, ["EXAMPLE0001"]);
  const xlsx = await file("sample.xlsx", buildTrackingXlsxBuffer([
    { blNo: "EXAMPLE0002", status: "not_found" },
    { blNo: "EXAMPLE0003", status: "found", containers: [{ containerNo: "EXAM0000001" }], sailing: [{ vessel: "EXAMPLES" }] }
  ]));
  assert.deepEqual((await xlsx.json()).valid.sort(), ["EXAMPLE0002", "EXAMPLE0003"]);
  assert.equal((await file("bad.xlsx", "<html></html>")).status, 400);
  const bills = Array.from({ length: 100 }, (_, i) => "DEMO0000" + i);
  const stream = await query("/api/tracking/query", json({ blNumbers: bills, stream: true }));
  const events = (await stream.text()).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(events.length, 101);
  assert.equal(events.at(-1).summary.completed, 100);
  assert.equal((await query("/api/tracking/query", json({ blNumbers: [...bills, "MORE00001"] }))).status, 400);
  assert.equal((await query("/api/tracking/detail", json({ blNo: "EXAMPLE0001" }))).status, 200);
  const limited = await query("/api/tracking/query", { ...json({ blNumbers: bills }), headers: { "x-forwarded-for": "198.51.100.1" } });
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.has("retry-after"));
  assert.doesNotMatch(JSON.stringify(logs), /EXAMPLE000|DEMO000|TESTBOX/);
});

test("An upload over a slow connection may take longer than 15 seconds, other requests may not", { timeout: 20_000 }, async t => {
  const server = createIlogServer({ preview: true, requestProvider: requestBlocked, live: { logSink() {} } });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // Sends the first half of a request and then lets 16 seconds go by.
  async function slow(path, body) {
    const socket = connect(server.address().port, "127.0.0.1"), text = JSON.stringify(body), half = text.length / 2 | 0;
    socket.setEncoding("utf8");
    socket.write(["POST " + path + " HTTP/1.1", "Host: 127.0.0.1:" + server.address().port, "Content-Type: application/json",
      "Content-Length: " + text.length, "Connection: close", "", text.slice(0, half)].join("\r\n"));
    await once(server, "request");
    for (let i = 0; i < 20; i++) await nextTurn();
    t.mock.timers.tick(16_000);
    return { socket, rest: text.slice(half) };
  }
  const upload = await slow("/api/tracking/parse-file", { filename: "test.csv", base64: Buffer.from("B/L No\nEXAMPLE0001").toString("base64") });
  upload.socket.write(upload.rest);
  let reply = "";
  for await (const chunk of upload.socket) reply += chunk;
  assert.match(reply, /^HTTP\/1\.1 200 [\s\S]+EXAMPLE0001/);
  const query = await slow("/api/tracking/query", { blNumbers: ["EXAMPLE0001"] });
  query.socket.on("error", () => {});
  await once(query.socket, "close");
});

test("Behind a trusted proxy each visitor has their own number of requests", async t => {
  const asks = async (query, forwarded) => (await query("/api/health", { headers: forwarded ? { "x-forwarded-for": forwarded } : {} })).status;
  const live = { rateLimits: { queryPerMin: 2 }, logSink() {} };
  const query = await app(t, { live, trustedProxies: new Set(["127.0.0.1", "198.51.100.9"]) });
  for (const visitor of ["203.0.113.5", "203.0.113.6", "2001:db8::7", "203.0.113.8, 198.51.100.9"]) {
    assert.deepEqual([await asks(query, visitor), await asks(query, visitor), await asks(query, visitor)], [200, 200, 429], visitor);
  }
  // The proxy adds the last address. Anything before it is the visitor's own claim.
  assert.equal(await asks(query, "192.0.2.1, 203.0.113.5"), 429);
  assert.equal(await asks(query, "203.0.113.5, 203.0.113.7"), 200);
  // Port and schedule lookups of the booking page count as well.
  const ports = () => query("/api/sitc/ports?q=SHANGHAI", { headers: { "x-forwarded-for": "203.0.113.6" } });
  const limited = await ports();
  assert.deepEqual([limited.status, limited.headers.has("retry-after"), (await limited.json()).code], [429, true, "RATE_LIMITED"]);
  // Without the setting the header changes nothing.
  const direct = await app(t, { live });
  assert.deepEqual([await asks(direct, "203.0.113.1"), await asks(direct, "203.0.113.2"), await asks(direct, "203.0.113.3")], [200, 200, 429]);
});

test("Only a listed static site may read the public lookups, and nothing that needs a sign-in", async t => {
  const page = "https://pages.invalid";
  const query = await app(t, { preview: false, publicOrigin: "https://shop.invalid", pageOrigins: new Set([page]),
    supabaseUrl: "https://db.invalid", supabasePublishableKey: "test-key", live: { logSink() {} } });
  const ask = (path, origin, method = "GET") => query(path, { method, headers: { origin } });
  const listed = await ask("/api/health", page);
  assert.deepEqual([listed.status, listed.headers.get("access-control-allow-origin"), listed.headers.get("vary")], [200, page, "origin"]);
  assert.equal(listed.headers.has("access-control-allow-credentials"), false);
  const preflight = await ask("/api/tracking/query", page, "OPTIONS");
  assert.deepEqual([preflight.status, preflight.headers.get("access-control-allow-headers")], [204, "content-type"]);
  for (const [path, origin] of [["/api/health", "https://other.invalid"], ["/api/rates/east-my", page], ["/api/agreements", page],
    ["/api/ilog/connections", page], ["/api/ebooking/session", page], ["/api/sitc/assistant", page]]) {
    for (const method of ["GET", "OPTIONS"]) {
      const reply = await ask(path, origin, method);
      assert.equal(reply.status, 403, method + " " + path);
      assert.equal(reply.headers.has("access-control-allow-origin"), false, path);
    }
  }
});

test("Concurrent tracking batches share a queue. A cancelled request releases it without recording a failure", async () => {
  const controller = new AbortController();
  const started = Promise.withResolvers();
  const calls = [];
  const service = createTrackingService({ minSpacingMs: 0, retryDelayMs: 0, ebusinessClient: {
    async trackBillOfLading(bl, { signal }) {
      calls.push(bl);
      if (bl === "CANCEL0001") {
        started.resolve();
        await once(signal, "abort");
        calls.push("cancelled");
        throw new Error("ABORTED");
      }
      return { found: false };
    }
  } });
  const first = service.queryTracking({ blNumbers: ["CANCEL0001", "CANCEL0002"], signal: controller.signal });
  await started.promise;
  const second = service.queryTracking({ blNumbers: ["OTHER0001"] });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["CANCEL0001"]);
  controller.abort();
  assert.equal((await first).aborted, true);
  assert.equal((await second).completed, 1);
  assert.deepEqual(calls, ["CANCEL0001", "cancelled", "OTHER0001"]);
});

test("Tracking recognises HTML and JSON throttling responses, and bounds retries", async () => {
  for (const body of ["html", "json"]) {
    let calls = 0;
    const ebusinessClient = createEbusinessClient({ fetchImpl: async () => {
      calls++;
      return body === "html" ? new Response("<html>slow down</html>", { status: 429 }) :
        Response.json({ success: false, errorCode: 429 });
    } });
    const service = createTrackingService({ ebusinessClient, minSpacingMs: 0, retryDelayMs: 0 });
    const result = await service.queryTracking({ blNumbers: ["SAMPLE0002"] });
    assert.equal(calls, 4);
    assert.equal(result.error_count, 1);
    assert.match(result.items[0].error, /暂时繁忙/);
  }
});

test("A failed or incomplete cargo response is never a confirmed missing B/L", async () => {
  const responses = [
    { code: 500, data: { list1: [], list2: [] } }, { data: {} }, { success: true, data: { list1: [], list2: [] } }
  ];
  const ebusinessClient = createEbusinessClient({ fetchImpl: async url =>
    Response.json(responses[Number(new URL(url).searchParams.get("blNo").at(-1)) - 1]) });
  const service = createTrackingService({ ebusinessClient, minSpacingMs: 0, retryDelayMs: 0 });
  const result = await service.queryTracking({ blNumbers: ["SAMPLE0001", "SAMPLE0002", "SAMPLE0003"] });
  assert.deepEqual(result.items.map(item => item.status), ["error", "error", "not_found"]);
});

test("An upstream timeout aborts the in-flight query and allows remaining bills to complete", async () => {
  const ebusinessClient = createEbusinessClient({ fetchImpl: async (url, { signal }) => {
    if (url.includes("SAMPLE0001")) {
      await once(signal, "abort");
      throw signal.reason;
    }
    return Response.json({ success: true, data: { list1: [], list2: [] } });
  } });
  const service = createTrackingService({ ebusinessClient, minSpacingMs: 0, retryDelayMs: 0, requestTimeoutMs: 10 });
  const result = await service.queryTracking({ blNumbers: ["SAMPLE0001", "SAMPLE0002"] });
  assert.equal(result.completed, 2);
  assert.equal(result.aborted, false);
  assert.match(result.items[0].error, /超时/);
  assert.equal(result.items[1].status, "not_found");
});

// Run the integrated UI and Node server with isolated storage and test doubles
// only at the carrier boundary. No network access, customer data or cloud writes.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createIlogServer } from "../../server/index.mjs";
import { createTrackingService } from "../../server/lib/tracking/tracking-service.mjs";
import { createEbusinessClient } from "../../server/lib/ebusiness-client.mjs";
import { parseXlsxBuffer } from "../../server/lib/intake/xlsx-safe-reader.mjs";
import { createSitcSyncService } from "../../server/lib/sitc-sync.mjs";

const { ports } = JSON.parse(await readFile(new URL("../../server/data/port-coordinates.json", import.meta.url)));
const { fixtures } = JSON.parse(await readFile(new URL("../fixtures/tracking-redacted.json", import.meta.url)));
const folder = await mkdtemp(join(tmpdir(), "sitc-live-ui-"));
const agreementsFile = join(folder, "private.json");
const agreements = Array.from({ length: 5 }, (_, i) => ({
  agreementCode: "DEMO" + i, originCode: "MYKCH", podCode: "CNSHA", podNameCn: "上海", podNameEn: "SHANGHAI",
  label: "Test", via: "TEST PORT", originDd: "14 DET", destDd: "7 DEM", includes: "INCL LSS EBS",
  rate20: i ? 345 : null, rate40: 745 + i, cost20: null, cost40: 673
}));
await writeFile(agreementsFile, JSON.stringify({ items: agreements }));

const voyage = {
  vessel_name: "SITC SAMPLE", vessel_code: "T99", voyage_id: "demo-1", voyage_number: "3511N",
  carrier_name: "SITC", is_sitc_operated: true, port_calls: [
    { itemNo: 1, portCode: "MYKCH", etd: "2035-03-02T18:15:00" },
    { itemNo: 2, portCode: "CNSHK", eta: "2035-03-06T11:00:00", etd: "2035-03-07T18:20:00" },
    { itemNo: 3, portCode: "CNSHA", eta: "2035-03-11T09:30:00" }
  ]
};
const snapshot = { ports, voyages: [voyage], vessels: [voyage], fetched_at: "2035-03-01T05:05:00Z" };
const syncService = {
  loadCoordRegistry: async () => ports,
  getNetworkSnapshot: async () => ({ snapshot, meta: { is_stale: false } }),
  buildSchedulesQuery: createSitcSyncService({ client: {} }).buildSchedulesQuery
};
const calls = [], requests = [], errors = [], logs = [];
const ebusinessClient = createEbusinessClient({ fetchImpl: async url => {
  const { pathname, searchParams } = new URL(url);
  if (pathname.endsWith("queryListMainVessel")) return Response.json({
    success: true, data: { records: [{ vesselName: "SITC SAMPLE", vesselCode: "T99" }] }
  });
  assert.ok(pathname.endsWith("getSmiRateList"));
  calls.push(Object.fromEntries(searchParams));
  return Response.json({ success: true, data: { result2: [
    { portCode: "MYKCH", voyageNo: "3511N", terminalCode: "TEST PIER", etd: "2035-03-02 18:15:00", atd: "2035-03-02 18:33:00" },
    { portCode: "CNSHA", voyageNo: "3511N", eta: "2035-03-11 09:30:00" }
  ] } });
} });
let fail = true, cancelled = false;
const trackingService = createTrackingService({
  ebusinessClient: {
    async trackBillOfLading(blNo, { signal }) {
      requests.push(blNo);
      if (blNo === "FAILTEST0001" && fail) throw new Error("Internal carrier error");
      if (blNo === "WAITTEST0001" && !cancelled) {
        await new Promise((_, reject) => signal.addEventListener("abort", () => {
          cancelled = true;
          reject(new Error("ABORTED"));
        }, { once: true }));
      }
      if (blNo === "NONETEST0001") return { blNo, found: false };
      return { ...fixtures.TESTBL00000001, blNo };
    },
    async getContainerDetailForBl() { return fixtures.TESTBL00000001.events; }
  }, minSpacingMs: 0, retryDelayMs: 0, requestTimeoutMs: 6000
});
const server = createIlogServer({
  preview: true,
  store: { list: async () => [] },
  requestProvider: async () => { errors.push("unexpected external call"); throw new Error("Offline"); },
  live: { syncService, client: { isConfigured: () => false }, ebusinessClient, trackingService, agreementsFile, logSink: e => logs.push(e) }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
let browser;
try {
  browser = await chromium.launch(process.env.SITC_TEST_BROWSER ? { executablePath: process.env.SITC_TEST_BROWSER }
    : { channel: process.platform === "win32" ? "msedge" : "chrome" });
  const context = await browser.newContext({ locale: "zh-CN", serviceWorkers: "block", viewport: { width: 1366, height: 850 } });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/assets/config.js") return route.fulfill({ contentType: "application/javascript", body: "" });
    if (url.pathname === "/api/ebooking/session") return route.fulfill({ json: {} });
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  page.on("pageerror", error => { console.error(error); errors.push(error.message); });
  const $ = selector => page.locator(selector);
  const click = selector => $(selector).first().click();
  const visible = selector => $(selector).first().waitFor({ state: "visible" });
  async function checkMapControls(selector) {
    await page.setViewportSize({ width: 390, height: 780 });
    await $(selector).waitFor({ state: "hidden" });
    assert.equal(await $("#map .ship-marker").count(), 0);
    await page.setViewportSize({ width: 1366, height: 850 });
    await visible(selector);
    await visible("#map.live-route-active .ship-marker");
  }
  const waitText = (selector, text) => page.waitForFunction(([s, value]) => document.querySelector(s)?.textContent.includes(value), [selector, text]);
  const shot = async label => {
    if (process.env.SITC_TEST_SCREENSHOTS) await page.screenshot({ path: join(process.env.SITC_TEST_SCREENSHOTS, "q-" + label + ".png"), animations: "disabled" });
  };
  async function xlsx(button) {
    const [file] = await Promise.all([page.waitForEvent("download"), click(button)]);
    assert.match(file.suggestedFilename(), /\.xlsx$/);
    return parseXlsxBuffer(await readFile(await file.path())).tables;
  }
  async function fit(selector) {
    await page.waitForFunction(s => {
      const el = document.querySelector(s);
      return el?.clientWidth && el.scrollWidth - el.clientWidth <= 2;
    }, selector);
  }
  async function checkSailingDetails() {
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await visible("#floatingCard.show");
    await $("#departureDate").fill("2026-12-16");
    await $("#destinationSearch").fill("JPTYO");
    await $("#destinationSearch").press("Enter");
    await visible(".schedule-card.active");
    const selected = $(".schedule-card.active");
    assert.deepEqual(await $("#floatRoute time").allTextContents(), await selected.locator(".port-block strong").allTextContents());
    assert.equal(await $("#floatService").innerText(), await selected.locator(".route-tag").innerText());
    assert.equal(await $("#floatDays").innerText(), await selected.locator(".duration strong").innerText());
    await visible("#floatVessel button");
    await fit("#floatingCard");
    await shot("sailing-details");
    if (process.env.SITC_TEST_SCREENSHOTS) {
      await $("#floatingCard").screenshot({ path: join(process.env.SITC_TEST_SCREENSHOTS, "sailing-panel.png"), animations: "disabled" });
    }
    await click("#fitRouteButton");
    await click("#bookingButton");
    await visible("#rateQuoteDialog");
    await click("#rateQuoteDialog .rq-close");
    await click("#closeFloatButton");
    await visible("#officialBookingButton");
    assert.equal(await $("#floatRoute").isVisible(), false);
    await click("#officialBookingButton");
    await visible("#customerAccountBackdrop.show");
    await click("#closeCustomerAccountButton");
    await click(".schedule-card .schedule-top");
    await visible("#floatRoute");
    await click("#languageButton");
    await click("#themeButton");
    await page.setViewportSize({ width: 841, height: 680 });
    await fit("#floatingCard");
    await visible('#closeFloatButton[aria-label="Close sailing details"]');
    await shot("sailing-details-en-dark");
    await page.evaluate(() => localStorage.setItem("sitc-jiaxiang-test-agreements-v12", JSON.stringify([{
      code: "DEMO-TEST", active: true, published_rates: {
        Tokyo: { rate20: 100, rate40: 200, lss_included: true, remark: "Sample terms for this sailing. ".repeat(4) }
      }
    }])));
    await $("#agreementInput").fill("DEMO-TEST");
    await visible("#floatPriceGrid");
    assert.deepEqual(await $("#floatPriceGrid strong").allTextContents(), ["USD 100", "—", "USD 200"]);
    await waitText("#copyQuoteButton", "Copy quote");
    await fit("#floatingCard");
    await fit(".float-body");
    const panel = await $("#floatingCard").boundingBox();
    const actions = await $(".float-actions").boundingBox();
    assert.ok(actions.y + actions.height <= panel.y + panel.height, "Long terms must leave room for the actions");
    await $("#floatPriceGrid").scrollIntoViewIfNeeded();
    await shot("sailing-details-terms");
    await $(".schedule-card .schedule-top").nth(1).click();
    assert.equal(await $("#floatBody").evaluate(body => body.scrollTop), 0);
    await click("#clearAgreementButton");
    await waitText("#copyQuoteButton", "Copy sailing");
    await page.evaluate(() => localStorage.removeItem("sitc-jiaxiang-test-agreements-v12"));
    await page.setViewportSize({ width: 390, height: 780 });
    await visible("#mobileOfficialBookingButton");
    assert.equal(await $("#floatingCard").isVisible(), false);
    await fit("#scheduleView");
    await shot("sailing-details-mobile");
    await page.setViewportSize({ width: 1366, height: 850 });
    await click("#languageButton");
    await click("#themeButton");
    await $("#destinationSearch").fill("THBKK");
    await $("#destinationSearch").press("Enter");
    await $("#departureDate").fill("2026-12-06");
    await waitText("#floatTitle", "曼谷");
    const legs = await $(".schedule-card.active .leg-box > div:first-child b").allInnerTexts();
    assert.equal(await $("#floatVessel").innerText(), [...new Set(legs)].join(" → "));
    await fit("#floatingCard");
    await shot("sailing-details-transfer");
    await $("#departureDate").fill("2099-12-31");
    await $("#floatRoute").waitFor({ state: "hidden" });
    assert.equal(await $("#floatService").innerText(), "");
    await visible("#bookingButton");
    await shot("sailing-details-no-date");
  }
  async function liveView() {
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await visible("#scheduleView.active .schedule-card");
    await click('label:has([name="schedule-source"][value="live"])');
    await waitText("#liveSource", "V21");
    await $("#liveDate").fill("2035-03-01");
  }
  await checkSailingDetails();
  await liveView();
  assert.equal(await $("#map.live-network [data-live-port]").count(), 135);
  await shot("port-network");
  await click('#map [data-live-port="CNSHA"]');
  await click('#map [data-set-port="origin"]');
  assert.equal(await $("#liveOrigin").getAttribute("data-code"), "CNSHA");
  await click('#map [data-live-port="MYKCH"]');
  await click('#map [data-set-port="origin"]');
  assert.equal(await $("#liveOrigin").getAttribute("data-code"), "MYKCH");
  await $("#liveOrigin").fill("kch");
  await visible("#liveOriginOptions mark");
  await $("#liveOrigin").press("ArrowDown");
  await $("#liveOrigin").press("Enter");
  assert.equal(await $("#liveOrigin").getAttribute("data-code"), "MYKCH");
  await click("#liveSwap");
  assert.equal(await $("#liveOrigin").getAttribute("data-code"), "CNSHA");
  await click("#liveSwap");
  await $("#liveAgreement").fill("demo0");
  await click("#liveSubmit");
  await visible("#liveResult .live-leg");
  await waitText("#liveQuote", "协议价");
  assert.deepEqual(await $("#liveQuote dd").allTextContents(), ["—", "—", "745"]);
  assert.match(await $("#liveQuote").innerText(), /14 DET/);
  assert.doesNotMatch(await $("#liveQuote").innerText(), /673|cost40/);
  await visible("#map.live-route-active .ship-marker");
  assert.equal(await $("#map .port-click-tooltip").count(), 0);
  await visible("#liveTimeline");
  await $("#liveMoment").focus();
  await $("#liveMoment").press("End");
  await waitText("#liveMomentText", "已抵达");
  await checkMapControls("#liveTimeline");
  await click("#languageButton");
  await waitText("#liveMomentText", "Arrived");
  await click("#languageButton");
  await waitText("#liveMomentText", "已抵达");
  await shot("schedule-map");
  assert.ok((await xlsx("#liveExport")).length >= 2);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.copiedText = text; } } });
  });
  await click("#liveCopy");
  const quote = await page.evaluate(() => window.copiedText);
  assert.match(quote, /SITC SAMPLE 3511N/);
  assert.match(quote, /20GP — \/ 40GP — \/ 40HC USD 745/);
  assert.match(quote, /14 DET/);
  assert.match(quote, /仅按起运港和目的港匹配/);
  assert.doesNotMatch(quote, /DEMO0|673|cost40/);
  await click("#liveEstimate");
  await visible(".rq-dialog[open]");
  await page.keyboard.press("Escape");
  await click("#liveResult [data-live-vessel]");
  await waitText("#vesselResult", "18:33");
  assert.match(await $("#vesselResult").innerText(), /TEST PIER/);
  await visible("#vesselReplay");
  await visible("#map.live-route-active .ship-marker");
  await checkMapControls("#vesselRoute");
  await click("#vesselReplay");
  assert.equal(await $("#map .ship-marker").count(), 0);
  await click("#vesselReplay");
  await visible("#map .ship-marker");
  assert.equal(calls[0].vesselCode, "T99");
  await click("#vesselNext");
  await visible(".live-call");
  assert.equal(calls.length, 2);
  assert.notEqual(calls[0].dateFrom, calls[1].dateFrom);
  await click("#vesselPrev");
  await waitText("#vesselResult", "18:33");
  await shot("calls");
  await click('.nav-tab[data-view="tracking"]');
  assert.equal(await $("#map .ship-marker").count(), 0);
  await page.route("**/api/tracking/query", route => route.fulfill({ json: {
    ok: true, items: [{ blNo: "JSONTEST001", status: "not_found" }]
  } }), { times: 1 });
  await $("#blInput").fill("JSONTEST001");
  await click("#blSubmit");
  await waitText("#blStatus", "未查到 1");
  await visible('[data-bill="JSONTEST001"]');
  await $("#blInput").fill("TESTBL00000001，TESTBL00000001;NONETEST0001 FAILTEST0001");
  await click("#blSubmit");
  await visible("#blRetry");
  assert.equal(await $("[data-bill]").count(), 3);
  assert.equal(requests.filter(n => n === "TESTBL00000001").length, 1);
  fail = false;
  await click("#blRetry");
  await waitText("#blStatus", "失败 0");
  assert.equal(requests.filter(n => n === "FAILTEST0001").length, 3);
  assert.equal(requests.filter(n => n === "NONETEST0001").length, 1);
  await click('[data-bill="TESTBL00000001"]');
  assert.equal(await $(".live-steps li").count(), 8);
  await click("#trackingResult summary");
  await click("[data-events]");
  await page.waitForFunction(() => !!document.querySelector(".live-events p"));
  assert.equal((await xlsx("#blExport")).length, 3);
  await shot("bills");
  await click("#blReset");
  await $("#blFile").setInputFiles({ name: "bills.csv", mimeType: "text/csv",
    buffer: Buffer.from("B/L,Container\nFILETEST0001,OTHER0000222\nFILETEST0001,OTHER0000333") });
  await waitText("#blFileStatus", "读取 1 票");
  assert.equal(await $("#blInput").inputValue(), "FILETEST0001");
  await click("#trackingForm .live-file button");
  assert.equal(await $("#blInput").inputValue(), "");
  await $("#blFile").setInputFiles({ name: "bills.txt", mimeType: "text/plain", buffer: Buffer.from("FILETEST0002") });
  await waitText("#blFileStatus", "读取 1 票");
  await $("#blInput").fill("MANUAL0001");
  await click("#trackingForm .live-file button");
  assert.equal(await $("#blInput").inputValue(), "MANUAL0001");
  await $("#blInput").fill("TESTBL00000001 WAITTEST0001 LASTTEST0001");
  await click("#blSubmit");
  await waitText("#blStatus", "1/3");
  await click("#blCancel");
  await visible("#blResume");
  await page.waitForFunction(() => document.querySelector("#blStatus").textContent.includes("已取消"));
  await click("#blResume");
  await waitText("#blStatus", "3/3");
  assert.ok(cancelled);
  assert.equal(requests.filter(n => n === "LASTTEST0001").length, 1);
  assert.doesNotMatch(JSON.stringify(logs), /WAITTEST|LASTTEST|DEMO0|TESTBL/);
  await click("#themeButton");
  await click("#languageButton");
  for (const width of [841, 390, 320]) {
    await page.setViewportSize({ width, height: 780 });
    await visible(width > 840 ? ".topbar" : ".mobile-primary-nav");
    await fit("#trackingView");
    await fit(width > 840 ? ".topbar" : ".mobile-primary-nav");
  }
  await click('[data-mobile-action="vessel"]');
  await visible("#vesselView.active");
  await fit("#vesselView");
  await shot("mobile-calls");
  await click('[data-mobile-action="search"]');
  await visible("#liveView.active");
  await fit("#liveView");
  await shot("mobile-live");
  await page.setViewportSize({ width: 1366, height: 850 });
  await visible(".topbar");
  await click("#languageButton");
  await click("#themeButton");
  await click('label:has([name="schedule-source"][value="schedule"])');
  await visible("#scheduleView.active");
  await click(".schedule-vessel button");
  await visible("#vesselView.active");

  await page.goto(origin + "/admin.html?mode=test#rates", { waitUntil: "domcontentloaded" });
  await click("#rateImportHost button");
  await click('[name="ri-format"][value="east"]');
  await click("#ri-reference");
  await visible("#ri-check");
  await click("#ri-check");
  assert.match(await $(".ri-foot").innerText(), /214.*218/);
  await shot("east-preview");
  await click("#ri-apply");
  assert.notEqual(await $('#ratesOrigin :checked').inputValue(), "CNSHA");
  await click("#ratesSave");
  const storage = key => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
  const draftKey = "sitc-jiaxiang-test-dataset-draft-v12";
  assert.equal((await storage(draftKey)).base_rate_periods.filter(x => x.origin_code?.startsWith("MY")).length, 214);
  assert.equal(await storage("sitc-jiaxiang-test-dataset-v12"), null);
  await click('#ratesOrigin [value="CNSHA"]');
  await click("#ratesOnly");
  assert.equal(await $("#ratesList tr[data-row]").count(), 0);
  await click('#ratesOrigin [value="MYKCH"]');
  await $("#ratesSearch").fill("CNSHA");
  assert.equal(await $("#ratesList tr[data-row]").count(), 1);
  await click("#ratesList [data-preview]");
  await visible(".rq-dialog[open]");
  await page.keyboard.press("Escape");
  page.once("dialog", d => d.accept());
  await click("#ratesPublish");
  await waitText("#ratesStatus", "已发布到本机");
  await click("#nav-agreements");
  await $('.agreement-card [data-a="code"]').first().fill("DEMO0");
  const shanghaiPrice = $('.agreement-card [data-rate="Nagoya"] [data-r="rate20"]');
  await shanghaiPrice.fill("123");
  await click("#importAgreement");
  await click("#agReference");
  await visible("#agSelect");
  assert.equal(await $("#agSelect option").count(), 5);
  assert.doesNotMatch(await $(".ri-table").innerText(), /673/);
  await shot("agreement-preview");
  await click("#agApply");
  assert.equal(await shanghaiPrice.inputValue(), "123");
  const importedPrice = $('[data-sale="rate40"]');
  await importedPrice.fill("-5");
  await importedPrice.press("Tab");
  assert.equal(await importedPrice.getAttribute("aria-invalid"), "true");
  const errorId = await importedPrice.getAttribute("aria-describedby");
  await visible("#" + errorId);
  assert.match(await $("#" + errorId).innerText(), /非负/);
  await importedPrice.fill("815");
  await importedPrice.press("Tab");
  assert.equal(await importedPrice.getAttribute("aria-invalid"), null);
  await click("[data-save-agreement]");
  const saved = (await storage("sitc-jiaxiang-test-agreements-draft-v12"))[0];
  assert.equal(saved.draft_rates.__lanes[0].rate40, 815);
  assert.equal(saved.draft_rates.__lanes[0].rate20, null);
  assert.equal(saved.draft_rates.__lanes[0].cost40, undefined);
  assert.equal(saved.published_rates.__lanes, undefined);
  await click("[data-publish-agreement]");
  await liveView();
  await $("#liveAgreement").fill("DEMO0");
  await click("#liveRateOnly");
  await waitText("#liveQuote", "815");
  await $("#liveAgreement").fill("");
  await click("#liveRateOnly");
  await waitText("#liveQuote", "市场价");
  assert.deepEqual(await $("#liveQuote dd").allTextContents(), ["111","222","222"]);
  await $("#liveOrigin").fill("CNSHA");
  await $("#liveDestination").fill("JPNGO");
  await $("#liveAgreement").fill("DEMO0");
  await click("#liveRateOnly");
  await waitText("#liveQuote", "协议价");
  assert.equal(await $("#liveQuote dd").first().innerText(), "123");
  assert.equal(await $("#liveQuote dd").nth(1).innerText(), "—");
  await visible("#liveCopy");
  await page.goto(origin + "/admin.html?mode=test#agreements", { waitUntil: "domcontentloaded" });
  await click('#nav-agreements');
  await click('.agreement-card [data-a="active"][value="false"]');
  await click("[data-publish-agreement]");
  await liveView();
  await $("#liveAgreement").fill("DEMO0");
  await click("#liveRateOnly");
  await waitText("#liveQuote", "未查到有效协议");
  assert.deepEqual(await $("#liveQuote dd").allTextContents(), ["111","222","222"]);
  assert.deepEqual(errors, []);
  console.log("Live UI passed. V21, maritime map, vessel calls, streaming B/L, XLSX, East Malaysia and agreement publishing in isolated test storage.");
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await unlink(agreementsFile);
  await rmdir(folder);
}

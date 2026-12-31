// The home page says where its schedule comes from, and offers only what works where it is hosted.
// No network access: the carrier and the cloud are test doubles.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { createIlogServer } from "../../server/index.mjs";
import { parseXlsxBuffer } from "../../server/lib/intake/xlsx-safe-reader.mjs";

const published = JSON.parse(await readFile(new URL("../../data/fallback-public.json", import.meta.url), "utf8"));
const now = new Date("2026-12-24T03:00:00Z");
const daysAgo = days => new Date(now - days * 864e5).toISOString();
const testDataset = days => JSON.stringify({ ...published, schedules: { Osaka: published.schedules.Osaka.slice(0, 1) },
  schedule_source: { period: "2027-02" }, test_published_at: daysAgo(days) });
const testAgreement = days => JSON.stringify([{ id: "a", code: "DEMO1", customer: "示例客户", active: true, published_at: daysAgo(days),
  published_rates: { Osaka: { rate20: 111, rate40: 222 } } }]);

const server = createIlogServer({ preview: true, store: { list: async () => [] },
  requestProvider: async () => { throw new Error("Offline"); } });
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
let browser;
try {
  browser = await chromium.launch(process.env.SITC_TEST_BROWSER ? { executablePath: process.env.SITC_TEST_BROWSER }
    : { channel: process.platform === "win32" ? "msedge" : "chrome" });

  // Opens the home page the way one visitor finds it. `site` is where the files are hosted.
  async function visit({ storage = {}, config = "", site = origin + "/", width = 1366, bookingStatus = 200, handlers = {} } = {}) {
    const context = await browser.newContext({ locale: "zh-CN", serviceWorkers: "block", viewport: { width, height: 850 } });
    const errors = [], asked = [];
    await context.addInitScript(values => {
      if (sessionStorage.getItem("prepared")) return;
      sessionStorage.setItem("prepared", "1");
      for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
    }, storage);
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      const path = url.pathname.slice(new URL(site).pathname.length - 1);
      const handler = handlers[url.origin === new URL(site).origin ? path : url.origin + url.pathname];
      if (handler) return handler(route, url);
      if (url.origin !== new URL(site).origin) return route.abort();
      if (path.startsWith("/api/")) asked.push(path);
      if (path === "/assets/config.js") return route.fulfill({ contentType: "application/javascript", body: config });
      if (path === "/api/ebooking/session") return route.fulfill({ status: bookingStatus, json: bookingStatus === 200 ? { account: null } : {} });
      if (site.startsWith(origin)) return route.continue();
      if (path.startsWith("/api/")) return route.fulfill({ status: 404, contentType: "text/html", body: "<h1>404</h1>" });
      return route.fulfill({ response: await route.fetch({ url: origin + path + url.search }) });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    page.on("pageerror", error => { console.error(error); errors.push(error.message); });
    page.on("console", message => { if (message.text().includes("Content Security Policy")) errors.push(message.text()); });
    await page.clock.setFixedTime(now);
    await page.goto(site);
    await page.waitForFunction(() => document.querySelector("#scheduleSource").textContent && document.querySelector("#destinationSelect").value);
    return { page, asked, async close() {
      assert.deepEqual(errors, []);
      // Pictures of the page may still be on their way.
      await context.unrouteAll({ behavior: "ignoreErrors" });
      await context.close();
    } };
  }
  const shot = async (page, name) => process.env.SITC_TEST_SCREENSHOTS &&
    page.screenshot({ path: process.env.SITC_TEST_SCREENSHOTS + "/" + name + ".png", animations: "disabled" });
  const source = page => page.textContent("#scheduleSource");
  async function choose(page, destination, date) {
    await page.selectOption("#destinationSelect", destination, { force: true });
    await page.fill("#departureDate", date);
  }

  // The sailing card with its details open, and what stays on the map once they are closed.
  async function sailingCard(page) {
    await page.click("#scheduleList .schedule-card");
    await page.waitForSelector("#floatingCard.show");
    const row = await page.evaluate(() => {
      const [estimate, actions, body] = ["#bookingButton", ".float-actions", ".float-body"]
        .map(selector => document.querySelector("#floatingCard " + selector).getBoundingClientRect());
      return { width: estimate.width / actions.width, gap: estimate.top - body.bottom };
    });
    await page.click("#closeFloatButton");
    await page.waitForSelector("#floatingCard:not(.show)", { state: "attached" });
    return { ...row, stays: await page.evaluate(() => getComputedStyle(document.querySelector("#floatingCard")).visibility === "visible") };
  }

  async function publishedSchedule() {
    const queries = [];
    const { page, close } = await visit({ handlers: {
      "/api/sitc/live/schedules": (route, url) => {
        queries.push(Object.fromEntries(url.searchParams));
        return route.fulfill({ json: { direct: [], transshipment1: [], transshipment2: [], query_window: {} } });
      }
    } });
    assert.equal(await source(page), "上海出口船期 · 2026年12月 · 开船日截至 2027-01-10");
    assert.equal(await page.isVisible("#testDataNote"), false);
    // Nothing can look up an agreement number here, so the page does not ask for one.
    assert.equal(await page.isVisible("#agreementInput"), false);
    assert.equal(await page.textContent("#agreementHelp"), "协议价查询未开通。");
    await page.waitForSelector("#scheduleSources", { state: "visible" });
    const shared = await sailingCard(page);
    assert.ok(shared.width > .4 && shared.width < .5, "Booking and estimate share a row: " + shared.width);
    assert.equal(shared.stays, true, "Booking stays at hand on the map");
    assert.equal(await page.isVisible("#officialBookingButton"), true);
    await choose(page, "Sendai", "2027-01-20");
    await page.waitForSelector("#searchLiveButton");
    assert.equal(await page.textContent(".empty-schedule-card"), "仙台 · 所选起始日期后暂无船期查询 SITC 实时船期");
    assert.deepEqual(queries, [], "The live search waits for the customer's click");
    await shot(page, "home-empty");
    await page.click("#searchLiveButton");
    await page.waitForFunction(() => document.querySelector("#liveInfo").textContent.includes("本期未找到匹配船期"));
    assert.equal(await page.inputValue("#liveOrigin"), "上海 · CNSHA");
    // The live search knows the port by SITC's own code.
    assert.match(await page.inputValue("#liveDestination"), /仙台.* · JPSDJ$/);
    assert.equal(await page.inputValue("#liveDate"), "2027-01-20");
    assert.equal(await page.isChecked('[name="schedule-source"][value="live"]'), true);
    assert.equal(queries.length, 1);
    assert.deepEqual([queries[0].origin, queries[0].destination, queries[0].dateFrom], ["CNSHA", "JPSDJ", "2027-01-20"]);
    await close();
  }

  // Every port can be read in full beside the origin, on the narrowest phone too.
  async function portNames() {
    const { page, close } = await visit({ width: 320 });
    for (const language of ["zh", "en"]) {
      if (language === "en") await page.locator("#languageButton").evaluate(button => button.click());
      assert.deepEqual(await page.evaluate(() => {
        const select = document.querySelector("#destinationSelect"), field = document.querySelector("#destinationSearch");
        return [...select.options].filter(option => option.value).filter(option => {
          select.value = option.value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
          return !field.value || field.value !== option.dataset.name || field.scrollWidth > field.clientWidth;
        }).map(option => option.value);
      }), [], language);
    }
    await close();
  }

  async function exports() {
    const { page, close } = await visit({ storage: { "sitc-jiaxiang-test-agreements-v12": testAgreement(3) } });
    async function download(button) {
      const [file] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
      const path = await file.path();
      if (process.env.SITC_TEST_SCREENSHOTS) await file.saveAs(process.env.SITC_TEST_SCREENSHOTS + "/" + file.suggestedFilename());
      return { name: file.suggestedFilename(), tables: parseXlsxBuffer(await readFile(path)).tables };
    }
    const schedule = await download("#exportScheduleExcelButton");
    assert.equal(schedule.name, "SITC_One_上海_Shanghai_船期表_Schedule_2026-12-24.xlsx");
    const [sailings, legs] = schedule.tables, all = Object.values(published.schedules).flat();
    assert.deepEqual([sailings.sheetName, legs.sheetName], ["船期表 Schedule", "中转明细 T-S Details"]);
    assert.equal(sailings.rows.filter(row => /^\d+ days/.test(row[6])).length, all.length);
    assert.equal(legs.rows.length - 2, all.flatMap(item => item.legs).length);
    assert.match(sailings.rows[1][0], /^导出时间 \/ Exported: 2026\/12\/24 11:00:00 \/ 24\/12\/2026, 11:00:00/);
    const [first] = published.schedules[published.destination_groups[0].ports[0]];
    assert.deepEqual([sailings.rows[4][0], sailings.rows[4][2], sailings.rows[4][5]], [first.legs[0].vessel + " " + first.legs[0].voyage, first.etd, first.eta]);
    await page.waitForFunction(() => document.querySelector("#toast").textContent === "船期表 Excel 已下载");

    // No market rate is published in this data, so there is nothing to export without an agreement.
    assert.equal(await page.isDisabled("#exportAgreementExcelButton"), true);
    await page.fill("#agreementInput", "demo1");
    await page.waitForSelector("#exportAgreementExcelButton:enabled");
    const rates = await download("#exportAgreementExcelButton");
    assert.equal(rates.name, "SITC_One_示例客户_DEMO1_协议价_Agreement_Rates_2026-12-24.xlsx");
    const { rows: [title, meta, headers, ...prices] } = rates.tables[0];
    assert.equal(title[0], "SITC One 客户协议价表 / Customer Agreement Rate Sheet · 示例客户");
    assert.deepEqual([meta[3], meta[5], headers.length, prices.length], ["示例客户", "DEMO1", 22, 1]);
    assert.deepEqual([prices[0][2], prices[0][4], prices[0][12], prices[0][14]], ["大阪", published.ports.Osaka.code, "111", "222"]);
    await close();
  }

  async function localTestData() {
    const { page, close } = await visit({ storage: {
      "sitc-jiaxiang-test-dataset-v12": testDataset(1), "sitc-jiaxiang-test-agreements-v12": testAgreement(3),
      "sitc-jiaxiang-test-dataset-draft-v12": "{}"
    } });
    assert.match(await source(page), /^上海出口船期 · 2027年2月 · 已全部开航，最后开船日 2026-12-/);
    assert.match(await page.textContent("#testDataText"), /^正在使用本机测试数据，只有这个浏览器能看到。发布于 12月23日 11:00，12月30日 11:00 失效。$/);
    await choose(page, "Osaka", "2026-12-01");
    await page.fill("#agreementInput", "demo1");
    await page.waitForFunction(() => document.querySelector("#agreementStateTitle").textContent === "协议价已锁定");
    await shot(page, "home-test-data");
    await page.click("#languageButton");
    assert.match(await page.textContent("#testDataText"), /^Using test data that only this browser can see\. Published 23 Dec.*11:00, expires 30 Dec.*11:00\.$/);
    await page.setViewportSize({ width: 390, height: 780 });
    await shot(page, "home-test-data-phone-en");
    const button = await page.locator("#clearTestDataButton").boundingBox();
    assert.ok(button.height >= 44 && button.width >= 44, JSON.stringify(button));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.click("#clearTestDataButton");
    await page.waitForSelector("#testDataNote", { state: "hidden" });
    assert.equal(await source(page), "Shanghai export schedule · December 2026 · sailings until 2027-01-10");
    assert.equal(await page.isVisible("#agreementInput"), false);
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(key => key.includes("-test-"))),
      ["sitc-jiaxiang-test-dataset-draft-v12"], "The administrator's draft stays");
    await close();
  }

  async function expiredTestData() {
    const noTime = JSON.stringify({ ...published, schedule_source: { period: "2027-02" } });
    for (const dataset of [testDataset(7.01), noTime]) {
      const { page, close } = await visit({ storage: {
        "sitc-jiaxiang-test-dataset-v12": dataset, "sitc-jiaxiang-test-agreements-v12": testAgreement(8)
      } });
      assert.match(await source(page), /2026年12月/);
      assert.equal(await page.isVisible("#testDataNote"), false);
      assert.equal(await page.isVisible("#agreementInput"), false);
      await close();
    }
  }

  async function cloud() {
    const config = `window.SITC_CLOUD_CONFIG = { supabaseUrl: "https://cloud.test", supabasePublishableKey: "public" };`;
    const { page, close } = await visit({ config, storage: { "sitc-jiaxiang-test-dataset-v12": testDataset(1) } });
    await page.waitForFunction(() => document.querySelector("#scheduleSource").textContent.includes("云端连接失败"));
    assert.equal(await source(page), "上海出口船期 · 2026年12月 · 开船日截至 2027-01-10 · 云端连接失败，显示网站自带的船期。");
    assert.equal(await page.isVisible("#testDataNote"), false, "Test data never replaces a configured cloud");
    assert.equal(await page.isVisible("#agreementInput"), true);
    await close();
  }

  // Where nothing can be booked, the estimate has the row for itself and no empty box is left on the map.
  async function estimateOnly(page) {
    const { width, gap, stays } = await sailingCard(page);
    assert.ok(width > .99 && gap >= 12, JSON.stringify({ width, gap }));
    assert.equal(stays, false);
  }

  async function staticSite() {
    const entries = ['.nav-tab[data-view="vessel"]', '.nav-tab[data-view="tracking"]', "#ebookingButton", "#officialBookingAction",
      "#mobileOfficialBookingAction", "#scheduleSources", ".mobile-primary-nav"];
    for (const width of [1366, 390]) {
      const { page, asked, close } = await visit({ site: "https://demo.github.io/site/", width });
      assert.match(await source(page), /2026年12月/);
      await page.waitForFunction(() => document.querySelectorAll("#scheduleList .schedule-card").length > 0);
      for (const entry of entries) assert.equal(await page.isVisible(entry), false, entry);
      if (width > 840) await estimateOnly(page);
      await choose(page, "Osaka", "2027-01-20");
      await page.waitForSelector(".empty-schedule-card");
      assert.equal(await page.locator("#searchLiveButton").count(), 0);
      assert.match(await page.textContent(".empty-schedule-card"), /到 SITC 官网查询后续航次/);
      if (width < 841) assert.ok((await page.locator(".workspace-head").boundingBox()).y < 70, "No empty strip under the header");
      await shot(page, "home-static-" + width);
      await page.evaluate(() => { location.hash = "#tracking"; });
      assert.equal(await page.isVisible("#scheduleForm"), true);
      assert.ok(!asked.some(path => path.startsWith("/api/sitc/live/")), String(asked));
      await close();
    }
    // With the address of a service in config.js, the live entries are back and use that address.
    const network = { ports: {}, rate_ports: [], live_available: false, snapshot_available: false };
    const reached = [];
    const { page, close } = await visit({ site: "https://demo.github.io/site/", config: 'window.SITC_API_BASE_URL = "https://api.demo.test";',
      bookingStatus: 404, handlers: { "https://api.demo.test/api/sitc/live/network": route => {
        reached.push(route.request().url());
        return route.fulfill({ json: network, headers: { "access-control-allow-origin": "https://demo.github.io" } });
      } } });
    await page.waitForSelector("#scheduleSources", { state: "visible" });
    await page.waitForFunction(() => document.documentElement.dataset.booking === "none");
    await estimateOnly(page);
    await page.click('#scheduleSources label:has([value="live"])');
    await page.waitForFunction(() => document.querySelector("#liveSource").textContent);
    assert.equal(reached.length, 1);
    assert.equal(await page.isVisible('.nav-tab[data-view="tracking"]'), true);
    assert.equal(await page.isVisible("#ebookingButton"), false, "That service does not book");
    await close();
  }

  await Promise.all([publishedSchedule(), portNames(), exports(), localTestData(), expiredTestData(), cloud(), staticSite()]);
  console.log("Home page data checks passed.");
} finally {
  await browser?.close();
  server.close();
  server.closeAllConnections();
}

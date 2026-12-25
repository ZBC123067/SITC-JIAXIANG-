// Local browser test for the admin console: saving one area keeps edits that are still unsaved in other
// tabs and agreement cards, and only a checked schedule can be published. No real credentials, external requests or cloud writes;
// cloud mode runs against an in-page stub of the Supabase client.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { createIlogServer } from "../../server/index.mjs";

const dataset = JSON.parse(await readFile(new URL("../../data/fallback-public.json", import.meta.url)));
const destination = dataset.destination_groups[0].ports[0];
const original = dataset.schedules[destination][0];
const agreement = (id, code, customer_name) => ({ id, code, customer_name, active: true, valid_from: null, valid_to: null,
  draft_rates: {}, version: 1, updated_at: "2026-12-01T00:00:00Z", published_at: null });
const tables = {
  dataset_snapshots: [
    { status: "published", version: 1, published_at: "2026-12-01T00:00:00Z", created_at: "2026-12-01T00:00:00Z", data: dataset },
    { status: "draft", version: 2, created_at: "2026-12-02T00:00:00Z", data: dataset }
  ],
  customer_agreements: [agreement("agreement-a", "DEMO-A", "Customer A"), agreement("agreement-b", "DEMO-B", "Customer B")],
  audit_logs: []
};

// Runs in the page before admin.js. It answers the queries and RPCs the console uses, like database/cloud.sql:
// rows are copied on the way in and out, every write adds a change-log row, and an outdated version is refused.
function installCloudStub(tables) {
  const rows = structuredClone(tables);
  const calls = [];
  let created = 0;
  const now = () => new Date().toISOString();
  const audit = (action, notes) => rows.audit_logs.unshift({ created_at: now(), actor_email: "admin@example.test", action, entity_type: "test", notes });
  class Query {
    constructor(table) { Object.assign(this, { table, excluded: [] }); }
    select() { return this; }
    order() { return this; }
    limit() { return this; }
    neq(column, value) { this.excluded.push([column, value]); return this; }
    then(resolve, reject) { return Promise.resolve().then(() => this.run()).then(resolve, reject); }
    run() {
      return { data: structuredClone(rows[this.table].filter((row) => this.excluded.every(([column, value]) => row[column] !== value))), error: null };
    }
  }
  const requireVersion = (expected, row, by, at) => {
    if ((row?.version ?? null) !== expected) throw { code: "PT409", message: "outdated", details: JSON.stringify({ version: row.version, by, at }) };
  };
  const procedures = {
    is_admin: () => true,
    save_agreement(args) {
      let row = rows.customer_agreements.find((item) => item.id === args.p_id);
      requireVersion(args.p_version, row, row?.updated_by, row?.updated_at);
      if (!row) rows.customer_agreements.push(row = { id: "agreement-new-" + ++created, version: 0, published_at: null });
      Object.assign(row, { code: args.p_code, customer_name: args.p_customer_name, active: args.p_active, valid_from: args.p_valid_from,
        valid_to: args.p_valid_to, draft_rates: structuredClone(args.p_rates), version: row.version + 1, updated_at: now() });
      if (args.p_publish) row.published_at = now();
      audit(args.p_publish ? "publish_agreement" : "save_agreement_draft", args.p_code);
      return structuredClone(row);
    },
    save_dataset(args) {
      const latest = rows.dataset_snapshots.reduce((a, b) => a.version > b.version ? a : b);
      requireVersion(args.p_version, latest, latest.created_by, latest.created_at);
      for (const row of rows.dataset_snapshots) if (row.status === "draft" || args.p_publish) row.status = "archived";
      rows.dataset_snapshots.push({ status: args.p_publish ? "published" : "draft", version: latest.version + 1,
        created_at: now(), published_at: args.p_publish ? now() : null, data: structuredClone(args.p_data) });
      audit(args.p_publish ? "publish_dataset" : "save_dataset_draft", args.p_notes);
      return latest.version + 1;
    }
  };
  const user = { id: "admin-1", email: "admin@example.test" };
  window.cloudStub = { rows, calls };
  window.supabase = { createClient: () => ({
    from: (table) => new Query(table),
    async rpc(name, args) {
      calls.push({ rpc: name, args: structuredClone(args) });
      if (!procedures[name]) return { data: null, error: { message: "Unmocked RPC " + name } };
      try { return { data: procedures[name](args), error: null }; }
      catch (error) { return { data: null, error }; }
    },
    auth: {
      getSession: async () => ({ data: { session: { access_token: "test", user } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null })
    }
  }) };
}

const server = createIlogServer({
  preview: true,
  store: { list: async () => [] },
  requestProvider: async () => { throw new Error("Unexpected external call"); }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const errors = [];
const browser = await chromium.launch(process.env.SITC_TEST_BROWSER ? { executablePath: process.env.SITC_TEST_BROWSER }
  : { channel: process.platform === "win32" ? "msedge" : "chrome" });

async function openAdmin(path, cloud) {
  const context = await browser.newContext({ locale: "zh-CN", serviceWorkers: "block", viewport: { width: 1366, height: 900 } });
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    // The Supabase library is replaced by the stub, so its script is served empty.
    if (url.pathname.endsWith("/supabase.js")) return route.fulfill({ contentType: "text/javascript", body: "" });
    if (url.origin !== origin) return route.abort();
    if (cloud && url.pathname === "/assets/config.js") return route.fulfill({ contentType: "text/javascript",
      body: 'window.SITC_CLOUD_CONFIG={supabaseUrl:"https://mock.invalid",supabasePublishableKey:"mock"}' });
    return route.continue();
  });
  if (cloud) await context.addInitScript(installCloudStub, tables);
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.text().includes("Content Security Policy")) errors.push(message.text()); });
  await page.goto(origin + path);
  return { context, page };
}

async function checkTestMode() {
  const { context, page } = await openAdmin("/admin.html#rates", false);
  await page.locator("#ratesList tr[data-row]").first().waitFor();
  const eta = page.locator('.schedule-card-admin [data-s="eta"]').first();
  const nameA = page.locator('.agreement-card[data-index="0"] [data-a="customer_name"]');
  const saved = (text) => page.locator("#toast.show").getByText(text).waitFor();

  await page.click("#nav-schedules");
  assert.equal(await eta.inputValue(), original.eta);
  await eta.fill("2026-12-10");
  await page.click("#nav-agreements");
  await page.click('[data-save-agreement="0"]');
  await saved("协议草稿已保存");
  await page.click("#nav-schedules");
  assert.equal(await eta.inputValue(), "2026-12-10", "saving an agreement keeps the unsaved schedule edit");

  await page.click("#nav-agreements");
  await nameA.fill("Edited A");
  await page.click("#addAgreementButton");
  await page.locator('.agreement-card[data-index="1"]').waitFor();
  assert.equal(await nameA.inputValue(), "Edited A", "adding an agreement keeps unsaved edits in other cards");
  assert.match(await page.locator("#stats").innerText(), /客户协议\s*2/);
  await page.click('[data-save-agreement="1"]');
  await saved("协议草稿已保存");
  assert.equal(await nameA.inputValue(), "Edited A", "saving one agreement keeps unsaved edits in other cards");
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.saveAgreement), "1", "focus returns to the redrawn save button");
  assert.equal(await eta.inputValue(), "2026-12-10");
  await context.close();
}

async function checkSchedules() {
  const { context, page } = await openAdmin("/admin.html#rates", false);
  await page.locator("#ratesList tr[data-row]").first().waitFor();
  await page.click("#nav-schedules");
  // Only asked-for dialogs may appear. Each one is answered as the step needs.
  const asked = [];
  let answer = "accept";
  page.on("dialog", (dialog) => { asked.push(dialog.type() + " " + dialog.message()); return dialog[answer](); });
  const status = page.locator("#schedulesStatus");
  const group = page.locator(`.schedule-group[data-destination="${destination}"]`);
  const cards = group.locator(".schedule-card-admin");
  const field = (card, name, leg) => leg === undefined ? card.locator(`[data-s="${name}"]`) : card.locator(`[data-leg="${leg}"] [data-l="${name}"]`);
  const note = (input) => input.evaluate((node) => document.getElementById(node.getAttribute("aria-describedby"))?.textContent || "");
  const stored = (key) => page.evaluate((name) => JSON.parse(localStorage.getItem(name)), key);
  const draftKey = "sitc-jiaxiang-test-dataset-draft-v12";
  const before = await cards.count();

  // The dates stay in step with the first and last leg, and the days are counted.
  const first = cards.first();
  await field(first, "eta").fill("2026-12-10");
  await field(first, "eta").blur();
  assert.equal(await field(first, "arrive", 0).inputValue(), "2026-12-10");
  assert.equal(await first.locator("output").innerText(), "9 天 · 直达");
  await status.getByText("尚未保存").waitFor();
  await field(first, "etd").fill("2026-12-12");
  await field(first, "etd").blur();
  assert.equal(await note(field(first, "eta")), "到港日须等于或晚于开船日。");

  // A wrong date stops publishing, from any of the three publish buttons. Drafts may stay unfinished.
  await page.click("#nav-rates");
  await page.click("#ratesPublish");
  await status.getByText("有 1 个船期方案需要修改，尚未发布。").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.s), "eta");
  await page.click("#nav-overview");
  await page.click("#publishButton");
  await page.locator("#tab-schedules.active").waitFor();
  assert.equal(await stored("sitc-jiaxiang-test-dataset-v12"), null);
  await page.click("#schedulesSave");
  await status.getByText("发布前请先处理").waitFor();
  assert.equal((await stored(draftKey)).schedules[destination][0].etd, "2026-12-12");
  await field(first, "etd").fill(original.etd);
  await field(first, "etd").blur();
  assert.equal(await first.locator("[aria-invalid]").count(), 0);
  assert.deepEqual(asked, []);

  // A new sailing says what is missing only after an attempt to publish.
  await group.locator("[data-add-to]").click();
  const added = cards.nth(before);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.s), "etd");
  await added.locator("[data-add-leg]").click();
  assert.equal(await added.locator(".r-error").count(), 0);
  await page.click("#schedulesPublish");
  await added.getByText("请选择开船日。").waitFor();
  assert.equal(await note(field(added, "vessel", 0)), "请填写船名。");
  await field(added, "etd").fill("2026-12-20");
  await field(added, "eta").fill("2026-12-27");
  await field(added, "vessel", 0).fill("TEST VESSEL");
  await field(added, "voyage", 0).fill("2699N");
  // A connecting port can be typed by its name or code. The next leg starts there.
  await added.locator("[data-add-leg]").click();
  await field(added, "to", 0).fill("phcdo");
  await field(added, "to", 0).blur();
  assert.equal(await field(added, "from", 1).inputValue(), "卡加延德奥罗");
  assert.equal(await added.locator("output").innerText(), "7 天 · 中转 1 次");
  await field(added, "arrive", 0).fill("2026-12-24");
  await field(added, "depart", 1).fill("2026-12-23");
  await field(added, "depart", 1).blur();
  assert.equal(await note(field(added, "depart", 1)), "须等于或晚于上一段抵港日。");
  await field(added, "depart", 1).fill("2026-12-25");
  await field(added, "depart", 1).blur();
  assert.equal(await added.locator("[aria-invalid]").count(), 0);
  if (process.env.SITC_TEST_SCREENSHOTS) await page.screenshot({ path: process.env.SITC_TEST_SCREENSHOTS + "/admin-schedules.png" });
  assert.ok(await added.locator(".legs").evaluate((node) => node.scrollWidth <= node.clientWidth), "The whole table fits");

  // Deleting and leaving ask first.
  answer = "dismiss";
  await added.locator("[data-delete-schedule]").click();
  assert.match(asked.pop(), /^confirm 从草稿中删除名古屋 2026-12-20 TEST VESSEL 2699N 这个方案？/);
  assert.equal(await cards.count(), before + 1);
  answer = "accept";
  await added.locator('[data-delete-leg="1"]').click();
  assert.deepEqual(asked, [], "an empty leg goes without a question");
  await field(added, "to", 0).fill(destination);
  await field(added, "arrive", 0).fill("2026-12-27");
  await field(added, "arrive", 0).blur();
  await page.reload();
  assert.match(asked.pop(), /^beforeunload/);
  await page.locator("#ratesList tr[data-row]").first().waitFor();
  await page.click("#nav-schedules");
  assert.equal(await cards.count(), before, "the unsaved sailing is gone, the saved draft is back");
  await cards.nth(1).locator("[data-delete-schedule]").click();
  assert.match(asked.pop(), /^confirm 从草稿中删除/);
  assert.equal(await cards.count(), before - 1);
  await field(first, "etd").fill(original.etd);
  await page.click("#schedulesPublish");
  await status.getByText("已发布到本机测试前台").waitFor();
  assert.match(asked.pop(), /^confirm 将当前运价及船期草稿一并发布到本机测试前台？/);
  const published = await stored("sitc-jiaxiang-test-dataset-v12");
  assert.equal(published.schedules[destination].length, before - 1);
  assert.equal(published.schedules[destination][0].origin_berth, original.origin_berth, "details the editor does not show are kept");
  assert.ok(Math.abs(Date.now() - Date.parse(published.test_published_at)) < 60000);
  await page.reload();
  assert.deepEqual(asked, [], "nothing unsaved, no question");
  await context.close();
}

async function checkCloudMode() {
  const { context, page } = await openAdmin("/admin.html?mode=cloud", true);
  await page.locator('.agreement-card[data-index="1"]').waitFor({ state: "attached" });
  const firstRate = page.locator("#ratesList tr[data-row]").first();
  const eta = page.locator('.schedule-card-admin [data-s="eta"]').first();
  const nameB = page.locator('.agreement-card[data-index="1"] [data-a="customer_name"]');
  const logged = (text) => page.locator("#historyBody").getByText(text).waitFor({ state: "attached" });
  async function assertKept(step) {
    assert.match(await firstRate.textContent(), /1,234/, step + " keeps the market rate applied to the draft");
    assert.equal(await eta.inputValue(), "2026-12-10", step + " keeps the unsaved schedule edit");
    assert.equal(await nameB.inputValue(), "Edited B", step + " keeps the unsaved edit in another agreement");
  }

  // Unsaved edits in three places: a market rate applied to the draft, a schedule and agreement B.
  await page.click("#nav-rates");
  await firstRate.locator("[data-edit]").click();
  await page.fill("#r-20GP", "1234");
  await page.click('#ratesForm button[type="submit"]');
  await page.locator("#ratesEditor").waitFor({ state: "hidden" });
  await page.click("#nav-schedules");
  await eta.fill("2026-12-10");
  await page.click("#nav-agreements");
  await nameB.fill("Edited B");

  await page.click('[data-save-agreement="0"]');
  await logged("DEMO-A");
  await assertKept("Saving agreement A");

  await page.click("#nav-overview");
  await page.fill("#publishNotes", "Regression check");
  await page.click("#saveDraftButton");
  await logged("save_dataset_draft");
  const sent = await page.evaluate((key) => {
    const { p_data } = window.cloudStub.calls.findLast((call) => call.rpc === "save_dataset").args;
    return { eta: p_data.schedules[key][0].eta, days: p_data.schedules[key][0].days, rate: p_data.base_rates[key]?.of?.["20GP"] };
  }, destination);
  assert.deepEqual(sent, { eta: "2026-12-10", days: 9, rate: 1234 }, "the saved draft includes the schedule and rate edits");
  await assertKept("Saving the draft");

  await page.click("#publishButton");
  await logged("publish_dataset");
  assert.match(await page.locator("#stats").innerText(), /已发布版本\s*4/);
  await assertKept("Publishing");

  // Someone else saves in between. Nothing is replaced until the person agrees, and then their version counts.
  await page.evaluate(() => window.cloudStub.rows.dataset_snapshots.push({ status: "draft", version: 9, data: {},
    created_by: "ben@example.test", created_at: "2026-12-24T03:00:00Z" }));
  const latest = () => page.evaluate(() => { const { version, status } = window.cloudStub.rows.dataset_snapshots.at(-1); return [version, status]; });
  const answers = ["dismiss", "accept"], asked = [];
  page.on("dialog", (dialog) => { asked.push(dialog.message()); return dialog[answers.shift()](); });
  await page.click("#saveDraftButton");
  await page.locator("#publishMessage").getByText("尚未保存。ben@example.test 已于").waitFor();
  assert.deepEqual(await latest(), [9, "draft"]);
  await page.click("#saveDraftButton");
  await page.locator("#publishMessage.ok").getByText("草稿已保存").waitFor();
  assert.deepEqual(await latest(), [10, "draft"]);
  assert.equal(asked.length, 2);
  assert.match(asked[0], /^ben@example\.test 已于 .+ 保存新版本。用当前页面的内容替换？$/);
  await assertKept("Replacing another version");

  // A new agreement keeps the id returned by its first save, so the second save updates the same row.
  await page.click("#nav-agreements");
  await page.click("#addAgreementButton");
  const code = page.locator('.agreement-card[data-index="2"] [data-a="code"]');
  await code.fill("NEW-ONE");
  await page.click('[data-save-agreement="2"]');
  await logged("NEW-ONE");
  await code.fill("NEW-TWO");
  await page.click('[data-save-agreement="2"]');
  await logged("NEW-TWO");
  const ids = await page.evaluate(() => window.cloudStub.calls.filter((call) => call.rpc === "save_agreement").map((call) => [call.args.p_id, call.args.p_version]));
  assert.deepEqual(ids, [["agreement-a", 1], [null, null], ["agreement-new-1", 1]]);
  await assertKept("Saving a new agreement");
  await context.close();
}

try {
  await checkTestMode();
  await checkSchedules();
  await checkCloudMode();
  assert.deepEqual(errors, []);
  console.log("Admin drafts passed: saving agreements and drafts keeps unsaved edits in other tabs, and schedules are checked before publishing.");
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}

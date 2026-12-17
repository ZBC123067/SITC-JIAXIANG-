// Local browser test for the admin console: saving or refreshing one area keeps edits that are still
// unsaved in other tabs and agreement cards. No real credentials, external requests or cloud writes;
// cloud mode runs against an in-page stub of the Supabase client.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { createIlogServer } from "../../server/index.mjs";

const dataset = JSON.parse(await readFile(new URL("../../data/fallback-public.json", import.meta.url)));
const destination = dataset.destination_groups[0].ports[0];
const originalDays = String(dataset.schedules[destination][0].days);
const agreement = (id, code, customer_name) => ({ id, code, customer_name, active: true, valid_from: null, valid_to: null,
  draft_rates: {}, published_rates: {}, updated_at: "2026-12-01T00:00:00Z", published_at: null });
const tables = {
  dataset_snapshots: [
    { id: "published-1", status: "published", version: "V1", published_at: "2026-12-01T00:00:00Z", created_at: "2026-12-01T00:00:00Z", data: dataset },
    { id: "draft-1", status: "draft", created_at: "2026-12-02T00:00:00Z", data: dataset }
  ],
  customer_agreements: [agreement("agreement-a", "DEMO-A", "Customer A"), agreement("agreement-b", "DEMO-B", "Customer B")],
  audit_logs: [],
  booking_requests: [{ id: "booking-1", booking_no: "BK-TEST-1", temporary_bl_no: "TMP-1", status: "new", submitted_at: "2026-12-10T00:00:00Z",
    origin_name: "上海", destination_name: "名古屋", schedule_id: "TEST", shipper_name: "Shipper", contact_name: "Contact",
    contact_email: "contact@example.test", email_status: "sent", booking_containers: [{ container_type: "20GP", quantity: 1, line_amount: 100 }] }]
};

// Runs in the page before admin.js. It answers the queries and RPCs the console uses, like a server would:
// rows are copied on the way in and out, and every write adds a change-log row.
function installCloudStub(tables) {
  const rows = structuredClone(tables);
  const calls = [];
  let created = 0;
  const now = () => new Date().toISOString();
  const audit = (action, notes) => rows.audit_logs.unshift({ created_at: now(), actor_email: "admin@example.test", action, entity_type: "test", notes });
  class Query {
    constructor(table) { Object.assign(this, { table, filters: [], kind: "select", one: false }); }
    select() { return this; }
    order() { return this; }
    limit() { return this; }
    eq(column, value) { this.filters.push([column, value]); return this; }
    maybeSingle() { this.one = true; return this; }
    update(values) { Object.assign(this, { kind: "update", values }); return this; }
    insert(values) { Object.assign(this, { kind: "insert", values }); return this; }
    then(resolve, reject) { return Promise.resolve().then(() => this.run()).then(resolve, reject); }
    run() {
      calls.push({ table: this.table, kind: this.kind, filters: this.filters });
      const table = rows[this.table];
      const matches = table.filter((row) => this.filters.every(([column, value]) => row[column] === value));
      if (this.kind === "update") matches.forEach((row) => Object.assign(row, structuredClone(this.values)));
      if (this.kind === "insert") table.unshift({ created_at: now(), ...structuredClone(this.values) });
      const data = this.kind === "select" ? structuredClone(matches) : null;
      return { data: this.one ? data[0] ?? null : data, error: null };
    }
  }
  const procedures = {
    is_admin: () => true,
    save_agreement_draft(args) {
      let row = rows.customer_agreements.find((item) => item.id === args.p_id);
      if (!row) rows.customer_agreements.push(row = { id: "agreement-new-" + ++created, published_rates: {} });
      Object.assign(row, { code: args.p_code, customer_name: args.p_customer_name, active: args.p_active, valid_from: args.p_valid_from,
        valid_to: args.p_valid_to, draft_rates: structuredClone(args.p_rates), updated_at: now() });
      audit("save_agreement_draft", args.p_code);
      return row.id;
    },
    save_dataset_draft(args) {
      rows.dataset_snapshots = rows.dataset_snapshots.filter((row) => row.status !== "draft")
        .concat({ id: "draft-2", status: "draft", created_at: now(), data: structuredClone(args.p_data) });
      audit("save_dataset_draft", args.p_notes);
    },
    publish_dataset(args) {
      rows.dataset_snapshots = [{ id: "published-2", status: "published", version: "V2", published_at: now(), created_at: now(), data: structuredClone(args.p_data) }];
      audit("publish_dataset", args.p_notes);
    }
  };
  const user = { id: "admin-1", email: "admin@example.test" };
  window.cloudStub = { rows, calls };
  window.supabase = { createClient: () => ({
    from: (table) => new Query(table),
    async rpc(name, args) {
      calls.push({ rpc: name, args: structuredClone(args) });
      if (!procedures[name]) return { data: null, error: { message: "Unmocked RPC " + name } };
      return { data: procedures[name](args) ?? null, error: null };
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
    // The Supabase library is replaced by the stub, so the CDN script is served empty.
    if (url.hostname === "cdn.jsdelivr.net") return route.fulfill({ contentType: "text/javascript", body: "" });
    if (url.origin !== origin) return route.abort();
    if (cloud && url.pathname === "/assets/config.js") return route.fulfill({ contentType: "text/javascript",
      body: 'window.SITC_CLOUD_CONFIG={supabaseUrl:"https://mock.invalid",supabasePublishableKey:"mock"}' });
    return route.continue();
  });
  if (cloud) await context.addInitScript(installCloudStub, tables);
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + path);
  return { context, page };
}

async function checkTestMode() {
  const { context, page } = await openAdmin("/admin.html#rates", false);
  await page.locator("#ratesList tr[data-row]").first().waitFor();
  const days = page.locator('.schedule-card-admin [data-s="days"]').first();
  const nameA = page.locator('.agreement-card[data-index="0"] [data-a="customer_name"]');
  const saved = (text) => page.locator("#toast.show").getByText(text).waitFor();

  await page.click("#nav-schedules");
  assert.equal(await days.inputValue(), originalDays);
  await days.fill("9");
  await page.click("#nav-agreements");
  await page.click('[data-save-agreement="0"]');
  await saved("协议草稿已保存");
  await page.click("#nav-schedules");
  assert.equal(await days.inputValue(), "9", "saving an agreement keeps the unsaved schedule edit");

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
  assert.equal(await days.inputValue(), "9");
  await context.close();
}

async function checkCloudMode() {
  const { context, page } = await openAdmin("/admin.html?mode=cloud", true);
  await page.locator('.agreement-card[data-index="1"]').waitFor({ state: "attached" });
  const firstRate = page.locator("#ratesList tr[data-row]").first();
  const days = page.locator('.schedule-card-admin [data-s="days"]').first();
  const nameB = page.locator('.agreement-card[data-index="1"] [data-a="customer_name"]');
  const logged = (text) => page.locator("#historyBody").getByText(text).waitFor({ state: "attached" });
  async function assertKept(step) {
    assert.match(await firstRate.textContent(), /1,234/, step + " keeps the market rate applied to the draft");
    assert.equal(await days.inputValue(), "9", step + " keeps the unsaved schedule edit");
    assert.equal(await nameB.inputValue(), "Edited B", step + " keeps the unsaved edit in another agreement");
  }

  // Unsaved edits in three places: a market rate applied to the draft, a schedule and agreement B.
  await page.click("#nav-rates");
  await firstRate.locator("[data-edit]").click();
  await page.fill("#r-20GP", "1234");
  await page.click('#ratesForm button[type="submit"]');
  await page.locator("#ratesEditor").waitFor({ state: "hidden" });
  await page.click("#nav-schedules");
  await days.fill("9");
  await page.click("#nav-agreements");
  await nameB.fill("Edited B");

  await page.click('[data-save-agreement="0"]');
  await logged("DEMO-A");
  await assertKept("Saving agreement A");

  await page.click("#nav-bookings");
  await page.click("[data-view-booking]");
  await page.selectOption("#detailBookingStatus", "confirmed");
  await page.click("[data-update-booking]");
  await logged("update_status");
  assert.match(await page.locator("#bookingsBody").textContent(), /已确认/);
  await assertKept("Updating a booking status");

  await page.evaluate(() => {
    const [first] = window.cloudStub.rows.booking_requests;
    window.cloudStub.rows.booking_requests.push({ ...first, id: "booking-2", booking_no: "BK-TEST-2", temporary_bl_no: "TMP-2", status: "new" });
  });
  await page.click("#refreshBookingsButton");
  await page.locator("#bookingsBody").getByText("BK-TEST-2").waitFor();
  await assertKept("Refreshing bookings");

  await page.click("#nav-overview");
  await page.fill("#publishNotes", "Regression check");
  await page.click("#saveDraftButton");
  await logged("save_dataset_draft");
  const sent = await page.evaluate((key) => {
    const { p_data } = window.cloudStub.calls.findLast((call) => call.rpc === "save_dataset_draft").args;
    return { days: p_data.schedules[key][0].days, rate: p_data.base_rates[key]?.of?.["20GP"] };
  }, destination);
  assert.deepEqual(sent, { days: 9, rate: 1234 }, "the saved draft includes the schedule and rate edits");
  await assertKept("Saving the draft");

  await page.click("#publishButton");
  await logged("publish_dataset");
  assert.match(await page.locator("#stats").innerText(), /已发布版本\s*V2/);
  await assertKept("Publishing");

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
  const ids = await page.evaluate(() => window.cloudStub.calls.filter((call) => call.rpc === "save_agreement_draft").map((call) => call.args.p_id));
  assert.deepEqual(ids, ["agreement-a", null, "agreement-new-1"]);
  await assertKept("Saving a new agreement");
  await context.close();
}

try {
  await checkTestMode();
  await checkCloudMode();
  assert.deepEqual(errors, []);
  console.log("Admin drafts passed: saving agreements, bookings and drafts keeps unsaved edits in other tabs, in test and cloud mode.");
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}

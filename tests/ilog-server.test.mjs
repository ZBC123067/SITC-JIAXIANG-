import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createIlogServer } from "../server/index.mjs";

const config = {
  officeId: "SLSHA",
  clientId: "test-client",
  clientSecret: "local-test-secret",
  operator: "operator-1",
  businessType: "OFC",
  sales: "",
  enabled: true
};
const endpoint = "/api/ilog/connections";
const publicOrigin = "https://admin.example.test";
const adminHeaders = { authorization: "Bearer test-admin-session", origin: publicOrigin };

function fixtureStore() {
  const entries = new Map();
  const expose = ({ clientSecret, revision, ...row }) => row;
  return {
    async list() { return Array.from(entries.values(), expose); },
    async getCredentials(region) { return entries.get(region); },
    async save(region, input) {
      const previous = entries.get(region);
      if (!input.clientSecret && previous?.clientId !== input.clientId) {
        throw Object.assign(new Error(), { code: "SECRET_REQUIRED" });
      }
      const row = { ...previous, ...input, region, hasSecret: true, verification: "untested", revision: "1" };
      entries.set(region, row);
      return expose(row);
    },
    async setVerification(region, revision, verification) {
      const row = entries.get(region);
      if (row?.revision !== revision) return null;
      row.verification = verification;
      return expose(row);
    }
  };
}

async function fixture(t, { preview = true, requestProvider } = {}) {
  const store = fixtureStore();
  const server = createIlogServer({
    store, preview, requestProvider, publicOrigin,
    supabaseUrl: "https://supabase.example.test",
    supabasePublishableKey: "test-publishable-key"
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = "http://127.0.0.1:" + server.address().port;
  return {
    store,
    request: (url, options) => fetch(origin + url, options),
    save: (input, headers = {}) => fetch(origin + endpoint + "/HK", {
      method: "PUT",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(input)
    }),
    origin
  };
}

test("preview accepts same-origin changes and never returns the secret", async t => {
  const { request, save, origin } = await fixture(t, { requestProvider: () => assert.fail("External network in preview") });
  assert.deepEqual(await (await request(endpoint)).json(), { mode: "preview", connections: [] });
  const response = await save(config, { origin });
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.equal(saved.connection.hasSecret, true);
  assert.ok(!JSON.stringify(saved).includes(config.clientSecret));
  assert.equal((await request(endpoint + "/HK/test", { method: "POST", headers: { origin } })).status, 409);
  assert.equal((await save(config, { origin: "https://unrelated.example.test" })).status, 403);
  assert.equal((await request("/server/index.mjs")).status, 404);
});

test("invalid fields and missing initial secret are reported by field", async t => {
  const { save } = await fixture(t);
  const invalid = await save({ ...config, officeId: "", enabled: "yes", businessType: "OTHER" });
  assert.equal(invalid.status, 422);
  assert.deepEqual(Object.keys((await invalid.json()).errors).sort(), ["businessType", "enabled", "officeId"]);
  const noSecret = await save({ ...config, clientSecret: "" });
  assert.equal(noSecret.status, 422);
  assert.ok((await noSecret.json()).errors.clientSecret);
});

test("old iLog page links go to the system settings tab in preview and production", async t => {
  const local = await fixture(t);
  const production = await fixture(t, { preview: false });
  for (const [server, path] of [[local, "./admin.html#settings"], [production, "./admin.html?mode=cloud#settings"]]) {
    const response = await server.request("/admin-ilog.html", { redirect: "manual" });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), path);
  }
});

test("the home page launches iLog write-back, while admin settings keep only connection management", async t => {
  const server = await fixture(t);
  const read = async path => {
    const response = await server.request(path);
    assert.equal(response.status, 200);
    return response.text();
  };
  const home = await read("/index.html");
  assert.match(home, /id="ilogWritebackButton"/);
  assert.match(home, /data-src="\.\/admin-writebacks\.html\?embed=1"/);
  const admin = await read("/admin.html");
  assert.match(admin, /id="ilog-form"/);
  assert.doesNotMatch(admin + await read("/assets/admin.js"), /openWritebacks|admin-writebacks\.html|#writebacks/);
});

test("the independent iLog workspace opens in preview and requires cloud mode on the deployed server", async t => {
  const local = await fixture(t);
  const production = await fixture(t, { preview: false });
  const settings = await production.request("/admin.html?ref=home", { redirect: "manual" });
  assert.equal(settings.status, 302);
  assert.equal(settings.headers.get("location"), "./admin.html?ref=home&mode=cloud");
  assert.equal((await production.request("/admin.html?mode=cloud", { redirect: "manual" })).status, 200);
  assert.equal((await local.request("/admin.html", { redirect: "manual" })).status, 200);
  const path = "/admin-writebacks.html";
  const redirected = await production.request(path + "?ref=admin", { redirect: "manual" });
  assert.equal(redirected.status, 302);
  assert.equal(redirected.headers.get("location"), "." + path + "?ref=admin&mode=cloud");
  for (const [server, url] of [[local, path], [production, path + "?mode=cloud"]]) {
    const response = await server.request(url);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /id="writeback-workspace"/);
  }
});

test("iLog workbench URLs with a trailing slash or a nested settings link redirect to the correct page", async t => {
  const preview = await fixture(t);
  const production = await fixture(t, { preview: false });
  for (const [server, mode] of [[preview, ""], [production, "?mode=cloud"]]) {
    for (const [path, target] of [
      ["/admin-writebacks.html/", "/admin-writebacks.html" + mode],
      ["/admin-writebacks.html/admin.html", "/admin.html" + mode + "#settings"],
    ]) {
      const response = await server.request(path, { redirect: "manual" });
      assert.equal(response.status, 302);
      assert.equal(new URL(response.headers.get("location"), server.origin + path).href, server.origin + target);
    }
  }
});

test("production requires an administrator and returns only public verification data", async t => {
  const { request, save } = await fixture(t, {
    preview: false,
    requestProvider: async (url, options) => {
      if (url === "https://supabase.example.test/rest/v1/rpc/is_admin") {
        assert.equal(options.method, "POST");
        assert.equal(options.headers.apikey, "test-publishable-key");
        return Response.json(options.headers.authorization === adminHeaders.authorization);
      }
      assert.equal(url, "https://logistics.sitc.com/mcpapi/api/v1/auth/login");
      assert.equal(options.method, "POST");
      assert.deepEqual(JSON.parse(options.body), { clientId: config.clientId, clientSecret: config.clientSecret });
      return Response.json({ code: "0", data: { token: "provider-token", officeIds: ["SLSHA"] } });
    }
  });
  assert.equal((await request(endpoint)).status, 401);
  assert.equal((await save(config, { authorization: "Bearer non-admin" })).status, 403);
  assert.equal((await save(config, adminHeaders)).status, 200);
  const verified = await request(endpoint + "/HK/test", { method: "POST", headers: adminHeaders });
  assert.equal(verified.status, 200);
  const outcome = await verified.json();
  assert.equal(outcome.connection.verification, "verified");
  assert.ok(!JSON.stringify(outcome).includes("provider-token"));
});

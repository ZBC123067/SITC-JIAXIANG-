import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createIlogServer } from "../server/index.mjs";

test("public SITC port lookup reaches the carrier and stays separate from iLog authentication", async t => {
  let requests = 0;
  const server = createIlogServer({
    preview: false,
    publicOrigin: "https://site.example.test",
    requestProvider: async request => {
      requests += 1;
      const url = new URL(request);
      assert.equal(url.origin, "https://ebusiness.sitcline.com");
      assert.equal(url.pathname, "/api/ebusiness/autocomplete/queryListPort");
      assert.equal(url.searchParams.get("portCode"), "%THLCH%");
      return Response.json({ success: true, data: { totalRecord: 1, records: [{
        countryCode: "TH", portCode: "THLCH", portName: "LAEM CHABANG", portNameCn: "林查班",
      }] } });
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const lookup = await fetch(base + "/api/sitc/ports?q=THLCH");
  assert.equal(lookup.status, 200);
  assert.deepEqual(await lookup.json(), {
    total: 1,
    ports: [{ country: "TH", code: "THLCH", name: "LAEM CHABANG", localName: "林查班" }],
  });
  assert.equal((await fetch(base + "/api/ilog/connections")).status, 401);
  assert.equal(requests, 1);
});

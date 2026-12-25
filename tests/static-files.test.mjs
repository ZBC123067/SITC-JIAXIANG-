import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { createIlogServer } from "../server/index.mjs";

const read = name => readFile(new URL("../" + name, import.meta.url));

async function site(t, rootDir) {
  const server = createIlogServer({ preview: true, rootDir, requestProvider: async () => assert.fail("Unexpected external request") });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  // Plain HTTP: fetch would decompress the answer and hide what was sent.
  return (path, headers = {}, method = "GET") => new Promise((resolve, reject) => {
    get({ host: "127.0.0.1", port: server.address().port, path, headers, method }, async response => {
      const chunks = [];
      for await (const chunk of response) chunks.push(chunk);
      resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) });
    }).on("error", reject);
  });
}

test("Files are sent compressed, and not again while they have not changed", async t => {
  const ask = await site(t);
  const data = await read("data/fallback-public.json");
  const plain = await ask("/data/fallback-public.json?v=shanghai-1");
  assert.deepEqual(plain.body, data);
  assert.equal(plain.headers["content-encoding"], undefined);
  for (const [accepted, name, unpack] of [["gzip, deflate, br", "br", brotliDecompressSync], ["gzip;q=0.8, br;q=0", "gzip", gunzipSync]]) {
    const reply = await ask("/data/fallback-public.json", { "accept-encoding": accepted });
    assert.equal(reply.headers["content-encoding"], name);
    assert.equal(reply.headers.vary, "accept-encoding");
    assert.equal(Number(reply.headers["content-length"]), reply.body.length);
    assert.ok(reply.body.length < data.length / 5, String(reply.body.length));
    assert.deepEqual(unpack(reply.body), data);
  }
  const { etag } = plain.headers;
  const again = await ask("/data/fallback-public.json", { "if-none-match": etag, "accept-encoding": "br" });
  assert.deepEqual([again.status, again.body.length, again.headers.etag], [304, 0, etag]);
  assert.equal((await ask("/data/fallback-public.json", { "if-none-match": 'W/"other"' })).status, 200);
  const head = await ask("/index.html", {}, "HEAD");
  assert.deepEqual([head.status, head.body.length], [200, 0]);
  assert.equal((await ask("/assets/icons/icon-192.png", { "accept-encoding": "br" })).headers["content-encoding"], undefined);
});

test("A changed file is delivered at once", async t => {
  const rootDir = await mkdtemp(join(tmpdir(), "sitc-static-"));
  t.after(() => rm(rootDir, { recursive: true }));
  await mkdir(join(rootDir, "assets"));
  await writeFile(join(rootDir, "assets/a.js"), "let one;");
  const ask = await site(t, rootDir);
  const first = await ask("/assets/a.js");
  await writeFile(join(rootDir, "assets/a.js"), "let second;");
  const second = await ask("/assets/a.js", { "if-none-match": first.headers.etag });
  assert.deepEqual([second.status, second.body.toString()], [200, "let second;"]);
});

test("Pages may only run this site's scripts and only be framed by this site", async t => {
  const ask = await site(t);
  for (const page of ["index.html", "admin.html", "admin-writebacks.html", "deploy-check.html"]) {
    const { headers, body } = await ask("/" + page);
    const policy = Object.fromEntries(headers["content-security-policy"].split("; ").map(rule => [rule.split(" ")[0], rule.split(" ").slice(1)]));
    assert.deepEqual(policy["frame-ancestors"], ["'self'"]);
    assert.ok(!policy["script-src"].some(source => /unsafe|https?:|\*/.test(source)), String(policy["script-src"]));
    const html = body.toString().replaceAll("\r\n", "\n");
    const scripts = html.split(/<script(?=[\s>])/).slice(1).map(part => part.slice(0, part.indexOf("</script>")));
    for (const script of scripts) {
      const source = /^[^>]*\ssrc="([^"]+)"/.exec(script);
      if (source) assert.match(source[1], /^\.\//, page + " loads a script from elsewhere");
      else assert.ok(policy["script-src"].includes(`'sha256-${createHash("sha256").update(script.slice(script.indexOf(">") + 1)).digest("base64")}'`), page);
    }
  }
  assert.equal((await ask("/assets/config.js")).headers["content-security-policy"], undefined);
});

test("The Supabase script is the published 2.120.1 build", async () => {
  // From the npm package whose checksum the registry signs. A line ending may differ in a Windows checkout.
  const script = (await read("assets/vendor/supabase-2.120.1/supabase.js")).toString().replaceAll("\r\n", "\n");
  assert.equal(createHash("sha256").update(script).digest("hex"), "cd6b2c20154d569a06b18f3e73493db0e2d59b2ae44dd8317a046a8613ca5246");
});

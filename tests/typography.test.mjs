import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = async file => (await readFile(new URL(file, root), "utf8")).replaceAll("\r\n", "\n");
const pages = (await readdir(root)).filter(file => file.endsWith(".html"));
const styles = (await readdir(new URL("assets/", root))).filter(file => file.endsWith(".css"));

test("each page loads the shared type scale before components, with matching offline URLs", async () => {
  const worker = await read("service-worker.js");
  for (const page of pages) {
    const html = await read(page);
    const links = [...html.matchAll(/href="(\.\/assets\/[^/"]+\.css(?:\?[^"]*)?)"/g)].map(match => match[1]);
    assert.match(links[0] ?? "", /^\.\/assets\/typography\.css\?v=/, page);
    for (const link of links) assert.ok(worker.includes(`"${link}"`), `${page} missing offline style ${link}`);
  }
});

test("component typography uses defined shared variables", async () => {
  const shared = await read("assets/typography.css");
  const names = new Set([...shared.matchAll(/(--[\w-]+)\s*:/g)].map(match => match[1]));
  const files = [...pages, ...styles.map(file => "assets/" + file), "assets/mobile-v2.js"];
  for (const file of files) {
    const source = await read(file);
    for (const [, name] of source.matchAll(/var\((--(?:text|font|weight|leading|tracking)-[\w-]+)/g)) {
      assert.ok(names.has(name), `${file} uses undefined ${name}`);
    }
    if (file !== "assets/typography.css") {
      assert.doesNotMatch(source, /(?:font-(?:size|weight)|fontSize|fontWeight)\s*:\s*["']?[.\d]/, file);
      assert.doesNotMatch(source, /font-family\s*:\s*(?!\s|var\(|inherit)/, file);
    }
  }
});

test("the homepage carries the current booking and account styles", async () => {
  const html = await read("index.html");
  for (const [id, file] of [["booking", "booking"], ["account", "customer-account"]]) {
    const embedded = html.split(`<style id="sitc-${id}-inline-styles">`)[1]?.split("</style>")[0];
    assert.ok(embedded?.trim() === (await read(`assets/${file}.css`)).trim(),
      `Run node scripts/sync-inline-styles.mjs after editing ${file}.css`);
  }
});

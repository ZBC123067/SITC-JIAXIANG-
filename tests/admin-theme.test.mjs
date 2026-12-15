import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

const html = await readFile(new URL("../admin.html", import.meta.url), "utf8");
const beforeAssets = html.split(/<script\s+src=|<link rel="stylesheet"/)[0];
const bootstrap = beforeAssets.match(/<script>([\s\S]*?)<\/script>/)?.[1];

function openSettings(getItem) {
  const dataset = {};
  const meta = {};
  const events = {};
  runInNewContext(bootstrap, {
    document: { documentElement: { dataset }, querySelector: () => meta },
    window: { addEventListener: (type, fn) => { events[type] = fn; } },
    localStorage: { getItem }
  });
  return { dataset, meta, events };
}

test("settings use the homepage theme before loading assets and follow subsequent changes", () => {
  const storage = new Map([["sitc-theme", "dark"]]);
  const { dataset, meta, events } = openSettings(key => storage.get(key));
  assert.equal(dataset.theme, "dark");
  const darkColor = meta.content;
  storage.set("sitc-theme", "light");
  events.storage({ key: "sitc-theme" });
  assert.equal(dataset.theme, "light");
  assert.notEqual(meta.content, darkColor);
  storage.set("sitc-theme", "dark");
  events.pageshow({ persisted: true });
  assert.equal(dataset.theme, "dark");
  storage.clear();
  events.storage({ key: null });
  assert.equal(dataset.theme, "light");
});

test("settings default to light when the theme is missing or storage is blocked", () => {
  assert.equal(openSettings(() => null).dataset.theme, "light");
  assert.equal(openSettings(() => { throw new Error("Access denied"); }).dataset.theme, "light");
});

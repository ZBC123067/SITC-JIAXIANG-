import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const readData = async name => JSON.parse(await readFile(new URL(`../data/${name}.json`, import.meta.url), "utf8"));
const [dataset, lanes] = await Promise.all([readData("fallback-public"), readData("sea-lanes")]);

function waterPath(from, to) {
  return lanes.paths[`${from}-${to}`] || lanes.paths[`${to}-${from}`]?.toReversed();
}

test("all published destinations and individual port calls have an offshore map path", () => {
  const required = new Set();
  function requireLeg(from, to) {
    if (from !== to) required.add(JSON.stringify([from, to]));
  }
  for (const [destination, schedules] of Object.entries(dataset.schedules)) {
    requireLeg(dataset.origin, destination);
    for (const schedule of schedules) {
      for (const leg of schedule.legs) {
        let from = leg.from;
        for (const call of leg.calls || []) {
          requireLeg(from, call.port);
          from = call.port;
        }
        requireLeg(from, leg.to);
      }
    }
  }
  assert.ok(required.size > 0);
  for (const key of required) {
    const [from, to] = JSON.parse(key);
    const path = waterPath(from, to);
    assert.ok(path?.length >= 2, `Missing waterway: ${from} → ${to}`);
    for (const [lat, lng] of path) {
      assert.ok(Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180, key);
    }
  }
});

test("Shanghai to western India passes south of the Malay Peninsula and Sri Lanka", () => {
  const path = waterPath("Shanghai", "NhavaSheva");
  assert.ok(path.some(([lat, lng]) => lat < 2 && lng > 100 && lng < 106), "Singapore Strait");
  assert.ok(path.some(([lat, lng]) => lat < 6 && lng > 77 && lng < 83), "south of Sri Lanka");
});

test("the Hakata to Moji call uses northern Kyushu's Kanmon Strait", () => {
  const path = waterPath("Hakata", "Moji");
  assert.ok(path.some(([lat, lng]) => lat > 33.9 && lng > 130.89 && lng < 130.96), "Kanmon Strait approach");
  assert.ok(path.every(([lat]) => lat > 33.3), "avoid circumnavigating Kyushu for this local call");
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import "../assets/vendor/sitc-booking-ports/sitc-ports-data.js";
import "../assets/vendor/sitc-booking-ports/sitc-ports.js";
import "../assets/admin-schedules.js";

const data = JSON.parse(await readFile(new URL("../data/fallback-public.json", import.meta.url), "utf8"));

test("The published Shanghai sailings pass the same check as a draft in the admin page", () => {
  assert.deepEqual(SitcAdminSchedules.check(data), []);
});

test("Published ports carry SITC's own codes, which the live search and booking ask with", () => {
  const unknown = Object.entries(data.ports).filter(([, port]) => SitcPorts.resolve(port.code).status !== "exact");
  assert.deepEqual(unknown.map(([key, port]) => key + " " + port.code), []);
});

test("A draft with missing or impossible details names each field", () => {
  const draft = structuredClone(data);
  const [sailing] = draft.schedules.Osaka;
  draft.schedules.Osaka = [sailing, { ...structuredClone(sailing), etd: "2026-13-45", eta: "", legs: [] },
    { ...structuredClone(sailing), id: "OTHER", eta: "2026-11-01" }];
  const found = SitcAdminSchedules.check(draft).map(({ destination, index, field }) => `${destination} ${index} ${field}`);
  assert.deepEqual(found, ["Osaka 1 id", "Osaka 1 etd", "Osaka 1 eta", "Osaka 1 legs", "Osaka 2 eta", "Osaka 2 arrive"]);
});

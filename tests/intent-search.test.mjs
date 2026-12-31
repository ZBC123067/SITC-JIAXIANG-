import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { addCalendarDays, resolvePortExpression } from "../assets/intent-search.js";

const ROOT = process.cwd();
const portCoordsJson = JSON.parse(fs.readFileSync(path.join(ROOT, "server/data/port-coordinates.json"), "utf8"));
const PORTS_MAP = portCoordsJson.ports || portCoordsJson;

let ACTIVE_PORTS = new Set();
let SNAPSHOT_PORTS_MAP = PORTS_MAP;
const snapshotPath = path.join(ROOT, "server/.cache/sitc-snapshot.json");
if (fs.existsSync(snapshotPath)) {
  const snap = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
  if (snap.ports && Object.keys(snap.ports).length) SNAPSHOT_PORTS_MAP = snap.ports;
  for (const v of snap.voyages || []) {
    for (const c of v.port_calls || v.ports || []) {
      const code = String(c?.portCode || c?.port_code || "").toUpperCase();
      if (code) ACTIVE_PORTS.add(code);
    }
  }
}

test("P10-R2 Port Resolver: exact verified aliases & codes resolve deterministically against SITC registry", () => {
  assert.equal(resolvePortExpression("Kuching", PORTS_MAP, ACTIVE_PORTS).portCode, "MYKCH");
  assert.equal(resolvePortExpression("KCH", PORTS_MAP, ACTIVE_PORTS).portCode, "MYKCH");
  assert.equal(resolvePortExpression("Pusan", PORTS_MAP, ACTIVE_PORTS).portCode, "KRPUS");
  assert.equal(resolvePortExpression("Busan", PORTS_MAP, ACTIVE_PORTS).portCode, "KRPUS");
  assert.equal(resolvePortExpression("Saigon", PORTS_MAP, ACTIVE_PORTS).portCode, "VNSGN");
  assert.equal(resolvePortExpression("Ho Chi Minh", PORTS_MAP, ACTIVE_PORTS).portCode, "VNSGN");
  assert.equal(resolvePortExpression("SGP", PORTS_MAP, ACTIVE_PORTS).portCode, "SGSIN");
  assert.equal(resolvePortExpression("TYO", PORTS_MAP, ACTIVE_PORTS).portCode, "JPTYO");
  assert.equal(resolvePortExpression("HK", PORTS_MAP, ACTIVE_PORTS).portCode, "HKHKG");
  assert.equal(resolvePortExpression("Shanghai", PORTS_MAP, ACTIVE_PORTS).portCode, "CNSHA");
  assert.equal(resolvePortExpression("上海", PORTS_MAP, ACTIVE_PORTS).portCode, "CNSHA");
  assert.equal(resolvePortExpression("巴生港", PORTS_MAP, ACTIVE_PORTS).portCode, "MYPKG");
  assert.equal(resolvePortExpression("巴生西港", PORTS_MAP, ACTIVE_PORTS).portCode, "MYWSP");

  // CNSHA vs CNSHG: must resolve via UN/LOCODE vs SITC City Alias identity at identical coords even with empty activePortSet
  const shanghaiNoActive = resolvePortExpression("上海", PORTS_MAP, new Set());
  assert.equal(shanghaiNoActive.status, "resolved");
  assert.equal(shanghaiNoActive.portCode, "CNSHA");
});

test("P10-R2.1 Audit A: Multi-terminal / alias collisions require NEEDS_CONFIRMATION identically across 135-port registry and 87-port live snapshot", () => {
  const mustBeAmbiguous = [
    ["Cat Lai", ["VNSGN", "VNCLI"]],
    ["吉莱", ["VNSGN", "VNCLI"]],
    ["天津", ["CNTXG", "CNTSN"]],
    ["Tianjin", ["CNTXG", "CNTSN"]],
    ["曼谷", ["THBKK", "THBMT"]],
    ["Bangkok", ["THBKK", "THBMT"]],
    ["巴淡", ["IDBAT", "IDBTH"]],
    ["Batam", ["IDBAT", "IDBTH"]],
    ["泉州", ["CNQZJ", "CNSHH"]],
    ["马尼拉", ["PHMNS", "PHMNN"]]
  ];
  for (const [label, expectedCodes] of mustBeAmbiguous) {
    for (const [modeName, mapObj] of [["full_135_registry", PORTS_MAP], ["snapshot_87_ports", SNAPSHOT_PORTS_MAP]]) {
      const res = resolvePortExpression(label, mapObj, ACTIVE_PORTS);
      assert.equal(res.status, "ambiguous", `"${label}" on ${modeName} must be ambiguous (never resolved or not_found)`);
      assert.equal(res.portCode, null);
      const gotCodes = res.candidates.map((c) => c.port_code);
      for (const ec of expectedCodes) {
        assert.ok(gotCodes.includes(ec), `"${label}" on ${modeName} must include ${ec}, got ${gotCodes}`);
      }
    }
  }
});

test("P10-R2 Strict Disambiguation & Fuzzy Confirmation: NEVER auto-selects ambiguous terminals, shared suffixes, or typos", () => {
  for (const q of ["巴生", "Port Klang", "PKL", "Klang"]) {
    const res = resolvePortExpression(q, PORTS_MAP, ACTIVE_PORTS);
    assert.equal(res.status, "ambiguous", `"${q}" must remain ambiguous`);
    assert.equal(res.portCode, null);
    const codes = res.candidates.map((c) => c.port_code);
    assert.ok(codes.includes("MYPKG") && codes.includes("MYWSP"), `"${q}" must surface both MYPKG and MYWSP`);
  }

  // NSA only has CNNSA in the verified 135-port registry; TXG collides between CNTXG & TWTXG
  const nsa = resolvePortExpression("NSA", PORTS_MAP, ACTIVE_PORTS);
  assert.equal(nsa.status, "resolved");
  assert.equal(nsa.portCode, "CNNSA");

  const txg = resolvePortExpression("TXG", PORTS_MAP, ACTIVE_PORTS);
  assert.equal(txg.status, "ambiguous");
  assert.ok(txg.candidates.some((c) => c.port_code === "CNTXG"));
  assert.ok(txg.candidates.some((c) => c.port_code === "TWTXG"));

  const batam = resolvePortExpression("巴淡", PORTS_MAP, ACTIVE_PORTS);
  assert.equal(batam.status, "ambiguous");
  assert.ok(batam.candidates.some((c) => c.port_code === "IDBAT"));
  assert.ok(batam.candidates.some((c) => c.port_code === "IDBTH"));

  const typo = resolvePortExpression("Shaghai", PORTS_MAP, ACTIVE_PORTS);
  assert.equal(typo.status, "fuzzy_suggestion");
  assert.equal(typo.portCode, null, "Single-char typo must never auto-resolve");
  assert.ok(typo.candidates.some((c) => c.port_code === "CNSHA"), "Fuzzy suggestion must offer CNSHA");
});

test("counts calendar days across months, years and leap days", () => {
  assert.equal(addCalendarDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addCalendarDays("2026-12-28T10:30:00", 27), "2027-01-24");
  assert.equal(addCalendarDays("2028-03-01", -1), "2028-02-29");
  assert.equal(addCalendarDays("", 7), "");
});

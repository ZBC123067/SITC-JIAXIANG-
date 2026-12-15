import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildVoyageTrack,
  parseOfficialCalendarMs,
  positionAt,
  VOYAGE_POSITION_DISCLAIMER
} from "../assets/voyage-position.js";

const PORTS = {
  MYKCH: { latitude: 1.56, longitude: 110.35, port_name_cn: "古晋" },
  MYBTU: { latitude: 3.26, longitude: 113.06, port_name_cn: "民都鲁" },
  SGSIN: { latitude: 1.26, longitude: 103.82, port_name_cn: "新加坡" },
  CNSHK: { latitude: 22.47, longitude: 113.91, port_name_cn: "蛇口" },
  CNSHA: { latitude: 31.38, longitude: 121.50, port_name_cn: "上海" }
};

test("P10-R3.1 Work Package D: Direct voyage covers all 4 states (not_departed, underway, in_port, arrived) on raw calendar time", () => {
  const directSchedule = {
    origin: "MYKCH",
    destination: "CNSHA",
    etd: "2026-12-20T10:00:00",
    eta: "2026-12-28T08:00:00",
    legs: [
      {
        vessel_name: "SITC DEMO DIRECT",
        voyage_number: "2650N",
        origin: "MYKCH",
        destination: "CNSHA",
        etd: "2026-12-20T10:00:00",
        eta: "2026-12-28T08:00:00",
        port_calls: [
          { portCode: "MYKCH", portNameCn: "古晋", etd: "2026-12-20T10:00:00" },
          { portCode: "CNSHK", portNameCn: "蛇口", eta: "2026-12-24T06:00:00", etd: "2026-12-25T06:00:00" },
          { portCode: "CNSHA", portNameCn: "上海", eta: "2026-12-28T08:00:00" }
        ],
        sea_segments: [
          { points: [[1.56, 110.35], [12.0, 112.0], [22.47, 113.91]] },
          { points: [[22.47, 113.91], [27.0, 121.0], [31.38, 121.50]] }
        ]
      }
    ]
  };

  const track = buildVoyageTrack(directSchedule, PORTS);

  // 1. Not departed (t < ETD) -> parked at MYKCH
  const pBefore = positionAt(track, parseOfficialCalendarMs("2026-12-19T12:00:00"), PORTS);
  assert.equal(pBefore.state, "not_departed");
  assert.equal(pBefore.currentPortCode, "MYKCH");
  assert.equal(pBefore.lat, 1.56);
  assert.equal(pBefore.disclaimer, VOYAGE_POSITION_DISCLAIMER);

  // 2. Underway on hop 1 -> interpolated along P8 polyline
  const pSail1 = positionAt(track, parseOfficialCalendarMs("2026-12-22T08:00:00"), PORTS);
  assert.equal(pSail1.state, "underway");
  assert.equal(pSail1.fromPortCode, "MYKCH");
  assert.equal(pSail1.toPortCode, "CNSHK");
  assert.ok(pSail1.lat > 1.56 && pSail1.lat < 22.47);

  // 3. In port at intermediate stop CNSHK (eta <= t < etd) -> stationary at CNSHK
  const pDwell = positionAt(track, parseOfficialCalendarMs("2026-12-24T18:00:00"), PORTS);
  assert.equal(pDwell.state, "in_port");
  assert.equal(pDwell.currentPortCode, "CNSHK");
  assert.equal(pDwell.lat, 22.47);
  assert.equal(pDwell.lng, 113.91);
  assert.equal(pDwell.isTransshipmentWait, false);

  // 4. Arrived (t >= final ETA) -> parked at CNSHA
  const pAfter = positionAt(track, parseOfficialCalendarMs("2026-12-29T00:00:00"), PORTS);
  assert.equal(pAfter.state, "arrived");
  assert.equal(pAfter.currentPortCode, "CNSHA");
  assert.equal(pAfter.lat, 31.38);
  assert.equal(pAfter.progress, 1);
});

test("P10-R3.1 Work Package D: 1-transfer & 2-transfer voyages track transshipment waits and leg switching accurately", () => {
  const twoTransferSchedule = {
    origin: "MYBTU",
    destination: "CNSHA",
    etd: "2026-12-20T08:00:00",
    eta: "2027-01-04T08:00:00",
    legs: [
      {
        vessel_name: "SITC LEG 1",
        voyage_number: "2601N",
        origin: "MYBTU",
        destination: "SGSIN",
        etd: "2026-12-20T08:00:00",
        eta: "2026-12-23T08:00:00",
        sea_points: [[3.26, 113.06], [2.2, 108.0], [1.26, 103.82]]
      },
      {
        vessel_name: "SITC LEG 2",
        voyage_number: "2602N",
        origin: "SGSIN",
        destination: "CNSHK",
        etd: "2026-12-25T08:00:00",
        eta: "2026-12-29T08:00:00",
        sea_points: [[1.26, 103.82], [12.0, 110.0], [22.47, 113.91]]
      },
      {
        vessel_name: "SITC LEG 3",
        voyage_number: "2603N",
        origin: "CNSHK",
        destination: "CNSHA",
        etd: "2026-12-31T08:00:00",
        eta: "2027-01-04T08:00:00",
        sea_points: [[22.47, 113.91], [27.0, 121.0], [31.38, 121.50]]
      }
    ]
  };

  // Transshipment wait at SGSIN (between leg 1 ETA and leg 2 ETD)
  const waitSg = positionAt(twoTransferSchedule, parseOfficialCalendarMs("2026-12-24T12:00:00"), PORTS);
  assert.equal(waitSg.state, "in_port");
  assert.equal(waitSg.isTransshipmentWait, true);
  assert.equal(waitSg.currentPortCode, "SGSIN");

  // Underway on leg 2
  const leg2Sail = positionAt(twoTransferSchedule, parseOfficialCalendarMs("2026-12-27T08:00:00"), PORTS);
  assert.equal(leg2Sail.state, "underway");
  assert.equal(leg2Sail.legIndex, 1);
  assert.equal(leg2Sail.vesselName, "SITC LEG 2");

  // Underway on leg 3
  const leg3Sail = positionAt(twoTransferSchedule, parseOfficialCalendarMs("2027-01-02T08:00:00"), PORTS);
  assert.equal(leg3Sail.state, "underway");
  assert.equal(leg3Sail.legIndex, 2);
  assert.equal(leg3Sail.vesselName, "SITC LEG 3");
});

test("P10-R3.1 Work Package B2 & E1: quick-ports.json and port-contacts.json schema & East Malaysia English card check", () => {
  const quick = JSON.parse(fs.readFileSync(path.join(process.cwd(), "assets/config/quick-ports.json"), "utf8"));
  assert.ok(Array.isArray(quick.quick_origins) && quick.quick_origins.length >= 4);
  assert.ok(quick.quick_origins.some((p) => p.code === "MYKCH" && p.featured));
  assert.ok(quick.quick_origins.some((p) => p.code === "MYBTU" && p.featured));
  assert.ok(quick.quick_origins.some((p) => p.code === "CNSHA" && p.featured));

  const contacts = JSON.parse(fs.readFileSync(path.join(process.cwd(), "assets/config/port-contacts.json"), "utf8"));
  const eastMy = contacts.groups.find((g) => g.id === "east-malaysia");
  const shanghai = contacts.groups.find((g) => g.id === "shanghai");
  const fallback = contacts.groups.find((g) => g.id === "default");

  assert.equal(eastMy.verified, true);
  assert.equal(shanghai.verified, false);
  assert.equal(fallback.verified, false);
  assert.equal(eastMy.contacts[0].email, "zhongbenchao@sitc.com");
  assert.equal(eastMy.contacts[0].phone, "+6086 351811");
  assert.equal(eastMy.contacts[0].whatsapp, "+6011 5168 4520");
  assert.equal(eastMy.contacts[0].wechat_id, "+86132 1230 2691");
  assert.ok(fs.existsSync(path.join(process.cwd(), "assets/contacts/east-my-card-en.png")));
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { auditedPath, routeMarkers } from "../assets/live-ui.js";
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
  const noPath = structuredClone(directSchedule);
  delete noPath.legs[0].sea_segments;
  const unknown = positionAt(noPath, parseOfficialCalendarMs("2026-12-22T12:00:00"), PORTS);
  assert.equal(unknown.state, "underway");
  assert.equal(unknown.lat, null);
  assert.equal(unknown.lng, null);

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

test("Pacific calls, transfers and markers stay with the audited track across the date line in both directions", () => {
  const pass = { status: "PASS" };
  const leg = { sea_path_status: "ok", sea_land_audit: pass };
  for (const sign of [1, -1]) {
    const ports = {
      A: { latitude: 10, longitude: 170 * sign },
      B: { latitude: 11, longitude: -175 * sign },
      C: { latitude: 12, longitude: -170 * sign },
      D: { latitude: 13, longitude: -160 * sign }
    };
    const first = [[10, 170 * sign], [11, 185 * sign]];
    const second = [[11, -175 * sign], [12, -170 * sign]];
    const last = [[12, -170 * sign], [13, -160 * sign]];
    const row = {
      sea_route_status: "ok", sea_land_audit: pass,
      legs: [
        { ...leg, portCalls: [{ portCode: "A", etd: 1000 }, { portCode: "B", eta: 2000, etd: 3000 },
          { portCode: "C", eta: 4000 }], sea_points: [...first, [12, 190 * sign]],
          sea_segments: [{ points: first }, { points: second }] },
        { ...leg, from: "C", to: "D", etd: 5000, eta: 6000, sea_points: last }
      ]
    };
    const before = structuredClone(row);
    const points = auditedPath(row);
    assert.deepEqual(points.map(point => point[1]), [170, 185, 190, 190, 200].map(value => value * sign));
    const markers = Object.values(ports).map(({ latitude: lat, longitude: lng }) => ({ lat, lng }));
    assert.deepEqual(routeMarkers(markers, points).map(p => p.lng), [170, 185, 190, 200].map(value => value * sign));
    assert.equal(markers.at(-1).lng, -160 * sign);
    const track = buildVoyageTrack(row, ports);
    for (const [time, state, lng] of [[999, "not_departed", 170], [2000, "in_port", 185],
      [3000, "underway", 185], [3500, "underway", 187.5], [4000, "in_port", 190],
      [5000, "underway", 190], [5500, "underway", 195], [6000, "arrived", 200]]) {
      const position = positionAt(track, time);
      assert.equal(position.state, state);
      assert.equal(position.lng, lng * sign);
    }
    assert.equal(positionAt(track, 4500).isTransshipmentWait, true);
    assert.deepEqual(row, before);
    delete row.legs[0].sea_segments;
    assert.equal(positionAt(row, 2500, ports).lng, 185 * sign);
    assert.equal(routeMarkers(markers, []).at(-1).lng, 200 * sign);
    const longRoute = [[0, 170], [0, 250], [0, 330], [0, 370]];
    assert.equal(routeMarkers([{ lat: 0, lng: 10 * sign }], longRoute.map(([lat, lng]) => [lat, lng * sign]))[0].lng, 370 * sign);
    row.legs[1].sea_land_audit = { status: "FAIL" };
    assert.deepEqual(auditedPath(row), []);
    row.legs[1].sea_land_audit = pass;
    row.legs[1].sea_points[0][1] += 0.01;
    assert.deepEqual(auditedPath(row), []);
  }
});

test("P10-R3.1 Work Package B2: quick port configuration covers Shanghai and the East Malaysia origins", () => {
  const quick = JSON.parse(fs.readFileSync(path.join(process.cwd(), "assets/config/quick-ports.json"), "utf8"));
  assert.ok(Array.isArray(quick.quick_origins) && quick.quick_origins.length >= 4);
  assert.ok(quick.quick_origins.some((p) => p.code === "MYKCH" && p.featured));
  assert.ok(quick.quick_origins.some((p) => p.code === "MYBTU" && p.featured));
  assert.ok(quick.quick_origins.some((p) => p.code === "CNSHA" && p.featured));

  assert.ok(quick.quick_origins.some((p) => p.code === "MYBKI" && p.featured));
});

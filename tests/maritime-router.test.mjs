import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { createMaritimeRouter, isOpenOceanCoord, haversineKm, toSeaGeoJson } from "../server/lib/maritime-router.mjs";
import { auditSeaPathAgainstLand } from "../server/lib/land-intersection-audit.mjs";
import { createSitcSyncService } from "../server/lib/sitc-sync.mjs";
import { createAppServer } from "./helpers/live.mjs";
import { auditedPath, routeMarkers } from "../assets/live-ui.js";
import { buildVoyageTrack, positionAt } from "../assets/voyage-position.js";

const COORD_FILE = path.resolve(process.cwd(), "server/data/port-coordinates.json");
const REGISTRY = JSON.parse(fs.readFileSync(COORD_FILE, "utf8")).ports;

function assertSeaPathValidAndSeaOnly(points, fromCode, toCode, maxJumpDeg = 2.0) {
  assert.ok(Array.isArray(points) && points.length >= 2, `${fromCode}->${toCode} must have >= 2 sea points`);
  const start = points[0];
  const end = points[points.length - 1];
  const fromPort = REGISTRY[fromCode];
  const toPort = REGISTRY[toCode];
  assert.ok(Math.abs(start[0] - fromPort.latitude) < 1e-4, `${fromCode} start latitude must match port`);
  assert.ok(Math.abs(end[0] - toPort.latitude) < 1e-4, `${toCode} end latitude must match port`);

  for (let i = 1; i < points.length; i += 1) {
    const dLng = Math.abs(points[i][1] - points[i - 1][1]);
    assert.ok(dLng < maxJumpDeg, `${fromCode}->${toCode} longitude jump too large (${dLng} deg at step ${i})`);
    // Verify interior points beyond 0.4 deg coastal port approach lie strictly on open ocean grid
    const d0 = Math.hypot(points[i][0] - start[0], points[i][1] - start[1]);
    const d1 = Math.hypot(points[i][0] - end[0], points[i][1] - end[1]);
    if (d0 > 0.4 && d1 > 0.4) {
      assert.equal(
        isOpenOceanCoord(points[i][0], points[i][1]),
        true,
        `${fromCode}->${toCode} point [${points[i][0]}, ${points[i][1]}] crossed inland landmass`
      );
    }
  }
}

test("MaritimeRouter computes land-free sea paths for key regional & trans-Pacific routes including close Pearl River Estuary hops", () => {
  const router = createMaritimeRouter();

  // Direct MYKCH -> CNQZH -> CNNSA -> CNSHK
  const directSeq = router.routePortSequence(["MYKCH", "CNQZH", "CNNSA", "CNSHK"], REGISTRY);
  assert.equal(directSeq.sea_route_status, "ok");
  assert.equal(directSeq.sea_segments.length, 3);
  assert.deepEqual(directSeq.sea_segments.map((s) => [s.from_port, s.to_port]), [
    ["MYKCH", "CNQZH"],
    ["CNQZH", "CNNSA"],
    ["CNNSA", "CNSHK"]
  ]);
  for (const seg of directSeq.sea_segments) {
    assertSeaPathValidAndSeaOnly(seg.points, seg.from_port, seg.to_port);
  }
  // Verify Qiongzhou Strait / Hainan south transit avoids Leizhou Peninsula (~20.2-20.7N, 109.7-110.3E)
  const legQzhNsa = directSeq.sea_segments[1].points;
  assert.ok(legQzhNsa.length >= 10, "CNQZH->CNNSA should curve smoothly around coastline");

  // 2-T/S legs: MYKCH -> CNQZH, CNQZH -> VNHPH, VNHPH -> CNSHA
  const hopHphSha = router.routePortPair("VNHPH", "CNSHA", REGISTRY);
  assert.equal(hopHphSha.ok, true);
  assertSeaPathValidAndSeaOnly(hopHphSha.points, "VNHPH", "CNSHA");
  assert.ok(hopHphSha.distance_km > 2000 && hopHphSha.distance_km < 3000, `Expected VNHPH->CNSHA sea distance ~2300km, got ${hopHphSha.distance_km}`);

  // 1-T/S leg: CNNSA -> CNXMN -> JPTYO
  const hopJapan = router.routePortSequence(["CNNSA", "CNXMN", "JPTYO"], REGISTRY);
  assert.equal(hopJapan.sea_route_status, "ok");
  for (const seg of hopJapan.sea_segments) {
    assertSeaPathValidAndSeaOnly(seg.points, seg.from_port, seg.to_port);
  }

  // Trans-Pacific: MYKCH -> USLAX (continuous unwrapped longitudes across anti-meridian)
  const transPac = router.routePortPair("MYKCH", "USLAX", REGISTRY);
  assert.equal(transPac.ok, true);
  assertSeaPathValidAndSeaOnly(transPac.points, "MYKCH", "USLAX");
  assert.ok(transPac.points[transPac.points.length - 1][1] > 180, "USLAX longitude should unwrap cleanly east of 180° for Pacific routing");
  assert.ok(transPac.distance_km > 12500 && transPac.distance_km < 16000, `Expected MYKCH->USLAX trans-Pacific km, got ${transPac.distance_km}`);

  for (const [from, to] of [["MYKCH", "USLAX"], ["USLAX", "MYKCH"]]) {
    const row = router.enrichSchedule({ legs: [{ from, to, etd: "2027-01-01", eta: "2027-01-14" }] }, REGISTRY);
    const points = auditedPath(row);
    assert.ok(points.length > 1);
    const markers = routeMarkers([from, to].map(code => ({
      lat: REGISTRY[code].latitude, lng: REGISTRY[code].longitude
    })), points);
    const track = buildVoyageTrack(row, REGISTRY);
    for (const [time, index] of [[track.startMs - 1, 0], [track.endMs - 1, -1], [track.endMs, -1]]) {
      const point = points.at(index);
      const position = positionAt(track, time);
      assert.ok(Math.abs(position.lng - point[1]) < 1e-5);
      assert.ok(Math.abs(markers.at(index).lng - point[1]) < 1e-5);
    }
  }
});

test("MaritimeRouter rejects inland coordinates, unverified ports, and overland great-circle fallbacks without straight-line fallback", () => {
  const router = createMaritimeRouter();

  // 1. Inland coordinate far from coast (Chengdu)
  const inlandRes = router.routePortPair(
    { portCode: "CNCTU", latitude: 30.65, longitude: 104.06, coordinate_verified: true },
    "CNSHA",
    REGISTRY
  );
  assert.equal(inlandRes.ok, false);
  assert.ok(inlandRes.reason.includes("PORT_OUTSIDE_MARITIME_GRID"));
  assert.deepEqual(inlandRes.points, []);

  // 2. Missing unverified port
  const missingRes = router.routePortSequence(["MYKCH", "UNKNOWN99"], REGISTRY);
  assert.equal(missingRes.sea_route_status, "unavailable");
  assert.ok(missingRes.sea_route_reason.includes("MISSING_VERIFIED_COORD"));
  assert.deepEqual(missingRes.sea_points, []);

  // 3. Guard against underlying solver returning an overland straight chord across mainland China
  const hostileRouter = createMaritimeRouter({
    oceanPathFinder: () => [
      [106.688, 20.865], // VNHPH
      [114.0, 26.5],     // Deep inland Jiangxi!
      [121.66, 31.345]   // CNSHA
    ]
  });
  const blocked = hostileRouter.routePortPair("VNHPH", "CNSHA", REGISTRY);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, "MARITIME_PATH_CROSSES_LAND");
  assert.deepEqual(blocked.points, []);
});

test("HTTP /api/sitc/live/schedules attaches itemNo-ordered multi-leg sea geometry and keeps /api/sitc/live/maritime-route endpoint functional", async () => {
  const router = createMaritimeRouter();
  const sampleVoyages = [
    {
      voyage_id: "V1|101N",
      vessel_key: "SITC A",
      vessel_code: "STHA",
      vessel_name: "SITC A",
      voyage_number: "101N",
      carrier_name: "SITC",
      port_calls: [
        { itemNo: 2, portCode: "MYKCH", portName: "KUCHING", eta: "2026-12-21T10:00:00", etd: "2026-12-21T16:00:00" },
        { itemNo: 4, portCode: "CNQZH", portName: "QINZHOU", eta: "2026-12-27T06:00:00", etd: "2026-12-27T18:00:00" }
      ]
    },
    {
      voyage_id: "V2|202N",
      vessel_key: "DONG HO",
      vessel_code: "DODU",
      vessel_name: "DONG HO",
      voyage_number: "202N",
      carrier_name: "SITC",
      port_calls: [
        { itemNo: 1, portCode: "CNQZH", portName: "QINZHOU", eta: "2026-12-28T06:00:00", etd: "2026-12-28T16:00:00" },
        { itemNo: 2, portCode: "VNHPH", portName: "HAIPHONG", eta: "2026-12-29T08:00:00", etd: "2026-12-29T18:00:00" }
      ]
    },
    {
      voyage_id: "V3|303N",
      vessel_key: "SITC MINHE",
      vessel_code: "STMH",
      vessel_name: "SITC MINHE",
      voyage_number: "303N",
      carrier_name: "SITC",
      port_calls: [
        { itemNo: 1, portCode: "VNHPH", portName: "HAIPHONG", eta: "2026-12-30T10:00:00", etd: "2026-12-30T20:00:00" },
        { itemNo: 2, portCode: "CNSHA", portName: "SHANGHAI", eta: "2027-01-03T12:00:00", etd: "2027-01-04T02:00:00" }
      ]
    }
  ];

  const syncMock = createSitcSyncService({ client: { isConfigured: () => false } });
  syncMock.getNetworkSnapshot = async () => ({
    snapshot: {
      fetched_at: "2026-12-12T00:00:00Z",
      window: { from: "2026-12-01", to: "2027-02-01" },
      ports: REGISTRY,
      vessels: [],
      voyages: sampleVoyages
    },
    meta: { data_status: "fresh", is_stale: false, fetched_at: "2026-12-12T00:00:00Z" }
  });

  const { server } = createAppServer({ syncService: syncMock, maritimeRouter: router });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(`${base}/api/sitc/live/schedules?origin=MYKCH&destination=CNSHA&dateFrom=2026-12-20&dateTo=2027-01-10`).then((r) => r.json());
    assert.equal(res.auto_tier, "transshipment2");
    assert.equal(res.transshipment2.length, 1);
    const opt = res.transshipment2[0];
    assert.equal(opt.sea_route_status, "ok");
    assert.equal(opt.legs.length, 3);
    assert.ok(opt.sea_total_distance_km > 3500);
    // Leg 3 (VNHPH -> CNSHA) endpoint ends cleanly on CNSHA port coordinate
    const leg3Pts = opt.legs[2].sea_points;
    assert.ok(haversineKm(leg3Pts[leg3Pts.length - 1][0], leg3Pts[leg3Pts.length - 1][1], REGISTRY.CNSHA.latitude, REGISTRY.CNSHA.longitude) < 0.1);

    const mrRes = await fetch(`${base}/api/sitc/live/maritime-route?origin=MYKCH&destination=USLAX`).then((r) => r.json());
    assert.equal(mrRes.ok, true);
    assert.equal(mrRes.sea_route_status, "ok");
    assert.ok(mrRes.sea_distance_km > 12500);
    assert.ok(mrRes.sea_geojson && mrRes.sea_geojson.geometry);
    assert.ok(mrRes.sea_land_audit && (mrRes.sea_land_audit.status === "PASS" || mrRes.sea_land_audit.status === "WARNING"));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Independent Natural Earth 1:10m land audit distinguishes terminals, canals, coastal warnings, inland failures, and antimeridian GeoJSON splits", () => {
  const router = createMaritimeRouter();

  // 1. Terminal harbor approach (< 12km) should not be misclassified as inland failure
  const sgToKch = router.routePortPair("SGSIN", "MYKCH", REGISTRY);
  assert.equal(sgToKch.ok, true);
  assert.ok(sgToKch.land_audit);
  assert.notEqual(sgToKch.land_audit.status, "FAIL");

  // 2. Canal corridor (Suez / Panama) emits explicit WARNING instead of blind PASS
  const suez = router.routePortPair(
    { portCode: "SAJED", latitude: 21.485, longitude: 39.15, coordinate_verified: true },
    { portCode: "GRPIR", latitude: 37.94, longitude: 23.63, coordinate_verified: true }
  );
  assert.equal(suez.ok, true);
  assert.equal(suez.land_audit?.status, "WARNING");
  assert.ok(suez.land_audit.warnings.some((w) => w.includes("CANAL_CORRIDOR_NE_LAND")));

  const panama = router.routePortPair(
    "USLAX",
    { portCode: "USMIA", latitude: 25.77, longitude: -80.16, coordinate_verified: true },
    REGISTRY
  );
  assert.equal(panama.ok, true);
  assert.equal(panama.land_audit?.status, "WARNING");
  assert.ok(panama.land_audit.warnings.some((w) => w.includes("Panama Canal")));

  // 3. Direct Natural Earth audit rejects deep inland crossing & router never bypasses protection
  const deepInlandAudit = auditSeaPathAgainstLand([
    [31.345, 121.66], // CNSHA
    [30.65, 104.06],  // Chengdu (deep inland!)
    [22.48, 113.9]    // CNSHK
  ]);
  assert.equal(deepInlandAudit.status, "FAIL");
  assert.equal(deepInlandAudit.reason, "INDEPENDENT_LAND_INTERSECTION_FAIL");
  assert.ok(deepInlandAudit.interior_fail_hits > 50);

  // Even with a permissive grid check bypassed via mocked coastal hops, NE audit blocks true land cuts
  const neProtectedRouter = createMaritimeRouter({
    oceanPathFinder: () => [
      [121.66, 31.345],
      [115.0, 30.0],
      [113.9, 22.48]
    ]
  });
  const neBlocked = neProtectedRouter.routePortPair("CNSHA", "CNSHK", REGISTRY);
  assert.equal(neBlocked.ok, false);
  assert.deepEqual(neBlocked.points, []);

  // 4. Trans-Pacific JPTYO -> USLAX splits cleanly into valid RFC 7946 GeoJSON across +/-180 deg
  const jpToLax = router.routePortPair("JPTYO", "USLAX", REGISTRY);
  assert.equal(jpToLax.ok, true);
  const geo = toSeaGeoJson(jpToLax.points);
  assert.equal(geo.geometry.type, "MultiLineString");
  assert.equal(geo.properties.antimeridian_split, true);
  for (const part of geo.geometry.coordinates) {
    assert.ok(part.length >= 2);
    for (let i = 0; i < part.length; i += 1) {
      const [lng, lat] = part[i];
      assert.ok(lng >= -180 && lng <= 180, `GeoJSON lng out of [-180,180]: ${lng}`);
      assert.ok(lat >= -90 && lat <= 90, `GeoJSON lat out of [-90,90]: ${lat}`);
      if (i > 0) {
        assert.ok(Math.abs(lng - part[i - 1][0]) < 3, `Cross-world jump detected in GeoJSON segment: ${part[i - 1][0]} -> ${lng}`);
      }
    }
  }

  // 5. All 4 deep inland river ports remain strictly blocked at 65km coastal threshold
  for (const riverPort of ["IDPLM", "KHPPH", "CNZJG", "CNNKG"]) {
    const blockedRiver = router.routePortPair(riverPort, "CNSHA", REGISTRY);
    assert.equal(blockedRiver.ok, false);
    assert.ok(blockedRiver.reason.includes("PORT_OUTSIDE_MARITIME_GRID"));
  }
});

test("Turkish Straits TSS (Marmara <-> Bosphorus <-> Black Sea & Aegean <-> Dardanelles) routes cleanly forward/reverse while blocking nearby inland land crossings", () => {
  const router = createMaritimeRouter();
  const pt = (portCode, latitude, longitude) => ({ portCode, latitude, longitude, coordinate_verified: true });

  const marmara = pt("MARMARA", 40.9, 28.85);
  const constanta = pt("ROCND", 44.17, 28.66);
  const piraeus = pt("GRPIR", 37.94, 23.63);
  const izmit = pt("TRIZT", 40.76, 29.92);

  // 1. Forward & reverse Marmara <-> Black Sea via Bosphorus (independent NE 1:10m PASS, 0 land hits)
  const mbFwd = router.routePortPair(marmara, constanta);
  assert.equal(mbFwd.ok, true);
  assert.equal(mbFwd.land_audit?.status, "PASS");
  assert.equal(mbFwd.land_audit?.max_depth_km, 0);
  assert.ok(mbFwd.points.some(([lat, lng]) => lat > 41.05 && lat < 41.20 && lng > 29.02 && lng < 29.10), "Route must pass real Bosphorus channel, not lon=28.925 mainland");

  const mbRev = router.routePortPair(constanta, marmara);
  assert.equal(mbRev.ok, true);
  assert.equal(mbRev.land_audit?.status, "PASS");
  assert.equal(mbRev.land_audit?.max_depth_km, 0);

  // 2. Continuous Aegean -> Dardanelles -> Marmara -> Bosphorus -> Black Sea (forward & reverse)
  const gbFwd = router.routePortPair(piraeus, constanta);
  assert.equal(gbFwd.ok, true);
  assert.notEqual(gbFwd.land_audit?.status, "FAIL");
  assert.ok(gbFwd.points.some(([lat, lng]) => lat > 40.4 && lat < 40.9 && lng > 27.2 && lng < 28.9), "Must transit Sea of Marmara continuously");

  const gbRev = router.routePortPair(constanta, piraeus);
  assert.equal(gbRev.ok, true);
  assert.notEqual(gbRev.land_audit?.status, "FAIL");

  // 3. Aegean -> Marmara via Dardanelles
  const giFwd = router.routePortPair(piraeus, izmit);
  assert.equal(giFwd.ok, true);
  assert.notEqual(giFwd.land_audit?.status, "FAIL");

  // 4. Negative tests near Turkish landmass: >65km inland (Ankara / Edirne) & coastal inland mountain chord (Bolu)
  const ankara = router.routePortPair(pt("TRANK", 39.93, 32.86), constanta);
  assert.equal(ankara.ok, false);
  assert.ok(ankara.reason.includes("PORT_OUTSIDE_MARITIME_GRID"));

  const edirne = router.routePortPair(pt("TREDN", 41.67, 26.56), marmara);
  assert.equal(edirne.ok, false);
  assert.ok(edirne.reason.includes("PORT_OUTSIDE_MARITIME_GRID"));

  const boluInland = router.routePortPair(pt("TRBOL", 40.73, 31.61), constanta);
  assert.equal(boluInland.ok, false);
  assert.equal(boluInland.reason, "INDEPENDENT_LAND_INTERSECTION_FAIL");
  assert.deepEqual(boluInland.points, []);
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildOfficialTrackingTimeline,
  isValidBlNumber,
  parseBatchBlInput,
  TRACKING_STEPS
} from "../assets/tracking-status.js";
import { createTrackingService } from "../server/lib/tracking/tracking-service.mjs";
import {
  buildTrackingExportFilename,
  buildTrackingXlsxBuffer,
  sanitizeSpreadsheetText
} from "../server/lib/tracking/xlsx-tracking-export.mjs";
import { buildScheduleExportFilename, buildScheduleXlsxBuffer } from "../server/lib/xlsx-schedule-export.mjs";
import { parseXlsxBuffer } from "../server/lib/intake/xlsx-safe-reader.mjs";
import { createAppServer } from "./helpers/live.mjs";

const FIXTURES = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "tests/fixtures/tracking-redacted.json"), "utf8")
).fixtures;

test("P10-R3.1 Work Package H: Loose B/L validation (8-30 alphanumeric), deduplication, and 8-step honest timeline", () => {
  // Loose validation: accepts arbitrary 8-30 alphanumeric codes, not hardcoded to SIT*
  assert.equal(isValidBlNumber("TESTBL00000001"), true);
  assert.equal(isValidBlNumber("AB123456"), true);
  assert.equal(isValidBlNumber("COSU12345678901234567890"), true);
  assert.equal(isValidBlNumber("SHORT7"), false);
  assert.equal(isValidBlNumber("BAD;DROP TABLE"), false);
  assert.equal(isValidBlNumber("BAD_UNDER_123"), false);

  const parsed = parseBatchBlInput("testbl00000001, TESTBL00000002\nTESTBL00000001\tBAD!@#  NOTFOUND000001");
  assert.deepEqual(parsed.valid, ["TESTBL00000001", "TESTBL00000002", "NOTFOUND000001"]);
  assert.equal(parsed.duplicateCount, 1);
  assert.deepEqual(parsed.invalid, ["BAD!@#"]);

  // Edge case 1: movementStage=8 in upstream, but only OP/OC/VL + Leg 1 ATD occurred -> MUST NOT light up berthed/discharged/pickup/return
  const f1 = FIXTURES.TESTBL00000001;
  const t1 = buildOfficialTrackingTimeline({
    sailing: f1.sailing,
    containers: f1.containers,
    events: f1.events,
    finalPortName: f1.finalNameEn,
    finalPortCode: f1.final
  });
  assert.equal(t1.steps.length, 8);
  assert.equal(TRACKING_STEPS.length, 8);
  assert.equal(t1.currentStepKey, "departed");
  assert.equal(t1.currentStepLabel, "开船");
  assert.equal(t1.steps.find((s) => s.key === "berthed").completed, false);
  assert.equal(t1.steps.find((s) => s.key === "discharged").completed, false);
  assert.equal(t1.steps.find((s) => s.key === "empty_return").completed, false);

  // Edge case 2: Completed direct shipment -> empty_return completed & current, DO never inferred if not returned!
  const f2 = FIXTURES.TESTBL00000002;
  const t2 = buildOfficialTrackingTimeline({
    sailing: f2.sailing,
    containers: f2.containers,
    events: f2.events,
    finalPortName: f2.finalNameEn,
    finalPortCode: f2.final
  });
  assert.equal(t2.currentStepKey, "empty_return");
  assert.equal(t2.steps.find((s) => s.key === "do_exchange").completed, false, "Must never infer D/O when not returned");
  assert.equal(t2.steps.find((s) => s.key === "pickup").completed, true);

  // Edge case 3: Transshipment discharge at Nansha MUST NOT mark final destination Osaka discharged, and unknown ZZ status kept verbatim
  const f3 = FIXTURES.TESTBL00000003;
  const t3 = buildOfficialTrackingTimeline({
    sailing: f3.sailing,
    containers: f3.containers,
    events: f3.events,
    finalPortName: f3.finalNameEn,
    finalPortCode: f3.final
  });
  assert.equal(t3.steps.find((s) => s.key === "discharged").completed, false);
  assert.ok(t3.unknownStatuses.some((u) => u.includes("海关查验暂扣")));
});

test("Tracking keeps loading and arrival visible without assuming departure or berthing", () => {
  const load = { movementCode: "VL", movementName: "重箱装船", portName: "Origin", eventDate: "2026-12-11 09:00" };
  const ata = "2026-12-15 06:00";
  const sailing = [{ podName: "Destination", ata }];
  const timeline = buildOfficialTrackingTimeline({ sailing, events: [load] });
  assert.equal(timeline.completedCount, 0);
  assert.equal(timeline.currentStepKey, null);
  assert.ok(timeline.extraStatuses.some(entry => entry.code === "VL" && entry.raw === load && entry.text.includes(load.eventDate)));
  assert.ok(timeline.extraStatuses.some(entry => entry.code === "ATA" && entry.text.includes(ata)));
  for (const box of [{ status: "重箱装船" }, { status: "-", statusEn: "Loaded Onto Vessel" }]) {
    const summary = buildOfficialTrackingTimeline({ containers: [{ ...box, currentPort: "Origin" }] });
    assert.equal(summary.completedCount, 0);
    assert.ok(summary.extraStatuses.some(entry => entry.text.includes(box.statusEn || box.status)));
  }
  const atd = "2026-12-11 12:00", atb = "2026-12-15 08:00";
  const confirmed = buildOfficialTrackingTimeline({ sailing: [{ ...sailing[0], atd, atb }], events: [load] });
  assert.equal(confirmed.steps.find(step => step.key === "departed").time, atd);
  assert.equal(confirmed.steps.find(step => step.key === "berthed").time, atb);
  assert.equal(confirmed.currentStepKey, "berthed");
});

test("Tracking waits for final-port evidence even when a hub discharge is the latest event", () => {
  const sailing = [{ pod: "CNNSA", podName: "Nansha" }, { pod: "CNSHA", podName: "上海", podNameEn: "Shanghai" }];
  const unloading = { movementCode: "IC", movementName: "重箱卸船", eventDate: "2026-12-10 05:00" };
  for (const portName of ["Nansha", "South Shanghai", ""]) {
    const event = { ...unloading, portName };
    const timeline = buildOfficialTrackingTimeline({
      sailing, events: [event], containers: [{ status: "重箱卸船", currentPort: portName }]
    });
    assert.equal(timeline.steps.find(step => step.key === "discharged").completed, false);
    assert.ok(timeline.extraStatuses.some(entry => entry.raw === event && entry.text.includes(event.eventDate)));
  }
  for (const location of [{ portCode: "CNSHA" }, { portNameCn: "上海" }, { portName: "Shanghai, China" }]) {
    const final = { ...unloading, ...location, eventDate: "2026-12-15 09:00" };
    const timeline = buildOfficialTrackingTimeline({ sailing, events: [{ ...unloading, portCode: "CNNSA" }, final] });
    assert.equal(timeline.currentStepKey, "discharged");
    assert.equal(timeline.steps.find(step => step.key === "discharged").time, final.eventDate);
  }
  const summary = buildOfficialTrackingTimeline({ sailing, containers: [{ statusEn: "Discharged From Vessel", currentPort: "CNSHA" }] });
  assert.equal(summary.currentStepKey, "discharged");
});

test("P10-R3.1 Work Package H: Batch queue isolates found/not_found/error, retries once on error, caches 5min, and caps at 100", async () => {
  const callCounts = new Map();
  let flakyFirst = true;

  const mockEbus = {
    async trackBillOfLading(blNo) {
      callCounts.set(blNo, (callCounts.get(blNo) || 0) + 1);
      if (FIXTURES[blNo]) return { ...FIXTURES[blNo], events: [] };
      if (blNo === "NOTFOUND000001") {
        return { ok: true, found: false, blNo, fetched_at: "2026-12-15T01:05:00.000Z" };
      }
      if (blNo === "FLAKYBL0000001") {
        if (flakyFirst) {
          flakyFirst = false;
          const err = new Error("HTTP 429");
          err.status = 429;
          err.code = "EBUS_429";
          throw err;
        }
        return { ...FIXTURES.TESTBL00000002, blNo, events: [] };
      }
      if (blNo === "ALWAYSERR00001") {
        const err = new Error("Upstream 502");
        err.status = 502;
        throw err;
      }
      return { ok: true, found: false, blNo };
    },
    async getContainerDetailForBl(blNo) {
      return FIXTURES[blNo]?.events || [];
    }
  };

  const svc = createTrackingService({
    ebusinessClient: mockEbus,
    maxBatchSize: 100,
    concurrency: 2,
    minSpacingMs: 0,
    retryDelayMs: 5,
    cacheTtlMs: 300_000
  });

  // 1. Batch with found, not_found, flaky (recovers on retry), and always-error
  const progressEvents = [];
  const res = await svc.queryTracking({
    blNumbers: ["TESTBL00000001", "NOTFOUND000001", "FLAKYBL0000001", "ALWAYSERR00001"],
    onProgress: (ev) => progressEvents.push(ev)
  });

  assert.equal(res.total, 4);
  assert.equal(progressEvents.length, 4);
  assert.equal(res.found_count, 2);
  assert.equal(res.not_found_count, 1);
  assert.equal(res.error_count, 1);
  assert.equal(callCounts.get("FLAKYBL0000001"), 2, "Flaky item should auto-retry once and succeed");
  assert.equal(callCounts.get("ALWAYSERR00001"), 2, "Permanent error should retry once then report error (NOT not_found)");
  const errItem = res.items.find((x) => x.blNo === "ALWAYSERR00001");
  assert.equal(errItem.status, "error");
  assert.ok(!errItem.error.includes("502"), "Friendly error must not leak raw HTTP stack/codes");

  // 2. Second query hits 5-minute in-memory cache (0 new upstream calls for cached items)
  const res2 = await svc.queryTracking({ blNumbers: ["TESTBL00000001", "NOTFOUND000001"] });
  assert.equal(res2.upstream_requests, 0);
  assert.equal(res2.cache_hits, 2);
  assert.equal(res2.items[0].cached, true);

  // 3. Batch size > 100 rejected cleanly
  const over100 = Array.from({ length: 101 }, (_, i) => `BLNUMBER${String(i).padStart(6, "0")}`);
  await assert.rejects(
    () => svc.queryTracking({ blNumbers: over100 }),
    (err) => err.code === "BATCH_LIMIT_EXCEEDED" && err.statusCode === 400
  );
});

test("P10-R3.1 Work Package H4: Genuine 3-sheet .xlsx export matches TRACKING LIST - TGL 13-col multi-leg format and neutralizes formula injection", async () => {
  const filename = buildTrackingExportFilename(new Date("2026-12-15T09:30:00+08:00"));
  assert.equal(filename, "TRACKING_LIST_SITC_15.12.2026_0930.xlsx");

  assert.equal(sanitizeSpreadsheetText("=SUM(A1:A2)"), "'=SUM(A1:A2)");
  assert.equal(sanitizeSpreadsheetText("+1234"), "'+1234");
  assert.equal(sanitizeSpreadsheetText("-2+3"), "'-2+3");
  assert.equal(sanitizeSpreadsheetText("@cmd"), "'@cmd");
  assert.equal(sanitizeSpreadsheetText("-"), "-");

  const sampleItems = [
    {
      blNo: "TESTBL00000001",
      status: "found",
      sourceLabel: "SITC 官方",
      queriedAt: "2026-12-15 09:30",
      routeLabel: "民都鲁 → 仁川",
      vesselVoyage: "SITC CHANGMING 2623N",
      etdAtd: "ATD 2026-12-11 10:15",
      etaAta: "ETA 2026-12-27 07:00",
      containerCount: 2,
      currentStepLabel: "开船",
      sailing: [
        {
          vessel: "SITC CHANGMING",
          voyage: "2623N",
          pol: "MYBTU",
          polName: "民都鲁",
          polNameEn: "BINTULU",
          etd: "2026-12-11 08:00",
          atd: "2026-12-11 10:15",
          pod: "VNSGN",
          podName: "胡志明市",
          podNameEn: "HO CHI MINH",
          eta: "2026-12-15 07:00",
          ata: "2026-12-15 06:30",
          etb: "2026-12-15 07:30"
        },
        {
          vessel: "SITC SHANDONG",
          voyage: "2627N",
          pol: "VNSGN",
          polName: "胡志明市",
          polNameEn: "HO CHI MINH",
          etd: "2026-12-19 16:00",
          pod: "KRINC",
          podName: "仁川",
          podNameEn: "INCHEON",
          eta: "2026-12-27 07:00",
          etb: "2026-12-27 08:00"
        }
      ],
      containers: [
        {
          seq: 1,
          containerNo: "REDACT00001",
          sealNo: "000123456",
          voyage: "2623N",
          type: "20GP",
          qty: "1",
          measurement: "28.5",
          grossWeight: "21500",
          statusWithLocation: "=HYPERLINK(\"http://evil\")"
        },
        {
          seq: 2,
          containerNo: "REDACT00002",
          sealNo: "SEAL000002",
          voyage: "2623N",
          type: "20GP",
          qty: "1",
          measurement: "28.5",
          grossWeight: "21480",
          statusWithLocation: "Bintulu - Loaded Onto Vessel"
        }
      ]
    },
    {
      blNo: "NOTFOUND000001",
      status: "not_found",
      sourceLabel: "SITC 官方",
      queriedAt: "2026-12-15 09:30",
      routeLabel: "-",
      vesselVoyage: "-",
      etdAtd: "-",
      etaAta: "-",
      containerCount: 0,
      currentStepLabel: "未找到",
      error: "官方未查到该提单号，请核对提单号是否输入正确",
      containers: []
    }
  ];

  const xlsxBuf = buildTrackingXlsxBuffer(sampleItems);
  assert.equal(xlsxBuf[0], 0x50);
  assert.equal(xlsxBuf[1], 0x4b);

  const parsed = parseXlsxBuffer(xlsxBuf);
  assert.equal(parsed.tables.length, 3);
  assert.deepEqual(
    parsed.tables.map((t) => t.sheetName),
    ["Tracking List", "集装箱明细", "未查到或失败"]
  );

  // Sheet 1: Tracking List (13 columns, 1 row per leg, B/L & Vol blank on 2nd leg)
  const s1 = parsed.tables[0].rows;
  assert.equal(s1[0].length, 13);
  assert.equal(s1[0][0], "B/L No");
  assert.equal(s1[0][1], "Vol (Unit)");
  assert.equal(s1[0][2], "VesselLeg");
  assert.equal(s1.length, 4); // header + 2 legs for TESTBL + 1 row for NOTFOUND
  assert.equal(s1[1][0], "TESTBL00000001");
  assert.equal(s1[1][1], "2X20'GP");
  assert.equal(s1[1][2], "1st");
  assert.equal(s1[1][3], "SITC CHANGMING");
  assert.equal(s1[1][6], "2026-12-11");
  assert.equal(s1[2][0], ""); // 2nd leg groups visually under 1st leg
  assert.equal(s1[2][1], "");
  assert.equal(s1[2][2], "2nd");
  assert.equal(s1[2][3], "SITC SHANDONG");
  assert.equal(s1[3][0], "NOTFOUND000001");
  assert.ok(s1[3][12].includes("未找到"));

  // Sheet 2: 集装箱明细 (leading-zero seal preserved as text, formula neutralized)
  const s2 = parsed.tables[1].rows;
  assert.equal(s2.length, 3);
  assert.equal(s2[1][0], "TESTBL00000001");
  assert.equal(s2[1][2], "REDACT00001");
  assert.equal(s2[1][3], "000123456");
  assert.equal(s2[1][9], "'=HYPERLINK(\"http://evil\")");

  // Sheet 3: 未查到或失败
  const s3 = parsed.tables[2].rows;
  assert.equal(s3.length, 2);
  assert.equal(s3[1][0], "NOTFOUND000001");
  assert.equal(s3[1][1], "未找到");
});

test("P10-R3.2 Customer Schedule .xlsx Exporter matches samsung Direct/1-TS/2-TS grouped template", async () => {
  const fname = buildScheduleExportFilename("MYKCH", "CNSHA", new Date("2026-12-15T12:00:00+08:00"));
  assert.equal(fname, "SITC_Schedule_MYKCH_CNSHA_20261215.xlsx");

  const buf = buildScheduleXlsxBuffer({
    originCode: "MYKCH",
    destinationCode: "CNSHA",
    dateFrom: "2026-12-15",
    dateTo: "2026-12-29",
    portsMap: {
      MYKCH: { port_name: "Kuching" },
      VNSGN: { port_name: "Ho Chi Minh" },
      CNSHA: { port_name: "Shanghai" }
    },
    schedules: [
      {
        origin: "MYKCH",
        destination: "CNSHA",
        transfers: 1,
        transshipment_ports: ["VNSGN"],
        days: 12,
        total_wait_hours: 48,
        etd: "2026-12-24T14:00:00",
        eta: "2027-01-05T08:00:00",
        legs: [
          {
            vessel: "SITC HAKATA",
            voyage: "2633N",
            from: "MYKCH",
            to: "VNSGN",
            depart: "2026-12-24T14:00:00",
            arrive: "2026-12-26T08:00:00",
            portCalls: [{ portCode: "MYKCH", eta: "2026-12-22T10:00:00", etd: "2026-12-24T14:00:00" }]
          },
          {
            vessel: "SITC MACAO",
            voyage: "2701N",
            from: "VNSGN",
            to: "CNSHA",
            depart: "2026-12-28T16:00:00",
            arrive: "2027-01-05T08:00:00"
          }
        ]
      }
    ]
  });

  const parsed = parseXlsxBuffer(buf);
  assert.deepEqual(parsed.tables.map((t) => t.sheetName), ["Schedule", "Full Details"]);
  const rows = parsed.tables[0].rows;
  const routeBanner = rows.find((r) => String(r[0]).includes("KUCHING - SHANGHAI T/S HO CHI MINH"));
  assert.ok(routeBanner, "Should emit Samsung-style route banner");
  const headerRow = rows.find((r) => r[0] === "Vessel" && r[6] === "Mother Vessel");
  assert.ok(headerRow, "Should emit Samsung-style 1-T/S headers with Mother Vessel and T/S Time");
  assert.equal(headerRow[2], "ETA KCH");
  assert.equal(headerRow[3], "ETD KCH");
  assert.equal(headerRow[4], "ETA HCM");
  assert.equal(headerRow[8], "T/S Time");
  const dataRow = rows.find((r) => r[0] === "SITC HAKATA 2633N");
  assert.ok(dataRow);
  assert.equal(dataRow[2], "2026-12-22");
  assert.equal(dataRow[3], "2026-12-24");
  assert.equal(dataRow[6], "SITC MACAO 2701N");
  assert.equal(dataRow[8], "12");
});

test("P10-R3.1 Work Package H5: HTTP /api/tracking/query (NDJSON stream), /api/export/tracking-xlsx, and privacy logs", async () => {
  const logs = [];
  const mockEbus = {
    async trackBillOfLading(blNo) {
      if (FIXTURES[blNo]) return { ...FIXTURES[blNo], events: [] };
      return { ok: true, found: false, blNo, fetched_at: "2026-12-15T01:05:00.000Z" };
    },
    async getContainerDetailForBl(blNo) {
      return FIXTURES[blNo]?.events || [];
    }
  };
  const trackingSvc = createTrackingService({
    ebusinessClient: mockEbus,
    minSpacingMs: 0,
    retryDelayMs: 5
  });
  const { server } = createAppServer({
    ebusinessClient: mockEbus,
    trackingService: trackingSvc,
    logSink: (e) => logs.push(e)
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // NDJSON streaming query
    const res = await fetch(`${baseUrl}/api/tracking/query`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
      body: JSON.stringify({ blNumbers: ["TESTBL00000001", "NOTFOUND000001"], stream: true })
    });
    assert.equal(res.status, 200);
    const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
    const itemEvents = lines.filter((l) => l.type === "item");
    const doneEvent = lines.find((l) => l.type === "done");
    assert.equal(itemEvents.length, 2);
    assert.equal(doneEvent.summary.found_count, 1);
    assert.equal(doneEvent.summary.not_found_count, 1);

    // Ensure logs NEVER record any B/L number
    const serializedLogs = JSON.stringify(logs);
    assert.ok(!serializedLogs.includes("TESTBL00000001"));
    assert.ok(!serializedLogs.includes("NOTFOUND000001"));

    // Export .xlsx over HTTP
    const expRes = await fetch(`${baseUrl}/api/export/tracking-xlsx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: doneEvent.summary.items })
    });
    assert.equal(expRes.status, 200);
    assert.ok(expRes.headers.get("content-type").includes("spreadsheetml.sheet"));
    const expBuf = Buffer.from(await expRes.arrayBuffer());
    const parsed = parseXlsxBuffer(expBuf);
    assert.equal(parsed.tables.length, 3);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("P10-R3.1 Work Package H1: Frontend files NEVER reference fixture B/L numbers or container numbers", () => {
  const forbiddenTokens = [
    ...Object.keys(FIXTURES),
    ...Object.values(FIXTURES).flatMap((f) => (f.containers || []).map((c) => c.no)).filter(Boolean)
  ];

  const scanTargets = [
    path.join(process.cwd(), "index.html"),
    path.join(process.cwd(), "assets"),
    path.join(process.cwd(), "data")
  ];

  const files = [];
  function walk(target) {
    if (!fs.existsSync(target)) return;
    const stat = fs.statSync(target);
    if (stat.isFile()) {
      files.push(target);
      return;
    }
    for (const entry of fs.readdirSync(target)) {
      walk(path.join(target, entry));
    }
  }
  scanTargets.forEach(walk);

  for (const file of files) {
    if (!/\.(html|js|mjs|css|json)$/i.test(file)) continue;
    const content = fs.readFileSync(file, "utf8");
    for (const tok of forbiddenTokens) {
      assert.ok(
        !content.includes(tok),
        `Frontend file ${path.relative(process.cwd(), file)} must not contain fixture token ${tok}`
      );
    }
  }
});

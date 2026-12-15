import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

import { normalizeVesselMovementPayload, createEbusinessClient } from "../server/lib/ebusiness-client.mjs";
import { buildScheduleExcelXml, buildBatchTrackingExcelXml } from "../server/lib/excel-export.mjs";
import { createAppServer } from "./helpers/live.mjs";

const COORDS = {
  CNSHK: { port_code: "CNSHK", port_name: "SHEKOU", port_name_cn: "蛇口", latitude: 22.486, longitude: 113.904, coordinate_verified: true },
  MYBTU: { port_code: "MYBTU", port_name: "BINTULU", port_name_cn: "民都鲁", latitude: 3.173, longitude: 113.041, coordinate_verified: true },
  MYKCH: { port_code: "MYKCH", port_name: "KUCHING", port_name_cn: "古晋", latitude: 1.564, longitude: 110.343, coordinate_verified: true },
  IDSUB: { port_code: "IDSUB", port_name: "SURABAYA", port_name_cn: "泗水", latitude: -7.206, longitude: 112.735, coordinate_verified: true }
};

test("normalizeVesselMovementPayload distinguishes berthed/underway/planned states and prioritizes ATA/AGTA/CTA/ETA", () => {
  const nowMs = Date.parse("2026-12-10T10:00:00");

  // 1) Underway between MYBTU (ATD 2026-12-09 18:00) and MYKCH (AGTA 2026-12-11 06:00)
  const underway = normalizeVesselMovementPayload({
    vessel: { vesselCode: "STHT", vesselName: "SITC HAKATA", vesselNameCn: "新海丰博多" },
    rawResult1: [{ updateDtmLoc: "2026-12-10 08:30:00" }],
    rawResult2: [
      {
        voyageNo: "2632S",
        portCode: "MYBTU",
        portName: "BINTULU",
        terminalCode: "BICT",
        ata: "2026-12-08 10:00:00",
        atb: "2026-12-08 12:00:00",
        atd: "2026-12-09 18:00:00",
        eta: "2026-12-08 08:00:00",
        etd: "2026-12-09 12:00:00",
        remark: "BTU CONGESTION",
        updatedDtmLoc: "2026-12-09 18:15:00"
      },
      {
        voyageNo: "2632S",
        portCode: "MYKCH",
        portName: "KUCHING",
        agta: "2026-12-11 06:00:00",
        eta: "2026-12-10 20:00:00",
        etd: "2026-12-12 02:00:00"
      }
    ],
    coordRegistry: COORDS,
    nowMs
  });

  assert.equal(underway.ais_realtime_position, false);
  assert.equal(underway.operational_status, "underway_between_ports");
  assert.equal(underway.actual_events_available, true);
  assert.equal(underway.calls[0].arrivalResolved.label, "ATA");
  assert.equal(underway.calls[1].arrivalResolved.label, "AGTA");
  assert.equal(underway.calls[1].arrivalResolved.isActual, false);
  assert.equal(underway.deduced_position.mode, "deduced_underway");
  assert.ok(underway.deduced_position.disclaimer.includes("推算"));
  assert.ok(underway.deduced_position.latitude < 3.173 && underway.deduced_position.latitude > 1.564);

  // 2) Planned-only calls carry explicit planned-only disclaimer
  const planned = normalizeVesselMovementPayload({
    vessel: { vesselCode: "STHT", vesselName: "SITC HAKATA" },
    rawResult1: [],
    rawResult2: [{ voyageNo: "2701N", portCode: "MYKCH", eta: "2027-01-10 08:00:00", etd: "2027-01-11 08:00:00" }],
    coordRegistry: COORDS,
    nowMs
  });
  assert.equal(planned.operational_status, "planned_only");
  assert.equal(planned.deduced_position.mode, "planned_next_call");
  assert.ok(planned.deduced_position.disclaimer.includes("计划船期"));
});

test("createEbusinessClient handles B/L tracking, bounded-concurrency batch with partial errors, and chronological events", async () => {
  let activeRequests = 0;
  let maxConcurrent = 0;

  const mockServer = http.createServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    activeRequests += 1;
    maxConcurrent = Math.max(maxConcurrent, activeRequests);

    const finish = (status, body) => {
      setTimeout(() => {
        activeRequests -= 1;
        res.writeHead(status, { "Content-Type": "application/json;charset=utf-8" });
        res.end(JSON.stringify(body));
      }, 25);
    };

    if (u.pathname === "/equery/cargoTrack/searchTrack") {
      const blNo = u.searchParams.get("blNo");
      if (blNo === "FAILBL500") {
        finish(500, { success: false, errorCode: 500, errorMessage: "Mock Upstream Timeout" });
        return;
      }
      if (blNo === "MISSING999") {
        finish(200, { success: true, data: { list1: [], list2: [], list3: [], movementcode: [] } });
        return;
      }
      finish(200, {
        success: true,
        data: {
          list1: [{ blNo: "TESTBL00000001", pol: "中国蛇口", polEn: "SHEKOU", del: "印尼泗水", delEn: "SURABAYA" }],
          list2: [
            {
              vesselName: "SITC HAKATA",
              voyageNo: "2630",
              voyageLeg: "S",
              portFrom: "CNSHK",
              portFromName: "SHEKOU",
              portTo: "IDSUB",
              portToName: "SURABAYA",
              etd: "2026-12-01 10:00:00",
              atd: "2026-12-01 12:30:00",
              eta: "2026-12-09 08:00:00",
              ata: "2026-12-09 11:00:00",
              remark: "TYPHOON & BERTH <DELAY>"
            }
          ],
          list3: [
            { rowNo: 1, containerNo: "TEST0000001", sealNo1: "SN001", voyageNo: "2630S", containerType: "40HC", quantity: 100, cntrSize: 65.2, weight: 18500, currentPort: "SURABAYA", movementName: "已提货", movementNameEn: "ID" }
          ],
          movementcode: [{ movementCode: 7 }]
        }
      });
      return;
    }

    if (u.pathname === "/equery/cargoTrack/movementDetail") {
      finish(200, {
        success: true,
        data: {
          list: [
            { blNo: "TESTBL00000001", containerNo: "TEST0000001", movementCode: "ID", movementName: "重箱提货", movementNameEn: "ID", portName: "SURABAYA", eventDate: "2026-12-10 09:00:00" },
            { blNo: "TESTBL00000001", containerNo: "TEST0000001", movementCode: "OP", movementName: "提空箱", movementNameEn: "OP", portName: "SHEKOU", eventDate: "2026-11-28 09:00:00" }
          ]
        }
      });
      return;
    }

    finish(404, { success: false });
  });

  await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const addr = mockServer.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const ebus = createEbusinessClient({ baseUrl, batchConcurrency: 2, timeoutMs: 5000 });
    const batch = await ebus.batchTrackBills(["TESTBL00000001", "MISSING999", "TESTBL00000001", "FAILBL500"], { coordRegistry: COORDS });
    assert.equal(batch.total, 3, "Deduplicated from 4 inputs to 3 unique B/Ls");
    assert.deepEqual(batch.items.map((x) => [x.blNo, x.status]), [
      ["TESTBL00000001", "found"],
      ["MISSING999", "not_found"],
      ["FAILBL500", "error"]
    ]);
    assert.equal(batch.found_count, 1);
    assert.equal(batch.not_found_count, 1);
    assert.equal(batch.error_count, 1);
    assert.ok(maxConcurrent <= 2, `Expected maxConcurrent <= 2, got ${maxConcurrent}`);

    // Chronological event sorting: OP (Nov 28) MUST appear before ID (Dec 10)
    const evs = batch.items[0].data.events;
    assert.equal(evs.length, 2);
    assert.equal(evs[0].movementCode, "OP");
    assert.equal(evs[1].movementCode, "ID");
  } finally {
    await new Promise((resolve) => mockServer.close(resolve));
  }
});

test("Excel exporters generate valid XML SpreadsheetML for schedules (8+14 cols) and legacy 19-col batch tracking, including HTTP download routes", async () => {
  const scheduleXml = buildScheduleExcelXml({
    originCode: "MYKCH",
    destinationCode: "CNSHA",
    originLabel: "古晋",
    destinationLabel: "上海",
    dateFrom: "2026-12-12",
    dateTo: "2027-01-26",
    autoTier: "transshipment2",
    portsMap: COORDS,
    fetchedAt: "2026-12-12T01:00:00Z",
    schedules: [
      {
        id: "S1",
        origin: "MYKCH",
        destination: "CNSHA",
        transfers: 2,
        transshipment_ports: ["MYBTU", "CNSHK"],
        etd: "2026-12-15T10:00:00",
        eta: "2026-12-28T08:00:00",
        days: 13,
        total_transit_hours: 310,
        total_wait_hours: 42,
        legs: [
          {
            vessel: "SITC HAKATA",
            voyage: "2632N",
            from: "MYKCH",
            to: "MYBTU",
            depart: "2026-12-15T10:00:00",
            arrive: "2026-12-16T08:00:00",
            transitHours: 22,
            portCalls: [
              { itemNo: 1, portCode: "MYKCH", eta: "2026-12-15T04:00:00", etd: "2026-12-15T10:00:00" },
              { itemNo: 2, portCode: "MYBTU", eta: "2026-12-16T08:00:00", etd: "2026-12-16T18:00:00" }
            ]
          },
          {
            vessel: "SITC RIZHAO",
            voyage: "2634N",
            from: "MYBTU",
            to: "CNSHK",
            waitBeforeHours: 24,
            depart: "2026-12-17T08:00:00",
            arrive: "2026-12-22T08:00:00",
            transitHours: 120,
            portCalls: []
          },
          {
            vessel: "SITC SHANGHAI & <CO>",
            voyage: "2636N",
            from: "CNSHK",
            to: "CNSHA",
            waitBeforeHours: 18,
            depart: "2026-12-23T02:00:00",
            arrive: "2026-12-28T08:00:00",
            transitHours: 126,
            portCalls: []
          }
        ]
      }
    ]
  });

  assert.ok(scheduleXml.includes('ss:Name="船期表 Schedule"'));
  assert.ok(scheduleXml.includes('ss:Name="中转明细 T-S Details"'));
  assert.ok(scheduleXml.includes("SITC SHANGHAI &amp; &lt;CO&gt;"), "Must escape XML special chars");

  const batchXml = buildBatchTrackingExcelXml({
    items: [
      {
        blNo: "TESTBL00000001",
        status: "found",
        data: {
          found: true,
          blNo: "TESTBL00000001",
          polNameEn: "SHEKOU",
          finalNameEn: "SURABAYA",
          currentLabel: "重箱提货 · SURABAYA",
          volUnit: "2*40HC",
          sailing: [
            {
              vessel: "SITC HAKATA",
              voyage: "2630S",
              polNameEn: "SHEKOU",
              podNameEn: "SINGAPORE",
              scheduleETD: "2026-12-01 10:00",
              atd: "2026-12-01 12:30",
              scheduleETA: "2026-12-05 08:00",
              ata: "2026-12-05 11:00",
              atb: "2026-12-05 13:00"
            },
            {
              vessel: "SITC SURABAYA",
              voyage: "2632S",
              polNameEn: "SINGAPORE",
              podNameEn: "SURABAYA",
              scheduleETD: "2026-12-06 08:00",
              atd: "",
              scheduleETA: "2026-12-09 08:00",
              ata: "",
              atb: ""
            }
          ],
          containers: [
            { no: "TEST0000001", seal: "SN001", voyage: "2630S", type: "40HC", qty: 100, measurement: 65.2, gross: 18500, status: "已提货" },
            { no: "TEST0000002", seal: "SN002", voyage: "2630S", type: "40HC", qty: 80, measurement: 58.0, gross: 16200, status: "已提货" }
          ],
          containerEventsByNo: {
            TEST0000001: [{ statusCode: "ID", statusName: "重箱提货", portName: "SURABAYA", eventTime: "2026-12-10 09:00:00", vesselName: "SITC HAKATA", voyageNo: "2630S" }],
            TEST0000002: [{ statusCode: "ID", statusName: "重箱提货", portName: "SURABAYA", eventTime: "2026-12-10 09:15:00", vesselName: "SITC HAKATA", voyageNo: "2630S" }]
          }
        }
      },
      { blNo: "NOTFOUND123", status: "not_found", data: { found: false }, error: "未查到该提单" }
    ]
  });

  assert.ok(batchXml.includes('ss:Name="批量提单跟踪"'));
  assert.ok(batchXml.includes('ss:Name="集装箱与事件明细 Events"'));
  assert.ok(batchXml.includes('ss:MergeDown="1"'), "Multi-container B/L must keep original ss:MergeDown=1");
  assert.ok(batchXml.includes('ss:Index="5"'), "Second leg row must preserve ss:Index=5 offset for left merged columns");

  // Validate both XML strings with Python strict XML parser!
  const pyCheck = "import sys, xml.etree.ElementTree as ET; ET.fromstring(sys.stdin.read().lstrip('\\ufeff')); print('XML_VALID')";
  assert.equal(execFileSync(process.platform === "win32" ? "python" : "python3", ["-X", "utf8", "-c", pyCheck], { input: scheduleXml }).toString().trim(), "XML_VALID");
  assert.equal(execFileSync(process.platform === "win32" ? "python" : "python3", ["-X", "utf8", "-c", pyCheck], { input: batchXml }).toString().trim(), "XML_VALID");

  // Test HTTP export endpoint end-to-end
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sitc-export-http-"));
  const { server } = createAppServer({ rootDir: tmpDir });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    const resp = await fetch(`http://127.0.0.1:${port}/api/export/schedules`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        origin: "MYKCH",
        destination: "CNSHA",
        dateFrom: "2026-12-12",
        dateTo: "2027-01-26",
        schedules: []
      })
    });
    assert.equal(resp.status, 200);
    assert.ok(resp.headers.get("content-type").includes("application/vnd.ms-excel"));
    const buf = Buffer.from(await resp.arrayBuffer());
    assert.equal(buf.slice(0, 3).toString("hex"), "efbbbf", "Excel download must include UTF-8 BOM");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { verifyUploadedFileBuffer, IntakeSecurityError } from "../server/lib/intake/file-security.mjs";
import { createIntakeService } from "../server/lib/intake/intake-service.mjs";
import { createConcurrencyGate } from "../server/lib/security-middleware.mjs";
import { createAppServer } from "../server/index.mjs";

function makePngHeader(width, height) {
  const buf = Buffer.alloc(33, 0);
  // PNG magic
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // IHDR length = 13
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function makeJpegHeader(width, height) {
  // SOI + SOF0 segment
  const buf = Buffer.alloc(16, 0);
  buf[0] = 0xff; buf[1] = 0xd8;
  buf[2] = 0xff; buf[3] = 0xc0;
  buf.writeUInt16BE(11, 4);
  buf[6] = 8;
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  return buf;
}

function makeWebpVp8xHeader(width, height) {
  const buf = Buffer.alloc(32, 0);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(24, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8X", 12, "ascii");
  buf.writeUInt32LE(10, 16);
  const w1 = width - 1;
  const h1 = height - 1;
  buf[24] = w1 & 0xff; buf[25] = (w1 >> 8) & 0xff; buf[26] = (w1 >> 16) & 0xff;
  buf[27] = h1 & 0xff; buf[28] = (h1 >> 8) & 0xff; buf[29] = (h1 >> 16) & 0xff;
  return buf;
}

function buildMinimalMultiPagePdf(pageCount) {
  const objects = [];
  // 1: Catalog, 2: Pages, 3..: Page objects
  const kids = [];
  for (let i = 0; i < pageCount; i += 1) {
    kids.push(`${3 + i} 0 R`);
  }
  objects.push("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj");
  objects.push(`2 0 obj << /Type /Pages /Kids [${kids.join(" ")}] /Count ${pageCount} >> endobj`);
  for (let i = 0; i < pageCount; i += 1) {
    objects.push(`${3 + i} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj`);
  }
  let out = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, "ascii"));
    out += `${obj}\n`;
  }
  const xrefOffset = Buffer.byteLength(out, "ascii");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(out, "ascii");
}

test("P10-R3.1 Work Package F: Image pixel-bomb guard blocks >40MP PNG/JPEG/WebP while allowing safe images", () => {
  const okPng = verifyUploadedFileBuffer(makePngHeader(1600, 1200), "safe.png", "image/png");
  assert.equal(okPng.kind, "image");
  assert.deepEqual(okPng.dimensions, { width: 1600, height: 1200 });

  assert.throws(
    () => verifyUploadedFileBuffer(makePngHeader(8000, 8000), "bomb.png", "image/png"),
    (err) => err instanceof IntakeSecurityError && err.code === "IMAGE_PIXEL_BOMB" && err.statusCode === 413
  );
  assert.throws(
    () => verifyUploadedFileBuffer(makeJpegHeader(7000, 7000), "bomb.jpg", "image/jpeg"),
    (err) => err instanceof IntakeSecurityError && err.code === "IMAGE_PIXEL_BOMB" && err.statusCode === 413
  );
  assert.throws(
    () => verifyUploadedFileBuffer(makeWebpVp8xHeader(9000, 6000), "bomb.webp", "image/webp"),
    (err) => err instanceof IntakeSecurityError && err.code === "IMAGE_PIXEL_BOMB" && err.statusCode === 413
  );
});

test("P10-R3.1 Work Package F: PDF page ceiling blocks >10 pages & DISABLE_OCR degrades gracefully", async () => {
  const intakeNormal = createIntakeService({ env: {} });
  const capNormal = intakeNormal.getCapabilities();
  assert.equal(capNormal.ocr_available, true);
  assert.equal(capNormal.limits.max_pdf_pages, 10);
  assert.equal(capNormal.limits.max_image_megapixels, 40);
  assert.equal(capNormal.privacy_notice, "资料仅在服务器内存中解析，不会用于训练或发送给第三方 AI 服务");

  const pdf12 = buildMinimalMultiPagePdf(12);
  await assert.rejects(
    () => intakeNormal.processIntake({
      uploadedFiles: [{ filename: "too-many.pdf", mimeType: "application/pdf", buffer: pdf12 }]
    }),
    (err) => err instanceof IntakeSecurityError && err.code === "PDF_TOO_MANY_PAGES" && err.statusCode === 413
  );

  const intakeNoOcr = createIntakeService({ env: { DISABLE_OCR: "1" } });
  const capDisabled = intakeNoOcr.getCapabilities();
  assert.equal(capDisabled.ocr_available, false);
  assert.ok(!capDisabled.supported_formats.includes("png"));
  await assert.rejects(
    () => intakeNoOcr.processIntake({
      uploadedFiles: [{ filename: "scan.png", mimeType: "image/png", buffer: makePngHeader(400, 300) }]
    }),
    (err) => err instanceof IntakeSecurityError && err.code === "OCR_DISABLED" && err.statusCode === 503
  );
});

test("P10-R3.1 Work Package F: Concurrency gate enforces maxConcurrent=2 and timeout returns 504", async () => {
  const gate = createConcurrencyGate({ maxConcurrent: 2, maxQueue: 1, queueTimeoutMs: 120 });
  const s1 = await gate.acquire();
  const s2 = await gate.acquire();
  assert.equal(s1.acquired, true);
  assert.equal(s2.acquired, true);

  const s3Promise = gate.acquire();
  const s4 = await gate.acquire(); // exceeds maxQueue=1 immediately
  assert.equal(s4.acquired, false);
  assert.equal(s4.reason, "CONCURRENCY_SATURATED");

  const s3 = await s3Promise; // times out in queue
  assert.equal(s3.acquired, false);
  assert.equal(s3.reason, "CONCURRENCY_QUEUE_TIMEOUT");

  s1.release();
  s2.release();
  assert.equal(gate.stats().active, 0);
});

test("P10-R3.1 Work Package F & B3: HTTP rate limit (429), CORS whitelist, security headers, privacy logs, and /api/sitc/ports/reachable", async () => {
  const loggedEvents = [];
  const fakeSnapshot = {
    fetched_at: "2026-12-14T01:11:13.263Z",
    ports: {
      MYKCH: { port_code: "MYKCH", port_name: "KUCHING", port_name_cn: "古晋", country_code: "MY" },
      CNSHA: { port_code: "CNSHA", port_name: "SHANGHAI", port_name_cn: "上海", country_code: "CN" },
      SGSIN: { port_code: "SGSIN", port_name: "SINGAPORE", port_name_cn: "新加坡", country_code: "SG" },
      CNTAO: { port_code: "CNTAO", port_name: "QINGDAO", port_name_cn: "青岛", country_code: "CN" }
    },
    voyages: [
      {
        vessel_name: "SITC DEMO A",
        voyage_number: "2650N",
        is_sitc_operated: true,
        port_calls: [
          { portCode: "MYKCH", etd: "2099-05-01T10:00:00" },
          { portCode: "SGSIN", eta: "2099-05-03T08:00:00", etd: "2099-05-03T20:00:00" },
          { portCode: "CNSHA", eta: "2099-05-09T08:00:00" }
        ]
      },
      {
        vessel_name: "SITC DEMO B",
        voyage_number: "2651N",
        is_sitc_operated: true,
        port_calls: [
          { portCode: "SGSIN", etd: "2099-05-05T10:00:00" },
          { portCode: "CNTAO", eta: "2099-05-12T08:00:00" }
        ]
      }
    ]
  };
  let upstreamCalls = 0;
  const mockSync = {
    async getNetworkSnapshot() {
      return { snapshot: fakeSnapshot, meta: { data_status: "LIVE", last_success_at: fakeSnapshot.fetched_at } };
    },
    async loadCoordRegistry() {
      return fakeSnapshot.ports;
    },
    async queryExtendedSchedules() {
      upstreamCalls += 1;
      return { direct: [], transshipment1: [], transshipment2: [], transshipment: [] };
    }
  };

  const { server } = createAppServer({
    syncService: mockSync,
    rateLimits: { intakePerMin: 2, ocrPerMin: 2, trackingPerMin: 10 },
    logSink: (evt) => loggedEvents.push(evt)
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. CORS whitelist + security headers
    const okCors = await fetch(`${baseUrl}/api/intake/capabilities`, {
      headers: { Origin: "https://zbc123067.github.io" }
    });
    assert.equal(okCors.status, 200);
    assert.equal(okCors.headers.get("access-control-allow-origin"), "https://zbc123067.github.io");
    assert.equal(okCors.headers.get("x-content-type-options"), "nosniff");
    assert.equal(okCors.headers.get("referrer-policy"), "strict-origin-when-cross-origin");

    const badCors = await fetch(`${baseUrl}/api/intake/capabilities`, {
      headers: { Origin: "https://untrusted.example.com" }
    });
    assert.equal(badCors.headers.get("access-control-allow-origin"), null);

    // 2. B3 reachable ports endpoint (ZERO upstream calls)
    const reachRes = await fetch(`${baseUrl}/api/sitc/ports/reachable?origin=MYKCH`);
    assert.equal(reachRes.status, 200);
    const reachData = await reachRes.json();
    assert.equal(upstreamCalls, 0);
    assert.equal(reachData.basis, "snapshot");
    assert.equal(reachData.snapshot_fetched_at, fakeSnapshot.fetched_at);
    const sha = reachData.items.find((x) => x.port_code === "CNSHA");
    const tao = reachData.items.find((x) => x.port_code === "CNTAO");
    assert.equal(sha?.direct_count, 1);
    assert.equal(tao?.direct_count, 0);
    assert.ok((tao?.transshipment_count || 0) >= 1);

    // 3. Per-IP rate limit (intakePerMin = 2 -> 3rd call returns 429) + metadata-only log check
    const secretMarker = "CONFIDENTIAL_SHIPPER_XYZ_9988";
    const reqInit = {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.42" },
      body: JSON.stringify({ text: `POL: MYKCH\nPOD: CNSHA\nShipper: ${secretMarker}` })
    };
    const r1 = await fetch(`${baseUrl}/api/intake/parse`, reqInit);
    assert.equal(r1.status, 200);
    const r2 = await fetch(`${baseUrl}/api/intake/parse`, reqInit);
    assert.equal(r2.status, 200);
    const r3 = await fetch(`${baseUrl}/api/intake/parse`, reqInit);
    assert.equal(r3.status, 429);
    const r3Json = await r3.json();
    assert.equal(r3Json.code, "RATE_LIMITED");
    assert.ok(Number(r3.headers.get("retry-after")) >= 1);

    // Ensure logs NEVER leak document content or field values
    const serializedLogs = JSON.stringify(loggedEvents);
    assert.ok(!serializedLogs.includes(secretMarker), "Metadata logs must never contain uploaded text or shipper names");
    assert.ok(loggedEvents.some((e) => e.event === "intake_parse" && e.status === 200 && e.total_bytes > 0));
    assert.ok(loggedEvents.some((e) => e.event === "intake_parse" && e.status === 429 && e.code === "RATE_LIMITED"));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

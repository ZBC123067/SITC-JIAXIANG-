import { parseBatchBlInput } from "../../assets/tracking-status.js";
import { parseCsvText, parseXlsxBuffer } from "./intake/xlsx-safe-reader.mjs";
import { IntakeSecurityError, verifyUploadedFileBuffer } from "./intake/file-security.mjs";
import { buildScheduleExcelXml } from "./excel-export.mjs";
import { buildScheduleExportFilename, buildScheduleXlsxBuffer } from "./xlsx-schedule-export.mjs";
import { buildTrackingExportFilename, buildTrackingXlsxBuffer } from "./tracking/xlsx-tracking-export.mjs";

const MB = 1024 * 1024;

export function sendXlsx(res, filename, buffer) {
  res.writeHead(200, {
    "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "content-disposition": `attachment; filename="SITC.xlsx"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "content-length": buffer.length, "cache-control": "no-store"
  });
  res.end(buffer);
}

function reportFileError({ sendJson, log }, res, error) {
  const known = error instanceof IntakeSecurityError;
  const status = known ? error.statusCode : 400;
  const code = known ? error.code : "FILE_PARSE_ERROR";
  log(status, { code });
  sendJson(res, status, { ok: false, code, message: known ? error.message : "无法读取文件，请检查文件格式或内容。" });
}

async function parseTrackingFile({ sendJson, log }, res, body) {
  if (typeof body.base64 !== "string" || !/^[a-zA-Z0-9+/]+={0,2}$/.test(body.base64)) {
    return sendJson(res, 400, { ok: false, message: "文件内容为空或读取失败。" });
  }
  const buf = Buffer.from(body.base64, "base64");
  if (buf.length > 4 * MB) return sendJson(res, 413, { ok: false, message: "文件不能超过 4 MB。" });
  const verified = verifyUploadedFileBuffer(buf, body.filename, body.mimeType);
  if (!["xlsx", "csv", "text"].includes(verified.kind)) {
    return sendJson(res, 415, { ok: false, message: "请上传 TXT、CSV 或 XLSX 文件。" });
  }
  const text = verified.kind === "xlsx" ? "" : buf.toString("utf8");
  const parsedDoc = verified.kind === "xlsx" ? parseXlsxBuffer(buf, verified.ooxmlEntries)
    : verified.kind === "csv" ? parseCsvText(text) : { text };
  // A title may precede the header. When any sheet names a bill column,
  // ignore unrelated sheets, container numbers and seal numbers.
  let rawTokensText = parsedDoc.text || "";
  if (Array.isArray(parsedDoc.tables) && parsedDoc.tables.length) {
    const bills = [], unlabelled = [];
    let hasColumn = false;
    const header = value => /^(?:b\/?l(?:number|no)?|billoflading(?:number|no)?|(?:所属)?提单(?:编号|号|号码)?)$/i
      .test(String(value ?? "").normalize("NFKC").replace(/[\s._:#-]/g, ""));
    for (const tbl of parsedDoc.tables) {
      const rows = Array.isArray(tbl.rows) ? tbl.rows : [];
      const start = rows.findIndex(row => row.some(header));
      if (start < 0) {
        if (!hasColumn) for (const row of rows) for (const value of row) if (value) unlabelled.push(value);
        continue;
      }
      hasColumn = true;
      const column = rows[start].findIndex(header);
      for (let r = start + 1; r < rows.length; r++) {
        const value = rows[r][column];
        if (value && !header(value)) bills.push(value);
      }
    }
    rawTokensText = (hasColumn ? bills : unlabelled).join("\n");
  }
  const parsed = parseBatchBlInput(rawTokensText);
  log(200, { total_bytes: buf.length, item_count: parsed.valid.length, kinds: [verified.kind] });
  sendJson(res, 200, { ok: true, valid: parsed.valid, duplicate_count: parsed.duplicateCount, invalid_count: parsed.invalid.length });
}

export async function serveTracking(ctx, req, res, url) {
  const { readJson, sendJson, trackingSvc, log } = ctx;
  const file = url.pathname.endsWith("/parse-file");
  const body = await readJson(req, file ? 6 * MB : 64 * 1024);
  if (file) {
    try { return await parseTrackingFile(ctx, res, body); }
    catch (error) { return reportFileError(ctx, res, error); }
  }
  const controller = new AbortController();
  const signal = controller.signal;
  res.once("close", () => { if (!res.writableEnded) controller.abort(); });
  const stream = body.stream === true || req.headers.accept?.includes("application/x-ndjson");
  const push = event => {
    if (!signal.aborted && !res.writableEnded) res.write(JSON.stringify(event) + "\n");
  };
  try {
    if (url.pathname.endsWith("/detail") && body.containerNo) {
      const detail = await trackingSvc.getContainerDetail(body.blNo, body.containerNo, { signal });
      log(200, { item_count: 1 });
      return sendJson(res, 200, detail);
    }
    const single = url.pathname.endsWith("/detail");
    if (stream && !single) {
      res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" });
      res.flushHeaders();
    }
    const summary = await trackingSvc.queryTracking({
      blNumbers: single ? [body.blNo] : body.blNumbers,
      rawText: single ? "" : String(body.rawText || body.blNo || ""),
      includeDetails: single ? true : body.includeDetails ?? null,
      signal,
      onProgress: stream && !single ? item => push({ type: "item", ...item }) : null
    });
    log(200, { item_count: summary.completed });
    if (signal.aborted) return;
    if (!res.headersSent) return sendJson(res, 200, single ? { ok: true, item: summary.items[0] } : summary);
    push({ type: "done", summary });
    res.end();
  } catch (error) {
    if (signal.aborted) return;
    const status = error.statusCode === 400 ? 400 : 502;
    const code = status === 400 ? error.code : "TRACKING_QUERY_ERROR";
    const message = status === 400 ? error.message : "暂时无法读取提单跟踪，请稍后重试。";
    log(status, { code });
    if (!res.headersSent) return sendJson(res, status, { ok: false, code, message });
    push({ type: "error", code, message });
    res.end();
  }
}

export async function serveExport({ readJson, sendJson, network, getCoordRegistry, log }, req, res, url) {
  const body = await readJson(req, 5 * MB);
  const invalid = () => sendJson(res, 400, { ok: false, message: "请核对导出内容和数量。" });
  try {
    if (url.pathname.endsWith("/tracking-xlsx")) {
      const { items } = body;
      if (!Array.isArray(items) || !items.length || items.length > 100) return invalid();
      const buffer = buildTrackingXlsxBuffer(items);
      log(200, { item_count: items.length, total_bytes: buffer.length });
      return sendXlsx(res, buildTrackingExportFilename(), buffer);
    }
    const { schedules, dateFrom, dateTo, originLabel, destinationLabel, autoTier } = body;
    const originCode = String(body.origin || "").trim().toUpperCase();
    const destinationCode = String(body.destination || "").trim().toUpperCase();
    if (![originCode, destinationCode].every(code => /^[A-Z]{2}[A-Z0-9]{3}$/.test(code)) ||
        !Array.isArray(schedules) || schedules.length > 150 || schedules.some(row => !Array.isArray(row?.legs) || row.legs.length > 3)) return invalid();
    const { snapshot } = await network();
    const portsMap = { ...snapshot?.ports, ...await getCoordRegistry() };
    const payload = { originCode, destinationCode, schedules, dateFrom, dateTo, originLabel, destinationLabel,
      autoTier, portsMap, fetchedAt: body.fetchedAt || snapshot?.fetched_at || "" };
    if (url.pathname.endsWith("/schedules")) {
      const xml = buildScheduleExcelXml(payload);
      res.writeHead(200, { "content-type": "application/vnd.ms-excel; charset=utf-8",
        "content-disposition": `attachment; filename="SITC_${originCode}_${destinationCode}.xls"`, "cache-control": "no-store" });
      return res.end("\ufeff" + xml);
    }
    if (!schedules.length) return invalid();
    return sendXlsx(res, buildScheduleExportFilename(originCode, destinationCode), buildScheduleXlsxBuffer(payload));
  } catch {
    return invalid();
  }
}

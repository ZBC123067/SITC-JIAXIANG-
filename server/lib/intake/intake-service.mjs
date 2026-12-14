/* SITC JIAXIANG · Document Intake Orchestration Service (P10-R3)
 * Coordinates:
 *   HTTP Multipart/JSON Intake -> Magic-Byte & Zip-Bomb Security -> Native/OCR Document Parser
 *   -> Layout & Semantic Graph Extractor -> Optional Pluggable AI Extractor -> Shipment Draft Normalizer & Validator.
 */

import path from "node:path";
import busboy from "busboy";
import {
  INTAKE_LIMITS,
  IntakeSecurityError,
  sanitizeFilename,
  sha256Hex,
  verifyUploadedFileBuffer
} from "./file-security.mjs";
import { parseVerifiedDocument } from "./document-parser.mjs";
import { extractFieldsFromParsedSources } from "./layout-extractor.mjs";
import { createAiExtractor } from "./ai-extractor.mjs";
import { buildShipmentDraft } from "../../../assets/shipment-draft.js";
import { localTodayIso } from "../../../assets/intent-search.js";

/**
 * Parse incoming multipart/form-data request stream safely with strict byte & file count caps.
 */
export function readMultipartIntakeRequest(req) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    let bb;
    try {
      bb = busboy({
        headers: req.headers,
        limits: {
          files: INTAKE_LIMITS.MAX_FILES,
          fileSize: INTAKE_LIMITS.MAX_FILE_BYTES,
          fields: 20,
          fieldSize: INTAKE_LIMITS.MAX_TEXT_CHARS * 4
        }
      });
    } catch (err) {
      fail(new IntakeSecurityError("INVALID_MULTIPART", `上传请求头格式无效：${err.message}`, 400));
      return;
    }

    const files = [];
    const fields = {};
    let totalBytes = 0;

    bb.on("file", (_fieldName, stream, info) => {
      const filename = sanitizeFilename(info?.filename || "upload");
      const mimeType = String(info?.mimeType || "application/octet-stream");
      const chunks = [];
      let fileBytes = 0;
      let truncated = false;

      stream.on("data", (chunk) => {
        fileBytes += chunk.length;
        totalBytes += chunk.length;
        if (totalBytes > INTAKE_LIMITS.MAX_TOTAL_BYTES) {
          stream.resume();
          fail(new IntakeSecurityError("TOTAL_UPLOAD_TOO_LARGE", `单次上传总大小不能超过 ${Math.round(INTAKE_LIMITS.MAX_TOTAL_BYTES / 1024 / 1024)} MB`, 413));
          return;
        }
        if (!truncated) chunks.push(chunk);
      });

      stream.on("limit", () => {
        truncated = true;
        fail(new IntakeSecurityError("FILE_TOO_LARGE", `文件“${filename}”超过单文件 ${Math.round(INTAKE_LIMITS.MAX_FILE_BYTES / 1024 / 1024)} MB 大小上限`, 413));
      });

      stream.on("error", (err) => fail(err));

      stream.on("end", () => {
        if (settled || truncated) return;
        if (fileBytes > 0) {
          files.push({
            filename,
            mimeType,
            buffer: Buffer.concat(chunks)
          });
        }
      });
    });

    bb.on("filesLimit", () => {
      fail(new IntakeSecurityError("TOO_MANY_FILES", `单次最多支持同时上传 ${INTAKE_LIMITS.MAX_FILES} 份关联资料`, 413));
    });

    bb.on("field", (name, val, info) => {
      if (info?.valueTruncated) {
        fail(new IntakeSecurityError("TEXT_TOO_LONG", "粘贴文本长度超出上限", 413));
        return;
      }
      fields[name] = val;
    });

    bb.on("error", (err) => {
      fail(new IntakeSecurityError("MULTIPART_PARSE_ERROR", `上传数据流解析异常：${err.message}`, 400));
    });

    bb.on("finish", () => {
      if (settled) return;
      settled = true;
      resolve({ files, fields });
    });

    req.pipe(bb);
  });
}

export function createIntakeService({
  rootDir = process.cwd(),
  getPortsContext = async () => ({ portsMap: {}, activePortCodes: new Set() }),
  aiExtractor = null,
  env = process.env
} = {}) {
  const cacheDir = path.join(rootDir, "server/.cache");
  const aiLayer = aiExtractor || createAiExtractor({ env });

  function getCapabilities() {
    const aiCap = aiLayer.getCapabilities();
    return {
      ok: true,
      supported_formats: ["pdf", "xlsx", "csv", "docx", "png", "jpeg", "webp", "eml", "txt", "clipboard_paste"],
      limits: {
        max_files: INTAKE_LIMITS.MAX_FILES,
        max_file_mb: Math.round(INTAKE_LIMITS.MAX_FILE_BYTES / 1024 / 1024),
        max_total_mb: Math.round(INTAKE_LIMITS.MAX_TOTAL_BYTES / 1024 / 1024)
      },
      local_ocr_engine: process.platform === "darwin" ? "apple_vision_ane+pdfkit" : "tesseract_wasm_v7",
      ai_provider: {
        enabled: aiCap.enabled,
        provider: aiCap.provider,
        model: aiCap.model || null
      }
    };
  }

  async function processIntake({ pastedText = "", uploadedFiles = [], todayIso = null } = {}) {
    const startedAt = Date.now();
    const cleanPasted = String(pastedText || "").trim();
    if (cleanPasted.length > INTAKE_LIMITS.MAX_TEXT_CHARS) {
      throw new IntakeSecurityError("TEXT_TOO_LONG", "粘贴文本超过最大长度限制", 413);
    }
    if (uploadedFiles.length > INTAKE_LIMITS.MAX_FILES) {
      throw new IntakeSecurityError("TOO_MANY_FILES", `单次最多上传 ${INTAKE_LIMITS.MAX_FILES} 份文件`, 413);
    }
    if (!cleanPasted && uploadedFiles.length === 0) {
      throw new IntakeSecurityError("EMPTY_INTAKE", "请上传订舱资料文件或粘贴货物信息文本", 400);
    }

    const parsedSources = [];
    const provenanceSources = [];
    const imageBuffersForAi = [];
    let srcCounter = 0;

    // 1. Pasted text source (if provided alongside or without files)
    if (cleanPasted) {
      srcCounter += 1;
      const sourceId = `src_${srcCounter}`;
      const textBuf = Buffer.from(cleanPasted, "utf8");
      const parsed = await parseVerifiedDocument(
        { kind: "text", mime: "text/plain", filename: "pasted_text.txt" },
        textBuf,
        { cacheDir }
      );
      parsedSources.push({
        source_id: sourceId,
        kind: "pasted_text",
        text: parsed.text,
        tables: parsed.tables,
        averageConfidence: 1.0
      });
      provenanceSources.push({
        source_id: sourceId,
        kind: "pasted_text",
        filename: null,
        mime_type: "text/plain",
        size_bytes: textBuf.length,
        sha256: sha256Hex(textBuf),
        parser: parsed.parser,
        average_confidence: 1.0,
        raw_text_preview: parsed.text.slice(0, 4000)
      });
    }

    // 2. Uploaded files (verified by Magic Bytes & Zip-Bomb security layer)
    for (const fileItem of uploadedFiles) {
      srcCounter += 1;
      const sourceId = `src_${srcCounter}`;
      const buf = Buffer.isBuffer(fileItem.buffer) ? fileItem.buffer : Buffer.from(fileItem.buffer || "");
      const verified = verifyUploadedFileBuffer(buf, fileItem.filename, fileItem.mimeType);
      const parsed = await parseVerifiedDocument(verified, buf, { cacheDir });

      if (verified.kind === "image") {
        imageBuffersForAi.push({ buffer: buf, mime: verified.mime, source_id: sourceId });
      }

      parsedSources.push({
        source_id: sourceId,
        kind: verified.kind,
        text: parsed.text,
        tables: parsed.tables,
        averageConfidence: parsed.averageConfidence
      });
      provenanceSources.push({
        source_id: sourceId,
        kind: verified.kind,
        filename: verified.filename,
        mime_type: verified.mime,
        size_bytes: buf.length,
        sha256: sha256Hex(buf),
        parser: parsed.parser,
        is_scanned_or_image: Boolean(parsed.isScannedOrImage),
        average_confidence: parsed.averageConfidence,
        raw_text_preview: String(parsed.text || "").slice(0, 4000)
      });
    }

    // 3. Tier-0 Deterministic & 2D Table Topology Extraction
    const extracted = extractFieldsFromParsedSources(parsedSources);
    let extractionMode = "deterministic_layout";

    // 4. Tier-1 Optional AI Extraction (invoked ONLY when missing key fields or handling images/complex prose)
    const missingKeyFields = !extracted.pol || !extracted.pod || !extracted.shipper || !extracted.cargo_description || !extracted.container_raw || !extracted.gross_weight;
    const aiCap = aiLayer.getCapabilities();
    if (aiCap.enabled && (missingKeyFields || imageBuffersForAi.length > 0)) {
      const aiRes = await aiLayer.extract(parsedSources, { imageBuffers: imageBuffersForAi });
      if (aiRes && aiRes.fields) {
        extractionMode = `hybrid_layout+${aiRes.provider}`;
        const fallbackSourceId = parsedSources[0]?.source_id || "src_1";
        for (const [key, val] of Object.entries(aiRes.fields)) {
          if (!val) continue;
          if (!extracted[key]) {
            extracted[key] = val;
            extracted._fieldSources[key] = fallbackSourceId;
            extracted._fieldConfidences[key] = 0.86;
          }
        }
      }
    }

    // 5. Normalize & Validate against official SITC port registry
    const { portsMap, activePortCodes } = await getPortsContext();
    const refToday = /^\d{4}-\d{2}-\d{2}$/.test(String(todayIso || "")) ? todayIso : localTodayIso();

    const draft = buildShipmentDraft(extracted, {
      sources: provenanceSources,
      portsMap,
      activePortCodes,
      todayIso: refToday,
      hasLiveTariff: false
    });

    return {
      ok: true,
      extraction_mode: extractionMode,
      elapsed_ms: Date.now() - startedAt,
      draft
    };
  }

  async function handleHttpParseRequest(req) {
    const contentType = String(req.headers["content-type"] || "").toLowerCase();
    if (contentType.includes("multipart/form-data")) {
      const { files, fields } = await readMultipartIntakeRequest(req);
      return processIntake({
        pastedText: fields.text || fields.pastedText || "",
        uploadedFiles: files,
        todayIso: fields.todayIso || null
      });
    }

    // JSON body (pasted text or base64-encoded small payloads)
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      total += chunk.length;
      if (total > INTAKE_LIMITS.MAX_TOTAL_BYTES) {
        throw new IntakeSecurityError("TOTAL_UPLOAD_TOO_LARGE", "请求数据超过允许大小上限", 413);
      }
      chunks.push(chunk);
    }
    const rawStr = Buffer.concat(chunks).toString("utf8").trim();
    let body = {};
    if (rawStr) {
      try {
        body = JSON.parse(rawStr);
      } catch {
        throw new IntakeSecurityError("INVALID_JSON", "请求 JSON 格式无效", 400);
      }
    }

    const uploadedFiles = [];
    if (Array.isArray(body.files)) {
      for (const f of body.files.slice(0, INTAKE_LIMITS.MAX_FILES + 1)) {
        if (!f?.base64) continue;
        uploadedFiles.push({
          filename: f.filename || "upload",
          mimeType: f.mimeType || "application/octet-stream",
          buffer: Buffer.from(String(f.base64).replace(/^data:[^;]+;base64,/, ""), "base64")
        });
      }
    }

    return processIntake({
      pastedText: body.text || body.pastedText || "",
      uploadedFiles,
      todayIso: body.todayIso || null
    });
  }

  return {
    getCapabilities,
    processIntake,
    handleHttpParseRequest
  };
}

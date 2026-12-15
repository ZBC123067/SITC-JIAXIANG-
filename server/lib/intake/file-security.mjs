/* SITC JIAXIANG · Document Intake Security & Magic-Byte Validator (P10-R3)
 * Enforces strict upload limits, true file signature (Magic Bytes) verification,
 * filename sanitization, OOXML ZIP Bomb (decompression DoS) defense, macro blocking,
 * and SHA-256 provenance hashing.
 */

import crypto from "node:crypto";
import { unzipSync } from "fflate";

export const INTAKE_LIMITS = Object.freeze({
  MAX_FILES: 5,
  MAX_FILE_BYTES: 10 * 1024 * 1024,          // 10 MB per file
  MAX_TOTAL_BYTES: 25 * 1024 * 1024,         // 25 MB total payload
  MAX_TEXT_CHARS: 120_000,                   // 120K chars pasted text
  MAX_OOXML_UNCOMPRESSED_BYTES: 32 * 1024 * 1024, // 32 MB unzipped XML ceiling
  MAX_OOXML_EXPANSION_RATIO: 100,            // 100:1 max compression ratio against Zip Bombs
  MAX_OOXML_ENTRIES: 400,
  MAX_IMAGE_PIXELS: 40_000_000,              // 40 megapixels ceiling against decompression pixel bombs
  MAX_IMAGE_DIMENSION: 20_000,               // 20,000 px max width or height
  MAX_PDF_PAGES: 10,                         // Max 10 pages per PDF
  MAX_PDF_OCR_PAGES: 3,                      // OCR only first 3 pages for scanned PDFs
  PARSE_TIMEOUT_MS: 20_000,                  // 20s total parse timeout
  OCR_TIMEOUT_MS: 15_000                     // 15s OCR timeout
});

export class IntakeSecurityError extends Error {
  constructor(code, message, statusCode = 400) {
    super(message);
    this.name = "IntakeSecurityError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function sanitizeFilename(rawName = "document") {
  const base = String(rawName || "document")
    .normalize("NFKC")
    .replace(/\\/g, "/")
    .split("/")
    .pop() || "document";
  const cleaned = base
    .replace(/[\x00-\x1f\x7f<>:"|?*]+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 140)
    .trim();
  return cleaned || "document";
}

export function sha256Hex(bufferOrText) {
  return crypto.createHash("sha256").update(bufferOrText).digest("hex");
}

function startsWithBytes(buf, bytes) {
  if (!Buffer.isBuffer(buf) || buf.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i += 1) {
    if (buf[i] !== bytes[i]) return false;
  }
  return true;
}

/**
 * Inspect image dimensions from raw header bytes without decoding pixels into RAM.
 * Supports PNG (IHDR), JPEG (SOF markers), and WebP (VP8X / VP8 / VP8L).
 */
export function readImageDimensions(buf, imageFormat = "") {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;

  if (imageFormat === "png" && buf.length >= 24 && buf.subarray(12, 16).toString("ascii") === "IHDR") {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    return { width, height };
  }

  if (imageFormat === "jpeg") {
    let offset = 2;
    const sofMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
    while (offset + 4 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (offset < buf.length && buf[offset] === 0xff) offset += 1;
      if (offset >= buf.length) break;
      const marker = buf[offset];
      offset += 1;
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (offset + 2 > buf.length) break;
      const segLen = buf.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > buf.length) break;
      if (sofMarkers.has(marker) && segLen >= 7) {
        const height = buf.readUInt16BE(offset + 3);
        const width = buf.readUInt16BE(offset + 5);
        return { width, height };
      }
      offset += segLen;
    }
    return null;
  }

  if (imageFormat === "webp" && buf.length >= 30) {
    const chunk = buf.subarray(12, 16).toString("ascii");
    if (chunk === "VP8X" && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { width, height };
    }
    if (chunk === "VP8 " && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      return { width, height };
    }
    if (chunk === "VP8L" && buf.length >= 25 && buf[20] === 0x2f) {
      const bits = buf.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return { width, height };
    }
  }

  return null;
}

export function assertSafeImageDimensions(buf, imageFormat) {
  const dims = readImageDimensions(buf, imageFormat);
  if (!dims) return null;
  const pixels = dims.width * dims.height;
  if (
    dims.width <= 0 ||
    dims.height <= 0 ||
    dims.width > INTAKE_LIMITS.MAX_IMAGE_DIMENSION ||
    dims.height > INTAKE_LIMITS.MAX_IMAGE_DIMENSION ||
    pixels > INTAKE_LIMITS.MAX_IMAGE_PIXELS
  ) {
    throw new IntakeSecurityError(
      "IMAGE_PIXEL_BOMB",
      `图片分辨率异常 (${dims.width}×${dims.height}，超过 4000 万像素安全上限)，请压缩图片后再上传`,
      413
    );
  }
  return dims;
}

function isLikelyPrintableUtf8Text(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return false;
  const sample = buf.subarray(0, Math.min(buf.length, 4096));
  // Reject null bytes (binary disguised as text)
  for (let i = 0; i < sample.length; i += 1) {
    if (sample[i] === 0x00) return false;
  }
  const decoded = sample.toString("utf8");
  // Block HTML / SVG disguised as text uploads
  const headTrim = decoded.trimStart().slice(0, 300).toLowerCase();
  if (headTrim.startsWith("<svg") || (headTrim.includes("<script") && headTrim.includes("<html"))) {
    return false;
  }
  return true;
}

/**
 * Inspect ZIP / OOXML archive safely with strict Zip-Bomb ratio & byte ceiling checks,
 * and determine whether it is a valid .xlsx or .docx (rejecting macro-enabled .xlsm/.docm or arbitrary .zip).
 */
export function inspectAndUnpackOoxml(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new IntakeSecurityError("EMPTY_FILE", "上传的 Office 文档为空", 400);
  }

  let totalUncompressed = 0;
  let entryCount = 0;
  const compressedLen = Math.max(1, buffer.length);

  let entries;
  try {
    entries = unzipSync(new Uint8Array(buffer), {
      filter(file) {
        entryCount += 1;
        if (entryCount > INTAKE_LIMITS.MAX_OOXML_ENTRIES) {
          throw new IntakeSecurityError("ZIP_BOMB_TOO_MANY_ENTRIES", "文档内部条目数量异常超限，已安全拦截", 413);
        }
        const origSize = Number(file.originalSize || 0);
        const compSize = Math.max(1, Number(file.size || 1));
        if (origSize > 256 * 1024 && (origSize / compSize) > INTAKE_LIMITS.MAX_OOXML_EXPANSION_RATIO) {
          throw new IntakeSecurityError("ZIP_BOMB_RATIO_EXCEEDED", "检测到异常高压缩比文件（疑似解压炸弹），已安全拦截", 413);
        }
        totalUncompressed += origSize;
        if (totalUncompressed > INTAKE_LIMITS.MAX_OOXML_UNCOMPRESSED_BYTES || (totalUncompressed / compressedLen) > INTAKE_LIMITS.MAX_OOXML_EXPANSION_RATIO * 2) {
          throw new IntakeSecurityError("ZIP_BOMB_SIZE_EXCEEDED", "文档解压体积超过安全上限 (32MB)，已安全拦截", 413);
        }
        // Reject VBA macro payloads immediately
        if (/vbaProject\.bin$/i.test(file.name)) {
          throw new IntakeSecurityError("MACRO_DOCUMENT_BLOCKED", "包含宏代码 (VBA Macro) 的 Office 文件存在安全风险，请另存为无宏的 .xlsx 或 .docx 后上传", 415);
        }
        return true;
      }
    });
  } catch (err) {
    if (err instanceof IntakeSecurityError) throw err;
    throw new IntakeSecurityError("CORRUPT_OOXML", `无法解析 Office 压缩结构：${err.message}`, 400);
  }

  const names = Object.keys(entries);
  const contentTypesBytes = entries["[Content_Types].xml"];
  if (!contentTypesBytes) {
    throw new IntakeSecurityError("UNSUPPORTED_ZIP", "不支持直接上传普通 ZIP 压缩包，请解压后上传 PDF、Excel (.xlsx)、Word (.docx) 或图片", 415);
  }

  const contentTypesXml = Buffer.from(contentTypesBytes).toString("utf8");
  if (/macroEnabled/i.test(contentTypesXml)) {
    throw new IntakeSecurityError("MACRO_DOCUMENT_BLOCKED", "不支持含宏的 Office 文档 (.xlsm/.docm)，请另存为标准 .xlsx 或 .docx", 415);
  }

  if (names.some((n) => n.startsWith("xl/")) || /spreadsheetml\.sheet/i.test(contentTypesXml)) {
    return { kind: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", entries };
  }
  if (names.some((n) => n.startsWith("word/")) || /wordprocessingml\.document/i.test(contentTypesXml)) {
    return { kind: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", entries };
  }

  throw new IntakeSecurityError("UNSUPPORTED_OFFICE_PACKAGE", "暂不支持该类型压缩文档（如 PPTX），请上传 PDF、Excel (.xlsx)、Word (.docx)、图片或文本", 415);
}

/**
 * Verify true file type via Magic Bytes (never trusting client Content-Type or file extension alone).
 */
export function verifyUploadedFileBuffer(buffer, rawFilename = "", declaredMime = "") {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new IntakeSecurityError("EMPTY_FILE", "上传的文件内容为空", 400);
  }
  if (buffer.length > INTAKE_LIMITS.MAX_FILE_BYTES) {
    throw new IntakeSecurityError("FILE_TOO_LARGE", `单个文件不能超过 ${Math.round(INTAKE_LIMITS.MAX_FILE_BYTES / 1024 / 1024)} MB`, 413);
  }

  const safeName = sanitizeFilename(rawFilename);
  const ext = (safeName.includes(".") ? `.${safeName.split(".").pop()}` : "").toLowerCase();

  // Explicit dangerous extension block
  if ([".exe", ".dll", ".sh", ".bat", ".cmd", ".js", ".mjs", ".cjs", ".html", ".htm", ".svg", ".php", ".py"].includes(ext)) {
    throw new IntakeSecurityError("DISALLOWED_FILE_TYPE", `出于安全保护，禁止上传 ${ext} 类型文件`, 415);
  }

  // 1. PDF (%PDF-) — allow %PDF- within first 16 bytes
  const headAscii = buffer.subarray(0, Math.min(32, buffer.length)).toString("latin1");
  if (headAscii.includes("%PDF-")) {
    return { kind: "pdf", mime: "application/pdf", filename: safeName };
  }

  // 2. PNG (89 50 4E 47 0D 0A 1A 0A)
  if (startsWithBytes(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    const dimensions = assertSafeImageDimensions(buffer, "png");
    return { kind: "image", imageFormat: "png", mime: "image/png", filename: safeName, dimensions };
  }

  // 3. JPEG (FF D8 FF)
  if (startsWithBytes(buffer, [0xff, 0xd8, 0xff])) {
    const dimensions = assertSafeImageDimensions(buffer, "jpeg");
    return { kind: "image", imageFormat: "jpeg", mime: "image/jpeg", filename: safeName, dimensions };
  }

  // 4. WebP (RIFF....WEBP)
  if (
    buffer.length >= 12 &&
    startsWithBytes(buffer, [0x52, 0x49, 0x46, 0x46]) &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    const dimensions = assertSafeImageDimensions(buffer, "webp");
    return { kind: "image", imageFormat: "webp", mime: "image/webp", filename: safeName, dimensions };
  }

  // 5. Legacy OLE2 Compound Document (.xls / .doc: D0 CF 11 E0 A1 B1 1A E1) -> friendly security boundary
  if (startsWithBytes(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    throw new IntakeSecurityError(
      "LEGACY_OLE2_UNSUPPORTED",
      `检测到旧版 97-2003 二进制格式 (${safeName})。为保障数据解析安全，请将其另存为 .xlsx / .docx / PDF 上传，或直接全选复制内容粘贴到输入框`,
      415
    );
  }

  // 6. Executable MZ / ELF / Mach-O signatures
  if (
    startsWithBytes(buffer, [0x4d, 0x5a]) ||
    startsWithBytes(buffer, [0x7f, 0x45, 0x4c, 0x46]) ||
    startsWithBytes(buffer, [0xcf, 0xfa, 0xed, 0xfe])
  ) {
    throw new IntakeSecurityError("EXECUTABLE_BLOCKED", "检测到可执行二进制文件，已安全拦截", 415);
  }

  // 7. OOXML ZIP container (.xlsx / .docx: 50 4B 03 04)
  if (startsWithBytes(buffer, [0x50, 0x4b, 0x03, 0x04])) {
    const ooxml = inspectAndUnpackOoxml(buffer);
    return {
      kind: ooxml.kind,
      mime: ooxml.mime,
      filename: safeName,
      ooxmlEntries: ooxml.entries
    };
  }

  // 8. Plain text / CSV / EML (must be valid printable UTF-8 without null bytes or HTML/SVG scripts)
  const allowedTextExts = new Set([".txt", ".csv", ".tsv", ".eml", ""]);
  const isTextMime = /^(?:text\/(?:plain|csv|tab-separated-values)|message\/rfc822)/i.test(declaredMime || "");
  if ((allowedTextExts.has(ext) || isTextMime) && isLikelyPrintableUtf8Text(buffer)) {
    const kind = ext === ".csv" || /text\/csv/i.test(declaredMime) ? "csv" : (ext === ".eml" || /rfc822/i.test(declaredMime) ? "eml" : "text");
    return {
      kind,
      mime: kind === "csv" ? "text/csv" : (kind === "eml" ? "message/rfc822" : "text/plain"),
      filename: safeName
    };
  }

  throw new IntakeSecurityError(
    "UNSUPPORTED_FILE_SIGNATURE",
    `不支持的文件格式 (${safeName})。请上传 PDF、Excel (.xlsx/.csv)、Word (.docx)、JPG/PNG/WebP 图片、邮件 (.eml) 或直接粘贴文字`,
    415
  );
}

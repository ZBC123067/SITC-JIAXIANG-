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
  MAX_OOXML_ENTRIES: 400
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
    return { kind: "image", imageFormat: "png", mime: "image/png", filename: safeName };
  }

  // 3. JPEG (FF D8 FF)
  if (startsWithBytes(buffer, [0xff, 0xd8, 0xff])) {
    return { kind: "image", imageFormat: "jpeg", mime: "image/jpeg", filename: safeName };
  }

  // 4. WebP (RIFF....WEBP)
  if (
    buffer.length >= 12 &&
    startsWithBytes(buffer, [0x52, 0x49, 0x46, 0x46]) &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { kind: "image", imageFormat: "webp", mime: "image/webp", filename: safeName };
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

// Shared checks for tracking and pricing spreadsheets.
import { unzipSync } from "fflate";

export const INTAKE_LIMITS = Object.freeze({
  MAX_OOXML_UNCOMPRESSED_BYTES: 32 * 1024 * 1024, // 32 MB unzipped XML ceiling
  MAX_OOXML_EXPANSION_RATIO: 100,            // 100:1 max compression ratio against Zip Bombs
  MAX_OOXML_ENTRIES: 400,
});

export class IntakeSecurityError extends Error {
  constructor(code, message, statusCode = 400) {
    super(message);
    this.name = "IntakeSecurityError";
    this.code = code;
    this.statusCode = statusCode;
  }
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
          throw new IntakeSecurityError("MACRO_DOCUMENT_BLOCKED", "包含宏代码 (VBA Macro) 的 Office 文件存在安全风险，请另存为无宏的 .xlsx 后上传", 415);
        }
        return true;
      }
    });
  } catch (err) {
    if (err instanceof IntakeSecurityError) throw err;
    throw new IntakeSecurityError("CORRUPT_OOXML", "无法解析 Office 压缩结构。", 400);
  }

  const names = Object.keys(entries);
  const contentTypesBytes = entries["[Content_Types].xml"];
  if (!contentTypesBytes) {
    throw new IntakeSecurityError("UNSUPPORTED_ZIP", "请选择标准 XLSX 文件", 415);
  }

  const contentTypesXml = Buffer.from(contentTypesBytes).toString("utf8");
  if (/macroEnabled/i.test(contentTypesXml)) {
    throw new IntakeSecurityError("MACRO_DOCUMENT_BLOCKED", "不支持含宏的 Office 文档 (.xlsm/.docm)，请另存为标准 .xlsx", 415);
  }

  if (names.some((n) => n.startsWith("xl/")) || /spreadsheetml\.sheet/i.test(contentTypesXml)) {
    return { kind: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", entries };
  }
  throw new IntakeSecurityError("UNSUPPORTED_OFFICE_PACKAGE", "请选择标准 XLSX 文件。", 415);
}

export function verifyUploadedFileBuffer(buffer, filename) {
  const ext = String(filename || "").split(".").pop().toLowerCase();
  if (!buffer?.length) throw new IntakeSecurityError("EMPTY_FILE", "文件内容为空。", 400);
  if (ext === "xlsx") {
    const { kind, entries } = inspectAndUnpackOoxml(buffer);
    return { kind, ooxmlEntries: entries };
  }
  if (["csv", "txt"].includes(ext) && isLikelyPrintableUtf8Text(buffer)) {
    return { kind: ext === "csv" ? "csv" : "text" };
  }
  throw new IntakeSecurityError("UNSUPPORTED_FILE", "文件格式不正确，请使用 TXT、CSV 或 XLSX。", 415);
}

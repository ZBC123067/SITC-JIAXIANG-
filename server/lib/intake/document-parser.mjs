/* SITC JIAXIANG · Multi-Format Native & Visual Document Parser (P10-R3)
 * Handles PDF (digital text + 2D table reconstruction + AcroForm + scanned PDF OCR),
 * Excel (.xlsx / .csv), Word (.docx with HTML table matrix preservation),
 * Email (.eml RFC822 quoted-printable/base64 decoding), Plain Text, and Images (JPG/PNG/WebP).
 */

import path from "node:path";
import mammoth from "mammoth";
import { getDocumentProxy, extractText, extractTextItems, extractFormFields } from "unpdf";
import { parseXlsxBuffer, parseCsvText } from "./xlsx-safe-reader.mjs";
import { reconstructLayoutFromBoxes, runLocalOcr } from "./ocr-engine.mjs";
import { INTAKE_LIMITS, IntakeSecurityError } from "./file-security.mjs";

function stripHtmlTags(html = "") {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractHtmlTables(html = "") {
  const tables = [];
  const tableRegex = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
  let tm;
  let tIdx = 0;
  while ((tm = tableRegex.exec(html)) !== null) {
    tIdx += 1;
    const rows = [];
    const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let rm;
    while ((rm = trRegex.exec(tm[1])) !== null) {
      const cells = [];
      const tdRegex = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
      let cm;
      while ((cm = tdRegex.exec(rm[1])) !== null) {
        const cellText = stripHtmlTags(cm[1]);
        cells.push(cellText);
      }
      if (cells.some(Boolean)) {
        rows.push(cells);
      }
    }
    if (rows.length) {
      tables.push({ sheetName: `DocTable_${tIdx}`, rows });
    }
  }
  return tables;
}

function decodeQuotedPrintable(str = "") {
  const softJoined = String(str).replace(/=\r?\n/g, "");
  const bytes = [];
  for (let i = 0; i < softJoined.length; i += 1) {
    if (softJoined[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(softJoined.slice(i + 1, i + 3))) {
      bytes.push(parseInt(softJoined.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      const encoded = Buffer.from(softJoined[i], "utf8");
      for (const b of encoded) bytes.push(b);
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function decodeMimeWords(headerVal = "") {
  return String(headerVal).replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, _charset, enc, payload) => {
    try {
      if (enc.toUpperCase() === "B") {
        return Buffer.from(payload, "base64").toString("utf8");
      }
      return decodeQuotedPrintable(payload.replace(/_/g, " "));
    } catch {
      return payload;
    }
  });
}

export function parseEmlText(rawEml = "") {
  const normalized = String(rawEml || "").replace(/\r\n/g, "\n");
  const splitAt = normalized.indexOf("\n\n");
  if (splitAt < 0) return { text: normalized.trim(), tables: [] };

  const headerPart = normalized.slice(0, splitAt);
  let bodyPart = normalized.slice(splitAt + 2);

  const subjectMatch = headerPart.match(/^Subject:\s*(.+(?:\n[ \t]+.+)*)/im);
  const subject = subjectMatch ? decodeMimeWords(subjectMatch[1].replace(/\n[ \t]+/g, " ").trim()) : "";
  const transferEnc = (headerPart.match(/^Content-Transfer-Encoding:\s*(\S+)/im)?.[1] || "").toLowerCase();
  const contentType = headerPart.match(/^Content-Type:\s*(.+(?:\n[ \t]+.+)*)/im)?.[1] || "";

  const boundaryMatch = contentType.match(/boundary="?([^";\s]+)"?/i);
  if (boundaryMatch) {
    const boundary = boundaryMatch[1];
    const parts = bodyPart.split(`--${boundary}`);
    const extractedBodies = [];
    let tables = [];
    for (const part of parts.slice(1)) {
      if (part.startsWith("--")) break;
      const pSplit = part.indexOf("\n\n");
      if (pSplit < 0) continue;
      const pHead = part.slice(0, pSplit);
      let pBody = part.slice(pSplit + 2).trim();
      const pType = (pHead.match(/Content-Type:\s*([^;\n]+)/i)?.[1] || "text/plain").trim().toLowerCase();
      const pEnc = (pHead.match(/Content-Transfer-Encoding:\s*(\S+)/i)?.[1] || "").toLowerCase();
      if (!pType.startsWith("text/plain") && !pType.startsWith("text/html")) continue;

      if (pEnc === "base64") {
        try { pBody = Buffer.from(pBody.replace(/\s+/g, ""), "base64").toString("utf8"); } catch {}
      } else if (pEnc === "quoted-printable") {
        pBody = decodeQuotedPrintable(pBody);
      }
      if (pType.startsWith("text/html")) {
        tables.push(...extractHtmlTables(pBody));
        pBody = stripHtmlTags(pBody);
      }
      if (pBody.trim()) extractedBodies.push(pBody.trim());
    }
    const mergedBody = extractedBodies.join("\n\n") || bodyPart;
    return {
      text: `${subject ? `Subject: ${subject}\n` : ""}${mergedBody}`.trim(),
      tables
    };
  }

  if (transferEnc === "base64") {
    try { bodyPart = Buffer.from(bodyPart.replace(/\s+/g, ""), "base64").toString("utf8"); } catch {}
  } else if (transferEnc === "quoted-printable") {
    bodyPart = decodeQuotedPrintable(bodyPart);
  }

  let tables = [];
  if (/text\/html/i.test(contentType)) {
    tables = extractHtmlTables(bodyPart);
    bodyPart = stripHtmlTags(bodyPart);
  }

  return {
    text: `${subject ? `Subject: ${subject}\n` : ""}${bodyPart}`.trim(),
    tables
  };
}

async function parsePdfBuffer(buffer, {
  cacheDir,
  ocrTimeoutMs = INTAKE_LIMITS.OCR_TIMEOUT_MS,
  env = process.env,
  runOcrHook = null
} = {}) {
  let rawText = "";
  let tables = [];
  let formLines = [];
  let totalPages = 1;
  let pdfProxy = null;

  try {
    pdfProxy = await getDocumentProxy(new Uint8Array(buffer));
    totalPages = pdfProxy?.numPages || 1;
    if (totalPages > INTAKE_LIMITS.MAX_PDF_PAGES) {
      throw new IntakeSecurityError(
        "PDF_TOO_MANY_PAGES",
        `PDF 页数 (${totalPages} 页) 超过安全上限（最多 ${INTAKE_LIMITS.MAX_PDF_PAGES} 页），请拆分后再上传`,
        413
      );
    }

    try {
      const itemsRes = await extractTextItems(pdfProxy);
      totalPages = itemsRes?.totalPages || totalPages;
      if (totalPages > INTAKE_LIMITS.MAX_PDF_PAGES) {
        throw new IntakeSecurityError(
          "PDF_TOO_MANY_PAGES",
          `PDF 页数 (${totalPages} 页) 超过安全上限（最多 ${INTAKE_LIMITS.MAX_PDF_PAGES} 页），请拆分后再上传`,
          413
        );
      }
      const boxes = [];
      const pagesArr = Array.isArray(itemsRes?.items) ? itemsRes.items : [];

      pagesArr.slice(0, INTAKE_LIMITS.MAX_PDF_PAGES).forEach((pageItems, pIdx) => {
        if (!Array.isArray(pageItems)) return;
        for (const it of pageItems) {
          const str = String(it?.str || "").trim();
          if (!str) continue;
          // unpdf v3 exposes x, y, width, height directly (bottom-up PDF coordinates); fallback to transform
          const tr = Array.isArray(it.transform) ? it.transform : null;
          const x = Number(it.x ?? tr?.[4] ?? 0);
          const pdfY = Number(it.y ?? tr?.[5] ?? 0);
          const h = Math.max(6, Math.abs(Number(it.height ?? tr?.[3] ?? 10)));
          const w = Math.max(4, Number(it.width || str.length * (h * 0.55)));
          boxes.push({
            page: pIdx + 1,
            text: str,
            x,
            y: 2000 - pdfY - h,
            width: w,
            height: h,
            confidence: 0.99
          });
        }
      });

      if (boxes.length > 0) {
        const layout = reconstructLayoutFromBoxes(boxes);
        rawText = layout.text;
        tables = layout.tables;
      }
    } catch (err) {
      if (err instanceof IntakeSecurityError) throw err;
      // Fallback to plain extractText on same proxy
    }

    if (!rawText) {
      try {
        const txtRes = await extractText(pdfProxy, { mergePages: true });
        rawText = String(txtRes?.text || "").trim();
      } catch {}
    }

    // Extract interactive AcroForm fields if present in booking form PDF
    try {
      const formRes = await extractFormFields(pdfProxy);
      const fieldsObj = formRes?.fields || formRes;
      if (fieldsObj && typeof fieldsObj === "object") {
        for (const [k, v] of Object.entries(fieldsObj)) {
          const val = Array.isArray(v) ? v.join(", ") : String(v ?? "").trim();
          if (k && val) formLines.push(`${k}: ${val}`);
        }
      }
    } catch {}
  } catch (err) {
    if (err instanceof IntakeSecurityError) throw err;
    // Corrupted or non-standard PDF container; fall through to scan OCR check
  } finally {
    try { await pdfProxy?.cleanup?.(); } catch {}
    try { await pdfProxy?.loadingTask?.destroy?.(); } catch {}
  }

  const combinedDigitalText = [rawText, ...formLines].filter(Boolean).join("\n").trim();
  const nonSpaceChars = combinedDigitalText.replace(/\s+/g, "").length;

  // Detect scanned image-only PDF (< 25 characters of embedded digital text) -> route to visual OCR
  if (nonSpaceChars < 25) {
    const execOcr = () => runLocalOcr(buffer, { mode: "pdf", ext: ".pdf", cacheDir, timeoutMs: ocrTimeoutMs, env });
    const ocrRes = typeof runOcrHook === "function" ? await runOcrHook(execOcr) : await execOcr();
    return {
      parser: `pdf_scanned_ocr(${ocrRes.engine})`,
      isScannedOrImage: true,
      pageCount: ocrRes.pageCount || totalPages,
      text: ocrRes.text || combinedDigitalText,
      tables: ocrRes.tables?.length ? ocrRes.tables : tables,
      averageConfidence: ocrRes.averageConfidence || 0.85
    };
  }

  return {
    parser: "unpdf_digital_layout",
    isScannedOrImage: false,
    pageCount: totalPages,
    text: combinedDigitalText,
    tables,
    averageConfidence: 0.99
  };
}

async function parseDocxBuffer(buffer) {
  const [htmlRes, rawRes] = await Promise.all([
    mammoth.convertToHtml({ buffer }).catch(() => ({ value: "" })),
    mammoth.extractRawText({ buffer }).catch(() => ({ value: "" }))
  ]);
  const html = htmlRes?.value || "";
  const tables = html ? extractHtmlTables(html) : [];
  const plainFromHtml = html ? stripHtmlTags(html) : "";
  const rawText = String(rawRes?.value || "").trim() || plainFromHtml;

  // Format extracted Word tables cleanly into text lines as well so key-value pairs stay paired
  const tableLines = tables.flatMap((t) => t.rows.map((r) => r.filter(Boolean).join("    ")));
  const mergedText = [rawText, ...(tableLines.length ? ["\n[Word Tables]", ...tableLines] : [])].join("\n").trim();

  return {
    parser: "mammoth_docx",
    isScannedOrImage: false,
    text: mergedText,
    tables,
    averageConfidence: 0.99
  };
}

/**
 * Parse a verified uploaded file or pasted text block into unified { text, tables, isScannedOrImage, averageConfidence }.
 */
export async function parseVerifiedDocument(verifiedDoc, buffer, {
  cacheDir = path.join(process.cwd(), "server/.cache"),
  ocrTimeoutMs = INTAKE_LIMITS.OCR_TIMEOUT_MS,
  env = process.env,
  runOcrHook = null
} = {}) {
  const { kind, filename } = verifiedDoc;

  if (kind === "pdf") {
    return parsePdfBuffer(buffer, { cacheDir, ocrTimeoutMs, env, runOcrHook });
  }

  if (kind === "xlsx") {
    const parsed = parseXlsxBuffer(buffer, verifiedDoc.ooxmlEntries || null);
    return {
      parser: "safe_ooxml_xlsx",
      isScannedOrImage: false,
      text: parsed.text,
      tables: parsed.tables,
      averageConfidence: 0.99
    };
  }

  if (kind === "csv") {
    const parsed = parseCsvText(buffer.toString("utf8"));
    return {
      parser: "rfc4180_csv",
      isScannedOrImage: false,
      text: parsed.text,
      tables: parsed.tables,
      averageConfidence: 0.99
    };
  }

  if (kind === "docx") {
    return parseDocxBuffer(buffer);
  }

  if (kind === "eml") {
    const parsed = parseEmlText(buffer.toString("utf8"));
    return {
      parser: "rfc822_eml",
      isScannedOrImage: false,
      text: parsed.text,
      tables: parsed.tables,
      averageConfidence: 0.98
    };
  }

  if (kind === "image") {
    const ext = filename && filename.includes(".") ? `.${filename.split(".").pop()}` : ".png";
    const execOcr = () => runLocalOcr(buffer, { mode: "image", ext, cacheDir, timeoutMs: ocrTimeoutMs, env });
    const ocrRes = typeof runOcrHook === "function" ? await runOcrHook(execOcr) : await execOcr();
    return {
      parser: `image_ocr(${ocrRes.engine})`,
      isScannedOrImage: true,
      text: ocrRes.text,
      tables: ocrRes.tables,
      averageConfidence: ocrRes.averageConfidence || 0.88
    };
  }

  // Plain text
  const textStr = buffer.toString("utf8");
  // Check if pasted/uploaded plain text is actually a tab-separated spreadsheet copy-paste or EML
  if (/^(?:From|Received|MIME-Version|Subject):/im.test(textStr) && textStr.includes("\n\n")) {
    const eml = parseEmlText(textStr);
    return {
      parser: "text_eml_detected",
      isScannedOrImage: false,
      text: eml.text,
      tables: eml.tables,
      averageConfidence: 0.98
    };
  }

  const tabLines = textStr.split(/\r?\n/).filter((l) => l.includes("\t"));
  const tables = tabLines.length >= 2
    ? [{ sheetName: "TSV", rows: textStr.split(/\r?\n/).map((l) => l.split("\t").map((c) => c.trim())).filter((r) => r.some(Boolean)) }]
    : [];

  return {
    parser: "plain_text",
    isScannedOrImage: false,
    text: textStr.trim(),
    tables,
    averageConfidence: 1.0
  };
}

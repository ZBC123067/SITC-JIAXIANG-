/* SITC JIAXIANG · Zero-CVE Read-Only XLSX & CSV Parser (P10-R3)
 * Reads unpacked OOXML .xlsx entries (pre-audited against Zip Bombs) without legacy SheetJS/exceljs CVEs.
 * Preserves 2D cell grid layout, shared strings, inline strings, formula cached values, and Excel serial dates.
 */

import { inspectAndUnpackOoxml } from "./file-security.mjs";

const BUILTIN_DATE_NUMFMT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

function decodeXmlEntities(str = "") {
  return String(str)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/_x000D_/gi, "");
}

function colLettersToIndex(letters = "") {
  let idx = 0;
  const up = letters.toUpperCase();
  for (let i = 0; i < up.length; i += 1) {
    idx = idx * 26 + (up.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

/**
 * Convert Excel 1900 date serial number to YYYY-MM-DD (accounting for Excel's 1900-02-29 leap year bug).
 */
export function excelSerialToIsoDate(serial) {
  const n = Number(serial);
  if (!Number.isFinite(n) || n < 30000 || n > 80000) return null;
  const wholeDays = Math.floor(n);
  // Excel epoch 1899-12-30 UTC (accounts for serial 1 = 1900-01-01 and phantom serial 60 = 1900-02-29)
  const epochMs = Date.UTC(1899, 11, 30);
  const dt = new Date(epochMs + wholeDays * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

function parseSharedStrings(xml = "") {
  const strings = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
  let m;
  while ((m = siRegex.exec(xml)) !== null) {
    const inner = m[1];
    const parts = [];
    const tRegex = /<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/gi;
    let tm;
    while ((tm = tRegex.exec(inner)) !== null) {
      parts.push(decodeXmlEntities(tm[1]));
    }
    strings.push(parts.join(""));
  }
  return strings;
}

function parseDateStyleIndexes(stylesXml = "") {
  const dateStyleIdxs = new Set();
  if (!stylesXml) return dateStyleIdxs;

  const customDateFmtIds = new Set();
  const numFmtRegex = /<numFmt\b([^>]*)\/?>/gi;
  let m;
  while ((m = numFmtRegex.exec(stylesXml)) !== null) {
    const attrs = m[1];
    const idMatch = attrs.match(/\bnumFmtId="(\d+)"/);
    const codeMatch = attrs.match(/\bformatCode="([^"]*)"/);
    if (idMatch && codeMatch) {
      const id = Number(idMatch[1]);
      const code = decodeXmlEntities(codeMatch[1]).replace(/\[[^\]]*\]/g, "").replace(/"[^"]*"/g, "");
      if (/[ymd]/i.test(code) && !/[#0]\.[#0]/.test(code)) {
        customDateFmtIds.add(id);
      }
    }
  }

  const cellXfsMatch = stylesXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/i);
  if (!cellXfsMatch) return dateStyleIdxs;

  const xfRegex = /<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/gi;
  let xfIdx = 0;
  while ((m = xfRegex.exec(cellXfsMatch[1])) !== null) {
    const attrs = m[1];
    const fmtMatch = attrs.match(/\bnumFmtId="(\d+)"/);
    if (fmtMatch) {
      const fmtId = Number(fmtMatch[1]);
      if (BUILTIN_DATE_NUMFMT_IDS.has(fmtId) || customDateFmtIds.has(fmtId)) {
        dateStyleIdxs.add(xfIdx);
      }
    }
    xfIdx += 1;
  }
  return dateStyleIdxs;
}

function parseSheetNames(workbookXml = "", relsXml = "") {
  const relMap = new Map();
  const relRegex = /<Relationship\b([^>]*)\/?>/gi;
  let m;
  while ((m = relRegex.exec(relsXml)) !== null) {
    const id = m[1].match(/\bId="([^"]+)"/)?.[1];
    const target = m[1].match(/\bTarget="([^"]+)"/)?.[1];
    if (id && target) {
      const normTarget = target.startsWith("/") ? target.slice(1) : (target.startsWith("xl/") ? target : `xl/${target}`);
      relMap.set(id, normTarget);
    }
  }

  const sheets = [];
  const sheetRegex = /<sheet\b([^>]*)\/?>/gi;
  while ((m = sheetRegex.exec(workbookXml)) !== null) {
    const attrs = m[1];
    const name = decodeXmlEntities(attrs.match(/\bname="([^"]+)"/)?.[1] || "Sheet");
    const rId = attrs.match(/\br:id="([^"]+)"/)?.[1];
    const state = attrs.match(/\bstate="([^"]+)"/)?.[1];
    if (state === "veryHidden") continue;
    const path = (rId && relMap.get(rId)) || null;
    sheets.push({ name, path });
  }
  return sheets;
}

function parseWorksheetRows(sheetXml = "", sharedStrings = [], dateStyleIdxs = new Set()) {
  const rows = [];
  const rowNumbers = [];
  const rowRegex = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/gi;
  let rm;
  let rowCount = 0;
  let rowNumber = 0;

  while ((rm = rowRegex.exec(sheetXml)) !== null) {
    rowCount += 1;
    if (rowCount > 1500) break; // Guard excessive rows
    rowNumber = Number(rm[1].match(/\br="(\d+)"/)?.[1] || rowNumber + 1);

    const rowInner = rm[2] || "";
    const cellsByCol = new Map();
    let maxCol = -1;
    let nextAutoCol = 0;

    const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi;
    let cm;
    while ((cm = cellRegex.exec(rowInner)) !== null) {
      const attrs = cm[1] || "";
      const inner = cm[2] || "";
      const refMatch = attrs.match(/\br="([A-Za-z]+)\d+"/);
      const colIdx = refMatch ? colLettersToIndex(refMatch[1]) : nextAutoCol;
      nextAutoCol = colIdx + 1;
      if (colIdx > 80) continue; // Cap horizontal scan at 80 columns

      const cellType = attrs.match(/\bt="([^"]+)"/)?.[1] || "";
      const styleIdx = Number(attrs.match(/\bs="(\d+)"/)?.[1] ?? -1);

      let textVal = "";
      if (cellType === "inlineStr") {
        const parts = [];
        const tRegex = /<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/gi;
        let tm;
        while ((tm = tRegex.exec(inner)) !== null) parts.push(decodeXmlEntities(tm[1]));
        textVal = parts.join("");
      } else {
        const vMatch = inner.match(/<v(?:\s+[^>]*)?>([\s\S]*?)<\/v>/i);
        const rawV = vMatch ? decodeXmlEntities(vMatch[1]).trim() : "";
        if (cellType === "s") {
          const sIdx = Number(rawV);
          textVal = Number.isInteger(sIdx) && sharedStrings[sIdx] !== undefined ? sharedStrings[sIdx] : rawV;
        } else if (cellType === "b") {
          textVal = rawV === "1" ? "TRUE" : "FALSE";
        } else if (cellType === "e") {
          textVal = "";
        } else if (rawV && (!cellType || cellType === "n") && dateStyleIdxs.has(styleIdx)) {
          textVal = excelSerialToIsoDate(rawV) || rawV;
        } else {
          textVal = rawV;
        }
      }

      const trimmed = String(textVal || "").trim();
      if (trimmed) {
        cellsByCol.set(colIdx, trimmed);
        if (colIdx > maxCol) maxCol = colIdx;
      }
    }

    if (maxCol >= 0) {
      const arr = new Array(maxCol + 1).fill("");
      for (const [cIdx, val] of cellsByCol.entries()) {
        arr[cIdx] = val;
      }
      rows.push(arr);
      rowNumbers.push(rowNumber);
    }
  }

  return { rows, rowNumbers };
}

export function parseXlsxBuffer(buffer, preUnpackedEntries = null) {
  const entries = preUnpackedEntries || inspectAndUnpackOoxml(buffer).entries;
  const readUtf8 = (p) => (entries[p] ? Buffer.from(entries[p]).toString("utf8") : "");

  const sharedStrings = parseSharedStrings(readUtf8("xl/sharedStrings.xml"));
  const dateStyleIdxs = parseDateStyleIndexes(readUtf8("xl/styles.xml"));
  let sheetDefs = parseSheetNames(readUtf8("xl/workbook.xml"), readUtf8("xl/_rels/workbook.xml.rels"));

  if (!sheetDefs.length) {
    const fallbackPaths = Object.keys(entries).filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k)).sort();
    sheetDefs = fallbackPaths.map((p, idx) => ({ name: `Sheet${idx + 1}`, path: p }));
  }

  const tables = [];
  const textBlocks = [];

  for (const sheet of sheetDefs.slice(0, 8)) {
    const xml = sheet.path ? readUtf8(sheet.path) : "";
    if (!xml) continue;
    const { rows, rowNumbers } = parseWorksheetRows(xml, sharedStrings, dateStyleIdxs);
    if (!rows.length) continue;

    // Empty rows are left out, so each row keeps the number that Excel shows.
    tables.push({ sheetName: sheet.name, rows, rowNumbers });
    const lines = rows.map((r) => r.filter(Boolean).join(" : "));
    textBlocks.push(`[Sheet: ${sheet.name}]\n${lines.join("\n")}`);
  }

  return {
    text: textBlocks.join("\n\n"),
    tables
  };
}

/**
 * RFC-4180 compliant CSV / TSV parser into 2D grid rows.
 */
export function parseCsvText(rawText = "") {
  const text = String(rawText || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  // Detect tab vs comma delimiter from first non-empty line
  const firstLine = text.split("\n").find((l) => l.trim().length > 0) || "";
  const delimiter = (firstLine.split("\t").length > firstLine.split(",").length) ? "\t" : ",";

  const rows = [];
  const rowNumbers = [];
  let rowNumber = 1;
  let row = [];
  let cur = "";
  let inQuotes = false;
  const keepRow = () => {
    if (!row.some(Boolean)) return;
    rows.push(row);
    rowNumbers.push(rowNumber);
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cur.trim());
      cur = "";
    } else if (ch === "\n") {
      row.push(cur.trim());
      keepRow();
      rowNumber += 1;
      row = [];
      cur = "";
      if (rows.length >= 1500) break;
    } else {
      cur += ch;
    }
  }
  if (cur.trim() || row.length) {
    row.push(cur.trim());
    keepRow();
  }

  const lines = rows.map((r) => r.filter(Boolean).join(" : "));
  return {
    text: lines.join("\n"),
    tables: rows.length ? [{ sheetName: "CSV", rows, rowNumbers }] : []
  };
}

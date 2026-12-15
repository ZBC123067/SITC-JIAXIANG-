/* SITC JIAXIANG · Genuine OOXML (.xlsx) 3-Sheet B/L Tracking Exporter
 * Upgraded to Owner's real customer tracking format (`TRACKING LIST - TGL` 13-column multi-leg layout):
 *   - Sheet 1: Tracking List
 *       B/L No | Vol (Unit) | VesselLeg | VesselName | Voyage | POL | Schedule ETD | ETD/ATD | POD | Schedule ETA | ETA/ATA | ETB/ATB | Remark
 *       (1 row per vessel leg; B/L No & Vol (Unit) shown on 1st leg and blank on subsequent legs for visual grouping)
 *   - Sheet 2: 集装箱明细 (1 row per container with parent B/L No.)
 *   - Sheet 3: 未查到或失败 (Not-found & error items with explicit reason)
 *   - Frozen header row (ySplit=1), tuned column widths, 100% text cells (inlineStr)
 *   - Formula-injection neutralization for values starting with =, +, -, @
 */

import { zipSync } from "fflate";

function pad2(n) {
  return String(n).padStart(2, "0");
}

export function buildTrackingExportFilename(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  const hh = pad2(d.getHours());
  const mm = pad2(d.getMinutes());
  return `TRACKING_LIST_SITC_${day}.${m}.${y}_${hh}${mm}.xlsx`;
}

function escapeXml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Neutralize spreadsheet formula injection while allowing blank cells ("") and single "-".
 */
export function sanitizeSpreadsheetText(raw, { allowEmpty = false } = {}) {
  if (raw === null || raw === undefined) return allowEmpty ? "" : "-";
  const s = String(raw).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");
  if (!s.trim()) return allowEmpty ? "" : "-";
  if (s === "-") return "-";
  const first = s[0];
  if (first === "=" || first === "+" || first === "@" || first === "\t" || first === "\r" || (first === "-" && s.length > 1)) {
    return `'${s}`;
  }
  return s;
}

function colIndexToLetter(idx) {
  let n = idx + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function fmtDateOnly(raw) {
  const s = String(raw || "").trim();
  if (!s || s === "-") return "";
  const m = s.match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : s;
}

function ordinalLeg(index) {
  const n = index + 1;
  if (n === 1) return "1st";
  if (n === 2) return "2nd";
  if (n === 3) return "3rd";
  return `${n}th`;
}

function summarizeContainerVolume(item) {
  const cntrs = Array.isArray(item?.containers) ? item.containers : [];
  if (!cntrs.length) {
    return item?.containerCount ? `${item.containerCount} UNIT` : "";
  }
  const counts = new Map();
  for (const c of cntrs) {
    const rawType = String(c.type || c.cntrSizeType || c.sizeType || "").trim().toUpperCase();
    // Normalize 20GP -> 20'GP, 40HC -> 40'HC, 40HQ -> 40'HQ to match TGL format
    const normalized = rawType.replace(/^(\d{2})([A-Z]{2,3})$/, "$1'$2") || "UNIT";
    counts.set(normalized, (counts.get(normalized) || 0) + 1);
  }
  return [...counts.entries()].map(([type, count]) => `${count}X${type}`).join("+");
}

function buildWorksheetXml({ headers = [], rows = [], colWidths = [], allowEmpty = false }) {
  const colsXml = colWidths.length
    ? `<cols>${colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`
    : "";

  const allRows = [headers, ...rows];
  const rowsXml = allRows.map((cells, rIdx) => {
    const rowNum = rIdx + 1;
    const styleAttr = rIdx === 0 ? ` s="1"` : ` s="2"`;
    const cellsXml = cells.map((val, cIdx) => {
      const ref = `${colIndexToLetter(cIdx)}${rowNum}`;
      const text = rIdx === 0 ? String(val ?? "") : sanitizeSpreadsheetText(val, { allowEmpty });
      return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
    }).join("");
    return `<row r="${rowNum}"${rIdx === 0 ? ' ht="24" customHeight="1"' : ' ht="20" customHeight="1"'}>${cellsXml}</row>`;
  }).join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews>
    <sheetView workbookViewId="0">
      <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
    </sheetView>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
</worksheet>`;
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="10"/><name val="Arial"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0B5FA5"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFD9E2EC"/></left>
      <right style="thin"><color rgb="FFD9E2EC"/></right>
      <top style="thin"><color rgb="FFD9E2EC"/></top>
      <bottom style="thin"><color rgb="FFD9E2EC"/></bottom>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="3">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="49" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" applyNumberFormat="1">
      <alignment vertical="center" horizontal="left" wrapText="1"/>
    </xf>
    <xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1" applyNumberFormat="1">
      <alignment vertical="center" horizontal="left"/>
    </xf>
  </cellXfs>
</styleSheet>`;

function statusDisplayLabel(status) {
  if (status === "found") return "成功";
  if (status === "not_found") return "未找到";
  return "查询失败";
}

/**
 * Build a genuine .xlsx Buffer with 3 sheets:
 *   1. Tracking List (Owner's 13-col TGL multi-leg format)
 *   2. 集装箱明细 (Container details)
 *   3. 未查到或失败 (Not-found & errors)
 */
export function buildTrackingXlsxBuffer(items = []) {
  const list = Array.isArray(items) ? items : [];

  // Sheet 1: Tracking List (Owner's TRACKING LIST - TGL format)
  const trackingHeaders = [
    "B/L No",
    "Vol (Unit)",
    "VesselLeg",
    "VesselName",
    "Voyage",
    "POL",
    "Schedule ETD",
    "ETD/ATD",
    "POD",
    "Schedule ETA",
    "ETA/ATA",
    "ETB/ATB",
    "Remark"
  ];
  const trackingRows = [];
  for (const it of list) {
    if (it.status !== "found") {
      trackingRows.push([
        it.blNo || "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        `${statusDisplayLabel(it.status)}${it.error ? `: ${it.error}` : ""}`
      ]);
      continue;
    }

    const volText = summarizeContainerVolume(it);
    const legs = Array.isArray(it.sailing) && it.sailing.length
      ? it.sailing
      : (Array.isArray(it.legs) && it.legs.length ? it.legs : [{}]);
    const baseRemarkParts = [];
    if (it.currentStepLabel && it.currentStepLabel !== "-") baseRemarkParts.push(it.currentStepLabel);
    if (it.remark) baseRemarkParts.push(it.remark);
    const firstLegRemark = baseRemarkParts.join(" · ");

    legs.forEach((leg, lIdx) => {
      const schedEtd = fmtDateOnly(leg.etd || leg.scheduleETD);
      const actualOrEstEtd = fmtDateOnly(leg.atd || leg.etd || leg.scheduleETD);
      const schedEta = fmtDateOnly(leg.eta || leg.scheduleETA);
      const actualOrEstEta = fmtDateOnly(leg.ata || leg.eta || leg.scheduleETA);
      const etbAtb = fmtDateOnly(leg.atb || leg.etb || leg.ata);
      const polLabel = String(leg.polNameEn || leg.polEn || leg.polName || leg.pol || "").toUpperCase();
      const podLabel = String(leg.podNameEn || leg.podEn || leg.podName || leg.pod || "").toUpperCase();
      trackingRows.push([
        lIdx === 0 ? (it.blNo || "") : "",
        lIdx === 0 ? volText : "",
        ordinalLeg(lIdx),
        leg.vesselName || leg.vessel || "-",
        leg.voyage || "",
        polLabel,
        schedEtd,
        actualOrEstEtd,
        podLabel,
        schedEta,
        actualOrEstEta,
        etbAtb,
        lIdx === 0 ? firstLegRemark : (leg.remark || "")
      ]);
    });
  }

  // Sheet 2: 集装箱明细
  const containerHeaders = [
    "所属提单号",
    "序号",
    "箱号",
    "封号",
    "航次",
    "箱型",
    "箱量",
    "体积",
    "毛重",
    "当前状态"
  ];
  const containerRows = [];
  for (const it of list) {
    if (it.status !== "found" || !Array.isArray(it.containers)) continue;
    for (let i = 0; i < it.containers.length; i += 1) {
      const c = it.containers[i];
      containerRows.push([
        it.blNo || "-",
        String(c.seq ?? (i + 1)),
        c.containerNo || c.no || "-",
        c.sealNo || c.seal || "-",
        c.voyage || "-",
        c.type || "-",
        c.qty ?? "-",
        c.measurement ?? "-",
        c.grossWeight ?? c.gross ?? "-",
        c.statusWithLocation || c.status || "-"
      ]);
    }
  }

  // Sheet 3: 未查到或失败
  const issueHeaders = [
    "提单号",
    "结果类型",
    "原因说明",
    "查询时间"
  ];
  const issueRows = list
    .filter((it) => it.status !== "found")
    .map((it) => [
      it.blNo || "-",
      statusDisplayLabel(it.status),
      it.error || (it.status === "not_found" ? "官方未查到该提单号，请核对" : "官方接口异常，可重试"),
      it.queriedAt || "-"
    ]);

  const sheet1Xml = buildWorksheetXml({
    headers: trackingHeaders,
    rows: trackingRows,
    colWidths: [18, 13, 10, 20, 10, 20, 13, 13, 18, 13, 13, 13, 24],
    allowEmpty: true
  });
  const sheet2Xml = buildWorksheetXml({
    headers: containerHeaders,
    rows: containerRows,
    colWidths: [20, 8, 16, 16, 14, 10, 10, 12, 12, 34]
  });
  const sheet3Xml = buildWorksheetXml({
    headers: issueHeaders,
    rows: issueRows,
    colWidths: [20, 14, 42, 18]
  });

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Tracking List" sheetId="1" r:id="rId1"/>
    <sheet name="集装箱明细" sheetId="2" r:id="rId2"/>
    <sheet name="未查到或失败" sheetId="3" r:id="rId3"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const enc = (str) => new Uint8Array(Buffer.from(str, "utf8"));
  const zipped = zipSync({
    "[Content_Types].xml": enc(contentTypesXml),
    "_rels/.rels": enc(rootRelsXml),
    "xl/workbook.xml": enc(workbookXml),
    "xl/_rels/workbook.xml.rels": enc(workbookRelsXml),
    "xl/styles.xml": enc(STYLES_XML),
    "xl/worksheets/sheet1.xml": enc(sheet1Xml),
    "xl/worksheets/sheet2.xml": enc(sheet2Xml),
    "xl/worksheets/sheet3.xml": enc(sheet3Xml)
  });

  return Buffer.from(zipped);
}

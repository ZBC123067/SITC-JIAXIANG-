/* SITC JIAXIANG · Customer-Ready Schedule Exporter (.xlsx)
 * Follows Owner's real customer schedule template (samsung format):
 *   - Grouped route blocks with banner header (e.g. "KUCHING - SHANGHAI T/S HO CHI MINH")
 *   - Direct columns:
 *       Vessel | Closing Date | ETA <POL> | ETD <POL> | ETA <POD> | T/S Time | REMARKS
 *   - 1-Transfer columns:
 *       Vessel | Closing Date | ETA <POL> | ETD <POL> | ETA <TS1> | ETD <TS1> | Mother Vessel | ETA <POD> | T/S Time | REMARKS
 *   - 2-Transfer columns:
 *       Vessel | Closing Date | ETA <POL> | ETD <POL> | ETA <TS1> | ETD <TS1> | MOTHER VESSEL | ETA <TS2> | ETD <TS2> | MOTHER VESSEL 2 | ETA <POD> | T/S Time | REMARKS
 *   - Sheet 2 ("Full Details") retains full official YYYY-MM-DD HH:mm timestamps per leg.
 *   - Built with zero-CVE `fflate` (zipSync), pure text cells (`inlineStr`), formula-injection safe.
 */

import { zipSync } from "fflate";
import { chinaDay, chinaTime } from "./china-day.mjs";
import { sanitizeSpreadsheetText } from "./tracking/xlsx-tracking-export.mjs";

function escapeXml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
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

function fmtDateOnly(iso) {
  const s = String(iso || "").trim();
  if (!s) return "";
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : s.slice(0, 10);
}

function fmtDateTime(iso) {
  const s = String(iso || "").trim();
  if (!s) return "";
  return s.replace("T", " ").slice(0, 16);
}

function portShortEn(code, portsMap = {}) {
  const upper = String(code || "").trim().toUpperCase();
  const rec = portsMap[upper];
  const rawName = String(rec?.port_name || "").trim();
  if (!rawName) return upper;
  return rawName.toUpperCase();
}

function portShortTag(code, portsMap = {}) {
  const upper = String(code || "").trim().toUpperCase();
  const known = {
    MYKCH: "KCH",
    MYBTU: "BTU",
    MYBKI: "BKI",
    CNSHA: "SHA",
    CNSHK: "SHEKOU",
    CNTXG: "XINGANG",
    CNQZH: "QINZHOU",
    VNSGN: "HCM",
    VNHPH: "HAIPHONG",
    KRPUS: "PUS",
    JPUKB: "KOBE",
    JPOSA: "OSAKA",
    JPNGO: "NAGOYA",
    CNNSA: "NANSHA",
    CNTAO: "QINGDAO",
    CNNGB: "NINGBO",
    CNXMN: "XIAMEN",
    SGSIN: "SIN"
  };
  if (known[upper]) return known[upper];
  const en = portShortEn(upper, portsMap);
  return en.length <= 10 ? en : upper;
}

function extractFirstLegPolEta(schedule) {
  const leg0 = schedule?.legs?.[0];
  if (!leg0) return "";
  const originCode = String(leg0.from || schedule.origin || "").toUpperCase();
  const calls = leg0.portCalls || leg0.port_calls || leg0.fullRotation || [];
  const polCall = calls.find((c) => String(c.portCode || c.port_code || "").toUpperCase() === originCode);
  return fmtDateOnly(polCall?.eta || polCall?.ata || "");
}

function extractClosingDate(schedule) {
  const leg0 = schedule?.legs?.[0];
  const raw = schedule?.closing_date || schedule?.closingDate || leg0?.closingDate || leg0?.cyClose || "";
  return fmtDateOnly(raw);
}

function buildRemark(schedule) {
  const parts = [];
  if (schedule?.carrier_label && schedule.carrier_label !== "SITC") {
    parts.push(schedule.carrier_label);
  }
  if (schedule?.total_wait_hours > 0) {
    const waitDays = Math.max(1, Math.round(schedule.total_wait_hours / 24));
    parts.push(`T/S Wait ${waitDays}d`);
  }
  if (schedule?.evidence_level === "QUERY_PAIR_EVIDENCE_ONLY") {
    parts.push("Verify full rotation");
  }
  return parts.join(" · ");
}

function safeCellText(raw) {
  if (raw === null || raw === undefined || raw === "") return "";
  const cleaned = sanitizeSpreadsheetText(raw);
  return cleaned === "-" && String(raw).trim() === "" ? "" : cleaned;
}

function buildStyledSheetXml({ styledRows = [], colWidths = [], freezeTopRow = true }) {
  const colsXml = colWidths.length
    ? `<cols>${colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`
    : "";

  const rowsXml = styledRows.map((rowObj, rIdx) => {
    const rowNum = rIdx + 1;
    const styleId = rowObj.styleId ?? 2;
    const height = rowObj.height ?? 20;
    const cellsXml = (rowObj.cells || []).map((val, cIdx) => {
      const ref = `${colIndexToLetter(cIdx)}${rowNum}`;
      const text = styleId === 1 || styleId === 3 ? String(val ?? "") : safeCellText(val);
      return `<c r="${ref}" t="inlineStr" s="${styleId}"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
    }).join("");
    return `<row r="${rowNum}" ht="${height}" customHeight="1">${cellsXml}</row>`;
  }).join("");

  const paneXml = freezeTopRow
    ? `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>`
    : "";

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews>
    <sheetView workbookViewId="0">${paneXml}</sheetView>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
</worksheet>`;
}

const SCHEDULE_STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="3">
    <font><sz val="10"/><name val="Arial"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>
    <font><b/><sz val="11"/><color rgb="FF0B5FA5"/><name val="Arial"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0B5FA5"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEAF3FB"/><bgColor indexed="64"/></patternFill></fill>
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
  <cellXfs count="4">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="49" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" applyNumberFormat="1">
      <alignment vertical="center" horizontal="left" wrapText="1"/>
    </xf>
    <xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1" applyNumberFormat="1">
      <alignment vertical="center" horizontal="left"/>
    </xf>
    <xf numFmtId="49" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1" applyNumberFormat="1">
      <alignment vertical="center" horizontal="left"/>
    </xf>
  </cellXfs>
</styleSheet>`;

export function buildScheduleExportFilename(originCode = "POL", destinationCode = "POD", date = new Date()) {
  return `SITC_Schedule_${originCode || "POL"}_${destinationCode || "POD"}_${chinaDay(date).replaceAll("-", "")}.xlsx`;
}

/**
 * Build a genuine .xlsx Buffer following Owner's `samsung` schedule template.
 * Groups schedules cleanly into Direct / 1-Transfer (by T/S hub) / 2-Transfer (by T/S hubs).
 */
export function buildScheduleXlsxBuffer({
  originCode = "",
  destinationCode = "",
  schedules = [],
  portsMap = {},
  dateFrom = "",
  dateTo = "",
  fetchedAt = ""
} = {}) {
  const list = Array.isArray(schedules) ? schedules : [];
  const polUpper = String(originCode || list[0]?.origin || "").toUpperCase();
  const podUpper = String(destinationCode || list[0]?.destination || "").toUpperCase();
  const polFull = portShortEn(polUpper, portsMap);
  const podFull = portShortEn(podUpper, portsMap);
  const polTag = portShortTag(polUpper, portsMap);
  const podTag = portShortTag(podUpper, portsMap);

  // Group into Samsung-style blocks by (transfers, transshipment hubs)
  const groups = new Map();
  for (const s of list) {
    const legs = Array.isArray(s.legs) ? s.legs : [];
    const transfers = Number(s.transfers ?? Math.max(0, legs.length - 1));
    const tsPorts = transfers === 0
      ? []
      : (Array.isArray(s.transshipment_ports) && s.transshipment_ports.length
          ? s.transshipment_ports
          : legs.slice(0, -1).map((l) => l.to).filter(Boolean));
    const key = `${transfers}|${tsPorts.join("/")}`;
    if (!groups.has(key)) {
      groups.set(key, { transfers, tsPorts, items: [] });
    }
    groups.get(key).items.push(s);
  }

  // Sort groups: Direct first, then 1-T/S, then 2-T/S
  const sortedGroups = [...groups.values()].sort((a, b) => a.transfers - b.transfers || b.items.length - a.items.length);

  // Sailing times stay as SITC gives them, on the port's clock. When they were read is given in China time.
  const updated = chinaTime(fetchedAt);
  const sheet1Rows = [];
  if (dateFrom || dateTo || updated) {
    const metaBanner = `SITC SCHEDULE · ${polFull} - ${podFull}${dateFrom && dateTo ? ` (${dateFrom} ~ ${dateTo})` : ""}${updated ? ` · Updated ${updated}` : ""}`;
    sheet1Rows.push({ styleId: 3, height: 24, cells: [metaBanner] });
  }

  for (const grp of sortedGroups) {
    if (grp.transfers === 0) {
      sheet1Rows.push({
        styleId: 3,
        height: 22,
        cells: [`${polFull} - ${podFull}`]
      });
      sheet1Rows.push({
        styleId: 1,
        height: 24,
        cells: [
          "Vessel",
          "Closing Date",
          `ETA ${polTag}`,
          `ETD ${polTag}`,
          `ETA ${podTag}`,
          "T/S Time",
          "REMARKS"
        ]
      });
      for (const s of grp.items) {
        const leg0 = s.legs?.[0] || {};
        const vessel0 = `${leg0.vessel || s.vessel || ""} ${leg0.voyage || s.voyage || ""}`.trim();
        sheet1Rows.push({
          styleId: 2,
          height: 20,
          cells: [
            vessel0,
            extractClosingDate(s),
            extractFirstLegPolEta(s),
            fmtDateOnly(leg0.depart || s.etd),
            fmtDateOnly(leg0.arrive || s.eta),
            s.days != null ? String(s.days) : "",
            buildRemark(s)
          ]
        });
      }
      sheet1Rows.push({ styleId: 0, height: 12, cells: [] });
    } else if (grp.transfers === 1) {
      const ts1Code = grp.tsPorts[0] || grp.items[0]?.legs?.[0]?.to || "TS";
      const ts1Full = portShortEn(ts1Code, portsMap);
      const ts1Tag = portShortTag(ts1Code, portsMap);
      sheet1Rows.push({
        styleId: 3,
        height: 22,
        cells: [`${polFull} - ${podFull} T/S ${ts1Full}`]
      });
      sheet1Rows.push({
        styleId: 1,
        height: 24,
        cells: [
          "Vessel",
          "Closing Date",
          `ETA ${polTag}`,
          `ETD ${polTag}`,
          `ETA ${ts1Tag}`,
          `ETD ${ts1Tag}`,
          "Mother Vessel",
          `ETA ${podTag}`,
          "T/S Time",
          "REMARKS"
        ]
      });
      for (const s of grp.items) {
        const leg0 = s.legs?.[0] || {};
        const leg1 = s.legs?.[1] || {};
        const vessel0 = `${leg0.vessel || ""} ${leg0.voyage || ""}`.trim();
        const vessel1 = `${leg1.vessel || "TBA"} ${leg1.voyage || ""}`.trim();
        sheet1Rows.push({
          styleId: 2,
          height: 20,
          cells: [
            vessel0,
            extractClosingDate(s),
            extractFirstLegPolEta(s),
            fmtDateOnly(leg0.depart || s.etd),
            fmtDateOnly(leg0.arrive),
            fmtDateOnly(leg1.depart),
            vessel1,
            fmtDateOnly(leg1.arrive || s.eta),
            s.days != null ? String(s.days) : "",
            buildRemark(s)
          ]
        });
      }
      sheet1Rows.push({ styleId: 0, height: 12, cells: [] });
    } else {
      const ts1Code = grp.tsPorts[0] || grp.items[0]?.legs?.[0]?.to || "TS1";
      const ts2Code = grp.tsPorts[1] || grp.items[0]?.legs?.[1]?.to || "TS2";
      const ts1Full = portShortEn(ts1Code, portsMap);
      const ts2Full = portShortEn(ts2Code, portsMap);
      const ts1Tag = portShortTag(ts1Code, portsMap);
      const ts2Tag = portShortTag(ts2Code, portsMap);
      sheet1Rows.push({
        styleId: 3,
        height: 22,
        cells: [`${polFull} - ${podFull} T/S ${ts1Full} / ${ts2Full}`]
      });
      sheet1Rows.push({
        styleId: 1,
        height: 24,
        cells: [
          "Vessel",
          "Closing Date",
          `ETA ${polTag}`,
          `ETD ${polTag}`,
          `ETA ${ts1Tag}`,
          `ETD ${ts1Tag}`,
          "MOTHER VESSEL",
          `ETA ${ts2Tag}`,
          `ETD ${ts2Tag}`,
          "MOTHER VESSEL 2",
          `ETA ${podTag}`,
          "T/S Time",
          "REMARKS"
        ]
      });
      for (const s of grp.items) {
        const leg0 = s.legs?.[0] || {};
        const leg1 = s.legs?.[1] || {};
        const leg2 = s.legs?.[2] || {};
        const vessel0 = `${leg0.vessel || ""} ${leg0.voyage || ""}`.trim();
        const vessel1 = `${leg1.vessel || "TBA"} ${leg1.voyage || ""}`.trim();
        const vessel2 = `${leg2.vessel || "TBA"} ${leg2.voyage || ""}`.trim();
        sheet1Rows.push({
          styleId: 2,
          height: 20,
          cells: [
            vessel0,
            extractClosingDate(s),
            extractFirstLegPolEta(s),
            fmtDateOnly(leg0.depart || s.etd),
            fmtDateOnly(leg0.arrive),
            fmtDateOnly(leg1.depart),
            vessel1,
            fmtDateOnly(leg1.arrive),
            fmtDateOnly(leg2.depart),
            vessel2,
            fmtDateOnly(leg2.arrive || s.eta),
            s.days != null ? String(s.days) : "",
            buildRemark(s)
          ]
        });
      }
      sheet1Rows.push({ styleId: 0, height: 12, cells: [] });
    }
  }

  // Sheet 2: Full Details (complete timestamps per leg)
  const detailRows = [
    {
      styleId: 1,
      height: 24,
      cells: [
        "Option #",
        "Service Type",
        "Leg",
        "Vessel & Voyage",
        "POL",
        "ETD (Official)",
        "POD",
        "ETA (Official)",
        "Total Days",
        "Remark"
      ]
    }
  ];
  list.forEach((s, idx) => {
    const legs = Array.isArray(s.legs) ? s.legs : [];
    const typeLabel = s.transfers === 0 ? "Direct" : `${s.transfers} T/S`;
    legs.forEach((leg, lIdx) => {
      detailRows.push({
        styleId: 2,
        height: 20,
        cells: [
          lIdx === 0 ? String(idx + 1) : "",
          lIdx === 0 ? typeLabel : "",
          `${lIdx + 1}/${legs.length}`,
          `${leg.vessel || ""} ${leg.voyage || ""}`.trim(),
          `${portShortEn(leg.from, portsMap)} (${leg.from || ""})`,
          fmtDateTime(leg.depart),
          `${portShortEn(leg.to, portsMap)} (${leg.to || ""})`,
          fmtDateTime(leg.arrive),
          lIdx === 0 && s.days != null ? String(s.days) : "",
          lIdx === 0 ? buildRemark(s) : ""
        ]
      });
    });
  });

  const sheet1Xml = buildStyledSheetXml({
    styledRows: sheet1Rows,
    colWidths: [24, 14, 13, 13, 13, 13, 24, 13, 13, 24, 13, 10, 22],
    freezeTopRow: false
  });
  const sheet2Xml = buildStyledSheetXml({
    styledRows: detailRows,
    colWidths: [10, 12, 8, 24, 22, 18, 22, 18, 12, 24],
    freezeTopRow: true
  });

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Schedule" sheetId="1" r:id="rId1"/>
    <sheet name="Full Details" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const enc = (str) => new Uint8Array(Buffer.from(str, "utf8"));
  const zipped = zipSync({
    "[Content_Types].xml": enc(contentTypesXml),
    "_rels/.rels": enc(rootRelsXml),
    "xl/workbook.xml": enc(workbookXml),
    "xl/_rels/workbook.xml.rels": enc(workbookRelsXml),
    "xl/styles.xml": enc(SCHEDULE_STYLES_XML),
    "xl/worksheets/sheet1.xml": enc(sheet1Xml),
    "xl/worksheets/sheet2.xml": enc(sheet2Xml)
  });

  return Buffer.from(zipped);
}

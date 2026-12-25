/* Writes Excel workbooks (.xlsx) in the browser, for the exports of the home page. */
import { strToU8, zipSync } from "./vendor/fflate-0.8.4/browser.js";

const SHEETS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006/";
const CONTENT = "application/vnd.openxmlformats-officedocument.spreadsheetml.";

const escape = value => String(value ?? "")
  // Excel refuses a file that contains control characters.
  .replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "")
  .replace(/[&<>"]/g, mark => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[mark]);
const column = index => (index > 25 ? column(Math.floor(index / 26) - 1) : "") + String.fromCharCode(65 + index % 26);
const colour = (tag, value) => value ? `<${tag} rgb="FF${value.slice(1)}"/>` : "";

function stylesXml(styles) {
  const font = ({ size = 10, bold, italic, color } = {}) =>
    `<font>${bold ? "<b/>" : ""}${italic ? "<i/>" : ""}<sz val="${size}"/>${colour("color", color)}<name val="Arial"/></font>`;
  const fill = ({ fill }) => `<fill><patternFill patternType="${fill ? "solid" : "none"}">${colour("fgColor", fill)}</patternFill></fill>`;
  const border = ({ border } = {}) => `<border>${["left", "right", "top", "bottom"].map(side =>
    border ? `<${side} style="thin">${colour("color", border)}</${side}>` : `<${side}/>`).join("")}<diagonal/></border>`;
  // The first font and border and the first two fills are Excel's own defaults, so the given styles follow them.
  const format = ({ number, align, wrap }, index) =>
    `<xf numFmtId="${number ? 4 : 0}" fontId="${index + 1}" fillId="${index + 2}" borderId="${index + 1}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">` +
    `<alignment vertical="center"${align ? ` horizontal="${align}"` : ""}${wrap ? ' wrapText="1"' : ""}/></xf>`;
  const group = (tag, items) => `<${tag} count="${items.length}">${items.join("")}</${tag}>`;
  return `<styleSheet xmlns="${SHEETS}">` +
    group("fonts", [font(), ...styles.map(font)]) +
    group("fills", [fill({}), '<fill><patternFill patternType="gray125"/></fill>', ...styles.map(fill)]) +
    group("borders", [border(), ...styles.map(border)]) +
    group("cellStyleXfs", ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>']) +
    group("cellXfs", ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>', ...styles.map(format)]) +
    group("cellStyles", ['<cellStyle name="Normal" xfId="0" builtinId="0"/>']) + "</styleSheet>";
}

function sheetXml({ widths, freeze, filter, rows }, styleNames) {
  const merged = [];
  const lines = rows.map(({ height, style, cells = [] }, line) => {
    let at = 0;
    const content = cells.map(cell => {
      const { value, span = 1, style: own = style } = Object(cell) === cell ? cell : { value: cell };
      const start = column(at) + (line + 1), format = `s="${styleNames.indexOf(own) + 1}"`;
      if (span > 1) merged.push(`<mergeCell ref="${start}:${column(at + span - 1)}${line + 1}"/>`);
      const first = Number.isFinite(value) ? `<c r="${start}" ${format}><v>${value}</v></c>`
        : `<c r="${start}" ${format} t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`;
      // Every cell under a merged one carries the style too, or its border would have gaps.
      const covered = Array.from({ length: span - 1 }, (_, i) => `<c r="${column(at + i + 1)}${line + 1}" ${format}/>`).join("");
      at += span;
      return first + covered;
    }).join("");
    return `<row r="${line + 1}"${height ? ` ht="${height}" customHeight="1"` : ""}>${content}</row>`;
  }).join("");
  return `<worksheet xmlns="${SHEETS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<cols>${widths.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join("")}</cols><sheetData>${lines}</sheetData>` +
    (filter ? `<autoFilter ref="A${freeze}:${column(widths.length - 1)}${rows.length}"/>` : "") +
    (merged.length ? `<mergeCells count="${merged.length}">${merged.join("")}</mergeCells>` : "") + "</worksheet>";
}

/* styles: { name: { size, bold, italic, color, fill, border, align, wrap, number } }
 * sheets: [{ name, widths in characters, freeze: number of rows that stay in view, filter: buttons in the last of them, rows }]
 * A row is { height, style, cells }. A cell is a value or { value, style, span }. Numbers stay numbers. */
export function writeXlsx({ styles, sheets }) {
  const names = Object.keys(styles);
  const part = i => `worksheets/sheet${i + 1}.xml`;
  const relation = (id, type, target) => `<Relationship Id="${id}" Type="${RELATIONS}/${type}" Target="${target}"/>`;
  const files = {
    "[Content_Types].xml": `<Types xmlns="${PACKAGE}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="${CONTENT}sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${CONTENT}styles+xml"/>` +
      sheets.map((_, i) => `<Override PartName="/xl/${part(i)}" ContentType="${CONTENT}worksheet+xml"/>`).join("") + "</Types>",
    "_rels/.rels": `<Relationships xmlns="${PACKAGE}relationships">${relation("rId1", "officeDocument", "xl/workbook.xml")}</Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${SHEETS}" xmlns:r="${RELATIONS}"><sheets>` +
      sheets.map(({ name }, i) => `<sheet name="${escape(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") + "</sheets></workbook>",
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${PACKAGE}relationships">` +
      sheets.map((_, i) => relation(`rId${i + 1}`, "worksheet", part(i))).join("") + relation(`rId${sheets.length + 1}`, "styles", "styles.xml") + "</Relationships>",
    "xl/styles.xml": stylesXml(Object.values(styles))
  };
  sheets.forEach((sheet, i) => { files["xl/" + part(i)] = sheetXml(sheet, names); });
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) =>
    [name, strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + xml)])));
}

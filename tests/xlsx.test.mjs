import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { unzipSync, strFromU8 } from "fflate";
import { writeXlsx } from "../assets/xlsx.js";
import { parseXlsxBuffer } from "../server/lib/intake/xlsx-safe-reader.mjs";

test("Exports are real workbooks: text stays text, numbers stay numbers", () => {
  const rows = [["港口 <A> & \"B\"", "=1+1", "  two\nlines", "bad\u0000\u001fcharacter"], [1234.5, 0, "0012", null]];
  const file = writeXlsx({
    styles: { title: { size: 16, bold: true, color: "#FFFFFF", fill: "#1F4E78" }, data: { border: "#D9E2F3", wrap: true }, number: { number: true } },
    sheets: [
      { name: "船期 & 运价", widths: [10, 10, 10, 10], freeze: 2, filter: true, rows: [
        { height: 28, style: "title", cells: [{ value: "标题", span: 4 }] }, { style: "data", cells: rows[0] },
        { style: "data", cells: [{ value: rows[1][0], style: "number" }, ...rows[1].slice(1)] }] },
      { name: "Second", widths: Array(28).fill(9), freeze: 1, rows: [{ style: "data", cells: Array.from({ length: 28 }, (_, i) => i) }] }
    ]
  });
  // The reader trims every cell and returns numbers as text.
  const [first, second] = parseXlsxBuffer(Buffer.from(file)).tables;
  assert.deepEqual([first.sheetName, second.sheetName], ["船期 & 运价", "Second"]);
  assert.deepEqual(first.rows, [["标题"], ["港口 <A> & \"B\"", "=1+1", "two\nlines", "badcharacter"], ["1234.5", "0", "0012"]]);
  const parts = unzipSync(file), sheet = strFromU8(parts["xl/worksheets/sheet1.xml"]);
  assert.match(sheet, /<mergeCell ref="A1:D1"\/>/);
  assert.match(sheet, /<autoFilter ref="A2:D3"\/>/);
  assert.match(sheet, /<c r="A3" s="3"><v>1234\.5<\/v><\/c>/);
  assert.match(sheet, /<t xml:space="preserve">  two\nlines<\/t>/);
  assert.doesNotMatch(sheet, /<f>/);
  assert.match(strFromU8(parts["xl/worksheets/sheet2.xml"]), /<c r="AB1" s="2"><v>27<\/v><\/c>/);
});

test("The pages use the same fflate as the server", async () => {
  const text = async path => (await readFile(new URL(path), "utf8")).replaceAll("\r\n", "\n");
  assert.equal(await text(import.meta.resolve("../assets/vendor/fflate-0.8.4/browser.js")), await text(import.meta.resolve("fflate/browser")));
});

// Keep the standalone booking and sign-in layouts in index.html up to date.
import { readFile, writeFile } from "node:fs/promises";

const homepage = new URL("../index.html", import.meta.url);
const source = await readFile(homepage, "utf8");
const newline = source.includes("\r\n") ? "\r\n" : "\n";
let html = source;
for (const [id, asset] of [["booking", "booking"], ["account", "customer-account"]]) {
  const tag = `<style id="sitc-${id}-inline-styles">`;
  const start = html.indexOf(tag);
  const end = html.indexOf("</style>", start);
  if (start < 0 || end < 0) throw new Error(`Missing ${tag} in index.html`);
  const css = await readFile(new URL(`../assets/${asset}.css`, import.meta.url), "utf8");
  html = html.slice(0, start + tag.length) + newline + css.trim().replace(/\r?\n/g, newline)
    + newline + "  " + html.slice(end);
}
if (html !== source) await writeFile(homepage, html);

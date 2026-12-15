#!/usr/bin/env node
/* SITC JIAXIANG · Prefetch & Verify Local Tesseract Language Data (eng + chi_sim)
 * Used during Linux Docker build or cloud host bootstrap so tesseract.js runs 100% offline
 * without runtime CDN dependencies.
 */

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";

const TARGET_DIR = path.resolve(process.env.TESSDATA_DIR || path.join(process.cwd(), "server/.cache/tessdata"));
const BASE_URL = process.env.TESSDATA_BASE_URL || "https://tessdata.projectnaptha.com/4.0.0_fast";

const LANG_FILES = [
  { lang: "eng", gzFile: "eng.traineddata.gz", plainFile: "eng.traineddata", minBytes: 1_000_000 },
  { lang: "chi_sim", gzFile: "chi_sim.traineddata.gz", plainFile: "chi_sim.traineddata", minBytes: 1_000_000 }
];

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

async function ensureLang({ lang, gzFile, plainFile, minBytes }) {
  const plainPath = path.join(TARGET_DIR, plainFile);
  if (fs.existsSync(plainPath)) {
    const stat = await fsp.stat(plainPath);
    if (stat.size >= minBytes) {
      const hash = sha256(await fsp.readFile(plainPath));
      console.log(`[tessdata] OK (cached) ${plainFile} (${(stat.size / 1024 / 1024).toFixed(2)} MB, sha256=${hash.slice(0, 16)}...)`);
      return;
    }
  }

  const url = `${BASE_URL.replace(/\/+$/, "")}/${gzFile}`;
  console.log(`[tessdata] Downloading ${lang} from ${url} ...`);
  const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  }
  const gzBuf = Buffer.from(await res.arrayBuffer());
  const plainBuf = zlib.gunzipSync(gzBuf);
  if (plainBuf.length < minBytes) {
    throw new Error(`Downloaded ${plainFile} too small (${plainBuf.length} bytes)`);
  }
  const hash = sha256(plainBuf);
  const tmpPath = `${plainPath}.tmp`;
  await fsp.writeFile(tmpPath, plainBuf);
  await fsp.rename(tmpPath, plainPath);
  console.log(`[tessdata] Saved ${plainFile} (${(plainBuf.length / 1024 / 1024).toFixed(2)} MB, sha256=${hash.slice(0, 16)}...)`);
}

async function main() {
  await fsp.mkdir(TARGET_DIR, { recursive: true });
  for (const item of LANG_FILES) {
    await ensureLang(item);
  }
  console.log(`[tessdata] Ready in ${TARGET_DIR}`);
}

main().catch((err) => {
  console.error("[tessdata] Prefetch failed:", err.message);
  process.exit(1);
});

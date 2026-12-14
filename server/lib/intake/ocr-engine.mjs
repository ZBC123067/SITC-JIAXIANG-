/* SITC JIAXIANG · Free Local Multimodal OCR & 2D Layout Reconstruction Engine (P10-R3)
 * Zero-cost, zero-API-key OCR for images (PNG/JPEG/WebP) and scanned PDFs:
 *   - Tier 1 (macOS): Native Vision + CoreGraphics PDF rasterizer (CPU-safe mode + 4.5s fast circuit-breaker).
 *   - Tier 2 (Cross-platform / Sandbox Fallback): Pure WASM Tesseract.js v7 (eng + chi_sim) with CoreGraphics PDF-to-PNG rasterizer.
 * Reconstructs 2D rows & columnar table grids from OCR/PDF bounding boxes.
 */

import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// Pure CoreGraphics PDF-to-PNG rasterizer + optional Vision OCR (with usesCPUOnly=true for sandbox safety)
const MAC_OCR_AND_RASTER_SWIFT_SRC = `
import Foundation
import Vision
import CoreGraphics
import ImageIO

struct BoxItem: Codable {
    let page: Int
    let text: String
    let x: Double
    let y: Double
    let width: Double
    let height: Double
    let confidence: Double
}

struct OcrOutput: Codable {
    let engine: String
    let pageCount: Int
    let items: [BoxItem]
}

func recognizeCGImage(_ cgImage: CGImage, pageIndex: Int) throws -> [BoxItem] {
    var collected: [BoxItem] = []
    let request = VNRecognizeTextRequest { req, _ in
        guard let observations = req.results as? [VNRecognizedTextObservation] else { return }
        for obs in observations {
            guard let top = obs.topCandidates(1).first else { continue }
            let box = obs.boundingBox
            let x = Double(box.origin.x) * 1000.0
            let y = Double(1.0 - box.origin.y - box.size.height) * 1000.0
            let w = Double(box.size.width) * 1000.0
            let h = Double(box.size.height) * 1000.0
            collected.append(BoxItem(
                page: pageIndex,
                text: top.string,
                x: x,
                y: y,
                width: w,
                height: h,
                confidence: Double(top.confidence)
            ))
        }
    }
    request.recognitionLevel = .accurate
    request.usesCPUOnly = true
    request.usesLanguageCorrection = true
    request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]
    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    try handler.perform([request])
    return collected
}

func rasterizePdfPages(_ fileUrl: URL, maxPages: Int = 4) -> [CGImage] {
    guard let doc = CGPDFDocument(fileUrl as CFURL) else { return [] }
    let limit = min(doc.numberOfPages, maxPages)
    if limit < 1 { return [] }
    var images: [CGImage] = []
    for pageNum in 1...limit {
        guard let page = doc.page(at: pageNum) else { continue }
        let rect = page.getBoxRect(.mediaBox)
        let scale: CGFloat = rect.width >= 1000 ? 1.0 : max(2.0, 1300.0 / max(rect.width, 1.0))
        let width = Int(max(rect.width * scale, 900))
        let height = Int(max(rect.height * scale, 800))
        let colorSpace = CGColorSpaceCreateDeviceRGB()
        guard let ctx = CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { continue }
        ctx.interpolationQuality = .high
        ctx.setFillColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 1.0)
        ctx.fill(CGRect(x: 0, y: 0, width: CGFloat(width), height: CGFloat(height)))
        ctx.saveGState()
        ctx.scaleBy(x: CGFloat(width) / max(rect.width, 1), y: CGFloat(height) / max(rect.height, 1))
        ctx.drawPDFPage(page)
        ctx.restoreGState()
        if let cgImg = ctx.makeImage() {
            images.append(cgImg)
        }
    }
    return images
}

let args = CommandLine.arguments
guard args.count >= 3 else {
    fputs("Usage: mac-ocr <mode:image|pdf|raster_pdf> <path> [outPngPath]\\n", stderr)
    exit(2)
}
let mode = args[1]
let filePath = args[2]
let fileUrl = URL(fileURLWithPath: filePath)

if mode == "raster_pdf" {
    guard args.count >= 4 else { exit(2) }
    let outUrl = URL(fileURLWithPath: args[3]) as CFURL
    let imgs = rasterizePdfPages(fileUrl, maxPages: 1)
    guard let first = imgs.first,
          let dest = CGImageDestinationCreateWithURL(outUrl, "public.png" as CFString, 1, nil) else {
        exit(3)
    }
    CGImageDestinationAddImage(dest, first, nil)
    if !CGImageDestinationFinalize(dest) { exit(4) }
    exit(0)
}

var allItems: [BoxItem] = []
var totalPages = 0

if mode == "pdf" {
    let imgs = rasterizePdfPages(fileUrl, maxPages: 4)
    totalPages = imgs.count
    for (idx, cgImg) in imgs.enumerated() {
        let pageItems = try recognizeCGImage(cgImg, pageIndex: idx + 1)
        allItems.append(contentsOf: pageItems)
    }
} else {
    guard let imgSrc = CGImageSourceCreateWithURL(fileUrl as CFURL, nil),
          let cgImg = CGImageSourceCreateImageAtIndex(imgSrc, 0, nil) else {
        fputs("Failed to decode image\\n", stderr)
        exit(4)
    }
    totalPages = 1
    allItems = try recognizeCGImage(cgImg, pageIndex: 1)
}

let output = OcrOutput(engine: "apple_vision_cpu", pageCount: totalPages, items: allItems)
let data = try JSONEncoder().encode(output)
FileHandle.standardOutput.write(data)
`;

let compiledBinaryPromise = null;
let visionCircuitTripped = false;

async function ensureMacHelperBinary(cacheDir) {
  if (process.platform !== "darwin") return null;
  if (compiledBinaryPromise) return compiledBinaryPromise;

  compiledBinaryPromise = (async () => {
    try {
      await fsp.mkdir(cacheDir, { recursive: true });
      const srcHash = crypto.createHash("sha256").update(MAC_OCR_AND_RASTER_SWIFT_SRC).digest("hex").slice(0, 12);
      const binPath = path.join(cacheDir, `mac-ocr-helper-${srcHash}`);
      const exists = await fsp.stat(binPath).then((s) => s.isFile()).catch(() => false);
      if (exists) return binPath;

      const srcPath = path.join(cacheDir, `mac-ocr-helper-${srcHash}.swift`);
      await fsp.writeFile(srcPath, MAC_OCR_AND_RASTER_SWIFT_SRC, "utf8");
      try {
        await execFileAsync("/usr/bin/swiftc", ["-O", srcPath, "-o", binPath], { timeout: 60_000 });
      } finally {
        await fsp.unlink(srcPath).catch(() => {});
      }
      return binPath;
    } catch {
      compiledBinaryPromise = null;
      return null;
    }
  })();

  return compiledBinaryPromise;
}

/**
 * Group 2D positioned text boxes [{ page, text, x, y, width, height, confidence }]
 * into reading-order visual lines and 2D multi-column table rows.
 */
export function reconstructLayoutFromBoxes(items = []) {
  const valid = items
    .filter((it) => it && String(it.text || "").trim().length > 0)
    .map((it) => ({
      page: Number(it.page || 1),
      text: String(it.text).trim(),
      x: Number(it.x || 0),
      y: Number(it.y || 0),
      width: Math.max(1, Number(it.width || 10)),
      height: Math.max(1, Number(it.height || 12)),
      confidence: Number.isFinite(Number(it.confidence)) ? Number(it.confidence) : 0.9
    }));

  if (!valid.length) {
    return { text: "", rows: [], tables: [], averageConfidence: 0 };
  }

  const byPage = new Map();
  for (const item of valid) {
    if (!byPage.has(item.page)) byPage.set(item.page, []);
    byPage.get(item.page).push(item);
  }

  const allRows = [];
  const textLines = [];

  for (const pageNum of [...byPage.keys()].sort((a, b) => a - b)) {
    const pageItems = byPage.get(pageNum);
    pageItems.sort((a, b) => (a.y + a.height / 2) - (b.y + b.height / 2) || a.x - b.x);

    const visualLines = [];
    for (const box of pageItems) {
      const cy = box.y + box.height / 2;
      let targetLine = null;
      for (let i = visualLines.length - 1; i >= Math.max(0, visualLines.length - 4); i -= 1) {
        const line = visualLines[i];
        const tol = Math.max(line.avgHeight, box.height) * 0.58;
        if (Math.abs(cy - line.centerY) <= tol) {
          targetLine = line;
          break;
        }
      }
      if (targetLine) {
        const n = targetLine.boxes.length;
        targetLine.centerY = (targetLine.centerY * n + cy) / (n + 1);
        targetLine.avgHeight = (targetLine.avgHeight * n + box.height) / (n + 1);
        targetLine.boxes.push(box);
      } else {
        visualLines.push({ centerY: cy, avgHeight: box.height, boxes: [box] });
      }
    }

    visualLines.sort((a, b) => a.centerY - b.centerY);

    for (const line of visualLines) {
      line.boxes.sort((a, b) => a.x - b.x);
      const cells = [];
      let currentCell = null;

      for (const box of line.boxes) {
        const estCharWidth = Math.max(4, box.width / Math.max(1, [...box.text].length));
        if (!currentCell) {
          currentCell = {
            text: box.text,
            rightEdge: box.x + box.width,
            charWidth: estCharWidth
          };
        } else {
          const gap = box.x - currentCell.rightEdge;
          const colSplitThreshold = Math.max(currentCell.charWidth, estCharWidth) * 2.2;
          if (gap > colSplitThreshold) {
            cells.push(currentCell.text.trim());
            currentCell = {
              text: box.text,
              rightEdge: box.x + box.width,
              charWidth: estCharWidth
            };
          } else {
            const needSpace = /[A-Za-z0-9]$/.test(currentCell.text) && /^[A-Za-z0-9]/.test(box.text);
            currentCell.text += `${needSpace ? " " : ""}${box.text}`;
            currentCell.rightEdge = Math.max(currentCell.rightEdge, box.x + box.width);
          }
        }
      }
      if (currentCell && currentCell.text.trim()) {
        cells.push(currentCell.text.trim());
      }

      if (cells.length) {
        allRows.push(cells);
        textLines.push(cells.join("    "));
      }
    }
  }

  const avgConf = valid.reduce((sum, it) => sum + it.confidence, 0) / valid.length;
  return {
    text: textLines.join("\n"),
    rows: allRows,
    tables: allRows.length ? [{ sheetName: "VisualLayout", rows: allRows }] : [],
    averageConfidence: Number(avgConf.toFixed(3))
  };
}

async function runTesseractWasm(imageBuffer, { cacheDir } = {}) {
  const { createWorker } = await import("tesseract.js");
  const langCache = cacheDir ? path.join(cacheDir, "tessdata") : undefined;
  if (langCache) await fsp.mkdir(langCache, { recursive: true }).catch(() => {});
  const worker = await createWorker(["eng", "chi_sim"], 1, langCache ? { cachePath: langCache } : {});
  try {
    const { data } = await worker.recognize(imageBuffer);
    const items = [];
    const wordList = data?.words || [];
    if (wordList.length > 0) {
      for (const w of wordList) {
        const txt = String(w.text || "").trim();
        if (!txt) continue;
        const b = w.bbox || { x0: 0, y0: 0, x1: 40, y1: 18 };
        items.push({
          page: 1,
          text: txt,
          x: Number(b.x0 || 0),
          y: Number(b.y0 || 0),
          width: Math.max(1, Number((b.x1 || 0) - (b.x0 || 0))),
          height: Math.max(1, Number((b.y1 || 0) - (b.y0 || 0))),
          confidence: Number(w.confidence || data.confidence || 78) / 100
        });
      }
    } else {
      for (const line of data?.lines || []) {
        const txt = String(line.text || "").trim();
        if (!txt) continue;
        const b = line.bbox || { x0: 0, y0: 0, x1: 100, y1: 20 };
        items.push({
          page: 1,
          text: txt,
          x: Number(b.x0 || 0),
          y: Number(b.y0 || 0),
          width: Math.max(1, Number((b.x1 || 0) - (b.x0 || 0))),
          height: Math.max(1, Number((b.y1 || 0) - (b.y0 || 0))),
          confidence: Number(line.confidence || data.confidence || 78) / 100
        });
      }
    }
    if (!items.length && data?.text) {
      const rawText = String(data.text).trim();
      const rows = rawText.split(/\r?\n/).map((l) => [l.trim()]).filter((r) => r[0]);
      return {
        engine: "tesseract_wasm_v7",
        pageCount: 1,
        text: rawText,
        rows,
        tables: rows.length ? [{ sheetName: "OCR", rows }] : [],
        averageConfidence: Number(((data.confidence || 75) / 100).toFixed(3))
      };
    }
    const layout = reconstructLayoutFromBoxes(items);
    return {
      engine: "tesseract_wasm_v7",
      pageCount: 1,
      ...layout
    };
  } finally {
    await worker.terminate().catch(() => {});
  }
}

/**
 * Run local free OCR on an image buffer (PNG/JPEG/WebP) or scanned PDF buffer.
 * Ephemeral files are strictly unlinked in `finally`.
 */
export async function runLocalOcr(buffer, {
  mode = "image",
  ext = ".png",
  cacheDir = path.join(process.cwd(), "server/.cache")
} = {}) {
  const macBin = await ensureMacHelperBinary(cacheDir);

  if (macBin && !visionCircuitTripped) {
    const randId = crypto.randomBytes(12).toString("hex");
    const safeExt = /^[.][a-z0-9]{2,5}$/i.test(ext) ? ext : (mode === "pdf" ? ".pdf" : ".png");
    const tmpFile = path.join(os.tmpdir(), `sitc-ocr-${randId}${safeExt}`);
    try {
      await fsp.writeFile(tmpFile, buffer, { mode: 0o600 });
      const { stdout } = await execFileAsync(macBin, [mode === "pdf" ? "pdf" : "image", tmpFile], {
        timeout: 1_800,
        killSignal: "SIGKILL",
        maxBuffer: 12 * 1024 * 1024
      });
      const parsed = JSON.parse(stdout);
      const layout = reconstructLayoutFromBoxes(parsed.items || []);
      if (layout.text.trim().length > 0) {
        return {
          engine: parsed.engine || "apple_vision_cpu",
          pageCount: parsed.pageCount || 1,
          ...layout
        };
      }
    } catch {
      // Sandbox blocked Vision XPC daemon -> trip fast circuit-breaker and use pure WASM Tesseract.js
      visionCircuitTripped = true;
    } finally {
      await fsp.unlink(tmpFile).catch(() => {});
    }
  }

  // Fallback for Scanned PDF: rasterize PDF page to PNG via pure CoreGraphics (zero XPC), then OCR with WASM Tesseract.js
  if (mode === "pdf") {
    if (macBin) {
      const randId = crypto.randomBytes(12).toString("hex");
      const tmpPdf = path.join(os.tmpdir(), `sitc-scan-${randId}.pdf`);
      const tmpPng = path.join(os.tmpdir(), `sitc-scan-${randId}.png`);
      try {
        await fsp.writeFile(tmpPdf, buffer, { mode: 0o600 });
        await execFileAsync(macBin, ["raster_pdf", tmpPdf, tmpPng], { timeout: 6_000 });
        const pngBuf = await fsp.readFile(tmpPng);
        return await runTesseractWasm(pngBuf, { cacheDir });
      } catch {
        return { engine: "pdf_scan_fallback_empty", pageCount: 0, text: "", rows: [], tables: [], averageConfidence: 0 };
      } finally {
        await fsp.unlink(tmpPdf).catch(() => {});
        await fsp.unlink(tmpPng).catch(() => {});
      }
    }
    return { engine: "pdf_scan_no_rasterizer", pageCount: 0, text: "", rows: [], tables: [], averageConfidence: 0 };
  }

  return runTesseractWasm(buffer, { cacheDir });
}

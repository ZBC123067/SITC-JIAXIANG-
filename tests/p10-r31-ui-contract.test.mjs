import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const appJs = fs.readFileSync(path.join(ROOT, "assets/sitc-live-app.js"), "utf8");
const showcaseJs = fs.readFileSync(path.join(ROOT, "assets/showcase-ui.js"), "utf8");
const showcaseCss = fs.readFileSync(path.join(ROOT, "assets/showcase-ui.css"), "utf8");
const draftJs = fs.readFileSync(path.join(ROOT, "assets/shipment-draft.js"), "utf8");
const swJs = fs.readFileSync(path.join(ROOT, "service-worker.js"), "utf8");
const manifestJson = fs.readFileSync(path.join(ROOT, "manifest.webmanifest"), "utf8");

test("P10-R3.1 C7 & H1: Zero legacy demo B/L numbers, zero dev jargon, and zero prices in user-facing UI", () => {
  // Zero legacy hardcoded demo B/L & container numbers across primary UI files
  for (const [name, content] of [["index.html", html], ["sitc-live-app.js", appJs], ["showcase-ui.js", showcaseJs]]) {
    assert.ok(!content.includes("SITBBNGG261003"), `${name} must not contain legacy demo B/L SITBBNGG261003`);
    assert.ok(!content.includes("TRHU8782271"), `${name} must not contain legacy demo container TRHU8782271`);
    assert.ok(!content.includes("P10-R4"), `${name} must not contain dev jargon P10-R4`);
    assert.ok(!content.includes("待接入运价库"), `${name} must not contain dev jargon 待接入运价库`);
  }
  assert.ok(!draftJs.includes("P10-R4"), "shipment-draft.js must not expose P10-R4 to users");
  assert.ok(!draftJs.includes("待接入运价库"), "shipment-draft.js must not expose 待接入运价库 to users");
  assert.ok(!html.includes("P3 接入中"), "index.html must not expose P3 接入中");
  assert.ok(!html.includes("船期与运价"), "index.html must not expose 船期与运价");
  assert.ok(!manifestJson.includes("船期与运价"), "manifest.webmanifest must not expose 船期与运价");
});

test("P10-R3.1 C1–C6, D, E, H6: Required Showcase UI structures, Contact Port drawer, Timeline dock, Tracking 2.0 & SW v30 are wired", () => {
  // Desktop 2-column stage & horizontal timeline dock
  assert.ok(html.includes('id="sxRightStage"'));
  assert.ok(html.includes('id="sxTimelineDock"'));
  assert.ok(html.includes('id="sxTimelineTrack"'));
  assert.ok(html.includes('id="sxMapDisclaimer"'));
  assert.ok(html.includes("根据官方船期推算的预估位置，非实时定位"));

  // Segmented control (Direct / Transshipment)
  assert.ok(html.includes('id="scheduleSegmented"'));
  assert.ok(html.includes('id="segDirectBtn"'));
  assert.ok(html.includes('id="segTransferBtn"'));

  // Contact port drawer & WeChat-safe copy fallback modal
  assert.ok(html.includes('id="contactPortTopBtn"'));
  assert.ok(html.includes('id="contactPortPanel"'));
  assert.ok(html.includes('id="sxCopyFallbackModal"'));
  assert.ok(showcaseJs.includes("safeCopyText"));
  assert.ok(showcaseJs.includes("execCommand"));

  // Unified Tracking 2.0 UI (single + batch + file upload + 3-sheet xlsx export)
  assert.ok(html.includes('id="blBatchUnifiedInput"'));
  assert.ok(html.includes('id="trackingUploadFileBtn"'));
  assert.ok(html.includes('id="trackingExportXlsxBtn"'));
  assert.ok(html.includes('id="trackingProgressWrap"'));
  assert.ok(showcaseJs.includes("api/tracking/query"));
  assert.ok(showcaseJs.includes("api/export/tracking-xlsx"));

  // CSS tokens & responsive rules
  assert.ok(showcaseCss.includes("tabular-nums"));
  assert.ok(showcaseCss.includes("prefers-reduced-motion"));
  assert.ok(showcaseCss.includes("env(safe-area-inset-bottom)"));
  assert.ok(showcaseCss.includes(".sx-basemap-fallback"));

  // Service worker upgraded to v32 & relative paths for GitHub Pages /SITC-JIAXIANG-/ sub-path
  assert.ok(swJs.includes("sitc-jiaxiang-mobile-shell-v32"));
  assert.ok(swJs.includes("./assets/showcase-ui.js"));
  assert.ok(swJs.includes("./assets/config/port-contacts.json"));

  // P10-R3.2/R3.3 Owner polish contracts: weekly spans 一周内-五周内, start date left of 1w, docked sim bar, table-only dock, vessel jump, no 全部航次
  for (const wk of ['data-preset-key="1w">一周内', 'data-preset-key="2w">两周内', 'data-preset-key="3w">三周内', 'data-preset-key="4w">四周内', 'data-preset-key="5w">五周内']) {
    assert.ok(html.includes(wk), `index.html should have weekly span ${wk}`);
  }
  assert.ok(html.indexOf('id="toggleCustomDateBtn"') < html.indexOf('data-preset-key="1w"'), "起始日 button must sit to the left of 一周内");
  assert.ok(html.includes("sx-sim-docked"), "Simulation bar should be docked outside map canvas");
  assert.ok(!html.includes('id="sxTlModeTimelineBtn"'), "Horizontal timeline toggle should be removed (table-only dock)");
  assert.ok(appJs.includes("jumpToVesselMovement"), "Vessel names should jump directly into Vessel Movement");
  assert.ok(!appJs.includes("全部航次 ("), "Vessel Movement should not render 全部航次 pill");
});

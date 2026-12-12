import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = "/Users/charles/.gemini/antigravity/scratch/SITC-JIAXIANG-";
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const appJs = fs.readFileSync(path.join(ROOT, "assets/sitc-live-app.js"), "utf8");
const mobileCss = fs.readFileSync(path.join(ROOT, "assets/mobile-v2.css"), "utf8");
const mobileJs = fs.readFileSync(path.join(ROOT, "assets/mobile-v2.js"), "utf8");

test("P10-R1 P0: DOM restructures query form, moves #cvmRouteCard to details, hides P3 advanced inputs, moves Excel export to toolbar", () => {
  const formStart = html.indexOf('<form id="scheduleForm">');
  const formEnd = html.indexOf("</form>", formStart);
  assert.ok(formStart > 0 && formEnd > formStart, "#scheduleForm must exist");
  const formHtml = html.slice(formStart, formEnd);

  assert.equal(formHtml.includes('id="cvmRouteCard"'), false, "#cvmRouteCard must be moved out of #scheduleForm");
  assert.equal(formHtml.includes('id="exportScheduleExcelButton"'), false, "#exportScheduleExcelButton must be moved to results toolbar");
  assert.ok(formHtml.includes('id="swapPortsButton"'), "#swapPortsButton must sit inside route selector");
  assert.ok(formHtml.includes('id="advancedQueryPanel"'), "#advancedQueryPanel must wrap agreement/rate options");
  assert.ok(formHtml.includes('id="customDatePanel"'), "#customDatePanel must exist for atomic custom dates");

  const floatStart = html.indexOf('<aside class="floating-card" id="floatingCard"');
  const floatEnd = html.indexOf("</aside>", floatStart);
  assert.ok(floatStart > 0 && floatEnd > floatStart);
  const floatHtml = html.slice(floatStart, floatEnd);

  assert.ok(floatHtml.includes('id="cvmRouteCard"'), "#cvmRouteCard must reside inside #floatingCard detail context");
  assert.ok(floatHtml.includes('id="floatTimeline"'), "#floatTimeline must exist inside #floatingCard");
  assert.ok(floatHtml.includes('class="float-p3-collapse"'), "Unlaunched P3 tariff/booking block must be collapsed at bottom of #floatingCard");
  assert.ok(floatHtml.indexOf('id="floatTimingGrid"') < floatHtml.indexOf('id="floatP3Collapse"'), "Schedule ETD/ETA must precede collapsed P3 tariff block");

  const toolbarIdx = html.indexOf('id="scheduleToolbar"');
  assert.ok(toolbarIdx > formEnd, "#scheduleToolbar must appear after #scheduleForm");
  const toolbarSlice = html.slice(toolbarIdx, toolbarIdx + 1200);
  assert.ok(toolbarSlice.includes('id="sortSchedulesSelect"'), "#sortSchedulesSelect must sit in results toolbar");
  assert.ok(toolbarSlice.includes('id="exportScheduleExcelButton"'), "#exportScheduleExcelButton must sit in results toolbar");
});

test("P10-R1 P1/P2/P3: frontend implements compact cards, atomic swap/date handling, independent recent & favorites, keyboard shortcuts, and mobile Bottom Sheet", () => {
  assert.ok(appJs.includes("function swapPortsAtomic()"), "swapPortsAtomic helper must exist");
  assert.ok(appJs.includes('const STORAGE_RECENT_KEY = "sitc-recent-queries-v1"'));
  assert.ok(appJs.includes('const STORAGE_FAV_KEY = "sitc-favorite-routes-v1"'));
  assert.ok(appJs.includes('const STORAGE_LAST_KEY = "sitc-last-query-v1"'));
  assert.ok(appJs.includes("function sortSchedulesList("), "Local sort helper must exist");
  assert.ok(appJs.includes("function computePresetDates("), "Date quick preset helper must exist");
  assert.ok(appJs.includes('e.key.toLowerCase() === "k"'), "Cmd/Ctrl+K focus shortcut must exist");
  assert.ok(appJs.includes('e.key.toLowerCase() === "s"'), "Alt+S swap shortcut must exist");
  assert.ok(appJs.includes("function setFloatingCardVisible("), "Floating sheet backdrop sync helper must exist");
  assert.equal(appJs.includes('card.classList.toggle("open", selected)'), false, "Cards must not force-expand inline timeline on selection by default");

  assert.ok(mobileCss.includes(".floating-sheet-backdrop.show"), "Mobile bottom sheet backdrop style must exist");
  assert.ok(mobileCss.includes(".mobile-install-banner{\n    display:none!important;") || mobileCss.includes(".mobile-install-banner{display:none!important"), "Mobile install banner must not float over content");
  assert.equal(mobileJs.includes('cvmCard.hidden = mobileQuery.matches'), false, "Detail #cvmRouteCard must remain visible inside mobile detail sheet");
});

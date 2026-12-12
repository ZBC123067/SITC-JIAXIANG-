import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  INTENT_STATES,
  VERIFIED_PORT_ALIASES,
  localTodayIso,
  normalizeIntentInput,
  damerauLevenshtein,
  resolvePortExpression,
  resolveDateIntent,
  resolvePreferences,
  parseSearchIntent
} from "../assets/intent-search.js";

const ROOT = "/Users/charles/.gemini/antigravity/scratch/SITC-JIAXIANG-";
const portCoordsJson = JSON.parse(fs.readFileSync(path.join(ROOT, "server/data/port-coordinates.json"), "utf8"));
const PORTS_MAP = portCoordsJson.ports || portCoordsJson;

let ACTIVE_PORTS = new Set();
let SNAPSHOT_PORTS_MAP = PORTS_MAP;
const snapshotPath = path.join(ROOT, "server/.cache/sitc-snapshot.json");
if (fs.existsSync(snapshotPath)) {
  const snap = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
  if (snap.ports && Object.keys(snap.ports).length) SNAPSHOT_PORTS_MAP = snap.ports;
  for (const v of snap.voyages || []) {
    for (const c of v.port_calls || v.ports || []) {
      const code = String(c?.portCode || c?.port_code || "").toUpperCase();
      if (code) ACTIVE_PORTS.add(code);
    }
  }
}

const TODAY = "2026-12-12"; // Saturday

function parse(q, extra = {}) {
  return parseSearchIntent(q, {
    portsMap: PORTS_MAP,
    activePortCodes: ACTIVE_PORTS,
    todayIso: TODAY,
    ...extra
  });
}

test("P10-R2 States & Input Normalizer handle CN/EN punctuation, whitespace, and 8 required states", () => {
  assert.deepEqual(Object.keys(INTENT_STATES).sort(), [
    "COMPLETE",
    "EMPTY",
    "ERROR",
    "NEEDS_CONFIRMATION",
    "PARSING",
    "PARTIAL",
    "READY",
    "SEARCHING"
  ]);
  assert.equal(normalizeIntentInput("  ＫＵＣＨＩＮＧ　to　上海，　下周！ "), "KUCHING to 上海, 下周!");
  assert.equal(damerauLevenshtein("shanghai", "shaghai"), 1);
});

test("P10-R2 Port Resolver: exact verified aliases & codes resolve deterministically against SITC registry", () => {
  assert.equal(resolvePortExpression("Kuching", PORTS_MAP, ACTIVE_PORTS).portCode, "MYKCH");
  assert.equal(resolvePortExpression("KCH", PORTS_MAP, ACTIVE_PORTS).portCode, "MYKCH");
  assert.equal(resolvePortExpression("Pusan", PORTS_MAP, ACTIVE_PORTS).portCode, "KRPUS");
  assert.equal(resolvePortExpression("Busan", PORTS_MAP, ACTIVE_PORTS).portCode, "KRPUS");
  assert.equal(resolvePortExpression("Saigon", PORTS_MAP, ACTIVE_PORTS).portCode, "VNSGN");
  assert.equal(resolvePortExpression("Ho Chi Minh", PORTS_MAP, ACTIVE_PORTS).portCode, "VNSGN");
  assert.equal(resolvePortExpression("SGP", PORTS_MAP, ACTIVE_PORTS).portCode, "SGSIN");
  assert.equal(resolvePortExpression("TYO", PORTS_MAP, ACTIVE_PORTS).portCode, "JPTYO");
  assert.equal(resolvePortExpression("HK", PORTS_MAP, ACTIVE_PORTS).portCode, "HKHKG");
  assert.equal(resolvePortExpression("Shanghai", PORTS_MAP, ACTIVE_PORTS).portCode, "CNSHA");
  assert.equal(resolvePortExpression("上海", PORTS_MAP, ACTIVE_PORTS).portCode, "CNSHA");
  assert.equal(resolvePortExpression("巴生港", PORTS_MAP, ACTIVE_PORTS).portCode, "MYPKG");
  assert.equal(resolvePortExpression("巴生西港", PORTS_MAP, ACTIVE_PORTS).portCode, "MYWSP");

  // CNSHA vs CNSHG: must resolve via UN/LOCODE vs SITC City Alias identity at identical coords even with empty activePortSet
  const shanghaiNoActive = resolvePortExpression("上海", PORTS_MAP, new Set());
  assert.equal(shanghaiNoActive.status, "resolved");
  assert.equal(shanghaiNoActive.portCode, "CNSHA");

  assert.ok(VERIFIED_PORT_ALIASES.PUSAN.codes.includes("KRPUS"));
  assert.ok(VERIFIED_PORT_ALIASES.SAIGON.codes.includes("VNSGN"));
  assert.ok(VERIFIED_PORT_ALIASES.PKL.codes.includes("MYPKG") && VERIFIED_PORT_ALIASES.PKL.codes.includes("MYWSP"));
});

test("P10-R2.1 Audit A: Multi-terminal / alias collisions require NEEDS_CONFIRMATION identically across 135-port registry and 87-port live snapshot", () => {
  const mustBeAmbiguous = [
    ["Cat Lai", ["VNSGN", "VNCLI"]],
    ["吉莱", ["VNSGN", "VNCLI"]],
    ["天津", ["CNTXG", "CNTSN"]],
    ["Tianjin", ["CNTXG", "CNTSN"]],
    ["曼谷", ["THBKK", "THBMT"]],
    ["Bangkok", ["THBKK", "THBMT"]],
    ["巴淡", ["IDBAT", "IDBTH"]],
    ["Batam", ["IDBAT", "IDBTH"]],
    ["泉州", ["CNQZJ", "CNSHH"]],
    ["马尼拉", ["PHMNS", "PHMNN"]]
  ];
  for (const [label, expectedCodes] of mustBeAmbiguous) {
    for (const [modeName, mapObj] of [["full_135_registry", PORTS_MAP], ["snapshot_87_ports", SNAPSHOT_PORTS_MAP]]) {
      const res = resolvePortExpression(label, mapObj, ACTIVE_PORTS);
      assert.equal(res.status, "ambiguous", `"${label}" on ${modeName} must be ambiguous (never resolved or not_found)`);
      assert.equal(res.portCode, null);
      const gotCodes = res.candidates.map((c) => c.port_code);
      for (const ec of expectedCodes) {
        assert.ok(gotCodes.includes(ec), `"${label}" on ${modeName} must include ${ec}, got ${gotCodes}`);
      }
    }
  }
});

test("P10-R2 Strict Disambiguation & Fuzzy Confirmation: NEVER auto-selects ambiguous terminals, shared suffixes, or typos", () => {
  for (const q of ["巴生", "Port Klang", "PKL", "Klang"]) {
    const res = resolvePortExpression(q, PORTS_MAP, ACTIVE_PORTS);
    assert.equal(res.status, "ambiguous", `"${q}" must remain ambiguous`);
    assert.equal(res.portCode, null);
    const codes = res.candidates.map((c) => c.port_code);
    assert.ok(codes.includes("MYPKG") && codes.includes("MYWSP"), `"${q}" must surface both MYPKG and MYWSP`);
  }

  // NSA only has CNNSA in the verified 135-port registry; TXG collides between CNTXG & TWTXG
  const nsa = resolvePortExpression("NSA", PORTS_MAP, ACTIVE_PORTS);
  assert.equal(nsa.status, "resolved");
  assert.equal(nsa.portCode, "CNNSA");

  const txg = resolvePortExpression("TXG", PORTS_MAP, ACTIVE_PORTS);
  assert.equal(txg.status, "ambiguous");
  assert.ok(txg.candidates.some((c) => c.port_code === "CNTXG"));
  assert.ok(txg.candidates.some((c) => c.port_code === "TWTXG"));

  const batam = resolvePortExpression("巴淡", PORTS_MAP, ACTIVE_PORTS);
  assert.equal(batam.status, "ambiguous");
  assert.ok(batam.candidates.some((c) => c.port_code === "IDBAT"));
  assert.ok(batam.candidates.some((c) => c.port_code === "IDBTH"));

  const typo = resolvePortExpression("Shaghai", PORTS_MAP, ACTIVE_PORTS);
  assert.equal(typo.status, "fuzzy_suggestion");
  assert.equal(typo.portCode, null, "Single-char typo must never auto-resolve");
  assert.ok(typo.candidates.some((c) => c.port_code === "CNSHA"), "Fuzzy suggestion must offer CNSHA");

  const typoFull = parse("Shaghai");
  assert.equal(typoFull.state, INTENT_STATES.NEEDS_CONFIRMATION);
  assert.equal(typoFull.originPortCode, null);

  const nowhere = parse("Atlantis to CNSHA");
  assert.equal(nowhere.state, INTENT_STATES.NEEDS_CONFIRMATION);
  assert.equal(nowhere.originPortCode, null);
});

test("P10-R2 Natural Language Intent Queries (CN / EN / Mixed)", () => {
  const q1 = parse("古晋到上海");
  assert.equal(q1.state, INTENT_STATES.READY);
  assert.equal(q1.originPortCode, "MYKCH");
  assert.equal(q1.destinationPortCode, "CNSHA");
  assert.equal(q1.dateResolution.dateSpecified, false);

  const q2 = parse("古晋到上海，下周");
  assert.equal(q2.state, INTENT_STATES.READY);
  assert.equal(q2.originPortCode, "MYKCH");
  assert.equal(q2.destinationPortCode, "CNSHA");
  assert.equal(q2.departureDateFrom, "2026-12-14");
  assert.equal(q2.departureDateTo, "2026-12-20");

  const q3 = parse("巴生到香港，下周");
  assert.equal(q3.state, INTENT_STATES.NEEDS_CONFIRMATION);
  assert.equal(q3.originPortCode, null);
  assert.equal(q3.destinationPortCode, "HKHKG");
  assert.equal(q3.departureDateFrom, "2026-12-14");
  assert.equal(q3.departureDateTo, "2026-12-20");
  assert.equal(q3.confirmationPrompts[0].role, "origin");

  const q4 = parse("蛇口到东京，12月20日以后");
  assert.equal(q4.state, INTENT_STATES.READY);
  assert.equal(q4.originPortCode, "CNSHK");
  assert.equal(q4.destinationPortCode, "JPTYO");
  assert.equal(q4.departureDateFrom, "2026-12-20");
  assert.equal(q4.departureDateTo, "2027-02-03");

  const q5 = parse("上海到古晋，未来45天");
  assert.equal(q5.state, INTENT_STATES.READY);
  assert.equal(q5.originPortCode, "CNSHA");
  assert.equal(q5.destinationPortCode, "MYKCH");
  assert.equal(q5.departureDateFrom, "2026-12-12");
  assert.equal(q5.departureDateTo, "2027-01-26");

  const q6 = parse("古晋到上海，只看直达");
  assert.equal(q6.state, INTENT_STATES.READY);
  assert.equal(q6.routePreference, "direct_only");

  const q7 = parse("古晋到上海，最快到达");
  assert.equal(q7.state, INTENT_STATES.READY);
  assert.equal(q7.sortPreference, "eta_asc");

  const q8 = parse("Kuching to Shanghai next week");
  assert.equal(q8.state, INTENT_STATES.READY);
  assert.equal(q8.originPortCode, "MYKCH");
  assert.equal(q8.destinationPortCode, "CNSHA");
  assert.equal(q8.departureDateFrom, "2026-12-14");
  assert.equal(q8.departureDateTo, "2026-12-20");

  const q9 = parse("Port Klang to Hong Kong");
  assert.equal(q9.state, INTENT_STATES.NEEDS_CONFIRMATION);
  assert.equal(q9.destinationPortCode, "HKHKG");

  const q10 = parse("KCH to SHA");
  assert.equal(q10.state, INTENT_STATES.READY);
  assert.equal(q10.originPortCode, "MYKCH");
  assert.equal(q10.destinationPortCode, "CNSHA");

  const q11 = parse("MYKCH CNSHA");
  assert.equal(q11.state, INTENT_STATES.READY);
  assert.equal(q11.originPortCode, "MYKCH");
  assert.equal(q11.destinationPortCode, "CNSHA");

  const q12 = parse("Kuching 到上海 next week");
  assert.equal(q12.state, INTENT_STATES.READY);
  assert.equal(q12.originPortCode, "MYKCH");
  assert.equal(q12.destinationPortCode, "CNSHA");
  assert.equal(q12.departureDateFrom, "2026-12-14");
  assert.equal(q12.departureDateTo, "2026-12-20");

  const q13 = parse("KCH to 上海 下周");
  assert.equal(q13.state, INTENT_STATES.READY);
  assert.equal(q13.originPortCode, "MYKCH");
  assert.equal(q13.destinationPortCode, "CNSHA");
  assert.equal(q13.departureDateFrom, "2026-12-14");

  const q14 = parse("巴生到 HKHKG");
  assert.equal(q14.state, INTENT_STATES.NEEDS_CONFIRMATION);
  assert.equal(q14.destinationPortCode, "HKHKG");
});

test("P10-R2 Date Intent Resolver: relative expressions, CN/EN ranges, invalid calendar dates & cross-year ambiguity", () => {
  assert.equal(resolveDateIntent("今天", { todayIso: TODAY }).from, "2026-12-12");
  assert.equal(resolveDateIntent("明天", { todayIso: TODAY }).from, "2026-12-13");
  const thisWeek = resolveDateIntent("本周", { todayIso: TODAY });
  assert.equal(thisWeek.from, "2026-12-12");
  assert.equal(thisWeek.to, "2026-12-13");
  const nextMonth = resolveDateIntent("下个月", { todayIso: TODAY });
  assert.equal(nextMonth.from, "2027-01-01");
  assert.equal(nextMonth.to, "2027-01-31");

  const cnRange = resolveDateIntent("12月20日至12月30日", { todayIso: TODAY });
  assert.equal(cnRange.status, "resolved");
  assert.equal(cnRange.from, "2026-12-20");
  assert.equal(cnRange.to, "2026-12-30");

  const enRange = resolveDateIntent("December 20 to December 30", { todayIso: TODAY });
  assert.equal(enRange.status, "resolved");
  assert.equal(enRange.from, "2026-12-20");
  assert.equal(enRange.to, "2026-12-30");

  const enAfter = resolveDateIntent("After December 20", { todayIso: TODAY });
  assert.equal(enAfter.status, "resolved");
  assert.equal(enAfter.from, "2026-12-20");
  assert.equal(enAfter.to, "2027-02-03");

  // Invalid calendar dates MUST NOT pass silently
  const bad1 = parse("古晋到上海 13月40日");
  assert.equal(bad1.state, INTENT_STATES.NEEDS_CONFIRMATION);
  assert.equal(bad1.dateResolution.status, "invalid");

  const bad2 = parse("Kuching to Shanghai February 30 to March 2");
  assert.equal(bad2.state, INTENT_STATES.NEEDS_CONFIRMATION);
  assert.equal(bad2.dateResolution.status, "invalid");

  // Cross-year or already-past date without explicit year triggers confirmation
  const pastInYear = parse("古晋到上海 12月5日");
  assert.equal(pastInYear.state, INTENT_STATES.NEEDS_CONFIRMATION);
  assert.equal(pastInYear.dateResolution.status, "ambiguous");
  assert.equal(pastInYear.dateResolution.matchType, "cross_year_ambiguity");

  const crossYearRange = parse("古晋到上海 12月20日至1月5日");
  assert.equal(crossYearRange.state, INTENT_STATES.NEEDS_CONFIRMATION);
  assert.equal(crossYearRange.dateResolution.status, "ambiguous");
});

test("P10-R2.1 Audit B: Leap-year, year-end, month-end, Sunday/Monday next_week, ISO single-date & localTodayIso calendar accuracy", () => {
  // Simulate midnight+08:00 timestamp where UTC date lags local calendar date
  const fakeLocal = { getFullYear: () => 2026, getMonth: () => 11, getDate: () => 13 };
  assert.equal(localTodayIso(fakeLocal), "2026-12-13");

  // Year-end 2026-12-31
  assert.equal(resolveDateIntent("今天", { todayIso: "2026-12-31" }).from, "2026-12-31");
  assert.equal(resolveDateIntent("明天", { todayIso: "2026-12-31" }).from, "2027-01-01");
  const yeWeek = resolveDateIntent("本周", { todayIso: "2026-12-31" }); // Thursday
  assert.equal(yeWeek.from, "2026-12-31");
  assert.equal(yeWeek.to, "2027-01-03");
  const yeNextWeek = resolveDateIntent("下周", { todayIso: "2026-12-31" });
  assert.equal(yeNextWeek.from, "2027-01-04");
  assert.equal(yeNextWeek.to, "2027-01-10");
  const yeNextMonth = resolveDateIntent("下个月", { todayIso: "2026-12-31" });
  assert.equal(yeNextMonth.from, "2027-01-01");
  assert.equal(yeNextMonth.to, "2027-01-31");

  // Sunday vs Monday strict Mon-Sun week boundaries
  const sunNext = resolveDateIntent("下周", { todayIso: "2026-12-13" });
  assert.equal(sunNext.from, "2026-12-14");
  assert.equal(sunNext.to, "2026-12-20");
  const monNext = resolveDateIntent("下周", { todayIso: "2026-12-14" });
  assert.equal(monNext.from, "2026-12-21");
  assert.equal(monNext.to, "2026-12-27");

  // Leap-year handling: 2028年2月29日 valid from non-leap 2026; 2026年2月29日 invalid; 2月29日 past in 2024 doesn't emit 2025-02-29
  const leapFuture = parse("古晋到上海 2028年2月29日");
  assert.equal(leapFuture.state, INTENT_STATES.READY);
  assert.equal(leapFuture.departureDateFrom, "2028-02-29");
  const nonLeapBad = parse("古晋到上海 2026年2月29日");
  assert.equal(nonLeapBad.state, INTENT_STATES.NEEDS_CONFIRMATION);
  assert.equal(nonLeapBad.dateResolution.status, "invalid");
  const passedLeap = parseSearchIntent("古晋到上海 2月29日", { portsMap: PORTS_MAP, todayIso: "2024-12-12" });
  assert.equal(passedLeap.state, INTENT_STATES.NEEDS_CONFIRMATION);
  assert.equal(passedLeap.dateResolution.candidates.length, 0);

  // Single ISO date valid vs invalid
  const isoSingle = parse("古晋到上海 2026-12-20");
  assert.equal(isoSingle.state, INTENT_STATES.READY);
  assert.equal(isoSingle.departureDateFrom, "2026-12-20");
  const isoBad = parse("古晋到上海 2026-02-30");
  assert.equal(isoBad.state, INTENT_STATES.NEEDS_CONFIRMATION);
  assert.equal(isoBad.dateResolution.status, "invalid");
});

test("P10-R2 Edge cases: empty, single-port, missing POD, same-port, preference-only, and max 5 suggestions cap", () => {
  assert.equal(parse("").state, INTENT_STATES.EMPTY);

  const singlePort = parse("古晋");
  assert.equal(singlePort.state, INTENT_STATES.PARSING);
  assert.equal(singlePort.originPortCode, "MYKCH");
  assert.equal(singlePort.destinationPortCode, null);

  const trailingTo = parse("古晋到");
  assert.equal(trailingTo.state, INTENT_STATES.PARSING);
  assert.equal(trailingTo.originPortCode, "MYKCH");
  assert.equal(trailingTo.destinationPortCode, null);

  const samePort = parse("上海到上海");
  assert.equal(samePort.state, INTENT_STATES.NEEDS_CONFIRMATION);
  assert.equal(samePort.confirmationPrompts[0].type, "same_port");

  const prefDirect = resolvePreferences("Direct only");
  assert.equal(prefDirect.routePreference, "direct_only");
  const prefFast = resolvePreferences("Fastest arrival");
  assert.equal(prefFast.sortPreference, "eta_asc");

  const lotsRecent = Array.from({ length: 10 }, (_, i) => ({
    origin: "MYKCH",
    destination: "CNSHA",
    originLabel: `P${i}`,
    destinationLabel: `D${i}`,
    dateFrom: "2026-12-12",
    dateTo: "2027-01-26"
  }));
  const emptyWithManyRecent = parse("", { recentQueries: lotsRecent });
  assert.ok(emptyWithManyRecent.suggestions.length <= 5, "Live suggestions must be capped at 5");
});

test("P10-R2 HTML & Frontend Integration: intent UI containers, state machine helpers, and duplicate-submit guard are wired", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const appJs = fs.readFileSync(path.join(ROOT, "assets/sitc-live-app.js"), "utf8");

  assert.ok(html.includes('id="intentSearchWrap"'));
  assert.ok(html.includes('id="intentSearchInput"'));
  assert.ok(html.includes('id="intentStateBadge"'));
  assert.ok(html.includes('id="intentTokenBar"'));
  assert.ok(html.includes('id="intentConfirmCard"'));
  assert.ok(html.includes('id="intentSuggestList"'));

  assert.ok(appJs.includes('assets/intent-search.js'), "sitc-live-app.js must import intent-search.js");
  assert.ok(appJs.includes("function getEffectiveIntentState()"), "Must define getEffectiveIntentState");
  assert.ok(appJs.includes("async function executeResolvedIntentSearch("), "Must define executeResolvedIntentSearch");
  assert.ok(appJs.includes('state.intent.phase === "SEARCHING"'), "Must guard duplicate submissions during SEARCHING");
  assert.ok(appJs.includes("lastExecutedRawQuery"), "Must guard duplicate submissions after COMPLETE/PARTIAL");
  assert.ok(appJs.includes('state.intent.phase = "ERROR"'), "Must set ERROR state without clearing user input");
});

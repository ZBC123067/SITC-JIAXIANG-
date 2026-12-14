/* SITC JIAXIANG · Unified Shipment Draft Schema, Field Normalizer & Business Validator (P10-R3)
 * Pure JavaScript ESM · Shared across Browser & Node.js · Zero external dependencies.
 * Strictly enforces deterministic port mapping (via SITC verified port registry), multi-container parsing,
 * slash-date disambiguation, 5-core quote eligibility checks, and field-level provenance tracking.
 */

import {
  resolvePortExpression,
  resolveDateIntent,
  localTodayIso,
  addCalendarDays
} from "./intent-search.js";

export const SHIPMENT_DRAFT_SCHEMA_VERSION = "1.0.0";

export const FIELD_STATUS = Object.freeze({
  CONFIRMED: "confirmed",
  AUTO_VERIFIED: "auto_verified",
  NEEDS_CONFIRMATION: "needs_confirmation",
  MISSING: "missing",
  EMPTY: "empty",
  INVALID: "invalid"
});

export const QUOTE_ELIGIBILITY_STATUS = Object.freeze({
  MISSING_CORE_FIELDS: "MISSING_CORE_FIELDS",
  NEEDS_FIELD_CONFIRMATION: "NEEDS_FIELD_CONFIRMATION",
  ELIGIBLE_NO_LIVE_TARIFF: "ELIGIBLE_NO_LIVE_TARIFF",
  ELIGIBLE_READY: "ELIGIBLE_READY"
});

export const CORE_QUOTE_FIELDS = Object.freeze([
  "shipper",
  "container_type",
  "container_quantity",
  "gross_weight",
  "cargo_description"
]);

const COUNTRY_NAME_TO_CODE = Object.freeze({
  MALAYSIA: "MY", "马来西亚": "MY", "西马": "MY", "东马": "MY", MY: "MY",
  CHINA: "CN", "P.R.CHINA": "CN", "P.R. CHINA": "CN", "PR CHINA": "CN", PRC: "CN", "中国": "CN", CN: "CN",
  SINGAPORE: "SG", "新加坡": "SG", SG: "SG",
  VIETNAM: "VN", "VIET NAM": "VN", "越南": "VN", VN: "VN",
  THAILAND: "TH", "泰国": "TH", TH: "TH",
  INDONESIA: "ID", "印度尼西亚": "ID", "印尼": "ID", ID: "ID",
  PHILIPPINES: "PH", "THE PHILIPPINES": "PH", "菲律宾": "PH", PH: "PH",
  CAMBODIA: "KH", "柬埔寨": "KH", KH: "KH",
  BRUNEI: "BN", "BRUNEI DARUSSALAM": "BN", "文莱": "BN", BN: "BN",
  MYANMAR: "MM", BURMA: "MM", "缅甸": "MM", MM: "MM",
  LAOS: "LA", "老挝": "LA", LA: "LA",
  HONGKONG: "HK", "HONG KONG": "HK", "HONG KONG SAR": "HK", "中国香港": "HK", "香港": "HK", HK: "HK",
  TAIWAN: "TW", "TAIWAN, CHINA": "TW", "中国台湾": "TW", "台湾": "TW", TW: "TW",
  MACAU: "MO", MACAO: "MO", "中国澳门": "MO", "澳门": "MO", MO: "MO",
  JAPAN: "JP", "日本": "JP", JP: "JP",
  KOREA: "KR", "SOUTH KOREA": "KR", "REPUBLIC OF KOREA": "KR", "ROK": "KR", "韩国": "KR", KR: "KR",
  INDIA: "IN", "印度": "IN", IN: "IN"
});

const CONTAINER_TYPE_CANONICAL = Object.freeze({
  "20GP": "20GP", "20'GP": "20GP", "20DC": "20GP", "20'DC": "20GP", "20DV": "20GP", "20DRY": "20GP", "20ST": "20GP", "20FT": "20GP", "20'": "20GP",
  "40GP": "40GP", "40'GP": "40GP", "40DC": "40GP", "40'DC": "40GP", "40DV": "40GP", "40DRY": "40GP", "40ST": "40GP", "40FT": "40GP",
  "40HC": "40HC", "40'HC": "40HC", "40HQ": "40HC", "40'HQ": "40HC", "40HIGHCUBE": "40HC",
  "45HC": "45HC", "45HQ": "45HC", "45'HC": "45HC", "45'HQ": "45HC",
  "20RF": "20RF", "20'RF": "20RF", "20REEFER": "20RF",
  "40RH": "40RH", "40'RH": "40RH", "40RF": "40RH", "40RQ": "40RH", "40HCRF": "40RH",
  "20OT": "20OT", "20'OT": "20OT",
  "40OT": "40OT", "40'OT": "40OT", "40OH": "40OT",
  "20FR": "20FR", "20'FR": "20FR",
  "40FR": "40FR", "40'FR": "40FR",
  "20TK": "20TK", "20TANK": "20TK", "20ISO": "20TK", "ISOTANK": "20TK"
});

const EMPTY_PLACEHOLDERS = new Set(["-", "--", "---", "—", "N/A", "NA", "NIL", "NONE", "NULL", "无", "暂无"]);

const MONTH_ABBR_MAP = Object.freeze({
  JAN: 1, JANUARY: 1,
  FEB: 2, FEBRUARY: 2,
  MAR: 3, MARCH: 3,
  APR: 4, APRIL: 4,
  MAY: 5,
  JUN: 6, JUNE: 6,
  JUL: 7, JULY: 7,
  AUG: 8, AUGUST: 8,
  SEP: 9, SEPT: 9, SEPTEMBER: 9,
  OCT: 10, OCTOBER: 10,
  NOV: 11, NOVEMBER: 11,
  DEC: 12, DECEMBER: 12
});

function isValidCalendarYmd(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function formatYmd(year, month, day) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function cleanRawString(val) {
  if (val === null || val === undefined) return "";
  let s = String(val)
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\r\n/g, "\n")
    .trim();
  // Remove OCR-inserted spurious single spaces between adjacent CJK characters (e.g. "巴 生 西 港" -> "巴生西港")
  s = s.replace(/([\u4e00-\u9fff])[ \t]+([\u4e00-\u9fff])/g, "$1$2")
       .replace(/([\u4e00-\u9fff])[ \t]+([\u4e00-\u9fff])/g, "$1$2");
  return s;
}

function isPlaceholderEmpty(rawStr) {
  const s = cleanRawString(rawStr);
  if (!s) return true;
  return EMPTY_PLACEHOLDERS.has(s.toUpperCase());
}

/**
 * Heuristic detector: determines if user input in the unified intake bar
 * should route to P10-R3 Shipment Draft intake vs P10-R2 single-line quick intent search.
 */
export function isStructuredBookingInput(rawText = "") {
  const text = String(rawText || "").trim();
  if (!text) return false;
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length >= 3) return true;

  // Check for booking document field labels or multi-field cargo descriptors even on 1-2 lines
  const kvMatches = text.match(/\b(?:POL|POD|ETD|VVL|VESSEL|SHIPPER|CONSIGNEE|NOTIFY|CARGO\s*DESC|COMMODITY|GROSS\s*WEIGHT|GW|CBM|HS\s*CODE|CONTAINER|PAY\s*TYPE|TRANSPORT\s*TERMS|SHIPPING\s*MARK|PACKAGE)\s*[:：=]/gi);
  if (kvMatches && kvMatches.length >= 2) return true;

  const cnKvMatches = text.match(/(?:起运港|装货港|目的港|卸货港|发货人|收货人|通知人|品名|货描|毛重|体积|箱型|箱量|船名|航次|唛头|海关编码|付款方式)\s*[:：]/g);
  if (cnKvMatches && cnKvMatches.length >= 2) return true;

  // Container pattern + weight/commodity in free-form booking inquiry
  const hasCntr = /\b\d+\s*[*xX×]\s*(?:20|40|45)\s*'?[A-Z]{2}\b/i.test(text);
  const hasWeightOrHs = /\b\d[\d,.]*\s*(?:KGS?|MTS?|TONS?|CBM)\b/i.test(text) || /\bHS\s*(?:CODE)?\s*[:：]?\s*\d{6,10}\b/i.test(text);
  if (lines.length >= 2 || (hasCntr && hasWeightOrHs)) return true;

  return false;
}

/**
 * Strip country suffix & terminal parenthetical hints before calling deterministic port resolver.
 * Example: "PORT KLANG, MALAYSIA" -> portTerm="PORT KLANG", countryHint="MY"
 *          "QINGDAO, CHINA"       -> portTerm="QINGDAO",    countryHint="CN"
 */
export function stripPortCountrySuffix(rawPort = "") {
  const cleaned = cleanRawString(rawPort).replace(/\s+/g, " ");
  if (!cleaned) return { portTerm: "", countryHint: null, terminalHint: null };

  let working = cleaned;
  let countryHint = null;
  let terminalHint = null;

  // Check explicit terminal hints inside parentheses or dashes, e.g. "PORT KLANG (WESTPORTS), MALAYSIA"
  const termMatch = working.match(/\(([^)]+)\)/);
  if (termMatch) {
    const inside = termMatch[1].trim().toUpperCase();
    if (COUNTRY_NAME_TO_CODE[inside]) {
      countryHint = COUNTRY_NAME_TO_CODE[inside];
      working = (working.slice(0, termMatch.index) + " " + working.slice(termMatch.index + termMatch[0].length)).replace(/\s+/g, " ").trim();
    } else if (/NORTH\s*PORT|WEST\s*PORTS?|SOUTH\s*HARBOU?R|NORTH\s*HARBOU?R|CAT\s*LAI|XINGANG|SHIHU|MODERN\s*TERMINAL/i.test(inside)) {
      terminalHint = inside;
      working = (working.slice(0, termMatch.index) + " " + working.slice(termMatch.index + termMatch[0].length)).replace(/\s+/g, " ").trim();
    }
  }

  // Check trailing comma / slash / hyphen country suffix: "PORT KLANG, MALAYSIA" or "QINGDAO - P.R. CHINA"
  const parts = working.split(/\s*(?:,|\/|\s-\s)\s*/).filter(Boolean);
  if (parts.length >= 2) {
    const tail = parts[parts.length - 1].replace(/\.+$/, "").trim().toUpperCase();
    const mappedCountry = COUNTRY_NAME_TO_CODE[tail];
    if (mappedCountry) {
      countryHint = mappedCountry;
      working = parts.slice(0, -1).join(", ").trim();
    }
  }

  // Normalize "HO CHI MINH CITY" -> "HO CHI MINH"
  working = working.replace(/\bHO\s+CHI\s+MINH\s+CITY\b/i, "HO CHI MINH").trim();

  // Apply explicit terminal hint when specified by customer document
  if (terminalHint) {
    if (/WEST\s*PORTS?/i.test(terminalHint) && /KLANG|PKL/i.test(working)) working = "PORT KLANG WEST";
    else if (/NORTH\s*PORT/i.test(terminalHint) && /KLANG|PKL/i.test(working)) working = "NORTHPORT";
    else if (/NORTH\s*HARBOU?R/i.test(terminalHint) && /MANILA/i.test(working)) working = "MANILA NORTH HARBOUR";
    else if (/SOUTH\s*HARBOU?R/i.test(terminalHint) && /MANILA/i.test(working)) working = "MANILA SOUTH HARBOUR";
    else if (/XINGANG/i.test(terminalHint) && /TIANJIN/i.test(working)) working = "CNTXG";
    else if (/SHIHU/i.test(terminalHint) && /QUANZHOU/i.test(working)) working = "CNSHH";
  }

  return { portTerm: working, countryHint, terminalHint };
}

export function normalizeDraftPort(rawValue, role, {
  portsMap = {},
  activePortSet = null,
  sourceId = "src_1",
  aiConfidence = 0.95
} = {}) {
  const raw = cleanRawString(rawValue);
  if (!raw || isPlaceholderEmpty(raw)) {
    return {
      raw: raw || null,
      stripped_port_term: null,
      country_hint: null,
      port_code: null,
      port_name: null,
      port_name_cn: null,
      status: FIELD_STATUS.MISSING,
      confidence: 0,
      reason: role === "origin" ? "缺少起运港 (POL)" : "缺少目的港 (POD)",
      candidates: [],
      source_id: sourceId
    };
  }

  const { portTerm, countryHint } = stripPortCountrySuffix(raw);
  const res = resolvePortExpression(portTerm || raw, portsMap, activePortSet);

  // Cross-verify countryHint if customer explicitly wrote a country name
  if (res.status === "resolved" && res.portCode) {
    const rec = res.candidates?.[0] || portsMap?.[res.portCode] || {};
    const portCountry = String(rec.country_code || res.portCode.slice(0, 2)).toUpperCase();
    const hkTwCnCompatible = countryHint === "CN" && ["CN", "HK", "TW", "MO"].includes(portCountry);
    if (countryHint && portCountry && countryHint !== portCountry && !hkTwCnCompatible) {
      return {
        raw,
        stripped_port_term: portTerm,
        country_hint: countryHint,
        port_code: null,
        port_name: null,
        port_name_cn: null,
        status: FIELD_STATUS.NEEDS_CONFIRMATION,
        confidence: 0.45,
        reason: `资料中“${raw}”的国家 (${countryHint}) 与匹配港口 ${rec.port_name_cn || rec.port_name} (${res.portCode}, ${portCountry}) 不一致，请确认`,
        candidates: res.candidates || [],
        source_id: sourceId
      };
    }

    const lowAiConfidence = Number.isFinite(aiConfidence) && aiConfidence < 0.78;
    if (lowAiConfidence) {
      return {
        raw,
        stripped_port_term: portTerm,
        country_hint: countryHint,
        port_code: null,
        port_name: null,
        port_name_cn: null,
        status: FIELD_STATUS.NEEDS_CONFIRMATION,
        confidence: aiConfidence,
        reason: `识别置信度较低：“${raw}”是否对应 ${rec.port_name_cn || rec.port_name} (${res.portCode})？请确认`,
        candidates: [rec],
        source_id: sourceId
      };
    }

    return {
      raw,
      stripped_port_term: portTerm,
      country_hint: countryHint || portCountry,
      port_code: res.portCode,
      port_name: rec.port_name || res.portCode,
      port_name_cn: rec.port_name_cn || rec.port_name || res.portCode,
      status: FIELD_STATUS.AUTO_VERIFIED,
      confidence: Math.min(res.confidence || 0.96, aiConfidence || 1),
      reason: res.disambiguationNote || null,
      candidates: res.candidates || [],
      source_id: sourceId
    };
  }

  // Filter candidates by countryHint when ambiguous if countryHint narrows them cleanly without losing multi-terminal pairs
  let candidates = res.candidates || [];
  if (countryHint && candidates.length > 1) {
    const filtered = candidates.filter((c) => c.country_code === countryHint);
    if (filtered.length === 1 && res.matchType === "ambiguous_short_code") {
      const only = filtered[0];
      return {
        raw,
        stripped_port_term: portTerm,
        country_hint: countryHint,
        port_code: only.port_code,
        port_name: only.port_name,
        port_name_cn: only.port_name_cn,
        status: FIELD_STATUS.AUTO_VERIFIED,
        confidence: 0.93,
        reason: null,
        candidates: filtered,
        source_id: sourceId
      };
    }
    if (filtered.length >= 1) candidates = filtered;
  }

  const roleLabel = role === "origin" ? "起运港" : "目的港";
  let friendlyReason = res.reason || `请确认${roleLabel}“${raw}”`;
  if (res.matchType === "ambiguous_multi_terminal" || res.matchType === "ambiguous_terminal_alias") {
    friendlyReason = `检测到${roleLabel} ${portTerm || raw} 存在多个港区（${candidates.map((c) => `${c.port_name_cn} ${c.port_code}`).join(" / ")}），请确认`;
  }

  return {
    raw,
    stripped_port_term: portTerm,
    country_hint: countryHint,
    port_code: null,
    port_name: null,
    port_name_cn: null,
    status: FIELD_STATUS.NEEDS_CONFIRMATION,
    confidence: res.confidence || 0.4,
    reason: friendlyReason,
    candidates,
    source_id: sourceId
  };
}

/**
 * Normalize ETD / sailing date with strict DD/MM/YYYY vs MM/DD/YYYY disambiguation
 * and past-date handling against todayIso.
 */
export function normalizeDraftEtd(rawValue, {
  todayIso = localTodayIso(),
  defaultSpanDays = 45,
  sourceId = "src_1"
} = {}) {
  const raw = cleanRawString(rawValue);
  const defaultFrom = todayIso;
  const defaultTo = addCalendarDays(todayIso, defaultSpanDays);

  if (!raw || isPlaceholderEmpty(raw)) {
    return {
      raw: raw || null,
      iso_date: null,
      query_from: defaultFrom,
      query_to: defaultTo,
      date_specified: false,
      status: FIELD_STATUS.EMPTY,
      confidence: 1,
      reason: null,
      candidates: [],
      source_id: sourceId
    };
  }

  // 1. Explicit DD-MMM-YYYY or MMM DD, YYYY (e.g. "11 Dec 2026", "11-DEC-2026", "Dec 11, 2026")
  let m = raw.match(/^(\d{1,2})[\s\-/.]+([A-Za-z]{3,9})[\s\-/.,]+(\d{2,4})$/);
  if (m && MONTH_ABBR_MAP[m[2].toUpperCase()]) {
    const day = Number(m[1]);
    const mo = MONTH_ABBR_MAP[m[2].toUpperCase()];
    const yr = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    if (!isValidCalendarYmd(yr, mo, day)) {
      return {
        raw, iso_date: null, query_from: defaultFrom, query_to: defaultTo, date_specified: true,
        status: FIELD_STATUS.NEEDS_CONFIRMATION, confidence: 0,
        reason: `ETD 日期“${raw}”不是有效的日历日期，请确认查询区间`,
        candidates: [{ from: defaultFrom, to: defaultTo, label: `从今日起查询 (${defaultFrom} ~ ${defaultTo})` }],
        source_id: sourceId
      };
    }
    const iso = formatYmd(yr, mo, day);
    return finalizeResolvedSingleEtd(raw, iso, { todayIso, defaultSpanDays, sourceId, formatNote: "dd_mmm_yyyy" });
  }

  // 2. Numeric A/B/YYYY or A-B-YYYY or A.B.YYYY (where year is last)
  m = raw.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const yr = Number(m[3]);

    const dmyValid = isValidCalendarYmd(yr, b, a); // DD/MM/YYYY -> day=a, month=b
    const mdyValid = isValidCalendarYmd(yr, a, b); // MM/DD/YYYY -> month=a, day=b

    if (!dmyValid && !mdyValid) {
      return {
        raw, iso_date: null, query_from: defaultFrom, query_to: defaultTo, date_specified: true,
        status: FIELD_STATUS.NEEDS_CONFIRMATION, confidence: 0,
        reason: `ETD 日期“${raw}”超出有效日历范围，请确认查询日期`,
        candidates: [{ from: defaultFrom, to: defaultTo, label: `从今日起查询近期航次 (${defaultFrom.slice(5)} ~ ${defaultTo.slice(5)})` }],
        source_id: sourceId
      };
    }

    if (dmyValid && !mdyValid) {
      return finalizeResolvedSingleEtd(raw, formatYmd(yr, b, a), { todayIso, defaultSpanDays, sourceId, formatNote: "dd_mm_yyyy_unambiguous" });
    }
    if (!dmyValid && mdyValid) {
      return finalizeResolvedSingleEtd(raw, formatYmd(yr, a, b), { todayIso, defaultSpanDays, sourceId, formatNote: "mm_dd_yyyy_unambiguous" });
    }

    // Both valid: if a === b (e.g. 12/12/2026), no ambiguity!
    if (a === b) {
      return finalizeResolvedSingleEtd(raw, formatYmd(yr, b, a), { todayIso, defaultSpanDays, sourceId, formatNote: "symmetric_date" });
    }

    // Both <= 12 and a !== b (e.g. "11/12/2026"): strict disambiguation with SEA DD/MM/YYYY priority
    const dmyIso = formatYmd(yr, b, a);
    const mdyIso = formatYmd(yr, a, b);
    const candidates = [];
    const bothOrDmyPast = dmyIso < todayIso;

    if (bothOrDmyPast) {
      candidates.push({
        from: defaultFrom,
        to: defaultTo,
        iso_date: defaultFrom,
        label: `从今日起查询近期船期 (${defaultFrom} ~ ${defaultTo})`
      });
    }
    candidates.push({
      from: dmyIso,
      to: addCalendarDays(dmyIso, 21),
      iso_date: dmyIso,
      label: `${dmyIso} 起 (${ yr }年${b}月${a}日 · 东南亚常用 DD/MM/YYYY)`
    });
    candidates.push({
      from: mdyIso,
      to: addCalendarDays(mdyIso, 21),
      iso_date: mdyIso,
      label: `${mdyIso} 起 (${ yr }年${a}月${b}日 · MM/DD/YYYY)`
    });

    const reason = bothOrDmyPast
      ? `检测到 ETD “${raw}”存在日/月格式歧义（${dmyIso} 或 ${mdyIso}）且早于今日 (${todayIso})，请确认查询日期区间`
      : `检测到 ETD “${raw}”存在日/月顺序歧义，请确认为 ${dmyIso} (DD/MM/YYYY) 还是 ${mdyIso} (MM/DD/YYYY)`;

    return {
      raw,
      iso_date: null,
      query_from: candidates[0].from,
      query_to: candidates[0].to,
      date_specified: true,
      status: FIELD_STATUS.NEEDS_CONFIRMATION,
      confidence: 0.55,
      reason,
      candidates,
      source_id: sourceId
    };
  }

  // 3. Delegate ISO YYYY-MM-DD / Chinese / English date strings to existing deterministic resolveDateIntent
  const resolved = resolveDateIntent(raw, { todayIso, defaultFrom, defaultTo });
  if (resolved.dateSpecified && resolved.status === "resolved" && resolved.from) {
    if (resolved.from < todayIso) {
      return {
        raw,
        iso_date: resolved.from,
        query_from: defaultFrom,
        query_to: defaultTo,
        date_specified: true,
        status: FIELD_STATUS.NEEDS_CONFIRMATION,
        confidence: 0.7,
        reason: `资料中的 ETD (${resolved.from}) 早于今日 (${todayIso})，请确认按今日起查询还是按原日期查询`,
        candidates: [
          { from: defaultFrom, to: defaultTo, iso_date: defaultFrom, label: `从今日起查询近期船期 (${defaultFrom} ~ ${defaultTo})` },
          { from: resolved.from, to: resolved.to || addCalendarDays(resolved.from, 21), iso_date: resolved.from, label: `按资料原日期查询 (${resolved.from} ~ ${resolved.to || addCalendarDays(resolved.from, 21)})` }
        ],
        source_id: sourceId
      };
    }
    return {
      raw,
      iso_date: resolved.from,
      query_from: resolved.from,
      query_to: resolved.to || addCalendarDays(resolved.from, 21),
      date_specified: true,
      status: FIELD_STATUS.AUTO_VERIFIED,
      confidence: 0.96,
      reason: null,
      candidates: [],
      source_id: sourceId
    };
  }

  return {
    raw,
    iso_date: null,
    query_from: defaultFrom,
    query_to: defaultTo,
    date_specified: true,
    status: FIELD_STATUS.NEEDS_CONFIRMATION,
    confidence: 0.4,
    reason: resolved.reason || `未能确定 ETD 日期“${raw}”，请确认查询日期区间`,
    candidates: (resolved.candidates && resolved.candidates.length)
      ? resolved.candidates
      : [{ from: defaultFrom, to: defaultTo, iso_date: defaultFrom, label: `从今日起查询近期船期 (${defaultFrom} ~ ${defaultTo})` }],
    source_id: sourceId
  };
}

function finalizeResolvedSingleEtd(raw, iso, { todayIso, defaultSpanDays, sourceId }) {
  const defaultFrom = todayIso;
  const defaultTo = addCalendarDays(todayIso, defaultSpanDays);
  const windowTo = addCalendarDays(iso, 21);
  if (iso < todayIso) {
    return {
      raw,
      iso_date: iso,
      query_from: defaultFrom,
      query_to: defaultTo,
      date_specified: true,
      status: FIELD_STATUS.NEEDS_CONFIRMATION,
      confidence: 0.75,
      reason: `资料中的 ETD (${iso}) 已早于今日 (${todayIso})，是否从今日起查询近期船期？`,
      candidates: [
        { from: defaultFrom, to: defaultTo, iso_date: defaultFrom, label: `从今日起查询近期船期 (${defaultFrom} ~ ${defaultTo})` },
        { from: iso, to: windowTo, iso_date: iso, label: `按原单日期查询 (${iso} ~ ${windowTo})` }
      ],
      source_id: sourceId
    };
  }
  return {
    raw,
    iso_date: iso,
    query_from: iso,
    query_to: windowTo,
    date_specified: true,
    status: FIELD_STATUS.AUTO_VERIFIED,
    confidence: 0.98,
    reason: null,
    candidates: [],
    source_id: sourceId
  };
}

/**
 * Parse multi-container expressions or structured array into normalized container items.
 * Supports: "9*20GP", "2*20GP + 1*40HC", "2 x 20'GP, 1 x 40'HQ", "20GP*3 / 40HQ*2", "1 X 40RH"
 */
export function parseContainersExpression(rawInput, { sourceId = "src_1" } = {}) {
  if (Array.isArray(rawInput) && rawInput.length > 0) {
    const out = [];
    for (const item of rawInput) {
      if (!item) continue;
      if (typeof item === "string") {
        out.push(...parseContainersExpression(item, { sourceId }));
        continue;
      }
      const rawItem = cleanRawString(item.raw || `${item.container_quantity || item.quantity || ""}*${item.container_type || item.type || ""}`);
      const cType = normalizeContainerTypeToken(item.container_type || item.type || "");
      const qty = Number(item.container_quantity ?? item.quantity);
      if (cType && Number.isInteger(qty) && qty > 0) {
        out.push({
          raw: rawItem || `${qty}*${cType}`,
          container_type: cType,
          container_quantity: qty,
          status: FIELD_STATUS.AUTO_VERIFIED,
          confidence: item.confidence ?? 0.96,
          source_id: item.source_id || sourceId
        });
      } else if (rawItem && !isPlaceholderEmpty(rawItem)) {
        const reparsed = parseContainersExpression(rawItem, { sourceId });
        if (reparsed.length) out.push(...reparsed);
        else {
          out.push({
            raw: rawItem,
            container_type: cType || null,
            container_quantity: Number.isInteger(qty) && qty > 0 ? qty : null,
            status: FIELD_STATUS.NEEDS_CONFIRMATION,
            confidence: 0.4,
            reason: `未能完全识别箱型或箱量“${rawItem}”，请确认`,
            source_id: sourceId
          });
        }
      }
    }
    return mergeIdenticalContainers(out);
  }

  const raw = cleanRawString(rawInput);
  if (!raw || isPlaceholderEmpty(raw)) return [];

  const results = [];
  const segments = raw.split(/\s*(?:\+|,|;|\/|&|\band\b|及|以及)\s*/i).filter(Boolean);

  for (const seg of segments) {
    // Pattern A: Qty * Type (e.g. "9*20GP", "2 x 40'HQ", "3 20GP")
    let m = seg.match(/^(\d{1,4})\s*(?:[*xX×]|个|只|柜)?\s*((?:20|40|45)\s*'?[A-Za-z]{0,8}|ISO\s*TANK)$/i);
    if (m) {
      const qty = Number(m[1]);
      const cType = normalizeContainerTypeToken(m[2]);
      if (qty > 0 && cType) {
        results.push({
          raw: seg,
          container_type: cType,
          container_quantity: qty,
          status: FIELD_STATUS.AUTO_VERIFIED,
          confidence: 0.99,
          source_id: sourceId
        });
        continue;
      }
    }

    // Pattern B: Type * Qty (e.g. "20GP * 9", "40HQ x 2", "20GP: 4")
    m = seg.match(/^((?:20|40|45)\s*'?[A-Za-z]{0,8}|ISO\s*TANK)\s*(?:[*xX×:：\-])\s*(\d{1,4})\s*(?:个|只|柜|PCS|UNITS?)?$/i);
    if (m) {
      const cType = normalizeContainerTypeToken(m[1]);
      const qty = Number(m[2]);
      if (qty > 0 && cType) {
        results.push({
          raw: seg,
          container_type: cType,
          container_quantity: qty,
          status: FIELD_STATUS.AUTO_VERIFIED,
          confidence: 0.99,
          source_id: sourceId
        });
        continue;
      }
    }

    // Pattern C: Type only without quantity (e.g. "20GP") -> needs quantity confirmation
    const onlyType = normalizeContainerTypeToken(seg);
    if (onlyType) {
      results.push({
        raw: seg,
        container_type: onlyType,
        container_quantity: null,
        status: FIELD_STATUS.NEEDS_CONFIRMATION,
        confidence: 0.6,
        reason: `已识别箱型 ${onlyType}，请确认箱量`,
        source_id: sourceId
      });
      continue;
    }

    // Pattern D: Global scan inside longer descriptive phrase (e.g. "Total 2*20GP + 1*40HC FCL")
    const globalMatches = [...seg.matchAll(/(\d{1,4})\s*[*xX×]\s*((?:20|40|45)\s*'?[A-Za-z]{2,8})/gi)];
    if (globalMatches.length > 0) {
      for (const gm of globalMatches) {
        const qty = Number(gm[1]);
        const cType = normalizeContainerTypeToken(gm[2]);
        if (qty > 0 && cType) {
          results.push({
            raw: gm[0],
            container_type: cType,
            container_quantity: qty,
            status: FIELD_STATUS.AUTO_VERIFIED,
            confidence: 0.97,
            source_id: sourceId
          });
        }
      }
      continue;
    }

    results.push({
      raw: seg,
      container_type: null,
      container_quantity: null,
      status: FIELD_STATUS.NEEDS_CONFIRMATION,
      confidence: 0.3,
      reason: `无法解析箱型箱量“${seg}”，请确认（如 2*20GP）`,
      source_id: sourceId
    });
  }

  return mergeIdenticalContainers(results);
}

export function normalizeContainerTypeToken(token = "") {
  const compact = String(token || "")
    .toUpperCase()
    .replace(/[\s\-_."”′]+/g, "")
    .replace(/’/g, "'");
  if (!compact) return null;
  if (CONTAINER_TYPE_CANONICAL[compact]) return CONTAINER_TYPE_CANONICAL[compact];
  const noQuote = compact.replace(/'/g, "");
  return CONTAINER_TYPE_CANONICAL[noQuote] || null;
}

function mergeIdenticalContainers(items) {
  const merged = [];
  for (const it of items) {
    if (it.status === FIELD_STATUS.AUTO_VERIFIED && it.container_type && Number.isInteger(it.container_quantity)) {
      const existing = merged.find((x) => x.status === FIELD_STATUS.AUTO_VERIFIED && x.container_type === it.container_type);
      if (existing) {
        existing.container_quantity += it.container_quantity;
        existing.raw = `${existing.raw} + ${it.raw}`;
        continue;
      }
    }
    merged.push({ ...it });
  }
  return merged;
}

/**
 * Split combined Vessel & Voyage string (e.g. "KMTC DALIAN 2610N" or "SITC HAKATA / V.2612S")
 */
export function splitVesselAndVoyage(rawVvl = "", rawVessel = "", rawVoyage = "") {
  const vExplicit = cleanRawString(rawVessel);
  const voyExplicit = cleanRawString(rawVoyage);
  if (vExplicit && voyExplicit && !isPlaceholderEmpty(vExplicit) && !isPlaceholderEmpty(voyExplicit)) {
    return {
      raw: cleanRawString(rawVvl) || `${vExplicit} ${voyExplicit}`,
      vessel: vExplicit.toUpperCase(),
      voyage: voyExplicit.replace(/^V\.?\s*/i, "").toUpperCase()
    };
  }

  const combined = cleanRawString(rawVvl || rawVessel);
  if (!combined || isPlaceholderEmpty(combined)) {
    return { raw: combined || null, vessel: null, voyage: !isPlaceholderEmpty(voyExplicit) ? voyExplicit.toUpperCase() : null };
  }

  // Slash separated: "KMTC DALIAN / 2610N" or "SITC HAKATA V.2612S"
  let m = combined.match(/^(.+?)\s*(?:\/|\bV\.|\bVOY\.?:?\s*)\s*([A-Za-z0-9\-]{2,14})$/i);
  if (m) {
    return {
      raw: combined,
      vessel: m[1].trim().toUpperCase(),
      voyage: m[2].trim().toUpperCase()
    };
  }

  // Space separated where last token contains digits (typical voyage number like 2610N, 2631S, 042E, 2508W)
  m = combined.match(/^([A-Za-z][A-Za-z0-9\s.\-]{1,40}?)\s+([0-9]{2,6}[A-Za-z]{0,3}|[A-Za-z]{1,3}[0-9]{2,5}[A-Za-z]?)$/);
  if (m) {
    return {
      raw: combined,
      vessel: m[1].trim().toUpperCase(),
      voyage: m[2].trim().toUpperCase()
    };
  }

  return {
    raw: combined,
    vessel: combined.toUpperCase(),
    voyage: !isPlaceholderEmpty(voyExplicit) ? voyExplicit.toUpperCase() : null
  };
}

export function normalizeGrossWeight(rawWeight, rawUnit = "", { sourceId = "src_1" } = {}) {
  const wStr = cleanRawString(rawWeight);
  const uStr = cleanRawString(rawUnit);

  if ((!wStr || isPlaceholderEmpty(wStr)) && typeof rawWeight !== "number") {
    return {
      weight: { raw: wStr || null, value: null, status: FIELD_STATUS.MISSING, confidence: 0, reason: "缺少货物总毛重 (Gross Weight)", source_id: sourceId },
      unit: { raw: uStr || null, value: null, status: FIELD_STATUS.MISSING, confidence: 0, reason: null, candidates: ["KG", "MT"], source_id: sourceId }
    };
  }

  // Extract number and inline unit if embedded (e.g. "180,900 KGS", "180900KG", "180.9 MT")
  const combined = `${wStr} ${uStr}`.trim();
  const numMatch = wStr.match(/([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.([0-9]+))?/);
  if (!numMatch) {
    return {
      weight: { raw: wStr, value: null, status: FIELD_STATUS.NEEDS_CONFIRMATION, confidence: 0.3, reason: `无法解析毛重数值“${wStr}”`, source_id: sourceId },
      unit: { raw: uStr || null, value: null, status: FIELD_STATUS.NEEDS_CONFIRMATION, confidence: 0.3, reason: "请确认毛重单位", candidates: ["KG", "MT"], source_id: sourceId }
    };
  }

  const numericStr = `${numMatch[1].replace(/,/g, "")}${numMatch[2] ? `.${numMatch[2]}` : ""}`;
  const value = Number(numericStr);
  if (!Number.isFinite(value) || value <= 0) {
    return {
      weight: { raw: wStr, value: null, status: FIELD_STATUS.NEEDS_CONFIRMATION, confidence: 0.2, reason: `毛重必须大于 0（当前：“${wStr}”）`, source_id: sourceId },
      unit: { raw: uStr || null, value: null, status: FIELD_STATUS.NEEDS_CONFIRMATION, confidence: 0.3, reason: "请确认毛重单位", candidates: ["KG", "MT"], source_id: sourceId }
    };
  }

  let detectedUnit = null;
  let unitRaw = uStr || null;
  if (/\b(?:KGS?|KGM|KILOGRAMS?)\b|公斤|千克/i.test(combined)) {
    detectedUnit = "KG";
    if (!unitRaw) unitRaw = (combined.match(/\b(?:KGS?|KGM|KILOGRAMS?)\b|公斤|千克/i)?.[0] || "KG").toUpperCase();
  } else if (/\b(?:MTS?|TONS?|TONNES?|METRIC\s*TONS?)\b|公?吨/i.test(combined)) {
    detectedUnit = "MT";
    if (!unitRaw) unitRaw = (combined.match(/\b(?:MTS?|TONS?|TONNES?|METRIC\s*TONS?)\b|公?吨/i)?.[0] || "MT").toUpperCase();
  } else if (/\bLBS?\b|磅/i.test(combined)) {
    return {
      weight: { raw: wStr, value, status: FIELD_STATUS.AUTO_VERIFIED, confidence: 0.95, reason: null, source_id: sourceId },
      unit: {
        raw: unitRaw || "LBS",
        value: null,
        status: FIELD_STATUS.NEEDS_CONFIRMATION,
        confidence: 0.5,
        reason: `检测到英制重量单位 (${wStr} LBS)，请确认换算为 KG (${Math.round(value * 0.453592)} KG) 或直接选择单位`,
        candidates: ["KG", "MT"],
        source_id: sourceId
      }
    };
  }

  if (!detectedUnit) {
    return {
      weight: { raw: wStr, value, status: FIELD_STATUS.AUTO_VERIFIED, confidence: 0.96, reason: null, source_id: sourceId },
      unit: {
        raw: unitRaw,
        value: null,
        status: FIELD_STATUS.NEEDS_CONFIRMATION,
        confidence: 0.5,
        reason: `已识别毛重数值 ${value.toLocaleString()}，但重量单位不明确，请确认为 KG 还是 MT`,
        candidates: ["KG", "MT"],
        source_id: sourceId
      }
    };
  }

  return {
    weight: { raw: wStr, value, status: FIELD_STATUS.AUTO_VERIFIED, confidence: 0.99, reason: null, source_id: sourceId },
    unit: { raw: unitRaw, value: detectedUnit, status: FIELD_STATUS.AUTO_VERIFIED, confidence: 0.99, reason: null, candidates: ["KG", "MT"], source_id: sourceId }
  };
}

function wrapTextField(rawVal, { required = false, missingReason = null, transform = null, sourceId = "src_1", confidence = 0.98 } = {}) {
  const raw = cleanRawString(rawVal);
  if (!raw) {
    return {
      raw: null,
      value: null,
      status: required ? FIELD_STATUS.MISSING : FIELD_STATUS.MISSING,
      confidence: 0,
      reason: required ? missingReason : null,
      source_id: null
    };
  }
  if (isPlaceholderEmpty(raw)) {
    return {
      raw,
      value: null,
      status: required ? FIELD_STATUS.MISSING : FIELD_STATUS.EMPTY,
      confidence: required ? 0 : 1,
      reason: required ? missingReason : null,
      source_id: sourceId
    };
  }
  const value = transform ? transform(raw) : raw;
  const lowConf = Number.isFinite(confidence) && confidence < 0.75;
  return {
    raw,
    value,
    status: lowConf ? FIELD_STATUS.NEEDS_CONFIRMATION : FIELD_STATUS.AUTO_VERIFIED,
    confidence,
    reason: lowConf ? `字段“${raw}”识别置信度较低，请核对` : null,
    source_id: sourceId
  };
}

function normalizePositiveNumberField(rawVal, { integerOnly = false, stripPattern = null, sourceId = "src_1", label = "数值" } = {}) {
  if (typeof rawVal === "number" && Number.isFinite(rawVal) && rawVal > 0) {
    return {
      raw: String(rawVal),
      value: integerOnly ? Math.round(rawVal) : rawVal,
      status: FIELD_STATUS.AUTO_VERIFIED,
      confidence: 0.98,
      reason: null,
      source_id: sourceId
    };
  }
  const raw = cleanRawString(rawVal);
  if (!raw) return { raw: null, value: null, status: FIELD_STATUS.MISSING, confidence: 0, reason: null, source_id: null };
  if (isPlaceholderEmpty(raw)) return { raw, value: null, status: FIELD_STATUS.EMPTY, confidence: 1, reason: null, source_id: sourceId };

  const cleaned = stripPattern ? raw.replace(stripPattern, "").trim() : raw;
  const m = cleaned.match(/([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.([0-9]+))?/);
  if (!m) {
    return { raw, value: null, status: FIELD_STATUS.NEEDS_CONFIRMATION, confidence: 0.3, reason: `无法解析${label}“${raw}”`, source_id: sourceId };
  }
  const num = Number(`${m[1].replace(/,/g, "")}${m[2] ? `.${m[2]}` : ""}`);
  if (!Number.isFinite(num) || num < 0) {
    return { raw, value: null, status: FIELD_STATUS.NEEDS_CONFIRMATION, confidence: 0.3, reason: `${label}“${raw}”无效`, source_id: sourceId };
  }
  return {
    raw,
    value: integerOnly ? Math.round(num) : num,
    status: FIELD_STATUS.AUTO_VERIFIED,
    confidence: 0.98,
    reason: null,
    source_id: sourceId
  };
}

function normalizeTransportTerms(raw) {
  const up = raw.toUpperCase().replace(/\s+/g, "").replace(/[/_—–]/g, "-");
  const known = ["CY-CY", "CY-CFS", "CFS-CY", "CFS-CFS", "DOOR-CY", "CY-DOOR", "DOOR-DOOR", "FIFO", "FILO", "LIFO", "LINER-IN"];
  if (known.includes(up)) return up;
  if (up === "CYCY") return "CY-CY";
  if (up === "CFSCFS") return "CFS-CFS";
  return raw.toUpperCase();
}

function normalizePayType(raw) {
  const up = raw.toUpperCase();
  if (/PREPAID|\bPP\b|预付/.test(up)) return "PREPAID";
  if (/COLLECT|\bCC\b|到付/.test(up)) return "COLLECT";
  if (/THIRD\s*PARTY|异地|第三方/.test(up)) return "THIRD_PARTY";
  return up;
}

function normalizeCargoType(raw) {
  const up = raw.toUpperCase();
  if (/\bDRY\b|GENERAL|普通|普货|干货/.test(up)) return "DRY";
  if (/REEFER|\bRF\b|冷|冻|温控/.test(up)) return "REEFER";
  if (/\bDG\b|DANGEROUS|HAZ|IMO|危险品|危品/.test(up)) return "DG";
  if (/\bOOG\b|OUT\s*OF\s*GAUGE|OVER\s*SIZE|超尺|特种/.test(up)) return "OOG";
  return up;
}

function normalizeHsCodeField(rawVal, sourceId = "src_1") {
  const raw = cleanRawString(rawVal);
  if (!raw) return { raw: null, value: null, status: FIELD_STATUS.MISSING, confidence: 0, reason: null, source_id: null };
  if (isPlaceholderEmpty(raw)) return { raw, value: null, status: FIELD_STATUS.EMPTY, confidence: 1, reason: null, source_id: sourceId };
  const digits = raw.replace(/[.\-\s]/g, "");
  if (/^\d{4,12}$/.test(digits)) {
    return { raw, value: digits, status: FIELD_STATUS.AUTO_VERIFIED, confidence: 0.99, reason: null, source_id: sourceId };
  }
  return {
    raw,
    value: raw,
    status: FIELD_STATUS.NEEDS_CONFIRMATION,
    confidence: 0.5,
    reason: `HS CODE “${raw}”格式非常规（通常为 6~10 位数字），请核对`,
    source_id: sourceId
  };
}

/**
 * Build, normalize, and validate a unified ShipmentDraft object from raw extracted fields.
 */
export function buildShipmentDraft(rawExtracted = {}, {
  sources = [],
  portsMap = {},
  activePortCodes = null,
  todayIso = localTodayIso(),
  hasLiveTariff = false,
  draftId = null
} = {}) {
  const activePortSet = activePortCodes instanceof Set
    ? activePortCodes
    : (Array.isArray(activePortCodes) ? new Set(activePortCodes) : null);

  const primarySourceId = sources[0]?.source_id || "src_1";
  const srcFor = (field) => rawExtracted._fieldSources?.[field] || primarySourceId;
  const confFor = (field) => rawExtracted._fieldConfidences?.[field] ?? 0.98;

  const pol = normalizeDraftPort(rawExtracted.pol, "origin", {
    portsMap,
    activePortSet,
    sourceId: srcFor("pol"),
    aiConfidence: confFor("pol")
  });
  const pod = normalizeDraftPort(rawExtracted.pod, "destination", {
    portsMap,
    activePortSet,
    sourceId: srcFor("pod"),
    aiConfidence: confFor("pod")
  });

  if (pol.port_code && pod.port_code && pol.port_code === pod.port_code) {
    pod.status = FIELD_STATUS.NEEDS_CONFIRMATION;
    pod.reason = `起运港与目的港不能同为 ${pol.port_code}，请确认目的港`;
    pod.port_code = null;
  }

  const etd = normalizeDraftEtd(rawExtracted.etd, {
    todayIso,
    sourceId: srcFor("etd")
  });

  const vvlSplit = splitVesselAndVoyage(
    rawExtracted.vvl || rawExtracted.vessel_voyage || "",
    rawExtracted.requested_vessel || "",
    rawExtracted.requested_voyage || ""
  );

  const requestedVessel = vvlSplit.vessel
    ? { raw: vvlSplit.raw, value: vvlSplit.vessel, status: FIELD_STATUS.AUTO_VERIFIED, confidence: 0.95, reason: null, source_id: srcFor("vvl") }
    : { raw: vvlSplit.raw || null, value: null, status: vvlSplit.raw ? FIELD_STATUS.EMPTY : FIELD_STATUS.MISSING, confidence: 0, reason: null, source_id: vvlSplit.raw ? srcFor("vvl") : null };

  const requestedVoyage = vvlSplit.voyage
    ? { raw: vvlSplit.raw, value: vvlSplit.voyage, status: FIELD_STATUS.AUTO_VERIFIED, confidence: 0.95, reason: null, source_id: srcFor("vvl") }
    : { raw: null, value: null, status: FIELD_STATUS.MISSING, confidence: 0, reason: null, source_id: null };

  const transportTerms = wrapTextField(rawExtracted.transport_terms, {
    transform: normalizeTransportTerms,
    sourceId: srcFor("transport_terms"),
    confidence: confFor("transport_terms")
  });

  // Containers (supports multi-container array or combined string or separate type + qty)
  let containerInput = rawExtracted.containers;
  if (!containerInput || (Array.isArray(containerInput) && containerInput.length === 0)) {
    if (rawExtracted.container_raw) {
      containerInput = rawExtracted.container_raw;
    } else if (rawExtracted.container_type && rawExtracted.container_quantity) {
      containerInput = `${rawExtracted.container_quantity}*${rawExtracted.container_type}`;
    } else if (rawExtracted.container_type) {
      containerInput = rawExtracted.container_type;
    }
  }
  const containers = parseContainersExpression(containerInput, { sourceId: srcFor("containers") });

  const shipper = wrapTextField(rawExtracted.shipper, {
    required: true,
    missingReason: "缺少发货人抬头 (Shipper)",
    sourceId: srcFor("shipper"),
    confidence: confFor("shipper")
  });
  const consignee = wrapTextField(rawExtracted.consignee, {
    sourceId: srcFor("consignee"),
    confidence: confFor("consignee")
  });

  let notifyRaw = cleanRawString(rawExtracted.notify_party);
  let notifyParty;
  if (/^(?:SAME\s+AS\s+CONSIGNEE|AS\s+ABOVE|同收货人|与收货人相同)$/i.test(notifyRaw) && consignee.value) {
    notifyParty = {
      raw: notifyRaw,
      value: consignee.value,
      status: FIELD_STATUS.AUTO_VERIFIED,
      confidence: 0.98,
      reason: "已按 SAME AS CONSIGNEE 自动关联收货人",
      source_id: srcFor("notify_party")
    };
  } else {
    notifyParty = wrapTextField(rawExtracted.notify_party, {
      sourceId: srcFor("notify_party"),
      confidence: confFor("notify_party")
    });
  }

  const cargoDescription = wrapTextField(rawExtracted.cargo_description, {
    required: true,
    missingReason: "缺少货物品名 (Cargo Description)",
    sourceId: srcFor("cargo_description"),
    confidence: confFor("cargo_description")
  });

  const cargoType = wrapTextField(rawExtracted.cargo_type, {
    transform: normalizeCargoType,
    sourceId: srcFor("cargo_type"),
    confidence: confFor("cargo_type")
  });

  // Handle combined package string like "9 BAGS" if package_type wasn't split yet
  let pkgCountIn = rawExtracted.package_count;
  let pkgTypeIn = rawExtracted.package_type;
  if (pkgCountIn && !pkgTypeIn && typeof pkgCountIn === "string") {
    const pm = pkgCountIn.trim().match(/^(\d[\d,]*)\s+([A-Za-z\u4e00-\u9fff]+.*)$/);
    if (pm) {
      pkgCountIn = pm[1];
      pkgTypeIn = pm[2];
    }
  }
  const packageCount = normalizePositiveNumberField(pkgCountIn, {
    integerOnly: true,
    sourceId: srcFor("package_count"),
    label: "件数 (Package Count)"
  });
  const packageType = wrapTextField(pkgTypeIn, {
    transform: (s) => s.toUpperCase(),
    sourceId: srcFor("package_type"),
    confidence: confFor("package_type")
  });

  const gw = normalizeGrossWeight(rawExtracted.gross_weight, rawExtracted.gross_weight_unit, {
    sourceId: srcFor("gross_weight")
  });

  const volumeCbm = normalizePositiveNumberField(rawExtracted.volume_cbm, {
    integerOnly: false,
    stripPattern: /\b(?:CBM|M3|CU\.?\s*M)\b|m³|立方米?|方/gi,
    sourceId: srcFor("volume_cbm"),
    label: "体积 (CBM)"
  });

  const hsCode = normalizeHsCodeField(rawExtracted.hs_code, srcFor("hs_code"));
  const shippingMark = wrapTextField(rawExtracted.shipping_mark, {
    sourceId: srcFor("shipping_mark"),
    confidence: confFor("shipping_mark")
  });

  const payType = wrapTextField(rawExtracted.pay_type, {
    transform: normalizePayType,
    sourceId: srcFor("pay_type"),
    confidence: confFor("pay_type")
  });
  const remark = wrapTextField(rawExtracted.remark, {
    sourceId: srcFor("remark"),
    confidence: confFor("remark")
  });

  const draft = {
    schema_version: SHIPMENT_DRAFT_SCHEMA_VERSION,
    draft_id: draftId || `draft_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    created_at: new Date().toISOString(),
    sources: Array.isArray(sources) ? sources : [],
    routing: {
      pol,
      pod,
      etd,
      requested_vessel: requestedVessel,
      requested_voyage: requestedVoyage,
      transport_terms: transportTerms
    },
    containers,
    cargo: {
      shipper,
      consignee,
      notify_party: notifyParty,
      cargo_description: cargoDescription,
      cargo_type: cargoType,
      package_count: packageCount,
      package_type: packageType,
      gross_weight: gw.weight,
      gross_weight_unit: gw.unit,
      volume_cbm: volumeCbm,
      hs_code: hsCode,
      shipping_mark: shippingMark
    },
    commercial: {
      pay_type: payType,
      remark
    },
    // Top-level convenience mirrors matching 4.2 field checklist without losing multi-container fidelity
    flat_fields: {},
    validation: {}
  };

  return recomputeDraftValidation(draft, { todayIso, hasLiveTariff });
}

/**
 * Recompute flat_fields, recognized field counts, targeted disambiguation prompts,
 * and 3-tier readiness (Schedule Query vs 5-Core Quote Eligibility vs SI/B/L Completeness).
 */
export function recomputeDraftValidation(draft, {
  todayIso = localTodayIso(),
  hasLiveTariff = false
} = {}) {
  const { routing, containers, cargo, commercial } = draft;
  const validContainers = containers.filter((c) => c.container_type && Number.isInteger(c.container_quantity) && c.container_quantity > 0);
  const hasAmbiguousContainer = containers.some((c) => c.status === FIELD_STATUS.NEEDS_CONFIRMATION);

  const containerSummary = validContainers.length
    ? validContainers.map((c) => `${c.container_quantity}*${c.container_type}`).join(" + ")
    : null;
  const totalContainerQty = validContainers.reduce((acc, c) => acc + c.container_quantity, 0);

  draft.flat_fields = {
    pol: routing.pol.port_code || routing.pol.raw || null,
    pod: routing.pod.port_code || routing.pod.raw || null,
    etd: routing.etd.iso_date || routing.etd.raw || null,
    requested_vessel: routing.requested_vessel.value || null,
    requested_voyage: routing.requested_voyage.value || null,
    transport_terms: routing.transport_terms.value || null,
    shipper: cargo.shipper.value || null,
    consignee: cargo.consignee.value || null,
    notify_party: cargo.notify_party.value || null,
    cargo_description: cargo.cargo_description.value || null,
    cargo_type: cargo.cargo_type.value || null,
    package_count: cargo.package_count.value ?? null,
    package_type: cargo.package_type.value || null,
    gross_weight: cargo.gross_weight.value ?? null,
    gross_weight_unit: cargo.gross_weight_unit.value || null,
    volume_cbm: cargo.volume_cbm.value ?? null,
    hs_code: cargo.hs_code.value || null,
    shipping_mark: cargo.shipping_mark.value || null,
    container_type: validContainers.length === 1
      ? validContainers[0].container_type
      : (validContainers.length > 1 ? validContainers.map((c) => c.container_type).join("+") : null),
    container_quantity: validContainers.length > 0 ? totalContainerQty : null,
    container_summary: containerSummary,
    pay_type: commercial.pay_type.value || null,
    remark: commercial.remark.value ?? commercial.remark.raw ?? null
  };

  // Count all recognized items from customer's original document (including VVL/Container Type&Qty/Remark '-')
  const distinctRecognizedSlots = [
    ["pol", Boolean(routing.pol.raw)],
    ["pod", Boolean(routing.pod.raw)],
    ["etd", Boolean(routing.etd.raw)],
    ["vvl", Boolean(routing.requested_vessel.raw || routing.requested_voyage.raw)],
    ["pay_type", Boolean(commercial.pay_type.raw)],
    ["transport_terms", Boolean(routing.transport_terms.raw)],
    ["shipper", Boolean(cargo.shipper.raw)],
    ["consignee", Boolean(cargo.consignee.raw)],
    ["notify_party", Boolean(cargo.notify_party.raw)],
    ["cargo_description", Boolean(cargo.cargo_description.raw)],
    ["shipping_mark", Boolean(cargo.shipping_mark.raw)],
    ["package_count", Boolean(cargo.package_count.raw)],
    ["package_type", Boolean(cargo.package_type.raw)],
    ["gross_weight", Boolean(cargo.gross_weight.raw)],
    ["volume_cbm", Boolean(cargo.volume_cbm.raw)],
    ["hs_code", Boolean(cargo.hs_code.raw)],
    ["containers", containers.length > 0],
    ["cargo_type", Boolean(cargo.cargo_type.raw)],
    ["remark", Boolean(commercial.remark.raw)]
  ];
  const recognizedCount = distinctRecognizedSlots.filter(([, present]) => present).length;

  // Build targeted confirmation prompts ONLY for ambiguous or invalid fields
  const confirmationPrompts = [];

  if (routing.pol.status === FIELD_STATUS.NEEDS_CONFIRMATION || routing.pol.status === FIELD_STATUS.MISSING) {
    confirmationPrompts.push({
      id: "routing.pol",
      field: "pol",
      category: "schedule",
      blocking_schedule: true,
      title: routing.pol.reason || "请确认起运港 (POL)",
      raw: routing.pol.raw,
      kind: routing.pol.candidates?.length ? "port_candidates" : "port_picker",
      role: "origin",
      candidates: routing.pol.candidates || []
    });
  }

  if (routing.pod.status === FIELD_STATUS.NEEDS_CONFIRMATION || routing.pod.status === FIELD_STATUS.MISSING) {
    confirmationPrompts.push({
      id: "routing.pod",
      field: "pod",
      category: "schedule",
      blocking_schedule: true,
      title: routing.pod.reason || "请确认目的港 (POD)",
      raw: routing.pod.raw,
      kind: routing.pod.candidates?.length ? "port_candidates" : "port_picker",
      role: "destination",
      candidates: routing.pod.candidates || []
    });
  }

  if (routing.etd.status === FIELD_STATUS.NEEDS_CONFIRMATION) {
    confirmationPrompts.push({
      id: "routing.etd",
      field: "etd",
      category: "schedule",
      blocking_schedule: true,
      title: routing.etd.reason || "请确认开船日期 (ETD)",
      raw: routing.etd.raw,
      kind: "date_candidates",
      candidates: routing.etd.candidates || []
    });
  }

  if (cargo.gross_weight.value && cargo.gross_weight_unit.status === FIELD_STATUS.NEEDS_CONFIRMATION) {
    confirmationPrompts.push({
      id: "cargo.gross_weight_unit",
      field: "gross_weight_unit",
      category: "quote",
      blocking_schedule: false,
      title: cargo.gross_weight_unit.reason || "请确认毛重单位",
      raw: cargo.gross_weight.raw,
      kind: "unit_candidates",
      candidates: (cargo.gross_weight_unit.candidates || ["KG", "MT"]).map((u) => ({
        unit: u,
        label: `${Number(cargo.gross_weight.value).toLocaleString()} ${u}`
      }))
    });
  }

  if (hasAmbiguousContainer) {
    const badCntr = containers.find((c) => c.status === FIELD_STATUS.NEEDS_CONFIRMATION);
    confirmationPrompts.push({
      id: "containers",
      field: "containers",
      category: "quote",
      blocking_schedule: false,
      title: badCntr?.reason || "请确认箱型与箱量",
      raw: badCntr?.raw || "",
      kind: "text_edit"
    });
  }

  // Advisory warnings (non-blocking sanity checks, e.g. overweight per container)
  const warnings = [];
  if (cargo.gross_weight.value && cargo.gross_weight_unit.value && totalContainerQty > 0) {
    const totalKg = cargo.gross_weight_unit.value === "MT"
      ? cargo.gross_weight.value * 1000
      : cargo.gross_weight.value;
    const avgKgPerBox = totalKg / totalContainerQty;
    if (avgKgPerBox > 28500) {
      warnings.push(`单柜平均毛重约 ${Math.round(avgKgPerBox).toLocaleString()} KG（总重 ${totalKg.toLocaleString()} KG / ${totalContainerQty} 柜），超过常规柜重上限，请核对毛重或箱量`);
    }
  }

  // Tier 1: Schedule Query Readiness
  const scheduleBlocking = [];
  if (!routing.pol.port_code || routing.pol.status === FIELD_STATUS.NEEDS_CONFIRMATION) scheduleBlocking.push("pol");
  if (!routing.pod.port_code || routing.pod.status === FIELD_STATUS.NEEDS_CONFIRMATION) scheduleBlocking.push("pod");
  if (routing.etd.status === FIELD_STATUS.NEEDS_CONFIRMATION) scheduleBlocking.push("etd");

  const scheduleReady = scheduleBlocking.length === 0;

  // Tier 2: 5-Core Quote Eligibility (Shipper, Container Type, Container Qty, Gross Weight + Unit, Cargo Desc)
  const coreCheck = {
    shipper: Boolean(cargo.shipper.value) && cargo.shipper.status !== FIELD_STATUS.NEEDS_CONFIRMATION,
    container_type: validContainers.length > 0 && !hasAmbiguousContainer,
    container_quantity: validContainers.length > 0 && totalContainerQty > 0 && !hasAmbiguousContainer,
    gross_weight: Boolean(cargo.gross_weight.value > 0) && Boolean(cargo.gross_weight_unit.value) && cargo.gross_weight_unit.status !== FIELD_STATUS.NEEDS_CONFIRMATION,
    cargo_description: Boolean(cargo.cargo_description.value) && cargo.cargo_description.status !== FIELD_STATUS.NEEDS_CONFIRMATION
  };
  const corePresent = CORE_QUOTE_FIELDS.filter((k) => coreCheck[k]);
  const coreMissing = CORE_QUOTE_FIELDS.filter((k) => !coreCheck[k]);
  const coreAllReady = coreMissing.length === 0;

  let quoteStatus = QUOTE_ELIGIBILITY_STATUS.MISSING_CORE_FIELDS;
  let quoteMessage = "";
  if (!coreAllReady) {
    const hasQuotePendingConfirm = confirmationPrompts.some((p) => p.category === "quote");
    quoteStatus = hasQuotePendingConfirm
      ? QUOTE_ELIGIBILITY_STATUS.NEEDS_FIELD_CONFIRMATION
      : QUOTE_ELIGIBILITY_STATUS.MISSING_CORE_FIELDS;
    const labels = {
      shipper: "发货人抬头 (Shipper)",
      container_type: "箱型 (Container Type)",
      container_quantity: "箱量 (Container Quantity)",
      gross_weight: "毛重及单位 (Gross Weight)",
      cargo_description: "货物品名 (Cargo Description)"
    };
    quoteMessage = `报价必填资料待补充/确认：${coreMissing.map((k) => labels[k]).join("、")}`;
  } else if (!hasLiveTariff) {
    quoteStatus = QUOTE_ELIGIBILITY_STATUS.ELIGIBLE_NO_LIVE_TARIFF;
    quoteMessage = "五项报价核心资料已齐全 · 当前航线尚未接入生效运价库（不生成虚构报价，待 P10-R4 运价引擎接入后自动计价）";
  } else {
    quoteStatus = QUOTE_ELIGIBILITY_STATUS.ELIGIBLE_READY;
    quoteMessage = "五项报价核心资料已齐全 · 具备报价计算条件";
  }

  // Tier 3: Preserved Non-Mandatory / SI Fields
  const auxiliaryFields = [
    ["consignee", "收货人 Consignee", cargo.consignee.value],
    ["notify_party", "通知人 Notify", cargo.notify_party.value],
    ["package_count", "件数 Package Count", cargo.package_count.value],
    ["package_type", "包装类型 Package Type", cargo.package_type.value],
    ["volume_cbm", "体积 CBM", cargo.volume_cbm.value],
    ["hs_code", "HS CODE", cargo.hs_code.value],
    ["shipping_mark", "唛头 Shipping Mark", cargo.shipping_mark.value],
    ["pay_type", "付款方式 Pay Type", commercial.pay_type.value],
    ["transport_terms", "运输条款 Terms", routing.transport_terms.value],
    ["requested_vessel", "意向船名 Vessel", routing.requested_vessel.value],
    ["requested_voyage", "意向航次 Voyage", routing.requested_voyage.value],
    ["cargo_type", "货物属性 Cargo Type", cargo.cargo_type.value],
    ["remark", "备注 Remark", commercial.remark.value ?? (commercial.remark.raw ? `(${commercial.remark.raw})` : null)]
  ];
  const preservedAux = auxiliaryFields.filter(([, , v]) => v !== null && v !== undefined && v !== "");

  draft.validation = {
    recognized_fields_count: recognizedCount,
    confirmation_prompts: confirmationPrompts,
    warnings,
    schedule_readiness: {
      ready: scheduleReady,
      blocking_fields: scheduleBlocking,
      origin_port_code: routing.pol.port_code,
      destination_port_code: routing.pod.port_code,
      query_date_from: routing.etd.query_from || todayIso,
      query_date_to: routing.etd.query_to || addCalendarDays(todayIso, 45)
    },
    quote_readiness: {
      core_fields_ready: coreAllReady,
      core_present: corePresent,
      core_missing: coreMissing,
      rate_data_available: Boolean(hasLiveTariff),
      status: quoteStatus,
      message: quoteMessage
    },
    si_readiness: {
      preserved_count: preservedAux.length,
      preserved_keys: preservedAux.map(([k]) => k)
    }
  };

  return draft;
}

/**
 * Apply targeted user confirmation or inline single-field edit without losing any other draft data.
 */
export function applyDraftFieldUpdate(draft, action, {
  portsMap = {},
  activePortCodes = null,
  todayIso = localTodayIso(),
  hasLiveTariff = false
} = {}) {
  const next = structuredClone(draft);
  const activePortSet = activePortCodes instanceof Set
    ? activePortCodes
    : (Array.isArray(activePortCodes) ? new Set(activePortCodes) : null);

  if (action.type === "confirm_port" && action.portCode) {
    const code = String(action.portCode).toUpperCase();
    const target = action.role === "destination" ? next.routing.pod : next.routing.pol;
    const rec = portsMap[code] || target.candidates?.find((c) => c.port_code === code) || { port_code: code, port_name: code, port_name_cn: code };
    target.port_code = code;
    target.port_name = rec.port_name || code;
    target.port_name_cn = rec.port_name_cn || rec.port_name || code;
    target.status = FIELD_STATUS.CONFIRMED;
    target.confidence = 1;
    target.reason = null;
    if (next.routing.pol.port_code && next.routing.pod.port_code && next.routing.pol.port_code === next.routing.pod.port_code) {
      const other = action.role === "destination" ? next.routing.pol : next.routing.pod;
      other.status = FIELD_STATUS.NEEDS_CONFIRMATION;
      other.port_code = null;
      other.reason = `起运港与目的港不能同为 ${code}，请重新选择`;
    }
  } else if (action.type === "confirm_date" && action.from && action.to) {
    next.routing.etd.iso_date = action.iso_date || action.from;
    next.routing.etd.query_from = action.from;
    next.routing.etd.query_to = action.to;
    next.routing.etd.status = FIELD_STATUS.CONFIRMED;
    next.routing.etd.confidence = 1;
    next.routing.etd.reason = null;
  } else if (action.type === "confirm_weight_unit" && action.unit) {
    next.cargo.gross_weight_unit.value = String(action.unit).toUpperCase();
    next.cargo.gross_weight_unit.status = FIELD_STATUS.CONFIRMED;
    next.cargo.gross_weight_unit.confidence = 1;
    next.cargo.gross_weight_unit.reason = null;
  } else if (action.type === "edit_field") {
    const val = cleanRawString(action.value);
    switch (action.field) {
      case "pol":
        next.routing.pol = normalizeDraftPort(val, "origin", { portsMap, activePortSet, sourceId: "user_edit", aiConfidence: 1 });
        if (next.routing.pol.status === FIELD_STATUS.AUTO_VERIFIED) next.routing.pol.status = FIELD_STATUS.CONFIRMED;
        break;
      case "pod":
        next.routing.pod = normalizeDraftPort(val, "destination", { portsMap, activePortSet, sourceId: "user_edit", aiConfidence: 1 });
        if (next.routing.pod.status === FIELD_STATUS.AUTO_VERIFIED) next.routing.pod.status = FIELD_STATUS.CONFIRMED;
        break;
      case "etd":
        next.routing.etd = normalizeDraftEtd(val, { todayIso, sourceId: "user_edit" });
        if (next.routing.etd.status === FIELD_STATUS.AUTO_VERIFIED) next.routing.etd.status = FIELD_STATUS.CONFIRMED;
        break;
      case "containers":
        next.containers = parseContainersExpression(val, { sourceId: "user_edit" }).map((c) => ({
          ...c,
          status: c.status === FIELD_STATUS.AUTO_VERIFIED ? FIELD_STATUS.CONFIRMED : c.status
        }));
        break;
      case "shipper":
        next.cargo.shipper = { ...wrapTextField(val, { required: true, missingReason: "缺少发货人抬头 (Shipper)", sourceId: "user_edit" }), status: val ? FIELD_STATUS.CONFIRMED : FIELD_STATUS.MISSING };
        break;
      case "cargo_description":
        next.cargo.cargo_description = { ...wrapTextField(val, { required: true, missingReason: "缺少货物品名 (Cargo Description)", sourceId: "user_edit" }), status: val ? FIELD_STATUS.CONFIRMED : FIELD_STATUS.MISSING };
        break;
      case "gross_weight": {
        const parsedGw = normalizeGrossWeight(val, action.unit || next.cargo.gross_weight_unit.value || "", { sourceId: "user_edit" });
        next.cargo.gross_weight = parsedGw.weight;
        next.cargo.gross_weight_unit = parsedGw.unit;
        if (next.cargo.gross_weight.status === FIELD_STATUS.AUTO_VERIFIED) next.cargo.gross_weight.status = FIELD_STATUS.CONFIRMED;
        if (next.cargo.gross_weight_unit.status === FIELD_STATUS.AUTO_VERIFIED) next.cargo.gross_weight_unit.status = FIELD_STATUS.CONFIRMED;
        break;
      }
      case "consignee":
        next.cargo.consignee = wrapTextField(val, { sourceId: "user_edit" });
        break;
      case "notify_party":
        next.cargo.notify_party = wrapTextField(val, { sourceId: "user_edit" });
        break;
      case "hs_code":
        next.cargo.hs_code = normalizeHsCodeField(val, "user_edit");
        break;
      default:
        break;
    }
  }

  return recomputeDraftValidation(next, { todayIso, hasLiveTariff });
}

/* SITC JIAXIANG · Deterministic Intent Search Engine (P10-R2)
 * Pure JavaScript · Zero external AI/API dependencies · Browser ESM & Node ESM compatible.
 * Strictly grounded in SITC official port registry (port-coordinates.json) and live snapshot schedules.
 */

export const INTENT_STATES = Object.freeze({
  EMPTY: "EMPTY",
  PARSING: "PARSING",
  READY: "READY",
  NEEDS_CONFIRMATION: "NEEDS_CONFIRMATION",
  SEARCHING: "SEARCHING",
  COMPLETE: "COMPLETE",
  PARTIAL: "PARTIAL",
  ERROR: "ERROR"
});

/**
 * Deterministic shipping aliases grounded in verified SITC UN/LOCODEs & registered ports.
 * - Direct entries map uniquely to an exact verified UN/LOCODE in the SITC registry.
 * - Ambiguous group entries MUST trigger user confirmation before querying.
 */
export const VERIFIED_PORT_ALIASES = Object.freeze({
  // Korea
  PUSAN: { codes: ["KRPUS"], kind: "verified_historical_alias", label: "Pusan → KRPUS (釜山)" },
  PUS: { codes: ["KRPUS"], kind: "verified_short_alias", label: "PUS → KRPUS (釜山)" },
  "釜山港": { codes: ["KRPUS"], kind: "verified_cn_alias" },

  // Vietnam
  SAIGON: { codes: ["VNSGN"], kind: "verified_historical_alias", label: "Saigon → VNSGN (胡志明市)" },
  "西贡": { codes: ["VNSGN"], kind: "verified_historical_alias", label: "西贡 → VNSGN (胡志明市)" },
  HCMC: { codes: ["VNSGN"], kind: "verified_short_alias", label: "HCMC → VNSGN (胡志明市)" },
  HOCHIMINH: { codes: ["VNSGN"], kind: "verified_name_compact" },
  "胡志明": { codes: ["VNSGN"], kind: "verified_cn_short" },
  CATLAI: { codes: ["VNSGN", "VNCLI"], kind: "ambiguous_terminal_alias", reason: "Cat Lai / 吉莱涉及胡志明市主港 (VNSGN，SITC 实际常用挂靠港) 与吉莱代码 (VNCLI)，请确认具体港口代码" },
  "CAT LAI": { codes: ["VNSGN", "VNCLI"], kind: "ambiguous_terminal_alias", reason: "Cat Lai / 吉莱涉及胡志明市主港 (VNSGN，SITC 实际常用挂靠港) 与吉莱代码 (VNCLI)，请确认具体港口代码" },
  "吉莱": { codes: ["VNSGN", "VNCLI"], kind: "ambiguous_terminal_alias", reason: "吉莱涉及胡志明市主港 (VNSGN，SITC 实际常用挂靠港) 与吉莱代码 (VNCLI)，请确认具体港口代码" },

  // Singapore
  SGP: { codes: ["SGSIN"], kind: "verified_country_shorthand", label: "SGP → SGSIN (新加坡)" },
  SIN: { codes: ["SGSIN"], kind: "verified_short_code", label: "SIN → SGSIN (新加坡)" },
  SINGAPURA: { codes: ["SGSIN"], kind: "verified_historical_alias" },
  "星洲": { codes: ["SGSIN"], kind: "verified_cn_alias" },

  // Hong Kong
  HK: { codes: ["HKHKG"], kind: "verified_region_shorthand", label: "HK → HKHKG (香港)" },
  HKG: { codes: ["HKHKG"], kind: "verified_short_code", label: "HKG → HKHKG (香港)" },
  HONGKONG: { codes: ["HKHKG"], kind: "verified_name_compact" },

  // Japan
  TYO: { codes: ["JPTYO"], kind: "verified_short_code" },
  OSA: { codes: ["JPOSA"], kind: "verified_short_code" },
  YOK: { codes: ["JPYOK"], kind: "verified_short_code" },
  NGO: { codes: ["JPNGO"], kind: "verified_short_code" },

  // Malaysia (Port Klang explicit vs ambiguous)
  "巴生港": { codes: ["MYPKG"], kind: "verified_cn_terminal" },
  "巴生北港": { codes: ["MYPKG"], kind: "verified_cn_terminal" },
  NORTHPORT: { codes: ["MYPKG"], kind: "verified_terminal_alias" },
  PKG: { codes: ["MYPKG"], kind: "verified_short_code" },
  "巴生西港": { codes: ["MYWSP"], kind: "verified_cn_terminal" },
  "巴生西": { codes: ["MYWSP"], kind: "verified_cn_terminal" },
  WESTPORTS: { codes: ["MYWSP"], kind: "verified_terminal_alias" },
  "PORT KLANG WEST": { codes: ["MYWSP"], kind: "verified_terminal_alias" },
  WSP: { codes: ["MYWSP"], kind: "verified_short_code" },
  "巴生": { codes: ["MYPKG", "MYWSP"], kind: "ambiguous_multi_terminal", reason: "巴生包含两个活跃港区：巴生港 (MYPKG) 与 巴生西港 (MYWSP)" },
  "PORT KLANG": { codes: ["MYPKG", "MYWSP"], kind: "ambiguous_multi_terminal", reason: "Port Klang 包含巴生港 (MYPKG) 与 巴生西港 (MYWSP)" },
  PORTKLANG: { codes: ["MYPKG", "MYWSP"], kind: "ambiguous_multi_terminal", reason: "Port Klang 包含巴生港 (MYPKG) 与 巴生西港 (MYWSP)" },
  PKL: { codes: ["MYPKG", "MYWSP"], kind: "ambiguous_short_alias", reason: "简称 PKL 对应巴生港 (MYPKG) 与 巴生西港 (MYWSP)" },
  KLANG: { codes: ["MYPKG", "MYWSP"], kind: "ambiguous_multi_terminal", reason: "Klang 包含巴生港 (MYPKG) 与 巴生西港 (MYWSP)" },
  KCH: { codes: ["MYKCH"], kind: "verified_short_code" },
  KUCHING: { codes: ["MYKCH"], kind: "verified_city_short" },

  // China & Regional
  SHA: { codes: ["CNSHA"], kind: "verified_short_code" },
  SHK: { codes: ["CNSHK"], kind: "verified_short_code" },
  NGB: { codes: ["CNNGB"], kind: "verified_short_code" },
  TAO: { codes: ["CNTAO"], kind: "verified_short_code" },
  XMN: { codes: ["CNXMN"], kind: "verified_short_code" },
  QZH: { codes: ["CNQZH"], kind: "verified_short_code" },
  YTN: { codes: ["CNYTN"], kind: "verified_short_code" },
  DLC: { codes: ["CNDLC"], kind: "verified_short_code" },
  "亚庇": { codes: ["MYBKI"], kind: "verified_cn_alias" },
  "哥打基纳巴卢": { codes: ["MYBKI"], kind: "verified_cn_alias" },
  "海防港": { codes: ["VNHPH"], kind: "verified_cn_alias" },
  "胡志明港": { codes: ["VNSGN"], kind: "verified_cn_alias" },
  LAEMCHABANG: { codes: ["THLCH"], kind: "verified_name_compact" },
  LCH: { codes: ["THLCH"], kind: "verified_short_code" },
  "林查班": { codes: ["THLCH"], kind: "verified_cn_alias" },
  "马尼拉": { codes: ["PHMNS", "PHMNN", "PHMNL"], kind: "ambiguous_multi_terminal", reason: "马尼拉包含南港 (PHMNS)、北港 (PHMNN) 等港区" },
  MANILA: { codes: ["PHMNS", "PHMNN", "PHMNL"], kind: "ambiguous_multi_terminal", reason: "Manila 包含多个港区（PHMNS / PHMNN / PHMNL）" },
  "曼谷": { codes: ["THBKK", "THBMT"], kind: "ambiguous_multi_terminal", reason: "曼谷包含曼谷港 (THBKK) 与曼谷现代码头 (THBMT)" },
  BANGKOK: { codes: ["THBKK", "THBMT"], kind: "ambiguous_multi_terminal", reason: "Bangkok 包含 THBKK 与 THBMT" },
  "天津": { codes: ["CNTXG", "CNTSN"], kind: "ambiguous_multi_terminal", reason: "天津包含天津新港 (CNTXG) 与天津 (CNTSN)" },
  TIANJIN: { codes: ["CNTXG", "CNTSN"], kind: "ambiguous_multi_terminal", reason: "Tianjin 包含 CNTXG 与 CNTSN" },
  "巴淡": { codes: ["IDBAT", "IDBTH"], kind: "ambiguous_multi_terminal", reason: "巴淡存在两个 UN/LOCODE 代码：IDBAT (BATAM) 与 IDBTH (BATAM BATU AMPAR)" },
  BATAM: { codes: ["IDBAT", "IDBTH"], kind: "ambiguous_multi_terminal", reason: "Batam 存在 IDBAT 与 IDBTH 两个代码，请确认" },
  "泉州": { codes: ["CNQZJ", "CNSHH"], kind: "ambiguous_multi_terminal", reason: "泉州包含泉州港 (CNQZJ) 与泉州石湖 (CNSHH)" },
  QUANZHOU: { codes: ["CNQZJ", "CNSHH"], kind: "ambiguous_multi_terminal", reason: "Quanzhou 包含 CNQZJ 与 CNSHH" }
});

// Minimal verified fallback metadata for registry multi-terminal ports when browser operates on the 87-port snapshot view
const REGISTRY_ALIAS_META = Object.freeze({
  CNTSN: { port_code: "CNTSN", port_name: "TIANJIN", port_name_cn: "天津", country_code: "CN", region: "CN", latitude: 38.98, longitude: 117.74, coordinate_source: "UN/LOCODE / Tianjin", coordinate_verified: true },
  THBMT: { port_code: "THBMT", port_name: "BANGKOK MODERN TERMINAL", port_name_cn: "曼谷现代码头", country_code: "TH", region: "SEA", latitude: 13.621, longitude: 100.548, coordinate_source: "UN/LOCODE / BMT", coordinate_verified: true },
  PHMNL: { port_code: "PHMNL", port_name: "MANILA", port_name_cn: "马尼拉", country_code: "PH", region: "SEA", latitude: 14.602, longitude: 120.954, coordinate_source: "UN/LOCODE / Manila Port", coordinate_verified: true },
  VNCLI: { port_code: "VNCLI", port_name: "CAT LAI", port_name_cn: "吉莱", country_code: "VN", region: "SEA", latitude: 10.761, longitude: 106.794, coordinate_source: "UN/LOCODE / Cat Lai", coordinate_verified: true },
  IDBTH: { port_code: "IDBTH", port_name: "BATAM (BATU AMPAR)", port_name_cn: "巴淡", country_code: "ID", region: "SEA", latitude: 1.157, longitude: 104.006, coordinate_source: "UN/LOCODE / Batu Ampar", coordinate_verified: true },
  CNSHH: { port_code: "CNSHH", port_name: "QUANZHOU SHIHU", port_name_cn: "泉州石湖", country_code: "CN", region: "CN", latitude: 24.79, longitude: 118.70, coordinate_source: "UN/LOCODE / Shihu", coordinate_verified: true }
});

const MONTH_NAME_MAP = Object.freeze({
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12
});

export function localTodayIso(now = new Date()) {
  const d = (now && typeof now.getFullYear === "function") ? now : new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function addCalendarDays(isoStr, deltaDays) {
  const ms = Date.parse(`${String(isoStr || "").slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(ms)) return isoStr;
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

export function diffCalendarDays(fromStr, toStr) {
  const a = Date.parse(`${String(fromStr || "").slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${String(toStr || "").slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function isValidCalendarYmd(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function formatYmd(year, month, day) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Layer A: Input Normalizer
 */
export function normalizeIntentInput(raw = "") {
  let s = String(raw || "")
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[，、；;]/g, " , ")
    .replace(/[：:]/g, " ")
    .replace(/[（]/g, "(")
    .replace(/[）]/g, ")")
    .replace(/([A-Za-z])([\u4e00-\u9fff])/g, "$1 $2")
    .replace(/([\u4e00-\u9fff])([A-Za-z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

/**
 * Damerau-Levenshtein distance for single-character typo / transposition suggestions.
 */
export function damerauLevenshtein(aRaw, bRaw) {
  const a = String(aRaw || "").toLowerCase();
  const b = String(bRaw || "").toLowerCase();
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}

function buildPortRecord(code, raw = {}, activePortSet = null) {
  const upper = String(code || raw.port_code || "").trim().toUpperCase();
  const hasSched = activePortSet
    ? activePortSet.has(upper)
    : (typeof raw.has_schedule === "boolean" ? raw.has_schedule : true);
  return {
    port_code: upper,
    port_name: String(raw.port_name || upper).trim(),
    port_name_cn: String(raw.port_name_cn || raw.port_name || upper).trim(),
    country_code: String(raw.country_code || upper.slice(0, 2)).trim().toUpperCase(),
    region: String(raw.region || "OTHER").trim(),
    subregion: String(raw.subregion || raw.country_code || "").trim(),
    coordinate_source: String(raw.coordinate_source || "").trim(),
    coordinate_verified: Boolean(raw.coordinate_verified),
    latitude: raw.latitude ?? null,
    longitude: raw.longitude ?? null,
    has_schedule: hasSched
  };
}

/**
 * Layer B: Deterministic Port Resolver
 */
export function resolvePortExpression(rawTerm, portsMap = {}, activePortSet = null) {
  const term = String(rawTerm || "").replace(/^[,.\s]+|[,.\s]+$/g, "").trim();
  if (!term) {
    return { status: "empty", query: "", portCode: null, candidates: [], matchType: "empty", needsConfirmation: false, reason: null };
  }

  const normalizedPorts = new Map();
  for (const [k, v] of Object.entries(portsMap || {})) {
    const rec = buildPortRecord(k, v, activePortSet);
    if (rec.port_code) normalizedPorts.set(rec.port_code, rec);
  }
  const records = [...normalizedPorts.values()];

  const qUpper = term.toUpperCase();
  const qCompactUpper = qUpper.replace(/[\s,.\-_/]+/g, "");
  const qLower = term.toLowerCase();

  // 1. Exact UN/LOCODE (5 chars, e.g. MYKCH, CNSHA)
  if (normalizedPorts.has(qUpper)) {
    const rec = normalizedPorts.get(qUpper);
    return {
      status: "resolved",
      query: term,
      portCode: rec.port_code,
      candidates: [rec],
      matchType: "exact_code",
      confidence: 1,
      needsConfirmation: false,
      reason: rec.has_schedule ? null : `端口 ${rec.port_code} 当前同步快照无近期航次`
    };
  }

  // 2. Explicit Verified Alias Dictionary (handles Pusan, Saigon, Cat Lai, PKL, SGP, HK, 巴生, etc.)
  const aliasEntry = VERIFIED_PORT_ALIASES[qUpper] || VERIFIED_PORT_ALIASES[qCompactUpper] || VERIFIED_PORT_ALIASES[term];
  if (aliasEntry) {
    const isAmbiguousAlias = aliasEntry.kind.startsWith("ambiguous_");
    const cands = aliasEntry.codes
      .map((c) => normalizedPorts.get(c) || (isAmbiguousAlias && REGISTRY_ALIAS_META[c] ? buildPortRecord(c, REGISTRY_ALIAS_META[c], activePortSet || new Set()) : null))
      .filter(Boolean);
    if (cands.length === 1 && !isAmbiguousAlias) {
      const rec = cands[0];
      return {
        status: "resolved",
        query: term,
        portCode: rec.port_code,
        candidates: [rec],
        matchType: aliasEntry.kind,
        confidence: 0.96,
        needsConfirmation: false,
        reason: aliasEntry.siblingNote || (rec.has_schedule ? null : `端口 ${rec.port_code} 当前快照无近期航次`)
      };
    }
    if (cands.length >= 2 || (isAmbiguousAlias && cands.length >= 1)) {
      return {
        status: "ambiguous",
        query: term,
        portCode: null,
        candidates: cands,
        matchType: aliasEntry.kind,
        confidence: 0.5,
        needsConfirmation: true,
        reason: aliasEntry.reason || `“${term}”对应多个港区，请确认具体港口`
      };
    }
  }

  // 3. Exact Chinese or English official name match (includes Shanghai CNSHA/CNSHG & Batam IDBAT/IDBTH)
  const exactNameMatches = records.filter((r) => {
    const enMain = r.port_name.split(",")[0].trim().toUpperCase();
    return r.port_name_cn.toLowerCase() === qLower || r.port_name.toUpperCase() === qUpper || enMain === qUpper;
  });

  if (exactNameMatches.length === 1) {
    const rec = exactNameMatches[0];
    return {
      status: "resolved",
      query: term,
      portCode: rec.port_code,
      candidates: [rec],
      matchType: "exact_name",
      confidence: 0.98,
      needsConfirmation: false,
      reason: rec.has_schedule ? null : `端口 ${rec.port_code} 当前快照无近期航次`
    };
  }

  if (exactNameMatches.length > 1) {
    // Disambiguate ONLY identical-coordinate SITC City Alias records (e.g. CNSHA vs CNSHG "SITC City Alias / Shanghai")
    // Never use active voyage counts (has_schedule) to override port disambiguation.
    const nonAliasPorts = exactNameMatches.filter((r) => !/City Alias/i.test(r.coordinate_source));
    const aliasOnlyPorts = exactNameMatches.filter((r) => /City Alias/i.test(r.coordinate_source));
    const refLat = Number(exactNameMatches[0]?.latitude);
    const refLon = Number(exactNameMatches[0]?.longitude);
    const allSameCoord = Number.isFinite(refLat) && Number.isFinite(refLon) && exactNameMatches.every((r) =>
      Number.isFinite(Number(r.latitude)) &&
      Number.isFinite(Number(r.longitude)) &&
      Math.abs(Number(r.latitude) - refLat) < 0.001 &&
      Math.abs(Number(r.longitude) - refLon) < 0.001
    );
    if (nonAliasPorts.length === 1 && aliasOnlyPorts.length >= 1 && exactNameMatches.length === nonAliasPorts.length + aliasOnlyPorts.length && allSameCoord) {
      const primary = nonAliasPorts[0];
      return {
        status: "resolved",
        query: term,
        portCode: primary.port_code,
        candidates: exactNameMatches,
        matchType: "city_primary_disambiguated",
        confidence: 0.94,
        needsConfirmation: false,
        disambiguationNote: `已归并同坐标城市别名（${primary.port_code} 主代码 / ${aliasOnlyPorts.map((x) => x.port_code).join(", ")}）`,
        reason: null
      };
    }
    return {
      status: "ambiguous",
      query: term,
      portCode: null,
      candidates: exactNameMatches,
      matchType: "duplicate_city_name",
      confidence: 0.5,
      needsConfirmation: true,
      reason: `“${term}”匹配到多个港口代码（${exactNameMatches.map((x) => x.port_code).join(" / ")}），请确认`
    };
  }

  // 4. Verified 3-letter suffix match (detect collisions like NSA -> CNNSA / INNSA, TXG -> TWTXG / CNTXG)
  if (/^[A-Z0-9]{3}$/.test(qUpper)) {
    const suffixMatches = records.filter((r) => r.port_code.length === 5 && r.port_code.slice(2) === qUpper);
    if (suffixMatches.length === 1) {
      const rec = suffixMatches[0];
      return {
        status: "resolved",
        query: term,
        portCode: rec.port_code,
        candidates: [rec],
        matchType: "verified_short_code",
        confidence: 0.95,
        needsConfirmation: false,
        reason: rec.has_schedule ? null : `端口 ${rec.port_code} 当前快照无近期航次`
      };
    }
    if (suffixMatches.length > 1) {
      return {
        status: "ambiguous",
        query: term,
        portCode: null,
        candidates: suffixMatches,
        matchType: "ambiguous_short_code",
        confidence: 0.5,
        needsConfirmation: true,
        reason: `3位简称 ${qUpper} 对应多个港口（${suffixMatches.map((x) => `${x.port_name_cn} ${x.port_code}`).join(" / ")}），请确认`
      };
    }
  }

  // 5. Strict unambiguous prefix/contains for multi-char queries (NEVER auto-select if >1 distinct active ports match!)
  if (term.length >= 2) {
    const prefixMatches = records.filter((r) => {
      const cn = r.port_name_cn.toLowerCase();
      const en = r.port_name.toUpperCase();
      return cn.startsWith(qLower) || en.startsWith(qUpper) || r.port_code.startsWith(qUpper);
    });
    if (prefixMatches.length === 1 && term.length >= 3) {
      const rec = prefixMatches[0];
      return {
        status: "resolved",
        query: term,
        portCode: rec.port_code,
        candidates: [rec],
        matchType: "unambiguous_prefix",
        confidence: 0.9,
        needsConfirmation: false,
        reason: null
      };
    }
    if (prefixMatches.length > 1) {
      return {
        status: "ambiguous",
        query: term,
        portCode: null,
        candidates: prefixMatches.slice(0, 5),
        matchType: "ambiguous_prefix",
        confidence: 0.45,
        needsConfirmation: true,
        reason: `“${term}”匹配多个候选港口，请点选确认`
      };
    }
  }

  // 6. Single-character / minor English spelling typo suggestions (STRICTLY suggestion-only, NEVER auto-queries!)
  if (/^[A-Za-z\s]{4,}$/.test(term)) {
    const fuzzyScored = [];
    const aliasTermsByCode = new Map();
    for (const [aliasKey, aVal] of Object.entries(VERIFIED_PORT_ALIASES)) {
      if (!/^[A-Za-z\s]{4,}$/.test(aliasKey)) continue;
      for (const code of aVal.codes || []) {
        if (!aliasTermsByCode.has(code)) aliasTermsByCode.set(code, []);
        aliasTermsByCode.get(code).push(aliasKey);
      }
    }
    for (const r of records) {
      const candidatesForPort = [
        r.port_name.split(",")[0].trim(),
        r.port_name.replace(/,.*$/, "").trim(),
        ...(aliasTermsByCode.get(r.port_code) || [])
      ];
      let bestDist = Infinity;
      for (const target of candidatesForPort) {
        if (!target) continue;
        const d = damerauLevenshtein(qLower, target.toLowerCase());
        if (d < bestDist) bestDist = d;
      }
      const maxAllowed = qLower.length >= 6 ? 2 : 1;
      if (bestDist > 0 && bestDist <= maxAllowed) {
        fuzzyScored.push({ rec: r, dist: bestDist });
      }
    }
    if (fuzzyScored.length > 0) {
      fuzzyScored.sort((a, b) => a.dist - b.dist || (b.rec.has_schedule ? 1 : 0) - (a.rec.has_schedule ? 1 : 0));
      const minDist = fuzzyScored[0].dist;
      const top = fuzzyScored.filter((x) => x.dist <= minDist + 1).map((x) => x.rec).slice(0, 5);
      // Deduplicate CNSHG alias when CNSHA is already suggested at same coordinate
      const seenNames = new Set();
      const deduped = top.filter((r) => {
        if (/City Alias/i.test(r.coordinate_source) && seenNames.has(r.port_name.toUpperCase())) return false;
        seenNames.add(r.port_name.toUpperCase());
        return true;
      });
      return {
        status: "fuzzy_suggestion",
        query: term,
        portCode: null,
        candidates: deduped,
        matchType: "fuzzy_suggestion",
        confidence: 0.4,
        needsConfirmation: true,
        reason: `未精确找到“${term}”，是否指 ${deduped.map((c) => `${c.port_name_cn}(${c.port_code})`).join(" 或 ")}？请点击确认`
      };
    }
  }

  return {
    status: "not_found",
    query: term,
    portCode: null,
    candidates: [],
    matchType: "not_found",
    confidence: 0,
    needsConfirmation: true,
    reason: `未能识别港口“${term}”，请检查名称或输入 5 位港口代码`
  };
}

/**
 * Layer C: Deterministic Calendar Date Resolver (Zero timezone conversion; matches project calendar semantics)
 */
export function resolveDateIntent(normalizedText, {
  todayIso = localTodayIso(),
  defaultFrom = null,
  defaultTo = null
} = {}) {
  const text = String(normalizedText || "");
  const refFrom = defaultFrom || todayIso;
  const refTo = defaultTo || addCalendarDays(refFrom, 45);
  const todayYear = Number(todayIso.slice(0, 4));

  const finish = (consumedText, extra) => ({
    remainingText: (text.slice(0, extra.matchStart) + " " + text.slice(extra.matchEnd)).replace(/\s+/g, " ").trim(),
    ...extra
  });

  // Guard invalid explicit CN calendar dates (respect explicit year e.g. 2028年2月29日 vs 2026年2月29日)
  const badCnDate = text.match(/(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]?/);
  if (badCnDate) {
    const checkY = badCnDate[1] ? Number(badCnDate[1]) : todayYear;
    const m = Number(badCnDate[2]);
    const d = Number(badCnDate[3]);
    if (!isValidCalendarYmd(checkY, m, d)) {
      return finish(text, {
        matchStart: badCnDate.index,
        matchEnd: badCnDate.index + badCnDate[0].length,
        dateSpecified: true,
        status: "invalid",
        needsConfirmation: true,
        from: null,
        to: null,
        label: null,
        reason: `无法识别有效日期“${badCnDate[0]}”，请检查年份、月份与日期`
      });
    }
  }

  // 1. ISO range: 2026-12-20 to 2026-12-30
  let m = text.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\s*(?:至|到|~|-|—|to)\s*(?:(\d{4})[-/.])?(\d{1,2})[-/.](\d{1,2})\b/i);
  if (m) {
    const y1 = Number(m[1]), mo1 = Number(m[2]), d1 = Number(m[3]);
    const y2 = m[4] ? Number(m[4]) : y1;
    const mo2 = Number(m[5]), d2 = Number(m[6]);
    if (!isValidCalendarYmd(y1, mo1, d1) || !isValidCalendarYmd(y2, mo2, d2)) {
      return finish(text, {
        matchStart: m.index, matchEnd: m.index + m[0].length,
        dateSpecified: true, status: "invalid", needsConfirmation: true, from: null, to: null, label: null,
        reason: `日期范围“${m[0]}”存在无效日历日期`
      });
    }
    const f = formatYmd(y1, mo1, d1);
    const t = formatYmd(y2, mo2, d2);
    if (t < f) {
      return finish(text, {
        matchStart: m.index, matchEnd: m.index + m[0].length,
        dateSpecified: true, status: "invalid", needsConfirmation: true, from: null, to: null, label: null,
        reason: `截止日期 ${t} 早于起始日期 ${f}`
      });
    }
    return finish(text, {
      matchStart: m.index, matchEnd: m.index + m[0].length,
      dateSpecified: true, status: "resolved", needsConfirmation: false,
      from: f, to: t, label: `${f.slice(5)}~${t.slice(5)}`, matchType: "iso_range", reason: null
    });
  }

  // 1b. Single ISO date: 2026-12-20 (or invalid 2026-02-30 / 2026-13-40)
  m = text.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:\s*(以后|之后|后|起|onwards|after|\+))?\b/i);
  if (m) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]), isAfter = Boolean(m[4]);
    if (!isValidCalendarYmd(y, mo, d)) {
      return finish(text, {
        matchStart: m.index, matchEnd: m.index + m[0].length,
        dateSpecified: true, status: "invalid", needsConfirmation: true, from: null, to: null, label: null,
        reason: `无效日历日期“${m[0]}”`
      });
    }
    const f = formatYmd(y, mo, d);
    const t = isAfter ? addCalendarDays(f, 45) : addCalendarDays(f, 14);
    return finish(text, {
      matchStart: m.index, matchEnd: m.index + m[0].length,
      dateSpecified: true, status: "resolved", needsConfirmation: false,
      from: f, to: t, label: isAfter ? `${f.slice(5)} 起(+45天)` : `${f.slice(5)}~${t.slice(5)}`,
      matchType: isAfter ? "iso_date_after" : "iso_date_single", reason: null
    });
  }

  // 2. Chinese month-day range: 12月20日至12月30日 / 12月20日到30日
  m = text.match(/(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]?\s*(?:至|到|~|-|—)\s*(?:(?:(\d{4})年)?(\d{1,2})月)?(\d{1,2})[日号]?/);
  if (m) {
    const explicitY1 = m[1] ? Number(m[1]) : null;
    const mo1 = Number(m[2]), d1 = Number(m[3]);
    const explicitY2 = m[4] ? Number(m[4]) : explicitY1;
    const mo2 = m[5] ? Number(m[5]) : mo1;
    const d2 = Number(m[6]);
    const y1 = explicitY1 || todayYear;
    const y2 = explicitY2 || (mo2 < mo1 || (mo2 === mo1 && d2 < d1) ? y1 + 1 : y1);
    if (!isValidCalendarYmd(y1, mo1, d1) || !isValidCalendarYmd(y2, mo2, d2)) {
      return finish(text, {
        matchStart: m.index, matchEnd: m.index + m[0].length,
        dateSpecified: true, status: "invalid", needsConfirmation: true, from: null, to: null, label: null,
        reason: `无效日期区间“${m[0]}”`
      });
    }
    let f = formatYmd(y1, mo1, d1);
    let t = formatYmd(y2, mo2, d2);
    // Cross-year or past-in-year ambiguity check when year wasn't explicitly specified
    if (!explicitY1 && (f < todayIso || y2 > y1)) {
      const candY1 = f < todayIso ? y1 + 1 : y1;
      const candY2 = f < todayIso ? y2 + 1 : y2;
      const validCand = isValidCalendarYmd(candY1, mo1, d1) && isValidCalendarYmd(candY2, mo2, d2);
      const nextYearFrom = validCand ? formatYmd(candY1, mo1, d1) : null;
      const nextYearTo = validCand ? formatYmd(candY2, mo2, d2) : null;
      return finish(text, {
        matchStart: m.index, matchEnd: m.index + m[0].length,
        dateSpecified: true, status: "ambiguous", needsConfirmation: true,
        from: null, to: null, label: m[0],
        candidates: validCand ? [
          { from: nextYearFrom, to: nextYearTo, label: `${nextYearFrom} ~ ${nextYearTo}` }
        ] : [],
        matchType: "cross_year_ambiguity",
        reason: validCand
          ? `“${m[0]}”未指定年份且涉及跨年/已过日期，请确认是否为 ${nextYearFrom} ~ ${nextYearTo}`
          : `“${m[0]}”在次年无对应有效日历日期（如闰年 2 月 29 日），请手动指定年份或日期区间`
      });
    }
    return finish(text, {
      matchStart: m.index, matchEnd: m.index + m[0].length,
      dateSpecified: true, status: "resolved", needsConfirmation: false,
      from: f, to: t, label: `${f.slice(5)}~${t.slice(5)}`, matchType: "cn_month_day_range", reason: null
    });
  }

  // 3. English month range: December 20 to December 30 / Dec 20 to 30
  const monthRegexSrc = Object.keys(MONTH_NAME_MAP).join("|");
  m = text.match(new RegExp(`\\b(${monthRegexSrc})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?\\s*(?:to|until|through|-|~)\\s*(?:(${monthRegexSrc})\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?\\b`, "i"));
  if (m) {
    const mo1 = MONTH_NAME_MAP[m[1].toLowerCase()], d1 = Number(m[2]), exY1 = m[3] ? Number(m[3]) : null;
    const mo2 = m[4] ? MONTH_NAME_MAP[m[4].toLowerCase()] : mo1, d2 = Number(m[5]), exY2 = m[6] ? Number(m[6]) : exY1;
    const y1 = exY1 || todayYear;
    const y2 = exY2 || (mo2 < mo1 || (mo2 === mo1 && d2 < d1) ? y1 + 1 : y1);
    if (!isValidCalendarYmd(y1, mo1, d1) || !isValidCalendarYmd(y2, mo2, d2)) {
      return finish(text, {
        matchStart: m.index, matchEnd: m.index + m[0].length,
        dateSpecified: true, status: "invalid", needsConfirmation: true, from: null, to: null, label: null,
        reason: `Invalid calendar date range "${m[0]}"`
      });
    }
    const f = formatYmd(y1, mo1, d1), t = formatYmd(y2, mo2, d2);
    if (!exY1 && (f < todayIso || y2 > y1)) {
      const nf = f < todayIso ? formatYmd(y1 + 1, mo1, d1) : f;
      const nt = f < todayIso ? formatYmd(y2 + 1, mo2, d2) : t;
      return finish(text, {
        matchStart: m.index, matchEnd: m.index + m[0].length,
        dateSpecified: true, status: "ambiguous", needsConfirmation: true,
        from: null, to: null, label: m[0],
        candidates: [{ from: nf, to: nt, label: `${nf} ~ ${nt}` }],
        matchType: "cross_year_ambiguity",
        reason: `Date "${m[0]}" crosses year boundary or is in the past; confirm ${nf} ~ ${nt}`
      });
    }
    return finish(text, {
      matchStart: m.index, matchEnd: m.index + m[0].length,
      dateSpecified: true, status: "resolved", needsConfirmation: false,
      from: f, to: t, label: `${f.slice(5)}~${t.slice(5)}`, matchType: "en_month_day_range", reason: null
    });
  }

  // 4. Single Chinese date (with optional 以后/之后/起): 12月20日以后 / 12月20日
  m = text.match(/(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]?(?:\s*(以后|之后|后|起))?/);
  if (m) {
    const exY = m[1] ? Number(m[1]) : null, mo = Number(m[2]), d = Number(m[3]), isAfter = Boolean(m[4]);
    const y = exY || todayYear;
    if (!isValidCalendarYmd(y, mo, d)) {
      return finish(text, {
        matchStart: m.index, matchEnd: m.index + m[0].length,
        dateSpecified: true, status: "invalid", needsConfirmation: true, from: null, to: null, label: null,
        reason: `无效日期“${m[0]}”`
      });
    }
    const f = formatYmd(y, mo, d);
    if (!exY && f < todayIso) {
      const validNext = isValidCalendarYmd(y + 1, mo, d);
      const nextY = validNext ? formatYmd(y + 1, mo, d) : null;
      const nextTo = nextY ? (isAfter ? addCalendarDays(nextY, 45) : addCalendarDays(nextY, 14)) : null;
      return finish(text, {
        matchStart: m.index, matchEnd: m.index + m[0].length,
        dateSpecified: true, status: "ambiguous", needsConfirmation: true,
        from: null, to: null, label: m[0],
        candidates: nextY ? [{ from: nextY, to: nextTo, label: `${nextY} ~ ${nextTo} (明年)` }] : [],
        matchType: "cross_year_ambiguity",
        reason: nextY
          ? `“${m[0]}”在当年(${todayYear})已过，是否指明年 ${nextY}${isAfter ? " 以后" : ""}？`
          : `“${m[0]}”在当年(${todayYear})已过且明年非闰年无此日期，请手动选择日期`
      });
    }
    const t = isAfter ? addCalendarDays(f, 45) : addCalendarDays(f, 14);
    return finish(text, {
      matchStart: m.index, matchEnd: m.index + m[0].length,
      dateSpecified: true, status: "resolved", needsConfirmation: false,
      from: f, to: t, label: isAfter ? `${f.slice(5)} 起(+45天)` : `${f.slice(5)}~${t.slice(5)}`,
      matchType: isAfter ? "cn_date_after" : "cn_date_single", reason: null
    });
  }

  // 5. Single English date (After December 20 / December 20)
  m = text.match(new RegExp(`\\b(?:(after|from|starting|onwards)\\s+)?(${monthRegexSrc})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?(?:\\s*(after|onwards|\\+))?\\b`, "i"));
  if (m) {
    const isAfter = Boolean(m[1] || m[5]);
    const mo = MONTH_NAME_MAP[m[2].toLowerCase()], d = Number(m[3]), exY = m[4] ? Number(m[4]) : null;
    const y = exY || todayYear;
    if (!isValidCalendarYmd(y, mo, d)) {
      return finish(text, {
        matchStart: m.index, matchEnd: m.index + m[0].length,
        dateSpecified: true, status: "invalid", needsConfirmation: true, from: null, to: null, label: null,
        reason: `Invalid date "${m[0]}"`
      });
    }
    const f = formatYmd(y, mo, d);
    if (!exY && f < todayIso) {
      const nextY = formatYmd(y + 1, mo, d);
      const nextTo = isAfter ? addCalendarDays(nextY, 45) : addCalendarDays(nextY, 14);
      return finish(text, {
        matchStart: m.index, matchEnd: m.index + m[0].length,
        dateSpecified: true, status: "ambiguous", needsConfirmation: true,
        from: null, to: null, label: m[0],
        candidates: [{ from: nextY, to: nextTo, label: `${nextY} ~ ${nextTo}` }],
        matchType: "cross_year_ambiguity",
        reason: `Date "${m[0]}" has passed in ${todayYear}; confirm ${nextY}?`
      });
    }
    const t = isAfter ? addCalendarDays(f, 45) : addCalendarDays(f, 14);
    return finish(text, {
      matchStart: m.index, matchEnd: m.index + m[0].length,
      dateSpecified: true, status: "resolved", needsConfirmation: false,
      from: f, to: t, label: isAfter ? `From ${f.slice(5)}` : `${f.slice(5)}~${t.slice(5)}`,
      matchType: isAfter ? "en_date_after" : "en_date_single", reason: null
    });
  }

  // 6. Relative N days: 未来7天 / 未来45天 / next 14 days
  m = text.match(/(?:未来|最近|近)\s*(\d{1,3})\s*天|\b(?:next|within)\s+(\d{1,3})\s*days?\b/i);
  if (m) {
    const nDays = Math.min(365, Math.max(1, Number(m[1] || m[2])));
    const t = addCalendarDays(todayIso, nDays);
    return finish(text, {
      matchStart: m.index, matchEnd: m.index + m[0].length,
      dateSpecified: true, status: "resolved", needsConfirmation: false,
      from: todayIso, to: t, label: `未来${nDays}天`, presetKey: [45, 90, 180].includes(nDays) ? `${nDays}d` : null,
      matchType: "relative_n_days", reason: null
    });
  }

  // 7. Named relative windows: 今天 / 明天 / 本周 / 下周 / 本月 / 下个月
  const relPatterns = [
    { re: /今天|\btoday\b/i, fn: () => ({ from: todayIso, to: todayIso, label: "今天", presetKey: null }) },
    { re: /明天|\btomorrow\b/i, fn: () => { const tm = addCalendarDays(todayIso, 1); return { from: tm, to: tm, label: "明天", presetKey: null }; } },
    {
      re: /本周|这周|这星期|\bthis\s+week\b/i,
      fn: () => {
        const day = new Date(`${todayIso}T00:00:00Z`).getUTCDay();
        const daysToSun = day === 0 ? 0 : 7 - day;
        return { from: todayIso, to: addCalendarDays(todayIso, daysToSun), label: "本周", presetKey: "this_week" };
      }
    },
    {
      re: /下个?周|下星期|下礼拜|\bnext\s+week\b/i,
      fn: () => {
        const day = new Date(`${todayIso}T00:00:00Z`).getUTCDay();
        const daysToNextMon = day === 0 ? 1 : 8 - day;
        const mon = addCalendarDays(todayIso, daysToNextMon);
        return { from: mon, to: addCalendarDays(mon, 6), label: "下周", presetKey: "next_week" };
      }
    },
    {
      re: /本月|这个月|\bthis\s+month\b/i,
      fn: () => {
        const dt = new Date(`${todayIso}T00:00:00Z`);
        const end = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
        return { from: todayIso, to: end, label: "本月", presetKey: "this_month" };
      }
    },
    {
      re: /下个?月|\bnext\s+month\b/i,
      fn: () => {
        const dt = new Date(`${todayIso}T00:00:00Z`);
        const y = dt.getUTCFullYear();
        const mo = dt.getUTCMonth() + 1; // next month 0-indexed
        const first = new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 10);
        const last = new Date(Date.UTC(y, mo + 1, 0)).toISOString().slice(0, 10);
        return { from: first, to: last, label: "下个月", presetKey: null };
      }
    }
  ];
  for (const p of relPatterns) {
    m = text.match(p.re);
    if (m) {
      const r = p.fn();
      return finish(text, {
        matchStart: m.index, matchEnd: m.index + m[0].length,
        dateSpecified: true, status: "resolved", needsConfirmation: false,
        from: r.from, to: r.to, label: r.label, presetKey: r.presetKey,
        matchType: "relative_window", reason: null
      });
    }
  }

  // Detect vague unparsed Chinese time words so user gets an honest hint rather than silent ignore
  const vagueDate = text.match(/(?:去年|前年|大后年|春节后?|国庆后?|上旬|中旬|下旬)/);
  if (vagueDate) {
    return finish(text, {
      matchStart: vagueDate.index, matchEnd: vagueDate.index + vagueDate[0].length,
      dateSpecified: true, status: "invalid", needsConfirmation: true,
      from: null, to: null, label: vagueDate[0],
      matchType: "unrecognized_date",
      reason: `日期表达“${vagueDate[0]}”不够明确，请改为如“下周”、“12月20日以后”或“未来45天”`
    });
  }

  return {
    remainingText: text,
    dateSpecified: false,
    inheritedDate: true,
    status: "inherited",
    needsConfirmation: false,
    from: refFrom,
    to: refTo,
    label: `${refFrom.slice(5)}~${refTo.slice(5)}`,
    presetKey: null,
    matchType: "inherited_default",
    reason: null
  };
}

/**
 * Layer D: Route & Sort Preference Extractor
 */
export function resolvePreferences(text) {
  let rem = String(text || "");
  let routePreference = null;
  let sortPreference = null;

  const strip = (re, fn) => {
    const m = rem.match(re);
    if (m) {
      fn(m);
      rem = (rem.slice(0, m.index) + " " + rem.slice(m.index + m[0].length)).replace(/\s+/g, " ").trim();
    }
  };

  strip(/只看直达|仅直达|只要直达|不要中转|\bdirect\s+only\b|\bnon[\s-]?stop\b/i, () => { routePreference = "direct_only"; });
  strip(/直达优先|\bdirect\s+first\b/i, () => { if (!routePreference) routePreference = "direct_first"; });
  strip(/包含中转|允许中转|看中转|含中转|\binclude\s+transshipments?\b|\bwith\s+transshipments?\b/i, () => { if (!routePreference) routePreference = "include_transshipment"; });

  strip(/最快到达|最早到达|到达最快|\bfastest\s+arrival\b|\bearliest\s+arrival\b/i, () => { sortPreference = "eta_asc"; });
  strip(/最早开船|最先开船|\bearliest\s+(?:departure|sailing)\b/i, () => { if (!sortPreference) sortPreference = "etd_asc"; });
  strip(/最短航程|航程最短|用时最短|\bfastest\s+transit\b|\bshortest\s+transit\b/i, () => { if (!sortPreference) sortPreference = "transit_asc"; });
  strip(/等待最短|中转等待最短|最短等待|\bshortest\s+wait\b/i, () => { if (!sortPreference) sortPreference = "wait_asc"; });

  return { remainingText: rem, routePreference, sortPreference };
}

function splitRouteFragments(routeText, portsMap, activePortSet) {
  const cleaned = String(routeText || "").replace(/^[,\s]+|[,\s]+$/g, "").trim();
  if (!cleaned) return { mode: "empty", originRaw: "", destRaw: "" };

  // 1. Explicit directional connector: 从 A 到 B / A 到 B / A to B / A -> B
  const dirMatch = cleaned.match(/^(?:从|from\s+)?(.+?)\s*(?:->|→|=>|\bto\b|到|至|去|前往)\s*(.+)$/i);
  if (dirMatch) {
    return {
      mode: "directional",
      originRaw: dirMatch[1].replace(/^(?:从|from\s+)/i, "").trim(),
      destRaw: dirMatch[2].replace(/^[,.\s]+|[,.\s]+$/g, "").trim()
    };
  }

  // 1b. Trailing connector with missing destination: e.g. "古晋到" / "Kuching to"
  const danglingOrig = cleaned.match(/^(?:从|from\s+)?(.+?)\s*(?:->|→|=>|\bto\b|到|至|去|前往)$/i);
  if (danglingOrig) {
    return { mode: "origin_only", originRaw: danglingOrig[1].trim(), destRaw: "" };
  }

  // 2. Check if full string resolves as ONE single port (e.g. "Port Klang", "Cat Lai", "Hong Kong", "古晋")
  const wholeRes = resolvePortExpression(cleaned, portsMap, activePortSet);
  if (["resolved", "ambiguous"].includes(wholeRes.status)) {
    return { mode: "origin_only", originRaw: cleaned, destRaw: "" };
  }

  // 3. Whitespace / comma separated multi-token partition (e.g. "KCH SHA", "MYKCH CNSHA", "Port Klang Hong Kong")
  const words = cleaned.split(/[\s,]+/).filter(Boolean);
  if (words.length >= 2) {
    for (let splitAt = 1; splitAt < words.length; splitAt += 1) {
      const left = words.slice(0, splitAt).join(" ");
      const right = words.slice(splitAt).join(" ");
      const rL = resolvePortExpression(left, portsMap, activePortSet);
      const rR = resolvePortExpression(right, portsMap, activePortSet);
      const ok = (r) => ["resolved", "ambiguous", "fuzzy_suggestion"].includes(r.status);
      if (ok(rL) && ok(rR)) {
        return { mode: "spaced_pair", originRaw: left, destRaw: right };
      }
    }
    if (words.length === 2) {
      return { mode: "spaced_pair", originRaw: words[0], destRaw: words[1] };
    }
  }

  // 4. Hyphenated pair (e.g. "KCH-SHA")
  const hy = cleaned.match(/^([A-Za-z0-9\u4e00-\u9fff]{2,20})\s*[-~—]\s*([A-Za-z0-9\u4e00-\u9fff]{2,20})$/);
  if (hy) {
    return { mode: "hyphen_pair", originRaw: hy[1], destRaw: hy[2] };
  }

  // 5. Fallback single unknown / fuzzy port phrase (e.g. "Shaghai", "Atlantis")
  return { mode: "origin_only", originRaw: cleaned, destRaw: "" };
}

function buildLiveSuggestions(query, parsed, portsMap, activePortSet, { recentQueries = [], favoriteRoutes = [] } = {}) {
  const suggestions = [];
  const seenKeys = new Set();
  const pushSugg = (s) => {
    if (suggestions.length >= 5) return;
    if (!s || !s.key || seenKeys.has(s.key)) return;
    seenKeys.add(s.key);
    suggestions.push(s);
  };

  // Priority 1: Exact complete parsed route ready to run
  if (parsed.state === INTENT_STATES.READY && parsed.originPortCode && parsed.destinationPortCode) {
    const oRec = portsMap?.[parsed.originPortCode];
    const dRec = portsMap?.[parsed.destinationPortCode];
    const oName = oRec?.port_name_cn || parsed.originPortCode;
    const dName = dRec?.port_name_cn || parsed.destinationPortCode;
    const dateBadge = parsed.dateResolution?.dateSpecified ? ` · ${parsed.dateResolution.label}` : "";
    pushSugg({
      key: `ready:${parsed.originPortCode}:${parsed.destinationPortCode}:${parsed.departureDateFrom}:${parsed.departureDateTo}`,
      kind: "intent_ready",
      title: `${oName} (${parsed.originPortCode}) → ${dName} (${parsed.destinationPortCode})${dateBadge}`,
      subtitle: "已识别完整条件 · 回车或点击立即查询",
      badge: "查询",
      action: "execute_intent"
    });
  }

  // Priority 2: Disambiguation / fuzzy correction candidates (up to 5 total)
  if (parsed.state === INTENT_STATES.NEEDS_CONFIRMATION) {
    for (const p of parsed.confirmationPrompts || []) {
      if (p.type === "port") {
        for (const cand of p.candidates || []) {
          pushSugg({
            key: `confirm:${p.role}:${cand.port_code}`,
            kind: "confirm_port",
            role: p.role,
            port: cand,
            title: `${cand.port_name_cn} · ${cand.country_code} (${cand.port_code})`,
            subtitle: `${cand.port_name}${cand.has_schedule ? " · 近期有航次" : " · 当前快照无航次"}`,
            badge: p.role === "origin" ? "设为起运" : "设为目的",
            action: "confirm_port"
          });
        }
      } else if (p.type === "date") {
        for (const cand of p.candidates || []) {
          pushSugg({
            key: `confirm:date:${cand.from}:${cand.to}`,
            kind: "confirm_date",
            dateCandidate: cand,
            title: `确认日期：${cand.label}`,
            subtitle: p.reason || "确认跨年/未来日期区间",
            badge: "确认日期",
            action: "confirm_date"
          });
        }
      }
    }
  }

  // Priority 3: Single port / prefix matches in Recent, Favorites, & Registry (for autocomplete feel like "Kuch")
  const rawTrim = String(query || "").trim();
  const qLower = rawTrim.toLowerCase();
  const singleRes = parsed.originResolution && !parsed.destinationResolution?.portCode
    ? parsed.originResolution
    : null;

  if (singleRes?.portCode && portsMap?.[singleRes.portCode]) {
    const code = singleRes.portCode;
    const rec = portsMap[code];
    pushSugg({
      key: `port:${code}`,
      kind: "set_origin_port",
      port: rec,
      title: `${rec.port_name_cn} · ${rec.port_name} (${code})`,
      subtitle: "填入起运港，继续选择目的港",
      badge: "起运港",
      action: "fill_origin"
    });
  }

  if (rawTrim) {
    for (const fav of favoriteRoutes) {
      const hay = `${fav.origin} ${fav.destination} ${fav.originLabel || ""} ${fav.destinationLabel || ""} ${portsMap?.[fav.origin]?.port_name || ""} ${portsMap?.[fav.destination]?.port_name || ""}`.toLowerCase();
      if (hay.includes(qLower) || (singleRes?.portCode && (fav.origin === singleRes.portCode || fav.destination === singleRes.portCode))) {
        pushSugg({
          key: `fav:${fav.origin}:${fav.destination}`,
          kind: "favorite_route",
          route: fav,
          title: `${fav.originLabel || fav.origin} → ${fav.destinationLabel || fav.destination}`,
          subtitle: "常用航线收藏",
          badge: "收藏",
          action: "apply_route"
        });
      }
    }
    for (const rec of recentQueries) {
      const hay = `${rec.origin} ${rec.destination} ${rec.originLabel || ""} ${rec.destinationLabel || ""} ${portsMap?.[rec.origin]?.port_name || ""} ${portsMap?.[rec.destination]?.port_name || ""}`.toLowerCase();
      if (hay.includes(qLower) || (singleRes?.portCode && (rec.origin === singleRes.portCode || rec.destination === singleRes.portCode))) {
        pushSugg({
          key: `rec:${rec.origin}:${rec.destination}`,
          kind: "recent_route",
          route: rec,
          title: `${rec.originLabel || rec.origin} → ${rec.destinationLabel || rec.destination}`,
          subtitle: rec.dateFrom && rec.dateTo ? `最近查询 · ${rec.dateFrom.slice(5)}~${rec.dateTo.slice(5)}` : "最近查询",
          badge: "最近",
          action: "apply_route"
        });
      }
    }
  } else {
    for (const rec of recentQueries) {
      pushSugg({
        key: `rec:${rec.origin}:${rec.destination}`,
        kind: "recent_route",
        route: rec,
        title: `${rec.originLabel || rec.origin} → ${rec.destinationLabel || rec.destination}`,
        subtitle: rec.dateFrom && rec.dateTo ? `最近查询 · ${rec.dateFrom.slice(5)}~${rec.dateTo.slice(5)}` : "最近查询",
        badge: "最近",
        action: "apply_route"
      });
    }
    for (const fav of favoriteRoutes) {
      pushSugg({
        key: `fav:${fav.origin}:${fav.destination}`,
        kind: "favorite_route",
        route: fav,
        title: `${fav.originLabel || fav.origin} → ${fav.destinationLabel || fav.destination}`,
        subtitle: "常用航线收藏",
        badge: "收藏",
        action: "apply_route"
      });
    }
  }

  return suggestions.slice(0, 5);
}

/**
 * Layer E: Intent Parser
 * Converts free-form CN / EN / mixed shipping queries into deterministic structured criteria.
 */
export function parseSearchIntent(rawInput, {
  portsMap = {},
  activePortCodes = null,
  todayIso = localTodayIso(),
  defaultFrom = null,
  defaultTo = null,
  recentQueries = [],
  favoriteRoutes = []
} = {}) {
  const rawQuery = String(rawInput || "");
  const normalizedQuery = normalizeIntentInput(rawQuery);
  const activePortSet = activePortCodes instanceof Set
    ? activePortCodes
    : (Array.isArray(activePortCodes) ? new Set(activePortCodes) : null);

  if (!normalizedQuery) {
    return {
      state: INTENT_STATES.EMPTY,
      rawQuery,
      normalizedQuery: "",
      originPortCode: null,
      destinationPortCode: null,
      originResolution: null,
      destinationResolution: null,
      departureDateFrom: defaultFrom || todayIso,
      departureDateTo: defaultTo || addCalendarDays(defaultFrom || todayIso, 45),
      dateResolution: { dateSpecified: false, inheritedDate: true, status: "inherited" },
      routePreference: null,
      sortPreference: null,
      unresolvedFields: ["originPortCode", "destinationPortCode"],
      confirmationPrompts: [],
      suggestions: buildLiveSuggestions("", { state: INTENT_STATES.EMPTY }, portsMap, activePortSet, { recentQueries, favoriteRoutes }),
      confidence: 0,
      matchType: "empty"
    };
  }

  // 1. Extract business preferences (route & sort)
  const prefRes = resolvePreferences(normalizedQuery);
  // 2. Extract calendar date range / relative window
  const dateRes = resolveDateIntent(prefRes.remainingText, { todayIso, defaultFrom, defaultTo });
  // 3. Split & resolve POL / POD from remaining route phrase
  const routeSplit = splitRouteFragments(dateRes.remainingText, portsMap, activePortSet);

  const originResolution = routeSplit.originRaw
    ? resolvePortExpression(routeSplit.originRaw, portsMap, activePortSet)
    : null;
  const destinationResolution = routeSplit.destRaw
    ? resolvePortExpression(routeSplit.destRaw, portsMap, activePortSet)
    : null;

  const originPortCode = originResolution?.status === "resolved" ? originResolution.portCode : null;
  const destinationPortCode = destinationResolution?.status === "resolved" ? destinationResolution.portCode : null;

  const unresolvedFields = [];
  const confirmationPrompts = [];

  const handlePortResolution = (role, res) => {
    const field = role === "origin" ? "originPortCode" : "destinationPortCode";
    if (!res || res.status === "empty") {
      unresolvedFields.push(field);
      return;
    }
    if (res.status !== "resolved") {
      unresolvedFields.push(field);
      confirmationPrompts.push({
        type: "port",
        role,
        query: res.query,
        status: res.status,
        reason: res.reason,
        candidates: res.candidates || []
      });
    }
  };

  handlePortResolution("origin", originResolution);
  handlePortResolution("destination", destinationResolution);

  if (originPortCode && destinationPortCode && originPortCode === destinationPortCode) {
    unresolvedFields.push("destinationPortCode");
    confirmationPrompts.push({
      type: "same_port",
      role: "destination",
      reason: `起运港与目的港不能同为 ${originPortCode}，请修改其中一个港口`,
      candidates: []
    });
  }

  if (dateRes.needsConfirmation) {
    unresolvedFields.push("departureDate");
    confirmationPrompts.push({
      type: "date",
      query: dateRes.label,
      status: dateRes.status,
      reason: dateRes.reason,
      candidates: dateRes.candidates || []
    });
  }

  let state = INTENT_STATES.PARSING;
  if (confirmationPrompts.length > 0) {
    state = INTENT_STATES.NEEDS_CONFIRMATION;
  } else if (originPortCode && destinationPortCode && originPortCode !== destinationPortCode && !dateRes.needsConfirmation) {
    state = INTENT_STATES.READY;
  } else {
    state = INTENT_STATES.PARSING;
  }

  const confParts = [
    originResolution?.confidence ?? 0,
    destinationResolution?.confidence ?? 0
  ].filter((n) => n > 0);
  const confidence = state === INTENT_STATES.READY
    ? Number((confParts.reduce((a, b) => a + b, 0) / Math.max(1, confParts.length)).toFixed(2))
    : Number(((confParts[0] || 0) * 0.5).toFixed(2));

  const out = {
    state,
    rawQuery,
    normalizedQuery,
    originPortCode,
    destinationPortCode,
    originResolution,
    destinationResolution,
    departureDateFrom: dateRes.from || defaultFrom || todayIso,
    departureDateTo: dateRes.to || defaultTo || addCalendarDays(defaultFrom || todayIso, 45),
    dateResolution: dateRes,
    routePreference: prefRes.routePreference,
    sortPreference: prefRes.sortPreference,
    unresolvedFields: [...new Set(unresolvedFields)],
    confirmationPrompts,
    suggestions: [],
    confidence,
    matchType: state === INTENT_STATES.READY
      ? `${originResolution?.matchType || ""}+${destinationResolution?.matchType || ""}`
      : (confirmationPrompts[0]?.status || routeSplit.mode || "incomplete")
  };

  out.suggestions = buildLiveSuggestions(normalizedQuery, out, portsMap, activePortSet, { recentQueries, favoriteRoutes });
  return out;
}

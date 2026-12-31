/* SITC JIAXIANG · The port that a customer's words stand for, and calendar days.
 * Used by the live pages and by the server. The answers come only from SITC's port list and the names below.
 */

/**
 * Deterministic shipping aliases grounded in verified SITC UN/LOCODEs & registered ports.
 * - Direct entries map uniquely to an exact verified UN/LOCODE in the SITC registry.
 * - Ambiguous group entries MUST trigger user confirmation before querying.
 */
const VERIFIED_PORT_ALIASES = Object.freeze({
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

export function addCalendarDays(isoStr, deltaDays) {
  const ms = Date.parse(`${String(isoStr || "").slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(ms)) return isoStr;
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Damerau-Levenshtein distance for single-character typo / transposition suggestions.
 */
function damerauLevenshtein(aRaw, bRaw) {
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
 * Finds the one port that a name, code or abbreviation means. Several possible ports, or a likely typo, are never chosen.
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

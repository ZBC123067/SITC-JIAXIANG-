/* SITC JIAXIANG · Commercial Ocean Freight Rate Engine & Admin Store
 * Supports:
 *   - Multi-origin (POL -> POD) public market tariff table (USD 20'GP / 40'GP & 40'HQ)
 *   - Owner's exact Excel / CSV rate format ("启运港 | 目的港/POD | AREA | 运价/表价 | 备注/INCL")
 *   - Multi-port splitting ("SHANGHAI/NINGBO", "OSAKA & TOKYO", "TAIWAN(KEELUNG/KAOHSIUNG/TAICHUNG)")
 *   - Dynamic formula add-on rates ("QINGDAO+USD10/20", "DALIAN+USD30/40", "XIAMEN+USD50/60")
 *   - Private source file (SITC_EAST_MY_RATES_FILE, or server/data/rates-table.json, which Git ignores)
 *   - Editable .xlsx template & current-table export (zero-CVE fflate)
 * Zero fabricated rates: unmaintained POL->POD routes always return { hasRate: false }.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";
import { parseCsvText, parseXlsxBuffer } from "./intake/xlsx-safe-reader.mjs";
import { sanitizeSpreadsheetText } from "./tracking/xlsx-tracking-export.mjs";
import { findPort, originInTitle, portCode, samePort } from "./port-names.mjs";
import { laneProblem, rowProblem } from "./sheet-problems.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_RATES_FILE = path.resolve(__dirname, "../data/rates-table.json");
const ratesFile = () => process.env.SITC_EAST_MY_RATES_FILE || DEFAULT_RATES_FILE;

const ORIGIN_META = {
  MYBKI: { code: "MYBKI", label: "亚庇 (KK)", nameEn: "KOTA KINABALU", sheetName: "KK" },
  MYBTU: { code: "MYBTU", label: "民都鲁 (BINTULU)", nameEn: "BINTULU", sheetName: "BINTULU" },
  MYKCH: { code: "MYKCH", label: "古晋 (KUCHING)", nameEn: "KUCHING", sheetName: "KUCHING" },
  CNSHA: { code: "CNSHA", label: "上海 (SHANGHAI)", nameEn: "SHANGHAI", sheetName: "SHANGHAI" },
  MYPKG: { code: "MYPKG", label: "巴生港 (PORT KLANG)", nameEn: "PORT KLANG", sheetName: "PORT_KLANG" },
  MYMYY: { code: "MYMYY", label: "美里 (MIRI)", nameEn: "MIRI", sheetName: "MIRI" },
  MYSBW: { code: "MYSBW", label: "诗巫 (SIBU)", nameEn: "SIBU", sheetName: "SIBU" }
};

export function originLabelForCode(code) {
  const upper = String(code || "").trim().toUpperCase();
  if (ORIGIN_META[upper]) return ORIGIN_META[upper].label;
  const port = findPort(upper);
  return port ? `${port.nameCn} (${upper})` : upper;
}

/**
 * Splits a multi-port POD cell from Owner's rate sheet into individual resolved ports + optional T/S note.
 * Names that no port list has come back in `unknown`, so that the administrator can correct the cell.
 * Handles:
 *   - "SHANGHAI/NINGBO", "上海、宁波"
 *   - "OSAKA & TOKYO"
 *   - "YOKOHAMA/NAGOYA//KOBE/HAKATA"
 *   - "TAIWAN(KEELUNG/KAOHSIUNG/TAICHUNG)"
 *   - "TIANJIN(XINGANG)/DALIAN"
 *   - "FUZHOU(MAWEI)-(T/S XIAMEN)"
 *   - "YANTAI(T/S QINGDAO)"
 */
export function expandPodCell(rawPod) {
  const original = String(rawPod || "").trim();
  if (!original) return { ports: [], unknown: [], tsNote: "", rawGroup: "" };

  let working = original.normalize("NFKC").replace(/\s+/g, " ").trim();
  let tsNote = "";

  // Extract transshipment annotation: -(T/S XIAMEN) or (T/S QINGDAO) or (T/S AT DALIAN) or (T/S SHEKOU/NANSHA)
  const tsMatch = working.match(/-?\s*\(\s*T\/S\s+([^)]+)\s*\)/i);
  if (tsMatch) {
    tsNote = `T/S ${tsMatch[1].trim()}`;
    working = working.replace(tsMatch[0], "").trim().replace(/-+$/, "").trim();
  }

  // Handle region wrapper like "TAIWAN(KEELUNG/KAOHSIUNG/TAICHUNG)"
  const regionGroupMatch = working.match(/^(?:TAIWAN|台湾)\s*\(([^)]+)\)$/i);
  if (regionGroupMatch) {
    working = regionGroupMatch[1].trim();
  }

  // Split by "/", "&" or "、" outside parentheses
  const parts = [];
  let buf = "";
  let depth = 0;
  for (let i = 0; i < working.length; i++) {
    const ch = working[i];
    if (ch === "(") depth++;
    else if (ch === ")" && depth > 0) depth--;
    if (depth === 0 && "/&、".includes(ch)) {
      if (buf.trim()) parts.push(buf.trim());
      buf = "";
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) parts.push(buf.trim());

  const seen = new Set();
  const ports = [];
  const unknown = [];
  for (const part of parts) {
    const resolved = findPort(part);
    if (!resolved) unknown.push(part);
    if (!resolved || seen.has(resolved.code)) continue;
    seen.add(resolved.code);
    ports.push(resolved);
  }

  return {
    ports,
    unknown,
    tsNote,
    rawGroup: original
  };
}

/**
 * Parses a rate expression cell:
 *   - Numeric pair: "500/650", "USD 500/650"
 *   - Formula add-on: "QINGDAO+USD10/20", "DALIAN+USD30/40", "青岛+USD10/20"
 */
export function parseRateExpression(rawExpr) {
  const clean = String(rawExpr || "").normalize("NFKC").trim().replace(/\s+/g, " ");
  if (!clean) return { kind: "empty", rateExpr: "" };

  // Formula add-on: BASE + USD add20/add40
  const formulaMatch = clean.match(/^(\p{L}[\p{L}\s]{1,30}?)\s*\+\s*(?:USD)?\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/iu);
  if (formulaMatch) {
    const baseName = formulaMatch[1].trim().toUpperCase();
    const baseResolved = findPort(baseName);
    return {
      kind: "formula",
      rateExpr: clean.toUpperCase().replace(/\s+/g, ""),
      formulaBaseName: baseName,
      formulaBaseCode: baseResolved?.code || baseName,
      formulaAdd20: Number(formulaMatch[2]),
      formulaAdd40: Number(formulaMatch[3]),
      rate20: null,
      rate40: null
    };
  }

  // Standard numeric pair: 500/650 or USD 500 / 650
  const pairMatch = clean.match(/^(?:USD)?\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/i);
  if (pairMatch) {
    const r20 = Number(pairMatch[1]);
    const r40 = Number(pairMatch[2]);
    return {
      kind: "direct",
      rateExpr: `${r20}/${r40}`,
      rate20: r20,
      rate40: r40,
      formulaBaseName: null,
      formulaBaseCode: null,
      formulaAdd20: null,
      formulaAdd40: null
    };
  }

  return { kind: "unknown", rateExpr: clean, rate20: null, rate40: null };
}

/**
 * Resolves all formula-based rate items against their same-origin base port
 * and computes non-destructive data quality warnings.
 */
export function resolveAndAuditRates(source = []) {
  // Tables saved by an earlier version can hold another code for the same port.
  const items = source.map((item) => ({ ...item, originCode: samePort(item?.originCode), podCode: samePort(item?.podCode),
    formulaBaseCode: samePort(item?.formulaBaseCode) || null }));
  const byKey = new Map();
  for (const item of items) {
    if (!item.originCode || !item.podCode) continue;
    byKey.set(`${item.originCode}|${item.podCode}`, item);
  }

  const warnings = [];
  const resolvedItems = [];

  for (const raw of items) {
    const item = { ...raw };
    item.warnings = [];

    if (item.formulaBaseCode && Number.isFinite(item.formulaAdd20) && Number.isFinite(item.formulaAdd40)) {
      const base = byKey.get(`${item.originCode}|${item.formulaBaseCode}`);
      if (base && !base.formulaBaseCode && Number.isFinite(base.rate20) && Number.isFinite(base.rate40)) {
        item.rate20 = Number(base.rate20) + Number(item.formulaAdd20);
        item.rate40 = Number(base.rate40) + Number(item.formulaAdd40);
        item.formulaBreakdown = `${item.formulaBaseName || item.formulaBaseCode} (${base.rate20}/${base.rate40}) + USD ${item.formulaAdd20}/${item.formulaAdd40}`;
      } else {
        item.rate20 = null;
        item.rate40 = null;
        item.formulaBreakdown = `${item.rateExpr} (未找到基准港 ${item.formulaBaseName || item.formulaBaseCode})`;
        const w = `${item.originCode} → ${item.podCode} 公式基准港 ${item.formulaBaseCode} 未维护`;
        item.warnings.push(w);
        warnings.push(w);
      }
    }

    // Non-destructive anomaly checks (preserve Owner's exact values!)
    if (Number.isFinite(item.rate20) && Number.isFinite(item.rate40) && item.rate40 < item.rate20) {
      const w = `${item.originCode} → ${item.podNameEn || item.podCode}: 40HQ (${item.rate40}) 低于 20GP (${item.rate20})，请确认是否录入笔误`;
      item.warnings.push(w);
      warnings.push(w);
    }
    if (item.includes && /^(kk|bintulu|kuching)$/i.test(item.includes.trim())) {
      const w = `${item.originCode} → ${item.podNameEn || item.podCode}: 备注列为 "${item.includes}"，请确认是否为 INCL LSS`;
      item.warnings.push(w);
      warnings.push(w);
    }

    resolvedItems.push(item);
  }

  return { items: resolvedItems, warnings };
}

function detectColumnIndices(headerRow = []) {
  const norm = headerRow.map((c) => String(c || "").trim().toUpperCase());
  const findIdx = (patterns) => norm.findIndex((h) => patterns.some((p) => p.test(h)));
  const originIdx = findIdx([/^启运港$/, /^POL$/, /^ORIGIN/, /^起运港$/]);
  const podIdx = findIdx([/^目的港$/, /^POD$/, /^DESTINATION/]);
  const areaIdx = findIdx([/^AREA$/, /^区域$/, /^国家$/, /^REGION$/]);
  const rateIdx = findIdx([/^运价$/, /^表价$/, /^RATE(?!20|40)/, /^OF/, /20GP.*40/]);
  const rate20Idx = findIdx([/^20GP/, /^20'GP/, /^RATE20/]);
  const rate40Idx = findIdx([/^40HQ/, /^40'HQ/, /^40GP/, /^RATE40/]);
  const remarkIdx = findIdx([/^备注$/, /^REMARK/, /^INCL/, /^附加费$/]);

  if (podIdx >= 0 && (rateIdx >= 0 || (rate20Idx >= 0 && rate40Idx >= 0))) {
    return {
      hasHeader: true,
      originIdx,
      podIdx,
      areaIdx,
      rateIdx,
      rate20Idx,
      rate40Idx,
      groupIdx: findIdx([/^原表港口组合$/]),
      remarkIdx
    };
  }
  return {
    hasHeader: false,
    originIdx: 0,
    podIdx: 1,
    areaIdx: 2,
    rateIdx: 3,
    rate20Idx: -1,
    rate40Idx: -1,
    remarkIdx: 4
  };
}

/**
 * Parses rows from one worksheet/table into normalized rate items.
 * Destinations that no port list has are added to `skipped` with the position of their cell.
 */
export function parseRateSheetRows(rows = [], { defaultOrigin = "", nowIso = new Date().toISOString(),
  rowNumbers = [], sheet = "", skipped = [] } = {}) {
  if (!Array.isArray(rows) || !rows.length) return [];

  // Find header row within first 5 rows
  let startRow = 0;
  let cols = detectColumnIndices(rows[0]);
  if (cols.hasHeader) {
    startRow = 1;
  } else {
    for (let i = 1; i < Math.min(5, rows.length); i++) {
      const candidate = detectColumnIndices(rows[i]);
      if (candidate.hasHeader) {
        cols = candidate;
        startRow = i + 1;
        break;
      }
    }
  }

  let currentOrigin = portCode(defaultOrigin);
  let currentArea = "";
  const items = [];

  for (let i = startRow; i < rows.length; i++) {
    const row = Array.isArray(rows[i]) ? rows[i] : [];
    const at = { sheet, row: rowNumbers[i] ?? i + 1 };
    const rawOrigin = String(row[cols.originIdx] ?? "").trim();
    const rawPod = String(row[cols.podIdx] ?? "").trim();
    const rawArea = cols.areaIdx >= 0 ? String(row[cols.areaIdx] ?? "").trim() : "";

    if (rawOrigin) {
      currentOrigin = findPort(rawOrigin)?.code;
      if (!currentOrigin) throw rowProblem(at, "起运港未识别，请核对。");
    }
    if (rawArea) {
      currentArea = rawArea.toUpperCase();
    }

    if (!rawPod) continue;

    // Extract rate expression either from combined "运价/表价" column or split 20GP / 40HQ columns
    let rawRateStr = "";
    if (cols.rateIdx >= 0) {
      rawRateStr = String(row[cols.rateIdx] ?? "").trim();
    } else if (cols.rate20Idx >= 0 && cols.rate40Idx >= 0) {
      const r20 = String(row[cols.rate20Idx] ?? "").trim();
      const r40 = String(row[cols.rate40Idx] ?? "").trim();
      if (r20 || r40) rawRateStr = `${r20}/${r40}`;
    }
    if (!rawRateStr) continue;

    const rawRemark = cols.remarkIdx >= 0 ? String(row[cols.remarkIdx] ?? "").trim() : "";
    const parsedRate = parseRateExpression(rawRateStr);
    if (parsedRate.kind === "empty") continue;
    if (!currentOrigin) throw rowProblem(at, "缺少起运港。");
    if (parsedRate.kind === "unknown") throw rowProblem(at, "运价格式无法识别，请写成 500/650 或 QINGDAO+USD10/20。");

    const { ports, unknown, tsNote, rawGroup } = expandPodCell(rawPod);
    for (const name of unknown) skipped.push({ ...at, name });

    for (const pod of ports) {
      items.push({
        originCode: currentOrigin,
        podCode: pod.code,
        podNameEn: pod.nameEn,
        podNameCn: pod.nameCn,
        podGroupLabel: String(row[cols.groupIdx] || "").trim() || rawGroup,
        area: currentArea || "OTHER",
        currency: "USD",
        rateExpr: parsedRate.rateExpr,
        rate20: parsedRate.rate20,
        rate40: parsedRate.rate40,
        formulaBaseName: parsedRate.formulaBaseName || null,
        formulaBaseCode: parsedRate.formulaBaseCode || null,
        formulaAdd20: parsedRate.formulaAdd20 ?? null,
        formulaAdd40: parsedRate.formulaAdd40 ?? null,
        includes: rawRemark,
        tsNote: tsNote || "",
        updatedAt: nowIso
      });
    }
  }

  return items;
}

export function parseRatesFromXlsxBuffer(buffer, { nowIso = new Date().toISOString() } = {}) {
  const { tables } = parseXlsxBuffer(buffer);
  const allItems = [], skipped = [];
  for (const { sheetName, rows, rowNumbers } of tables) {
    allItems.push(...parseRateSheetRows(rows, { defaultOrigin: originInTitle(sheetName), nowIso, rowNumbers,
      sheet: tables.length > 1 ? sheetName : "", skipped }));
  }
  return { ...resolveAndAuditRates(dedupeRateItems(allItems)), skipped };
}

export function parseRatesFromCsvText(csvText, { defaultOrigin = "", nowIso = new Date().toISOString() } = {}) {
  const { rows, rowNumbers } = parseCsvText(csvText).tables[0] || {};
  const skipped = [];
  const items = parseRateSheetRows(rows, { defaultOrigin, nowIso, rowNumbers, skipped });
  return { ...resolveAndAuditRates(dedupeRateItems(items)), skipped };
}

function dedupeRateItems(items = []) {
  const map = new Map();
  for (const item of items) {
    if (!item?.originCode || !item?.podCode) continue;
    const key = `${item.originCode}|${item.podCode}`;
    const previous = map.get(key);
    if (previous && ["rateExpr", "includes", "tsNote", "currency"].some(k => previous[k] !== item[k])) {
      throw laneProblem(item, "出现不同运价或条款，请核对重复行。");
    }
    map.set(key, item);
  }
  return Array.from(map.values());
}

export function loadRatesStore(filePath = ratesFile()) {
  try {
    if (fs.existsSync(filePath)) {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
      const { items, warnings } = resolveAndAuditRates(Array.isArray(raw.items) ? raw.items : []);
      return {
        version: raw.version || 1,
        updated_at: raw.updated_at || new Date().toISOString(),
        source_label: raw.source_label || "东马市场价格表",
        items,
        warnings
      };
    }
  } catch (err) {
    console.warn("[rate-engine] Failed to read rates store:", err.message);
  }
  return {
    version: 1,
    updated_at: new Date().toISOString(),
    source_label: "未初始化",
    items: [],
    warnings: []
  };
}

export function saveRatesStore(store, filePath = ratesFile()) {
  const { items, warnings } = resolveAndAuditRates(dedupeRateItems(store.items || []));
  const payload = {
    version: Number(store.version || 1),
    updated_at: new Date().toISOString(),
    source_label: store.source_label || "SITC 运价维护表",
    items
  };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
  return { ...payload, warnings };
}

export function summarizeOrigins(items = []) {
  const counts = new Map();
  for (const it of items) {
    const code = String(it.originCode || "").toUpperCase();
    if (!code) continue;
    counts.set(code, (counts.get(code) || 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => {
      const order = { MYBKI: 1, MYBTU: 2, MYKCH: 3, CNSHA: 4 };
      return (order[a[0]] || 99) - (order[b[0]] || 99) || a[0].localeCompare(b[0]);
    })
    .map(([code, count]) => ({
      code,
      label: originLabelForCode(code),
      count
    }));
}

export function lookupRate(store, originCode, destinationCode) {
  const pol = portCode(originCode);
  const rawPod = String(destinationCode || "").trim().toUpperCase();
  if (!pol || !rawPod) return { hasRate: false, originCode: pol, podCode: rawPod };

  const items = Array.isArray(store?.items) ? store.items : [];
  const exact = items.find((it) => it.originCode === pol && samePort(it.podCode) === samePort(rawPod));
  if (exact?.of && Object.values(exact.of).some(Number.isFinite)) return { ...exact, hasRate: true };
  if (!exact || !Number.isFinite(exact.rate20) || !Number.isFinite(exact.rate40)) {
    return { hasRate: false, originCode: pol, podCode: rawPod };
  }

  return {
    hasRate: true,
    ...exact,
    rate20: Number(exact.rate20),
    rate40: Number(exact.rate40)
  };
}

export function upsertRateItem(input, filePath = ratesFile()) {
  const store = loadRatesStore(filePath);
  const originCode = portCode(input.originCode || input.origin);
  if (!originCode) throw new Error("起运港不能为空");

  let podCode = String(input.podCode || "").trim().toUpperCase();
  let podNameEn = String(input.podNameEn || input.podName || "").trim().toUpperCase();
  let podNameCn = String(input.podNameCn || "").trim();

  if (!podCode && podNameEn) {
    const resolved = findPort(podNameEn);
    if (resolved) {
      podCode = resolved.code;
      podNameEn = resolved.nameEn;
      podNameCn = podNameCn || resolved.nameCn;
    }
  } else if (podCode) {
    const resolved = findPort(podCode);
    podCode = resolved?.code || podCode;
    if (!podNameEn) podNameEn = resolved?.nameEn || podCode;
    if (!podNameCn) podNameCn = resolved?.nameCn || podNameEn;
  }
  if (!podCode) throw new Error("目的港不能为空");

  const nowIso = new Date().toISOString();
  let parsedRate;
  if (input.rateExpr && String(input.rateExpr).includes("+")) {
    parsedRate = parseRateExpression(input.rateExpr);
    if (parsedRate.kind !== "formula") {
      throw new Error("公式格式无效，示例：QINGDAO+USD10/20");
    }
  } else {
    const r20 = Number(input.rate20);
    const r40 = Number(input.rate40);
    if (!Number.isFinite(r20) || r20 < 0 || !Number.isFinite(r40) || r40 < 0) {
      throw new Error("20GP 与 40HQ 运价必须为有效非负数字");
    }
    parsedRate = {
      kind: "direct",
      rateExpr: `${r20}/${r40}`,
      rate20: r20,
      rate40: r40,
      formulaBaseName: null,
      formulaBaseCode: null,
      formulaAdd20: null,
      formulaAdd40: null
    };
  }

  const nextItem = {
    originCode,
    podCode,
    podNameEn: podNameEn || podCode,
    podNameCn: podNameCn || podNameEn || podCode,
    podGroupLabel: String(input.podGroupLabel || podNameEn || podCode).trim(),
    area: String(input.area || "OTHER").trim().toUpperCase(),
    currency: "USD",
    rateExpr: parsedRate.rateExpr,
    rate20: parsedRate.rate20,
    rate40: parsedRate.rate40,
    formulaBaseName: parsedRate.formulaBaseName,
    formulaBaseCode: parsedRate.formulaBaseCode,
    formulaAdd20: parsedRate.formulaAdd20,
    formulaAdd40: parsedRate.formulaAdd40,
    includes: String(input.includes || "").trim(),
    tsNote: String(input.tsNote || "").trim(),
    updatedAt: nowIso
  };

  const idx = store.items.findIndex((it) => it.originCode === originCode && it.podCode === podCode);
  if (idx >= 0) store.items[idx] = nextItem;
  else store.items.push(nextItem);

  const saved = saveRatesStore(store, filePath);
  const savedItem = saved.items.find((it) => it.originCode === originCode && it.podCode === podCode);
  return { item: savedItem, store: saved };
}

export function deleteRateItem(originCodeRaw, podCodeRaw, filePath = ratesFile()) {
  const store = loadRatesStore(filePath);
  const originCode = portCode(originCodeRaw);
  const podCode = samePort(String(podCodeRaw || "").trim().toUpperCase());
  const before = store.items.length;
  store.items = store.items.filter((it) => !(it.originCode === originCode && it.podCode === podCode));
  const deleted = store.items.length < before;
  const saved = saveRatesStore(store, filePath);
  return { deleted, store: saved };
}

export function importRatesIntoStore({ buffer = null, csvText = "", filename = "", mode = "replace_origins" }, filePath = ratesFile()) {
  const nowIso = new Date().toISOString();
  const ext = path.extname(String(filename || "")).toLowerCase();
  let parsed;
  if (buffer && (ext === ".xlsx" || (buffer[0] === 0x50 && buffer[1] === 0x4b))) {
    parsed = parseRatesFromXlsxBuffer(buffer, { nowIso });
  } else {
    const text = csvText || (buffer ? buffer.toString("utf8") : "");
    parsed = parseRatesFromCsvText(text, { nowIso });
  }

  if (!parsed.items.length) {
    throw new Error("未在上传文件中识别到有效运价行，请检查表头是否包含「启运港、目的港/POD、AREA、运价/表价」");
  }

  const existing = loadRatesStore(filePath);
  const importedOrigins = new Set(parsed.items.map((it) => it.originCode));
  let mergedItems;

  if (mode === "replace_all") {
    mergedItems = parsed.items;
  } else if (mode === "merge") {
    const map = new Map(existing.items.map((it) => [`${it.originCode}|${it.podCode}`, it]));
    for (const it of parsed.items) {
      map.set(`${it.originCode}|${it.podCode}`, it);
    }
    mergedItems = Array.from(map.values());
  } else {
    // Default "replace_origins": replace only the origins present in the uploaded file, keeping other origins intact
    const kept = existing.items.filter((it) => !importedOrigins.has(it.originCode));
    mergedItems = [...kept, ...parsed.items];
  }

  const saved = saveRatesStore({
    ...existing,
    source_label: filename ? `已导入 ${path.basename(filename)}` : existing.source_label,
    items: mergedItems
  }, filePath);

  return {
    importedCount: parsed.items.length,
    originsAffected: Array.from(importedOrigins),
    warnings: saved.warnings,
    store: saved
  };
}

// ============================================================================
// Editable .xlsx Export / Template Builder (matches Owner's exact 5-col layout)
// ============================================================================
function escapeXml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colLetter(idx) {
  let n = idx + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function buildWorksheetXml(rows = []) {
  const colWidths = [14, 34, 14, 22, 32, 32];
  const colsXml = `<cols>${colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`;
  const sheetData = rows.map((row, rIdx) => {
    const rowNum = rIdx + 1;
    const styleId = rIdx === 0 ? 1 : 0;
    const cells = row.map((val, cIdx) => {
      const ref = `${colLetter(cIdx)}${rowNum}`;
      const safe = sanitizeSpreadsheetText(String(val ?? ""), { allowEmpty: true });
      return `<c r="${ref}" t="inlineStr" s="${styleId}"><is><t>${escapeXml(safe)}</t></is></c>`;
    }).join("");
    return `<row r="${rowNum}"${rIdx === 0 ? ' ht="22" customHeight="1"' : ""}>${cells}</row>`;
  }).join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  ${colsXml}
  <sheetData>${sheetData}</sheetData>
</worksheet>`;
}

export function buildRateTemplateXlsxBuffer(store, { mode = "current" } = {}) {
  const items = Array.isArray(store?.items) ? store.items : [];
  const sheets = [];

  if (mode === "template" || !items.length) {
    sheets.push({
      name: "RATE_TEMPLATE",
      rows: [
        ["启运港", "目的港", "AREA", "运价", "备注"],
        ["KK", "SHANGHAI/NINGBO", "CHINA", "111/222", "INCL LSS"],
        ["", "QINGDAO", "CHINA", "333/444", "INCL LSS"],
        ["", "YANTAI(T/S QINGDAO)", "CHINA", "QINGDAO+USD10/20", "INCL LSS"],
        ["BINTULU", "SHANGHAI/NINGBO", "CHINA", "123/234", "INCL LSS"],
        ["KUCHING", "SHANGHAI", "CHINA", "222/333", "INCL LSS"]
      ]
    });
  } else {
    const grouped = new Map();
    for (const it of items) {
      if (!grouped.has(it.originCode)) grouped.set(it.originCode, []);
      grouped.get(it.originCode).push(it);
    }
    for (const [originCode, list] of grouped.entries()) {
      const sheetTitle = (ORIGIN_META[originCode]?.sheetName || originCode).slice(0, 31);
      const originLabel = ORIGIN_META[originCode]?.sheetName || originCode;
      const rows = [["启运港", "目的港", "AREA", "运价", "备注", "原表港口组合"]];
      list.forEach((it, idx) => {
        const podLabel = it.tsNote ? `${it.podNameEn}(${it.tsNote})` : (it.podNameEn || it.podCode);
        rows.push([
          idx === 0 ? originLabel : "",
          podLabel,
          it.area || "",
          it.rateExpr || `${it.rate20}/${it.rate40}`,
          it.includes || "",
          it.podGroupLabel || ""
        ]);
      });
      sheets.push({ name: sheetTitle, rows });
    }
  }

  const encoder = new TextEncoder();
  const files = {};
  const sheetEntriesXml = [];
  const relEntriesXml = [];
  const contentOverrideXml = [];

  sheets.forEach((sh, idx) => {
    const id = idx + 1;
    const sheetPath = `xl/worksheets/sheet${id}.xml`;
    files[sheetPath] = encoder.encode(buildWorksheetXml(sh.rows));
    sheetEntriesXml.push(`<sheet name="${escapeXml(sh.name)}" sheetId="${id}" r:id="rId${id}"/>`);
    relEntriesXml.push(`<Relationship Id="rId${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${id}.xml"/>`);
    contentOverrideXml.push(`<Override PartName="/${sheetPath}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
  });

  const stylesId = sheets.length + 1;
  relEntriesXml.push(`<Relationship Id="rId${stylesId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`);

  files["[Content_Types].xml"] = encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${contentOverrideXml.join("\n  ")}
</Types>`);

  files["_rels/.rels"] = encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`);

  files["xl/workbook.xml"] = encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheetEntriesXml.join("")}</sheets>
</workbook>`);

  files["xl/_rels/workbook.xml.rels"] = encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${relEntriesXml.join("\n  ")}
</Relationships>`);

  files["xl/styles.xml"] = encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF005BB5"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`);

  return Buffer.from(zipSync(files, { level: 6 }));
}

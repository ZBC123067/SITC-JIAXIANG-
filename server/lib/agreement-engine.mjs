/* SITC JIAXIANG · Customer Agreement Rate Engine & Admin Store
 * Supports:
 *   - Multi-agreement code pricing (POL -> POD) with strict customer isolation
 *   - Single-container contracts (e.g. 40HC-only like SAMPLE01, 20GP-only like SAMPLE05)
 *   - Selling price vs internal floor cost separation (cost20/cost40 NEVER exposed in customer lookup)
 *   - VIA routing notes, surcharge inclusions (INCL LSS EBS), Origin/Destination D&D free time
 *   - Multi-format CSV / .xlsx import (handles all 5 real SITC agreement sheet layouts)
 *   - Persistent JSON store (server/.cache/demo-agreements.json) + editable .xlsx export
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";
import { parseCsvText, parseXlsxBuffer } from "./intake/xlsx-safe-reader.mjs";
import { sanitizeSpreadsheetText } from "./tracking/xlsx-tracking-export.mjs";
import { expandPodCell, normalizeOriginCode } from "./rate-engine.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Keep legacy demo endpoints separate from private agreement imports.
export const DEFAULT_AGREEMENTS_FILE = path.resolve(__dirname, "../.cache/demo-agreements.json");

const EXTRA_ORIGIN_ALIASES = {
  "文莱": "BNMUA",
  "摩拉": "BNMUA",
  "文莱摩拉港": "BNMUA",
  BRUNEI: "BNMUA",
  MUARA: "BNMUA",
  BNMUA: "BNMUA"
};

const EXTRA_POD_CATALOG = {
  INCHON: { code: "KRINC", nameEn: "INCHEON", nameCn: "仁川" },
  "INCHEON NEW PORT": { code: "KRINC", nameEn: "INCHEON NEW PORT", nameCn: "仁川新港" },
  "INCHEON OLD PORT": { code: "KRINC", nameEn: "INCHEON OLD PORT", nameCn: "仁川旧港" },
  "BUSAN NEW PORT": { code: "KRPUS", nameEn: "BUSAN NEW PORT", nameCn: "釜山新港" },
  "BUSAN OLD PORT": { code: "KRPUS", nameEn: "BUSAN OLD PORT", nameCn: "釜山旧港" },
  "BANGKOK PAT": { code: "THBKK", nameEn: "BANGKOK PAT", nameCn: "曼谷 PAT" },
  "MANILA (NORTH PORT)": { code: "PHMNN", nameEn: "MANILA NORTH", nameCn: "马尼拉北港" },
  "MANILA (SOUTH PORT)": { code: "PHMNS", nameEn: "MANILA SOUTH", nameCn: "马尼拉南港" },
  HUANGPU: { code: "CNHUA", nameEn: "HUANGPU", nameCn: "黄埔" },
  FANGCHENGANG: { code: "CNFAN", nameEn: "FANGCHENGGANG", nameCn: "防城港" },
  FANGCHENGGANG: { code: "CNFAN", nameEn: "FANGCHENGGANG", nameCn: "防城港" },
  NANJING: { code: "CNNKG", nameEn: "NANJING", nameCn: "南京" },
  SUBIC: { code: "PHSFS", nameEn: "SUBIC", nameCn: "苏比克湾" },
  MAWEI: { code: "CNFOC", nameEn: "FUZHOU (MAWEI)", nameCn: "福州马尾" },
  CHITTAGONG: { code: "BDCGP", nameEn: "CHATTOGRAM", nameCn: "吉大港" },
  CALCUTTA: { code: "INCCU", nameEn: "KOLKATA", nameCn: "加尔各答" },
  ZHENJIANG: { code: "CNZHE", nameEn: "ZHENJIANG", nameCn: "镇江" },
  TAOYUAN: { code: "TWTAO", nameEn: "TAOYUAN", nameCn: "桃园" },
  SANSHUI: { code: "CNSSU", nameEn: "SANSHUI", nameCn: "三水" },
  SANSHAN: { code: "CNSSH", nameEn: "SANSHAN", nameCn: "三山" },
  BEIJIAO: { code: "CNBJO", nameEn: "BEIJIAO", nameCn: "北滘" },
  SUNDE: { code: "CNSUD", nameEn: "SHUNDE", nameCn: "顺德" },
  SHUNDE: { code: "CNSUD", nameEn: "SHUNDE", nameCn: "顺德" },
  "CHONG QING": { code: "CNCKG", nameEn: "CHONGQING", nameCn: "重庆" },
  CHONGQING: { code: "CNCKG", nameEn: "CHONGQING", nameCn: "重庆" },
  GAOMING: { code: "CNGOM", nameEn: "GAOMING", nameCn: "高明" },
  TONGLING: { code: "CNTOL", nameEn: "TONGLING", nameCn: "铜陵" },
  "HO CHI MINH": { code: "VNSGN", nameEn: "HO CHI MINH", nameCn: "胡志明市" }
};

const AGREEMENT_POD_ALIASES = {
  CNTSN: "CNTXG",
  CNSHG: "CNSHA",
  IDBTH: "IDBAT",
  THBMT: "THBKK",
  KHSIH: "KHSHV",
  KHPNH: "KHPPH",
  PHCGY: "PHCDO",
  PHMNL: "PHMNS"
};

export function normalizeAgreementOrigin(raw) {
  const clean = String(raw || "").trim();
  if (!clean) return "";
  const upper = clean.toUpperCase().replace(/\s+/g, " ");
  if (EXTRA_ORIGIN_ALIASES[clean]) return EXTRA_ORIGIN_ALIASES[clean];
  if (EXTRA_ORIGIN_ALIASES[upper]) return EXTRA_ORIGIN_ALIASES[upper];
  return normalizeOriginCode(upper);
}

export function normalizeAgreementCode(raw) {
  return String(raw || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
}

function parseNullableUsd(val) {
  const s = String(val ?? "").trim().replace(/^USD\s*/i, "").replace(/^\$\s*/, "").replace(/,/g, "");
  if (!s || s === "-" || s === "—" || s === "/") return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function resolveAgreementPods(rawPod) {
  const clean = String(rawPod || "").trim().replace(/\s+/g, " ");
  if (!clean) return [];
  const upper = clean.toUpperCase();
  if (EXTRA_POD_CATALOG[upper]) {
    return [{ ...EXTRA_POD_CATALOG[upper], terminalTag: /NEW PORT|OLD PORT|PAT/i.test(clean) ? clean : "" }];
  }
  const expanded = expandPodCell(clean);
  if (expanded.ports.length) {
    return expanded.ports.map((p) => {
      const extra = EXTRA_POD_CATALOG[String(p.nameEn || "").toUpperCase()] || EXTRA_POD_CATALOG[String(p.code || "").toUpperCase()];
      return extra ? { ...extra, terminalTag: "" } : { ...p, terminalTag: "" };
    });
  }
  return [];
}

function isAgreementHeaderRow(row = []) {
  const cells = row.map((c) => String(c || "").trim());
  const first = cells[0].toUpperCase();
  const joined = cells.join(" ").toUpperCase();
  if (/^协议号/.test(first) || /^AGREEMENT/.test(first)) return true;
  if (joined.includes("协议号") && (joined.includes("目的港") || joined.includes("POD"))) return true;
  return false;
}

function isSectionBannerRow(row = []) {
  const nonEmpty = row.map((c) => String(c || "").trim()).filter(Boolean);
  if (nonEmpty.length === 1 && /协议价|AGREEMENT|TARIFF/i.test(nonEmpty[0])) return true;
  return false;
}

function detectAgreementSectionColumns(headerRow = [], nextRow = []) {
  const h = headerRow.map((c) => String(c || "").replace(/\r?\n/g, " ").trim().toUpperCase());
  const h2 = Array.isArray(nextRow) ? nextRow.map((c) => String(c || "").replace(/\r?\n/g, " ").trim().toUpperCase()) : [];

  const find = (patterns, arr = h) => arr.findIndex((cell) => patterns.some((p) => p.test(cell)));

  const codeIdx = Math.max(0, find([/协议号/, /AGREEMENT/]));
  const originIdx = find([/起运港/, /启运港/, /\bPOL\b/, /ORIGIN/]);
  const podIdx = find([/目的港/, /\bPOD\b/, /DESTINATION/]);
  const countryIdx = find([/COUNTRY/, /国家/, /AREA/, /区域/]);
  const viaIdx = find([/中转港/, /\bVIA\b/]);
  const cost20Idx = find([/底价\s*20/, /COST\s*20/]);
  const cost40Idx = find([/底价\s*40/, /COST\s*40/]);
  const originDdIdx = find([/ORIGIN\s*D\s*&\s*D/, /起运港.*D\s*&\s*D/]);
  const destDdIdx = find([/DESTINATION\s*D\s*&\s*D/, /目的港.*D\s*&\s*D/]);
  const remarksIdx = find([/附加费/, /REMARK/, /备注/, /INCL/]);

  // Check if nextRow is a 2nd sub-header row (e.g. SAMPLE03: ",,,,,20',40',")
  const sub20Idx = h2.findIndex((c) => /^20['’]?(GP)?$/.test(c));
  const sub40Idx = h2.findIndex((c) => /^40['’]?(HC|HQ|GP)?$/.test(c));
  const hasSubHeader = (sub20Idx >= 0 || sub40Idx >= 0) && !String(nextRow[0] || "").trim() && !String(nextRow[podIdx] || "").trim();

  let rate20Idx = -1;
  let rate40Idx = -1;

  if (hasSubHeader) {
    rate20Idx = sub20Idx;
    rate40Idx = sub40Idx;
  } else {
    rate20Idx = h.findIndex((c, i) => i !== cost20Idx && /20['’]?(GP)?/.test(c) && !/底价|COST/.test(c));
    rate40Idx = h.findIndex((c, i) => i !== cost40Idx && /40['’]?(HC|HQ|GP)?/.test(c) && !/底价|COST/.test(c));
  }

  // Fallback remark column right after last price column if header cell is blank
  let effectiveRemarksIdx = remarksIdx;
  if (effectiveRemarksIdx < 0 && originDdIdx < 0 && destDdIdx < 0) {
    const lastPriceCol = Math.max(rate20Idx, rate40Idx);
    if (lastPriceCol >= 0) effectiveRemarksIdx = lastPriceCol + 1;
  }

  return {
    codeIdx,
    originIdx: originIdx >= 0 ? originIdx : 1,
    podIdx: podIdx >= 0 ? podIdx : 2,
    countryIdx,
    viaIdx,
    cost20Idx,
    cost40Idx,
    rate20Idx,
    rate40Idx,
    originDdIdx,
    destDdIdx,
    remarksIdx: effectiveRemarksIdx,
    skipSubHeader: hasSubHeader
  };
}

/**
 * Parses stacked or single-table agreement rows (handles all 5 real SITC agreement sheet layouts).
 */
export function parseAgreementRows(rows = [], { defaultLabel = "协议价", nowIso = new Date().toISOString() } = {}) {
  if (!Array.isArray(rows) || !rows.length) return { items: [], warnings: [] };

  let cols = null;
  let currentLabel = defaultLabel;
  let currentCode = "";
  let currentOrigin = "";
  const rawItems = [];

  for (let i = 0; i < rows.length; i++) {
    const row = Array.isArray(rows[i]) ? rows[i] : [];
    const nonEmpty = row.map((c) => String(c ?? "").trim()).filter(Boolean);
    if (!nonEmpty.length) continue;

    if (isSectionBannerRow(row)) {
      currentLabel = nonEmpty[0];
      continue;
    }

    if (isAgreementHeaderRow(row)) {
      cols = detectAgreementSectionColumns(row, rows[i + 1] || []);
      currentCode = "";
      currentOrigin = "";
      if (cols.skipSubHeader) i += 1;
      continue;
    }

    if (!cols) {
      // Fallback column layout if no header row was provided
      cols = detectAgreementSectionColumns(["协议号", "启运港", "目的港", "20GP", "40HC", "备注"], []);
    }

    const rawCode = String(row[cols.codeIdx] ?? "").trim();
    if (rawCode) {
      const normalized = normalizeAgreementCode(rawCode);
      if (normalized) currentCode = normalized;
    }
    const rawOrigin = String(row[cols.originIdx] ?? "").trim();
    if (rawOrigin) {
      const normalizedPol = normalizeAgreementOrigin(rawOrigin);
      if (normalizedPol) currentOrigin = normalizedPol;
    }

    const rawPod = String(row[cols.podIdx] ?? "").trim();
    if (!currentCode || !currentOrigin || !rawPod) continue;

    const rate20 = cols.rate20Idx >= 0 ? parseNullableUsd(row[cols.rate20Idx]) : null;
    const rate40 = cols.rate40Idx >= 0 ? parseNullableUsd(row[cols.rate40Idx]) : null;
    if (rate20 === null && rate40 === null) continue;

    const cost20 = cols.cost20Idx >= 0 ? parseNullableUsd(row[cols.cost20Idx]) : null;
    const cost40 = cols.cost40Idx >= 0 ? parseNullableUsd(row[cols.cost40Idx]) : null;
    const country = cols.countryIdx >= 0 ? String(row[cols.countryIdx] ?? "").trim().toUpperCase() : "";
    const via = cols.viaIdx >= 0 ? String(row[cols.viaIdx] ?? "").trim().toUpperCase() : "";
    const originDd = cols.originDdIdx >= 0 ? String(row[cols.originDdIdx] ?? "").trim() : "";
    const destDd = cols.destDdIdx >= 0 ? String(row[cols.destDdIdx] ?? "").trim() : "";
    const rawRemarks = cols.remarksIdx >= 0 ? String(row[cols.remarksIdx] ?? "").trim() : "";

    let includes = "";
    let remarks = "";
    let effectiveDestDd = destDd;
    if (/INCL/i.test(rawRemarks)) {
      includes = rawRemarks;
    } else if (/DEM|DET/i.test(rawRemarks) && !effectiveDestDd) {
      effectiveDestDd = rawRemarks;
    } else if (rawRemarks) {
      remarks = rawRemarks;
    }

    const pods = resolveAgreementPods(rawPod);
    if (!pods.length) continue;

    for (const pod of pods) {
      rawItems.push({
        agreementCode: currentCode,
        label: currentLabel || "协议价",
        originCode: currentOrigin,
        podCode: pod.code,
        podNameEn: pod.nameEn || pod.code,
        podNameCn: pod.nameCn || pod.nameEn || pod.code,
        terminalNote: pod.terminalTag || "",
        country: country || "",
        via,
        currency: "USD",
        rate20,
        rate40,
        cost20,
        cost40,
        includes,
        originDd,
        destDd: effectiveDestDd,
        remarks,
        updatedAt: nowIso
      });
    }
  }

  return auditAndDedupeAgreements(rawItems);
}

export function auditAndDedupeAgreements(items = []) {
  // Deduplicate by (agreementCode, originCode, podCode), merging terminalNote when e.g. Busan New Port & Busan Old Port share the same rate
  const map = new Map();
  for (const raw of items) {
    if (!raw?.agreementCode || !raw?.originCode || !raw?.podCode) continue;
    const key = `${raw.agreementCode}|${raw.originCode}|${raw.podCode}`;
    const existing = map.get(key);
    if (existing && raw.terminalNote && existing.terminalNote && !existing.terminalNote.includes(raw.terminalNote)) {
      existing.terminalNote = `${existing.terminalNote} / ${raw.terminalNote}`;
      if (existing.podNameEn !== raw.podNameEn && /NEW PORT|OLD PORT/i.test(existing.podNameEn)) {
        existing.podNameEn = existing.podNameEn.replace(/\s*(NEW|OLD)\s*PORT/i, "").trim();
        existing.podNameCn = existing.podNameCn.replace(/(新港|旧港)$/, "").trim();
      }
      continue;
    }
    map.set(key, { ...raw });
  }

  const warnings = [];
  const result = [];
  for (const item of map.values()) {
    item.warnings = [];
    if (item.rate20 !== null && item.rate40 !== null && item.rate40 < item.rate20) {
      const w = `协议 ${item.agreementCode} (${item.originCode} → ${item.podNameEn || item.podCode}): 40HC (${item.rate40}) 低于 20GP (${item.rate20})，请复核`;
      item.warnings.push(w);
      warnings.push(w);
    }
    if (item.cost20 !== null && item.rate20 !== null && item.rate20 < item.cost20) {
      const w = `协议 ${item.agreementCode} (${item.originCode} → ${item.podNameEn || item.podCode}): 20' 卖价 (${item.rate20}) 低于底价 (${item.cost20})`;
      item.warnings.push(w);
      warnings.push(w);
    }
    if (item.cost40 !== null && item.rate40 !== null && item.rate40 < item.cost40) {
      const w = `协议 ${item.agreementCode} (${item.originCode} → ${item.podNameEn || item.podCode}): 40' 卖价 (${item.rate40}) 低于底价 (${item.cost40})`;
      item.warnings.push(w);
      warnings.push(w);
    }
    result.push(item);
  }
  return { items: result, warnings };
}

export function parseAgreementsFromCsvText(csvText, opts = {}) {
  const parsed = parseCsvText(csvText);
  const rows = parsed.tables?.[0]?.rows || [];
  return parseAgreementRows(rows, opts);
}

export function parseAgreementsFromXlsxBuffer(buffer, opts = {}) {
  const parsed = parseXlsxBuffer(buffer);
  const all = [];
  for (const tbl of parsed.tables || []) {
    const res = parseAgreementRows(tbl.rows || [], { ...opts, defaultLabel: tbl.name || opts.defaultLabel || "协议价" });
    all.push(...res.items);
  }
  return auditAndDedupeAgreements(all);
}

export function loadAgreementsStore(filePath = DEFAULT_AGREEMENTS_FILE) {
  try {
    if (fs.existsSync(filePath)) {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
      const { items, warnings } = auditAndDedupeAgreements(Array.isArray(raw.items) ? raw.items : []);
      return {
        version: raw.version || 1,
        updated_at: raw.updated_at || new Date().toISOString(),
        source_label: raw.source_label || "客户协议价表",
        items,
        warnings
      };
    }
  } catch (err) {
    console.warn("[agreement-engine] Failed to read agreements store:", err.message);
  }
  return {
    version: 1,
    updated_at: new Date().toISOString(),
    source_label: "未初始化",
    items: [],
    warnings: []
  };
}

export function saveAgreementsStore(store, filePath = DEFAULT_AGREEMENTS_FILE) {
  const { items, warnings } = auditAndDedupeAgreements(store.items || []);
  const payload = {
    version: Number(store.version || 1),
    updated_at: new Date().toISOString(),
    source_label: store.source_label || "客户协议价表",
    items
  };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
  return { ...payload, warnings };
}

export function summarizeAgreements(items = []) {
  const byCode = new Map();
  for (const it of items) {
    const code = it.agreementCode;
    if (!code) continue;
    if (!byCode.has(code)) {
      byCode.set(code, { code, label: it.label || "协议价", origins: new Set(), count: 0 });
    }
    const entry = byCode.get(code);
    entry.count += 1;
    if (it.originCode) entry.origins.add(it.originCode);
  }
  return Array.from(byCode.values()).map((e) => ({
    code: e.code,
    label: e.label,
    origins: Array.from(e.origins),
    count: e.count
  }));
}

/**
 * Customer-safe agreement lookup:
 *   - Validates code strictly without exposing other agreement codes
 *   - NEVER includes internal cost20 / cost40 fields in returned payload
 */
export function lookupAgreementRate(store, agreementCodeRaw, originCodeRaw, podCodeRaw) {
  const code = normalizeAgreementCode(agreementCodeRaw);
  const pol = normalizeAgreementOrigin(originCodeRaw);
  const rawPod = String(podCodeRaw || "").trim().toUpperCase();
  const pod = AGREEMENT_POD_ALIASES[rawPod] || rawPod;

  if (!code) {
    return { valid: false, matched: false, reason: "EMPTY_CODE" };
  }

  const allForCode = (store?.items || []).filter((it) => it.agreementCode === code);
  if (!allForCode.length) {
    return { valid: false, matched: false, agreementCode: code, reason: "INVALID_CODE" };
  }

  const found = pol && rawPod
    ? allForCode.find((it) => it.originCode === pol && (it.podCode === pod || it.podCode === rawPod))
    : null;

  if (!found) {
    return {
      valid: true,
      matched: false,
      agreementCode: code,
      label: allForCode[0].label || "协议价",
      originCode: pol,
      podCode: rawPod,
      availableOrigins: Array.from(new Set(allForCode.map((x) => x.originCode))),
      availableCount: allForCode.length,
      reason: "LANE_NOT_IN_AGREEMENT"
    };
  }

  // Strictly omit cost20 & cost40 from customer-facing response!
  return {
    valid: true,
    matched: true,
    hasRate: found.rate20 !== null || found.rate40 !== null,
    isAgreement: true,
    agreementCode: found.agreementCode,
    label: found.label || "协议价",
    originCode: found.originCode,
    podCode: found.podCode,
    podNameEn: found.podNameEn,
    podNameCn: found.podNameCn,
    terminalNote: found.terminalNote || "",
    via: found.via || "",
    currency: found.currency || "USD",
    rate20: found.rate20,
    rate40: found.rate40,
    includes: found.includes || "",
    originDd: found.originDd || "",
    destDd: found.destDd || "",
    remarks: found.remarks || "",
    updatedAt: found.updatedAt
  };
}

export function upsertAgreementItem(input, filePath = DEFAULT_AGREEMENTS_FILE) {
  const store = loadAgreementsStore(filePath);
  const agreementCode = normalizeAgreementCode(input.agreementCode || input.code);
  if (!agreementCode) throw new Error("协议号不能为空");

  const originCode = normalizeAgreementOrigin(input.originCode || input.origin);
  if (!originCode) throw new Error("起运港不能为空");

  const rawPod = String(input.podCode || input.podNameEn || input.pod || "").trim();
  const resolved = resolveAgreementPods(rawPod)[0];
  const podCode = String(input.podCode || resolved?.code || "").trim().toUpperCase();
  if (!podCode) throw new Error("目的港不能为空");

  const rate20 = parseNullableUsd(input.rate20);
  const rate40 = parseNullableUsd(input.rate40);
  if (rate20 === null && rate40 === null) {
    throw new Error("20GP 卖价与 40HC 卖价至少需填写一项");
  }

  const cost20 = parseNullableUsd(input.cost20);
  const cost40 = parseNullableUsd(input.cost40);
  const nowIso = new Date().toISOString();

  const next = {
    agreementCode,
    label: String(input.label || "协议价").trim(),
    originCode,
    podCode,
    podNameEn: String(input.podNameEn || resolved?.nameEn || podCode).trim().toUpperCase(),
    podNameCn: String(input.podNameCn || resolved?.nameCn || podCode).trim(),
    terminalNote: String(input.terminalNote || "").trim(),
    country: String(input.country || "").trim().toUpperCase(),
    via: String(input.via || "").trim().toUpperCase(),
    currency: "USD",
    rate20,
    rate40,
    cost20,
    cost40,
    includes: String(input.includes || "").trim(),
    originDd: String(input.originDd || "").trim(),
    destDd: String(input.destDd || "").trim(),
    remarks: String(input.remarks || "").trim(),
    updatedAt: nowIso
  };

  const idx = store.items.findIndex((it) => it.agreementCode === agreementCode && it.originCode === originCode && it.podCode === podCode);
  if (idx >= 0) store.items[idx] = next;
  else store.items.push(next);

  const saved = saveAgreementsStore(store, filePath);
  const savedItem = saved.items.find((it) => it.agreementCode === agreementCode && it.originCode === originCode && it.podCode === podCode);
  return { item: savedItem, store: saved };
}

export function deleteAgreementItem(agreementCodeRaw, originCodeRaw, podCodeRaw, filePath = DEFAULT_AGREEMENTS_FILE) {
  const store = loadAgreementsStore(filePath);
  const code = normalizeAgreementCode(agreementCodeRaw);
  const pol = normalizeAgreementOrigin(originCodeRaw);
  const pod = String(podCodeRaw || "").trim().toUpperCase();
  const before = store.items.length;
  store.items = store.items.filter((it) => {
    if (it.agreementCode !== code) return true;
    if (pol && pod) return !(it.originCode === pol && it.podCode === pod);
    return false; // If only code provided, delete entire agreement
  });
  const deleted = store.items.length < before;
  const saved = saveAgreementsStore(store, filePath);
  return { deleted, store: saved };
}

export function importAgreementsIntoStore({ buffer = null, csvText = "", filename = "", mode = "replace_codes" }, filePath = DEFAULT_AGREEMENTS_FILE) {
  const nowIso = new Date().toISOString();
  const ext = path.extname(String(filename || "")).toLowerCase();
  let parsed;
  if (buffer && (ext === ".xlsx" || (buffer[0] === 0x50 && buffer[1] === 0x4b))) {
    parsed = parseAgreementsFromXlsxBuffer(buffer, { nowIso });
  } else {
    const text = csvText || (buffer ? buffer.toString("utf8") : "");
    parsed = parseAgreementsFromCsvText(text, { nowIso });
  }
  if (!parsed.items.length) {
    throw new Error("未识别到有效协议价行，请检查表头是否包含「协议号、起运港/启运港、目的港/POD 及 20GP/40HC」");
  }

  const existing = loadAgreementsStore(filePath);
  const affectedCodes = new Set(parsed.items.map((it) => it.agreementCode));
  let merged;
  if (mode === "replace_all") {
    merged = parsed.items;
  } else if (mode === "merge") {
    const map = new Map(existing.items.map((it) => [`${it.agreementCode}|${it.originCode}|${it.podCode}`, it]));
    for (const it of parsed.items) map.set(`${it.agreementCode}|${it.originCode}|${it.podCode}`, it);
    merged = Array.from(map.values());
  } else {
    const kept = existing.items.filter((it) => !affectedCodes.has(it.agreementCode));
    merged = [...kept, ...parsed.items];
  }

  const saved = saveAgreementsStore({
    ...existing,
    source_label: filename ? `已导入 ${path.basename(filename)}` : existing.source_label,
    items: merged
  }, filePath);

  return {
    importedCount: parsed.items.length,
    codesAffected: Array.from(affectedCodes),
    warnings: saved.warnings,
    store: saved
  };
}

// Editable .xlsx export / template builder for agreements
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
  const colWidths = [16, 14, 24, 20, 12, 12, 12, 12, 24, 14, 18];
  const colsXml = `<cols>${colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`;
  const sheetData = rows.map((row, rIdx) => {
    const rowNum = rIdx + 1;
    const styleId = rIdx === 0 ? 1 : 0;
    const cells = row.map((val, cIdx) => {
      const ref = `${colLetter(cIdx)}${rowNum}`;
      const safe = sanitizeSpreadsheetText(String(val ?? ""));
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

export function buildAgreementTemplateXlsxBuffer(store, { mode = "current" } = {}) {
  const items = Array.isArray(store?.items) ? store.items : [];
  const header = ["协议号", "起运港 POL", "目的港 POD", "中转港 VIA", "底价 20'", "底价 40'", "卖价 USD 20GP", "卖价 USD 40HC", "原表附加费说明", "Origin D & D", "Destination D & D"];
  const rows = [header];

  if (mode === "template" || !items.length) {
    rows.push(["SAMPLE01", "KUCHING", "SHANGHAI", "", "", "", "1111", "2222", "INCL LSS", "", ""]);
  } else {
    for (const it of items) {
      rows.push([
        it.agreementCode,
        it.originCode,
        it.podNameEn || it.podCode,
        it.via || "",
        it.cost20 ?? "",
        it.cost40 ?? "",
        it.rate20 ?? "",
        it.rate40 ?? "",
        it.includes || it.remarks || "",
        it.originDd || "",
        it.destDd || ""
      ]);
    }
  }

  const enc = new TextEncoder();
  const files = {
    "[Content_Types].xml": enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`),
    "_rels/.rels": enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
    "xl/workbook.xml": enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="AGREEMENT_RATES" sheetId="1" r:id="rId1"/></sheets>
</workbook>`),
    "xl/_rels/workbook.xml.rels": enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`),
    "xl/styles.xml": enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F766E"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`),
    "xl/worksheets/sheet1.xml": enc.encode(buildWorksheetXml(rows))
  };
  return Buffer.from(zipSync(files, { level: 6 }));
}

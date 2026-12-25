import { buildRateTemplateXlsxBuffer, loadRatesStore, lookupRate, originLabelForCode,
  parseRatesFromCsvText, parseRatesFromXlsxBuffer, summarizeOrigins } from "./rate-engine.mjs";
import { verifyUploadedFileBuffer } from "./intake/file-security.mjs";
import { importMessage, laneProblem, unreadNote } from "./sheet-problems.mjs";
import { sendXlsx } from "./live-documents.mjs";
import "../../assets/rate-engine.js";

const origins = new Set(["MYBKI", "MYBTU", "MYKCH"]);
const originNames = /^\s*(?:KK|KOTA KINABALU|BINTULU|KUCHING|亚庇|民都鲁|古晋)\s*$/i;
const boxes = (small, large) => ({ "20GP": small, "40GP": large, "40HC": large });

// Compatibility for clients using GET /api/rates. Reuse the same per-lane,
// effective-date and formula resolution as the homepage on published data.
export async function serveMarket({ preview, ratesFile, sendJson, publishedDataset }, req, res, url) {
  const { origin, destination, etd = SitcRates.chinaDay() } =
    Object.fromEntries(url.searchParams);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(etd) || !Number.isFinite(Date.parse(etd)) || !new Date(etd).toISOString().startsWith(etd)) {
    return sendJson(res, 400, { message: "请核对开船日。" });
  }
  let store;
  if (preview) store = loadRatesStore(ratesFile);
  else {
    let published;
    try { published = await publishedDataset(); }
    catch { return sendJson(res, 503, { message: "暂时无法读取已发布的市场价。" }); }
    const dataset = published?.data || published || {};
    const seen = new Set(), items = [];
    for (const row of dataset.base_rate_periods || []) {
      const pol = SitcRates.originCode(row), pod = row.destination, key = pol + "/" + pod;
      if (!origins.has(pol) || !pod || seen.has(key)) continue;
      seen.add(key);
      const rate = SitcRates.resolveGeneralRate(dataset, { origin_code: pol, destination: pod, etd });
      if (rate.rate20 == null && rate.rate40 == null && rate.of["40GP"] == null) continue;
      const port = dataset.rate_ports?.[pod];
      items.push({ originCode: pol, podCode: pod, podNameCn: port?.zh, podNameEn: port?.en,
        rate20: rate.rate20, rate40: rate.rate40, of: rate.of,
        currency: "USD", includes: rate.includes, tsNote: rate.remark });
    }
    store = { items, version: published?.version, updated_at: published?.published_at, source_label: "已发布市场价", warnings: [] };
  }
  const matched = origin && destination ? lookupRate(store, origin, destination) : null;
  return sendJson(res, 200, { ok: true, reference: preview, ...store, total_count: store.items.length,
    origins: summarizeOrigins(store.items), matched });
}

// Keep the original expression as a reference to the base port. Main's pricing
// engine then recalculates the add-on for the sailing date and the same POL.
export function eastMalaysiaPreview(store) {
  const ports = {};
  const rows = store.items.map(item => {
    const { originCode, podCode, podNameCn, podNameEn, formulaBaseCode, area } = item;
    if (!origins.has(originCode) || !/^[A-Z]{2}[A-Z0-9]{3}$/.test(podCode) || podCode === originCode) {
      throw laneProblem(item, "不能导入。东马表仅支持亚庇、民都鲁和古晋起运，目的港须为其他港口。");
    }
    // A remark that only repeats the origin says nothing about the price. The row keeps its warning.
    const includes = originNames.test(item.includes) ? "" : item.includes;
    ports[podCode] = { code: podCode, zh: podNameCn || podNameEn, en: podNameEn, area };
    const source = originLabelForCode(originCode) + " → " + podCode;
    const rate = {
      origin_code: originCode, destination: podCode, source, valid_from: "", valid_to: "",
      quote_mode: formulaBaseCode ? "relative" : "fixed",
      includes: includes || "", lss_included: /\bINCL(?:UDED)?\s+LSS\b/i.test(includes) ? true : null,
      remark: [item.tsNote, item.formulaBaseCode && item.rateExpr].filter(Boolean).join(" · ")
    };
    if (formulaBaseCode) {
      rate.base_ref = { destination: formulaBaseCode };
      rate.add = boxes(item.formulaAdd20, item.formulaAdd40);
    } else rate.of = boxes(item.rate20, item.rate40);
    return { source, label: podNameCn || podNameEn || podCode, destination: podCode, rate,
      warning: item.warnings?.join(" · ") || "" };
  });
  return { ok: true, kind: "general", ports, rows, total_count: rows.length, origins: summarizeOrigins(store.items),
    unread: unreadNote(store.skipped) };
}

// Read-only source workbook. The existing admin draft and publish workflow is
// the only writer of customer-facing prices, including in local preview.
export async function serveEastMalaysia({ readJson, sendJson, ratesFile }, req, res, url) {
  if (req.method === "POST") {
    let message = "请核对东马表的起运港、目的港和运价列，仅支持亚庇、民都鲁和古晋。";
    const { base64, filename } = await readJson(req, 3 * 1024 * 1024);
    if (typeof base64 !== "string" || !/^[a-zA-Z0-9+/]+={0,2}$/.test(base64) || !/\.(xlsx|csv)$/i.test(filename)) {
      return sendJson(res, 415, { message: "请选择东马 .xlsx 或 .csv 运价表。" });
    }
    const buffer = Buffer.from(base64, "base64");
    if (buffer.length > 2 * 1024 * 1024) return sendJson(res, 413, { message: "运价表不能超过 2 MB。" });
    try {
      const file = verifyUploadedFileBuffer(buffer, filename);
      const parsed = file.kind === "xlsx" ? parseRatesFromXlsxBuffer(buffer)
        : ["csv", "text"].includes(file.kind) ? parseRatesFromCsvText(buffer.toString("utf8")) : null;
      if (parsed?.items.length) return sendJson(res, 200, eastMalaysiaPreview(parsed));
      message = unreadNote(parsed?.skipped) || message;
    } catch (error) { message = importMessage(error, message); }
    return sendJson(res, 422, { message });
  }
  const xlsx = url.pathname.endsWith("/template-xlsx");
  const mode = url.searchParams.get("mode") === "template" ? "template" : "current";
  const store = loadRatesStore(ratesFile);
  if (!store.items.length && !(xlsx && mode === "template")) {
    return sendJson(res, 503, { message: "服务器没有东马运价原表。请导入工作簿，或配置 SITC_EAST_MY_RATES_FILE。" });
  }
  if (xlsx) return sendXlsx(res, "SITC_East_Malaysia_" + mode + ".xlsx", buildRateTemplateXlsxBuffer(store, { mode }));
  const { origin, destination } = Object.fromEntries(url.searchParams);
  const matched = origin && destination ? lookupRate(store, origin, destination) : undefined;
  return sendJson(res, 200, { ...eastMalaysiaPreview(store), matched, source: store.source_label, updated_at: store.updated_at });
}

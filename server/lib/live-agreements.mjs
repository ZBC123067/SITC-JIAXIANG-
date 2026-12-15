import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { promisify } from "node:util";
import {
  DEFAULT_AGREEMENTS_FILE, auditAndDedupeAgreements, buildAgreementTemplateXlsxBuffer,
  lookupAgreementRate, parseAgreementsFromCsvText, parseAgreementsFromXlsxBuffer, summarizeAgreements
} from "./agreement-engine.mjs";
import { sendXlsx } from "./live-documents.mjs";
import { verifyUploadedFileBuffer } from "./intake/file-security.mjs";

// Use the exact already-fetched blob from the integration source. Never make a
// network request for customer files or add internal costs to the public tree.
const sourceBlob = "49c1de4adc33717d0eb59615f4985c3e7a419e52";
export async function loadReference(file = process.env.SITC_AGREEMENTS_FILE || DEFAULT_AGREEMENTS_FILE, { preview = false } = {}) {
  let raw;
  try {
    raw = await readFile(file, "utf8");
  } catch (error) {
    if (!preview || error.code !== "ENOENT" || file !== DEFAULT_AGREEMENTS_FILE) throw error;
    const { stdout } = await promisify(execFile)("git", ["cat-file", "blob", sourceBlob], {
      cwd: dirname(DEFAULT_AGREEMENTS_FILE), windowsHide: true, timeout: 3000, maxBuffer: 2 * 1024 * 1024,
      env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" }
    });
    raw = stdout;
  }
  const { items, source_label, updated_at } = JSON.parse(raw);
  if (!Array.isArray(items) || !items.length) throw new Error("Empty agreement source");
  return { ...auditAndDedupeAgreements(items), source_label, updated_at };
}

export function agreementPreview(store) {
  return {
    ok: true, source: store.source_label, updated_at: store.updated_at, warnings: store.warnings,
    groups: summarizeAgreements(store.items).map(group => ({
      ...group, lanes: store.items.filter(item => item.agreementCode === group.code).map(item => {
        // Only selling terms may reach draft_rates / published_rates.
        const { valid, matched, isAgreement, hasRate, agreementCode, ...lane } =
          lookupAgreementRate(store, group.code, item.originCode, item.podCode);
        return lane;
      })
    }))
  };
}

async function publishedLookup(ctx, { code, origin, destination, etd }) {
  if (ctx.preview) return lookupAgreementRate(await ctx.reference(), code, origin, destination);
  // Match the existing Supabase approval and validity checks. A missing or
  // expired publication must never fall through to the private import source.
  const result = await ctx.publishedAgreement(code);
  if (!result?.valid || result.active === false || String(result.code).toUpperCase() !== code ||
    (result.valid_from && (!etd || etd < result.valid_from)) ||
    (result.valid_to && (!etd || etd > result.valid_to))) return { valid: false, matched: false };
  const items = (result.rates?.__lanes || []).map(lane => ({ ...lane, agreementCode: code }));
  return lookupAgreementRate({ items }, code, origin, destination);
}

export async function serveAgreements(ctx, req, res, url) {
  const { readJson, sendJson } = ctx;
  if (url.pathname.endsWith("/lookup")) {
    const input = req.method === "POST" ? await readJson(req, 4096) : Object.fromEntries(url.searchParams);
    const code = String(input.code || "").trim().toUpperCase();
    const origin = String(input.origin || "").trim().toUpperCase();
    const destination = String(input.destination || "").trim().toUpperCase();
    const etd = input.etd || new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date());
    if (!/^[A-Z0-9_-]{1,64}$/.test(code) || !/^[A-Z]{2}[A-Z0-9]{3}$/.test(origin) ||
      !/^(?:[A-Z]{2}[A-Z0-9]{3}|LIANYUGANG)$/.test(destination) ||
      origin === destination || typeof etd !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(etd) ||
      !Number.isFinite(Date.parse(etd)) || new Date(etd).toISOString().slice(0, 10) !== etd) {
      return sendJson(res, 400, { message: "请核对协议号、起运港、目的港及开船日。" });
    }
    try {
      const data = await publishedLookup(ctx, { code, origin, destination, etd });
      return sendJson(res, 200, { ok: true, ...data, reference: ctx.preview });
    } catch {
      return sendJson(res, 503, { message: "当前无法核验协议价，请稍后重试。" });
    }
  }
  if (url.pathname.endsWith("/preview")) {
    const { base64, filename } = await readJson(req, 3 * 1024 * 1024);
    if (typeof base64 !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || !/\.(xlsx|csv)$/i.test(filename)) {
      return sendJson(res, 415, { message: "请上传 XLSX 或 CSV 协议表。" });
    }
    const buffer = Buffer.from(base64, "base64");
    if (buffer.length > 2 * 1024 * 1024) return sendJson(res, 413, { message: "协议表不能超过 2 MB。" });
    try {
      const file = verifyUploadedFileBuffer(buffer, filename);
      const parsed = file.kind === "xlsx" ? parseAgreementsFromXlsxBuffer(buffer) : parseAgreementsFromCsvText(buffer.toString("utf8"));
      if (parsed.items.length) return sendJson(res, 200, agreementPreview(parsed));
    } catch { /* No cell contents in parser errors. */ }
    return sendJson(res, 422, { message: "请核对协议号、起运港、目的港及卖价列。" });
  }
  const mode = url.searchParams.get("mode") === "template" ? "template" : "current";
  const xlsx = url.pathname.endsWith("/template-xlsx");
  let store;
  try { store = xlsx && mode === "template" ? {} : await ctx.reference(); }
  catch { return sendJson(res, 503, { message: "服务器没有协议原表。请导入工作簿，或配置 SITC_AGREEMENTS_FILE。" }); }
  if (xlsx) return sendXlsx(res, "SITC_Agreements_" + mode + ".xlsx", buildAgreementTemplateXlsxBuffer(store, { mode }));
  sendJson(res, 200, agreementPreview(store));
}

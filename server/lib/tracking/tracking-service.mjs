/* SITC JIAXIANG · Official B/L Tracking Service (P10-R3.1 Work Package H)
 * Wraps the protected ebusiness-client without modifying it:
 *   - Strict alphanumeric B/L validation (8–30 chars, no hardcoded prefix)
 *   - 10-minute in-memory cache (zero disk persistence)
 *   - Serial queue with adaptive spacing and a global upstream quota
 *   - Back off on 429 and transient errors
 *   - Clear separation of found / not_found / error (NEVER turns errors into not_found)
 *   - Progressive per-item callbacks for NDJSON streaming & cancellation support
 */

import {
  buildOfficialTrackingTimeline,
  isValidBlNumber,
  parseBatchBlInput
} from "../../../assets/tracking-status.js";

export const TRACKING_CONFIG = Object.freeze({
  MAX_BATCH_SIZE: 100,
  CONCURRENCY: 1,
  MIN_SPACING_MS: 2200,
  RETRY_DELAY_MS: 6000,
  MAX_429_RETRIES: 3,
  REQUEST_TIMEOUT_MS: 12_000,
  CACHE_TTL_MS: 10 * 60 * 1000,
  UPSTREAM_MAX_PER_MIN: 45,
  MAX_CACHE_ENTRIES: 500
});

export function formatQueryTimestamp(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "-";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function sleep(ms, signal = null) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("ABORTED"));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("ABORTED"));
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

function withTimeout(fn, timeoutMs, signal) {
  let timer = null;
  const controller = new AbortController();
  const combined = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
  return Promise.race([
    fn(combined),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error("官方接口响应超时");
        err.code = "TRACKING_TIMEOUT";
        err.status = 504;
        reject(err);
        controller.abort(err);
      }, timeoutMs);
      if (typeof timer.unref === "function") timer.unref();
    })
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function sanitizeFriendlyError(err) {
  const code = String(err?.code || "");
  const status = Number(err?.status || 0);
  if (code === "TRACKING_UPSTREAM_RATE_CAP") {
    return "当前查询请求较多，已触发官方频率保护，请稍后点击重试";
  }
  if (status === 429 || code === "EBUS_429") {
    return "SITC 官方接口暂时繁忙，请稍候片刻后点击重试";
  }
  if (code === "TRACKING_TIMEOUT" || code === "EBUS_TIMEOUT" || status === 504) {
    return "SITC 官方接口响应超时，请稍后重试";
  }
  return "SITC 官方接口暂时无法连接或返回异常，可点击重试";
}

function normalizeSailingLeg(leg, idx, total) {
  return {
    legIndex: leg.legIndex || idx + 1,
    isTransshipmentLeg: total > 1 && idx > 0,
    vessel: leg.vessel || "-",
    voyage: leg.voyage || "-",
    pol: leg.pol || "-",
    polName: leg.polNameCn || leg.polName || leg.pol || "-",
    polNameEn: leg.polName || leg.pol || "-",
    polCoord: leg.polCoord || null,
    pod: leg.pod || "-",
    podName: leg.podNameCn || leg.podName || leg.pod || "-",
    podNameEn: leg.podName || leg.pod || "-",
    podCoord: leg.podCoord || null,
    etd: leg.scheduleETD || null,
    atd: leg.atd || null,
    eta: leg.scheduleETA || null,
    ata: leg.ata || null,
    atb: leg.atb || null,
    etb: leg.etb || null,
    remark: leg.remark || null
  };
}

function normalizeContainerRow(c, idx) {
  const statusText = [c.currentPort, c.statusEn || c.status]
    .filter((v) => v && v !== "—" && v !== "-")
    .join(" - ");
  const statusCnText = [c.currentPort, c.status && c.status !== "—" ? c.status : null]
    .filter(Boolean)
    .join(" - ");
  return {
    seq: c.rowNo ?? (idx + 1),
    containerNo: c.no || "-",
    sealNo: c.seal || "-",
    voyage: c.voyage || "-",
    type: c.type || "-",
    qty: c.qty !== null && c.qty !== undefined && c.qty !== "" ? String(c.qty) : "-",
    measurement: c.measurement !== null && c.measurement !== undefined && c.measurement !== "" ? String(c.measurement) : "-",
    grossWeight: c.gross !== null && c.gross !== undefined && c.gross !== "" ? String(c.gross) : "-",
    currentPort: c.currentPort || null,
    status: c.status && c.status !== "—" ? c.status : "-",
    statusEn: c.statusEn && c.statusEn !== "—" ? c.statusEn : "-",
    statusWithLocation: statusText || statusCnText || "-"
  };
}

function buildNormalizedTrackingRecord(raw, { queriedAtIso, cached = false }) {
  const sailing = (Array.isArray(raw.sailing) ? raw.sailing : []).map((leg, i, arr) =>
    normalizeSailingLeg(leg, i, arr.length)
  );
  const containers = (Array.isArray(raw.containers) ? raw.containers : []).map((c, i) =>
    normalizeContainerRow(c, i)
  );
  const events = Array.isArray(raw.events) ? raw.events : [];

  const firstLeg = sailing[0] || null;
  const lastLeg = sailing.length ? sailing[sailing.length - 1] : null;
  const transshipmentPorts = sailing.length > 1
    ? sailing.slice(0, -1).map((l) => l.podName || l.pod).filter((p) => p && p !== "-")
    : [];

  const timeline = buildOfficialTrackingTimeline({
    sailing: raw.sailing || [],
    containers: raw.containers || [],
    events,
    finalPortName: raw.finalNameEn || raw.finalNameCn || lastLeg?.podNameEn || lastLeg?.podName || "",
    finalPortCode: raw.final || lastLeg?.pod || ""
  });

  const vesselVoyage = firstLeg
    ? [firstLeg.vessel, firstLeg.voyage].filter((x) => x && x !== "-").join(" ")
    : "-";
  const etdAtd = firstLeg
    ? (firstLeg.atd ? `ATD ${firstLeg.atd}` : (firstLeg.etd ? `ETD ${firstLeg.etd}` : "-"))
    : "-";
  const etaAta = lastLeg
    ? (lastLeg.ata ? `ATA ${lastLeg.ata}` : (lastLeg.atb ? `ATB ${lastLeg.atb}` : (lastLeg.eta ? `ETA ${lastLeg.eta}` : (lastLeg.etb ? `ETB ${lastLeg.etb}` : "-"))))
    : "-";

  const polLabel = raw.polNameCn || firstLeg?.polName || raw.polNameEn || raw.pol || "-";
  const podLabel = raw.finalNameCn || lastLeg?.podName || raw.finalNameEn || raw.final || "-";

  return {
    blNo: raw.blNo,
    status: "found",
    cached,
    sourceLabel: "SITC 官方",
    queriedAtIso,
    queriedAt: formatQueryTimestamp(queriedAtIso),
    pol: firstLeg?.pol || raw.pol || "-",
    polName: polLabel,
    pod: lastLeg?.pod || raw.final || "-",
    podName: podLabel,
    routeLabel: `${polLabel} → ${podLabel}`,
    isTransshipment: sailing.length > 1,
    transshipmentPorts,
    vesselVoyage: vesselVoyage || "-",
    etdAtd,
    etaAta,
    containerCount: containers.length,
    currentStepKey: timeline.currentStepKey,
    currentStepLabel: timeline.currentStepLabel,
    timeline: timeline.steps,
    extraStatuses: timeline.extraStatuses,
    unknownStatuses: timeline.unknownStatuses,
    sailing,
    containers,
    events,
    eventsLoaded: events.length > 0,
    error: null
  };
}

export function createTrackingService({
  ebusinessClient,
  getCoordRegistry = async () => ({}),
  maxBatchSize = Number(process.env.TRACKING_BATCH_MAX || TRACKING_CONFIG.MAX_BATCH_SIZE),
  concurrency = TRACKING_CONFIG.CONCURRENCY,
  minSpacingMs = TRACKING_CONFIG.MIN_SPACING_MS,
  retryDelayMs = TRACKING_CONFIG.RETRY_DELAY_MS,
  requestTimeoutMs = TRACKING_CONFIG.REQUEST_TIMEOUT_MS,
  cacheTtlMs = TRACKING_CONFIG.CACHE_TTL_MS,
  upstreamMaxPerMin = Number(process.env.TRACKING_UPSTREAM_MAX_PER_MIN || TRACKING_CONFIG.UPSTREAM_MAX_PER_MIN)
} = {}) {
  maxBatchSize = Math.min(TRACKING_CONFIG.MAX_BATCH_SIZE, Math.max(1, Math.floor(maxBatchSize) || TRACKING_CONFIG.MAX_BATCH_SIZE));
  // Memory only. Never persist tracking information to disk.
  const blCache = new Map();
  const detailCache = new Map();
  const upstreamCallTimestamps = [];
  let nextSlotMs = 0;
  let adaptiveSpacingMs = minSpacingMs;
  let consecutiveOk = 0;
  // Concurrent HTTP batches and container detail views share the same carrier
  // budget. Reserve a slot only when the previous operation has completed.
  let tail = Promise.resolve();
  function enqueue(fn) {
    if (concurrency > 1) return fn();
    const call = tail.then(fn);
    tail = call.catch(() => {});
    return call;
  }

  function checkAndReserveUpstreamQuota() {
    const now = Date.now();
    while (upstreamCallTimestamps.length && now - upstreamCallTimestamps[0] >= 60_000) {
      upstreamCallTimestamps.shift();
    }
    if (upstreamCallTimestamps.length >= upstreamMaxPerMin) {
      const err = new Error("Upstream rate limit reached");
      err.code = "TRACKING_UPSTREAM_RATE_CAP";
      err.status = 429;
      throw err;
    }
    upstreamCallTimestamps.push(now);
  }

  async function waitPoliteSlot(signal) {
    if (minSpacingMs <= 0) return;
    const now = Date.now();
    const scheduled = Math.max(now, nextSlotMs);
    nextSlotMs = scheduled + adaptiveSpacingMs;
    const waitMs = scheduled - now;
    if (waitMs > 0) {
      await sleep(waitMs, signal);
    }
  }

  function getCachedBl(blNo, requireEvents = false) {
    const entry = blCache.get(blNo);
    if (!entry) return null;
    if (Date.now() - entry.at >= cacheTtlMs) {
      blCache.delete(blNo);
      return null;
    }
    if (requireEvents && entry.item.status === "found" && entry.item.containerCount > 0 && !entry.item.eventsLoaded) {
      return null;
    }
    return { ...entry.item, cached: true };
  }

  function setCachedBl(blNo, item) {
    if (blCache.size >= TRACKING_CONFIG.MAX_CACHE_ENTRIES) {
      const oldest = blCache.keys().next().value;
      if (oldest !== undefined) blCache.delete(oldest);
    }
    blCache.set(blNo, { at: Date.now(), item });
  }

  async function callWithRetry(fn, { signal, metrics } = {}) {
    let lastErr = null;
    const maxAttempts = 1 + TRACKING_CONFIG.MAX_429_RETRIES; // 1 initial + up to 3 automatic retries on 429
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (signal?.aborted) throw new Error("ABORTED");
      if (attempt > 0) {
        const is429 = lastErr?.status === 429 || lastErr?.code === "EBUS_429";
        // Increasing cooldown for 429 responses (6s, 12s, 18s). Other errors get one retry.
        if (!is429 && attempt >= 2) break;
        const backoffMs = retryDelayMs > 0 ? retryDelayMs * attempt : 0;
        if (backoffMs > 0) await sleep(backoffMs, signal);
      }
      try {
        const out = await enqueue(async () => {
          if (signal?.aborted) throw new Error("ABORTED");
          await waitPoliteSlot(signal);
          if (signal?.aborted) throw new Error("ABORTED");
          checkAndReserveUpstreamQuota();
          if (metrics) metrics.upstreamRequests += 1;
          return withTimeout(fn, requestTimeoutMs, signal);
        });
        consecutiveOk += 1;
        if (consecutiveOk >= 4 && adaptiveSpacingMs > minSpacingMs) {
          adaptiveSpacingMs = Math.max(minSpacingMs, adaptiveSpacingMs - 300);
          consecutiveOk = 0;
        }
        return out;
      } catch (err) {
        lastErr = err;
        consecutiveOk = 0;
        if (err?.code === "TRACKING_UPSTREAM_RATE_CAP" || err?.message === "ABORTED") {
          throw err;
        }
        // Push global polite cooldown forward & self-throttle spacing when SITC WAF returns HTTP 429
        if ((err?.status === 429 || err?.code === "EBUS_429") && retryDelayMs > 0) {
          adaptiveSpacingMs = Math.min(3800, Math.max(adaptiveSpacingMs, minSpacingMs) + 700);
          nextSlotMs = Math.max(nextSlotMs, Date.now() + retryDelayMs);
        }
      }
    }
    throw lastErr;
  }

  async function querySingleBl(blNo, {
    coordRegistry = {},
    includeFirstContainerDetail = false,
    signal = null,
    metrics = null
  } = {}) {
    const cleanBl = String(blNo || "").trim().toUpperCase();
    if (!isValidBlNumber(cleanBl)) {
      return {
        blNo: cleanBl,
        status: "error",
        cached: false,
        sourceLabel: "SITC 官方",
        queriedAtIso: new Date().toISOString(),
        queriedAt: formatQueryTimestamp(),
        error: "提单号格式无效（仅支持 8–30 位字母与数字）"
      };
    }

    const cachedHit = getCachedBl(cleanBl, includeFirstContainerDetail);
    if (cachedHit) {
      if (metrics) metrics.cacheHits += 1;
      return cachedHit;
    }

    try {
      const raw = await callWithRetry(
        requestSignal => ebusinessClient.trackBillOfLading(cleanBl, { coordRegistry, includeContainerDetails: false, signal: requestSignal }),
        { signal, metrics }
      );
      const queriedAtIso = raw?.fetched_at || new Date().toISOString();

      if (!raw || raw.found === false) {
        const notFoundItem = {
          blNo: cleanBl,
          status: "not_found",
          cached: false,
          sourceLabel: "SITC 官方",
          queriedAtIso,
          queriedAt: formatQueryTimestamp(queriedAtIso),
          routeLabel: "-",
          vesselVoyage: "-",
          etdAtd: "-",
          etaAta: "-",
          containerCount: 0,
          currentStepKey: null,
          currentStepLabel: "未找到",
          timeline: [],
          sailing: [],
          containers: [],
          events: [],
          eventsLoaded: false,
          error: "官方未查到该提单号，请核对提单号是否输入正确"
        };
        setCachedBl(cleanBl, notFoundItem);
        return notFoundItem;
      }

      // Optionally enrich single-item view with primary container movementDetail (at most 1 extra call)
      let events = Array.isArray(raw.events) ? raw.events : [];
      if (includeFirstContainerDetail && !events.length && Array.isArray(raw.containers) && raw.containers[0]?.no) {
        try {
          const firstCntrNo = raw.containers[0].no;
          events = await callWithRetry(
            requestSignal => ebusinessClient.getContainerDetailForBl(cleanBl, firstCntrNo, { signal: requestSignal }),
            { signal, metrics }
          );
        } catch (error) {
          if (signal?.aborted) throw new Error("ABORTED");
          // Non-fatal: still return full searchTrack data even if detail timed out
        }
      }

      const item = buildNormalizedTrackingRecord(
        { ...raw, blNo: cleanBl, events },
        { queriedAtIso, cached: false }
      );
      setCachedBl(cleanBl, item);
      return item;
    } catch (err) {
      if (err?.message === "ABORTED") throw err;
      const nowIso = new Date().toISOString();
      return {
        blNo: cleanBl,
        status: "error",
        cached: false,
        sourceLabel: "SITC 官方",
        queriedAtIso: nowIso,
        queriedAt: formatQueryTimestamp(nowIso),
        routeLabel: "-",
        vesselVoyage: "-",
        etdAtd: "-",
        etaAta: "-",
        containerCount: 0,
        currentStepKey: null,
        currentStepLabel: "查询失败",
        timeline: [],
        sailing: [],
        containers: [],
        events: [],
        eventsLoaded: false,
        error: sanitizeFriendlyError(err)
      };
    }
  }

  async function queryTracking({
    blNumbers = [],
    rawText = "",
    includeDetails = null,
    onProgress = null,
    signal = null
  } = {}) {
    const startedAt = Date.now();
    const combinedText = [
      ...(Array.isArray(blNumbers) ? blNumbers : []),
      rawText || ""
    ].join("\n");
    const parsed = parseBatchBlInput(combinedText);

    if (parsed.valid.length === 0) {
      const err = new Error(
        parsed.invalid.length
          ? `未识别到有效提单号（无效项 ${parsed.invalid.length} 个，仅允许 8–30 位字母数字）`
          : "请输入至少一个有效的提单号"
      );
      err.code = "INVALID_BL_INPUT";
      err.statusCode = 400;
      err.invalidTokens = parsed.invalid.slice(0, 10);
      throw err;
    }

    if (parsed.valid.length > maxBatchSize) {
      const err = new Error(`单次最多查询 ${maxBatchSize} 票提单（当前识别到 ${parsed.valid.length} 票），请分批提交`);
      err.code = "BATCH_LIMIT_EXCEEDED";
      err.statusCode = 400;
      err.limit = maxBatchSize;
      err.received = parsed.valid.length;
      throw err;
    }

    const coordRegistry = await getCoordRegistry().catch(() => ({}));
    const list = parsed.valid;
    const isSingle = list.length === 1;
    const fetchFirstDetail = includeDetails === null ? isSingle : Boolean(includeDetails);

    const results = new Array(list.length);
    const metrics = { upstreamRequests: 0, cacheHits: 0 };
    let nextIdx = 0;
    let completed = 0;
    let aborted = false;

    const workerCount = Math.min(Math.max(1, concurrency), list.length);
    const runWorker = async () => {
      while (nextIdx < list.length) {
        if (signal?.aborted) {
          aborted = true;
          return;
        }
        const i = nextIdx++;
        const blNo = list[i];
        try {
          const item = await querySingleBl(blNo, {
            coordRegistry,
            includeFirstContainerDetail: fetchFirstDetail,
            signal,
            metrics
          });
          results[i] = item;
          completed += 1;
          if (typeof onProgress === "function") {
            await onProgress({ index: i, completed, total: list.length, item });
          }
        } catch (err) {
          if (err?.message === "ABORTED") {
            aborted = true;
            return;
          }
          const nowIso = new Date().toISOString();
          results[i] = {
            blNo,
            status: "error",
            cached: false,
            sourceLabel: "SITC 官方",
            queriedAtIso: nowIso,
            queriedAt: formatQueryTimestamp(nowIso),
            error: sanitizeFriendlyError(err)
          };
          completed += 1;
          if (typeof onProgress === "function") {
            await onProgress({ index: i, completed, total: list.length, item: results[i] });
          }
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    const finalItems = results.filter(Boolean);

    return {
      ok: true,
      mode: isSingle ? "single" : "batch",
      source: "sitc_official",
      sourceLabel: "SITC 官方",
      aborted,
      elapsed_ms: Date.now() - startedAt,
      total: list.length,
      completed: finalItems.length,
      duplicate_count: parsed.duplicateCount,
      invalid_tokens: parsed.invalid,
      found_count: finalItems.filter((x) => x.status === "found").length,
      not_found_count: finalItems.filter((x) => x.status === "not_found").length,
      error_count: finalItems.filter((x) => x.status === "error").length,
      upstream_requests: metrics.upstreamRequests,
      cache_hits: metrics.cacheHits,
      max_batch_size: maxBatchSize,
      items: finalItems
    };
  }

  async function getContainerDetail(blNo, containerNo, { signal = null } = {}) {
    const cleanBl = String(blNo || "").trim().toUpperCase();
    const cleanCntr = String(containerNo || "").trim().toUpperCase();
    if (!isValidBlNumber(cleanBl) || !/^[A-Z0-9]{4,20}$/.test(cleanCntr)) {
      const err = new Error("提单号或箱号格式无效");
      err.code = "INVALID_DETAIL_QUERY";
      err.statusCode = 400;
      throw err;
    }

    const cacheKey = `${cleanBl}:${cleanCntr}`;
    const hit = detailCache.get(cacheKey);
    if (hit && Date.now() - hit.at < cacheTtlMs) {
      return { ok: true, blNo: cleanBl, containerNo: cleanCntr, cached: true, events: hit.events };
    }

    const metrics = { upstreamRequests: 0 };
    const events = await callWithRetry(
      requestSignal => ebusinessClient.getContainerDetailForBl(cleanBl, cleanCntr, { signal: requestSignal }),
      { signal, metrics }
    );
    if (detailCache.size >= TRACKING_CONFIG.MAX_CACHE_ENTRIES) {
      const oldest = detailCache.keys().next().value;
      if (oldest !== undefined) detailCache.delete(oldest);
    }
    detailCache.set(cacheKey, { at: Date.now(), events });

    // Also enrich cached B/L timeline if present
    const blHit = blCache.get(cleanBl);
    if (blHit && blHit.item?.status === "found") {
      const rebuilt = buildOfficialTrackingTimeline({
        sailing: blHit.item.sailing.map((l) => ({
          ...l,
          scheduleETD: l.etd,
          scheduleETA: l.eta,
          polNameCn: l.polName,
          podNameCn: l.podName
        })),
        containers: blHit.item.containers.map((c) => ({
          ...c,
          status: c.status,
          statusEn: c.statusEn,
          currentPort: c.currentPort
        })),
        events,
        finalPortName: blHit.item.podName,
        finalPortCode: blHit.item.pod
      });
      blHit.item = {
        ...blHit.item,
        events,
        eventsLoaded: true,
        timeline: rebuilt.steps,
        currentStepKey: rebuilt.currentStepKey,
        currentStepLabel: rebuilt.currentStepLabel,
        extraStatuses: rebuilt.extraStatuses,
        unknownStatuses: rebuilt.unknownStatuses
      };
    }

    return {
      ok: true,
      blNo: cleanBl,
      containerNo: cleanCntr,
      cached: false,
      events,
      timeline: blHit?.item?.timeline || null,
      currentStepKey: blHit?.item?.currentStepKey || null,
      currentStepLabel: blHit?.item?.currentStepLabel || null,
      unknownStatuses: blHit?.item?.unknownStatuses || []
    };
  }

  function clearCache() {
    blCache.clear();
    detailCache.clear();
  }

  return {
    queryTracking,
    getContainerDetail,
    clearCache,
    config: {
      maxBatchSize,
      concurrency,
      minSpacingMs,
      requestTimeoutMs,
      cacheTtlMs,
      upstreamMaxPerMin
    }
  };
}

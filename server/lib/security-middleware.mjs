/* SITC JIAXIANG · Production Hardening Middleware (P10-R3.1 Work Package F)
 * - Per-IP sliding-window rate limiters (intake, OCR, tracking)
 * - Bounded global concurrency semaphore (OCR max concurrency = 2)
 * - Explicit CORS origin whitelist (GitHub Pages + local dev)
 * - Standard security headers (X-Content-Type-Options, Referrer-Policy)
 * - Metadata-only logger (NEVER logs document contents, field values, or B/L numbers)
 */

export const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  "https://zbc123067.github.io",
  "http://127.0.0.1:3000",
  "http://localhost:3000",
  "http://127.0.0.1:4173",
  "http://localhost:4173"
]);

export function parseAllowedOrigins(raw = "", extras = []) {
  const set = new Set(DEFAULT_ALLOWED_ORIGINS);
  for (const item of String(raw || "").split(",")) {
    const clean = item.trim().replace(/\/+$/, "");
    if (clean) set.add(clean);
  }
  for (const item of extras || []) {
    const clean = String(item || "").trim().replace(/\/+$/, "");
    if (clean) set.add(clean);
  }
  return set;
}

export function getClientIp(req) {
  const xff = String(req?.headers?.["x-forwarded-for"] || "").trim();
  if (xff) {
    const first = xff.split(",")[0].trim();
    if (first) return first;
  }
  const realIp = String(req?.headers?.["x-real-ip"] || "").trim();
  if (realIp) return realIp;
  return String(req?.socket?.remoteAddress || "127.0.0.1");
}

export function createSlidingWindowLimiter({
  windowMs = 60_000,
  maxRequests = 10,
  maxKeys = 5000
} = {}) {
  const buckets = new Map();

  function cleanup(now) {
    if (buckets.size <= maxKeys) return;
    for (const [key, timestamps] of buckets.entries()) {
      const fresh = timestamps.filter((t) => now - t < windowMs);
      if (fresh.length === 0) buckets.delete(key);
      else buckets.set(key, fresh);
    }
  }

  function check(key, now = Date.now()) {
    const id = String(key || "unknown");
    const list = buckets.get(id) || [];
    const fresh = list.filter((t) => now - t < windowMs);
    if (fresh.length >= maxRequests) {
      const oldest = fresh[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      buckets.set(id, fresh);
      return {
        allowed: false,
        remaining: 0,
        limit: maxRequests,
        retryAfterSec
      };
    }
    fresh.push(now);
    buckets.set(id, fresh);
    cleanup(now);
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - fresh.length),
      limit: maxRequests,
      retryAfterSec: 0
    };
  }

  function reset() {
    buckets.clear();
  }

  return { check, reset, windowMs, maxRequests };
}

export function createConcurrencyGate({
  maxConcurrent = 2,
  maxQueue = 4,
  queueTimeoutMs = 1500
} = {}) {
  let active = 0;
  const waiters = [];

  function acquire() {
    if (active < maxConcurrent) {
      active += 1;
      return Promise.resolve({
        acquired: true,
        release: createRelease()
      });
    }
    if (waiters.length >= maxQueue) {
      return Promise.resolve({
        acquired: false,
        reason: "CONCURRENCY_SATURATED",
        release: () => {}
      });
    }
    return new Promise((resolve) => {
      let settled = false;
      const entry = {
        grant() {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          active += 1;
          resolve({
            acquired: true,
            release: createRelease()
          });
        }
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const idx = waiters.indexOf(entry);
        if (idx >= 0) waiters.splice(idx, 1);
        resolve({
          acquired: false,
          reason: "CONCURRENCY_QUEUE_TIMEOUT",
          release: () => {}
        });
      }, queueTimeoutMs);
      if (typeof timer.unref === "function") timer.unref();
      waiters.push(entry);
    });
  }

  function createRelease() {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      active = Math.max(0, active - 1);
      const next = waiters.shift();
      if (next) next.grant();
    };
  }

  function stats() {
    return {
      active,
      queued: waiters.length,
      maxConcurrent
    };
  }

  return { acquire, stats };
}

export function applySecurityAndCorsHeaders(req, res, { allowedOrigins } = {}) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin"
  };

  const origin = String(req?.headers?.origin || "").trim().replace(/\/+$/, "");
  if (origin && allowedOrigins && allowedOrigins.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Vary"] = "Origin";
    headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type, Accept";
    headers["Access-Control-Max-Age"] = "600";
  }

  for (const [k, v] of Object.entries(headers)) {
    res.setHeader(k, v);
  }
  return headers;
}

/**
 * Privacy-preserving structured logger.
 * Strips/never accepts raw document text, parsed field values, or B/L numbers.
 */
export function logApiMetadata(event, meta = {}, { sink = null } = {}) {
  const safe = {
    ts: new Date().toISOString(),
    event: String(event || "api_event"),
    status: Number.isFinite(Number(meta.status)) ? Number(meta.status) : undefined,
    elapsed_ms: Number.isFinite(Number(meta.elapsed_ms)) ? Number(meta.elapsed_ms) : undefined,
    file_count: Number.isFinite(Number(meta.file_count)) ? Number(meta.file_count) : undefined,
    total_bytes: Number.isFinite(Number(meta.total_bytes)) ? Number(meta.total_bytes) : undefined,
    item_count: Number.isFinite(Number(meta.item_count)) ? Number(meta.item_count) : undefined,
    kinds: Array.isArray(meta.kinds) ? meta.kinds.map((k) => String(k).slice(0, 24)) : undefined,
    code: meta.code ? String(meta.code).slice(0, 64) : undefined
  };
  const compact = Object.fromEntries(Object.entries(safe).filter(([, v]) => v !== undefined));
  if (typeof sink === "function") {
    sink(compact);
    return compact;
  }
  if (process.env.NODE_ENV !== "test") {
    console.log(`[sitc-meta] ${JSON.stringify(compact)}`);
  }
  return compact;
}

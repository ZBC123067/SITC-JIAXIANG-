const plainAddress = address => String(address ?? "").trim().replace(/^::ffff:(?=\d+\.)/i, "");

// Behind a reverse proxy every connection comes from the proxy, which puts the visitor's address at the end of
// X-Forwarded-For. Whatever stands before it was sent by the visitor and may be made up.
export function visitorAddress(request, trustedProxies) {
  let address = plainAddress(request.socket.remoteAddress);
  const hops = String(request.headers["x-forwarded-for"] ?? "").split(",").map(plainAddress).filter(Boolean);
  while (trustedProxies.has(address) && hops.length) address = hops.pop();
  return address;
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
